import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { placedLayer, stateOf } from './layers'

describe('placedLayer (G: a layer as it shows in the picture)', () => {
  it('moves the layer by dx/dy inside the frame and fades it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'layers-'))
    const W = 20, H = 10
    const raw = Buffer.alloc(W * H * 4)
    // one opaque red pixel at (2, 3)
    raw.set([255, 0, 0, 255], (3 * W + 2) * 4)
    await sharp(raw, { raw: { width: W, height: H, channels: 4 } }).png().toFile(join(dir, 'l.png'))
    const out = await placedLayer(join(dir, 'l.png'), { dx: 5, dy: -2, opacity: 0.5 }, W, H)
    expect([...out.subarray((1 * W + 7) * 4, (1 * W + 7) * 4 + 4)]).toEqual([255, 0, 0, 128])
    expect(out[(3 * W + 2) * 4 + 3]).toBe(0)
    // moved out of the frame: nothing left
    const gone = await placedLayer(join(dir, 'l.png'), { dx: 30 }, W, H)
    expect(gone.some((v) => v !== 0)).toBe(false)
  })
})

describe('stateOf', () => {
  it('gives an older record (file names only) plain names, the first the background', () => {
    const rec = { nb3: { layers: ['a-layer-1.png', 'a-layer-2.png'] } } as never
    expect(stateOf(rec)).toEqual([{ file: 'a-layer-1.png', name: 'Background' }, { file: 'a-layer-2.png', name: 'Layer 2' }])
  })
})
