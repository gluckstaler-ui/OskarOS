/**
 * lib/layer-edits.ts — what Nano Banana 3 does to a layered picture (18 Dec 2026), after Google Flow's image editor:
 * things are found and clicked, or an area is drawn; what should happen to each is collected, and one call does it all.
 *
 * The photo keeps its own pixels. The model is asked about a part of it (around what changes), and only what it
 * changed inside the places asked about is laid back in, at the photo's full size; everything else stays as it was, bit
 * for bit. So a picture does not wear out from version to version, as it does in Flow, which draws all of it again.
 * Splitting and cutting out are Nano Banana's: one request gives back the layer without the things and each thing on a
 * layer of its own, its outline the model's (takeApart).
 */
import { createHash } from 'crypto'
import { existsSync } from 'fs'
import { mkdir, readFile, stat, writeFile } from 'fs/promises'
import { dirname, join } from 'path'
import sharp from 'sharp'
import { callGemini, generateContentRaw } from './gemini'
import { editInPlace, findAlpha, membraneCorrection, nearestRatio } from './nb3-actions'
import { defringeImage } from './craft/psd-pack'
import { placeAnswer, register } from './craft/register'
import { askJson, flat, isOpaque, onNow, pixelsOf, save, store, within, type Doc, type Pixels } from './layers'
import { resolveInside } from './session-paths'
import { alike, clampBox, places, type Box, type EditStep } from './layer-places'
import type { LayerState } from './types'

export type { Box, EditStep } from './layer-places'


type R = { left: number; top: number; width: number; height: number }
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
export interface Found { label: string; box: Box; kind?: 'part' | 'area' | 'graphic'; /** About its outline, [x, y] 0–1 of the picture: the browser finds the real edge from it (craft/image-select). */ line?: [number, number][] }

/** What was found in a picture, in the picture's own measure; on disk too, so a picture opened again is ready. */
interface Known { things: Found[] }
const found: Map<string, Promise<Known>> = ((globalThis as any).__oskarFoundThings ??= new Map())

const keptAt = (doc: Doc, key: string) => join(doc.dir, dirname(doc.picture), '.layers', '.found', `${key}.json`)
const keyFor = async (doc: Doc, file: string, l?: LayerState) => { const { size, mtimeMs } = await stat(join(doc.dir, file)); return createHash('sha1').update(['2', file, size, Math.round(mtimeMs), l?.mask, l?.angle, l?.flipX, l?.flipY].join('|')).digest('hex') }
/** A file that is the same picture under another name (a photo that became the first layer): what is in it is known already. */
export async function samePicture(doc: Doc, from: string, to: string): Promise<void> {
  const [a, b] = await Promise.all([keyFor(doc, from), keyFor(doc, to)])
  if (found.has(b) || existsSync(keptAt(doc, b))) return
  const k = await (found.get(a) || readFile(keptAt(doc, a), 'utf8').then((t) => JSON.parse(t) as Known)).catch(() => null)
  if (!k) return
  found.set(b, Promise.resolve(k))
  await mkdir(dirname(keptAt(doc, b)), { recursive: true }); await writeFile(keptAt(doc, b), JSON.stringify(k))
}

async function lookInto(doc: Doc, layer?: LayerState) {
  const l = layer && layer.kind !== 'group' ? layer : undefined, file = l?.file || doc.picture
  const key = await keyFor(doc, file, l), at = keptAt(doc, key)
  let pixels: Promise<Pixels> | undefined
  const px = () => (pixels ??= l ? pixelsOf(doc, l) : (async () => ({ rgba: doc.rec ? await flat(doc, layer ? within(doc.layers, layer.id!) : doc.layers) : await sharp(join(doc.dir, doc.picture)).rotate().ensureAlpha().raw().toBuffer(), left: 0, top: 0, width: doc.W, height: doc.H }))())
  const jpeg = async () => { const p = await px(); return (await sharp(p.rgba, { raw: { width: p.width, height: p.height, channels: 4 } }).resize(1536, 1536, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#808080' }).jpeg({ quality: 90 }).toBuffer()).toString('base64') }
  // its box in the picture: it may have been moved or resized since it was looked into
  const turned = l?.angle || l?.flipX || l?.flipY, p = l && !turned ? { left: l.left!, top: l.top!, width: l.width!, height: l.height! } : l ? await px() : { left: 0, top: 0, width: doc.W, height: doc.H }
  const out = ([x, y]: [number, number]): [number, number] => [(p.left + x * p.width) / doc.W, (p.top + y * p.height) / doc.H]
  return {
    key, jpeg, pixels: px,
    keep: async (k: Known) => { await mkdir(dirname(at), { recursive: true }); await writeFile(at, JSON.stringify(k)) },
    read: () => readFile(at, 'utf8').then((t) => JSON.parse(t) as Known).catch(() => null),
    placed: (k: Known): Found[] => k.things.map((t) => ({ ...t, box: [...out([t.box[0], t.box[1]]), ...out([t.box[2], t.box[3]])] as Box, ...(t.line ? { line: t.line.map(out) } : {}) })),
  }
}
const share = (v: unknown) => Math.max(0, Math.min(1000, Number(v))) / 1000

/** The things in the picture (or in one layer of it) a click should pick: name and box, those that matter most first. */
export async function objectsIn(doc: Doc, layer?: LayerState): Promise<Found[]> {
  const look = await lookInto(doc, layer)
  if (!found.has(look.key)) {
    const job = (async (): Promise<Known> => {
      const kept = await look.read()
      if (kept) return kept
      const data = await look.jpeg()
      const list = await hurried(() => askJson<{ label: string; kind?: string; box_2d: number[] }[]>([
        { text: 'Detect everything in this picture that someone may want to pick and change on its own: each person as a whole (one box around all of them, clothes included), each animal, each object, each building or vehicle, plants, logos and texts, the ones that matter most in the picture first (people, animals, what it is about); then the parts of them one may want to change (clothes, a hat, a handle); then the large areas (sky, ground, wall). Up to 40, none twice, two of a kind told apart ("left sofa", "black cat"). ' +
          'Answer with a JSON array of {"label": what it is, as on a label: one to three plain English words, without where it is or whose ("Sofa", "Black cat"; a person as "Man", "Woman", "Girl", "Boy"), "kind": "thing", "part", "area", or "graphic" (a logo, badge or lettering laid flat over the photograph, not something that stands in the scene), "box_2d": [ymin, xmin, ymax, xmax] in thousandths of the picture, tight around the thing}, nothing else.' },
        { inlineData: { mimeType: 'image/jpeg', data } },
      ], true), 14_000)
      const things = list.flatMap((o) => {
        const [t, l, b, r] = (o.box_2d || []).map(share)
        if (!(r - l > 0.004) || !(b - t > 0.004)) return []
        return [{ label: String(o.label).trim().replace(/^./, (c) => c.toUpperCase()).slice(0, 40), box: [l, t, r, b] as Box, ...(o.kind === 'part' || o.kind === 'area' || o.kind === 'graphic' ? { kind: o.kind as Found['kind'] } : {}) }]
      })
      await look.keep({ things })
      return { things }
    })()
    found.set(look.key, job)
    job.catch(() => found.delete(look.key))
  }
  return look.placed(await found.get(look.key)!)
}

/**
 * What was found in a layer, for the file that takes its place after a change: everything stays known but what the change
 * touched, so the list is there at once and nobody waits for the same things to be found again.
 */
async function handOn(doc: Doc, was: { key: string } | null, next: LayerState, of: (t: Found) => Found | null): Promise<void> {
  const k = was && await (found.get(was.key) || readFile(keptAt(doc, was.key), 'utf8').then((t) => JSON.parse(t) as Known)).catch(() => null)
  if (!k) return
  const look = await lookInto(doc, next), things = k.things.flatMap((t) => of(t) || [])
  found.set(look.key, Promise.resolve({ things }))
  await look.keep({ things })
}
/** Asked again beside the first asking when that takes too long: whichever answers first counts. (One and the same asking
 *  to the text model took 9 s and 84 s, 18 Dec 2026.) */
async function hurried<T>(ask: () => Promise<T>, after: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const first = ask(), second = new Promise<T>((ok, bad) => { timer = setTimeout(() => ask().then(ok, bad), after) })
  first.catch(() => {}); second.catch(() => {})
  try { return await Promise.any([first, second]) } catch (e) { throw (e as AggregateError).errors?.[0] || e } finally { clearTimeout(timer) }
}

/**
 * About the outlines of some of the things found: the browser finds the real edges from them. Each thing is traced in a
 * crop of its own, large: several at once in the whole picture came back with half their heads (18 Dec 2026).
 */
export async function outlinesIn(doc: Doc, layer: LayerState | undefined, names: { label: string; box: Box }[]): Promise<Found[]> {
  const all = await objectsIn(doc, layer), look = await lookInto(doc, layer), known = await found.get(look.key)!
  const same = (a: Box, b: Box) => a.every((v, i) => Math.abs(v - b[i]) < 0.002)
  const wanted = names.map((n) => all.findIndex((t) => t.label === n.label && same(t.box, n.box))).filter((i) => i >= 0), open = wanted.filter((i) => !known.things[i].line)
  if (open.length) {
    const p = await look.pixels(), raw = { width: p.width, height: p.height, channels: 4 as const }
    await Promise.all(open.map(async (i) => {
      const t = known.things[i], at = around(t.box, 0.06, p.width, p.height)
      const data = (await sharp(p.rgba, { raw }).extract(at).resize(768, 768, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#808080' }).jpeg({ quality: 90 }).toBuffer()).toString('base64')
      const list = await hurried(() => askJson<(number[] | { y: number; x: number })[]>([
        { text: `Trace the silhouette of the ${t.label.toLowerCase()} that fills this picture. Answer with a JSON array of [y, x] points in thousandths of the picture: 40 to 64 points in order around the outline of all that can be seen of it, every head, limb and tail included, close to its edge; where something stands in front of it, along that thing's edge. Nothing else.` },
        { inlineData: { mimeType: 'image/jpeg', data } },
      ], true, 1), 11_000).catch(() => [])
      const line = (Array.isArray(list) ? list : []).map((q) => (Array.isArray(q) ? q : [q?.y, q?.x])).filter((q) => q.length === 2 && q.every((v) => Number.isFinite(Number(v))))
        .map(([y, x]) => [(at.left + share(x) * at.width) / p.width, (at.top + share(y) * at.height) / p.height] as [number, number])
      if (line.length >= 6) t.line = line
    }))
    await look.keep(known)
  }
  const placed = look.placed(known)
  return wanted.map((i) => placed[i])
}

// ── changes ─────────────────────────────────────────────────────────────────

/** An edit that stays inside a real outline: a new colour, or an area selected by hand. */
const tight = (e: EditStep) => !!e.outline?.length && (e.kind === 'color' || !e.label)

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
  return softly(d, sw, sh, w, h)
}

/** A small yes-and-no map as a mask at full size: specks go, what is left spreads a little over its edge and fades out. */
async function softly(d: Buffer, sw: number, sh: number, w: number, h: number): Promise<Buffer> {
  const one = (x: Buffer, r: number) => sharp(x, { raw: { width: sw, height: sh, channels: 1 } }).blur(r).extractChannel(0).raw().toBuffer()
  const solid = await one(d, 2)
  for (let i = 0; i < d.length; i++) d[i] = solid[i] > 90 ? 255 : 0
  const wide = await one(d, 5)
  for (let i = 0; i < d.length; i++) d[i] = Math.min(255, wide[i] * 5)
  return sharp(await one(d, 1.5), { raw: { width: sw, height: sh, channels: 1 } }).resize(w, h, { fit: 'fill', kernel: 'cubic' }).extractChannel(0).raw().toBuffer()
}

/**
 * The shadow a thing throws on a scene, as how much darker the scene became (0–255): only what hangs together with the
 * thing, read from soft versions of both, so the rock and cloth the model redrew a little are no shadow.
 */
export async function shadowOf(scene: Buffer, made: Buffer, own: Buffer, w: number, h: number): Promise<Buffer> {
  const k = Math.max(1, Math.round(Math.max(w, h) / 700)), sw = Math.max(1, Math.round(w / k)), sh = Math.max(1, Math.round(h / k)), n = sw * sh, raw = { width: w, height: h, channels: 4 as const }
  const grey = (x: Buffer) => sharp(x, { raw }).removeAlpha().resize(sw, sh, { fit: 'fill' }).greyscale().extractChannel(0).raw().toBuffer(), one = { width: sw, height: sh, channels: 1 as const }
  const [a, b, mine] = await Promise.all([grey(scene), grey(made), sharp(own, { raw: { width: w, height: h, channels: 1 } }).resize(sw, sh, { fit: 'fill' }).extractChannel(0).raw().toBuffer()])
  // under the thing itself there is nothing to compare: it must not darken its surroundings in the soft versions
  for (let i = 0; i < n; i++) if (mine[i] > 40) b[i] = a[i]
  const soft = (x: Buffer) => sharp(x, { raw: one }).blur(Math.max(1.5, Math.max(sw, sh) * 0.006)).extractChannel(0).raw().toBuffer(), [p, q] = await Promise.all([soft(a), soft(b)])
  const far = new Int32Array(n).fill(-1), next: number[] = [], d = Buffer.alloc(n), dark = new Float32Array(n), open: number[] = []
  let x0 = sw, x1 = 0, y0 = sh, y1 = 0
  for (let i = 0; i < n; i++) { dark[i] = 1 - (q[i] + 8) / (p[i] + 8); if (mine[i] > 128) { far[i] = 0; next.push(i); const x = i % sw, y = (i / sw) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y } }
  const beside = (i: number) => [i % sw ? i - 1 : -1, i % sw < sw - 1 ? i + 1 : -1, i - sw, i + sw].filter((m) => m >= 0 && m < n)
  for (let c = 0; c < next.length; c++) for (const m of beside(next[c])) if (far[m] < 0) { far[m] = far[next[c]] + 1; next.push(m) }
  const size = Math.max(1, x1 - x0, y1 - y0), reach = size * 0.45, seen = new Uint8Array(n)
  for (let i = 0; i < n; i++) if (far[i] === 0 || (far[i] > 0 && far[i] < size * 0.03)) { seen[i] = 1; open.push(i) }
  while (open.length) for (const m of beside(open.pop()!)) if (!seen[m] && far[m] <= reach && dark[m] > 0.09) { seen[m] = 1; open.push(m) }
  for (let i = 0; i < n; i++) if (seen[i]) d[i] = Math.round(255 * Math.max(0, Math.min(0.8, (dark[i] - 0.05) * 1.05)) * Math.min(1, Math.max(0, 1.4 - far[i] / reach)))
  return sharp(await soft(d), { raw: one }).resize(w, h, { fit: 'fill', kernel: 'cubic' }).extractChannel(0).raw().toBuffer()
}

/** An outline as a mask of a part of the picture: white inside, a soft edge, grown by `by` pixels. */
async function outlined(lines: [number, number][][], W: number, H: number, part: R, by: number): Promise<Buffer> {
  const d = lines.map((l) => `M${l.map(([x, y]) => `${(x * W - part.left).toFixed(1)} ${(y * H - part.top).toFixed(1)}`).join('L')}Z`).join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${part.width}" height="${part.height}"><path d="${d}" fill="#fff" fill-rule="evenodd" stroke="#fff" stroke-width="${2 * by}" stroke-linejoin="round"/></svg>`
  return sharp(Buffer.from(svg), { limitInputPixels: false }).ensureAlpha().extractChannel(3).blur(Math.max(1, by / 2)).extractChannel(0).raw().toBuffer()
}

/**
 * Changes one layer. The model sees the part around the places; only what it changed there is laid back into the
 * layer's own pixels. Without a layer: the picture as it looks is changed, and what is another there becomes a layer of
 * its own on top (a flat picture: the picture itself), so nothing below is lost and its eye compares the two.
 */
export async function change(doc: Doc, layer: LayerState | undefined, a: { edits?: EditStep[]; prompt?: string; references?: string[] }): Promise<string[]> {
  const edits = a.edits || [], prompt = (a.prompt || '').trim()
  const px = doc.layers.filter((x) => x.kind !== 'group'), onTop = !layer && px.length > 1
  const l = layer || px.find((x) => !x.hidden) || px[0]
  if (l.kind === 'group') throw new Error(`"${l.name}" is a group: pick the layer in it that should change`)
  if (l.locked && !onTop) throw new Error(`"${l.name}" is locked`)
  if (!edits.length && !prompt) throw new Error('say what should change')
  for (const e of edits) if ((e.kind === 'prompt' || e.kind === 'color') && !e.text?.trim()) throw new Error(`say what should happen to ${e.label || 'the area'}`)
  const p0: Pixels = onTop ? { rgba: await flat(doc), left: 0, top: 0, width: doc.W, height: doc.H } : await pixelsOf(doc, l), solid = isOpaque(p0.rgba)
  const refs = []
  for (const f of a.references || []) {
    const file = resolveInside(doc.dir, f)
    if (!file || !existsSync(file)) throw new Error(`no such picture: ${f}`)
    const r = await sharp(file).rotate().ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    refs.push(await sendable({ rgba: r.data, width: r.info.width, height: r.info.height }, 2048))
  }
  // the layer in the whole frame: a thing on a clear layer may move beyond its box
  const frame: Pixels = p0.left === 0 && p0.top === 0 && p0.width === doc.W && p0.height === doc.H ? p0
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
  // a sentence about the whole picture is about the scene: what is printed on it stays, unless the sentence is about that
  const over = !edits.length && !/\b(logo|badge|text|letter\w*|writing|title|sign|word\w*)\b/i.test(prompt) ? printed(doc) : Promise.resolve([])
  over.catch(() => {})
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
    for (const e of edits) if (tight(e)) { const m = await outlined(e.outline!, W, H, part, Math.max(3, Math.min(w, h) * 0.006)); for (let i = 0; i < ask.length; i++) if (m[i] > ask[i]) ask[i] = m[i] }
    for (const b of edits.filter((e) => !tight(e)).flatMap(places)) {
      const x0 = Math.max(0, Math.floor(b[0] * W - part.left)), x1 = Math.min(w, Math.ceil(b[2] * W - part.left))
      for (let y = Math.max(0, Math.floor(b[1] * H - part.top)); y < Math.min(h, Math.ceil(b[3] * H - part.top)); y++) if (x1 > x0) ask.fill(255, y * w + x0, y * w + x1)
    }
    const soft = await sharp(ask, { raw: { width: w, height: h, channels: 1 } }).blur(Math.max(2, Math.min(w, h) * 0.008)).extractChannel(0).raw().toBuffer()
    for (let i = 0; i < mask.length; i++) mask[i] = Math.round((mask[i] * Math.max(0, soft[i] * 2 - 255)) / 255)
  }
  let fix: Float32Array | null = null
  if (solid) {
    // the model's tone a shade off along the edge of a change: carried over smoothly (nb3-actions' membrane)
    const region = new Uint8Array(w * h), strip = (b: Buffer) => { const t = Buffer.allocUnsafe(w * h * 3); for (let i = 0, k = 0; i < b.length; i += 4) { t[k++] = b[i]; t[k++] = b[i + 1]; t[k++] = b[i + 2] } return t }
    let n = 0
    for (let i = 0; i < region.length; i++) if (mask[i] > 8) { region[i] = 1; n++ }
    if (n && n < region.length * 0.9) fix = membraneCorrection(strip(own), w, { left: 0, top: 0, width: w, height: h }, strip(made), region)
  }
  const fresh0 = await over
  return onNow(doc, async (doc) => {
    // the layer as it is now: a step in another place may have been quicker
    const l1 = onTop ? l : doc.layers.find((x) => x.id === l.id)
    if (!l1) throw new Error(`"${l.name}" is gone meanwhile`)
    const p = onTop || l1.file === l.file ? p0 : await pixelsOf(doc, l1), known = onTop ? null : await lookInto(doc, l1)
    const base = onTop || l1.file === l.file ? frame.rgba : p.left === 0 && p.top === 0 && p.width === W && p.height === H ? p.rgba : await flat(doc, [{ ...l1, hidden: false, opacity: 1, blend: undefined, parent: undefined }])
    const own = w === W && h === H ? base : await sharp(base, { raw: { width: W, height: H, channels: 4 } }).extract(part).raw().toBuffer(), out = Buffer.from(own)
    let any = false
    // on a layer of its own: the new pixels, there as far as they are new
    const top = onTop ? Buffer.alloc(w * h * 4) : null
    for (let i = 0; i < mask.length; i++) {
      const m = mask[i] / 255
      if (!m) continue
      any = true
      if (top) {
        const o = i * 4
        for (let c = 0; c < 3; c++) top[o + c] = fix ? Math.max(0, Math.min(255, Math.round(made[o + c] + fix[i * 3 + c]))) : made[o + c]
        top[o + 3] = Math.round(m * made[o + 3])
        continue
      }
      const o = i * 4, a0 = own[o + 3] / 255, a1 = made[o + 3] / 255, al = a0 * (1 - m) + a1 * m
      for (let c = 0; c < 3; c++) {
        const e = fix ? Math.max(0, Math.min(255, made[o + c] + fix[i * 3 + c])) : made[o + c]
        out[o + c] = al ? Math.round((own[o + c] * a0 * (1 - m) + e * a1 * m) / al) : 0
      }
      out[o + 3] = Math.round(al * 255)
    }
    if (!any) throw new Error('Nano Banana 3 gave the picture back unchanged. Say it in other words, or draw the area larger.')
    if (top) {
      const note = noteOf(edits, prompt), made1 = await store(doc, { id: newIds(doc.layers)(), name: clip(note.replace(/^./, (c) => c.toUpperCase()), 32) }, { rgba: top, left: part.left, top: part.top, width: w, height: h })
      const fresh = fresh0.filter((o) => !doc.layers.some((x) => x.id === o.id))
      // under the logo and the lettering that lie on top
      let at = doc.layers.length
      while (at > 0 && !doc.layers[at - 1].parent && (doc.layers[at - 1].graphic || doc.layers[at - 1].kind === 'vector')) at--
      await save(doc, [...doc.layers.slice(0, at), { ...made1, id: newIds([...doc.layers, ...fresh])() }, ...fresh, ...doc.layers.slice(at)], note, { sent: words.filter(Boolean).join('\n') })
      return [doc.layers.find((x) => x.file === made1.file)!.id!]
    }
    let whole = out
    if (w !== W || h !== H) {
      whole = Buffer.from(base)
      for (let y = 0; y < h; y++) out.copy(whole, ((y + part.top) * W + part.left) * 4, y * w * 4, (y + 1) * w * 4)
    }
    const next = await store(doc, { ...l1, kind: undefined }, { rgba: whole, left: 0, top: 0, width: W, height: H })
    // edits that name their thing leave the others where they are; a sentence about the whole may change anything
    if (edits.length && !prompt) {
      const own = (b: Box): Box => [(b[0] * W - p.left) / p.width, (b[1] * H - p.top) / p.height, (b[2] * W - p.left) / p.width, (b[3] * H - p.top) / p.height]
      const there = (v: number, o: number, of: number, all: number) => (o + v * of) / all, toFrame = (t: Found): Found => ({ ...t, box: [there(t.box[0], p.left, p.width, W), there(t.box[1], p.top, p.height, H), there(t.box[2], p.left, p.width, W), there(t.box[3], p.top, p.height, H)], ...(t.line ? { line: t.line.map(([x, y]) => [there(x, p.left, p.width, W), there(y, p.top, p.height, H)] as [number, number]) } : {}) })
      await handOn(doc, known, next, (t) => {
        const e = edits.find((x) => x.label && alike({ label: x.label, box: own(x.box) }, t))
        if (!e) return toFrame(t)
        if (e.kind === 'remove') return null
        if (e.kind !== 'move' || !e.to) return e.kind === 'color' ? toFrame(t) : { ...toFrame(t), line: undefined }
        const [a, b] = [e.box, e.to], x = (v: number) => b[0] + ((v - a[0]) / (a[2] - a[0])) * (b[2] - b[0]), y = (v: number) => b[1] + ((v - a[1]) / (a[3] - a[1])) * (b[3] - b[1]), f = toFrame(t)
        // turned, or drawn anew by the model at its new place: its outline is traced again there
        return { ...f, box: clampBox([x(f.box[0]), y(f.box[1]), x(f.box[2]), y(f.box[3])]), line: undefined }
      })
    }
    const fresh = fresh0.filter((o) => !doc.layers.some((x) => x.id === o.id))
    await save(doc, [...doc.layers.map((x) => (x.id === l.id ? next : x)), ...fresh], noteOf(edits, prompt), { sent: words.filter(Boolean).join('\n') })
    return [l.id!]
  })
}

// ── taking apart ────────────────────────────────────────────────────────────

const newIds = (layers: LayerState[]) => { let n = Math.max(0, ...layers.map((l) => Number(l.id) || 0)); return () => String(++n) }

/** Puts what a layer became in its place: side by side when it was the only one, else in a group of sublayers. */
function inPlace(doc: Doc, l: LayerState, parts: LayerState[], id: string): LayerState[] {
  const out = parts.filter((p) => p.id !== l.id), named = out.length === parts.length ? l.name : clip(`${l.name} + ${out.length === 1 ? out[0].name : `${out.length} things`}`, 40)
  // the picture's ground (or its only layer): what comes out of it lies right above it; another layer becomes a group of its parts
  const ground = !l.parent && l.left! <= 0 && l.top! <= 0 && l.left! + l.width! >= doc.W && l.top! + l.height! >= doc.H && parts.some((p) => p.id === l.id), alone = doc.layers.filter((x) => x.kind !== 'group').length === 1
  if (alone || ground) return doc.layers.flatMap((x) => (x.id === l.id ? parts : [x]))
  const group: LayerState = { id, name: named, kind: 'group', file: '', parent: l.parent, ...(l.hidden ? { hidden: true } : {}), ...(l.opacity != null ? { opacity: l.opacity } : {}), ...(l.blend ? { blend: l.blend } : {}) }
  return doc.layers.flatMap((x) => (x.id === l.id ? [group, ...parts.map((p) => ({ ...p, parent: id, hidden: undefined, opacity: undefined, blend: undefined }))] : [x]))
}

/** A thing to take out: its name and where it is, 0–1 of the layer's own pixels. */
interface Thing { label: string; box: Box; /** Lies flat on the picture: a logo, lettering. */ graphic?: boolean }

/** Where the things are that should get layers, the front one first. */
async function locate(p: Pixels, wanted?: string): Promise<Thing[]> {
  const data = (await sharp(p.rgba, { raw: { width: p.width, height: p.height, channels: 4 } }).resize(1536, 1536, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#808080' }).jpeg({ quality: 90 }).toBuffer()).toString('base64')
  const list = await askJson<{ label: string; box_2d: number[] }[]>([
    { text: (wanted
      ? `This picture is taken apart into layers. These things each get a layer of their own: ${wanted}. Find each of them, one entry per thing.`
      : 'This picture is taken apart into layers. Which things should each get a layer of their own? Each person, each animal, the main objects, each logo and text: what a designer would want to pick up and move, at most 8. Not the scenery, not the ground, not small things that belong to a larger one.') +
      ' Answer with a JSON array, the thing nearest to the viewer first, the farthest last, of {"label": what it is, as on a label: one or two plain English words, without article, without where it is or whose ("Man", "Red sofa", never "Sofa he sits on"), "box_2d": [ymin, xmin, ymax, xmax] in thousandths of the picture, tight around all of it that can be seen}, nothing else.' },
    { inlineData: { mimeType: 'image/jpeg', data } },
  ])
  return list.flatMap((o) => {
    const [t, l, b, r] = (o.box_2d || []).map((v) => Math.max(0, Math.min(1000, Number(v))) / 1000)
    return r - l > 0.004 && b - t > 0.004 ? [{ label: String(o.label).trim().replace(/^(the|a|an)\s+/i, '').replace(/^./, (c) => c.toUpperCase()).slice(0, 40), box: [l, t, r, b] as Box }] : []
  })
}

/** The model's answers of this hour, so a step that stopped half way (Google full) goes on where it was, unpaid. */
const answers: Map<string, { at: number; value: Promise<any> }> = ((globalThis as any).__oskarLayerAnswers ??= new Map())
function remembered<T>(parts: (Buffer | string)[], ask: () => Promise<T>): Promise<T> {
  const h = createHash('sha1')
  for (const p of parts) h.update(p)
  const key = h.digest('hex'), known = answers.get(key)
  if (known) { known.at = Date.now(); return known.value }
  for (const [k, a] of answers) if (Date.now() - a.at > 3_600_000) answers.delete(k)
  while (answers.size > 23) answers.delete([...answers].sort((a, b) => a[1].at - b[1].at)[0][0])
  const value = ask()
  answers.set(key, { at: Date.now(), value })
  value.catch(() => answers.delete(key))
  return value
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

export interface Lifted { thing: Thing; at: R; own: Buffer; tuned: Buffer; hid: Buffer; alpha: Buffer; match: number; rgba: Buffer; visible: Buffer }

/** A thing found in the picture: its outline, and the model's drawing of it where something stands in front of it. */
export async function lift(rgba: Buffer, W: number, H: number, t: Thing): Promise<Lifted> {
  const at = around(t.box, 0.1, W, H), { width: w, height: h } = at, own = crop(rgba, W, at), N = w * h
  const name = `the ${t.label.toLowerCase()}`
  const packed = await remembered([own, name], async () => {
    const f = await findAlpha(await sharp(own, { raw: { width: w, height: h, channels: 4 } }).flatten({ background: '#808080' }).png({ compressionLevel: 2 }).toBuffer(), name)
    return { match: f.match, png: await sharp(f.answer, { raw: { width: w, height: h, channels: 4 } }).png({ compressionLevel: 2 }).toBuffer(), alpha: await sharp(f.alpha, { raw: { width: w, height: h, channels: 1 } }).png().toBuffer() }
  })
  const found = { match: packed.match, answer: await sharp(packed.png).ensureAlpha().raw().toBuffer(), alpha: await sharp(packed.alpha).extractChannel(0).raw().toBuffer() }
  const { answer, alpha } = found
  // a thing cut by the picture's edge goes to the edge: the model likes to stop a few pixels short of it
  const reach = Math.max(4, Math.round(Math.max(w, h) * 0.018))
  const toEdge = (n: number, depth: number, at: (a: number, d: number) => number) => {
    const gap = new Int32Array(n), count = new Int32Array(depth + 1)
    for (let a = 0; a < n; a++) { let d = 0; while (d < depth && alpha[at(a, d)] < 200) d++; gap[a] = d; count[d]++ }
    // stopped short: the same few pixels missing along a good part of the edge, as if cut with a ruler
    let best = 0, sum = 0
    for (let d = 1; d < depth; d++) { const c = count[d] + (d > 1 ? count[d - 1] : 0) + count[d + 1] * (d + 1 < depth ? 1 : 0); if (c > sum) { sum = c; best = d } }
    if (sum < n * 0.2) return
    for (let a = 0; a < n; a++) if (gap[a] && gap[a] <= best + 2) for (let k = 0; k < gap[a]; k++) alpha[at(a, k)] = 255
  }
  const short = new Uint8Array(alpha)
  if (at.top + h >= H) toEdge(w, reach, (x, d) => (h - 1 - d) * w + x)
  if (at.top === 0) toEdge(w, reach, (x, d) => d * w + x)
  if (at.left === 0) toEdge(h, reach, (y, d) => y * w + d)
  if (at.left + w >= W) toEdge(h, reach, (y, d) => y * w + w - 1 - d)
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
    if (short[i] > 200) tuned.copy(other, o, o, o + 3)
  }
  return { thing: t, at, own, tuned, hid: await changed(solid, other, w, h, 34), alpha, match: found.match, rgba: own, visible: alpha }
}

/**
 * The layer a lifted thing becomes. What stands in front of it and gets a layer of its own (`above`) hides a part of it:
 * there the model's drawing goes. What stands in front and gets none: a thing lying on it goes along (the cat on the
 * sofa), one that reaches beyond it (a man sitting there) stays where it was, and this layer is open there. So the
 * layers on top of each other are the picture as it was, and nothing in it is lost.
 */
export async function settle(g: Lifted, above: Buffer, W: number): Promise<void> {
  const { width: w, height: h } = g.at, N = w * h, over = Buffer.allocUnsafe(N)
  for (let y = 0; y < h; y++) above.copy(over, y * w, (y + g.at.top) * W + g.at.left, (y + g.at.top) * W + g.at.left + w)
  const near = await sharp(over, { raw: { width: w, height: h, channels: 1 } }).blur(Math.max(1, Math.min(w, h) * 0.002)).extractChannel(0).raw().toBuffer()
  // the map of differences is soft by some pixels: beside what stands before it, it says nothing
  const beside = await sharp(over, { raw: { width: w, height: h, channels: 1 } }).blur(Math.max(3, Math.max(w, h) * 0.009)).extractChannel(0).raw().toBuffer()
  // the hidden places nothing of ours stands before, in coarse cells: which of them reach the thing's edge
  const s = Math.max(1, Math.ceil(Math.max(w, h) / 400)), gw = Math.ceil(w / s), gh = Math.ceil(h / s), inside = new Float32Array(gw * gh), odd = new Float32Array(gw * gh), cells = new Float32Array(gw * gh)
  for (let i = 0; i < N; i++) { const c = (((i / w) | 0) / s | 0) * gw + ((i % w) / s | 0); cells[c]++; if (g.alpha[i] > 128) { inside[c]++; if (g.hid[i] > 128 && beside[i] < 8) odd[c]++ } }
  const is = (a: Float32Array, c: number) => a[c] > cells[c] * 0.5, seen = new Uint8Array(gw * gh), out = new Uint8Array(gw * gh)
  // the photo in the same cells, to see whether it has an edge where the thing's outline runs
  const tone = new Float32Array(gw * gh * 3)
  for (let i = 0; i < N; i++) { const c = (((i / w) | 0) / s | 0) * gw + ((i % w) / s | 0), o = i * 4; for (let q = 0; q < 3; q++) tone[c * 3 + q] += g.own[o + q] / cells[c] }
  for (let c = 0; c < cells.length; c++) if (!cells[c]) cells[c] = 1
  const step = (a: number, b: number) => Math.hypot(tone[a * 3] - tone[b * 3], tone[a * 3 + 1] - tone[b * 3 + 1], tone[a * 3 + 2] - tone[b * 3 + 2])
  let some = false, size = 0
  for (let c = 0; c < inside.length; c++) if (is(inside, c)) size++
  for (let c0 = 0; c0 < odd.length; c0++) {
    if (seen[c0] || !is(odd, c0)) continue
    const part = [c0]; seen[c0] = 1
    let rim = 0, open = 0, across = 0, along = 0
    for (let k = 0; k < part.length; k++) {
      const c = part[k], x = c % gw, y = (c / gw) | 0
      for (const [u, v] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
        if (u < 0 || v < 0 || u >= gw || v >= gh) continue
        const n = v * gw + u
        if (is(odd, n)) { if (!seen[n]) { seen[n] = 1; part.push(n) } } else {
          rim++
          if (is(inside, n)) continue
          open++
          // three cells across the outline, against three cells further on either side
          const dx = u - x, dy = v - y, to = (k: number) => { const a = x + dx * k, b = y + dy * k; return a < 0 || b < 0 || a >= gw || b >= gh ? -1 : b * gw + a }
          const in4 = to(-4), in1 = to(-1), out2 = to(2), out5 = to(5)
          if (in1 < 0 || out2 < 0 || (in4 < 0 && out5 < 0)) continue
          across += step(in1, out2); along += in4 < 0 ? step(out2, out5) : out5 < 0 ? step(in4, in1) : (step(out2, out5) + step(in4, in1)) / 2
        }
      }
    }
    // a thing has a body: a thin line along the outline is the model's drawing being a pixel off, not a thing
    const mine = new Set(part), body = part.filter((c) => [c - 2, c + 2, c - 2 * gw, c + 2 * gw].every((n) => mine.has(n))).length
    if (part.length > Math.max(20, size * 0.008) && body > part.length * 0.2 && open > rim * 0.12 && across < along * 1.3) { some = true; for (const c of part) out[c] = 255 }
  }
  if (some) {
    // of the thing beside such a place only the outline may be left, a thin line: it goes too
    const rest = new Uint8Array(gw * gh), thick = new Uint8Array(gw * gh)
    for (let c = 0; c < rest.length; c++) rest[c] = is(inside, c) && !out[c] ? 1 : 0
    const all = (c: number, r: number, test: (n: number) => boolean) => { const x = c % gw, y = (c / gw) | 0; for (let v = y - r; v <= y + r; v++) for (let u = x - r; u <= x + r; u++) if (u >= 0 && v >= 0 && u < gw && v < gh && !test(v * gw + u)) return false; return true }
    for (let c = 0; c < rest.length; c++) if (rest[c] && all(c, 1, (n) => !!rest[n])) thick[c] = 1
    const near3 = (c: number, m: Uint8Array) => !all(c, 2, (n) => !m[n]), add: number[] = []
    for (let c = 0; c < rest.length; c++) if (!out[c] && inside[c] > 0 && !near3(c, thick) && near3(c, out)) add.push(c)
    for (const c of add) out[c] = 255
  }
  const leave = some ? await sharp(Buffer.from(out), { raw: { width: gw, height: gh, channels: 1 } }).resize(w, h, { fit: 'fill', kernel: 'cubic' }).extractChannel(0).raw().toBuffer() : null
  const rgba = Buffer.allocUnsafe(N * 4), visible = Buffer.allocUnsafe(N)
  for (let i = 0; i < N; i++) {
    const o = i * 4, m = (g.hid[i] / 255) * Math.min(1, near[i] / 64)
    for (let c = 0; c < 3; c++) rgba[o + c] = Math.round(g.own[o + c] * (1 - m) + g.tuned[o + c] * m)
    const a = (g.alpha[i] < 6 ? 0 : g.alpha[i]) * (leave ? 1 - Math.min(1, leave[i] / 170) * (1 - Math.min(1, near[i] / 64)) : 1)
    rgba[o + 3] = Math.round(a * Math.max(m, g.own[o + 3] / 255))
    visible[i] = Math.round(a)
  }
  g.rgba = rgba; g.visible = visible
}

/** The order the photo itself shows, the front one first: where two things overlap, it shows the one in front. */
function inDepth(photo: Buffer, W: number, all: Lifted[]): Lifted[] {
  const before = new Map<Lifted, Set<Lifted>>(all.map((g) => [g, new Set()]))
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    const a = all[i], b = all[j], x0 = Math.max(a.at.left, b.at.left), y0 = Math.max(a.at.top, b.at.top), x1 = Math.min(a.at.left + a.at.width, b.at.left + b.at.width), y1 = Math.min(a.at.top + a.at.height, b.at.top + b.at.height)
    let n = 0, da = 0, db = 0
    for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) {
      const p = (y - a.at.top) * a.at.width + x - a.at.left, q = (y - b.at.top) * b.at.width + x - b.at.left
      if (a.alpha[p] < 220 || b.alpha[q] < 220) continue
      const o = (y * W + x) * 4, off = (t: Buffer, k: number) => Math.min(60, Math.max(Math.abs(t[k * 4] - photo[o]), Math.abs(t[k * 4 + 1] - photo[o + 1]), Math.abs(t[k * 4 + 2] - photo[o + 2])))
      n++; da += off(a.tuned, p); db += off(b.tuned, q)
    }
    if (n > 60 && Math.abs(da - db) > n * 2) (da < db ? before.get(b)! : before.get(a)!).add(da < db ? a : b)
  }
  const out: Lifted[] = [], left = [...all]
  while (left.length) { const next = left.find((g) => ![...before.get(g)!].some((x) => left.includes(x))) || left[0]; out.push(next); left.splice(left.indexOf(next), 1) }
  return out
}

/** Each thing settled under what stands before it, from the front to the back → that order. */
async function stand(photo: Buffer, W: number, H: number, all: Lifted[]): Promise<Lifted[]> {
  const order = inDepth(photo, W, all), above = Buffer.alloc(W * H)
  for (const g of order) {
    await settle(g, above, W)
    for (let y = 0; y < g.at.height; y++) for (let x = 0; x < g.at.width; x++) { const k = (y + g.at.top) * W + x + g.at.left, v = g.visible[y * g.at.width + x]; if (v > above[k]) above[k] = v }
  }
  return order
}

/** Fills the places things were taken from, with what is behind them; things near each other together. */
async function fill(rgba: Buffer, W: number, H: number, taken: Lifted[], ground = ''): Promise<void> {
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
    const soft = await sharp(hole, { raw: { width: w, height: h, channels: 1 } }).blur(Math.max(2, Math.min(...g.map((t) => Math.min(t.at.width, t.at.height))) * 0.0045)).extractChannel(0).raw().toBuffer()
    const taken = Buffer.from(hole)
    for (let k = 0; k < hole.length; k++) hole[k] = soft[k] >= 8 ? 255 : 0
    // what did not go into a layer stays in the picture: never painted over, not even by the rim
    for (const t of g) for (let y = 0; y < t.at.height; y++) for (let x = 0; x < t.at.width; x++) { const i = y * t.at.width + x, k = (y + t.at.top - at.top) * w + x + t.at.left - at.left; if (t.alpha[i] > 128 && t.visible[i] <= 12 && !taken[k]) hole[k] = 0 }
    const names = g.map((t) => `the ${t.thing.label.toLowerCase()}`).join(' and ')
    const before = crop(rgba, W, at)
    const made = await remembered([before, hole, names + ground], async () => answerAt((await editInPlace({
      prompt: `Remove ${names} completely, with shadow and reflection. Continue what is behind: the same surfaces, pattern, light and grain. Add nothing new.${ground}`,
      sourceImages: [{ data: (await sharp(before, { raw: { width: w, height: h, channels: 4 } }).removeAlpha().png({ compressionLevel: 2 }).toBuffer()).toString('base64'), mimeType: 'image/png' }],
      maskImage: { data: (await sharp(hole, { raw: { width: w, height: h, channels: 1 } }).png().toBuffer()).toString('base64'), mimeType: 'image/png' },
    })).outputs, w, h))
    for (let y = 0; y < h; y++) made.copy(rgba, ((y + at.top) * W + at.left) * 4, y * w * 4, (y + 1) * w * 4)
  })
}

/**
 * The same in a layer with a clear ground (the cat off the sofa's layer): the layer goes on behind the thing where it
 * would, and stays clear elsewhere. The model sees it on a flat colour that is nowhere in it, and that colour is clear again.
 */
async function fillClear(rgba: Buffer, W: number, H: number, taken: Lifted[], name: string): Promise<void> {
  const [word, key] = groundFor(rgba), on = Buffer.allocUnsafe(rgba.length), out = new Uint8Array(W * H)
  for (let o = 0; o < rgba.length; o += 4) { const a = rgba[o + 3] / 255; for (let c = 0; c < 3; c++) on[o + c] = Math.round(rgba[o + c] * a + key[c] * (1 - a)); on[o + 3] = 255 }
  const before = Buffer.from(on)
  await fill(on, W, H, taken, ` The flat ${word} is empty ground: the ${name.toLowerCase()} goes on behind what is removed, with its own outline; where nothing of it would be, the ground is the same flat ${word}.`)
  for (const g of taken) for (let y = 0; y < g.at.height; y++) for (let x = 0; x < g.at.width; x++) if (g.visible[y * g.at.width + x] > 12) out[(y + g.at.top) * W + x + g.at.left] = 1
  for (let k = 0, o = 0; k < out.length; k++, o += 4) {
    if (!out[k] && on[o] === before[o] && on[o + 1] === before[o + 1] && on[o + 2] === before[o + 2]) continue
    if (!out[k] && rgba[o + 3] < 250) continue // beside the thing the layer's own soft edge stays
    const d = Math.hypot(on[o] - key[0], on[o + 1] - key[1], on[o + 2] - key[2]), a = Math.max(0, Math.min(1, (d - 40) / 60))
    for (let c = 0; c < 3; c++) rgba[o + c] = a ? Math.max(0, Math.min(255, Math.round((on[o + c] - key[c] * (1 - a)) / a))) : 0
    rgba[o + 3] = Math.round(a * 255)
  }
}

/**
 * A thing's colours as the photo has them: per channel the straight line from the model's values to the photo's, fitted
 * where the thing is solid and nothing before it (`cover`) hides it; the worst third of the fit is left out and it is
 * fitted again (there the model drew what the photo hides: the camel's legs behind the sofa).
 */
export function toPhoto(g: Lifted, photo: Buffer, W: number, cover: Buffer): void {
  const { width: w, height: h } = g.at, at: number[] = []
  for (let y = 0; y < h; y += 3) for (let x = 0; x < w; x += 3) { const i = y * w + x; if (g.alpha[i] >= 250 && cover[(y + g.at.top) * W + x + g.at.left] < 8) at.push(i) }
  if (at.length < 200) return
  const ph = (i: number, c: number) => photo[(((i / w) | 0) + g.at.top) * W * 4 + ((i % w) + g.at.left) * 4 + c]
  const line = (c: number, use: number[]) => {
    let n = 0, a = 0, b = 0, aa = 0, ab = 0
    for (const i of use) { const u = g.rgba[i * 4 + c], v = ph(i, c); n++; a += u; b += v; aa += u * u; ab += u * v }
    const va = aa - (a * a) / n, k = va > 1 ? Math.max(0.5, Math.min(2, (ab - (a * b) / n) / va)) : 1
    return { k, d: (b - k * a) / n }
  }
  let fit = [0, 1, 2].map((c) => line(c, at))
  const off = (i: number) => Math.max(...[0, 1, 2].map((c) => Math.abs(g.rgba[i * 4 + c] * fit[c].k + fit[c].d - ph(i, c))))
  const kept = at.map((i) => [off(i), i]).sort((p, q) => p[0] - q[0]).slice(0, Math.ceil(at.length * 0.66)).map((p) => p[1])
  fit = [0, 1, 2].map((c) => line(c, kept))
  for (let i = 0; i < w * h; i++) for (let c = 0; c < 3; c++) g.rgba[i * 4 + c] = Math.max(0, Math.min(255, Math.round(g.rgba[i * 4 + c] * fit[c].k + fit[c].d)))
}

/** A flat colour that is nowhere in a clear layer: its empty ground while the model sees it. */
function groundFor(rgba: Buffer): [string, number[]] {
  const grounds: [string, number[]][] = [['green', [0, 190, 60]], ['blue', [30, 60, 230]], ['magenta', [230, 0, 200]], ['grey', [128, 128, 128]]]
  const near = grounds.map(([, g]) => { let n = 0; for (let o = 0; o < rgba.length; o += 4 * 37) if (rgba[o + 3] > 128 && Math.hypot(rgba[o] - g[0], rgba[o + 1] - g[1], rgba[o + 2] - g[2]) < 90) n++; return n })
  return grounds[near.indexOf(Math.min(...near))]
}

/**
 * Things out of a layer, each onto a layer of its own, in ONE request to Nano Banana 3. Ralph, 21 Dec 2026: "If I select
 * 6 layers I expected you to send one request with those 6 layers", and "nano banana needs to do the layering". It gives
 * back the layer without them (what was behind them painted) and each of them alone on a clear ground, whole, in place,
 * at the picture's full size (his FalCamel picture: the plate and six things in one answer, 5440 × 3008, about 4 min).
 * Its outlines are the layers' outlines: no outline of the browser's and no map of differences cuts them (the camel's
 * legs came out chewed that way). The plate goes in only where the things were: elsewhere the layer keeps its pixels.
 */
async function takeApart(doc: Doc, l: LayerState, p: Pixels, things: Thing[], note: string): Promise<string[]> {
  const { width: W, height: H } = p, N = W * H, solid = isOpaque(p.rgba), was = await lookInto(doc, l), n = things.length
  const [word, key] = groundFor(p.rgba), shown = Buffer.from(p.rgba)
  if (!solid) for (let o = 0; o < N * 4; o += 4) { const a = shown[o + 3] / 255; for (let c = 0; c < 3; c++) shown[o + c] = Math.round(shown[o + c] * a + key[c] * (1 - a)); shown[o + 3] = 255 }
  const at = (b: Box) => `[${[b[1], b[0], b[3], b[2]].map((v) => Math.round(v * 1000)).join(', ')}]`
  // what stays in the picture and lies over a thing is named with it, so Nano Banana ends the thing along it: unnamed,
  // it drew the camel's legs whole over the sofa that stands before them (21 Dec 2026)
  const area = (b: Box) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]), meet = (a: Box, b: Box) => area([Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])])
  const inLayer = (b: Box): Box => clampBox([(b[0] * doc.W - p.left) / p.width, (b[1] * doc.H - p.top) / p.height, (b[2] * doc.W - p.left) / p.width, (b[3] * doc.H - p.top) / p.height])
  const stays = (await objectsIn(doc, l).catch(() => [] as Found[])).filter((f) => !f.kind).map((f) => ({ label: f.label.toLowerCase(), box: inLayer(f.box) }))
    .filter((f) => !things.some((t) => meet(t.box, f.box) > 0.5 * Math.max(area(t.box), area(f.box))))
  const over = (t: Thing) => { const o = stays.filter((f) => meet(t.box, f.box) > 0.02 * area(t.box) && area(f.box) < 0.6).sort((a, b) => meet(t.box, b.box) - meet(t.box, a.box)).slice(0, 4).map((f) => `the ${f.label}`); return o.length ? ` What stays on the plate and overlaps it: ${o.join(', ')}; where one of these stands in front of it, it ends exactly along that edge, as in this image (what it holds or wears goes with it).` : '' }
  const prompt = `Decompose this image into separate full-canvas raster layers, each exactly as large as this image and aligned with it pixel for pixel. Return exactly ${n + 1} images, in this order:\n` +
    `1. The background plate: this image with the ${n === 1 ? 'thing' : `${n} things`} below removed, each with its shadow and reflection, and what was behind continued: the same surfaces, pattern, light and grain. Everything else stays exactly as it is.` +
    (solid ? '' : ` The flat ${word} is empty ground: it stays the same flat ${word} wherever nothing of the ${l.name.toLowerCase()} would be.`) + '\n' +
    things.map((t, i) => `${i + 2}. The ${t.label.toLowerCase()} at ${at(t.box)} alone on a fully transparent background, at exactly the place and size it has in this image, its own pixels as they are.${over(t)}`).join('\n') +
    `\n${n > 1 ? `Each thing is whole: where another of these ${n} things stands in front of it, draw the part that is hidden. ` : ''}Where something that stays on the background plate stands in front of a thing, the thing ends along that edge, as in this image. Boxes are [ymin, xmin, ymax, xmax] in thousandths of the image.`
  const sent = (await sharp(shown, { raw: { width: W, height: H, channels: 4 } }).removeAlpha().jpeg({ quality: 95, chromaSubsampling: '4:4:4' }).toBuffer()).toString('base64')
  const res = await generateContentRaw({
    contents: [{ parts: [{ text: prompt }, { inlineData: { mimeType: 'image/jpeg', data: sent } }] }],
    generationConfig: { responseModalities: ['IMAGE'], imageConfig: { imageSize: sizeFor(W, H) }, thinkingConfig: { includeThoughts: false, thinkingLevel: 'HIGH' } },
  })
  if (!res.ok) throw new Error(res.status === 429 ? 'Vertex kept refusing: this project had made as many pictures as it may per minute. Nothing was changed; try again.' : `Nano Banana 3 answered ${res.status}: ${(await res.text()).slice(0, 200)}`)
  const pictures: string[] = ((await res.json())?.candidates?.[0]?.content?.parts || []).filter((x: any) => !x.thought && x.inlineData?.data).map((x: any) => x.inlineData.data)
  if (pictures.length !== n + 1) throw new Error(`Nano Banana 3 gave back ${pictures.length} pictures for the ground and ${n === 1 ? 'one thing' : `${n} things`}. Nothing was changed; try again.`)
  const full = (b64: string) => sharp(Buffer.from(b64, 'base64')).ensureAlpha().resize(W, H, { fit: 'fill', kernel: 'lanczos3' }).raw().toBuffer()
  // drawn a few pixels off: it goes where the photo has it (lib/craft/register.ts)
  const placed = async (rgba: Buffer) => { const a = await register(rgba, shown, 4, W, H); return a.score >= 0.6 ? placeAnswer(rgba, W, H, a) : rgba }
  const plate = await placed(await full(pictures[0])), got: Lifted[] = []
  for (let i = 0; i < n; i++) {
    const rgba = await placed(await full(pictures[i + 1]))
    let x0 = W, y0 = H, x1 = -1, y1 = -1
    for (let y = 0, o = 3; y < H; y++) for (let x = 0; x < W; x++, o += 4) if (rgba[o] >= 16) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
    if (x1 < 0) continue // nothing came back for it: it stays where it is, in the picture
    const r = { left: x0, top: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 }, own = crop(rgba, W, r), alpha = Buffer.allocUnsafe(r.width * r.height)
    for (let k = 0; k < alpha.length; k++) alpha[k] = own[k * 4 + 3]
    got.push({ thing: things[i], at: r, own: crop(shown, W, r), tuned: own, hid: Buffer.alloc(alpha.length), alpha, match: 1, rgba: own, visible: alpha })
  }
  if (!got.length) throw new Error(`Nano Banana 3 gave back nothing of ${listed(things.map((t) => t.label))}. Nothing was changed; try again.`)
  // the plate goes where the things were and a little beyond (their shadow, the light on their edge), softly
  const hole = Buffer.alloc(N)
  for (const g of got) for (let y = 0; y < g.at.height; y++) for (let x = 0; x < g.at.width; x++) { const v = g.alpha[y * g.at.width + x], k = (y + g.at.top) * W + x + g.at.left; if (v > hole[k]) hole[k] = v }
  const wide = await sharp(hole, { raw: { width: W, height: H, channels: 1 } }).blur(Math.max(2, Math.max(W, H) * 0.006)).extractChannel(0).raw().toBuffer()
  for (let k = 0; k < N; k++) wide[k] = wide[k] >= 8 ? 255 : 0
  const m = await sharp(wide, { raw: { width: W, height: H, channels: 1 } }).blur(1.5).extractChannel(0).raw().toBuffer(), rest = Buffer.from(p.rgba)
  for (let k = 0, o = 0; k < N; k++, o += 4) {
    if (!m[k]) continue
    const w = m[k] / 255
    if (solid) { for (let c = 0; c < 3; c++) rest[o + c] = Math.round(p.rgba[o + c] * (1 - w) + plate[o + c] * w); continue }
    // a clear layer: its flat ground is clear again
    const d = Math.hypot(plate[o] - key[0], plate[o + 1] - key[1], plate[o + 2] - key[2]), a = Math.max(0, Math.min(1, (d - 40) / 60)), pa = p.rgba[o + 3] / 255, na = a * w + pa * (1 - w)
    for (let c = 0; c < 3; c++) { const pc = a ? Math.max(0, Math.min(255, (plate[o + c] - key[c] * (1 - a)) / a)) : 0; rest[o + c] = na ? Math.round((pc * a * w + p.rgba[o + c] * pa * (1 - w)) / na) : 0 }
    rest[o + 3] = Math.round(na * 255)
  }
  // which stands before which: where two overlap, the one in front is what the photo shows
  const order = inDepth(shown, W, got), id = newIds(doc.layers), gid = id(), made: LayerState[] = [], cover = Buffer.alloc(N)
  // the photo's colours: Nano Banana drew the man's purple robe pale lilac once (21 Dec 2026). Each thing's colours are
  // matched to the photo where it is seen there, the front one first; nothing of its outline changes
  for (const g of order) {
    toPhoto(g, shown, W, cover)
    for (let y = 0; y < g.at.height; y++) for (let x = 0; x < g.at.width; x++) { const v = g.alpha[y * g.at.width + x], k = (y + g.at.top) * W + x + g.at.left; if (v > cover[k]) cover[k] = v }
  }
  for (const g of [...order].reverse()) made.push(await store(doc, { id: id(), name: g.thing.label, ...(g.thing.graphic ? { graphic: true } : {}) }, { rgba: g.rgba, left: p.left + g.at.left, top: p.top + g.at.top, width: g.at.width, height: g.at.height }))
  let keep = solid
  if (!solid) { let had = 0, has = 0; for (let k = 3; k < rest.length; k += 4) { if (p.rgba[k] > 40) had++; if (rest[k] > 40) has++ } keep = has > had * 0.03 }
  const ground = keep ? await store(doc, { id: l.id!, name: l.name, locked: l.locked }, { ...p, rgba: rest }) : null, all = ground ? [ground, ...made] : made
  if (ground) await handOn(doc, was, ground, (t) => (order.some((g) => alike(g.thing, t)) ? null : t))
  await save(doc, inPlace(doc, l, all, gid), clip(`${note}: ${made.map((x) => x.name).reverse().join(', ')}`, 80), { sent: prompt })
  return made.map((x) => x.id!)
}

const listed = (names: string[]) => (names.length > 3 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.join(', '))
/**
 * Things onto layers of their own at once: their own pixels, cut along the outlines the browser found. The photo below keeps
 * them until what is behind them is painted (`heal`); each layer knows that it is waiting for it (`hole`).
 */
export const liftOut = (doc: Doc, l: LayerState, things: Parameters<typeof liftNow>[2], masks?: Buffer): Promise<string[]> => onNow(doc, (now) => liftNow(now, now.layers.find((x) => x.id === l.id) || l, things, masks))
async function liftNow(doc: Doc, l: LayerState, things: { label: string; box: Box; place?: Box; bytes: number; graphic?: boolean }[], masks?: Buffer): Promise<string[]> {
  if (l.kind === 'group') throw new Error(`"${l.name}" is a group: pick the layer that holds it`)
  if (!things.length || !masks?.length) throw new Error('the outlines are missing')
  const p = await pixelsOf(doc, l), id = newIds(doc.layers), gid = id(), made: LayerState[] = [], gone: Found[] = [], flatOnes = await graphicsIn(doc, l)
  for (let i = 0, from = 0; i < things.length; from += things[i++].bytes) {
    const t = things[i], at = { left: Math.round(t.box[0] * p.width), top: Math.round(t.box[1] * p.height), width: 0, height: 0 }
    at.width = Math.min(p.width - at.left, Math.round(t.box[2] * p.width) - at.left); at.height = Math.min(p.height - at.top, Math.round(t.box[3] * p.height) - at.top)
    if (at.left < 0 || at.top < 0 || at.width < 1 || at.height < 1) throw new Error(`${t.label} lies outside "${l.name}"`)
    const mask = await sharp(masks.subarray(from, from + t.bytes)).ensureAlpha().extractChannel(3).resize(at.width, at.height, { fit: 'fill' }).raw().toBuffer(), rgba = crop(p.rgba, p.width, at)
    for (let k = 0; k < mask.length; k++) rgba[k * 4 + 3] = Math.round((rgba[k * 4 + 3] * mask[k]) / 255)
    const name = clip(t.label.replace(/^./, (c) => c.toUpperCase()), 40), place = { left: p.left + at.left, top: p.top + at.top, width: at.width, height: at.height }
    const raw = await store(doc, { id: id(), name, ...(t.graphic || flatOnes.some((g) => alike(g, t)) ? { graphic: true } : {}) }, { rgba, ...place })
    // the first cut-out stays as it was, for `heal`; the layer's own edge pixels lose what was behind them
    const own = await store(doc, raw, { rgba, ...place })
    await defringeImage(join(doc.dir, own.file), join(doc.dir, own.file), { mode: 'decontaminate', radius: 3, amount: 0.85 }).catch(() => {})
    made.push({ ...own, hole: { in: l.id!, file: raw.file, left: raw.left!, top: raw.top!, width: raw.width!, height: raw.height! } })
    gone.push({ label: t.label, box: t.place || t.box })
  }
  // the same file below, but these are on layers now
  const look = await lookInto(doc, l), known = await (found.get(look.key) || look.read())
  if (known) { const k = { things: known.things.filter((t) => !gone.some((g) => alike(g, t))) }; found.set(look.key, Promise.resolve(k)); await look.keep(k) }
  // what matters most was found first and lies in front
  await save(doc, inPlace(doc, l, [l, ...[...made].reverse()], gid), clip(`${listed(made.map((m) => m.name))} on ${made.length > 1 ? 'layers' : 'a layer'}`, 80))
  return made.map((m) => m.id!)
}

/** Paints what is behind lifted things into the layer they came from. The version it belongs to is amended, none is added. */
export async function heal(doc: Doc, wanted: LayerState[]): Promise<string[]> {
  const by = new Map<string, LayerState[]>()
  for (const l of wanted) if (l.hole && doc.layers.some((x) => x.id === l.hole!.in)) by.set(l.hole.in, [...(by.get(l.hole.in) || []), l])
  const ids = wanted.map((l) => l.id!), close = (ls: LayerState[]) => ls.map((x) => (ids.includes(x.id!) ? { ...x, hole: undefined } : x))
  for (const [from, lifted] of by) {
    const l = doc.layers.find((x) => x.id === from)!, p = await pixelsOf(doc, l), { width: W, height: H } = p
    const taken = await Promise.all(lifted.map(async (x): Promise<Lifted> => {
      const h = x.hole!, at = { left: h.left - p.left, top: h.top - p.top, width: h.width, height: h.height }, alpha = await sharp(join(doc.dir, h.file)).ensureAlpha().extractChannel(3).raw().toBuffer(), own = crop(p.rgba, W, at), none = Buffer.alloc(alpha.length)
      return { thing: { label: x.name, box: [at.left / W, at.top / H, (at.left + at.width) / W, (at.top + at.height) / H] }, at, own, tuned: own, hid: none, alpha, match: 1, rgba: own, visible: alpha }
    }))
    const rest = Buffer.from(p.rgba)
    if (isOpaque(p.rgba)) await fill(rest, W, H, taken); else await fillClear(rest, W, H, taken, l.name)
    await onNow(doc, async (now) => {
      const l1 = now.layers.find((x) => x.id === from)
      if (!l1) return
      // only what was painted goes onto the layer as it is now
      const base = l1.file === l.file ? p : await pixelsOf(now, l1), out = Buffer.from(base.rgba)
      for (let o = 0; o < out.length; o += 4) if (rest[o] !== p.rgba[o] || rest[o + 1] !== p.rgba[o + 1] || rest[o + 2] !== p.rgba[o + 2] || rest[o + 3] !== p.rgba[o + 3]) rest.copy(out, o, o, o + 4)
      const was = await lookInto(now, l1), next = await store(now, { ...l1, kind: undefined }, { ...base, rgba: out })
      await handOn(now, was, next, (t) => t)
      await save(now, close(now.layers.map((x) => (x.id === from ? next : x))), now.rec!.preset || '', { sent: now.rec!.userPrompt, version: now.rec!.versionOf || now.rec!.id })
    })
  }
  if (!by.size && wanted.some((l) => l.hole)) await onNow(doc, (now) => save(now, close(now.layers), now.rec!.preset || '', { sent: now.rec!.userPrompt, version: now.rec!.versionOf || now.rec!.id }))
  return ids
}

/** One layer into sublayers: the things named (or what a designer would pick up), each on its own. */
export async function split(doc: Doc, l: LayerState, prompt?: string, wanted?: { label: string; box: Box }[]): Promise<string[]> {
  if (l.kind === 'group') throw new Error(`"${l.name}" is a group already: pick a layer in it`)
  const p = await pixelsOf(doc, l)
  if (wanted?.length) {
    // picked one by one: exactly these; which stands before which is read from the photo
    const x = (v: number) => (v * doc.W - p.left) / p.width, y = (v: number) => (v * doc.H - p.top) / p.height
    return takeApart(doc, l, p, wanted.slice(0, 12).map((t) => ({ label: clip(t.label, 40), box: clampBox([x(t.box[0]), y(t.box[1]), x(t.box[2]), y(t.box[3])]) })), 'Split')
  }
  const things = await locate(p, prompt?.trim().replace(/^layers:\s*/i, ''))
  if (!things.length) throw new Error(prompt?.trim() ? `"${prompt.trim()}" was not found in "${l.name}"` : `nothing to take out of "${l.name}"`)
  return takeApart(doc, l, p, things.slice(0, 12), 'Split')
}

/** One thing out of a layer (at `box`, 0–1 of the picture, when it was clicked). */
export async function cut(doc: Doc, l: LayerState, subject: string, box?: Box): Promise<string[]> {
  if (!subject?.trim()) throw new Error('say what to cut out')
  if (l.kind === 'group') throw new Error(`"${l.name}" is a group: pick the layer that holds ${subject}`)
  const p = await pixelsOf(doc, l), name = subject.trim().replace(/^(the|a|an)\s+/i, '').replace(/^./, (c) => c.toUpperCase()).slice(0, 40)
  const b = box && clampBox([(box[0] * doc.W - p.left) / p.width, (box[1] * doc.H - p.top) / p.height, (box[2] * doc.W - p.left) / p.width, (box[3] * doc.H - p.top) / p.height])
  const t = b ? { label: name, box: b } : (await locate(p, name))[0]
  if (!t) throw new Error(`"${subject.trim()}" was not found in "${l.name}"`)
  return takeApart(doc, l, p, [{ ...t, label: name, graphic: (await graphicsIn(doc, l)).some((g) => alike({ ...g, label: name }, { label: name, box: t.box })) }], 'Cut out')
}

/**
 * Where something stands in front of the thing, what is hidden is known only roughly (in steps of some pixels). There
 * every pixel goes to what it looks like: the scene as it was (within a few pixels, the model never redraws a pot in
 * exactly the same place), or the thing right beside it.
 */
export async function cleanAgainst(thing: Buffer, alpha: Buffer, g: Lifted, scene: Buffer, made: Buffer, w: number, h: number) {
  const near = Math.max(6, Math.round(Math.max(g.at.width, g.at.height) * 0.014)), one = { raw: { width: w, height: h, channels: 1 as const } }, n = w * h, whole = Buffer.alloc(n), gone = Buffer.alloc(n)
  for (let y = 0; y < g.at.height; y++) for (let x = 0; x < g.at.width; x++) { const i = (y + g.at.top) * w + x + g.at.left, a = g.alpha[y * g.at.width + x]; whole[i] = a; if (a > 127 && alpha[i] < 128) gone[i] = 255 }
  const band = await sharp(gone, one).blur(near).extractChannel(0).raw().toBuffer(), open = (i: number) => band[i] > 8 && band[i] < 235 && whole[i] > 8
  const sure = (i: number) => whole[i] > 250 && band[i] <= 8, step = Math.max(1, Math.round(near / 8)), far = Math.max(1, Math.round(near * 0.8)), own = Buffer.alloc(n)
  // outside the open part it is settled, so that smoothing has something to lean on
  for (let i = 0; i < n; i++) if (band[i] <= 8) own[i] = 255
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, o = i * 4
    if (!open(i)) continue
    let before = 1e9
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
      const X = x + dx * step, Y = y + dy * step
      if (X < 0 || Y < 0 || X >= w || Y >= h) continue
      const q = (Y * w + X) * 4, d = Math.abs(made[o] - scene[q]) + Math.abs(made[o + 1] - scene[q + 1]) + Math.abs(made[o + 2] - scene[q + 2])
      if (d < before) before = d
    }
    // the thing can have several colours there, a hand on a robe: the closest one counts
    let now = 120
    for (let dy = -5; dy <= 5; dy++) for (let dx = -5; dx <= 5; dx++) {
      const X = x + dx * far, Y = y + dy * far
      if (X < 0 || Y < 0 || X >= w || Y >= h || !sure(Y * w + X)) continue
      const q = (Y * w + X) * 4, d = Math.abs(made[o] - made[q]) + Math.abs(made[o + 1] - made[q + 1]) + Math.abs(made[o + 2] - made[q + 2])
      if (d < now) now = d
    }
    own[i] = Math.round(255 * Math.max(0, Math.min(1, ((before + 6) / (before + now + 12) - 0.3) / 0.25)))
  }
  // what stands in front hangs together with what is hidden for certain; a hole on its own is a dark fold of the thing
  const joined = new Uint8Array(n), todo: number[] = []
  for (let i = 0; i < n; i++) if (gone[i] && band[i] >= 235) { joined[i] = 1; todo.push(i) }
  while (todo.length) { const i = todo.pop()!, x = i % w; for (const m of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (m >= 0 && m < n && !joined[m] && own[m] < 128 && open(m)) { joined[m] = 1; todo.push(m) } }
  for (let i = 0; i < n; i++) if (own[i] < 128 && open(i) && !joined[i]) own[i] = 255
  // single pixels follow their neighbours
  const calm = await sharp(own, one).median(5).blur(0.8).extractChannel(0).raw().toBuffer()
  for (let i = 0; i < n; i++) if (open(i)) { const o = i * 4; alpha[i] = Math.round((whole[i] * calm[i]) / 255); for (let c = 0; c < 3; c++) thing[o + c] = made[o + c] }
}

/**
 * A layer that was put somewhere by hand, made to belong there. The model sees the scene with it and draws it seated:
 * contact, shadow, light, and what stands in front of it. From that scene the thing is cut out as in a split, and its
 * shadow is kept as darkness: the layer is the thing and its shadow, nothing else, and can be moved again. Everything
 * else in the picture keeps its own pixels.
 */
export async function fit(doc: Doc, l: LayerState): Promise<string[]> {
  if (l.kind === 'group') throw new Error(`"${l.name}" is a group: pick the layer in it that should fit in`)
  if (l.locked) throw new Error(`"${l.name}" is locked`)
  const { W, H } = doc, p = await pixelsOf(doc, l)
  const [now, scene] = await Promise.all([flat(doc), flat(doc, doc.layers.map((x) => (x.id === l.id ? { ...x, hidden: true } : x)))])
  const box = clampBox([p.left / W, p.top / H, (p.left + p.width) / W, (p.top + p.height) / H])
  if (box[2] - box[0] < 0.002 || box[3] - box[1] < 0.002) throw new Error(`"${l.name}" lies outside the picture`)
  const part = around(box, 0.4, W, H), { width: w, height: h } = part, own = crop(now, W, part), under = crop(scene, W, part), solid = isOpaque(own)
  const inPart: Box = clampBox([(box[0] * W - part.left) / w, (box[1] * H - part.top) / h, (box[2] * W - part.left) / w, (box[3] * H - part.top) / h])
  const name = l.name.toLowerCase(), sent = await framed({ rgba: own, width: w, height: h }), [x0, y0, x1, y1] = inPart.map((v) => Math.round(v * 1000))
  const ask = `The ${name} at [${y0}, ${x0}, ${y1}, ${x1}] ([top, left, bottom, right] in thousandths) was put into this photograph by hand, like a cut-out. Make it part of the scene: the very same ${name}, at the same place and size, resting on what is under it, with contact and a shadow, lit like the scene, its edges natural. What stands in front of it covers it. Everything else stays exactly as it is: the same frame, position, sharpness, light and grain.`
  const r = await remembered([ask, sent.image.data], () => callGemini({ prompt: ask, sourceImages: [sent.image], aspectRatio: sent.ratio, imageSize: sent.size, ...(solid ? {} : { background: 'transparent' as const }) }))
  const made = await sent.back(r.outputs)
  // the thing out of the new scene, with what stands before it left where it is
  const [g] = await stand(made, w, h, [await lift(made, w, h, { label: l.name, box: inPart })])
  if (!g || g.match < 0.5) throw new Error(`${l.name} could not be cut out of the new scene cleanly. Try again, or move it a little.`)
  const thing = Buffer.alloc(w * h * 4), alpha = Buffer.alloc(w * h)
  for (let y = 0; y < g.at.height; y++) for (let x = 0; x < g.at.width; x++) { const a = (y * g.at.width + x) * 4, i = (y + g.at.top) * w + x + g.at.left; g.rgba.copy(thing, i * 4, a, a + 4); alpha[i] = g.rgba[a + 3] }
  await cleanAgainst(thing, alpha, g, under, made, w, h)
  const shade = await shadowOf(under, made, alpha, w, h)
  for (let i = 0; i < alpha.length; i++) {
    const a = alpha[i] / 255, s = (shade[i] / 255) * (1 - a), all = a + s, o = i * 4
    if (all < 0.004) { thing[o + 3] = 0; continue }
    for (let c = 0; c < 3; c++) thing[o + c] = Math.round((thing[o + c] * a) / all)
    thing[o + 3] = Math.round(all * 255)
  }
  const next = await store(doc, { ...l, kind: undefined, opacity: undefined, blend: undefined }, { rgba: thing, left: part.left, top: part.top, width: w, height: h })
  await save(doc, doc.layers.map((x) => (x.id === l.id ? next : x)), `Fitted in: ${l.name}`, { sent: ask })
  return [l.id!]
}

/** What lies flat on a layer (a logo, lettering), as far as it was found: places in the layer's own measure. */
async function graphicsIn(doc: Doc, l: LayerState): Promise<Found[]> {
  const k = await found.get((await lookInto(doc, l)).key)?.catch(() => null) ?? await (await lookInto(doc, l)).read()
  return (k?.things || []).filter((t) => t.kind === 'graphic')
}
/**
 * The logo and the lettering before the whole picture is made anew: what lies flat on it already as a layer stays, what
 * is still in the photo is lifted off it. Another camera or another light is for the scene, never for what is printed on it.
 */
async function printed(doc: Doc): Promise<LayerState[]> {
  const have = doc.layers.filter((l) => l.graphic || l.kind === 'vector'), id = newIds(doc.layers), got: LayerState[] = []
  for (const l of doc.layers.filter((x) => x.kind !== 'group' && !x.hidden && !x.graphic && x.kind !== 'vector')) {
    const flatOnes = await graphicsIn(doc, l)
    if (!flatOnes.length) continue
    const p = await pixelsOf(doc, l)
    const lifted = await Promise.all(flatOnes.slice(0, 4).map((t) => lift(p.rgba, p.width, p.height, { label: t.label, box: t.box }).catch(() => null)))
    for (const g of await stand(p.rgba, p.width, p.height, lifted.flatMap((g) => (g && g.match >= 0.6 ? [g] : [])))) got.push(await store(doc, { id: id(), name: g.thing.label, graphic: true }, { rgba: g.rgba, left: p.left + g.at.left, top: p.top + g.at.top, width: g.at.width, height: g.at.height }))
  }
  return [...got, ...have.map((l) => ({ ...l, parent: undefined }))]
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
  const { W, H } = doc, whole = await flat(doc), sent = await framed({ rgba: whole, width: W, height: H })
  // what is seen from there, worked out first: asked for "from behind" alone, the image model turns the man round and
  // leaves the camera where it was (18 Dec 2026)
  const { view } = await askJson<{ view: string }>([
    { text: `A photographer walks round in this scene and takes it again: ${camera}. Nobody and nothing in the scene moves or turns; only the camera does. Work out the space: where each thing stands, which way it faces, how far away it is. Then say what the new photograph shows, as instructions for an artist: which side of each person, animal and piece of furniture is now seen, what is now in front, what behind, what on the left and on the right of the frame, what is gone from the frame, and what new surroundings come into view. ` +
      'Describe only what is in the new frame; leave out logos and texts that lie flat on the picture. 60 to 120 words, plain English. Answer with JSON: {"view": "..."}' },
    { inlineData: { mimeType: 'image/jpeg', data: (await sharp(whole, { raw: { width: W, height: H, channels: 4 } }).flatten({ background: '#808080' }).resize(1536, 1536, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer()).toString('base64') } },
  ])
  const ask = `A new photograph of the scene in this image, taken at the same moment from another place: ${camera}. The new frame: ${view.trim()}\n` +
    'It is a different composition, not this image cropped, tilted or with its people turned. The people, animals, things, clothes, faces, materials, weather and light are the same ones, each with its own shape seen from there. No logo, no text laid over the picture.'
  const [r, over] = await Promise.all([callGemini({ prompt: ask, sourceImages: [sent.image], aspectRatio: sent.ratio, imageSize: sent.size }), printed(doc)])
  const l = await store(doc, { id: newIds([...doc.layers, ...over])(), name: 'Background' }, { rgba: await sent.back(r.outputs), left: 0, top: 0, width: W, height: H })
  await save(doc, [l, ...over], clip(`Shot: ${SHOTS[which] ? which : camera}`, 80), { sent: ask })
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
  const [r, over] = await Promise.all([callGemini({ prompt: ask, sourceImages: [sent.image], aspectRatio: sent.ratio, imageSize: sent.size }), printed(doc)]), fresh = over.filter((o) => !doc.layers.some((l) => l.id === o.id))
  const made = await sent.back(r.outputs)
  // the light is the model's, the detail the photo's: how much lighter or darker, warmer or cooler each place became
  const at = Math.max(1, Math.max(W, H) / 1400), soft = (b: Buffer) => sharp(b, { raw: { width: W, height: H, channels: 4 } }).removeAlpha().blur(Math.max(0.6, at)).raw().toBuffer()
  const [a, b] = await Promise.all([soft(own), soft(made)])
  const shownOnes = doc.layers.filter((l) => l.kind !== 'group' && l.kind !== 'vector' && !l.hidden && !l.graphic), next = new Map<string, LayerState>()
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
    const was = await lookInto(doc, l), lit = await store(doc, { ...l, kind: undefined }, { ...p, rgba: out })
    // the same things in the same places; the logo that was lifted off is a layer now
    await handOn(doc, was, lit, (t) => (fresh.length && t.kind === 'graphic' ? null : t))
    next.set(l.id!, lit)
  }
  await save(doc, [...doc.layers.map((l) => next.get(l.id!) || l), ...fresh], clip(`Light: ${lightInWords(light).replace('The main light comes ', '')}`, 80), { sent: ask })
  return []
}

/**
 * Paints an empty strip beside the picture as its continuation, into `rgba`. The model sees the strip and about as much
 * of the picture next to it, at full size; the strip holds only a blur of the edge's colours (a mirrored start it took
 * for the scene: a second Ferris wheel, 18 Dec 2026).
 */
async function goOn(rgba: Buffer, W: number, H: number, hole: R, words?: string): Promise<void> {
  const across = hole.height >= H || hole.width < hole.height ? 'x' : 'y', depth = across === 'x' ? hole.width : hole.height, along = across === 'x' ? hole.height : hole.width
  const first = across === 'x' ? hole.left === 0 : hole.top === 0, room = (across === 'x' ? W : H) - depth
  // as much of the picture as makes a ratio the model draws, at least as deep as the strip
  const ratio = (d: number) => (across === 'x' ? nearestRatio(d, along) : nearestRatio(along, d))
  let deep = Math.min(depth + room, Math.max(depth * 2, depth + along * 0.45))
  const want = ratio(deep).value, fitted = across === 'x' ? along * want : along / want
  if (fitted > depth * 1.4 && fitted <= depth + room) deep = fitted
  deep = Math.round(deep)
  const part: R = across === 'x' ? { left: first ? 0 : W - deep, top: hole.top, width: deep, height: along } : { left: hole.left, top: first ? 0 : H - deep, width: along, height: deep }
  const { width: w, height: h } = part, own = crop(rgba, W, part), N = w * h
  const empty = (x: number, y: number) => { const d = across === 'x' ? x : y, n = across === 'x' ? w : h; return first ? d < depth : d >= n - depth }
  // the edge's colours, drawn out and blurred
  const start = Buffer.from(own)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (empty(x, y)) {
    const u = across === 'x' ? (first ? depth : w - depth - 1) : x, v = across === 'x' ? y : first ? depth : h - depth - 1
    own.copy(start, (y * w + x) * 4, (v * w + u) * 4, (v * w + u) * 4 + 3); start[(y * w + x) * 4 + 3] = 255
  }
  const soft = await sharp(start, { raw: { width: w, height: h, channels: 4 } }).blur(Math.max(12, along * 0.035)).raw().toBuffer(), region = new Uint8Array(N)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (empty(x, y)) { const i = y * w + x; region[i] = 1; soft.copy(start, i * 4, i * 4, i * 4 + 3) }
  const k = Math.round((1000 * depth) / deep), where = across === 'x' ? (first ? `[0, 0, 1000, ${k}]` : `[0, ${1000 - k}, 1000, 1000]`) : first ? `[0, 0, ${k}, 1000]` : `[${1000 - k}, 0, 1000, 1000]`
  const sent = await framed({ rgba: start, width: w, height: h })
  const made = await remembered([start, words || ''], async () => sent.back((await callGemini({
    prompt: `This photograph was cut off; the blurred strip at ${where} ([top, left, bottom, right] in thousandths) is missing. Paint it: the place goes on there as it would in reality, with new ground, landscape and sky of its own, sharp and in the same perspective, light, colours and grain; what is cut by the old edge is completed. ${words?.trim() || 'No new main subject.'} ` +
      'Nothing of the picture is repeated or mirrored. Everything outside the strip stays exactly as it is, in the same place.',
    sourceImages: [sent.image], aspectRatio: sent.ratio, imageSize: sent.size,
  })).outputs))
  const strip = (b: Buffer) => { const t = Buffer.allocUnsafe(N * 3); for (let i = 0, q = 0; i < b.length; i += 4) { t[q++] = b[i]; t[q++] = b[i + 1]; t[q++] = b[i + 2] } return t }
  // the model's tone a shade off at the old edge is carried over, and the last pixels of the picture fade into it
  const fix = membraneCorrection(strip(own), w, { left: 0, top: 0, width: w, height: h }, strip(made), region), fade = Math.max(2, Math.round(along * 0.004))
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, o = i * 4, d = across === 'x' ? (first ? x - depth : w - depth - 1 - x) : first ? y - depth : h - depth - 1 - y
    if (d >= fade) continue
    const m = d < 0 ? 1 : 1 - (d + 1) / (fade + 1), t = ((y + part.top) * W + x + part.left) * 4
    // the correction belongs to the edge: deep in the new room the model's own tone is right
    const near = d < 0 ? Math.max(0, 1 + d / (along * 0.35)) : 1
    for (let c = 0; c < 3; c++) rgba[t + c] = Math.max(0, Math.min(255, Math.round((region[i] ? 0 : own[o + c] * (1 - m)) + (made[o + c] + fix[i * 3 + c] * near) * (region[i] ? 1 : m))))
    rgba[t + 3] = 255
  }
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
    // the lowest layer goes on, side by side with what is there: left and right first, then above and below over the new width
    const p = await pixelsOf(doc, base), own = Buffer.alloc(width * height * 4)
    const x0 = Math.max(0, p.left), y0 = Math.max(0, p.top), x1 = Math.min(width, p.left + p.width), y1 = Math.min(height, p.top + p.height)
    for (let y = y0; y < y1; y++) p.rgba.copy(own, (y * width + x0) * 4, ((y - p.top) * p.width + x0 - p.left) * 4, ((y - p.top) * p.width + x1 - p.left) * 4)
    const go = (r: R) => goOn(own, width, height, r, f.prompt)
    await Promise.all([x0 > 0 ? go({ left: 0, top: y0, width: x0, height: y1 - y0 }) : null, x1 < width ? go({ left: x1, top: y0, width: width - x1, height: y1 - y0 }) : null])
    await Promise.all([y0 > 0 ? go({ left: 0, top: 0, width, height: y0 }) : null, y1 < height ? go({ left: 0, top: y1, width, height: height - y1 }) : null])
    const made = await store(doc, { ...base, kind: undefined }, { rgba: own, left: 0, top: 0, width, height })
    layers[layers.indexOf(base)] = made
    touched = [made.id!]
  }
  await save(doc, layers, more ? `Expanded to ${width} × ${height}` : `Cropped to ${width} × ${height}`)
  return touched
}
