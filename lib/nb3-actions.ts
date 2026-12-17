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
import { acceptedAspectRatios, callGemini, generateContentRaw, IMAGE_MODEL, SAFETY_OFF } from './gemini'
import { defringeImage } from './craft/psd-pack'

/** The accepted ratio nearest to w:h, as "a:b" and as a number. */
function nearestRatio(w: number, h: number): { name: string; value: number } {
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
export async function findAlpha(srcPath: string, subject?: string): Promise<{ alpha: Buffer; rgb: Buffer; width: number; height: number; model: string }> {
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
  const alpha = await sharp(answer).ensureAlpha().extractChannel(3).resize(PW, PH, { fit: 'fill', kernel: 'lanczos3' })
    .extract({ left: ox, top: oy, width: W, height: H }).raw().toBuffer()
  return { alpha, rgb, width: W, height: H, model: r.model }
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
