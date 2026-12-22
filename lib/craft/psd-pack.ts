/**
 * lib/craft/psd-pack.ts — PhotoCraft `craft-psd` + alpha matting/defringe + mask refine bridge.
 *
 * Mirrors lib/craft/camera-raw-render.ts: runs natively via `craft/image/target/release/craft-image`
 * on the MacBook and falls back to Node WASM (`scripts/craft-image/develop.cjs`) on the hub with
 * explicit memory guardrails so multi-layer 4K/8K PSDs never blow past the 2 GB hub ceiling.
 */
import sharp from 'sharp'
import { execFile } from 'child_process'
import { existsSync } from 'fs'
import { mkdtemp, readFile, rename, rm, stat, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { basename, extname, join } from 'path'
import { promisify } from 'util'
import { nodeBin } from '@/lib/cli-paths'

const run = promisify(execFile)
const NATIVE = join(process.cwd(), 'craft/image/target/release/craft-image')
const WASM_CLI = join(process.cwd(), 'scripts/craft-image/develop.cjs')
/** Max combined megapixels across all layers on the 2 GB hub WASM path (override via env). */
const MAX_WASM_TOTAL_MP = Number(process.env.OSKAR_PSD_WASM_MAX_MP) || 36

/** One entry of a Photoshop file, bottom to top: a layer with its pixels, a group's start, or its end. */
export type PsdEntry =
  | { kind: 'layer'; id?: number; name: string; opacity?: number; visible?: boolean; blendMode?: string; left: number; top: number; width: number; height: number; rgba: Buffer; svg?: string }
  | { kind: 'group'; id?: number; name: string; opacity?: number; visible?: boolean; blendMode?: string }
  | { kind: 'end' }

async function execCraft(args: string[]): Promise<{ stdout: string; renderer: 'native' | 'wasm' }> {
  const native = existsSync(NATIVE)
  const { stdout } = native
    ? await run(NATIVE, args, { maxBuffer: 4 << 20 })
    : await run(nodeBin(), [WASM_CLI, ...args], { maxBuffer: 4 << 20 })
  return { stdout, renderer: native ? 'native' : 'wasm' }
}

/** Writes a Photoshop file: `entries` bottom to top (opacity 0–255), `flat` the picture as it looks (RGBA, whole frame). */
export async function writePsd(outPath: string, width: number, height: number, entries: PsdEntry[], flat: Buffer, dpi = 72): Promise<{ bytes: number; renderer: 'native' | 'wasm'; ms: number }> {
  const t0 = Date.now()
  const px = entries.flatMap((e) => (e.kind === 'layer' ? [e.rgba] : []))
  const mp = [...px, flat].reduce((n, b) => n + b.length, 0) / 4e6
  if (!existsSync(NATIVE) && mp > MAX_WASM_TOTAL_MP) {
    throw new Error(`these layers hold ${mp.toFixed(1)} MP; this server writes Photoshop files up to ${MAX_WASM_TOTAL_MP} MP. Open the picture on the MacBook.`)
  }
  const dir = await mkdtemp(join(tmpdir(), 'oskar-psd-pack-'))
  try {
    const files = await Promise.all([...px, flat].map(async (b, i) => { const f = join(dir, `${i}.rgba`); await writeFile(f, b); return f }))
    const spec = join(dir, 'spec.json'), tmp = `${outPath}.tmp-${process.pid}-${Date.now()}`
    await writeFile(spec, JSON.stringify({ width, height, dpi, layers: entries.map((e) => (e.kind === 'layer' ? { ...e, rgba: undefined } : e)) }))
    const { renderer } = await execCraft(['pack-psd', spec, tmp, ...files])
    await rename(tmp, outPath)
    return { bytes: (await stat(outPath)).size, renderer, ms: Date.now() - t0 }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

export interface PsdLayerInput {
  /** A PNG/JPEG/WebP/SVG file, or one in memory. */
  path?: string
  buffer?: Buffer
  name: string
  opacity?: number // 0..255
  visible?: boolean
  blendMode?: string
}

/** A Photoshop file from whole pictures, bottom to top, each stretched to the first one's size (agents' pack-psd). */
export async function packLayersToPsd(layers: PsdLayerInput[], outPath: string, opts: { dpi?: number; width?: number; height?: number } = {}): Promise<{ width: number; height: number; layerCount: number; bytes: number; renderer: 'native' | 'wasm'; ms: number }> {
  if (!layers.length) throw new Error('packLayersToPsd requires at least one layer')
  const source = (l: PsdLayerInput, i: number) => { const s = l.buffer ?? l.path; if (!s) throw new Error(`Layer ${i} (${l.name}) missing path/buffer`); return s }
  const first = await sharp(source(layers[0], 0)).rotate().metadata()
  const width = opts.width || first.width || 1024, height = opts.height || first.height || 1024
  const entries = await Promise.all(layers.map(async (l, i): Promise<PsdEntry & { kind: 'layer' }> => ({
    kind: 'layer', id: i + 1, name: l.name || (l.path ? basename(l.path, extname(l.path)) : `Layer ${i + 1}`), left: 0, top: 0, width, height,
    opacity: typeof l.opacity === 'number' ? Math.max(0, Math.min(255, Math.round(l.opacity))) : 255, visible: l.visible !== false, blendMode: l.blendMode || 'normal',
    rgba: await sharp(source(l, i)).rotate().resize(width, height, { fit: 'fill' }).toColourspace('srgb').ensureAlpha().raw().toBuffer(),
  })))
  const flat = await compose(width, height, entries.map((e) => ({ ...e, hidden: !e.visible, opacity: (e.opacity ?? 255) / 255, blend: e.blendMode })))
  const r = await writePsd(outPath, width, height, entries, flat, opts.dpi ?? 72)
  return { width, height, layerCount: layers.length, ...r }
}

/** Photoshop's blend modes as libvips has them. */
const BLENDS: Record<string, string> = {
  multiply: 'multiply', screen: 'screen', overlay: 'overlay', darken: 'darken', lighten: 'lighten', colordodge: 'colour-dodge', colorburn: 'colour-burn',
  hardlight: 'hard-light', softlight: 'soft-light', difference: 'difference', exclusion: 'exclusion',
}

/** Layers laid over each other, bottom to top, each at its place: raw RGBA of the whole frame. */
export async function compose(W: number, H: number, layers: { rgba: Buffer; left: number; top: number; width: number; height: number; hidden?: boolean; opacity?: number; blend?: string }[]): Promise<Buffer> {
  const inputs = []
  for (const l of layers) {
    const op = l.opacity == null ? 1 : Math.max(0, Math.min(1, l.opacity))
    const x0 = Math.max(0, l.left), y0 = Math.max(0, l.top), x1 = Math.min(W, l.left + l.width), y1 = Math.min(H, l.top + l.height)
    if (l.hidden || op === 0 || x1 <= x0 || y1 <= y0) continue
    let img = sharp(l.rgba, { raw: { width: l.width, height: l.height, channels: 4 } })
    if (x1 - x0 !== l.width || y1 - y0 !== l.height) img = img.extract({ left: x0 - l.left, top: y0 - l.top, width: x1 - x0, height: y1 - y0 })
    let raw = await img.raw().toBuffer()
    if (op < 1) { raw = Buffer.from(raw); for (let i = 3; i < raw.length; i += 4) raw[i] = Math.round(raw[i] * op) }
    inputs.push({ input: raw, raw: { width: x1 - x0, height: y1 - y0, channels: 4 as const }, left: x0, top: y0, blend: (BLENDS[(l.blend || '').toLowerCase().replace(/[^a-z]/g, '')] || 'over') as sharp.Blend })
  }
  const base = sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
  return (inputs.length ? base.composite(inputs) : base).raw().toBuffer()
}

/** A picture's shapes as an SVG of the same size (craft-trace): "flat logo" for a logo, "auto color" for a drawing. */
export async function traceSvg(rgba: Buffer, width: number, height: number, preset: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'oskar-trace-'))
  try {
    const [inRaw, out] = [join(dir, 'in.rgba'), join(dir, 'out.svg')]
    await writeFile(inRaw, rgba)
    await execCraft(['trace', inRaw, String(width), String(height), preset, out]).catch((e) => { throw new Error(String(e.stderr || e.message).replace(/^craft-image: /, '').trim().slice(0, 300)) })
    return await readFile(out, 'utf8')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * Clean semi-transparent alpha edge fringes using PhotoCraft's color decontamination or white/black
 * matte removal. Always writes lossless RGBA PNG (or WebP if `outPath` ends in `.webp`).
 */
export async function defringeImage(
  srcPath: string,
  outPath: string,
  opts: { mode?: 'decontaminate' | 'white' | 'black'; radius?: number; amount?: number } = {},
): Promise<{ width: number; height: number; renderer: 'native' | 'wasm'; ms: number }> {
  const t0 = Date.now()
  const { data, info } = await sharp(srcPath).rotate().toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const { width, height } = info
  const dir = await mkdtemp(join(tmpdir(), 'oskar-defringe-'))
  try {
    const inRaw = join(dir, 'in.rgba')
    const outRaw = join(dir, 'out.rgba')
    await writeFile(inRaw, data)
    const mode = opts.mode || 'decontaminate'
    const radius = Math.max(1, Math.min(24, Math.round(opts.radius ?? 4)))
    const amount = Math.max(0, Math.min(1, opts.amount ?? 0.85))
    const { renderer } = await execCraft(['defringe', inRaw, String(width), String(height), mode, String(radius), String(amount), outRaw])
    let pipe = sharp(await readFile(outRaw), { raw: { width, height, channels: 4 } })
    if (/\.webp$/i.test(outPath)) pipe = pipe.webp({ lossless: true })
    else pipe = pipe.png()
    await pipe.toFile(outPath)
    return { width, height, renderer, ms: Date.now() - t0 }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * Refine a binary painted mask (expand/contract + Gaussian feather) before passing it as `MASK` to
 * Nano Banana 3 hard-mask editing. Returns a single-channel grayscale PNG buffer matching the base image.
 */
export async function refineMaskBuffer(
  maskInput: Buffer,
  targetW: number,
  targetH: number,
  expandPx = 0,
  featherPx = 0,
): Promise<Buffer> {
  const { data } = await sharp(maskInput)
    .resize(targetW, targetH, { fit: 'fill' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  if (expandPx === 0 && featherPx <= 0.25) {
    // Convert straight to clean 1-channel binary grayscale PNG
    return sharp(data, { raw: { width: targetW, height: targetH, channels: 4 } }).greyscale().png().toBuffer()
  }
  const dir = await mkdtemp(join(tmpdir(), 'oskar-mask-'))
  try {
    const inRaw = join(dir, 'in.rgba')
    const outRaw = join(dir, 'out.rgba')
    await writeFile(inRaw, data)
    await execCraft(['refine-mask', inRaw, String(targetW), String(targetH), String(Math.round(expandPx)), String(featherPx), outRaw])
    return await sharp(await readFile(outRaw), { raw: { width: targetW, height: targetH, channels: 4 } })
      .greyscale()
      .png()
      .toBuffer()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
