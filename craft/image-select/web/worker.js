// The editor's selections, off the page's thread: PhotoCraft's Object Selection and Quick Selection (craft/image-select).
// Asked with { id, do, key, url, … }, answers { id, … } or { id, error }. A picture is opened once per `key`, at its
// full size; places go in and out as 0–1 of the picture.
import init, { Picture } from './craft_image_select.js'

const v = new URL(self.location.href).searchParams.get('v') || ''
const ready = init({ module_or_path: `./craft_image_select_bg.wasm?v=${v}` })

/** key → { w, h, data (RGBA), pic, sel (the selection being made: a byte per pixel) }; the last two stay open. */
const open = new Map()
async function picture(key, url) {
  const known = open.get(key)
  if (known) { open.delete(key); open.set(key, known); return known }
  const p = (async () => {
    await ready
    const res = await fetch(url)
    if (!res.ok) throw new Error(`${url}: ${res.status}`)
    const bmp = await createImageBitmap(await res.blob(), { premultiplyAlpha: 'none' }), { width: w, height: h } = bmp
    const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })
    ctx.drawImage(bmp, 0, 0)
    bmp.close()
    const data = ctx.getImageData(0, 0, w, h).data
    return { w, h, data, whole: ctx.canvas, pic: new Picture(new Uint8Array(data.buffer), w, h), sel: null }
  })()
  open.set(key, p)
  p.catch(() => open.delete(key))
  for (const [k, old] of open) {
    if (open.size <= 2) break
    open.delete(k)
    old.then((o) => o.pic.free()).catch(() => {})
  }
  return p
}

/** What was found, whole, by name: { x, y, w, h, mask }. */
const found = new Map()

/** A mask at most `side` large, for its outline on the screen; the mask itself stays here, whole. */
function small(mask, w, h, side) {
  const k = Math.max(1, Math.ceil(Math.max(w, h) / side)), sw = Math.ceil(w / k), sh = Math.ceil(h / k), out = new Uint8Array(sw * sh)
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      let n = 0, s = 0
      for (let j = y * k; j < Math.min(h, (y + 1) * k); j++) for (let i = x * k; i < Math.min(w, (x + 1) * k); i++) { s += mask[j * w + i]; n++ }
      out[y * sw + x] = s / n
    }
  }
  return { mask: out, w: sw, h: sh, k }
}
const told = (id, p, r, side) => {
  if (!r) return { id, none: true }
  const s = small(r.mask, r.w, r.h, side)
  return { id, x: r.x / p.w, y: r.y / p.h, w: (s.w * s.k) / p.w, h: (s.h * s.k) / p.h, sw: s.w, sh: s.h, small: s.mask }
}
const taken = (f) => { if (!f) return null; const r = { x: f.x, y: f.y, w: f.w, h: f.h, mask: f.mask() }; f.free(); return r }

/** The selection made by hand, cut to its box. */
function boxed(p) {
  if (!p.sel) return null
  let x0 = p.w, y0 = p.h, x1 = -1, y1 = -1
  for (let y = 0; y < p.h; y++) {
    const row = y * p.w
    let a = 0
    while (a < p.w && p.sel[row + a] < 20) a++
    if (a === p.w) continue
    let b = p.w - 1
    while (p.sel[row + b] < 20) b--
    if (a < x0) x0 = a
    if (b > x1) x1 = b
    if (y < y0) y0 = y
    y1 = y
  }
  if (x1 < 0) return null
  const w = x1 - x0 + 1, h = y1 - y0 + 1, mask = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) mask.set(p.sel.subarray((y + y0) * p.w + x0, (y + y0) * p.w + x0 + w), y * w)
  return { x: x0, y: y0, w, h, mask }
}
/** The pixels inside a mask, on a clear ground. */
function cutOut(p, r) {
  const out = new Uint8ClampedArray(r.w * r.h * 4)
  each(p, r, (i, o) => {
    const a = r.mask[i]
    if (!a) return
    out[i * 4] = p.data[o * 4]; out[i * 4 + 1] = p.data[o * 4 + 1]; out[i * 4 + 2] = p.data[o * 4 + 2]; out[i * 4 + 3] = (p.data[o * 4 + 3] * a) / 255
  })
  return new ImageData(out, r.w, r.h)
}
/** A drawn line, filled. */
function filled(pts, p) {
  const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]), x = Math.max(0, Math.floor(Math.min(...xs))), y = Math.max(0, Math.floor(Math.min(...ys)))
  const w = Math.min(p.w, Math.ceil(Math.max(...xs))) - x, h = Math.min(p.h, Math.ceil(Math.max(...ys))) - y
  if (w < 2 || h < 2) return null
  const ctx = new OffscreenCanvas(w, h).getContext('2d')
  ctx.beginPath()
  pts.forEach(([a, b], i) => (i ? ctx.lineTo(a - x, b - y) : ctx.moveTo(a - x, b - y)))
  ctx.closePath()
  ctx.fill()
  const d = ctx.getImageData(0, 0, w, h).data, mask = new Uint8Array(w * h)
  for (let i = 0; i < mask.length; i++) mask[i] = d[i * 4 + 3]
  return { x, y, w, h, mask }
}
/** Every pixel of `r` that lies in the picture: its place in `r` and in the picture. */
function each(p, r, f) {
  for (let y = Math.max(0, -r.y); y < Math.min(r.h, p.h - r.y); y++) for (let x = Math.max(0, -r.x); x < Math.min(r.w, p.w - r.x); x++) f(y * r.w + x, (y + r.y) * p.w + x + r.x)
}

async function answer(m) {
  const p = await picture(m.key, m.url), at = (pts) => pts.map(([x, y]) => [x * p.w, y * p.h])
  switch (m.do) {
    case 'open': return { id: m.id, W: p.w, H: p.h }
    // the thing in a box, about where `line` is
    case 'object': {
      const b = [m.box[0] * p.w, m.box[1] * p.h, m.box[2] * p.w, m.box[3] * p.h]
      const r = taken(p.pic.object(new Float32Array(b), new Float32Array(at(m.line || []).flat()), 60000))
      if (r) { found.set(m.name, r); if (found.size > 80) found.delete(found.keys().next().value) }
      return told(m.id, p, r, 560)
    }
    // the selection made by hand, from nothing or from a thing found before
    case 'start': {
      p.sel = new Uint8Array(p.w * p.h)
      const r = m.name ? found.get(m.name) : null
      if (r) each(p, r, (i, o) => { p.sel[o] = r.mask[i] })
      return told(m.id, p, r ? boxed(p) : null, 900)
    }
    // a stroke of the selection brush or a drawn line: adds to it, or takes away
    case 'brush': case 'lasso': {
      p.sel ||= new Uint8Array(p.w * p.h)
      const pts = at(m.points), r = m.do === 'lasso' ? filled(pts, p) : taken(p.pic.brush(new Float32Array(pts.flat()), m.size * p.w))
      if (r) each(p, r, (i, o) => { const a = r.mask[i]; if (a) p.sel[o] = m.less ? Math.min(p.sel[o], 255 - a) : Math.max(p.sel[o], a) })
      return told(m.id, p, boxed(p), 900)
    }
    // a thing cut out along its outline, to carry it about
    case 'lift': {
      const r = m.name ? found.get(m.name) : boxed(p)
      if (!r) return { id: m.id, none: true }
      return { id: m.id, x: r.x / p.w, y: r.y / p.h, w: r.w / p.w, h: r.h / p.h, bmp: await createImageBitmap(cutOut(p, r)) }
    }
    // a cut-out that was made before (its file, where it lies 0-1): known again under `name`
    case 'adopt': {
      const res = await fetch(m.file)
      if (!res.ok) return { id: m.id, none: true }
      const bmp = await createImageBitmap(await res.blob()), w = Math.round((m.box[2] - m.box[0]) * p.w), h = Math.round((m.box[3] - m.box[1]) * p.h), ctx = new OffscreenCanvas(w, h).getContext('2d')
      ctx.drawImage(bmp, 0, 0, w, h)
      bmp.close()
      const d = ctx.getImageData(0, 0, w, h).data, mask = new Uint8Array(w * h)
      for (let i = 0; i < mask.length; i++) mask[i] = d[i * 4 + 3]
      found.set(m.name, { x: Math.round(m.box[0] * p.w), y: Math.round(m.box[1] * p.h), w, h, mask })
      return { id: m.id }
    }
    // its outline at full size, as a PNG: white, its alpha the mask; `box` 0-1 of the picture
    case 'mask': {
      const r = m.name ? found.get(m.name) : boxed(p)
      if (!r) return { id: m.id, none: true }
      const px = new Uint8ClampedArray(r.w * r.h * 4).fill(255)
      for (let i = 0; i < r.mask.length; i++) px[i * 4 + 3] = r.mask[i]
      const c = new OffscreenCanvas(r.w, r.h)
      c.getContext('2d').putImageData(new ImageData(px, r.w, r.h), 0, 0)
      return { id: m.id, x: r.x / p.w, y: r.y / p.h, w: r.w / p.w, h: r.h / p.h, blob: await c.convertToBlob({ type: 'image/png' }) }
    }
    // what was probably behind it, to look at until the model has painted it
    case 'behind': {
      const r = m.name ? found.get(m.name) : boxed(p)
      if (!r) return { id: m.id, none: true }
      const b = p.pic.behind(r.x, r.y, r.w, r.h, r.mask, m.work || 40000, new Float32Array((m.not || []).flatMap((q) => [q[0] * p.w, q[1] * p.h, q[2] * p.w, q[3] * p.h])))
      if (!b) return { id: m.id, none: true }
      const bmp = await createImageBitmap(new ImageData(new Uint8ClampedArray(b.rgba()), b.pw, b.ph)), a = { id: m.id, x: b.x / p.w, y: b.y / p.h, w: b.w / p.w, h: b.h / p.h, bmp }
      b.free()
      return a
    }
    // a small picture of it for the list: cut out where its outline is known, else its part of the picture
    case 'thumb': {
      const r = m.name ? found.get(m.name) : null, b = r || { x: Math.round(m.box[0] * p.w), y: Math.round(m.box[1] * p.h), w: Math.max(1, Math.round((m.box[2] - m.box[0]) * p.w)), h: Math.max(1, Math.round((m.box[3] - m.box[1]) * p.h)) }
      const k = Math.min(1, 264 / Math.max(b.w, b.h)), c = new OffscreenCanvas(Math.max(1, Math.round(b.w * k)), Math.max(1, Math.round(b.h * k))), ctx = c.getContext('2d')
      ctx.imageSmoothingQuality = 'high'
      if (r) { const bmp = await createImageBitmap(cutOut(p, r)); ctx.drawImage(bmp, 0, 0, c.width, c.height); bmp.close() } else ctx.drawImage(p.whole, b.x, b.y, b.w, b.h, 0, 0, c.width, c.height)
      return { id: m.id, blob: await c.convertToBlob({ type: 'image/webp', quality: 0.9 }) }
    }
    default: throw new Error(`unknown: ${m.do}`)
  }
}

let last = Promise.resolve()
self.onmessage = (e) => {
  const m = e.data
  // one after the other: a stroke never meets the one before it half done
  last = last.then(async () => {
    try {
      const a = await answer(m)
      self.postMessage(a, a.bmp ? [a.bmp] : a.small ? [a.small.buffer] : [])
    } catch (err) { self.postMessage({ id: m.id, error: String(err?.message || err) }) }
  })
}
