import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { placeAnswer, register } from './register'
import { realColours, toSvg } from './vector'

describe('a layer into shapes', () => {
  it('finds the two colours of a stained logo and traces only its shapes', async () => {
    const w = 400, h = 300
    const { data } = await sharp(Buffer.from(`<svg width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="#f6e6da"/><circle cx="120" cy="150" r="70" fill="#3a100c"/><rect x="230" y="90" width="110" height="120" fill="#3a100c"/></svg>`)).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    // grain and stains, as a model draws them
    let seed = 7
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    for (let i = 0; i < w * h; i++) { const stain = Math.sin(i / 900) * 6, n = (rnd() - 0.5) * 10; for (let c = 0; c < 3; c++) data[i * 4 + c] = Math.max(0, Math.min(255, data[i * 4 + c] + n + (c === 2 ? stain : 0))) }
    expect(realColours(data, w, h)).toHaveLength(2)
    const { svg } = await toSvg(data, w, h)
    expect((svg.match(/<path/g) || []).length).toBeLessThan(8)
    expect(svg).toContain(`width="${w}" height="${h}"`)
    const back = await sharp(Buffer.from(svg)).resize(w, h).removeAlpha().raw().toBuffer(), at = (x: number, y: number) => back[(y * w + x) * 3]
    expect([at(120, 150) < 90, at(285, 150) < 90, at(200, 20) > 220]).toEqual([true, true, true])
  })
})

describe('where a thing the model drew sits in the photo', () => {
  it('finds it drawn at another size and place, and lays it back', async () => {
    const w = 600, h = 400
    let seed = 3
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, blobs = Array.from({ length: 90 }, () => `<circle cx="${rnd() * w}" cy="${rnd() * h}" r="${6 + rnd() * 34}" fill="rgb(${[0, 0, 0].map(() => Math.round(rnd() * 255)).join()})"/>`).join('')
    const photo = await sharp(Buffer.from(`<svg width="${w}" height="${h}">${blobs}</svg>`)).flatten({ background: '#777' }).raw().toBuffer()
    // the thing: the photo's part 200–340 × 120–280, drawn 1.4 times as large and elsewhere
    const part = await sharp(photo, { raw: { width: w, height: h, channels: 3 } }).extract({ left: 200, top: 120, width: 140, height: 160 }).resize(196, 224).ensureAlpha().raw().toBuffer(), answer = Buffer.alloc(w * h * 4)
    for (let y = 0; y < 224; y++) part.copy(answer, ((y + 60) * w + 330) * 4, y * 196 * 4, (y + 1) * 196 * 4)
    const at = await register(answer, photo, 3, w, h)
    expect(at.score).toBeGreaterThan(0.95)
    expect(Math.abs(at.s - 1 / 1.4)).toBeLessThan(0.01)
    const laid = await placeAnswer(answer, w, h, at)
    expect([laid[(200 * w + 270) * 4 + 3], laid[(200 * w + 190) * 4 + 3], laid[(290 * w + 270) * 4 + 3]]).toEqual([255, 0, 0])
  })
})
