/**
 * lib/layer-edits.ts — what Nano Banana 3 does to a layered picture (18 Dec 2026), after Google Flow's image editor:
 * things are found and clicked, or an area is drawn; what should happen to each is collected, and one call does it all.
 *
 * The photo keeps its own pixels. The model is asked about a part of it (around what changes), and only what it
 * changed inside the places asked about is laid back in, at the photo's full size; everything else stays as it was, bit
 * for bit. So a picture does not wear out from version to version, as it does in Flow, which draws all of it again.
 * Splitting and cutting out take only WHERE a thing is from the model: the pixels are the photo's own, the model's
 * only where something in front hid them.
 */
import { existsSync } from 'fs'
import { join } from 'path'
import sharp from 'sharp'
import { callGemini } from './gemini'
import { editInPlace, findAlpha, membraneCorrection, nearestRatio } from './nb3-actions'
import { defringeImage } from './craft/psd-pack'
import { askJson, flat, isOpaque, pixelsOf, save, store, within, type Doc, type Pixels } from './layers'
import { resolveInside } from './session-paths'
import type { LayerState } from './types'

/** A place in the picture: left, top, right, bottom, each 0–1 of the picture. */
export type Box = [number, number, number, number]

/** One change to one thing. Without a `label` the box is an area drawn by hand: the text says what is there. */
export interface EditStep {
  label?: string
  box: Box
  kind: 'prompt' | 'color' | 'remove' | 'move'
  /** prompt: what should happen · color: "#rrggbb". */
  text?: string
  /** move: where it goes, as large as this box; `angle` turns it clockwise, in degrees. */
  to?: Box
  angle?: number
}

type R = { left: number; top: number; width: number; height: number }
const clampBox = (b: Box): Box => [Math.max(0, Math.min(b[0], b[2])), Math.max(0, Math.min(b[1], b[3])), Math.min(1, Math.max(b[0], b[2])), Math.min(1, Math.max(b[1], b[3]))]
const sizeFor = (w: number, h: number): '1K' | '2K' | '4K' => (Math.max(w, h) > 2100 ? '4K' : Math.max(w, h) > 1050 ? '2K' : '1K')
const clip = (s: string, n: number) => (s.trim().length > n ? s.trim().slice(0, n - 1).trimEnd() + '…' : s.trim())

/** A picture filled up to the nearest ratio the model draws, and how an answer is cut back to it. */
async function framed(p: { rgba: Buffer; width: number; height: number }, side = 4096) {
  const { width: w, height: h } = p, r = nearestRatio(w, h)
  if (Math.abs(w / h / r.value - 1) < 0.012) return { image: await sendable(p, side), ratio: r.name, size: sizeFor(w, h), back: (o: Answer[]) => answerAt(o, w, h) }
  const W = w / h > r.value ? w : Math.round(h * r.value), H = w / h > r.value ? Math.round(w / r.value) : h
  const at = { left: Math.floor((W - w) / 2), top: Math.floor((H - h) / 2) }
  const rgba = await sharp(p.rgba, { raw: { width: w, height: h, channels: 4 } })
    .extend({ ...at, right: W - w - at.left, bottom: H - h - at.top, ...(isOpaque(p.rgba) ? { extendWith: 'mirror' as const } : { background: { r: 0, g: 0, b: 0, alpha: 0 } }) }).raw().toBuffer()
  return {
    image: await sendable({ rgba, width: W, height: H }, side), ratio: r.name, size: sizeFor(W, H),
    back: async (o: Answer[]) => sharp(await answerAt(o, W, H), { raw: { width: W, height: H, channels: 4 } }).extract({ ...at, width: w, height: h }).raw().toBuffer(),
  }
}
type Answer = { dataUrl: string; ext?: string; role?: string }

/** A model's answer, at the size of the place it was made for. */
async function answerAt(outputs: Answer[], w: number, h: number): Promise<Buffer> {
  const o = outputs.find((x) => x.ext !== 'svg') || outputs[0]
  return sharp(Buffer.from(o.dataUrl.split(',')[1], 'base64')).ensureAlpha().resize(w, h, { fit: 'fill', kernel: 'lanczos3' }).raw().toBuffer()
}
const sendable = async (p: { rgba: Buffer; width: number; height: number }, side = 4096) => {
  const img = sharp(p.rgba, { raw: { width: p.width, height: p.height, channels: 4 } }).resize(side, side, { fit: 'inside', withoutEnlargement: true })
  return isOpaque(p.rgba) ? { data: (await img.removeAlpha().jpeg({ quality: 95, chromaSubsampling: '4:4:4' }).toBuffer()).toString('base64'), mimeType: 'image/jpeg' }
    : { data: (await img.png().toBuffer()).toString('base64'), mimeType: 'image/png' }
}

// ── what is there ───────────────────────────────────────────────────────────

/** Something to click: a whole thing, a part of one (a second click), or a large area (what is left). */
export interface Found { label: string; box: Box; kind?: 'part' | 'area' }
const found = new Map<string, Found[]>()

/** The things in the picture (or in one layer of it) a click should pick: name and box, the small ones last. */
export async function objectsIn(doc: Doc, layer?: LayerState): Promise<Found[]> {
  const key = `${doc.dir}/${layer ? layer.file : `${doc.picture}@${doc.rec?.id || ''}`}`
  const known = found.get(key)
  if (known) return known
  const p: Pixels = layer && layer.kind !== 'group' ? await pixelsOf(doc, layer)
    : { rgba: doc.rec ? await flat(doc, layer ? within(doc.layers, layer.id!) : doc.layers) : await sharp(join(doc.dir, doc.picture)).rotate().ensureAlpha().raw().toBuffer(), left: 0, top: 0, width: doc.W, height: doc.H }
  const data = (await sharp(p.rgba, { raw: { width: p.width, height: p.height, channels: 4 } }).resize(1536, 1536, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#808080' }).jpeg({ quality: 90 }).toBuffer()).toString('base64')
  const list = await askJson<{ label: string; kind?: string; box_2d: number[] }[]>([
    { text: 'Detect everything in this picture that someone may want to pick and change on its own: each person as a whole (one box around all of them, clothes included), each animal, each object, each building or vehicle, plants, logos and texts; then the parts of them one may want to change (clothes, a hat, a handle); then the large areas (sky, ground, wall). Up to 40, none twice, two of a kind told apart ("left sofa", "black cat"). ' +
      'Answer with a JSON array of {"label": one to three plain English words, "kind": "thing", "part" or "area", "box_2d": [ymin, xmin, ymax, xmax] in thousandths of the picture, tight around the thing}, nothing else.' },
    { inlineData: { mimeType: 'image/jpeg', data } },
  ], true)
  const things = list.flatMap((o) => {
    const [t, l, b, r] = (o.box_2d || []).map((v) => Math.max(0, Math.min(1000, Number(v))) / 1000)
    if (!(r - l > 0.004) || !(b - t > 0.004)) return []
    const x = (v: number) => (p.left + v * p.width) / doc.W, y = (v: number) => (p.top + v * p.height) / doc.H
    return [{ label: String(o.label).trim().slice(0, 40), box: [x(l), y(t), x(r), y(b)] as Box, ...(o.kind === 'part' || o.kind === 'area' ? { kind: o.kind as 'part' | 'area' } : {}) }]
  }).sort((a, b) => (b.box[2] - b.box[0]) * (b.box[3] - b.box[1]) - (a.box[2] - a.box[0]) * (a.box[3] - a.box[1]))
  found.set(key, things)
  return things
}

// ── changes ─────────────────────────────────────────────────────────────────

/** Where an edit may touch the picture: a thing's box with room around it, a drawn area nearly as drawn. */
function places(e: EditStep): Box[] {
  const grow = (b: Box, by: number): Box => { const w = (b[2] - b[0]) * by + 0.004, h = (b[3] - b[1]) * by + 0.004; return clampBox([b[0] - w, b[1] - h, b[2] + w, b[3] + h]) }
  const own = grow(clampBox(e.box), e.label ? (e.kind === 'prompt' ? 0.16 : 0.08) : 0.05)
  return e.kind === 'move' && e.to ? [own, grow(clampBox(e.to), 0.12)] : [own]
}

/** The changes in words, boxes in thousandths of the part that is sent. */
function wording(edits: EditStep[], W: number, H: number, part: R): string[] {
  const at = (b: Box) => { const [l, t, r, d] = clampBox(b); const y = (v: number) => Math.round(Math.max(0, Math.min(1, (v * H - part.top) / part.height)) * 1000), x = (v: number) => Math.round(Math.max(0, Math.min(1, (v * W - part.left) / part.width)) * 1000); return `[${y(t)}, ${x(l)}, ${y(d)}, ${x(r)}]` }
  return edits.map((e, i) => {
    const what = e.label ? `the ${e.label.toLowerCase()} at ${at(e.box)}` : `the area ${at(e.box)}`, n = `${i + 1}. `
    switch (e.kind) {
      case 'remove': return `${n}Remove ${what} completely, with its shadow and reflection, and continue what is behind it: the same surfaces, pattern, light and grain.`
      case 'color': return `${n}Change the colour of ${what} to ${e.text}. Its material, texture, folds, light and shadow stay.`
      case 'move': {
        const from = clampBox(e.box), to = clampBox(e.to!), k = Math.sqrt(((to[2] - to[0]) * (to[3] - to[1])) / Math.max(1e-6, (from[2] - from[0]) * (from[3] - from[1])))
        const size = k > 1.04 ? `${Math.round(k * 100)} % of its present size` : k < 0.96 ? `${Math.round(k * 100)} % of its present size` : 'the same size'
        const turn = e.angle && Math.abs(e.angle) >= 1 ? `, turned ${Math.abs(Math.round(e.angle))}° ${e.angle > 0 ? 'clockwise' : 'counter-clockwise'}` : ''
        return `${n}Move ${what} to ${at(e.to!)}: the very same one, ${size}${turn}, in the scene and not pasted on it. It rests on what is there (sits, stands, lies, hangs), with contact, shadow, and whatever stands in front of it staying in front. Where it was, show what was behind it.`
      }
      default: return `${n}${e.label ? `${what[0].toUpperCase()}${what.slice(1)}` : `In ${what}`}: ${e.text?.trim()}`
    }
  })
}

const noteOf = (edits: EditStep[], prompt: string) => clip([...edits.map((e) => {
  const what = e.label || 'Area'
  return e.kind === 'remove' ? `${what} removed` : e.kind === 'move' ? `${what} moved` : e.kind === 'color' ? `${what}: ${e.text}` : `${what}: ${e.text}`
}), prompt].filter(Boolean).join(' · '), 80)

/** How much each pixel of `b` is really another than `a`'s (0–1), softly: what the model left alone keeps its own pixels. */
async function changed(a: Buffer, b: Buffer, w: number, h: number, least = 14): Promise<Buffer> {
  const k = Math.max(1, Math.round(Math.max(w, h) / 900)), sw = Math.max(1, Math.round(w / k)), sh = Math.max(1, Math.round(h / k))
  const small = (x: Buffer) => sharp(x, { raw: { width: w, height: h, channels: 4 } }).resize(sw, sh, { fit: 'fill', kernel: 'cubic' }).raw().toBuffer()
  const [p, q] = await Promise.all([small(a), small(b)]), d = Buffer.alloc(sw * sh)
  for (let i = 0; i < d.length; i++) {
    const o = i * 4, pa = p[o + 3] / 255, qa = q[o + 3] / 255
    const v = Math.max(Math.abs(p[o] * pa - q[o] * qa), Math.abs(p[o + 1] * pa - q[o + 1] * qa), Math.abs(p[o + 2] * pa - q[o + 2] * qa), Math.abs(p[o + 3] - q[o + 3]))
    d[i] = v > least ? 255 : 0
  }
  // specks go, what is left spreads a little over its edge and fades out
  const one = (x: Buffer, r: number) => sharp(x, { raw: { width: sw, height: sh, channels: 1 } }).blur(r).extractChannel(0).raw().toBuffer()
  const solid = await one(d, 2)
  for (let i = 0; i < d.length; i++) d[i] = solid[i] > 90 ? 255 : 0
  const wide = await one(d, 5)
  for (let i = 0; i < d.length; i++) d[i] = Math.min(255, wide[i] * 5)
  return sharp(await one(d, 1.5), { raw: { width: sw, height: sh, channels: 1 } }).resize(w, h, { fit: 'fill', kernel: 'cubic' }).extractChannel(0).raw().toBuffer()
}

/**
 * Changes one layer (without one: the only layer, or the background). The model sees the part around the places; only
 * what it changed there is laid back into the layer's own pixels.
 */
export async function change(doc: Doc, layer: LayerState | undefined, a: { edits?: EditStep[]; prompt?: string; references?: string[] }): Promise<string[]> {
  const edits = a.edits || [], prompt = (a.prompt || '').trim()
  const l = layer || doc.layers.find((x) => x.kind !== 'group' && !x.hidden) || doc.layers.find((x) => x.kind !== 'group')!
  if (l.kind === 'group') throw new Error(`"${l.name}" is a group: pick the layer in it that should change`)
  if (l.locked) throw new Error(`"${l.name}" is locked`)
  if (!edits.length && !prompt) throw new Error('say what should change')
  for (const e of edits) if ((e.kind === 'prompt' || e.kind === 'color') && !e.text?.trim()) throw new Error(`say what should happen to ${e.label || 'the area'}`)
  const p = await pixelsOf(doc, l), solid = isOpaque(p.rgba)
  const refs = []
  for (const f of a.references || []) {
    const file = resolveInside(doc.dir, f)
    if (!file || !existsSync(file)) throw new Error(`no such picture: ${f}`)
    const r = await sharp(file).rotate().ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    refs.push(await sendable({ rgba: r.data, width: r.info.width, height: r.info.height }, 2048))
  }
  // the layer in the whole frame: a thing on a clear layer may move beyond its box
  const frame: Pixels = p.left === 0 && p.top === 0 && p.width === doc.W && p.height === doc.H ? p
    : { rgba: await flat(doc, [{ ...l, hidden: false, opacity: 1, blend: undefined, parent: undefined }]), left: 0, top: 0, width: doc.W, height: doc.H }
  const { W, H } = doc, where = edits.flatMap(places)

  // the part to send: the places and what is around them, in a ratio the model draws
  let part: R = { left: 0, top: 0, width: W, height: H }
  if (edits.length) {
    const x0 = Math.min(...where.map((b) => b[0])) * W, y0 = Math.min(...where.map((b) => b[1])) * H, x1 = Math.max(...where.map((b) => b[2])) * W, y1 = Math.max(...where.map((b) => b[3])) * H
    const m = Math.max(96, Math.max(x1 - x0, y1 - y0) * 0.3)
    let bw = Math.min(W, x1 + m) - Math.max(0, x0 - m), bh = Math.min(H, y1 + m) - Math.max(0, y0 - m)
    const ratio = nearestRatio(bw, bh).value
    if (bw / bh < ratio) bw = Math.min(W, bh * ratio); else bh = Math.min(H, bw / ratio)
    bw = Math.round(bw); bh = Math.round(bh)
    part = { width: bw, height: bh, left: Math.round(Math.max(0, Math.min(W - bw, (x0 + x1 - bw) / 2))), top: Math.round(Math.max(0, Math.min(H - bh, (y0 + y1 - bh) / 2))) }
  }
  const { width: w, height: h } = part
  const own = w === W && h === H ? frame.rgba : await sharp(frame.rgba, { raw: { width: W, height: H, channels: 4 } }).extract(part).raw().toBuffer()
  const seen = !solid && doc.layers.filter((x) => x.kind !== 'group').length > 1
    ? await sharp(await flat(doc), { raw: { width: W, height: H, channels: 4 } }).extract(part).raw().toBuffer() : null

  const words = [
      edits.length ? `Change only what is listed here; boxes are [top, left, bottom, right] in thousandths of the first image.\n${wording(edits, W, H, part).join('\n')}` : prompt,
      edits.length ? prompt : '',
      'Everything else stays exactly as it is in the first image: the same frame, position, size, sharpness, light and grain. No border, no text, no boxes drawn.',
      seen ? 'The first image is one layer on a transparent background; the second image shows the whole scene it belongs to. Return ONLY the layer, on a completely transparent background, in the same frame, lit to match the scene.' : '',
      refs.length ? `The last ${refs.length === 1 ? 'image is a reference' : `${refs.length} images are references`} for how it should look.` : '',
    ]
  const ask1 = await framed({ rgba: own, width: w, height: h })
  const r = await callGemini({
    prompt: words.filter(Boolean).join('\n'),
    sourceImages: [ask1.image, ...(seen ? [await sendable({ rgba: seen, width: w, height: h }, 2048)] : []), ...refs],
    aspectRatio: ask1.ratio, imageSize: ask1.size, ...(solid ? {} : { background: 'transparent' as const }),
  })
  const made = await ask1.back(r.outputs)
  // only where it was asked, only what is another: the rest keeps the photo's pixels
  const mask = await changed(own, made, w, h)
  if (edits.length) {
    const ask = Buffer.alloc(w * h)
    for (const b of where) {
      const x0 = Math.max(0, Math.floor(b[0] * W - part.left)), x1 = Math.min(w, Math.ceil(b[2] * W - part.left))
      for (let y = Math.max(0, Math.floor(b[1] * H - part.top)); y < Math.min(h, Math.ceil(b[3] * H - part.top)); y++) if (x1 > x0) ask.fill(255, y * w + x0, y * w + x1)
    }
    const soft = await sharp(ask, { raw: { width: w, height: h, channels: 1 } }).blur(Math.max(2, Math.min(w, h) * 0.008)).extractChannel(0).raw().toBuffer()
    for (let i = 0; i < mask.length; i++) mask[i] = Math.round((mask[i] * Math.max(0, soft[i] * 2 - 255)) / 255)
  }
  const out = Buffer.from(own)
  let fix: Float32Array | null = null
  if (solid) {
    // the model's tone a shade off along the edge of a change: carried over smoothly (nb3-actions' membrane)
    const region = new Uint8Array(w * h), strip = (b: Buffer) => { const t = Buffer.allocUnsafe(w * h * 3); for (let i = 0, k = 0; i < b.length; i += 4) { t[k++] = b[i]; t[k++] = b[i + 1]; t[k++] = b[i + 2] } return t }
    let n = 0
    for (let i = 0; i < region.length; i++) if (mask[i] > 8) { region[i] = 1; n++ }
    if (n && n < region.length * 0.9) fix = membraneCorrection(strip(own), w, { left: 0, top: 0, width: w, height: h }, strip(made), region)
  }
  let any = false
  for (let i = 0; i < mask.length; i++) {
    const m = mask[i] / 255
    if (!m) continue
    any = true
    const o = i * 4, a0 = own[o + 3] / 255, a1 = made[o + 3] / 255, al = a0 * (1 - m) + a1 * m
    for (let c = 0; c < 3; c++) {
      const e = fix ? Math.max(0, Math.min(255, made[o + c] + fix[i * 3 + c])) : made[o + c]
      out[o + c] = al ? Math.round((own[o + c] * a0 * (1 - m) + e * a1 * m) / al) : 0
    }
    out[o + 3] = Math.round(al * 255)
  }
  if (!any) throw new Error('Nano Banana 3 gave the picture back unchanged. Say it in other words, or draw the area larger.')
  let whole = out
  if (w !== W || h !== H) {
    whole = Buffer.from(frame.rgba)
    for (let y = 0; y < h; y++) out.copy(whole, ((y + part.top) * W + part.left) * 4, y * w * 4, (y + 1) * w * 4)
  }
  const next = await store(doc, { ...l, kind: undefined }, { rgba: whole, left: 0, top: 0, width: W, height: H })
  await save(doc, doc.layers.map((x) => (x.id === l.id ? next : x)), noteOf(edits, prompt), { sent: words.filter(Boolean).join('\n') })
  return [l.id!]
}

// ── taking apart ────────────────────────────────────────────────────────────

const newIds = (layers: LayerState[]) => { let n = Math.max(0, ...layers.map((l) => Number(l.id) || 0)); return () => String(++n) }

/** Puts what a layer became in its place: side by side when it was the only one, else in a group of sublayers. */
function inPlace(doc: Doc, l: LayerState, parts: LayerState[], id: string): LayerState[] {
  const alone = doc.layers.filter((x) => x.kind !== 'group').length === 1
  if (alone) return doc.layers.flatMap((x) => (x.id === l.id ? parts : [x]))
  const group: LayerState = { id, name: l.name, kind: 'group', file: '', parent: l.parent, ...(l.hidden ? { hidden: true } : {}), ...(l.opacity != null ? { opacity: l.opacity } : {}), ...(l.blend ? { blend: l.blend } : {}) }
  return doc.layers.flatMap((x) => (x.id === l.id ? [group, ...parts.map((p) => ({ ...p, parent: id, hidden: undefined, opacity: undefined, blend: undefined }))] : [x]))
}

/** A thing to take out: its name and where it is, 0–1 of the layer's own pixels. */
interface Thing { label: string; box: Box }

/** Where the things are that should get layers, the front one first. */
async function locate(p: Pixels, wanted?: string): Promise<Thing[]> {
  const data = (await sharp(p.rgba, { raw: { width: p.width, height: p.height, channels: 4 } }).resize(1536, 1536, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#808080' }).jpeg({ quality: 90 }).toBuffer()).toString('base64')
  const list = await askJson<{ label: string; box_2d: number[] }[]>([
    { text: (wanted
      ? `This picture is taken apart into layers. These things each get a layer of their own: ${wanted}. Find each of them, one entry per thing.`
      : 'This picture is taken apart into layers. Which things should each get a layer of their own? Each person, each animal, the main objects, each logo and text: what a designer would want to pick up and move, at most 8. Not the scenery, not the ground, not small things that belong to a larger one.') +
      ' Answer with a JSON array, the thing nearest to the viewer first, the farthest last, of {"label": its name as on a label, one or two plain English words without article ("Man", "Red sofa"), "box_2d": [ymin, xmin, ymax, xmax] in thousandths of the picture, tight around all of it that can be seen}, nothing else.' },
    { inlineData: { mimeType: 'image/jpeg', data } },
  ])
  return list.flatMap((o) => {
    const [t, l, b, r] = (o.box_2d || []).map((v) => Math.max(0, Math.min(1000, Number(v))) / 1000)
    return r - l > 0.004 && b - t > 0.004 ? [{ label: String(o.label).trim().replace(/^(the|a|an)\s+/i, '').replace(/^./, (c) => c.toUpperCase()).slice(0, 40), box: [l, t, r, b] as Box }] : []
  })
}

/** Runs jobs side by side, `n` at a time (more at once only makes Google answer "busy"). */
async function sideBySide<A, B>(items: A[], n: number, job: (a: A) => Promise<B>): Promise<B[]> {
  const out: B[] = [], left = items.map((a, i) => ({ a, i }))
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { for (let x; (x = left.shift()); ) out[x.i] = await job(x.a) }))
  return out
}

const crop = (rgba: Buffer, W: number, r: R) => { const out = Buffer.allocUnsafe(r.width * r.height * 4); for (let y = 0; y < r.height; y++) rgba.copy(out, y * r.width * 4, ((y + r.top) * W + r.left) * 4, ((y + r.top) * W + r.left + r.width) * 4); return out }
const around = (b: Box, by: number, W: number, H: number): R => {
  const w = (b[2] - b[0]) * W, h = (b[3] - b[1]) * H, m = Math.max(24, Math.max(w, h) * by)
  const left = Math.max(0, Math.floor(b[0] * W - m)), top = Math.max(0, Math.floor(b[1] * H - m))
  return { left, top, width: Math.min(W, Math.ceil(b[2] * W + m)) - left, height: Math.min(H, Math.ceil(b[3] * H + m)) - top }
}

interface Lifted { thing: Thing; at: R; own: Buffer; tuned: Buffer; hid: Buffer; alpha: Buffer; match: number; rgba: Buffer; visible: Buffer }

/** A thing found in the picture: its outline, and the model's drawing of it where something stands in front of it. */
async function lift(rgba: Buffer, W: number, H: number, t: Thing): Promise<Lifted> {
  const at = around(t.box, 0.1, W, H), { width: w, height: h } = at, own = crop(rgba, W, at), N = w * h
  const found = await findAlpha(await sharp(own, { raw: { width: w, height: h, channels: 4 } }).flatten({ background: '#808080' }).png({ compressionLevel: 2 }).toBuffer(), `the ${t.label.toLowerCase()}`)
  const { answer, alpha } = found
  // the model's tone to the photo's, where both show the thing
  const fit = [0, 1, 2].map((c) => {
    let n = 0, a = 0, b = 0, aa = 0, ab = 0
    for (let i = 0; i < N; i += 5) if (alpha[i] > 250 && Math.abs(answer[i * 4 + c] - own[i * 4 + c]) < 40) { const u = answer[i * 4 + c], v = own[i * 4 + c]; n++; a += u; b += v; aa += u * u; ab += u * v }
    const va = aa - (a * a) / Math.max(1, n), k = n > 50 && va > 1 ? Math.max(0.7, Math.min(1.4, (ab - (a * b) / n) / va)) : 1
    return { k, d: n > 50 ? (b - k * a) / n : 0 }
  })
  const tuned = Buffer.allocUnsafe(N * 4), solid = Buffer.from(own), other = Buffer.from(own)
  for (let i = 0; i < N; i++) {
    const o = i * 4
    for (let c = 0; c < 3; c++) tuned[o + c] = Math.max(0, Math.min(255, Math.round(answer[o + c] * fit[c].k + fit[c].d)))
    tuned[o + 3] = solid[o + 3] = other[o + 3] = 255
    // outside the thing both are the same: only a difference inside it counts as hidden
    if (alpha[i] > 200) tuned.copy(other, o, o, o + 3)
  }
  return { thing: t, at, own, tuned, hid: await changed(solid, other, w, h, 34), alpha, match: found.match, rgba: own, visible: alpha }
}

/**
 * The layer a lifted thing becomes. What stands in front of it and gets a layer of its own (`above`) hides a part of it:
 * there the model's drawing goes. What stands in front and gets none: a thing lying on it goes along (the cat on the
 * sofa), one that reaches beyond it (a man sitting there) stays where it was, and this layer is open there. So the
 * layers on top of each other are the picture as it was, and nothing in it is lost.
 */
async function settle(g: Lifted, above: Buffer, W: number): Promise<void> {
  const { width: w, height: h } = g.at, N = w * h, over = Buffer.allocUnsafe(N)
  for (let y = 0; y < h; y++) above.copy(over, y * w, (y + g.at.top) * W + g.at.left, (y + g.at.top) * W + g.at.left + w)
  const near = await sharp(over, { raw: { width: w, height: h, channels: 1 } }).blur(Math.max(1, Math.min(w, h) * 0.002)).extractChannel(0).raw().toBuffer()
  // the hidden places nothing of ours stands before, in coarse cells: which of them reach the thing's edge
  const s = Math.max(1, Math.ceil(Math.max(w, h) / 400)), gw = Math.ceil(w / s), gh = Math.ceil(h / s), inside = new Float32Array(gw * gh), odd = new Float32Array(gw * gh), cells = new Float32Array(gw * gh)
  for (let i = 0; i < N; i++) { const c = (((i / w) | 0) / s | 0) * gw + ((i % w) / s | 0); cells[c]++; if (g.alpha[i] > 128) { inside[c]++; if (g.hid[i] > 128 && near[i] < 40) odd[c]++ } }
  const is = (a: Float32Array, c: number) => a[c] > cells[c] * 0.5, seen = new Uint8Array(gw * gh), out = new Uint8Array(gw * gh)
  let some = false
  for (let c0 = 0; c0 < odd.length; c0++) {
    if (seen[c0] || !is(odd, c0)) continue
    const part = [c0]; seen[c0] = 1
    let rim = 0, open = 0
    for (let k = 0; k < part.length; k++) {
      const c = part[k], x = c % gw, y = (c / gw) | 0
      for (const [u, v] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
        if (u < 0 || v < 0 || u >= gw || v >= gh) continue
        const n = v * gw + u
        if (is(odd, n)) { if (!seen[n]) { seen[n] = 1; part.push(n) } } else { rim++; if (!is(inside, n)) open++ }
      }
    }
    if (part.length > 6 && open > rim * 0.12) { some = true; for (const c of part) out[c] = 255 }
  }
  const leave = some ? await sharp(Buffer.from(out), { raw: { width: gw, height: gh, channels: 1 } }).resize(w, h, { fit: 'fill', kernel: 'cubic' }).extractChannel(0).raw().toBuffer() : null
  const rgba = Buffer.allocUnsafe(N * 4), visible = Buffer.allocUnsafe(N)
  for (let i = 0; i < N; i++) {
    const o = i * 4, m = (g.hid[i] / 255) * Math.min(1, near[i] / 64)
    for (let c = 0; c < 3; c++) rgba[o + c] = Math.round(g.own[o + c] * (1 - m) + g.tuned[o + c] * m)
    const a = (g.alpha[i] < 6 ? 0 : g.alpha[i]) * (leave ? 1 - (leave[i] / 255) * Math.min(1, g.hid[i] / 128) * (1 - Math.min(1, near[i] / 64)) : 1)
    rgba[o + 3] = Math.round(a * Math.max(m, g.own[o + 3] / 255))
    visible[i] = Math.round(a)
  }
  g.rgba = rgba; g.visible = visible
}

/** Fills the places things were taken from, with what is behind them; things near each other together. */
async function fill(rgba: Buffer, W: number, H: number, taken: { thing: Thing; at: R; visible: Buffer }[]): Promise<void> {
  const groups: (typeof taken)[] = []
  for (const t of taken) {
    const near = groups.filter((g) => g.some((o) => o.at.left < t.at.left + t.at.width && t.at.left < o.at.left + o.at.width && o.at.top < t.at.top + t.at.height && t.at.top < o.at.top + o.at.height))
    for (const g of near) groups.splice(groups.indexOf(g), 1)
    groups.push([...near.flat(), t])
  }
  await sideBySide(groups, 3, async (g) => {
    const l = Math.min(...g.map((t) => t.at.left)), t0 = Math.min(...g.map((t) => t.at.top)), r = Math.max(...g.map((t) => t.at.left + t.at.width)), b = Math.max(...g.map((t) => t.at.top + t.at.height))
    const at = around([l / W, t0 / H, r / W, b / H], 0.35, W, H), { width: w, height: h } = at, hole = Buffer.alloc(w * h)
    for (const t of g) for (let y = 0; y < t.at.height; y++) for (let x = 0; x < t.at.width; x++) if (t.visible[y * t.at.width + x] > 12) hole[(y + t.at.top - at.top) * w + x + t.at.left - at.left] = 255
    // a rim around it: the edge's own light and the closest shadow go too
    const soft = await sharp(hole, { raw: { width: w, height: h, channels: 1 } }).blur(Math.max(2, Math.min(r - l, b - t0) * 0.008)).extractChannel(0).raw().toBuffer()
    for (let k = 0; k < hole.length; k++) hole[k] = soft[k] >= 8 ? 255 : 0
    const names = g.map((t) => `the ${t.thing.label.toLowerCase()}`).join(' and ')
    const res = await editInPlace({
      prompt: `Remove ${names} completely, with shadow and reflection. Continue what is behind: the same surfaces, pattern, light and grain. Add nothing new.`,
      sourceImages: [{ data: (await sharp(crop(rgba, W, at), { raw: { width: w, height: h, channels: 4 } }).removeAlpha().png({ compressionLevel: 2 }).toBuffer()).toString('base64'), mimeType: 'image/png' }],
      maskImage: { data: (await sharp(hole, { raw: { width: w, height: h, channels: 1 } }).png().toBuffer()).toString('base64'), mimeType: 'image/png' },
    })
    const made = await answerAt(res.outputs, w, h)
    for (let y = 0; y < h; y++) made.copy(rgba, ((y + at.top) * W + at.left) * 4, y * w * 4, (y + 1) * w * 4)
  })
}

/** Takes things out of a layer, each onto its own; what was behind them is filled in (a clear layer stays clear there). */
async function takeOut(doc: Doc, l: LayerState, p: Pixels, things: Thing[], note: string): Promise<string[]> {
  const { width: W, height: H } = p, solid = isOpaque(p.rgba), rest = Buffer.from(p.rgba)
  const done = new Map<Thing, Lifted>()
  // what is mostly hidden can't be told from the photo: it waits until what stands before it is gone
  let left = things
  for (let round = 0; round < 3 && left.length; round++) {
    let busy: unknown
    const got = (await sideBySide(left, 2, (t) => lift(rest, W, H, t).catch((e) => { busy = e; return null }))).flatMap((g) => (g ? [g] : []))
    if (!got.length && !done.size && busy) throw busy
    const good = got.filter((g) => g.match >= (round ? 0.6 : 0.75))
    if (!good.length) break
    for (const g of good) done.set(g.thing, g)
    // from the front to the back, each under what stands before it
    const above = Buffer.alloc(W * H)
    for (const t of things) {
      const g = done.get(t)
      if (!g) continue
      if (good.includes(g)) await settle(g, above, W)
      for (let y = 0; y < g.at.height; y++) for (let x = 0; x < g.at.width; x++) { const k = (y + g.at.top) * W + x + g.at.left, v = g.visible[y * g.at.width + x]; if (v > above[k]) above[k] = v }
    }
    left = left.filter((t) => !done.has(t))
    if (solid) await fill(rest, W, H, good)
    else for (const g of good) for (let y = 0; y < g.at.height; y++) for (let x = 0; x < g.at.width; x++) { const o = ((y + g.at.top) * W + x + g.at.left) * 4 + 3; rest[o] = Math.round(rest[o] * (1 - g.visible[y * g.at.width + x] / 255)) }
  }
  if (!done.size) throw new Error(`Nano Banana 3 could not cut out ${things.map((t) => t.label).join(', ') || 'anything'} cleanly. Name one thing, or try again.`)
  const id = newIds(doc.layers), gid = id(), made: LayerState[] = []
  for (const t of [...things].reverse()) {
    const g = done.get(t)
    if (!g) continue
    const m = await store(doc, { id: id(), name: t.label }, { rgba: g.rgba, left: p.left + g.at.left, top: p.top + g.at.top, width: g.at.width, height: g.at.height })
    // an edge pixel still carries what was behind it: lifted out
    await defringeImage(join(doc.dir, m.file), join(doc.dir, m.file), { mode: 'decontaminate', radius: 3, amount: 0.85 }).catch(() => {})
    made.push(m)
  }
  let keep = solid
  if (!solid) { let had = 0, has = 0; for (let k = 3; k < rest.length; k += 4) { if (p.rgba[k] > 40) had++; if (rest[k] > 40) has++ } keep = has > had * 0.03 }
  const all = keep ? [await store(doc, { id: l.id!, name: l.name, locked: l.locked }, { ...p, rgba: rest }), ...made] : made
  await save(doc, inPlace(doc, l, all, gid), clip(`${note}: ${made.map((m) => m.name).reverse().join(', ')}`, 80))
  return made.map((m) => m.id!)
}

/** One layer into sublayers: the things named (or what a designer would pick up), each on its own. */
export async function split(doc: Doc, l: LayerState, prompt?: string): Promise<string[]> {
  if (l.kind === 'group') throw new Error(`"${l.name}" is a group already: pick a layer in it`)
  const p = await pixelsOf(doc, l), things = await locate(p, prompt?.trim().replace(/^layers:\s*/i, ''))
  if (!things.length) throw new Error(prompt?.trim() ? `"${prompt.trim()}" was not found in "${l.name}"` : `nothing to take out of "${l.name}"`)
  return takeOut(doc, l, p, things.slice(0, 12), 'Split')
}

/** One thing out of a layer (at `box`, 0–1 of the picture, when it was clicked). */
export async function cut(doc: Doc, l: LayerState, subject: string, box?: Box): Promise<string[]> {
  if (!subject?.trim()) throw new Error('say what to cut out')
  if (l.kind === 'group') throw new Error(`"${l.name}" is a group: pick the layer that holds ${subject}`)
  const p = await pixelsOf(doc, l), name = subject.trim().replace(/^(the|a|an)\s+/i, '').replace(/^./, (c) => c.toUpperCase()).slice(0, 40)
  const b = box && clampBox([(box[0] * doc.W - p.left) / p.width, (box[1] * doc.H - p.top) / p.height, (box[2] * doc.W - p.left) / p.width, (box[3] * doc.H - p.top) / p.height])
  const t = b ? { label: name, box: b } : (await locate(p, name))[0]
  if (!t) throw new Error(`"${subject.trim()}" was not found in "${l.name}"`)
  return takeOut(doc, l, p, [{ ...t, label: name }], 'Cut out')
}

/** A new thing in the scene, on a layer of its own. */
export async function add(doc: Doc, prompt: string): Promise<string[]> {
  if (!prompt?.trim()) throw new Error('say what to add')
  const { W, H } = doc, ask = `Into the scene in this image, add ${prompt.trim()}. Place it where it belongs, at a natural scale, lit like the scene. Return ONLY the new thing, isolated on a completely transparent background, as the full frame at the same size, at its place in the frame.`
  const sent = await framed({ rgba: await flat(doc), width: W, height: H }, 3072)
  const r = await callGemini({ prompt: ask, sourceImages: [sent.image], background: 'transparent', aspectRatio: sent.ratio, imageSize: sent.size })
  const l = await store(doc, { id: newIds(doc.layers)(), name: clip(prompt.replace(/^(the|a|an)\s+/i, '').replace(/^./, (c) => c.toUpperCase()), 40) }, { rgba: await sent.back(r.outputs), left: 0, top: 0, width: W, height: H })
  await save(doc, [...doc.layers, l], `Added: ${l.name}`, { sent: ask })
  return [l.id!]
}

// ── the whole picture ───────────────────────────────────────────────────────

/** The same moment from another camera, after Flow's Shot Explorer. */
export const SHOTS: Record<string, string> = {
  overhead: 'the camera is high above the scene and looks steeply down on it',
  side: 'the camera has gone a quarter circle around the main subject, at the same height and distance, and sees it from the side',
  back: 'the camera stands behind the main subject and looks the way it looks: its back is seen, and what lies in front of it',
  low: 'the camera is close to the ground and looks slightly up',
  left: 'the camera has turned to the left from the same place: what is now at the left edge comes towards the middle, and new scenery to the left comes into view',
  right: 'the camera has turned to the right from the same place: what is now at the right edge comes towards the middle, and new scenery to the right comes into view',
  up: 'the camera has tilted up from the same place: more of what is above comes into view',
  down: 'the camera has tilted down from the same place: more of what is below comes into view',
  in: 'the camera has gone closer to the main subject, which now fills most of the frame',
  out: 'the camera has gone far back: everything in the picture is smaller and much more of the surroundings is seen on all sides',
  detail: 'an extreme close-up of the most telling detail of the main subject, with its material seen sharply',
}

export async function shot(doc: Doc, which: string): Promise<string[]> {
  const camera = SHOTS[which] || which?.trim()
  if (!camera) throw new Error(`say from where: ${Object.keys(SHOTS).join(', ')}, or in words`)
  const { W, H } = doc, sent = await framed({ rgba: await flat(doc), width: W, height: H })
  const ask = `The same scene at the same moment, photographed again with another camera: ${camera}. Not the same view cropped or tilted: a new photograph. ` +
    'The people, animals, things, clothes, faces, materials, weather and light are the same ones; each is seen as it looks from there. What was not in the first picture continues the place it shows. Logos and texts that lie flat on the picture stay out.'
  const r = await callGemini({ prompt: ask, sourceImages: [sent.image], aspectRatio: sent.ratio, imageSize: sent.size })
  const l = await store(doc, { id: newIds(doc.layers)(), name: 'Background' }, { rgba: await sent.back(r.outputs), left: 0, top: 0, width: W, height: H })
  await save(doc, [l], clip(`Shot: ${SHOTS[which] ? which : camera}`, 80), { sent: ask })
  return [l.id!]
}

/** Where the light is (x, y: 0–100 of the picture), its colour in Kelvin, its strength and contrast in percent. */
export interface Light { x: number; y: number; kelvin: number; power: number; contrast: number }

export function lightInWords(l: Light): string {
  const side = l.x < 35 ? 'from the left' : l.x > 65 ? 'from the right' : 'from the middle', height = l.y < 25 ? 'high above' : l.y < 55 ? 'above eye level' : l.y < 75 ? 'at eye level' : 'low, near the ground'
  const tint = l.kelvin < 2800 ? 'deep orange, like a candle or a tungsten lamp' : l.kelvin < 3800 ? 'warm gold, like late sun' : l.kelvin < 5000 ? 'slightly warm' : l.kelvin < 6200 ? 'neutral daylight' : l.kelvin < 7500 ? 'cool blue, like dusk' : 'cold blue, like moonlight'
  const power = l.power < 40 ? 'weak' : l.power < 70 ? 'of medium strength' : 'strong', contrast = l.contrast < 45 ? 'soft, with open shadows' : l.contrast < 75 ? 'with clear shadows' : 'hard, with deep, dark shadows'
  return `The main light comes ${side}, ${height}; it is ${tint} (about ${Math.round(l.kelvin / 100) * 100} K), ${power}, ${contrast}`
}

/** New light on the picture: each layer that shows takes its part of it, so the layers stay. */
export async function relight(doc: Doc, light: Light, prompt?: string): Promise<string[]> {
  const { W, H } = doc, own = await flat(doc), sent = await framed({ rgba: own, width: W, height: H })
  const ask = `Relight this photograph. ${lightInWords(light)}. Shadows, highlights, reflections and the sky follow this light. ${prompt?.trim() || ''}\nNothing else changes: the same frame, the same people, things, shapes, materials and sharpness, each exactly where it is.`
  const r = await callGemini({ prompt: ask, sourceImages: [sent.image], aspectRatio: sent.ratio, imageSize: sent.size })
  const made = await sent.back(r.outputs)
  // the light is the model's, the detail the photo's: how much lighter or darker, warmer or cooler each place became
  const at = Math.max(1, Math.max(W, H) / 1400), soft = (b: Buffer) => sharp(b, { raw: { width: W, height: H, channels: 4 } }).removeAlpha().blur(Math.max(0.6, at)).raw().toBuffer()
  const [a, b] = await Promise.all([soft(own), soft(made)])
  const shownOnes = doc.layers.filter((l) => l.kind !== 'group' && !l.hidden), next = new Map<string, LayerState>()
  for (const l of shownOnes) {
    const p = await pixelsOf(doc, l), out = Buffer.from(p.rgba)
    for (let y = 0; y < p.height; y++) {
      const Y = y + p.top
      if (Y < 0 || Y >= H) continue
      for (let x = 0; x < p.width; x++) {
        const X = x + p.left, o = (y * p.width + x) * 4
        if (X < 0 || X >= W || !out[o + 3]) continue
        const k = (Y * W + X) * 3
        for (let c = 0; c < 3; c++) out[o + c] = Math.max(0, Math.min(255, Math.round(((out[o + c] + 6) * (b[k + c] + 6)) / (a[k + c] + 6) - 6)))
      }
    }
    next.set(l.id!, await store(doc, { ...l, kind: undefined }, { ...p, rgba: out }))
  }
  await save(doc, doc.layers.map((l) => next.get(l.id!) || l), clip(`Light: ${lightInWords(light).replace('The main light comes ', '')}`, 80), { sent: ask })
  return []
}

/** Another frame: inside the picture it crops (nothing is thrown away: the layers reach beyond it), outside it goes on. */
export async function reframe(doc: Doc, f: { left: number; top: number; width: number; height: number; fill?: boolean; prompt?: string }): Promise<string[]> {
  const left = Math.round(f.left), top = Math.round(f.top), width = Math.round(f.width), height = Math.round(f.height), { W, H } = doc
  if (!(width >= 16 && height >= 16) || width > 12000 || height > 12000) throw new Error('the frame must be between 16 and 12000 pixels a side')
  const more = left < 0 || top < 0 || left + width > W || top + height > H
  const layers = doc.layers.map((l) => (l.kind === 'group' ? l : { ...l, left: l.left! - left, top: l.top! - top, web: undefined }))
  doc.W = width; doc.H = height
  const base = layers.find((l) => l.kind !== 'group' && !l.hidden)
  let touched: string[] = []
  if (more && f.fill !== false && base) {
    // the lowest layer goes on: its edge mirrored as a start, the new room painted over it
    const p = await pixelsOf(doc, base), own = Buffer.alloc(width * height * 4), hole = Buffer.alloc(width * height)
    const mirror = (v: number, n: number) => { v = ((v % (2 * n)) + 2 * n) % (2 * n); return v < n ? v : 2 * n - 1 - v }
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const u = x - p.left, v = y - p.top, i = (mirror(v, p.height) * p.width + mirror(u, p.width)) * 4, o = (y * width + x) * 4
      p.rgba.copy(own, o, i, i + 3); own[o + 3] = 255
      if (u < 0 || v < 0 || u >= p.width || v >= p.height) hole[y * width + x] = 255
    }
    const res = await editInPlace({
      prompt: `This photograph goes on beyond its old edges: paint the masked room as the same scene continued outwards, with the same ground, sky, things cut by the edge completed, perspective, light and grain. ${f.prompt?.trim() || 'Add no new main subject.'} No mirrored copies, no border, no frame.`,
      sourceImages: [{ data: (await sharp(own, { raw: { width, height, channels: 4 } }).removeAlpha().png({ compressionLevel: 2 }).toBuffer()).toString('base64'), mimeType: 'image/png' }],
      maskImage: { data: (await sharp(hole, { raw: { width, height, channels: 1 } }).png().toBuffer()).toString('base64'), mimeType: 'image/png' },
    })
    const made = await store(doc, { ...base, kind: undefined }, { rgba: await answerAt(res.outputs, width, height), left: 0, top: 0, width, height })
    layers[layers.indexOf(base)] = made
    touched = [made.id!]
  }
  await save(doc, layers, more ? `Expanded to ${width} × ${height}` : `Cropped to ${width} × ${height}`)
  return touched
}
