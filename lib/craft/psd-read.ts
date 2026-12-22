/**
 * lib/craft/psd-read.ts — a Photoshop file's layers as pixels (PhotoCraft's `craft-psd`, 18 Dec 2026).
 *
 * The native program on the MacBook, the WebAssembly module on the hub (as psd-pack.ts). Every layer comes bottom to top
 * with its box in the canvas, its mask and clipping already in the alpha; a group comes before what lies in it.
 */
import sharp from 'sharp'
import { execFile } from 'child_process'
import { existsSync } from 'fs'
import { mkdtemp, readFile, rm, stat, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { promisify } from 'util'
import { nodeBin } from '@/lib/cli-paths'

const run = promisify(execFile)
const NATIVE = join(process.cwd(), 'craft/image/target/release/craft-image')
const WASM_CLI = join(process.cwd(), 'scripts/craft-image/develop.cjs')
/** The hub (2 GB for everything) opens files up to this size. */
const MAX_WASM_MB = Number(process.env.OSKAR_PSD_READ_MAX_MB) || 120

export interface PsdLayerRead {
  /** A group of layers (no pixels); `n` is its number here, `parent` the number of the group it lies in (0: none). */
  group: boolean; n: number; parent: number
  /** Photoshop's own number of the layer. */
  id: number
  /** The SVG of a Smart Object that shows one. */
  svg: string | null
  name: string; visible: boolean; opacity: number; blend: string; left: number; top: number; width: number; height: number; rgba: Buffer
}
export interface PsdRead {
  width: number; height: number; depth: number; colorMode: string
  layers: PsdLayerRead[]
  /** Layers without pixels: adjustments and empty ones. */
  skipped: string[]
  /** The picture as Photoshop saved it (RGBA, full canvas), where the file has one. */
  merged: Buffer | null
  /** Pixels (box w×h, or the canvas) in the file's colours → sRGB PNG. */
  toPng: (rgba: Buffer, w: number, h: number) => Promise<Buffer>
}

export async function readPsd(path: string): Promise<PsdRead> {
  const native = existsSync(NATIVE), mb = (await stat(path)).size / 1e6
  if (!native && mb > MAX_WASM_MB) throw new Error(`This Photoshop file is ${Math.round(mb)} MB; this server opens up to ${MAX_WASM_MB} MB. Open it on the MacBook.`)
  const dir = await mkdtemp(join(tmpdir(), 'oskar-psd-read-'))
  try {
    const out = join(dir, 'out.bin')
    await run(native ? NATIVE : nodeBin(), [...(native ? [] : [WASM_CLI]), 'read-psd', path, out], { maxBuffer: 4 << 20 })
      .catch((e) => { throw new Error(String(e.stderr || e.message).replace(/^craft-image: /, '').trim().slice(0, 300)) })
    const b = await readFile(out), n = b.readUInt32LE(0)
    const meta = JSON.parse(b.subarray(4, 4 + n).toString('utf8'))
    let at = 4 + n
    const take = (len: number) => b.subarray(at, (at += len))
    const layers: PsdLayerRead[] = meta.layers.map((l: Omit<PsdLayerRead, 'rgba'>) => ({ ...l, rgba: take(l.width * l.height * 4) }))
    const merged = meta.merged ? take(meta.merged) : null
    const icc = meta.icc ? Buffer.from(take(meta.icc)) : null
    const toPng = async (rgba: Buffer, w: number, h: number) => {
      const raw = sharp(rgba, { raw: { width: w, height: h, channels: 4 } })
      if (!icc) return raw.png().toBuffer()
      // the file's own profile (Adobe RGB, Display P3, …) travels with the pixels once, then sharp converts to sRGB
      const d = await mkdtemp(join(tmpdir(), 'oskar-icc-'))
      try {
        await writeFile(join(d, 'p.icc'), icc)
        const tagged = await raw.withIccProfile(join(d, 'p.icc'), { attach: true }).png().toBuffer()
        return await sharp(tagged).toColourspace('srgb').png().toBuffer()
      } catch { return sharp(rgba, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer() } finally { await rm(d, { recursive: true, force: true }) }
    }
    return { width: meta.width, height: meta.height, depth: meta.depth, colorMode: meta.colorMode, layers, skipped: meta.skipped, merged, toPng }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
