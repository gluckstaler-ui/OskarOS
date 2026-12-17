import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { flattenScan, homography, inscribedScale, straighten } from './finish'

describe('straighten (K)', () => {
  it('crops to the largest rectangle of the same proportions inside the turned photo', async () => {
    expect(inscribedScale(400, 300, 0)).toBe(1)
    // at 5° a 4:3 frame keeps about 85 % of its width (crop-geom's max_inscribed_scale)
    expect(inscribedScale(400, 300, 5)).toBeCloseTo(300 / (400 * Math.sin(5 * Math.PI / 180) + 300 * Math.cos(5 * Math.PI / 180)), 6)
    const dir = mkdtempSync(join(tmpdir(), 'straight-'))
    await sharp({ create: { width: 400, height: 300, channels: 3, background: '#808080' } }).jpeg().toFile(join(dir, 'p.jpg'))
    const r = await straighten(join(dir, 'p.jpg'), join(dir, 'out.jpg'), 5)
    expect(r.width / r.height).toBeCloseTo(4 / 3, 1)
    // no corner of the turned frame shows: the edges are the photo, not black
    const { data, info } = await sharp(join(dir, 'out.jpg')).raw().toBuffer({ resolveWithObject: true })
    for (const [x, y] of [[0, 0], [info.width - 1, 0], [0, info.height - 1], [info.width - 1, info.height - 1]]) expect(data[(y * info.width + x) * 3]).toBeGreaterThan(100)
  })
})

describe('scan (K)', () => {
  it('flattens a slanted page back to the rectangle it was', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'scan-'))
    const w = 120, h = 160
    const page = Buffer.alloc(w * h * 3)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = ((x >> 4) + (y >> 4)) % 2 ? 230 : 30; page.fill(v, (y * w + x) * 3, (y * w + x) * 3 + 3) }
    // the page photographed at a slant on a 300×300 table
    const quad: [number, number][] = [[60, 40], [230, 70], [250, 270], [40, 240]]
    const toPage = homography(quad, [[0, 0], [w - 1, 0], [w - 1, h - 1], [0, h - 1]])
    const photo = Buffer.alloc(300 * 300 * 3, 120)
    for (let y = 0; y < 300; y++) for (let x = 0; x < 300; x++) {
      const d = toPage[6] * x + toPage[7] * y + 1
      const px = Math.round((toPage[0] * x + toPage[1] * y + toPage[2]) / d), py = Math.round((toPage[3] * x + toPage[4] * y + toPage[5]) / d)
      if (px >= 0 && px < w && py >= 0 && py < h) page.copy(photo, (y * 300 + x) * 3, (py * w + px) * 3, (py * w + px) * 3 + 3)
    }
    await sharp(photo, { raw: { width: 300, height: 300, channels: 3 } }).png().toFile(join(dir, 'photo.png'))
    const r = await flattenScan(join(dir, 'photo.png'), join(dir, 'flat.png'), quad)
    const back = await sharp(join(dir, 'flat.png')).resize(w, h, { fit: 'fill' }).raw().toBuffer()
    let diff = 0
    for (let i = 0; i < w * h; i++) diff += Math.abs(back[i * 3] - page[i * 3])
    expect(r.width).toBeGreaterThan(150)
    expect(diff / (w * h)).toBeLessThan(25) // the squares are back where they were (edges blur a little)
  })
})
