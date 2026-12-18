/**
 * G (Nano Banana 3 plan, 17 Dec 2026): a layered picture as the Layers subtab works with it.
 *
 * On disk, one layered picture is: the flat picture (`<stem>.png`, what the website, the library tile and every tool
 * that knows nothing of layers use — rewritten whenever a layer changes or is switched off), one full-frame PNG per
 * layer (`<stem>-layer-N.png`, bottom to top, the first the filled-in background), and its LINEAGE record. The record's
 * `nb3.layerState` says which layers belong to it, their names, order, and which are switched off, moved or faded; a
 * change appends a new record for the same picture (a copy of the last one with the new state), so the library and
 * every reader take the latest. No new store. The Photoshop file is written when it is asked for, never kept up to date.
 *
 * Every action here is one image-op (`layers`), so Studio's Layers subtab and the agents' image_ops do the same thing.
 */
import { copyFile, mkdir, unlink, writeFile } from 'fs/promises'
import { existsSync } from 'fs'
import { basename, dirname, join } from 'path'
import sharp from 'sharp'
import { callGemini, generateContentRaw } from './gemini'
import { editInPlace, findAlpha } from './nb3-actions'
import { appendLineageLocked, newGenerationId, originFrom, readLineage, withSessionLock } from './lineage-store'
import { resolveInside } from './session-paths'
import type { GenerationRecord, LayerState } from './types'
import { packLayersToPsd } from './craft/psd-pack'
import { readPsd } from './craft/psd-read'

export type LayersAction =
  | { action: 'open-psd' }
  | { action: 'state' }
  | { action: 'set'; layers: LayerState[] }
  | { action: 'merge'; indices: number[] }
  | { action: 'duplicate'; index: number }
  | { action: 'extract'; indices: number[]; outputName?: string }
  | { action: 'flatten'; outputName?: string }
  | { action: 'psd' }
  | { action: 'web' }
  | { action: 'name' }
  | { action: 'edit'; indices: number[]; prompt: string; size?: '1K' | '2K' }
  | { action: 'add'; prompt: string; size?: '1K' | '2K' }
  /** One layer into several: the things named get their own, what is left of it stays. */
  | { action: 'split'; index: number; prompt: string; size?: '1K' | '2K' }
  /** One thing out of a layer (the background unless `index` says otherwise) as its own layer, the hole filled in. */
  | { action: 'cut'; subject: string; index?: number }

export interface LayersResult {
  layers: LayerState[]
  /** Files written by this action, session-relative (a new picture, the PSD, the web files). */
  files: string[]
  width: number
  height: number
  /** `web`: the picture as page markup — the frame with every layer at its place (skills/scroll-layers). */
  markup?: string
  /** `open-psd`: what the file had that Oskar shows otherwise (adjustment layers, blend modes). */
  notes?: string[]
}

type ImagesMdEntry = (filename: string, note: string, operation: string) => Promise<void>

const stemOf = (f: string) => basename(f).replace(/\.[^.]+$/, '')
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'layer'

/** The picture's last record that has layers. */
async function layeredRecord(sessionId: string, picture: string): Promise<GenerationRecord> {
  const recs = (await readLineage(sessionId)).filter((r) => r.resultImage === picture && (r.nb3?.layerState?.length || r.nb3?.layers?.length))
  const rec = recs[recs.length - 1]
  if (!rec) throw new Error(`${picture} has no layers (split it first: Layers › Decompose Scene)`)
  return rec
}

/** The layers of a record; an older record (layers as file names only) gets plain names. */
export function stateOf(rec: GenerationRecord): LayerState[] {
  if (rec.nb3?.layerState?.length) return rec.nb3.layerState.map((l) => ({ ...l }))
  return (rec.nb3?.layers || []).map((file, i) => ({ file, name: i === 0 ? 'Background' : `Layer ${i + 1}` }))
}

/** One layer as it shows in the picture: full frame W×H, moved by dx/dy, faded by opacity — raw RGBA. */
export async function placedLayer(path: string, l: Pick<LayerState, 'dx' | 'dy' | 'opacity'>, W: number, H: number): Promise<Buffer> {
  const dx = Math.round(l.dx || 0), dy = Math.round(l.dy || 0)
  let img = sharp(await sharp(path).ensureAlpha().resize(W, H, { fit: 'fill' }).png().toBuffer())
  if (dx || dy) {
    if (Math.abs(dx) >= W || Math.abs(dy) >= H) return Buffer.alloc(W * H * 4)
    // two passes: sharp runs a chained extract before the extend
    const grown = await img
      .extend({ top: Math.max(dy, 0), bottom: Math.max(-dy, 0), left: Math.max(dx, 0), right: Math.max(-dx, 0), background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png().toBuffer()
    img = sharp(await sharp(grown).extract({ left: Math.max(-dx, 0), top: Math.max(-dy, 0), width: W, height: H }).png().toBuffer())
  }
  const raw = await img.ensureAlpha().raw().toBuffer()
  const op = l.opacity == null ? 1 : Math.max(0, Math.min(1, l.opacity))
  if (op < 1) for (let i = 3; i < raw.length; i += 4) raw[i] = Math.round(raw[i] * op)
  return raw
}

/** Layers composited bottom to top (the switched-off ones left out) — raw RGBA W×H. */
async function composite(sessionDir: string, layers: LayerState[], W: number, H: number): Promise<Buffer> {
  const out = Buffer.alloc(W * H * 4)
  for (const l of layers) {
    if (l.hidden) continue
    const src = await placedLayer(join(sessionDir, l.file), l, W, H)
    for (let i = 0; i < out.length; i += 4) {
      const a = src[i + 3] / 255
      if (!a) continue
      const b = out[i + 3] / 255, ao = a + b * (1 - a)
      for (let c = 0; c < 3; c++) out[i + c] = Math.round((src[i + c] * a + out[i + c] * b * (1 - a)) / ao)
      out[i + 3] = Math.round(ao * 255)
    }
  }
  return out
}

const png = (raw: Buffer, W: number, H: number) => sharp(raw, { raw: { width: W, height: H, channels: 4 } }).png()

const pct = (n: number, of: number) => `${+((n / of) * 100).toFixed(3)}%`
const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

/**
 * The layers as a page shows them (skills/scroll-layers): one frame in the picture's proportions, each layer at its
 * place in percent, the depth evenly from back to front (the page's author tunes it). Switched-off layers stay out.
 */
export function layersMarkup(picture: string, layers: LayerState[], W: number, H: number): string {
  const shown = layers.filter((l) => l.web && !l.hidden)
  const stem = slug(stemOf(picture))
  return [
    `<div class="ol-frame" style="--ol-w:${W};--ol-h:${H}">`,
    ...shown.map((l, i) => {
      const w = l.web!, depth = i === 0 ? 0 : +(0.15 + 0.85 * (i / (shown.length - 1))).toFixed(2)
      return `  <img src="${attr(w.file)}" alt="" width="${w.w}" height="${w.h}" style="left:${pct(w.x, W)};top:${pct(w.y, H)};width:${pct(w.w, W)}" data-ol-depth="${depth}" data-slot="${stem}-${slug(l.name)}" data-usage="${i === 0 ? 'background' : 'layer'}"> <!-- ${l.name.replace(/--/g, '-')} -->`
    }),
    '</div>',
  ].join('\n')
}

/** A free name beside the picture: `<stem>-<what>.png`, `-2`, … */
function freeName(sessionDir: string, picture: string, what: string, ext = 'png'): string {
  const dir = dirname(picture) === '.' ? '' : dirname(picture) + '/'
  for (let n = 1; ; n++) {
    const name = `${dir}${stemOf(picture)}-${what}${n > 1 ? '-' + n : ''}.${ext}`
    if (!existsSync(join(sessionDir, name))) return name
  }
}

/** Writes the flat picture of the state and appends the picture's record with it. */
async function save(sessionId: string, sessionDir: string, picture: string, prev: GenerationRecord, layers: LayerState[], W: number, H: number) {
  for (const l of layers) if (!resolveInside(sessionDir, l.file) || !existsSync(join(sessionDir, l.file))) throw new Error(`no such layer file: ${l.file}`)
  await png(await composite(sessionDir, layers, W, H), W, H).toFile(join(sessionDir, picture))
  await withSessionLock(sessionId, () => appendLineageLocked(sessionId, {
    ...prev,
    id: newGenerationId(),
    timestamp: new Date().toISOString(),
    nb3: { ...prev.nb3, layers: layers.map((l) => l.file), layerState: layers, psdFile: undefined },
  }))
}

/** A picture made from layers goes into the library: IMAGES.md and a record that it came from the layered picture. */
async function recordPicture(sessionId: string, picture: string, out: string, preset: string, note: string, entry: ImagesMdEntry) {
  await entry(out, note, 'layers')
  await withSessionLock(sessionId, async () => appendLineageLocked(sessionId, {
    id: newGenerationId(), parentImage: picture, sourceImages: [picture], preset, userPrompt: note, actualPromptSent: note,
    resultImage: out, timestamp: new Date().toISOString(), mode: 'edit',
    origin: originFrom(await readLineage(sessionId), [picture]),
  }))
}

/** A layer that fills the frame (a background), not a thing on a clear one. */
function covers(raw: Buffer): boolean {
  let solid = 0, seen = 0
  for (let k = 3; k < raw.length; k += 4 * 97) { seen++; if (raw[k] > 250) solid++ }
  return solid > seen * 0.97
}

/** A model answer → RGBA PNG at W×H. */
async function answerLayer(dataUrl: string, W: number, H: number): Promise<Buffer> {
  return sharp(Buffer.from(dataUrl.split(',')[1], 'base64')).ensureAlpha().resize(W, H, { fit: 'fill' }).png().toBuffer()
}

/** Oskar's text model names the layers: one or two words each, what the thing is ("Coffee", "Napkin"). */
export async function nameLayers(sessionDir: string, layers: LayerState[], W: number, H: number): Promise<string[]> {
  const scale = Math.min(1, 512 / Math.max(W, H))
  const w = Math.round(W * scale), h = Math.round(H * scale)
  const parts: any[] = [{ text: `Here are the ${layers.length} layers of one picture, bottom to top. Name each layer by the thing it holds, in one or two plain English words ("Coffee", "Napkin", "Back wall"). The first is the background behind everything. Answer with a JSON array of ${layers.length} strings, nothing else.` }]
  for (const l of layers) {
    const shown = await sharp(await placedLayer(join(sessionDir, l.file), { ...l, opacity: 1 }, W, H), { raw: { width: W, height: H, channels: 4 } })
      .resize(w, h).flatten({ background: '#808080' }).jpeg({ quality: 80 }).toBuffer()
    parts.push({ inlineData: { mimeType: 'image/jpeg', data: shown.toString('base64') } })
  }
  const r = await generateContentRaw({ contents: [{ role: 'user', parts }], generationConfig: { temperature: 0.2, maxOutputTokens: 2048, responseMimeType: 'application/json' } }, process.env.OSKAR_TEXT_MODEL || 'gemini-3.8-flash')
  if (!r.ok) throw new Error(`naming the layers: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`)
  const data = await r.json()
  const text = (data.candidates?.[0]?.content?.parts || []).map((p: any) => p.text || '').join('')
  const names = JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1)) as string[]
  if (!Array.isArray(names) || names.length !== layers.length) throw new Error(`naming the layers: the text model answered ${text.slice(0, 120)}`)
  return names.map((n) => String(n).trim().slice(0, 40))
}

/** The edit prompt for one picked layer — after Nano Banana 3's own wording for its layer actions (study, 10 Dec 2026). */
const editPrompt = (name: string, instruction: string) =>
  `The first image is one layer ("${name}") of the layered scene in the second image. In it: ${instruction.trim()} ` +
  'Change only this layer. Keep its exact scale, position, bounds, orientation and perspective; match the light, colour and texture of the scene. ' +
  'Return ONLY this layer, isolated on a completely transparent background, as the full frame at the same size, the thing exactly where it was.'

const splitPrompt = (name: string, instruction: string) =>
  `This image is one layer ("${name}") of a layered scene, on a transparent background. Split it into layers: ${instruction.trim().replace(/^layers:\s*/i, '')}. ` +
  'Each named thing on its own layer, full frame at the same size, exactly where it is, with clean edges; what one thing hid of another is filled in. Change nothing else.'

const addPrompt = (instruction: string) =>
  `Into the scene in this image, add ${instruction.trim()}. Place it where it belongs, at a natural scale, lit like the scene. ` +
  'Return ONLY the new thing, isolated on a completely transparent background, as the full frame at the same size, at its place in the frame.'

/** More layers than this and a Photoshop file comes in by its outermost groups: one layer per group. */
const MAX_PSD_LAYERS = 24

/**
 * A Photoshop file of the session becomes a layered picture (18 Dec 2026): `<stem>.png` as Photoshop saved it, one
 * full-frame PNG per layer, and the record that makes it open in Layers like a split one. The file itself stays.
 */
export async function openPsd(sessionDir: string, psd: string): Promise<{ picture: string; layers: LayerState[]; notes: string[]; width: number; height: number }> {
  const sessionId = basename(sessionDir), file = resolveInside(sessionDir, psd)
  if (!file || !existsSync(file)) throw new Error(`no such file: ${psd}`)
  const p = await readPsd(file), W = p.width, H = p.height, notes: string[] = []
  const dir = dirname(psd) === '.' ? '' : dirname(psd) + '/'
  let picture = `${dir}${stemOf(psd)}.png`
  for (let n = 2; existsSync(join(sessionDir, picture)); n++) picture = `${dir}${stemOf(psd)}-${n}.png`

  const full = async (l: (typeof p.layers)[number]) => sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: await p.toPng(l.rgba, l.width, l.height), left: l.left, top: l.top }]).png().toBuffer()
  // one entry per layer, or per outermost group when there are too many
  type Part = { name: string; from: typeof p.layers; whole: boolean }
  let parts: Part[] = p.layers.map((l) => ({ name: l.name || 'Layer', from: [l], whole: false }))
  if (parts.length > MAX_PSD_LAYERS) {
    const top = (l: (typeof p.layers)[number]) => l.group.split(' / ')[0]
    parts = []
    for (const l of p.layers) {
      const last = parts[parts.length - 1], g = top(l)
      if (g && last?.whole && last.name === g) last.from.push(l)
      else parts.push({ name: g || l.name || 'Layer', from: [l], whole: !!g })
    }
    notes.push(`${p.layers.length} layers came in as ${parts.length}: each outer group is one layer.`)
    if (parts.length > 60) throw new Error(`${p.layers.length} layers in ${parts.length} outer groups: group or merge them in Photoshop first (60 at most).`)
  }
  const layers: LayerState[] = []
  for (const part of parts) {
    const out = freeName(sessionDir, picture, `layer-${slug(part.name)}`)
    if (!part.whole) await writeFile(join(sessionDir, out), await full(part.from[0]))
    else {
      const on = part.from.some((l) => l.visible) ? part.from.filter((l) => l.visible) : part.from
      await sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
        .composite(await Promise.all(on.map(async (l) => ({ input: await (async () => {
          const raw = Buffer.from(l.rgba); if (l.opacity < 255) for (let i = 3; i < raw.length; i += 4) raw[i] = Math.round(raw[i] * l.opacity / 255)
          return p.toPng(raw, l.width, l.height)
        })(), left: l.left, top: l.top })))).png().toFile(join(sessionDir, out))
    }
    const op = part.whole ? 1 : part.from[0].opacity / 255
    layers.push({ file: out, name: part.name.trim().slice(0, 40), ...(part.from.some((l) => l.visible) ? {} : { hidden: true }), ...(op < 0.998 ? { opacity: +op.toFixed(3) } : {}) })
  }
  if (p.skipped.length) notes.push(`Without pixels of their own, so not layers here: ${p.skipped.slice(0, 6).join(', ')}${p.skipped.length > 6 ? ` and ${p.skipped.length - 6} more` : ''}. Their effect is in the picture, not in the layers.`)
  const modes = [...new Set(p.layers.filter((l) => !['Normal', 'PassThrough'].includes(l.blend)).map((l) => `${l.name} (${l.blend})`))]
  if (modes.length) notes.push(`Laid on plainly here, not blended: ${modes.slice(0, 6).join(', ')}.`)
  if (!layers.length && !p.merged) throw new Error(`${psd} has neither layers nor a saved picture`)

  await writeFile(join(sessionDir, picture), p.merged ? await p.toPng(p.merged, W, H) : await png(await composite(sessionDir, layers, W, H), W, H).toBuffer())
  await withSessionLock(sessionId, () => appendLineageLocked(sessionId, {
    id: newGenerationId(), parentImage: psd, sourceImages: [psd], preset: 'Photoshop file', userPrompt: '', actualPromptSent: '',
    resultImage: picture, timestamp: new Date().toISOString(), mode: 'decompose', origin: 'client',
    ...(layers.length > 1 ? { nb3: { layers: layers.map((l) => l.file), layerState: layers } } : {}),
  }))
  return { picture, layers, notes, width: W, height: H }
}

export async function runLayersAction(sessionDir: string, picture: string, a: LayersAction, entry: ImagesMdEntry): Promise<LayersResult> {
  const sessionId = basename(sessionDir)
  if (a.action === 'open-psd') {
    const o = await openPsd(sessionDir, picture)
    await entry(o.picture, `${picture} opened: ${o.layers.length} layers`, 'layers')
    return { layers: o.layers, files: [o.picture], width: o.width, height: o.height, notes: o.notes }
  }
  if (a.action === 'state') {
    // a flat picture is a normal answer: no layers (the Layers subtab offers to split it)
    const has = (await readLineage(sessionId)).some((r) => r.resultImage === picture && (r.nb3?.layerState?.length || r.nb3?.layers?.length))
    if (!has) { const m = await sharp(join(sessionDir, picture)).metadata(); return { layers: [], files: [], width: m.width || 0, height: m.height || 0 } }
  }
  const prev = await layeredRecord(sessionId, picture)
  let layers = stateOf(prev)
  const meta = await sharp(join(sessionDir, layers[0].file)).metadata()
  const W = meta.width!, H = meta.height!
  const files: string[] = []
  const pick = (indices: number[]) => {
    const ix = [...new Set(indices)].sort((x, y) => x - y)
    if (!ix.length || ix.some((i) => i < 0 || i >= layers.length)) throw new Error(`no such layers: ${indices.join(', ')} (the picture has ${layers.length})`)
    return ix
  }
  const done = (): LayersResult => ({ layers, files, width: W, height: H })

  switch (a.action) {
    case 'state':
      return done()

    case 'set':
      layers = a.layers
      await save(sessionId, sessionDir, picture, prev, layers, W, H)
      return done()

    case 'merge': {
      const ix = pick(a.indices)
      if (ix.length < 2) throw new Error('merge needs two layers or more')
      const merged = await composite(sessionDir, ix.map((i) => ({ ...layers[i], hidden: false })), W, H)
      const out = freeName(sessionDir, picture, `layer-${slug(ix.map((i) => layers[i].name).join('-'))}`)
      await png(merged, W, H).toFile(join(sessionDir, out))
      const top = ix[ix.length - 1]
      const one: LayerState = { file: out, name: ix.map((i) => layers[i].name).join(' + ').slice(0, 40) }
      layers = layers.flatMap((l, i) => (i === top ? [one] : ix.includes(i) ? [] : [l]))
      await save(sessionId, sessionDir, picture, prev, layers, W, H)
      files.push(out)
      return done()
    }

    case 'duplicate': {
      const [i] = pick([a.index])
      const out = freeName(sessionDir, picture, `layer-${slug(layers[i].name)}-copy`)
      await copyFile(join(sessionDir, layers[i].file), join(sessionDir, out))
      layers.splice(i + 1, 0, { ...layers[i], file: out, name: `${layers[i].name} copy`.slice(0, 40), web: undefined })
      await save(sessionId, sessionDir, picture, prev, layers, W, H)
      files.push(out)
      return done()
    }

    case 'extract': {
      const ix = pick(a.indices)
      const out = a.outputName || freeName(sessionDir, picture, slug(ix.map((i) => layers[i].name).join('-')))
      if (!resolveInside(sessionDir, out)) throw new Error(`not a file inside the session folder: ${out}`)
      await png(await composite(sessionDir, ix.map((i) => ({ ...layers[i], hidden: false })), W, H), W, H).toFile(join(sessionDir, out))
      await recordPicture(sessionId, picture, out, 'Layer as picture', `${ix.map((i) => layers[i].name).join(' + ')} from ${picture}`, entry)
      files.push(out)
      return done()
    }

    case 'flatten': {
      const out = a.outputName || freeName(sessionDir, picture, 'flat')
      if (!resolveInside(sessionDir, out)) throw new Error(`not a file inside the session folder: ${out}`)
      await png(await composite(sessionDir, layers, W, H), W, H).toFile(join(sessionDir, out))
      await recordPicture(sessionId, picture, out, 'Flatten', `${picture} flattened (the layers that are on)`, entry)
      files.push(out)
      return done()
    }

    case 'psd': {
      // written now, from the layers as they are: never older than the picture (Ralph's study, 10 Dec 2026)
      let out = join(dirname(picture) === '.' ? '' : dirname(picture), `${stemOf(picture)}.psd`)
      // a Photoshop file that came from outside is never written over
      if ((await readLineage(sessionId)).some((r) => r.preset === 'Photoshop file' && r.sourceImages.includes(out))) out = out.replace(/\.psd$/, '-oskar.psd')
      await packLayersToPsd(
        await Promise.all(layers.map(async (l) => ({
          buffer: await png(await placedLayer(join(sessionDir, l.file), { ...l, opacity: 1 }, W, H), W, H).toBuffer(),
          name: l.name, visible: !l.hidden, opacity: Math.round(255 * (l.opacity == null ? 1 : l.opacity)),
        }))),
        join(sessionDir, out),
      )
      files.push(out)
      return done()
    }

    case 'web': {
      // per layer: WebP cut to what it holds, with its place in the frame — a page moves them at different speeds
      const dir = join(dirname(picture) === '.' ? '' : dirname(picture), `${stemOf(picture)}-web`)
      await mkdir(join(sessionDir, dir), { recursive: true })
      for (let i = 0; i < layers.length; i++) {
        const l = layers[i]
        const raw = await placedLayer(join(sessionDir, l.file), l, W, H)
        let x0 = W, y0 = H, x1 = -1, y1 = -1
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (raw[(y * W + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
        if (x1 < 0) { layers[i] = { ...l, web: undefined }; continue }
        if (i === 0) { x0 = 0; y0 = 0; x1 = W - 1; y1 = H - 1 } // the background: the whole frame
        const box = { left: x0, top: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 }
        const file = `${dir}/${String(i + 1).padStart(2, '0')}-${slug(l.name)}.webp`
        await sharp(raw, { raw: { width: W, height: H, channels: 4 } }).extract(box).webp({ quality: 82, alphaQuality: 90 }).toFile(join(sessionDir, file))
        layers[i] = { ...l, web: { file, x: box.left, y: box.top, w: box.width, h: box.height } }
        files.push(file)
      }
      await save(sessionId, sessionDir, picture, prev, layers, W, H)
      return { ...done(), markup: layersMarkup(picture, layers, W, H) }
    }

    case 'name': {
      const names = await nameLayers(sessionDir, layers, W, H)
      layers = layers.map((l, i) => ({ ...l, name: names[i] || l.name }))
      await save(sessionId, sessionDir, picture, prev, layers, W, H)
      return done()
    }

    case 'edit': {
      const ix = pick(a.indices)
      if (!a.prompt?.trim()) throw new Error('say what should change in the picked layers')
      const flat = await sharp(join(sessionDir, picture)).png().toBuffer()
      // at most two at once (lib/gemini.ts gate): each picked layer is its own call
      const made = await Promise.all(ix.map(async (i) => {
        const l = layers[i]
        const layerPng = await png(await placedLayer(join(sessionDir, l.file), { ...l, opacity: 1 }, W, H), W, H).toBuffer()
        const r = await callGemini({
          prompt: editPrompt(l.name, a.prompt),
          sourceImages: [{ data: layerPng.toString('base64'), mimeType: 'image/png' }, { data: flat.toString('base64'), mimeType: 'image/png' }],
          background: i === 0 ? undefined : 'transparent',
          imageSize: a.size || '2K',
        })
        const out = freeName(sessionDir, picture, `layer-${slug(l.name)}`)
        await writeFile(join(sessionDir, out), await answerLayer((r.outputs.find((o) => o.role !== 'svg') || r.outputs[0]).dataUrl, W, H))
        return { i, out }
      }))
      for (const { i, out } of made) { layers[i] = { ...layers[i], file: out, dx: 0, dy: 0, web: undefined }; files.push(out) }
      await save(sessionId, sessionDir, picture, prev, layers, W, H)
      return done()
    }

    case 'add': {
      if (!a.prompt?.trim()) throw new Error('say what to add')
      const flat = await sharp(join(sessionDir, picture)).png().toBuffer()
      const r = await callGemini({
        prompt: addPrompt(a.prompt),
        sourceImages: [{ data: flat.toString('base64'), mimeType: 'image/png' }],
        background: 'transparent',
        imageSize: a.size || '2K',
      })
      const out = freeName(sessionDir, picture, 'layer-added')
      await writeFile(join(sessionDir, out), await answerLayer((r.outputs.find((o) => o.role !== 'svg') || r.outputs[0]).dataUrl, W, H))
      layers.push({ file: out, name: 'New layer' })
      // named like the others, by the text model; the names the layers have keep theirs
      const names = await nameLayers(sessionDir, layers, W, H).catch(() => null)
      if (names?.[layers.length - 1]) layers[layers.length - 1].name = names[layers.length - 1]
      await save(sessionId, sessionDir, picture, prev, layers, W, H)
      files.push(out)
      return done()
    }

    case 'split': {
      const [i] = pick([a.index])
      if (!a.prompt?.trim()) throw new Error('name the things this layer should be split into')
      const l = layers[i], own = await placedLayer(join(sessionDir, l.file), { ...l, opacity: 1 }, W, H)
      const r = await callGemini({
        prompt: splitPrompt(l.name, a.prompt),
        sourceImages: [{ data: (await png(own, W, H).toBuffer()).toString('base64'), mimeType: 'image/png' }],
        task: 'layer-decomposition', imageSize: a.size || '2K',
      })
      const got = await Promise.all(r.outputs.filter((o) => o.ext !== 'svg').map(async (o) => sharp(await answerLayer(o.dataUrl, W, H)).raw().toBuffer()))
      const parts = got.filter((g) => !covers(g)), taken = new Uint8Array(W * H)
      if (!parts.length) throw new Error(`Nano Banana 3 found nothing to take out of "${l.name}"`)
      for (const g of parts) for (let k = 0; k < taken.length; k++) if (g[k * 4 + 3] > taken[k]) taken[k] = g[k * 4 + 3]
      const made: LayerState[] = []
      // what is left: a background keeps the model's filled-in plate; a clear layer its own pixels minus the parts
      const plate = got.find(covers)
      let rest: Buffer | null = null
      if (i === 0) rest = plate || own
      else {
        rest = Buffer.from(own); let left = 0, had = 0
        for (let k = 0; k < taken.length; k++) { if (own[k * 4 + 3] > 40) had++; rest[k * 4 + 3] = Math.round(own[k * 4 + 3] * (1 - taken[k] / 255)); if (rest[k * 4 + 3] > 40) left++ }
        if (left < had * 0.03) rest = null
      }
      for (const [k, raw] of [...(rest ? [rest] : []), ...parts].entries()) {
        const out = freeName(sessionDir, picture, `layer-${slug(l.name)}-part`)
        await png(raw, W, H).toFile(join(sessionDir, out))
        files.push(out)
        made.push({ file: out, name: rest && k === 0 ? l.name : 'New layer', ...(l.hidden ? { hidden: true } : {}), ...(l.opacity != null ? { opacity: l.opacity } : {}) })
      }
      layers.splice(i, 1, ...made)
      const names = await nameLayers(sessionDir, layers, W, H).catch(() => null)
      if (names) for (const m of made) if (m.name === 'New layer') m.name = names[layers.indexOf(m)] || m.name
      await save(sessionId, sessionDir, picture, prev, layers, W, H)
      return done()
    }

    case 'cut': {
      if (!a.subject?.trim()) throw new Error('say what to cut out')
      const [i] = pick([a.index ?? 0]), l = layers[i], subject = a.subject.trim()
      const own = await placedLayer(join(sessionDir, l.file), { ...l, opacity: 1 }, W, H)
      const src = join(sessionDir, freeName(sessionDir, picture, 'cut-source'))
      try {
        await png(own, W, H).toFile(src)
        const { alpha } = await findAlpha(src, subject)
        const thing = Buffer.from(own), hole = Buffer.alloc(W * H); let n = 0
        for (let k = 0; k < hole.length; k++) { thing[k * 4 + 3] = Math.round(own[k * 4 + 3] * alpha[k] / 255); if (thing[k * 4 + 3] > 24) { hole[k] = 255; n++ } }
        if (n < 40) throw new Error(`"${subject}" was not found in "${l.name}"`)
        // behind it: a background is filled in by the model inside the thing's place, everything else keeps its pixels
        const soft = await sharp(hole, { raw: { width: W, height: H, channels: 1 } }).blur(Math.max(2, Math.min(W, H) * 0.004)).extractChannel(0).raw().toBuffer()
        let behind: Buffer
        if (covers(own)) {
          for (let k = 0; k < hole.length; k++) hole[k] = soft[k] >= 10 ? 255 : 0
          const r = await editInPlace({
            prompt: `Remove ${subject} completely, with its shadow and reflection. Continue what is behind it: the same surfaces, pattern, light and grain. Add nothing new.`,
            sourceImages: [{ data: (await png(own, W, H).removeAlpha().png().toBuffer()).toString('base64'), mimeType: 'image/png' }],
            maskImage: { data: (await sharp(hole, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer()).toString('base64'), mimeType: 'image/png' },
          })
          behind = await sharp(await answerLayer(r.outputs[0].dataUrl, W, H)).raw().toBuffer()
        } else {
          behind = Buffer.from(own)
          for (let k = 0; k < hole.length; k++) behind[k * 4 + 3] = Math.round(own[k * 4 + 3] * (1 - alpha[k] / 255))
        }
        const out = freeName(sessionDir, picture, `layer-${slug(subject)}`)
        await png(thing, W, H).toFile(join(sessionDir, out))
        const under = freeName(sessionDir, picture, `layer-${slug(l.name)}`)
        await png(behind, W, H).toFile(join(sessionDir, under))
        layers.splice(i, 1, { ...l, file: under, dx: 0, dy: 0, web: undefined }, { file: out, name: subject.replace(/^(the|a|an)\s+/i, '').replace(/^./, (c) => c.toUpperCase()).slice(0, 40) })
        files.push(out, under)
      } finally { await unlink(src).catch(() => {}) }
      await save(sessionId, sessionDir, picture, prev, layers, W, H)
      return done()
    }
  }
}
