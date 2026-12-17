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
import { mkdtemp, readFile, rm, stat, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { basename, extname, join } from 'path'
import { promisify } from 'util'

const run = promisify(execFile)
const NATIVE = join(process.cwd(), 'craft/image/target/release/craft-image')
const WASM_CLI = join(process.cwd(), 'scripts/craft-image/develop.cjs')
/** Max combined megapixels across all layers on the 2 GB hub WASM path (override via env). */
const MAX_WASM_TOTAL_MP = Number(process.env.OSKAR_PSD_WASM_MAX_MP) || 36

export interface PsdLayerInput {
  /** Absolute path to a PNG/JPEG/WebP/SVG file OR an in-memory PNG/JPEG buffer. */
  path?: string
  buffer?: Buffer
  name: string
  opacity?: number // 0..255 (or 0..1 when <= 1 and not 0/1? Always pass 0..255; helper clamps)
  visible?: boolean
  blendMode?: string
}

export interface PsdPackResult {
  width: number
  height: number
  layerCount: number
  bytes: number
  renderer: 'native' | 'wasm'
  ms: number
}

async function execCraft(args: string[]): Promise<{ stdout: string; renderer: 'native' | 'wasm' }> {
  const native = existsSync(NATIVE)
  const { stdout } = native
    ? await run(NATIVE, args, { maxBuffer: 4 << 20 })
    : await run(process.execPath, [WASM_CLI, ...args], { maxBuffer: 4 << 20 })
  return { stdout, renderer: native ? 'native' : 'wasm' }
}

/**
 * Pack an ordered list of layers (bottom-to-top, Layer 0 = background plate) into a standards-compliant
 * Photoshop `.psd` (or `.psb` above 30,000 px) with RLE compression, Unicode layer names, and a real
 * pre-composited merged image (`ImageData`) so Finder QuickLook, Photoshop, and Lightroom preview it cleanly.
 */
export async function packLayersToPsd(
  layers: PsdLayerInput[],
  outPath: string,
  opts: { dpi?: number; forcePsb?: boolean; width?: number; height?: number } = {},
): Promise<PsdPackResult> {
  if (!layers.length) throw new Error('packLayersToPsd requires at least one layer')
  const t0 = Date.now()
  const native = existsSync(NATIVE)

  // Determine canonical document canvas size from the first layer unless overridden.
  const firstInput = layers[0].buffer ?? layers[0].path!
  const firstMeta = await sharp(firstInput).rotate().metadata()
  const width = opts.width || firstMeta.width || 1024
  const height = opts.height || firstMeta.height || 1024
  const totalMp = ((width * height) / 1e6) * layers.length
  if (!native && totalMp > MAX_WASM_TOTAL_MP) {
    throw new Error(
      `This ${layers.length}-layer PSD totals ${totalMp.toFixed(1)} MP; the hub WASM packer caps at ${MAX_WASM_TOTAL_MP} MP. Pack it on the MacBook (native) or lower layer resolution.`,
    )
  }

  const dir = await mkdtemp(join(tmpdir(), 'oskar-psd-pack-'))
  try {
    const rawPaths: string[] = []
    const layerMetas: Array<{
      name: string
      opacity: number
      visible: boolean
      blendMode: string
      width: number
      height: number
      left: number
      top: number
    }> = []

    for (let i = 0; i < layers.length; i++) {
      const l = layers[i]
      const src = l.buffer ?? l.path
      if (!src) throw new Error(`Layer ${i} (${l.name}) missing path/buffer`)
      const { data } = await sharp(src)
        .rotate()
        .resize(width, height, { fit: 'fill' })
        .toColourspace('srgb')
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true })
      const rawFile = join(dir, `layer-${i}.rgba`)
      await writeFile(rawFile, data)
      rawPaths.push(rawFile)
      const op = typeof l.opacity === 'number' ? Math.max(0, Math.min(255, Math.round(l.opacity))) : 255
      layerMetas.push({
        name: l.name || (l.path ? basename(l.path, extname(l.path)) : `Layer ${i + 1}`),
        opacity: op,
        visible: l.visible !== false,
        blendMode: l.blendMode || 'normal',
        width,
        height,
        left: 0,
        top: 0,
      })
    }

    const specPath = join(dir, 'spec.json')
    await writeFile(
      specPath,
      JSON.stringify({
        width,
        height,
        dpi: opts.dpi ?? 72,
        forcePsb: Boolean(opts.forcePsb),
        layers: layerMetas,
      }),
    )

    const { renderer } = await execCraft(['pack-psd', specPath, outPath, ...rawPaths])
    const st = await stat(outPath)
    return {
      width,
      height,
      layerCount: layers.length,
      bytes: st.size,
      renderer,
      ms: Date.now() - t0,
    }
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
