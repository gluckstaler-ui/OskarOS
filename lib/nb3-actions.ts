/**
 * lib/nb3-actions.ts — two actions of the IMAGE tab's workshop that use Nano Banana 3 (C, 17 Dec 2026).
 *
 * CUT OUT: the model only says WHERE the thing is. It draws the picture on a clear background (`background:
 * TRANSPARENT`), and its alpha goes onto the ORIGINAL's pixels at full size — a client's photo is cut out, never
 * redrawn. Measured 17 Dec: the model's alpha lies within 1–2 px of the thing in the original. A picture whose ratio
 * Gemini doesn't take is extended to the nearest one it takes and the alpha cut back, so it still lines up.
 *
 * UPSCALE: only a generated picture goes to the model (it invents detail: on a real portrait it changed the eye
 * colour, study 10 Dec). A client's picture is enlarged plainly. The model's answer is written to disk while it
 * arrives — an 8K answer is ~60 MB of base64 in JSON, too much to hold three times on the 2 GB hub.
 */
import { createWriteStream } from 'fs'
import { rename, rm, stat } from 'fs/promises'
import sharp from 'sharp'
import { placeAlpha, placeAnswer, register } from './craft/register'
import { acceptedAspectRatios, callGemini, generateContentRaw, IMAGE_MODEL, SAFETY_OFF, type CallGeminiRequest, type GeminiImageResult } from './gemini'
import { defringeImage } from './craft/psd-pack'

/** The accepted ratio nearest to w:h, as "a:b" and as a number. */
export function nearestRatio(w: number, h: number): { name: string; value: number } {
  const r = w / h
  let best = { name: '1:1', value: 1 }
  for (const name of acceptedAspectRatios()) {
    const [a, b] = name.split(':').map(Number)
    if (Math.abs(Math.log(a / b / r)) < Math.abs(Math.log(best.value / r))) best = { name, value: a / b }
  }
  return best
}

/**
 * WHERE `subject` is in the picture, as an alpha channel at the picture's own size (W×H, one byte a pixel): the model
 * draws it on a clear background in the same frame (extended to the nearest accepted ratio and cut back), and only
 * its alpha is kept. Measured 17 Dec: within 1–2 px of the thing in the original.
 */
export async function findAlpha(srcPath: string | Buffer, subject?: string): Promise<{ alpha: Buffer; rgb: Buffer; answer: Buffer; match: number; width: number; height: number; model: string }> {
  const src = sharp(srcPath).rotate() // as it is seen (EXIF orientation)
  const { data: rgb, info } = await src.clone().removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const W = info.width, H = info.height
  const ratio = nearestRatio(W, H)
  const PW = W / H > ratio.value ? W : Math.round(H * ratio.value)
  const PH = W / H > ratio.value ? Math.round(W / ratio.value) : H
  const ox = Math.floor((PW - W) / 2), oy = Math.floor((PH - H) / 2)
  const sent = await sharp(rgb, { raw: { width: W, height: H, channels: 3 } })
    .extend({ left: ox, right: PW - W - ox, top: oy, bottom: PH - H - oy, background: { r: 128, g: 128, b: 128 } })
    .resize({ width: PW >= PH ? Math.min(PW, 2048) : undefined, height: PH > PW ? Math.min(PH, 2048) : undefined })
    .jpeg({ quality: 92 }).toBuffer()
  const r = await callGemini({
    // "only … itself": asked for "the orange", the model once kept the plate it lay on too (17 Dec 2026)
    prompt: `Isolate only ${subject?.trim() || 'the main subject'} itself on a completely transparent background with a native alpha channel — ` +
      'not what it lies on, stands on, is held by or touches. Keep it exactly where it is in the frame, at exactly the same size and shape. ' +
      'Remove everything else: no surface, no plate, no backdrop, no shadow.',
    sourceImages: [{ data: sent.toString('base64'), mimeType: 'image/jpeg' }],
    background: 'transparent',
    aspectRatio: ratio.name,
    imageSize: Math.max(W, H) >= 3000 ? '4K' : '2K',
  })
  const answer = Buffer.from((r.outputs.find((o) => o.ext !== 'svg') || r.outputs[0]).dataUrl.split(',')[1], 'base64')
  const rgba = await sharp(await sharp(answer).ensureAlpha().resize(PW, PH, { fit: 'fill', kernel: 'lanczos3' }).raw().toBuffer(), { raw: { width: PW, height: PH, channels: 4 } })
    .extract({ left: ox, top: oy, width: W, height: H }).raw().toBuffer()
  const alpha = Buffer.allocUnsafe(W * H)
  for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3]
  // drawn a little off, or at another size: its outline goes where the photo has the thing (lib/craft/register.ts)
  const at = await register(rgba, rgb, 3, W, H)
  if (at.score < 0.6) return { alpha, rgb, answer: rgba, match: at.score, width: W, height: H, model: r.model }
  return { alpha: await placeAlpha(alpha, W, H, at), rgb, answer: await placeAnswer(rgba, W, H, at), match: at.score, width: W, height: H, model: r.model }
}

export async function cutOut(srcPath: string, outPath: string, subject?: string): Promise<{ model: string; width: number; height: number }> {
  const { alpha, rgb, width: W, height: H, model } = await findAlpha(srcPath, subject)
  const tmp = `${outPath}.tmp-${process.pid}.png`
  await sharp(rgb, { raw: { width: W, height: H, channels: 3 } }).joinChannel(alpha, { raw: { width: W, height: H, channels: 1 } }).png().toFile(tmp)
  // the original's edge pixels carry the old background: lift it out of them
  try { await defringeImage(tmp, tmp, { mode: 'decontaminate', radius: 3, amount: 0.85 }) } catch { /* the cut-out stands without it */ }
  await rename(tmp, outPath)
  return { model, width: W, height: H }
}

/**
 * A mask to edit inside (E, 17 Dec 2026): white where `subject` is, black elsewhere, at the picture's size — found by
 * the model (findAlpha), or the alpha of a cut-out / layer `fromPath` that lines up with the picture. Grown by `grow`
 * px so an edit covers the thing's edge. Written as a black-and-white PNG (the `mask` of generate_image / edit-image).
 */
export async function pickMask(srcPath: string, outPath: string, opts: { subject?: string; fromPath?: string; grow?: number }): Promise<{ model?: string; width: number; height: number; coverage: number }> {
  const meta = await sharp(srcPath).rotate().metadata()
  let W = meta.width || 0, H = meta.height || 0, alpha: Buffer, model: string | undefined
  if (opts.fromPath) {
    const m = await sharp(srcPath).rotate().toBuffer({ resolveWithObject: true })
    W = m.info.width; H = m.info.height
    alpha = await sharp(opts.fromPath).ensureAlpha().extractChannel(3).resize(W, H, { fit: 'fill' }).raw().toBuffer()
  } else {
    const found = await findAlpha(srcPath, opts.subject)
    alpha = found.alpha; W = found.width; H = found.height; model = found.model
  }
  let white = 0
  const bin = Buffer.alloc(W * H)
  for (let i = 0; i < bin.length; i++) if (alpha[i] >= 128) { bin[i] = 255; white++ }
  const grow = Math.max(0, Math.round(opts.grow ?? Math.max(2, Math.min(W, H) * 0.004)))
  // grown by blurring, then a low threshold in a second pass: white spreads by about `grow` px. (sharp 0.34's
  // dilate/erode act on the dark side of a white mask — dilate shrank it to nothing — and sharp runs its steps in a
  // fixed order, so a threshold chained after the blur ran before it. Measured 17 Dec 2026.)
  let out = bin
  if (grow > 0) {
    const blurred = await sharp(bin, { raw: { width: W, height: H, channels: 1 } }).blur(grow / 2).extractChannel(0).raw().toBuffer()
    out = Buffer.alloc(W * H)
    for (let i = 0; i < out.length; i++) out[i] = blurred[i] >= 16 ? 255 : 0
  }
  await sharp(out, { raw: { width: W, height: H, channels: 1 } }).png().toFile(outPath)
  return { model, width: W, height: H, coverage: white / (W * H) }
}

const LONG_SIDE = { '2K': 2048, '4K': 4096, '8K': 8192 } as const
export type UpscaleSize = keyof typeof LONG_SIDE

/** Upscale a GENERATED picture with the model (streamed to disk); returns the written file's extension. */
export async function upscaleWithModel(srcPath: string, outStem: string, size: UpscaleSize): Promise<{ file: string; model: string }> {
  const meta = await sharp(srcPath).metadata()
  const mime = meta.format === 'png' ? 'image/png' : meta.format === 'webp' ? 'image/webp' : 'image/jpeg'
  const data = (await sharp(srcPath).toBuffer()).toString('base64')
  // as callGemini sends an upscale (verified 10 Dec): the picture alone, IMAGE only, minimal thinking
  const res = await generateContentRaw({
    contents: [{ parts: [{ inlineData: { mimeType: mime, data } }] }],
    generationConfig: { responseModalities: ['IMAGE'], thinkingConfig: { includeThoughts: false, thinkingLevel: 'MINIMAL' }, imageConfig: { task: 'UPSCALE', imageSize: size } },
    safetySettings: SAFETY_OFF,
  })
  if (res.status === 429) throw new Error(`Google's ${IMAGE_MODEL} stayed busy (HTTP 429). Nothing was made or charged; try again in a minute.`)
  if (!res.ok || !res.body) throw new Error(`Upscale failed (HTTP ${res.status}): ${(await res.text()).slice(0, 300)}`)
  return { ...(await streamImageToFile(res.body, outStem)), model: IMAGE_MODEL }
}

/**
 * Read a generateContent answer as it arrives and decode each `inlineData.data` straight into a file, never holding
 * the base64 as a string. Thought parts are not sent (includeThoughts false); if the answer still holds several
 * pictures, the largest is the result. Returns the file (`<outStem>.<ext>` by the part's mimeType).
 */
export async function streamImageToFile(body: ReadableStream<Uint8Array>, outStem: string): Promise<{ file: string }> {
  const KEY = '"data"', MIME = '"mimeType"'
  const parts: { path: string; ext: string }[] = []
  let tail = '', state: 'scan' | 'data' = 'scan', pending = '', lastMime = 'image/png'
  let out: ReturnType<typeof createWriteStream> | null = null
  const write = (chunk: Buffer) => new Promise<void>((ok, bad) => out!.write(chunk, (e) => (e ? bad(e) : ok())))
  const openPart = () => {
    const ext = /jpe?g/.test(lastMime) ? 'jpg' : /webp/.test(lastMime) ? 'webp' : 'png'
    const path = `${outStem}.part${parts.length}.${ext}`
    parts.push({ path, ext })
    out = createWriteStream(path)
  }
  const closePart = () => new Promise<void>((ok) => (out ? out.end(ok) : ok()))
  const decoder = new TextDecoder()
  const reader = body.getReader()
  for (;;) {
    const { value, done } = await reader.read()
    let text = tail + (done ? decoder.decode() : decoder.decode(value, { stream: true }))
    tail = ''
    while (text.length) {
      if (state === 'scan') {
        const m = text.indexOf(MIME)
        const d = text.indexOf(KEY)
        if (m >= 0 && (d < 0 || m < d)) {
          const q = text.slice(m).match(/^"mimeType"\s*:\s*"([^"]+)"/)
          if (!q) { tail = text.slice(m); text = ''; break } // the value is split between chunks
          lastMime = q[1]; text = text.slice(m + q[0].length); continue
        }
        if (d < 0) { tail = text.slice(-Math.max(KEY.length, MIME.length) - 40); text = ''; break }
        const q = text.slice(d).match(/^"data"\s*:\s*"/)
        if (!q) { tail = text.slice(d); text = ''; break }
        text = text.slice(d + q[0].length); state = 'data'; pending = ''; openPart()
        continue
      }
      // inside the base64: up to the closing quote, decoded in whole groups of four
      const end = text.indexOf('"')
      const chunk = (end >= 0 ? text.slice(0, end) : text).replace(/\\\//g, '/').replace(/\\n|\s/g, '')
      pending += chunk
      const whole = end >= 0 ? pending.length : pending.length - (pending.length % 4)
      if (whole > 0) await write(Buffer.from(pending.slice(0, whole), 'base64'))
      pending = pending.slice(whole)
      if (end >= 0) { await closePart(); out = null; state = 'scan'; text = text.slice(end + 1) } else text = ''
    }
    if (done) break
  }
  await closePart()
  if (!parts.length) throw new Error('the model answered without a picture')
  const sizes = await Promise.all(parts.map(async (p) => (await stat(p.path)).size))
  const best = parts[sizes.indexOf(Math.max(...sizes))]
  const file = `${outStem}.${best.ext}`
  await rename(best.path, file)
  for (const p of parts) if (p !== best) await rm(p.path, { force: true })
  return { file }
}

/** Enlarge a CLIENT picture plainly (Lanczos), to `size`'s long side. */
export async function enlargePlainly(srcPath: string, outPath: string, size: UpscaleSize): Promise<{ width: number; height: number }> {
  const meta = await sharp(srcPath).rotate().metadata()
  const long = Math.max(meta.width || 0, meta.height || 0)
  if (long >= LONG_SIDE[size]) throw new Error(`already ${long} px on its long side — at least ${LONG_SIDE[size]} px is asked`)
  const wide = (meta.width || 0) >= (meta.height || 0)
  const info = await sharp(srcPath).rotate().resize({ [wide ? 'width' : 'height']: LONG_SIDE[size], kernel: 'lanczos3' }).toFile(outPath)
  return { width: info.width, height: info.height }
}

/**
 * J (17 Dec 2026): a masked edit of a LARGE photo, laid back at full size (callGemini sends every mask edit of a
 * picture over 2048 px a side here, so Studio's Edit tab and the agents' generate_image both get it). Vertex takes a mask edit's picture at most
 * 2048 px a side; sent whole, a 24 MP photo would come back at 2048. Instead: the area around the mask is cut out
 * (a margin around it, extended to an accepted ratio), edited inside the mask, and laid back into the photo — every
 * pixel outside the grown mask stays the original's, bit for bit; inside, the edit is corrected by a harmonic membrane
 * (the colour difference along the mask's edge spread smoothly over the inside: seamless cloning, PhotoCraft's
 * inpaint idea) and feathered into the edge.
 */
export async function editInPlace(request: CallGeminiRequest): Promise<GeminiImageResult & { box: { left: number; top: number; width: number; height: number } }> {
  const photo = Buffer.from(request.sourceImages![0].data, 'base64')
  // (sharp hands back three channels for a one-channel raw input unless one is extracted — a mask read as one
  // channel without it came out three times as tall, 17 Dec 2026; a greyscale scan is made RGB here)
  const { data: orig, info } = await sharp(photo).rotate().removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true })
  const W = info.width, H = info.height
  const M = await sharp(Buffer.from(request.maskImage!.data, 'base64')).extractChannel(0).resize(W, H, { fit: 'fill' }).raw().toBuffer()
  // the mask's box, with a margin of context around it
  let x0 = W, y0 = H, x1 = -1, y1 = -1
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (M[y * W + x] > 127) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
  if (x1 < 0) throw new Error('the mask is empty')
  const margin = Math.max(64, Math.round(Math.max(x1 - x0, y1 - y0) * 0.35))
  let bx = Math.max(0, x0 - margin), by = Math.max(0, y0 - margin)
  let bw = Math.min(W, x1 + margin + 1) - bx, bh = Math.min(H, y1 + margin + 1) - by
  // to an accepted ratio, grown inside the photo (shrunk only if the photo itself ends)
  const ratio = nearestRatio(bw, bh)
  if (bw / bh < ratio.value) { const nw = Math.min(W, Math.round(bh * ratio.value)); bx = Math.max(0, Math.min(W - nw, bx - Math.floor((nw - bw) / 2))); bw = nw }
  else { const nh = Math.min(H, Math.round(bw / ratio.value)); by = Math.max(0, Math.min(H - nh, by - Math.floor((nh - bh) / 2))); bh = nh }
  const box = { left: bx, top: by, width: bw, height: bh }
  const crop = await sharp(orig, { raw: { width: W, height: H, channels: 3 } }).extract(box).png().toBuffer()
  const cropMask = await sharp(M, { raw: { width: W, height: H, channels: 1 } }).extract(box).png().toBuffer()
  // the model works at ≤ 2048 (callGemini fits the crop if it is still larger); its answer comes back to the box's size
  const r = await callGemini({
    ...request,
    sourceImages: [{ data: crop.toString('base64'), mimeType: 'image/png' }, ...request.sourceImages!.slice(1)],
    maskImage: { data: cropMask.toString('base64'), mimeType: 'image/png' },
    aspectRatio: ratio.name,
    inPlace: false,
  })
  const first = r.outputs.find((o) => o.role !== 'svg') || r.outputs[0]
  const edited = await sharp(Buffer.from(first.dataUrl.split(',')[1], 'base64')).removeAlpha().resize(bw, bh, { fit: 'fill', kernel: 'lanczos3' }).raw().toBuffer()
  // the region the edit may touch: the mask, grown a little; the rest of the box stays the original
  const grow = Math.max(3, Math.round(Math.min(bw, bh) * 0.006))
  const boxMask = await sharp(M, { raw: { width: W, height: H, channels: 1 } }).extract(box).extractChannel(0).raw().toBuffer()
  const soft = await sharp(boxMask, { raw: { width: bw, height: bh, channels: 1 } }).blur(grow).extractChannel(0).raw().toBuffer()
  const region = new Uint8Array(bw * bh)
  for (let i = 0; i < region.length; i++) region[i] = soft[i] >= 8 ? 1 : 0
  const correction = membraneCorrection(orig, W, box, edited, region)
  const out = Buffer.from(orig)
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    const i = y * bw + x
    if (!region[i]) continue
    // feathered into the edge: full edit where the mask is, fading over the grown rim
    const a = Math.min(1, soft[i] / 255 * 2)
    const o = ((by + y) * W + bx + x) * 3
    for (let c = 0; c < 3; c++) {
      const e = edited[i * 3 + c] + correction[i * 3 + c]
      out[o + c] = Math.max(0, Math.min(255, Math.round(orig[o + c] * (1 - a) + e * a)))
    }
  }
  const png = (await sharp(photo).metadata()).format === 'png'
  const img = sharp(out, { raw: { width: W, height: H, channels: 3 } })
  const full = png ? await img.png().toBuffer() : await img.jpeg({ quality: 95 }).toBuffer()
  const dataUrl = `data:image/${png ? 'png' : 'jpeg'};base64,${full.toString('base64')}`
  return { ...r, imageUrl: dataUrl, outputs: [{ dataUrl, mimeType: png ? 'image/png' : 'image/jpeg', ext: png ? 'png' : 'jpg', role: 'composite' }], box }
}

/**
 * The seamless-cloning correction: a harmonic field over `region` (1 = may change) that equals original − edit on the
 * region's edge, solved on a grid of at most 256 cells a side by successive over-relaxation and spread back to the box
 * bilinearly (a harmonic field is smooth: the coarse grid loses nothing that shows). Three numbers per pixel.
 */
export function membraneCorrection(orig: Buffer, W: number, box: { left: number; top: number; width: number; height: number }, edited: Buffer, region: Uint8Array): Float32Array {
  const { left: bx, top: by, width: bw, height: bh } = box
  const s = Math.max(1, Math.ceil(Math.max(bw, bh) / 256))
  const gw = Math.ceil(bw / s), gh = Math.ceil(bh / s)
  const inside = new Uint8Array(gw * gh), diff = new Float32Array(gw * gh * 3), count = new Float32Array(gw * gh)
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    const g = ((y / s) | 0) * gw + ((x / s) | 0), i = y * bw + x, o = ((by + y) * W + bx + x) * 3
    if (region[i]) inside[g] = 1
    count[g]++
    for (let c = 0; c < 3; c++) diff[g * 3 + c] += orig[o + c] - edited[i * 3 + c]
  }
  for (let g = 0; g < gw * gh; g++) for (let c = 0; c < 3; c++) diff[g * 3 + c] /= Math.max(1, count[g])
  // unknowns: grid cells inside the region; outside cells hold original − edit (the boundary condition)
  const f = new Float32Array(gw * gh * 3)
  for (let g = 0; g < gw * gh; g++) for (let c = 0; c < 3; c++) f[g * 3 + c] = inside[g] ? 0 : diff[g * 3 + c]
  const w = 1.9
  for (let it = 0; it < 400; it++) {
    let change = 0
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      const g = y * gw + x
      if (!inside[g]) continue
      for (let c = 0; c < 3; c++) {
        let sum = 0, n = 0
        if (x > 0) { sum += f[(g - 1) * 3 + c]; n++ }
        if (x < gw - 1) { sum += f[(g + 1) * 3 + c]; n++ }
        if (y > 0) { sum += f[(g - gw) * 3 + c]; n++ }
        if (y < gh - 1) { sum += f[(g + gw) * 3 + c]; n++ }
        const v = f[g * 3 + c] + w * (sum / n - f[g * 3 + c])
        change = Math.max(change, Math.abs(v - f[g * 3 + c]))
        f[g * 3 + c] = v
      }
    }
    if (change < 0.02) break
  }
  // back to the box, bilinear
  const out = new Float32Array(bw * bh * 3)
  for (let y = 0; y < bh; y++) {
    const gy = Math.min(gh - 1, Math.max(0, (y + 0.5) / s - 0.5)), y0 = Math.floor(gy), y1 = Math.min(gh - 1, y0 + 1), fy = gy - y0
    for (let x = 0; x < bw; x++) {
      const gx = Math.min(gw - 1, Math.max(0, (x + 0.5) / s - 0.5)), x0 = Math.floor(gx), x1 = Math.min(gw - 1, x0 + 1), fx = gx - x0
      for (let c = 0; c < 3; c++) {
        const a = f[(y0 * gw + x0) * 3 + c] * (1 - fx) + f[(y0 * gw + x1) * 3 + c] * fx
        const b = f[(y1 * gw + x0) * 3 + c] * (1 - fx) + f[(y1 * gw + x1) * 3 + c] * fx
        out[(y * bw + x) * 3 + c] = a * (1 - fy) + b * fy
      }
    }
  }
  return out
}
