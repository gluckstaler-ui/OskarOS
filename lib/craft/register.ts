/**
 * lib/craft/register.ts — where a thing the model drew really sits in the photo (18 Dec 2026).
 *
 * Asked to isolate something "exactly where it is", Nano Banana 3 mostly does, but sometimes draws it larger or
 * somewhere else (a camel at 1.6 times its size, measured). Its outline laid on the photo then cuts cliff instead of
 * camel. So the answer is compared with the photo itself: the size and place at which its pixels match best, and how
 * well they match (1 = the same picture). What doesn't match anywhere is not used.
 */
import sharp from 'sharp'

/** Photo place = `s` × place in the answer + (`dx`, `dy`), in pixels of the photo. */
export interface Placed { s: number; dx: number; dy: number; score: number }

type Grey = { v: Float32Array; a: Uint8Array | null; w: number; h: number }

async function grey(rgba: Buffer, channels: 3 | 4, w: number, h: number, side: number): Promise<Grey> {
  const k = Math.min(1, side / Math.max(w, h)), W = Math.max(8, Math.round(w * k)), H = Math.max(8, Math.round(h * k))
  const d = await sharp(rgba, { raw: { width: w, height: h, channels } }).resize(W, H, { fit: 'fill', kernel: 'lanczos3' }).raw().toBuffer()
  const v = new Float32Array(W * H), a = channels === 4 ? new Uint8Array(W * H) : null
  for (let i = 0; i < v.length; i++) { const o = i * channels; v[i] = d[o] * 0.3 + d[o + 1] * 0.59 + d[o + 2] * 0.11; if (a) a[i] = d[o + 3] }
  return { v, a, w: W, h: H }
}

/** Points of the answer that are surely the thing, at most `n` of them, spread evenly. */
function points(g: Grey, n: number) {
  const all: number[] = []
  for (let i = 0; i < g.v.length; i++) if (g.a![i] > 240) all.push(i)
  const step = Math.max(1, all.length / n), xs: number[] = [], ys: number[] = [], vs: number[] = []
  for (let k = 0; k < all.length; k += step) { const i = all[Math.floor(k)]; xs.push(i % g.w); ys.push((i / g.w) | 0); vs.push(g.v[i]) }
  return { xs, ys, vs }
}

/** How alike the thing and the photo are at one place: the correlation of their brightness (1 = the same). */
function alike(p: ReturnType<typeof points>, photo: Grey, s: number, dx: number, dy: number): number {
  let n = 0, a = 0, b = 0, aa = 0, bb = 0, ab = 0
  for (let k = 0; k < p.vs.length; k++) {
    const x = Math.round(p.xs[k] * s + dx), y = Math.round(p.ys[k] * s + dy)
    if (x < 0 || y < 0 || x >= photo.w || y >= photo.h) continue
    const u = p.vs[k], v = photo.v[y * photo.w + x]
    n++; a += u; b += v; aa += u * u; bb += v * v; ab += u * v
  }
  if (n < p.vs.length * 0.8 || n < 12) return -1
  const va = aa / n - (a / n) ** 2, vb = bb / n - (b / n) ** 2
  return va < 4 || vb < 4 ? (Math.abs(a - b) / n < 12 ? 0.9 : 0) : (ab / n - (a / n) * (b / n)) / Math.sqrt(va * vb)
}

/** Where the thing in `answer` (RGBA, w×h) is in `photo` (RGB or RGBA, the same w×h). */
export async function register(answer: Buffer, photo: Buffer, photoChannels: 3 | 4, w: number, h: number): Promise<Placed> {
  const level = async (side: number, n: number) => { const [g, q] = await Promise.all([grey(answer, 4, w, h, side), grey(photo, photoChannels, w, h, side)]); return { p: points(g, n), q, k: g.w / w } }
  // at `side` pixels, the best of small steps around a first guess (which is in pixels of the full size)
  const refine = async (from: Placed, side: number, ds: number, reach: number): Promise<Placed> => {
    const { p, q, k } = await level(side, 2500)
    if (p.vs.length < 12) return { ...from, score: -1 }
    let best = { s: from.s, dx: from.dx * k, dy: from.dy * k, score: alike(p, q, from.s, from.dx * k, from.dy * k) }
    const cx = p.xs.reduce((a, b) => a + b, 0) / p.xs.length, cy = p.ys.reduce((a, b) => a + b, 0) / p.ys.length
    for (let step = reach, dsc = ds; step >= 0.5; step /= 2, dsc /= 2) {
      for (let moved = true; moved; ) {
        moved = false
        const at = best
        for (const t of [-1, 0, 1]) for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) {
          const s = at.s + t * dsc, dx = at.dx + i * step - (s - at.s) * cx, dy = at.dy + j * step - (s - at.s) * cy
          const score = alike(p, q, s, dx, dy)
          if (score > best.score + 1e-5) { best = { s, dx, dy, score }; moved = true }
        }
      }
    }
    return { s: best.s, dx: best.dx / k, dy: best.dy / k, score: best.score }
  }
  const here = await refine({ s: 1, dx: 0, dy: 0, score: 0 }, 512, 0.01, 4)
  if (here.score > 0.93) return refine(here, 1400, 0.002, 2)
  // not where it should be: looked for everywhere, at sizes from half to twice
  const { p, q, k } = await level(144, 500)
  if (p.vs.length < 12) return { s: 1, dx: 0, dy: 0, score: -1 }
  const x0 = Math.min(...p.xs), x1 = Math.max(...p.xs), y0 = Math.min(...p.ys), y1 = Math.max(...p.ys)
  const tries: Placed[] = []
  for (let s = 0.4; s < 2.1; s *= 1.035) {
    let best: Placed = { s, dx: 0, dy: 0, score: -1 }
    for (let dy = -y0 * s - 2; dy <= q.h - y1 * s + 2; dy += 1.5) for (let dx = -x0 * s - 2; dx <= q.w - x1 * s + 2; dx += 1.5) {
      const score = alike(p, q, s, dx, dy)
      if (score > best.score) best = { s, dx, dy, score }
    }
    if (best.score > 0) tries.push({ ...best, dx: best.dx / k, dy: best.dy / k })
  }
  tries.sort((a, b) => b.score - a.score)
  let best = here
  for (const t of tries.slice(0, 4)) { const r = await refine(t, 512, 0.012, 4); if (r.score > best.score + 0.02) best = r }
  return refine(best, 1400, 0.002, 2)
}

const stays = (w: number, h: number, at: Placed) => Math.abs(at.s - 1) * Math.max(w, h) < 0.75 && Math.abs(at.dx) < 0.75 && Math.abs(at.dy) < 0.75

function moved(d: Buffer, channels: number, w: number, h: number, at: Placed): Buffer {
  if (stays(w, h, at)) return d
  const out = Buffer.alloc(w * h * channels), g = (x: number, y: number, c: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : d[(y * w + x) * channels + c])
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = (x - at.dx) / at.s, v = (y - at.dy) / at.s, i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j
    if (i < -1 || j < -1 || i > w || j > h) continue
    for (let c = 0; c < channels; c++) out[(y * w + x) * channels + c] = Math.round((g(i, j, c) * (1 - fu) + g(i + 1, j, c) * fu) * (1 - fv) + (g(i, j + 1, c) * (1 - fu) + g(i + 1, j + 1, c) * fu) * fv)
  }
  return out
}

/** The answer's alpha (w×h), or its RGBA, laid where the photo has the thing. */
export const placeAlpha = async (alpha: Buffer, w: number, h: number, at: Placed): Promise<Buffer> => moved(alpha, 1, w, h, at)
export const placeAnswer = async (rgba: Buffer, w: number, h: number, at: Placed): Promise<Buffer> => moved(rgba, 4, w, h, at)
