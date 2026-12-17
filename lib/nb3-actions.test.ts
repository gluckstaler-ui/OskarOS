import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { streamImageToFile } from './nb3-actions'

const answer = (parts: { mime: string; bytes: Buffer }[]) => JSON.stringify({
  candidates: [{ content: { role: 'model', parts: parts.map((p) => ({ inlineData: { mimeType: p.mime, data: p.bytes.toString('base64') } })) }, finishReason: 'STOP' }],
  usageMetadata: { promptTokenCount: 1290 },
}, null, 1) // with line breaks and spaces, as an answer may come
const streamOf = (text: string, size: number) => {
  const bytes = new TextEncoder().encode(text)
  let i = 0
  return new ReadableStream<Uint8Array>({ pull(c) { if (i >= bytes.length) return c.close(); c.enqueue(bytes.slice(i, i + size)); i += size } })
}

describe('an upscale answer written to disk as it arrives (C, 17 Dec 2026)', () => {
  const big = Buffer.from(Array.from({ length: 50_000 }, (_, i) => (i * 7919) % 256))
  for (const size of [1, 7, 64, 4096]) {
    it(`gives the same picture whatever the chunks (${size} bytes)`, async () => {
      const dir = mkdtempSync(join(tmpdir(), 'nb3-stream-'))
      const { file } = await streamImageToFile(streamOf(answer([{ mime: 'image/png', bytes: big }]), size), join(dir, 'up'))
      expect(file.endsWith('up.png')).toBe(true)
      expect(readFileSync(file).equals(big)).toBe(true)
    })
  }
  it('takes the largest of several pictures, with its own type', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nb3-stream-'))
    const small = Buffer.from('draft'), large = Buffer.alloc(3000, 9)
    const { file } = await streamImageToFile(streamOf(answer([{ mime: 'image/png', bytes: small }, { mime: 'image/jpeg', bytes: large }]), 33), join(dir, 'up'))
    expect(file.endsWith('up.jpg')).toBe(true)
    expect(readFileSync(file).equals(large)).toBe(true)
  })
  it('says so when there is no picture', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nb3-stream-'))
    await expect(streamImageToFile(streamOf('{"candidates":[{"content":{"parts":[{"text":"no"}]}}]}', 5), join(dir, 'up'))).rejects.toThrow(/without a picture/)
  })
})

describe('membraneCorrection (J: laying an edit back seamlessly)', () => {
  it('takes away a colour shift the model put on the whole crop, so the edge meets the photo', async () => {
    const { membraneCorrection } = await import('./nb3-actions')
    const W = 40, H = 30, box = { left: 5, top: 5, width: 30, height: 20 }
    const orig = Buffer.alloc(W * H * 3)
    for (let i = 0; i < orig.length; i++) orig[i] = 100 + (i % 7)
    // the model's crop: the photo, 20 brighter all over (a typical tint)
    const edited = Buffer.alloc(box.width * box.height * 3)
    for (let y = 0; y < box.height; y++) for (let x = 0; x < box.width; x++) for (let c = 0; c < 3; c++)
      edited[(y * box.width + x) * 3 + c] = orig[((box.top + y) * W + box.left + x) * 3 + c] + 20
    const region = new Uint8Array(box.width * box.height)
    for (let y = 5; y < 15; y++) for (let x = 8; x < 22; x++) region[y * box.width + x] = 1
    const corr = membraneCorrection(orig, W, box, edited, region)
    // inside the region the correction is the −20 the edge asks for
    for (let y = 6; y < 14; y++) for (let x = 9; x < 21; x++) for (let c = 0; c < 3; c++)
      expect(corr[(y * box.width + x) * 3 + c]).toBeCloseTo(-20, 0)
  })
})

describe('svgFontFaces (F: the fonts written into a logo)', () => {
  it('reads family, weight and the font bytes out of each @font-face with a data: source', async () => {
    const { svgFontFaces } = await import('./svg-fonts')
    const ttf = Buffer.from('true type bytes')
    const svg = `<svg><defs><style>/* latin */
@font-face { font-family: 'Jost'; font-style: normal; font-weight: 600; src: url(data:font/ttf;base64,${ttf.toString('base64')}) format('truetype'); }
@font-face { font-family: 'Other'; src: url(https://example.com/x.ttf); }
</style></defs></svg>`
    const faces = svgFontFaces(svg)
    expect(faces).toHaveLength(1)
    expect(faces[0]).toMatchObject({ family: 'Jost', weight: '600', style: 'normal', ext: 'ttf' })
    expect(faces[0].bytes.equals(ttf)).toBe(true)
  })
})
