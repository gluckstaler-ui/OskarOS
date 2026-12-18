import { describe, expect, it } from 'vitest'
import { lightInWords, settle, type Lifted } from './layer-edits'

describe('what stands in front of a thing that gets a layer (settle)', () => {
  it('a thing lying on it goes along; one that reaches beyond it stays in the picture', async () => {
    const W = 800, H = 600, N = W * H, own = Buffer.alloc(N * 4, 255), tuned = Buffer.alloc(N * 4, 255), hid = Buffer.alloc(N), alpha = Buffer.alloc(N)
    let seed = 5
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 16
    const sofa = (x: number, y: number) => x >= 200 && x < 600 && y >= 200 && y < 400
    const cat = (x: number, y: number) => Math.hypot(x - 300, y - 290) < 45, table = (x: number, y: number) => x >= 480 && x < 760 && y >= 320 && y < 560
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, c = table(x, y) ? [60, 70, 150] : cat(x, y) ? [230, 140, 40] : sofa(x, y) ? [170, 30, 40] : [140, 130, 110], n = rnd()
      for (let q = 0; q < 3; q++) { own[i * 4 + q] = Math.max(0, Math.min(255, c[q] + n)); tuned[i * 4 + q] = [170, 30, 40][q] }
      if (sofa(x, y)) { alpha[i] = 255; if (cat(x, y) || table(x, y)) hid[i] = 255 }
    }
    const g: Lifted = { thing: { label: 'Sofa', box: [0, 0, 1, 1] }, at: { left: 0, top: 0, width: W, height: H }, own, tuned, hid, alpha, match: 1, rgba: own, visible: alpha }
    const at = (x: number, y: number) => [...g.rgba.subarray((y * W + x) * 4, (y * W + x) * 4 + 4)]
    await settle(g, Buffer.alloc(N), W)
    expect(at(300, 290)).toEqual([...own.subarray((290 * W + 300) * 4, (290 * W + 300) * 4 + 4)]) // the cat, its own pixels
    expect(at(540, 360)[3]).toBe(0) // the table is not the sofa's
    expect(at(400, 250)[3]).toBe(255)
    // the table gets a layer too: behind it the sofa is whole, as the model drew it
    const above = Buffer.alloc(N)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (table(x, y)) above[y * W + x] = 255
    await settle(g, above, W)
    expect(at(540, 360)).toEqual([170, 30, 40, 255])
    expect(at(300, 290)[1]).toBeGreaterThan(110)
  })
  it('says where the light comes from', () => {
    expect(lightInWords({ x: 78, y: 16, kelvin: 8200, power: 42, contrast: 82 })).toMatch(/from the right, high above.*moonlight.*8200 K.*hard/)
  })
})
