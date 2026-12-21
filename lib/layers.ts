/**
 * lib/layers.ts — a layered picture (rewritten 18 Dec 2026, Ralph: "the layers are stored in a psd file", "split layers
 * into sublayers, so that we have then only the object", "convert a layer to vectors … while keeping the rest as pixels").
 *
 * One layered picture in a session folder:
 *   <stem>.psd            the picture: layers, groups, names, eyes, opacity, blend modes, vector layers as Smart Objects.
 *                         Written with every change; saved in Photoshop it comes back in with what was done there.
 *   <stem>.png            the same as it looks, for pages, the library and every tool that knows nothing of layers
 *   .layers/<stem>/       each layer's pixels at its own size, cut to what it holds (a vector layer: its SVG too), every
 *                         state of them kept, and a small picture per version
 *   LINEAGE.json          one record per version (`nb3.layerState`): the history. The last one is the picture as it is.
 * A flat picture becomes one the first time it is changed here: the new `<stem>-edit`, its pixels the Background layer;
 * the picture itself is never written over.
 *
 * Every action is one image-op (`layers`), so the editor in IMAGE and the agents' image_ops do the same thing. Layers
 * are named by `id` (or by name, or by place from the bottom). What the model does to layers: lib/layer-edits.ts.
 */
import { AsyncLocalStorage } from 'async_hooks'
import { placesOf, waitsFor, writesOf, type Box } from './layer-places'
import { copyFile, mkdir, readFile, rename, stat, unlink, writeFile } from 'fs/promises'
import { existsSync } from 'fs'
import { basename, dirname, join } from 'path'
import sharp from 'sharp'
import { generateContentRaw } from './gemini'
import { appendLineageLocked, newGenerationId, originFrom, readLineage, withSessionLock } from './lineage-store'
import { resolveInside } from './session-paths'
import type { GenerationRecord, LayerState } from './types'
import { compose, writePsd, type PsdEntry } from './craft/psd-pack'
import { toSvg } from './craft/vector'
import { readPsd } from './craft/psd-read'
import type { EditStep, Light } from './layer-edits'

/** A layer by its id, its name, or its place from the bottom. */
export type LayerRef = string | number

export type LayersAction =
  | { action: 'state' }
  | { action: 'open-psd' }
  /** The whole stack as it should be: names, order, groups, eyes, places, opacity, blend, locks. `note` for the history. */
  | { action: 'set'; layers: LayerState[]; note?: string }
  | { action: 'merge'; layers: LayerRef[] }
  | { action: 'duplicate'; layer: LayerRef }
  | { action: 'group'; layers: LayerRef[]; name?: string }
  /** A picture of the session as a new layer, in the middle, no larger than the frame. */
  | { action: 'image'; file: string }
  /** Another picture in the place of a layer: in its box, in its own proportions. */
  | { action: 'replace'; layer: LayerRef; file: string }
  /** A layer with more pixels in the same box, drawn finer by Nano Banana 3: for one that was made larger. */
  | { action: 'upscale'; layer: LayerRef; size?: '2K' | '4K' }
  | { action: 'extract'; layers: LayerRef[]; outputName?: string }
  | { action: 'flatten'; outputName?: string }
  | { action: 'psd' }
  | { action: 'web' }
  | { action: 'name' }
  /** One layer traced into shapes in its real colours; `preset`: one of craft-trace's own ("16 colors", "sketched art"). */
  | { action: 'vector'; layer: LayerRef; preset?: string }
  /** One layer as Camera Raw's stage developed it (the route's multipart save). */
  | { action: 'develop'; layer: LayerRef; settings?: object; pixels?: { w: number; h: number; left?: number; top?: number; rgba: Buffer } }
  /** Back to a version of the history. */
  | { action: 'restore'; version: string }
  // ── with Nano Banana 3 (lib/layer-edits.ts) ──
  /** What is in the picture, or in one layer: names and boxes to click. */
  | { action: 'objects'; layer?: LayerRef }
  /** About the outlines of some of them, a few at a time. */
  | { action: 'outlines'; layer?: LayerRef; things: { label: string; box: [number, number, number, number] }[] }
  /** One layer into sublayers: the things named get their own (without a prompt: what is there), in a group. */
  | { action: 'split'; layer: LayerRef; prompt?: string; /** Exactly these, at these places (0–1 of the picture), as "objects" found them. */ things?: { label: string; box: [number, number, number, number] }[] }
  /** Things out of a layer at once, with their own pixels: the outlines come from the browser (craft/image-select), in `pixels`
   *  one PNG after the other, its alpha the outline. `box`: where each PNG lies, 0–1 of the layer's file; `bytes`: its length. What
   *  is behind them is painted by `heal`. */
  | { action: 'lift'; layer: LayerRef; at?: [number, number, number, number][]; things: { label: string; box: [number, number, number, number]; place?: [number, number, number, number]; bytes: number; graphic?: boolean }[]; pixels?: { rgba: Buffer } }
  /** Paints what is behind things that were lifted; `at`: their places, so that steps elsewhere go on. No version of its own. */
  | { action: 'heal'; layers: LayerRef[]; at?: [number, number, number, number][]; /** The layer it paints: the one the things came from. */ ground?: string }
  /** One thing out of a layer as its own, what was behind it filled in. */
  | { action: 'cut'; subject: string; layer?: LayerRef; box?: [number, number, number, number] }
  /** A new thing as a layer. */
  | { action: 'add'; prompt: string }
  /** Changes inside one layer: things described, recoloured, removed, moved, resized, turned; and a sentence for all.
   *  Without a layer: the picture as it looks; what changed becomes a layer of its own on top, the others stay. */
  | { action: 'change'; layer?: LayerRef; edits?: EditStep[]; prompt?: string; references?: string[] }
  /** The same moment from another camera (lib/layer-edits.ts SHOTS): the picture becomes one new layer; back in the history. */
  | { action: 'shot'; shot: string }
  /** A layer that was put somewhere by hand made to belong there: contact, shadow, light, what stands in front of it. */
  | { action: 'fit'; layer: LayerRef }
  /** What shows of a layer, painted by hand: a PNG as large as its file, its alpha the mask (the route's multipart save). */
  | { action: 'mask'; layer: LayerRef; pixels?: { rgba: Buffer } }
  /** New light, on one layer or on all that shows. */
  | { action: 'light'; light: Light; prompt?: string }
  /** Another frame, in pixels of the present one: smaller crops, larger goes on (`fill`: the new room is painted). */
  | { action: 'frame'; left: number; top: number; width: number; height: number; fill?: boolean; prompt?: string }

export interface LayersResult {
  /** The layered picture: another name than asked for when a flat picture became one. */
  picture: string
  layers: LayerState[]
  width: number
  height: number
  /** The file the first version was, at its full size: to compare with. */
  original?: string
  /** The history, oldest first; `current` is the one the picture shows. */
  versions?: { id: string; note: string; at: string; thumb?: string; current?: boolean; /** What it holds, so going back shows at once. */ layers?: LayerState[]; frame?: [number, number] }[]
  /** Files written for the user, session-relative. */
  files: string[]
  /** `web`: the picture as page markup — the frame with every layer at its place (skills/scroll-layers). */
  markup?: string
  /** What the user should know ("Photoshop's adjustment layers …"). */
  notes?: string[]
  objects?: { label: string; box: [number, number, number, number]; kind?: 'part' | 'area' | 'graphic'; line?: [number, number][] }[]
  /** The layers this action made or changed, to pick them. */
  touched?: string[]
}

export type ImagesMdEntry = (filename: string, note: string, operation: string) => Promise<void>

const stemOf = (f: string) => basename(f).replace(/\.[^.]+$/, '')
const folderOf = (f: string) => (dirname(f) === '.' ? '' : dirname(f) + '/')
export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'layer'
const clip = (s: string, n = 60) => (s.trim().length > n ? s.trim().slice(0, n - 1).trimEnd() + '…' : s.trim())

/** A layer's pixels: straight RGBA of its box. */
export interface Pixels { rgba: Buffer; left: number; top: number; width: number; height: number }

/** A layered picture, open. */
export interface Doc {
  sessionId: string
  dir: string
  /** The flat picture's file: the layered picture's name in the library. */
  picture: string
  W: number
  H: number
  layers: LayerState[]
  records: GenerationRecord[]
  rec: GenerationRecord | null
  entry: ImagesMdEntry
  /** A flat picture being changed for the first time: its one layer, kept as the version "Original". */
  first?: LayerState[]
}

export const psdOf = (picture: string) => `${folderOf(picture)}${stemOf(picture)}.psd`
const storeOf = (picture: string) => `${folderOf(picture)}.layers/${stemOf(picture)}`
const hasLayers = (r: GenerationRecord) => !!(r.nb3?.layerState?.length || r.nb3?.layers?.length)

/** A record's layers, as they are stored since 18 Dec 2026; an older record's whole-frame files get their box. */
export async function layersOf(dir: string, rec: GenerationRecord): Promise<LayerState[]> {
  const list: LayerState[] = rec.nb3?.layerState?.length ? rec.nb3.layerState.map((l) => ({ ...l })) : (rec.nb3?.layers || []).map((file, i) => ({ file, name: i ? `Layer ${i + 1}` : 'Background' }))
  for (const [i, l] of list.entries()) {
    if (l.id && (l.kind === 'group' || l.width)) continue
    const m = await sharp(join(dir, l.file)).metadata()
    Object.assign(l, { id: l.id || `${i + 1}`, left: Math.round(l.dx || 0), top: Math.round(l.dy || 0), width: m.width!, height: m.height! })
    delete l.dx; delete l.dy
  }
  return list
}

/** Opens a picture: its layers, or none when it is flat. A Photoshop file changed outside comes in first. */
export async function openDoc(dir: string, picture: string, entry: ImagesMdEntry = async () => {}): Promise<Doc> {
  const sessionId = basename(dir)
  const records = (await readLineage(sessionId)).filter((r) => r.resultImage === picture)
  const rec = [...records].reverse().find(hasLayers) || null
  const m = await sharp(join(dir, picture)).metadata(), side = (m.orientation || 1) >= 5
  const doc: Doc = { sessionId, dir, picture, W: side ? m.height! : m.width!, H: side ? m.width! : m.height!, layers: rec ? await layersOf(dir, rec) : [], records: records.filter(hasLayers), rec, entry }
  if (rec) await takeFromPhotoshop(doc)
  return doc
}

/** A flat picture becomes a layered one, under a name of its own, with the first change that works (`save`). */
async function layered(doc: Doc): Promise<Doc> {
  if (doc.rec) return doc
  const from = doc.picture, all = await readLineage(doc.sessionId), names = new Set(all.map((r) => r.resultImage))
  let picture = `${folderOf(from)}${stemOf(from)}-edit.png`
  // a name that was never used: the history of a deleted picture stays in LINEAGE.json
  for (let n = 2; existsSync(join(doc.dir, picture)) || names.has(picture); n++) picture = `${folderOf(from)}${stemOf(from)}-edit-${n}.png`
  const src = join(doc.dir, from), m = await sharp(src).metadata()
  const next: Doc = { ...doc, picture, layers: [], records: [], rec: null }
  let l: LayerState
  if ((m.orientation || 1) === 1 && m.space === 'srgb' && !m.hasAlpha && /^(jpeg|png|webp)$/.test(m.format || '')) {
    // the picture's own file, byte for byte
    const folder = storeOf(picture), file = `${folder}/1-0.${m.format === 'jpeg' ? 'jpg' : m.format}`
    await mkdir(join(doc.dir, folder), { recursive: true })
    await copyFile(src, join(doc.dir, file))
    l = { id: '1', name: 'Background', file, left: 0, top: 0, width: doc.W, height: doc.H }
    await (await import('./layer-edits')).samePicture(next, from, file).catch(() => {})
  } else {
    const { data, info } = await sharp(src).rotate().toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    l = await store(next, { id: '1', name: 'Background' }, { rgba: data, left: 0, top: 0, width: info.width, height: info.height })
  }
  next.rec = {
    id: '', parentImage: from, sourceImages: [from], preset: 'Layers', userPrompt: '', actualPromptSent: '', resultImage: picture,
    timestamp: '', mode: 'decompose', origin: originFrom(all, [from]),
  }
  next.layers = [l]
  next.first = [l]
  return next
}

/** The layer a reference means. */
export function find(doc: Doc, ref: LayerRef | undefined): LayerState {
  const all = doc.layers
  const l = ref === undefined ? undefined
    : typeof ref === 'number' ? all[ref]
    : all.find((x) => x.id === ref) || all.find((x) => x.name.toLowerCase() === ref.toLowerCase())
  if (!l) throw new Error(`no such layer: ${ref} (the picture has ${all.map((x) => x.name).join(', ') || 'none'})`)
  return l
}

/** A layer and everything in it, in order. */
export function within(layers: LayerState[], id: string): LayerState[] {
  const ids = new Set([id])
  return layers.filter((l) => { const inside = ids.has(l.id!) || (l.parent !== undefined && ids.has(l.parent)); if (inside) ids.add(l.id!); return inside })
}

const newId = (layers: LayerState[]) => String(1 + Math.max(0, ...layers.map((l) => Number(l.id) || 0)))

/** A layer as it lies in the picture: its file through its mask, at its box's size, mirrored and turned. */
export async function pixelsOf(doc: Doc, l: LayerState): Promise<Pixels> {
  const { data, info } = await sharp(join(doc.dir, l.file)).toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  if (l.mask) {
    const m = await sharp(join(doc.dir, l.mask)).ensureAlpha().resize(info.width, info.height, { fit: 'fill' }).extractChannel(3).raw().toBuffer()
    for (let i = 0, a = 3; i < m.length; i++, a += 4) data[a] = Math.round((data[a] * m[i]) / 255)
  }
  // a layer's box may be set larger or smaller than its pixels (resized by its handles)
  const w = l.width!, h = l.height!, same = info.width === w && info.height === h
  const rgba = same ? data : l.svg && !l.mask ? await renderSvg(await readFile(join(doc.dir, l.svg), 'utf8'), w, h)
    : await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).resize(w, h, { fit: 'fill', kernel: 'lanczos3' }).raw().toBuffer()
  const p: Pixels = { rgba: l.feather ? await feathered(rgba, w, h, l.feather) : rgba, left: l.left!, top: l.top!, width: w, height: h }
  return l.angle || l.flipX || l.flipY ? turned(p, l.angle || 0, !!l.flipX, !!l.flipY) : p
}

/** Its edge fades out inwards over `by` pixels (as the editor shows it: a blur of what is solid, its inner half). */
async function feathered(rgba: Buffer, w: number, h: number, by: number): Promise<Buffer> {
  const s = Math.max(0.5, by / 2), m = Math.ceil(s * 3), W = w + 2 * m, a = Buffer.alloc(W * (h + 2 * m)), out = Buffer.from(rgba)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) a[(y + m) * W + x + m] = rgba[(y * w + x) * 4 + 3]
  const soft = await sharp(a, { raw: { width: W, height: h + 2 * m, channels: 1 } }).blur(s).extractChannel(0).raw().toBuffer()
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = (y * w + x) * 4 + 3; out[o] = Math.round((out[o] * Math.max(0, soft[(y + m) * W + x + m] * 2 - 255)) / 255) }
  return out
}

/** Mirrored and turned about the middle; the box becomes the one around it. */
async function turned(p: Pixels, angle: number, flipX: boolean, flipY: boolean): Promise<Pixels> {
  const raw = { width: p.width, height: p.height, channels: 4 as const }
  const flipped = flipX || flipY ? await sharp(p.rgba, { raw }).flop(flipX).flip(flipY).raw().toBuffer() : p.rgba
  if (!(angle % 360)) return { ...p, rgba: flipped }
  // colour and clearness turn together: no dark or light seam at the edges
  const pre = Buffer.from(flipped)
  for (let i = 0; i < pre.length; i += 4) { const a = pre[i + 3]; if (a < 255) for (let c = 0; c < 3; c++) pre[i + c] = Math.round((pre[i + c] * a) / 255) }
  const r = (angle * Math.PI) / 180, cos = Math.cos(r), sin = Math.sin(r)
  const { data, info } = await sharp(pre, { raw }).affine([[cos, -sin], [sin, cos]], { background: { r: 0, g: 0, b: 0, alpha: 0 }, interpolator: sharp.interpolators.bicubic }).raw().toBuffer({ resolveWithObject: true })
  for (let i = 0; i < data.length; i += 4) { const a = data[i + 3]; if (a && a < 255) for (let c = 0; c < 3; c++) data[i + c] = Math.min(255, Math.round((data[i + c] * 255) / a)) }
  return { rgba: data, width: info.width, height: info.height, left: Math.round(p.left + (p.width - info.width) / 2), top: Math.round(p.top + (p.height - info.height) / 2) }
}

/** A drawing mirrored and turned like its layer, in the box around it. */
export function turnedSvg(svg: string, l: LayerState, box: { width: number; height: number }): string {
  if (!l.angle && !l.flipX && !l.flipY) return svg
  const w = l.width!, h = l.height!, head = svg.match(/<svg[^>]*>/)![0], vb = head.match(/viewBox="([^"]+)"/)?.[1] || `0 0 ${parseFloat(head.match(/\swidth="([\d.]+)/)?.[1] || String(w))} ${parseFloat(head.match(/\sheight="([\d.]+)/)?.[1] || String(h))}`
  const inner = svg.slice(svg.indexOf(head) + head.length, svg.lastIndexOf('</svg>'))
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${box.width}" height="${box.height}" viewBox="0 0 ${box.width} ${box.height}"><g transform="translate(${box.width / 2} ${box.height / 2}) rotate(${l.angle || 0}) scale(${l.flipX ? -1 : 1} ${l.flipY ? -1 : 1}) translate(${-w / 2} ${-h / 2})"><svg width="${w}" height="${h}" viewBox="${vb}" preserveAspectRatio="none">${inner}</svg></g></svg>`
}

const renderSvg = (svg: string, w: number, h: number) => sharp(Buffer.from(svg), { density: 72, limitInputPixels: false }).resize(w, h, { fit: 'fill' }).ensureAlpha().raw().toBuffer()
export const png = (p: { rgba: Buffer; width: number; height: number }) => sharp(p.rgba, { raw: { width: p.width, height: p.height, channels: 4 } }).png({ compressionLevel: 4 })

/** Whether nothing of it is see-through. */
export function isOpaque(rgba: Buffer): boolean {
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) return false
  return true
}

/** Cut to what is not clear. */
function trimmed(p: Pixels): Pixels {
  const { rgba, width: w, height: h } = p
  let x0 = w, y0 = h, x1 = -1, y1 = -1
  for (let y = 0; y < h; y++) {
    const row = y * w * 4
    let a = 0
    while (a < w && rgba[row + a * 4 + 3] === 0) a++
    if (a === w) continue
    let b = w - 1
    while (rgba[row + b * 4 + 3] === 0) b--
    if (a < x0) x0 = a
    if (b > x1) x1 = b
    if (y < y0) y0 = y
    y1 = y
  }
  if (x1 < 0) return { rgba: Buffer.alloc(4), left: p.left, top: p.top, width: 1, height: 1 }
  if (!x0 && !y0 && x1 === w - 1 && y1 === h - 1) return p
  const W = x1 - x0 + 1, H = y1 - y0 + 1, out = Buffer.allocUnsafe(W * H * 4)
  for (let y = 0; y < H; y++) rgba.copy(out, y * W * 4, ((y + y0) * w + x0) * 4, ((y + y0) * w + x0 + W) * 4)
  return { rgba: out, left: p.left + x0, top: p.top + y0, width: W, height: H }
}

/** Writes a layer's pixels to a file of their own (earlier ones stay: the history shows them) → the layer with its box. */
export async function store(doc: Doc, l: LayerState | Omit<LayerState, 'file'>, px: Pixels): Promise<LayerState> {
  const p = trimmed(px), folder = storeOf(doc.picture)
  await mkdir(join(doc.dir, folder), { recursive: true })
  let n = 1
  while (existsSync(join(doc.dir, `${folder}/${l.id}-${n}.png`))) n++
  const file = `${folder}/${l.id}-${n}.png`
  await writeFile(join(doc.dir, file), await png(p).toBuffer(), { flag: 'wx' })
  const out: LayerState = { ...l, file, left: p.left, top: p.top, width: p.width, height: p.height }
  // its new pixels are as it lay in the picture: mask, mirror and turn are in them
  delete out.web; delete out.svg; delete out.mask; delete out.feather; delete out.angle; delete out.flipX; delete out.flipY
  if (out.kind === 'vector') delete out.kind
  return out
}

/** The names of a record's layers, groups left out. */
export const layerNames = (rec: GenerationRecord): string[] =>
  rec.nb3?.layerState?.length ? rec.nb3.layerState.filter((l) => l.kind !== 'group').map((l) => l.name) : (rec.nb3?.layers || []).map((_, i) => (i ? `Layer ${i + 1}` : 'Background'))

/** The layers that show, bottom to top, each with its groups' eye and opacity. */
export function shown(layers: LayerState[]): LayerState[] {
  const byId = new Map(layers.map((l) => [l.id!, l]))
  return layers.filter((l) => l.kind !== 'group').flatMap((l) => {
    let opacity = l.opacity ?? 1, hidden = !!l.hidden
    for (let g = l.parent ? byId.get(l.parent) : undefined; g; g = g.parent ? byId.get(g.parent) : undefined) { opacity *= g.opacity ?? 1; hidden ||= !!g.hidden }
    return hidden ? [] : [{ ...l, opacity }]
  })
}

/** The picture as it looks (or only some of its layers): raw RGBA of the whole frame. */
export async function flat(doc: Doc, layers = doc.layers, cache = new Map<string, Pixels>()): Promise<Buffer> {
  const on = shown(layers)
  const px = await Promise.all(on.map(async (l) => cache.get(l.id!) || pixelsOf(doc, l)))
  return compose(doc.W, doc.H, on.map((l, i) => ({ ...px[i], opacity: l.opacity, blend: l.blend })))
}

// ── saving ──────────────────────────────────────────────────────────────────

const stampOf = async (file: string) => { const s = await stat(file); return `${s.size}-${Math.round(s.mtimeMs)}` }
const psdJobs = new Map<string, { again?: () => Promise<void>; run: Promise<void> }>()

/** Waits until a picture's Photoshop file is written. */
export const psdWritten = async (dir: string, picture: string) => { for (let j; (j = psdJobs.get(join(dir, psdOf(picture)))); ) await j.run }

/** Writes the Photoshop file after a change, one at a time per picture, always the newest state. */
function queuePsd(doc: Doc, layers: LayerState[]) {
  const key = join(doc.dir, psdOf(doc.picture))
  const write = async () => {
    const px = new Map<string, Pixels>()
    for (const l of layers) if (l.kind !== 'group') px.set(l.id!, await pixelsOf(doc, l))
    const entries: PsdEntry[] = []
    const add = async (parent: string | undefined): Promise<void> => {
      for (const l of layers.filter((x) => x.parent === parent)) {
        const common = { id: Number(l.id) || undefined, name: l.name, opacity: Math.round(255 * (l.opacity ?? 1)), visible: !l.hidden, blendMode: l.blend }
        if (l.kind === 'group') { entries.push({ kind: 'group', ...common }); await add(l.id); entries.push({ kind: 'end' }) }
        else entries.push({ kind: 'layer', ...common, ...px.get(l.id!)!, ...(l.svg && !l.mask && !l.feather ? { svg: turnedSvg(await readFile(join(doc.dir, l.svg), 'utf8'), l, px.get(l.id!)!) } : {}) })
      }
    }
    await add(undefined)
    await writePsd(key, doc.W, doc.H, entries, await flat(doc, layers, px))
    await writeFile(join(doc.dir, storeOf(doc.picture), 'psd-written'), await stampOf(key))
  }
  const job = psdJobs.get(key)
  if (job) { job.again = write; return }
  const j: { again?: () => Promise<void>; run: Promise<void> } = { run: Promise.resolve() }
  j.run = (async () => {
    let next: (() => Promise<void>) | undefined = write
    while (next) {
      await next().catch((e) => console.error(`[layers] ${key}:`, e instanceof Error ? e.message : e))
      next = j.again; j.again = undefined
    }
    psdJobs.delete(key)
  })()
  psdJobs.set(key, j)
}

/** A version: the flat picture, its small picture, its record, and the Photoshop file behind it. */
export async function save(doc: Doc, layers: LayerState[], note: string, o: { sent?: string; version?: string } = {}): Promise<void> {
  if (stepNow.getStore()?.stopped) throw new Error('Stopped')
  for (const l of layers) if (l.kind !== 'group' && (!resolveInside(doc.dir, l.file) || !existsSync(join(doc.dir, l.file)))) throw new Error(`no such layer file: ${l.file}`)
  const folder = storeOf(doc.picture)
  await mkdir(join(doc.dir, folder), { recursive: true })
  if (doc.first) {
    const first = doc.first, from = doc.rec!.parentImage!, id = newGenerationId(), m = await sharp(join(doc.dir, first[0].file)).metadata()
    await sharp(join(doc.dir, first[0].file)).resize(480, 480, { fit: 'inside' }).webp({ quality: 85 }).toFile(join(doc.dir, `${folder}/v-${id}.webp`))
    const rec: GenerationRecord = { ...doc.rec!, id, timestamp: new Date().toISOString(), preset: 'Original', nb3: { layers: [first[0].file], layerState: first, frame: [m.width!, m.height!], psdFile: psdOf(doc.picture) } }
    await withSessionLock(doc.sessionId, () => appendLineageLocked(doc.sessionId, rec))
    await doc.entry(doc.picture, `${from} opened for editing in layers (${psdOf(doc.picture)})`, 'layers')
    doc.first = undefined; doc.rec = rec; doc.records.push(rec)
  }
  const id = newGenerationId(), whole = await flat(doc, layers)
  const opaque = isOpaque(whole)
  const pic = sharp(whole, { raw: { width: doc.W, height: doc.H, channels: 4 } }), tmp = join(doc.dir, `${folder}/flat-${id}.png`)
  await Promise.all([
    (opaque ? pic.clone().removeAlpha() : pic.clone()).png({ compressionLevel: 4 }).toFile(tmp).then(() => rename(tmp, join(doc.dir, doc.picture))),
    o.version ? null : pic.clone().resize(480, 480, { fit: 'inside' }).webp({ quality: 85 }).toFile(join(doc.dir, `${folder}/v-${id}.webp`)),
  ])
  const prev = doc.rec!
  const rec: GenerationRecord = {
    ...prev, id, timestamp: new Date().toISOString(), preset: note, userPrompt: o.sent ?? '', actualPromptSent: o.sent ?? '', versionOf: o.version,
    nb3: { ...prev.nb3, layers: layers.filter((l) => l.file).map((l) => l.file), layerState: layers, frame: [doc.W, doc.H], psdFile: psdOf(doc.picture) },
  }
  await withSessionLock(doc.sessionId, () => appendLineageLocked(doc.sessionId, rec))
  doc.layers = layers; doc.rec = rec; doc.records.push(rec)
  queuePsd(doc, layers)
}

function versions(doc: Doc): LayersResult['versions'] {
  const current = doc.rec?.versionOf || doc.rec?.id
  // a version that was amended afterwards (what was behind a lifted thing is painted) shows what it became
  const last = new Map(doc.records.filter((r) => r.versionOf).map((r) => [r.versionOf!, r]))
  return doc.records.filter((r) => !r.versionOf).map((r0) => {
    const r = { ...(last.get(r0.id) || r0), id: r0.id, preset: r0.preset, timestamp: r0.timestamp }
    const thumb = `${storeOf(doc.picture)}/v-${r.id}.webp`
    return { id: r.id, note: r.preset || 'Layers', at: r.timestamp, ...(existsSync(join(doc.dir, thumb)) ? { thumb } : {}), ...(r.id === current ? { current: true } : {}), ...(r.nb3?.layerState?.every((l) => l.kind === 'group' || l.width) && r.nb3.frame ? { layers: r.nb3.layerState, frame: r.nb3.frame } : {}) }
  })
}

/** The first version, when it was one picture. */
function firstFile(doc: Doc): string | undefined {
  const ls = doc.records[0]?.nb3?.layerState
  return ls?.length === 1 ? ls[0].file : undefined
}

// ── Photoshop files ─────────────────────────────────────────────────────────

/** Layers of a Photoshop file into a picture's store → its layers. */
async function layersFromPsd(doc: Doc, file: string): Promise<{ layers: LayerState[]; notes: string[]; merged: Buffer | null }> {
  const p = await readPsd(file), notes: string[] = []
  if (p.layers.length > 400) throw new Error(`${p.layers.length} layers: merge some in Photoshop first (400 at most)`)
  doc.W = p.width; doc.H = p.height
  const used = new Set<string>(), ids = new Map<number, string>()
  let free = 1 + Math.max(0, ...p.layers.map((l) => (l.id < 1e6 ? l.id : 0)))
  const layers: LayerState[] = []
  for (const l of p.layers) {
    const id = l.id > 0 && l.id < 1e6 && !used.has(String(l.id)) ? String(l.id) : String(free++)
    used.add(id); ids.set(l.n, id)
    const blend = l.blend.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase()
    const common = {
      id, name: (l.name || 'Layer').trim().slice(0, 60), ...(l.parent ? { parent: ids.get(l.parent) } : {}), ...(l.visible ? {} : { hidden: true }),
      ...(l.opacity < 254 ? { opacity: +(l.opacity / 255).toFixed(3) } : {}), ...(['normal', 'pass-through'].includes(blend) ? {} : { blend }),
    }
    if (l.group) { layers.push({ ...common, kind: 'group', file: '' }); continue }
    if (l.svg) { layers.push(await storeSvg(doc, common, l.svg, l)); continue }
    const rgba = await sharp(await p.toPng(l.rgba, l.width, l.height)).ensureAlpha().raw().toBuffer()
    layers.push(await store(doc, common, { rgba, left: l.left, top: l.top, width: l.width, height: l.height }))
  }
  if (p.skipped.length) notes.push(`Without pixels of their own, so not layers here: ${p.skipped.slice(0, 6).join(', ')}${p.skipped.length > 6 ? ` and ${p.skipped.length - 6} more` : ''}.`)
  return { layers, notes, merged: p.merged ? await sharp(await p.toPng(p.merged, p.width, p.height)).ensureAlpha().raw().toBuffer() : null }
}

/** A vector layer: its SVG and the SVG's rendering at the box's size, both files. */
async function storeSvg(doc: Doc, l: LayerState | Omit<LayerState, 'file'>, svg: string, box: { left: number; top: number; width: number; height: number }): Promise<LayerState> {
  const folder = storeOf(doc.picture)
  await mkdir(join(doc.dir, folder), { recursive: true })
  let n = 1
  while (existsSync(join(doc.dir, `${folder}/${l.id}-${n}.png`))) n++
  const file = `${folder}/${l.id}-${n}.png`, out = file.replace(/png$/, 'svg')
  await writeFile(join(doc.dir, out), svg)
  await writeFile(join(doc.dir, file), await png({ rgba: await renderSvg(svg, box.width, box.height), width: box.width, height: box.height }).toBuffer())
  return { ...l, kind: 'vector', file, svg: out, left: box.left, top: box.top, width: box.width, height: box.height, web: undefined, mask: undefined, feather: undefined, angle: undefined, flipX: undefined, flipY: undefined }
}

/** The Photoshop file was saved outside Oskar: what was done there becomes a version. */
async function takeFromPhotoshop(doc: Doc) {
  const file = join(doc.dir, psdOf(doc.picture)), written = join(doc.dir, storeOf(doc.picture), 'psd-written')
  if (psdJobs.has(file)) return
  if (!existsSync(file)) { queuePsd(doc, doc.layers); return }
  const ours = await readFile(written, 'utf8').catch(() => null)
  if (ours === null) { if (doc.records.some((r) => r.nb3?.psdFile === psdOf(doc.picture))) return; await keepOriginal(file); queuePsd(doc, doc.layers); return }
  if (ours === await stampOf(file)) return
  const { layers } = await layersFromPsd(doc, file)
  if (layers.some((l) => l.kind !== 'group')) await save(doc, layers, 'Saved in Photoshop')
}

/** A Photoshop file from outside is never written over: it stays as `<stem>-original.psd`. */
async function keepOriginal(file: string) {
  let to = file.replace(/(\.ps[db])$/i, '-original$1')
  for (let n = 2; existsSync(to); n++) to = file.replace(/(\.ps[db])$/i, `-original-${n}$1`)
  await rename(file, to)
}

/** An uploaded Photoshop file opens as a layered picture. */
export async function openPsd(dir: string, psd: string, entry: ImagesMdEntry = async () => {}): Promise<LayersResult> {
  const file = resolveInside(dir, psd)
  if (!file || !existsSync(file)) throw new Error(`no such file: ${psd}`)
  let picture = `${folderOf(psd)}${stemOf(psd)}.png`
  for (let n = 2; existsSync(join(dir, picture)); n++) picture = `${folderOf(psd)}${stemOf(psd)}-${n}.png`
  const doc: Doc = { sessionId: basename(dir), dir, picture, W: 0, H: 0, layers: [], records: [], rec: null, entry }
  const { layers, notes, merged } = await layersFromPsd(doc, file)
  if (!layers.some((l) => l.kind !== 'group')) {
    if (!merged) throw new Error(`${psd} has neither layers nor a saved picture`)
    layers.push(await store(doc, { id: '1', name: 'Background' }, { rgba: merged, left: 0, top: 0, width: doc.W, height: doc.H }))
  }
  if (psdOf(picture) === psd) await keepOriginal(file)
  doc.rec = { id: '', parentImage: psd, sourceImages: [psd], preset: '', userPrompt: '', actualPromptSent: '', resultImage: picture, timestamp: '', mode: 'decompose', origin: 'client' }
  await save(doc, layers, 'Photoshop file')
  return { picture, layers, notes, width: doc.W, height: doc.H, files: [picture], versions: versions(doc) }
}

// ── pages ───────────────────────────────────────────────────────────────────

const pct = (n: number, of: number) => `${+((n / of) * 100).toFixed(3)}%`
const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

/**
 * The layers as a page shows them (skills/scroll-layers): one frame in the picture's proportions, each layer at its
 * place in percent, the depth evenly from back to front (the page's author tunes it). Switched-off layers stay out.
 */
export function layersMarkup(picture: string, layers: LayerState[], W: number, H: number): string {
  const on = layers.filter((l) => l.web && !l.hidden), stem = slug(stemOf(picture))
  return [
    `<div class="ol-frame" style="--ol-w:${W};--ol-h:${H}">`,
    ...on.map((l, i) => {
      const w = l.web!, depth = i === 0 ? 0 : +(0.15 + 0.85 * (i / (on.length - 1))).toFixed(2)
      return `  <img src="${attr(w.file)}" alt="" width="${w.w}" height="${w.h}" style="left:${pct(w.x, W)};top:${pct(w.y, H)};width:${pct(w.w, W)}" data-ol-depth="${depth}" data-slot="${stem}-${slug(l.name)}" data-usage="${i === 0 ? 'background' : 'layer'}"> <!-- ${l.name.replace(/--/g, '-')} -->`
    }),
    '</div>',
  ].join('\n')
}

/** A free name beside the picture: `<stem>-<what>.png`, `-2`, … */
function freeName(dir: string, picture: string, what: string): string {
  for (let n = 1; ; n++) {
    const name = `${folderOf(picture)}${stemOf(picture)}-${what}${n > 1 ? '-' + n : ''}.png`
    if (!existsSync(join(dir, name))) return name
  }
}

/** Some layers as a picture of their own in the library. */
async function asPicture(doc: Doc, layers: LayerState[], outputName: string | undefined, what: string, note: string): Promise<string> {
  const out = outputName || freeName(doc.dir, doc.picture, what)
  if (!resolveInside(doc.dir, out)) throw new Error(`not a file inside the session folder: ${out}`)
  await png({ rgba: await flat(doc, layers), width: doc.W, height: doc.H }).toFile(join(doc.dir, out))
  await doc.entry(out, note, 'layers')
  await withSessionLock(doc.sessionId, async () => appendLineageLocked(doc.sessionId, {
    id: newGenerationId(), parentImage: doc.picture, sourceImages: [doc.picture], preset: 'Layer as picture', userPrompt: note, actualPromptSent: note,
    resultImage: out, timestamp: new Date().toISOString(), mode: 'edit', origin: originFrom(await readLineage(doc.sessionId), [doc.picture]),
  }))
  return out
}

/** Oskar's text model names the layers: one or two words each, what the thing is ("Coffee", "Napkin"). */
export async function nameLayers(files: { path: string }[]): Promise<string[]> {
  const parts: any[] = [{ text: `Here are the ${files.length} layers of one picture, bottom to top. Name each layer by the thing it holds, in one or two plain English words ("Coffee", "Napkin", "Back wall"). The first is the background behind everything. Answer with a JSON array of ${files.length} strings, nothing else.` }]
  for (const f of files) parts.push({ inlineData: { mimeType: 'image/jpeg', data: (await sharp(f.path).resize(512, 512, { fit: 'inside' }).flatten({ background: '#808080' }).jpeg({ quality: 80 }).toBuffer()).toString('base64') } })
  const names = await askJson<string[]>(parts)
  if (!Array.isArray(names) || names.length !== files.length) throw new Error('naming the layers: the text model answered something else')
  return names.map((n) => String(n).trim().slice(0, 40))
}

/** A question to Oskar's text model that is answered in JSON. */
export async function askJson<T>(parts: any[], quick = false, again = 2): Promise<T> {
  const r = await generateContentRaw({ contents: [{ role: 'user', parts }], generationConfig: { temperature: 0.2, maxOutputTokens: 8192, responseMimeType: 'application/json', ...(quick ? { thinkingConfig: { thinkingLevel: 'LOW' } } : {}) } }, process.env.OSKAR_TEXT_MODEL || 'gemini-3.8-flash')
  if (!r.ok) throw new Error(`Oskar's text model: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`)
  const text = ((await r.json()).candidates?.[0]?.content?.parts || []).map((p: any) => p.text || '').join('')
  const a = Math.min(...['[', '{'].map((c) => text.indexOf(c)).filter((i) => i >= 0))
  try { return JSON.parse(text.slice(a, Math.max(text.lastIndexOf(']'), text.lastIndexOf('}')) + 1)) as T } catch (e) {
    // now and then an answer breaks off or has a stray quote in it: asked again it is right
    if (again > 0) return askJson(parts, quick, again - 1)
    throw new Error(`Oskar's text model answered no readable list (${(e as Error).message.slice(0, 80)})`)
  }
}

// ── the actions ─────────────────────────────────────────────────────────────

const CHANGES = new Set(['merge', 'duplicate', 'group', 'image', 'replace', 'upscale', 'vector', 'develop', 'mask', 'lift', 'heal', 'split', 'cut', 'add', 'change', 'fit', 'shot', 'light', 'frame', 'set', 'name'])

/** The steps at work on each picture, whoever asks (the editor, another tab, CD). One that changes only some places (`at`)
 *  waits for those before it that touch them; every other one waits for all. */
const steps: Map<string, { done: Promise<unknown>; at?: Box[]; writes?: string[] }[]> = ((globalThis as any).__oskarStepsAt ??= new Map())
/** The step this call belongs to: one that was stopped meanwhile saves nothing any more. */
export const stepNow = new AsyncLocalStorage<{ stopped?: boolean }>()
const saving: Map<string, Promise<unknown>> = ((globalThis as any).__oskarSaving ??= new Map())
/** Lays a change on the picture as it is now, one after the other: another step may have changed it elsewhere meanwhile. */
export async function onNow<T>(doc: Doc, f: (now: Doc) => Promise<T>): Promise<T> {
  const key = join(doc.dir, doc.picture), mine = (saving.get(key) || Promise.resolve()).catch(() => {}).then(async () => {
    if (doc.first) return f(doc)
    const now = await openDoc(doc.dir, doc.picture, doc.entry), r = await f(now)
    doc.layers = now.layers; doc.rec = now.rec; doc.records = now.records
    return r
  })
  saving.set(key, mine)
  try { return await mine } finally { if (saving.get(key) === mine) saving.delete(key) }
}

export async function runLayersAction(dir: string, picture: string, a: LayersAction, entry: ImagesMdEntry): Promise<LayersResult> {
  if (['state', 'objects', 'outlines', 'psd', 'extract', 'flatten'].includes(a.action)) return step(dir, picture, a, entry)
  const key = join(dir, picture), list = steps.get(key) || [], at = placesOf(a), writes = writesOf(a as Parameters<typeof writesOf>[0])
  const me = { at, writes, done: Promise.allSettled(list.filter((s) => waitsFor(s, { at, writes })).map((s) => s.done)).then(() => step(dir, picture, a, entry)) }
  steps.set(key, [...list, me])
  try { return await me.done } finally { const left = (steps.get(key) || []).filter((s) => s !== me); if (left.length) steps.set(key, left); else steps.delete(key) }
}

async function step(dir: string, picture: string, a: LayersAction, entry: ImagesMdEntry): Promise<LayersResult> {
  if (a.action === 'open-psd') {
    const o = await openPsd(dir, picture, entry)
    await entry(o.picture, `${picture} opened: ${o.layers.length} layers`, 'layers')
    return o
  }
  let doc = await openDoc(dir, picture, entry)
  const files: string[] = []
  let touched: string[] | undefined
  const done = (more: Partial<LayersResult> = {}): LayersResult => ({ picture: doc.picture, layers: doc.layers, width: doc.W, height: doc.H, versions: versions(doc), original: firstFile(doc), files, touched, ...more })
  if (a.action === 'state') return done()
  if (a.action === 'objects' || a.action === 'outlines') {
    const { objectsIn, outlinesIn } = await import('./layer-edits'), l = a.layer === undefined ? undefined : find(doc, a.layer)
    return done({ objects: a.action === 'objects' ? await objectsIn(doc, l) : await outlinesIn(doc, l, a.things) })
  }
  if (CHANGES.has(a.action)) doc = await layered(doc)
  if (!doc.rec) throw new Error(`${picture} has no layers yet (split it, or change something in it first)`)
  const put = (list: LayerState[], i: number, ...items: LayerState[]) => [...list.slice(0, i), ...items, ...list.slice(i)]

  switch (a.action) {
    case 'set':
      await save(doc, a.layers, clip(a.note || 'Layers arranged'))
      return done()

    case 'merge': {
      const ids = new Set(a.layers.flatMap((r) => within(doc.layers, find(doc, r).id!).map((l) => l.id!)))
      const list = doc.layers.filter((l) => ids.has(l.id!)), px = list.filter((l) => l.kind !== 'group')
      if (px.length < 2) throw new Error('merge needs two layers or more')
      const top = px[px.length - 1], outer = list.find((l) => !l.parent || !ids.has(l.parent))!
      const rgba = await flat(doc, list.map((l) => (l.parent && !ids.has(l.parent) ? { ...l, parent: undefined } : l)))
      const one = await store(doc, { id: newId(doc.layers), name: clip(a.layers.length === 1 ? find(doc, a.layers[0]).name : px.map((l) => l.name).join(' + '), 40), parent: outer.parent }, { rgba, left: 0, top: 0, width: doc.W, height: doc.H })
      const layers = doc.layers.flatMap((l) => (l.id === top.id ? [one] : ids.has(l.id!) ? [] : [l]))
      await save(doc, layers, `Merged: ${one.name}`)
      touched = [one.id!]
      return done()
    }

    case 'duplicate': {
      const l = find(doc, a.layer), block = within(doc.layers, l.id!), ids = new Map<string, string>()
      let n = Number(newId(doc.layers))
      for (const b of block) ids.set(b.id!, String(n++))
      const copies = block.map((b) => ({ ...b, id: ids.get(b.id!)!, parent: b.parent && ids.has(b.parent) ? ids.get(b.parent) : b.parent, name: b === block[0] ? clip(`${b.name} copy`, 40) : b.name, web: undefined }))
      await save(doc, put(doc.layers, doc.layers.indexOf(block[block.length - 1]) + 1, ...copies), `Duplicated: ${l.name}`)
      touched = [copies[0].id]
      return done()
    }

    case 'group': {
      const picked = a.layers.map((r) => find(doc, r)), blocks = new Set(picked.flatMap((l) => within(doc.layers, l.id!).map((x) => x.id!)))
      const g: LayerState = { id: newId(doc.layers), name: a.name?.trim().slice(0, 40) || 'Group', kind: 'group', file: '', parent: picked[0].parent }
      const inside = doc.layers.filter((l) => blocks.has(l.id!)).map((l) => (picked.includes(l) ? { ...l, parent: g.id } : l))
      const last = Math.max(...picked.map((l) => doc.layers.indexOf(l)))
      const before = doc.layers.slice(0, last + 1).filter((l) => !blocks.has(l.id!)), after = doc.layers.slice(last + 1).filter((l) => !blocks.has(l.id!))
      await save(doc, [...before, g, ...inside, ...after], `Grouped: ${g.name}`)
      touched = [g.id!]
      return done()
    }

    case 'image': {
      const file = resolveInside(doc.dir, a.file)
      if (!file || !existsSync(file)) throw new Error(`no such picture: ${a.file}`)
      const svg = /\.svg$/i.test(a.file) ? await readFile(file, 'utf8') : null
      const m = await sharp(file).rotate().toBuffer({ resolveWithObject: true }).then((r) => r.info)
      const k = svg ? Math.min(1, doc.W * 0.5 / m.width, doc.H * 0.5 / m.height) : Math.min(1, doc.W / m.width, doc.H / m.height), w = Math.round(m.width * k), h = Math.round(m.height * k)
      const box = { left: Math.round((doc.W - w) / 2), top: Math.round((doc.H - h) / 2), width: w, height: h }, named = { id: newId(doc.layers), name: clip(stemOf(a.file), 40) }
      const l = svg ? await storeSvg(doc, named, svg, box)
        : await store(doc, named, { ...box, rgba: await sharp(file).rotate().resize(w, h, { fit: 'fill' }).toColourspace('srgb').ensureAlpha().raw().toBuffer() })
      await save(doc, [...doc.layers, l], `Added: ${l.name}`)
      touched = [l.id!]
      return done()
    }

    case 'replace': {
      const l = find(doc, a.layer), file = resolveInside(doc.dir, a.file)
      if (l.kind === 'group') throw new Error('pick the layer in the group that should be replaced')
      if (!file || !existsSync(file)) throw new Error(`no such picture: ${a.file}`)
      const { data, info } = await sharp(file, /\.svg$/i.test(a.file) ? { density: 300 } : {}).rotate().toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true })
      const made = await store(doc, { id: l.id!, name: clip(stemOf(a.file), 40), parent: l.parent, opacity: l.opacity, blend: l.blend, hidden: l.hidden }, { rgba: data, left: 0, top: 0, width: info.width, height: info.height })
      // all its pixels stay in the file; the box is as large as fits into the old one
      const k = Math.min(l.width! / info.width, l.height! / info.height), w = info.width * k, h = info.height * k
      const at = { left: Math.round(l.left! + (l.width! - w) / 2 + made.left! * k), top: Math.round(l.top! + (l.height! - h) / 2 + made.top! * k), width: Math.max(1, Math.round(made.width! * k)), height: Math.max(1, Math.round(made.height! * k)) }
      await save(doc, doc.layers.map((x) => (x.id === l.id ? { ...made, ...at } : x)), `Replaced: ${l.name} by ${made.name}`)
      touched = [l.id!]
      return done()
    }

    case 'upscale': {
      const l = find(doc, a.layer)
      if (l.kind === 'group' || l.svg) throw new Error(l.svg ? `"${l.name}" is a drawing: it is sharp at any size` : 'pick a layer in the group')
      const { upscaleWithModel } = await import('./nb3-actions'), folder = storeOf(doc.picture), src = sharp(join(doc.dir, l.file)).toColourspace('srgb').ensureAlpha()
      const { data, info } = await src.raw().toBuffer({ resolveWithObject: true }), solid = isOpaque(data), stem = join(doc.dir, `${folder}/up-${newGenerationId()}`)
      await png({ rgba: data, width: info.width, height: info.height }).flatten({ background: '#808080' }).toFile(`${stem}-in.png`)
      const size = a.size || (Math.max(info.width, info.height) >= 1900 ? '4K' : '2K'), up = await upscaleWithModel(`${stem}-in.png`, `${stem}-out`, size), m = await sharp(up.file).metadata()
      const w = m.width!, h = Math.round((w * info.height) / info.width), rgb = await sharp(up.file).removeAlpha().resize(w, h, { fit: 'fill' }).raw().toBuffer()
      const alpha = solid ? null : await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).extractChannel(3).resize(w, h, { fit: 'fill', kernel: 'lanczos3' }).raw().toBuffer(), rgba = Buffer.alloc(w * h * 4)
      for (let i = 0; i < w * h; i++) { rgba[i * 4] = rgb[i * 3]; rgba[i * 4 + 1] = rgb[i * 3 + 1]; rgba[i * 4 + 2] = rgb[i * 3 + 2]; rgba[i * 4 + 3] = alpha ? alpha[i] : 255 }
      await Promise.all([unlink(`${stem}-in.png`), unlink(up.file)].map((x) => x.catch(() => {})))
      let n = 1
      while (existsSync(join(doc.dir, `${folder}/${l.id}-${n}.png`))) n++
      const file = `${folder}/${l.id}-${n}.png`
      await writeFile(join(doc.dir, file), await png({ rgba, width: w, height: h }).toBuffer(), { flag: 'wx' })
      await save(doc, doc.layers.map((x) => (x.id === l.id ? { ...x, file, web: undefined } : x)), `Finer: ${l.name}, ${w} × ${h}`)
      touched = [l.id!]
      return done()
    }

    case 'extract': {
      const picked = a.layers.map((r) => find(doc, r)), ids = new Set(picked.flatMap((l) => within(doc.layers, l.id!).map((x) => x.id!)))
      const names = picked.map((l) => l.name)
      files.push(await asPicture(doc, doc.layers.filter((l) => ids.has(l.id!)).map((l) => (picked.includes(l) ? { ...l, hidden: false, parent: undefined } : l)), a.outputName, slug(names.join('-')), `${names.join(' + ')} from ${doc.picture}`))
      return done()
    }

    case 'flatten':
      files.push(await asPicture(doc, doc.layers, a.outputName, 'flat', `${doc.picture} flattened (the layers that are on)`))
      return done()

    case 'psd':
      await psdWritten(doc.dir, doc.picture)
      if (!existsSync(join(doc.dir, psdOf(doc.picture)))) { queuePsd(doc, doc.layers); await psdWritten(doc.dir, doc.picture) }
      if (!existsSync(join(doc.dir, psdOf(doc.picture)))) throw new Error('the Photoshop file could not be written (see the server log)')
      files.push(psdOf(doc.picture))
      return done()

    case 'web': {
      // per layer: WebP cut to what it holds (a vector layer: its SVG), with its place in the frame
      const out = `${folderOf(doc.picture)}${stemOf(doc.picture)}-web`
      await mkdir(join(doc.dir, out), { recursive: true })
      const layers = [...doc.layers]
      let n = 0
      for (const [i, l] of layers.entries()) {
        if (l.kind === 'group') continue
        const drawn = l.svg && !l.mask && !l.feather, file = `${out}/${String(++n).padStart(2, '0')}-${slug(l.name)}.${drawn ? 'svg' : 'webp'}`
        const p = await pixelsOf(doc, l)
        if (drawn) await writeFile(join(doc.dir, file), turnedSvg(await readFile(join(doc.dir, l.svg!), 'utf8'), l, p))
        else await png(p).webp({ quality: 88, alphaQuality: 95 }).toFile(join(doc.dir, file))
        layers[i] = { ...l, web: { file, x: p.left, y: p.top, w: p.width, h: p.height } }
        files.push(file)
      }
      const on = new Map(shown(layers).map((l) => [l.id!, l]))
      const rec = { ...doc.rec, nb3: { ...doc.rec.nb3, layerState: layers } }
      await withSessionLock(doc.sessionId, () => appendLineageLocked(doc.sessionId, { ...rec, versionOf: doc.rec!.versionOf || doc.rec!.id, id: newGenerationId(), timestamp: new Date().toISOString() }))
      doc.layers = layers
      return done({ markup: layersMarkup(doc.picture, layers.map((l) => (on.has(l.id!) ? { ...l, hidden: false } : { ...l, hidden: true })), doc.W, doc.H) })
    }

    case 'name': {
      const px = doc.layers.filter((l) => l.kind !== 'group'), names = await nameLayers(px.map((l) => ({ path: join(doc.dir, l.file) })))
      await save(doc, doc.layers.map((l) => (px.includes(l) ? { ...l, name: names[px.indexOf(l)] || l.name } : l)), 'Layers named')
      return done()
    }

    case 'vector': {
      const l = find(doc, a.layer)
      if (l.kind === 'group') throw new Error('merge the group first: one layer becomes one drawing')
      const p = await pixelsOf(doc, l), { svg } = await toSvg(p.rgba, p.width, p.height, a.preset)
      const made = await storeSvg(doc, l, svg, p)
      await save(doc, doc.layers.map((x) => (x.id === l.id ? made : x)), `Vector: ${l.name}`)
      touched = [l.id!]
      return done()
    }

    case 'develop': {
      const l = find(doc, a.layer)
      if (l.kind === 'group') throw new Error('Camera Raw works on one layer: pick a layer of the group, or merge it')
      if (!a.pixels?.rgba || a.pixels.rgba.length !== a.pixels.w * a.pixels.h * 4) throw new Error('the developed pixels are missing')
      const px = a.pixels
      // laid on the picture as it is now: the painting behind a lifted thing may have ended meanwhile
      await onNow(doc, async (now) => {
        const l1 = now.layers.find((x) => x.id === l.id) || l, made = await store(now, { ...l1 }, { rgba: px.rgba, left: px.left ?? l1.left!, top: px.top ?? l1.top!, width: px.w, height: px.h })
        await save(now, now.layers.map((x) => (x.id === l.id ? made : x)), `Camera Raw: ${l.name}`, { sent: JSON.stringify(a.settings || {}) })
      })
      touched = [l.id!]
      return done()
    }

    case 'mask': {
      const l = find(doc, a.layer)
      if (l.kind === 'group') throw new Error('a group has no pixels of its own: pick a layer in it')
      if (!a.pixels?.rgba?.length) throw new Error('the painted mask is missing')
      const [m, f] = await Promise.all([sharp(a.pixels.rgba).metadata(), sharp(join(doc.dir, l.file)).metadata()])
      if (m.width !== f.width || m.height !== f.height || !m.hasAlpha) throw new Error(`the mask is ${m.width} × ${m.height}, the layer ${f.width} × ${f.height}`)
      const folder = storeOf(doc.picture)
      await mkdir(join(doc.dir, folder), { recursive: true })
      let n = 1
      while (existsSync(join(doc.dir, `${folder}/${l.id}-mask-${n}.png`))) n++
      const mask = `${folder}/${l.id}-mask-${n}.png`
      await writeFile(join(doc.dir, mask), a.pixels.rgba, { flag: 'wx' })
      await save(doc, doc.layers.map((x) => (x.id === l.id ? { ...x, mask, web: undefined } : x)), `Erased by hand: ${l.name}`)
      touched = [l.id!]
      return done()
    }

    case 'restore': {
      const r0 = doc.records.find((x) => x.id === a.version)
      if (!r0) throw new Error('no such version')
      const r = [...doc.records].reverse().find((x) => x.versionOf === (r0.versionOf || r0.id)) || r0
      doc.rec = r
      if (r.nb3?.frame) [doc.W, doc.H] = r.nb3.frame
      await save(doc, await layersOf(doc.dir, r), r.preset, { sent: r.userPrompt, version: r.versionOf || r.id })
      return done()
    }

    case 'lift': case 'heal': case 'split': case 'cut': case 'add': case 'change': case 'fit': case 'shot': case 'light': case 'frame': {
      const e = await import('./layer-edits')
      touched = a.action === 'lift' ? await e.liftOut(doc, find(doc, a.layer), a.things, a.pixels?.rgba)
        : a.action === 'heal' ? await e.heal(doc, a.layers.map((r) => find(doc, r)))
        : a.action === 'split' ? await e.split(doc, find(doc, a.layer), a.prompt, a.things)
        : a.action === 'fit' ? await e.fit(doc, find(doc, a.layer))
        : a.action === 'cut' ? await e.cut(doc, a.layer === undefined ? doc.layers.find((l) => l.kind !== 'group')! : find(doc, a.layer), a.subject, a.box)
        : a.action === 'add' ? await e.add(doc, a.prompt)
        : a.action === 'shot' ? await e.shot(doc, a.shot)
        : a.action === 'light' ? await e.relight(doc, a.light, a.prompt)
        : a.action === 'frame' ? await e.reframe(doc, a)
        : await e.change(doc, a.layer === undefined ? undefined : find(doc, a.layer), a)
      return done()
    }
  }
}
