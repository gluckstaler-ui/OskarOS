/**
 * K (Nano Banana 3 plan, 17 Dec 2026): finishing a photo without the model — its own pixels, at full size.
 *   straighten  a small angle, cropped to the largest rectangle of the same proportions inside the turned photo
 *               (PhotoCraft crop-geom's `max_inscribed_scale`)
 *   scan        a photographed page, print or photo flattened: four corners → a rectangle (a homography, as
 *               crop-geom's `Homography::from_quads`), optionally the paper made white
 * Sharpen and denoise are Camera Raw's detail sliders (the image-op `camera-raw`), so they can be reopened there.
 */
import sharp from 'sharp'

/** The scale of the largest W×H-proportioned rectangle inside a W×H picture turned by `deg` (crop-geom). */
export function inscribedScale(W: number, H: number, deg: number): number {
  const t = (Math.abs(deg) * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t)
  return Math.min(W / (W * c + H * s), H / (W * s + H * c))
}

export async function straighten(src: string, out: string, deg: number): Promise<{ width: number; height: number }> {
  // the photo as it is seen (EXIF orientation applied); sharp takes one rotate per pipeline, so autoOrient() for that
  const upright = await sharp(src).autoOrient().png().toBuffer({ resolveWithObject: true })
  const W = upright.info.width, H = upright.info.height
  const k = inscribedScale(W, H, deg)
  const w = Math.floor(W * k), h = Math.floor(H * k)
  // turned around its centre (sharp grows the canvas to hold it), then the middle cut out
  const turned = await sharp(upright.data).rotate(deg, { background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer({ resolveWithObject: true })
  const left = Math.round((turned.info.width - w) / 2), top = Math.round((turned.info.height - h) / 2)
  const cut = sharp(turned.data).extract({ left, top, width: w, height: h })
  await (/\.png$/i.test(out) ? cut.png() : /\.webp$/i.test(out) ? cut.webp({ quality: 92 }) : cut.flatten({ background: '#ffffff' }).jpeg({ quality: 95 })).toFile(out)
  return { width: w, height: h }
}

type Pt = [number, number]

/** The 3×3 homography taking `from[i]` to `to[i]` (four points each), row-major, h33 = 1. */
export function homography(from: Pt[], to: Pt[]): number[] {
  const A: number[][] = [], b: number[] = []
  for (let i = 0; i < 4; i++) {
    const [x, y] = from[i], [u, v] = to[i]
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u)
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v)
  }
  // Gaussian elimination with partial pivoting, 8×8
  for (let c = 0; c < 8; c++) {
    let p = c
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r
    ;[A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]]
    if (Math.abs(A[c][c]) < 1e-12) throw new Error('the four corners do not make a shape (three on a line?)')
    for (let r = c + 1; r < 8; r++) {
      const f = A[r][c] / A[c][c]
      for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k]
      b[r] -= f * b[c]
    }
  }
  const h = new Array(8).fill(0)
  for (let r = 7; r >= 0; r--) { let s = b[r]; for (let k = r + 1; k < 8; k++) s -= A[r][k] * h[k]; h[r] = s / A[r][r] }
  return [...h, 1]
}

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1])

/**
 * Flattens the quadrilateral `corners` (top-left, top-right, bottom-right, bottom-left, in the photo's pixels) into a
 * rectangle as large as its longer edges; `paper`: the paper made white (the levels stretched to its own range).
 */
export async function flattenScan(src: string, out: string, corners: Pt[], paper = false): Promise<{ width: number; height: number }> {
  if (corners.length !== 4) throw new Error('scan needs four corners: top-left, top-right, bottom-right, bottom-left')
  const { data, info } = await sharp(src).rotate().toColourspace('srgb').removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const W = info.width, H = info.height
  const [tl, tr, br, bl] = corners
  const w = Math.max(2, Math.round(Math.max(dist(tl, tr), dist(bl, br))))
  const h = Math.max(2, Math.round(Math.max(dist(tl, bl), dist(tr, br))))
  // each output pixel looks up where it comes from: the rectangle → the quad
  const m = homography([[0, 0], [w - 1, 0], [w - 1, h - 1], [0, h - 1]], corners)
  const outBuf = Buffer.alloc(w * h * 3)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const d = m[6] * x + m[7] * y + 1
    const sx = (m[0] * x + m[1] * y + m[2]) / d, sy = (m[3] * x + m[4] * y + m[5]) / d
    const x0 = Math.max(0, Math.min(W - 1, Math.floor(sx))), y0 = Math.max(0, Math.min(H - 1, Math.floor(sy)))
    const x1 = Math.min(W - 1, x0 + 1), y1 = Math.min(H - 1, y0 + 1), fx = Math.max(0, Math.min(1, sx - x0)), fy = Math.max(0, Math.min(1, sy - y0))
    const o = (y * w + x) * 3
    for (let c = 0; c < 3; c++) {
      const a = data[(y0 * W + x0) * 3 + c] * (1 - fx) + data[(y0 * W + x1) * 3 + c] * fx
      const b2 = data[(y1 * W + x0) * 3 + c] * (1 - fx) + data[(y1 * W + x1) * 3 + c] * fx
      outBuf[o + c] = Math.round(a * (1 - fy) + b2 * fy)
    }
  }
  let img = sharp(outBuf, { raw: { width: w, height: h, channels: 3 } })
  if (paper) img = sharp(await img.normalise({ lower: 1, upper: 92 }).png().toBuffer())
  await (/\.png$/i.test(out) ? img.png() : /\.webp$/i.test(out) ? img.webp({ quality: 92 }) : img.jpeg({ quality: 95 })).toFile(out)
  return { width: w, height: h }
}
