/**
 * lib/craft/vector.ts — a layer of pixels into shapes (18 Dec 2026). A logo photographed or drawn by a model is never
 * quite flat: its cream has stains, its black has grain, and a tracer makes an island of each (4,000 of them, 3.7 MB,
 * measured). So the layer is brought to its real colours first — those that fill surfaces and that an eye tells apart — its soft edges kept,
 * and craft-trace's logo mode sets the outlines between the pixels.
 */
import sharp from 'sharp'
import { traceSvg } from './psd-pack'

type Lab = [number, number, number]
function lab(r: number, g: number, b: number): Lab {
  const f = (v: number) => { v /= 255; return v > 0.04045 ? ((v + 0.055) / 1.055) ** 2.4 : v / 12.92 }, R = f(r), G = f(g), B = f(b)
  const t = (v: number) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116)
  const x = t((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047), y = t(0.2126 * R + 0.7152 * G + 0.0722 * B), z = t((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883)
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)]
}
const far = (a: Lab, b: Lab) => Math.hypot((a[0] - b[0]) * 0.8, a[1] - b[1], a[2] - b[2])

/** The colours that fill the layer's surfaces, the largest first: grain, stains and the soft pixels of edges left out. */
export function realColours(rgba: Buffer, w: number, h: number): { rgb: [number, number, number]; lab: Lab; share: number }[] {
  // where the neighbours are alike: on a surface, not on an edge
  const bins = new Map<number, { n: number; r: number; g: number; b: number }>(), step = Math.max(1, Math.floor(Math.sqrt((w * h) / 400000)))
  let all = 0
  for (let y = 2; y < h - 2; y += step) for (let x = 2; x < w - 2; x += step) {
    const o = (y * w + x) * 4
    if (rgba[o + 3] < 250) continue
    let d = 0
    for (const q of [o - 8, o + 8, o - 8 * w, o + 8 * w]) d = Math.max(d, Math.abs(rgba[o] - rgba[q]) + Math.abs(rgba[o + 1] - rgba[q + 1]) + Math.abs(rgba[o + 2] - rgba[q + 2]), 255 - rgba[q + 3])
    if (d > 48) continue
    const k = ((rgba[o] >> 3) << 10) | ((rgba[o + 1] >> 3) << 5) | (rgba[o + 2] >> 3), b = bins.get(k) || { n: 0, r: 0, g: 0, b: 0 }
    b.n++; b.r += rgba[o]; b.g += rgba[o + 1]; b.b += rgba[o + 2]; all++
    bins.set(k, b)
  }
  let groups = [...bins.values()].map((b) => ({ n: b.n, r: b.r / b.n, g: b.g / b.n, b: b.b / b.n })).map((c) => ({ ...c, lab: lab(c.r, c.g, c.b) })).sort((a, b) => b.n - a.n)
  // like goes to like, the nearest pair first, until all that is left can be told apart
  groups = groups.slice(0, 600)
  while (groups.length > 1) {
    let best = Infinity, bi = 0, bj = 1
    for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) { const d = far(groups[i].lab, groups[j].lab); if (d < best) { best = d; bi = i; bj = j } }
    if (best > 17) break
    const a = groups[bi], b = groups[bj], n = a.n + b.n, c = { n, r: (a.r * a.n + b.r * b.n) / n, g: (a.g * a.n + b.g * b.n) / n, b: (a.b * a.n + b.b * b.n) / n }
    groups.splice(bj, 1); groups[bi] = { ...c, lab: lab(c.r, c.g, c.b) }
  }
  return groups.filter((g) => g.n > all * 0.004).sort((a, b) => b.n - a.n).map((g) => ({ rgb: [Math.round(g.r), Math.round(g.g), Math.round(g.b)], lab: g.lab, share: g.n / all }))
}

/** Pixels into an SVG of the same size. `preset` names one of craft-trace's own, on the pixels as they are. */
export async function toSvg(rgba: Buffer, w: number, h: number, preset?: string): Promise<{ svg: string; colours: number }> {
  const colours = preset ? [] : realColours(rgba, w, h)
  // a photo, or a painting: many shades are what it is
  if (preset || !colours.length || colours.length > 16) return { svg: short(await traceSvg(rgba, w, h, preset || '16 colors')), colours: colours.length }
  // every pixel as one of the colours, or as a mix of the two it lies between: the stains go, the soft edges stay
  const k = Math.max(w, h) <= 1600 ? 3 : Math.max(w, h) <= 2600 ? 2 : 1, W = w * k, H = h * k
  const big = k === 1 ? rgba : await sharp(rgba, { raw: { width: w, height: h, channels: 4 } }).resize(W, H, { fit: 'fill', kernel: 'cubic' }).blur(0.5 * k).raw().toBuffer()
  const table = new Map<number, [number, number, number]>(), flat = Buffer.alloc(W * H * 4)
  const clean = (r: number, g: number, b: number): [number, number, number] => {
    let best = Infinity, out = colours[0].rgb
    for (let i = 0; i < colours.length; i++) for (let j = i + 1; j < Math.max(i + 2, colours.length); j++) {
      const A = colours[i].rgb, B = (colours[j] || colours[i]).rgb, d = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], l = d[0] * d[0] + d[1] * d[1] + d[2] * d[2]
      const t = l ? Math.max(0, Math.min(1, ((r - A[0]) * d[0] + (g - A[1]) * d[1] + (b - A[2]) * d[2]) / l)) : 0
      const e = Math.hypot(r - A[0] - t * d[0], g - A[1] - t * d[1], b - A[2] - t * d[2]) + (t > 0.2 && t < 0.8 ? 4 : 0)
      if (e < best) { best = e; const u = Math.max(0, Math.min(1, (t - 0.2) / 0.6)); out = [A[0] + d[0] * u, A[1] + d[1] * u, A[2] + d[2] * u].map(Math.round) as [number, number, number] }
    }
    return out
  }
  for (let o = 0; o < flat.length; o += 4) {
    if (!big[o + 3]) continue
    const key = ((big[o] >> 2) << 12) | ((big[o + 1] >> 2) << 6) | (big[o + 2] >> 2)
    let c = table.get(key)
    if (!c) { c = clean(big[o], big[o + 1], big[o + 2]); table.set(key, c) }
    flat[o] = c[0]; flat[o + 1] = c[1]; flat[o + 2] = c[2]; flat[o + 3] = big[o + 3]
  }
  const svg = await traceSvg(flat, W, H, 'flat logo')
  return { svg: short(svg).replace(/ width="[\d.]+" height="[\d.]+">/, ` width="${w}" height="${h}">`), colours: colours.length }
}

/** Two decimals are a hundredth of a pixel. */
const short = (svg: string) => svg.replace(/-?\d+\.\d{3,}/g, (n) => String(+Number(n).toFixed(2)))
