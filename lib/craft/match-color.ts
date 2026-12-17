/**
 * Match Color (H, Nano Banana 3 plan, 17 Dec 2026): one look for a set — a page's photos take the colour of its hero.
 * The reference's statistics in CIE Lab (each channel's mean and spread, measured on a small copy) are put onto the
 * photo (Reinhard's colour transfer), at `strength` (0–1): the photo's own pixels, only their colour moved, no model.
 * The spread ratio is held between ½ and 2 so a flat reference cannot blow a photo apart.
 */
import sharp from 'sharp'

const LIN = new Float64Array(256)
for (let i = 0; i < 256; i++) { const c = i / 255; LIN[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4) }
const Xn = 0.95047, Zn = 1.08883
const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116)
const fi = (t: number) => (t > 0.206893 ? t * t * t : (t - 16 / 116) / 7.787)
const gamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055)

function toLab(r: number, g: number, b: number, out: Float64Array, o: number) {
  const R = LIN[r], G = LIN[g], B = LIN[b]
  const x = (0.4124 * R + 0.3576 * G + 0.1805 * B) / Xn, y = 0.2126 * R + 0.7152 * G + 0.0722 * B, z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / Zn
  const fx = f(x), fy = f(y), fz = f(z)
  out[o] = 116 * fy - 16; out[o + 1] = 500 * (fx - fy); out[o + 2] = 200 * (fy - fz)
}

function fromLab(L: number, A: number, Bv: number): [number, number, number] {
  const fy = (L + 16) / 116, fx = fy + A / 500, fz = fy - Bv / 200
  const x = fi(fx) * Xn, y = fi(fy), z = fi(fz) * Zn
  const R = 3.2406 * x - 1.5372 * y - 0.4986 * z, G = -0.9689 * x + 1.8758 * y + 0.0415 * z, B = 0.0557 * x - 0.204 * y + 1.057 * z
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(gamma(Math.max(0, Math.min(1, v))) * 255)))
  return [c(R), c(G), c(B)]
}

/** Mean and spread of L, a, b over a picture (a copy at most 512 px a side). */
export async function labStats(path: string): Promise<{ mean: number[]; std: number[] }> {
  const { data, info } = await sharp(path).rotate().resize(512, 512, { fit: 'inside', withoutEnlargement: true }).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true })
  const n = info.width * info.height, lab = new Float64Array(n * 3)
  for (let i = 0; i < n; i++) toLab(data[i * 3], data[i * 3 + 1], data[i * 3 + 2], lab, i * 3)
  const mean = [0, 0, 0], std = [0, 0, 0]
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) mean[c] += lab[i * 3 + c]
  for (let c = 0; c < 3; c++) mean[c] /= n
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) std[c] += (lab[i * 3 + c] - mean[c]) ** 2
  for (let c = 0; c < 3; c++) std[c] = Math.sqrt(std[c] / n) || 1
  return { mean, std }
}

/** The photo at `src` with the colour of `reference`, written to `out` (JPEG at 95 or PNG, by the out name). */
export async function matchColor(src: string, reference: string, out: string, strength = 0.8): Promise<{ width: number; height: number }> {
  const k = Math.max(0, Math.min(1, strength))
  const [ref, own] = await Promise.all([labStats(reference), labStats(src)])
  const ratio = [0, 1, 2].map((c) => Math.max(0.5, Math.min(2, ref.std[c] / own.std[c])))
  const img = sharp(src).rotate().toColourspace('srgb')
  const meta = await img.metadata()
  const hasAlpha = !!meta.hasAlpha && /\.png$/i.test(out)
  const { data, info } = await (hasAlpha ? img.ensureAlpha() : img.removeAlpha()).raw().toBuffer({ resolveWithObject: true })
  const ch = info.channels, n = info.width * info.height
  const lab = new Float64Array(3)
  for (let i = 0; i < n; i++) {
    const o = i * ch
    toLab(data[o], data[o + 1], data[o + 2], lab, 0)
    const L = lab[0] + k * ((lab[0] - own.mean[0]) * ratio[0] + ref.mean[0] - lab[0])
    const A = lab[1] + k * ((lab[1] - own.mean[1]) * ratio[1] + ref.mean[1] - lab[1])
    const B = lab[2] + k * ((lab[2] - own.mean[2]) * ratio[2] + ref.mean[2] - lab[2])
    const [r, g, b] = fromLab(L, A, B)
    data[o] = r; data[o + 1] = g; data[o + 2] = b
  }
  const raw = sharp(data, { raw: { width: info.width, height: info.height, channels: ch as 3 | 4 } })
  await (/\.png$/i.test(out) ? raw.png() : /\.webp$/i.test(out) ? raw.webp({ quality: 92 }) : raw.jpeg({ quality: 95 })).toFile(out)
  return { width: info.width, height: info.height }
}
