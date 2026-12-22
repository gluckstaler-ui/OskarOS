/**
 * lib/craft/camera-raw-render.ts — Camera Raw at full size, for a save (work package CR, CR.7).
 *
 * sharp decodes the photo (EXIF rotation applied, sRGB, alpha), the develop runs in its own process
 * (never in the server's), sharp encodes the result in the photo's format:
 *   - the MacBook: craft/image/target/release/craft-image, native on all cores (24 MP in about 3 s)
 *   - elsewhere (the hub): node scripts/craft-image/develop.cjs, the WebAssembly module on one thread
 *     (24 MP in about a minute, 2.2 GB: the hub's account has 2 GB, so photos above MAX_WASM_MP stop
 *     with a message instead of taking the hub down)
 * craft-develop develops the whole frame in memory (as PhotoCraft does), so memory grows with the photo:
 * about 85 MB per megapixel.
 */
import sharp from 'sharp'
import { execFile } from 'child_process'
import { existsSync } from 'fs'
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { extname, join } from 'path'
import { promisify } from 'util'
import type { CameraRawLineage } from './camera-raw'
import { nodeBin } from '@/lib/cli-paths'

const run = promisify(execFile)
const NATIVE = join(process.cwd(), 'craft/image/target/release/craft-image')
const WASM_CLI = join(process.cwd(), 'scripts/craft-image/develop.cjs')
/** The largest photo the WebAssembly path takes, in megapixels (OSKAR_CAMERA_RAW_WASM_MAX_MP overrides). */
const MAX_WASM_MP = Number(process.env.OSKAR_CAMERA_RAW_WASM_MAX_MP) || 12

/** The extension a save of `filename` gets: JPEG, PNG and WebP keep theirs; any other photo is saved as PNG. */
export function cameraRawExt(filename: string): string {
  const ext = extname(filename).slice(1).toLowerCase()
  return ['jpg', 'jpeg', 'png', 'webp'].includes(ext) ? ext : 'png'
}

export interface Rendered {
  width: number
  height: number
  renderer: CameraRawLineage['renderer']
  module: CameraRawLineage['module']
  ms: number
}

/** Develops `srcPath` with `settings` (craft-develop's JSON) and writes it to `outPath`, in the format of its extension. */
export async function renderCameraRaw(srcPath: string, outPath: string, settings: object, seed = 1): Promise<Rendered> {
  const t0 = Date.now()
  const meta = await sharp(srcPath).metadata()
  const { data, info } = await sharp(srcPath).rotate().toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const { width, height } = info
  const native = existsSync(NATIVE)
  const mp = (width * height) / 1e6
  if (!native && mp > MAX_WASM_MP) {
    throw new Error(
      `this photo is ${mp.toFixed(1)} MP; here Camera Raw renders up to ${MAX_WASM_MP} MP (about ${Math.round(MAX_WASM_MP * 85)} MB). ` +
        'Save it on the MacBook, which renders any size natively.',
    )
  }
  const dir = await mkdtemp(join(tmpdir(), 'oskar-camera-raw-'))
  try {
    const [inRaw, json, outRaw] = ['in.rgba', 'settings.json', 'out.rgba'].map((f) => join(dir, f))
    await writeFile(inRaw, data)
    await writeFile(json, JSON.stringify(settings))
    const args = ['develop', inRaw, String(width), String(height), json, outRaw, String(seed)]
    const { stdout } = native
      ? await run(NATIVE, args, { maxBuffer: 1 << 20 })
      : await run(nodeBin(), [WASM_CLI, ...args], { maxBuffer: 1 << 20 })
    const module = JSON.parse(stdout.trim().split('\n').pop() || '{}')
    await encode(sharp(await readFile(outRaw), { raw: { width, height, channels: 4 } }), !!meta.hasAlpha, outPath).toFile(outPath)
    return { width, height, renderer: native ? 'native' : 'wasm', module, ms: Date.now() - t0 }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * Writes pixels already developed (Camera Raw's stage, RGBA, 8 bits a channel) in the format of `outPath`'s extension:
 * what was on the screen is what is saved.
 */
export async function saveDeveloped(srcPath: string, outPath: string, rgba: Buffer, width: number, height: number): Promise<void> {
  if (rgba.length !== width * height * 4) throw new Error(`expected ${width} × ${height} RGBA pixels, got ${rgba.length} bytes`)
  const meta = await sharp(srcPath).metadata()
  await encode(sharp(rgba, { raw: { width, height, channels: 4 } }), !!meta.hasAlpha, outPath).toFile(outPath)
}

/** The stage's module, as its lineage record names it. */
export async function stageModule(): Promise<CameraRawLineage['module']> {
  const v = await readFile(join(process.cwd(), 'public/__craft_image_gpu__/VERSION'), 'utf8').catch(() => '')
  return { crate: `image-gpu ${v.trim()}`.trim(), craftLibs: '' }
}

/** The photo's own format at the quality that shows no loss. */
function encode(pipe: sharp.Sharp, alpha: boolean, outPath: string): sharp.Sharp {
  if (!alpha) pipe = pipe.removeAlpha()
  const ext = extname(outPath).slice(1).toLowerCase()
  if (ext === 'jpg' || ext === 'jpeg') return pipe.jpeg({ quality: 98, chromaSubsampling: '4:4:4' })
  if (ext === 'webp') return pipe.webp({ quality: 98, smartSubsample: true })
  return pipe.png()
}

/** What CD reads before it grades: tone percentiles, channel means, clipping and a coarse histogram. */
export interface Inspection {
  width: number
  height: number
  /** The copy it was measured on (at most 2048 px). */
  measured: { width: number; height: number }
  /** BT.709 luminance, 0..255: the 1st, 5th, 50th, 95th and 99th percentile. */
  luminance: { p1: number; p5: number; median: number; p95: number; p99: number }
  mean: { r: number; g: number; b: number }
  /** Shares of pixels with a channel at 255 / 0 (`any`) or all three (`all`). */
  clipping: { highlights: { any: number; all: number }; shadows: { any: number; all: number } }
  /** Luminance in 16 bins of 16 levels, percent of pixels. */
  histogram16: number[]
}

export async function inspectImage(path: string): Promise<Inspection> {
  const meta = await sharp(path).rotate().metadata()
  const { data, info } = await sharp(path).rotate().resize(2048, 2048, { fit: 'inside', withoutEnlargement: true })
    .toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const lum = new Uint32Array(256)
  let n = 0, r = 0, g = 0, b = 0, hiAny = 0, hiAll = 0, loAny = 0, loAll = 0
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue
    const R = data[i], G = data[i + 1], B = data[i + 2]
    n++; r += R; g += G; b += B
    lum[Math.min(255, Math.round(0.2126 * R + 0.7152 * G + 0.0722 * B))]++
    const hi = +(R === 255) + +(G === 255) + +(B === 255), lo = +(R === 0) + +(G === 0) + +(B === 0)
    if (hi) hiAny++
    if (hi === 3) hiAll++
    if (lo) loAny++
    if (lo === 3) loAll++
  }
  const pct = (q: number) => {
    let acc = 0
    for (let v = 0; v < 256; v++) { acc += lum[v]; if (acc >= q * n) return v }
    return 255
  }
  const share = (k: number) => (n ? k / n : 0)
  const hist16 = Array.from({ length: 16 }, (_, k) => {
    let s = 0
    for (let v = k * 16; v < k * 16 + 16; v++) s += lum[v]
    return n ? Math.round((s / n) * 1000) / 10 : 0
  })
  // metadata() after rotate() still reports the stored size; an EXIF 5–8 photo is shown turned
  const turned = (meta.orientation ?? 1) >= 5
  return {
    width: turned ? meta.height! : meta.width!,
    height: turned ? meta.width! : meta.height!,
    measured: { width: info.width, height: info.height },
    luminance: { p1: pct(0.01), p5: pct(0.05), median: pct(0.5), p95: pct(0.95), p99: pct(0.99) },
    mean: { r: Math.round(r / Math.max(1, n)), g: Math.round(g / Math.max(1, n)), b: Math.round(b / Math.max(1, n)) },
    clipping: { highlights: { any: share(hiAny), all: share(hiAll) }, shadows: { any: share(loAny), all: share(loAll) } },
    histogram16: hist16,
  }
}
