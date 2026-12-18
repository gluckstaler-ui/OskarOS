import { mkdirSync, rmSync, existsSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { layersOf, psdWritten, runLayersAction, shown, type LayersAction } from './layers'
import { readPsd } from './craft/psd-read'
import { writePsd } from './craft/psd-pack'

const ID = `layers-test-${process.pid}`, DIR = join(process.cwd(), 'public', ID), W = 60, H = 40
const run = (picture: string, a: LayersAction) => runLayersAction(DIR, picture, a, async () => {})
const box = (w: number, h: number, c: [number, number, number, number]) => Buffer.alloc(w * h * 4, Buffer.from(c))
const pixel = async (file: string, x: number, y: number) => [...(await sharp(join(DIR, file)).ensureAlpha().extract({ left: x, top: y, width: 1, height: 1 }).raw().toBuffer())]

beforeAll(async () => {
  mkdirSync(DIR, { recursive: true })
  await sharp(box(W, H, [20, 40, 60, 255]), { raw: { width: W, height: H, channels: 4 } }).removeAlpha().jpeg({ quality: 100 }).toFile(join(DIR, 'photo.jpg'))
  await sharp(box(10, 10, [200, 0, 0, 255]), { raw: { width: 10, height: 10, channels: 4 } }).png().toFile(join(DIR, 'red.png'))
})
afterAll(() => rmSync(DIR, { recursive: true, force: true }))

describe('a layered picture', () => {
  it('a flat picture has none; changing it makes one beside it, with a Photoshop file and a history', async () => {
    expect((await run('photo.jpg', { action: 'state' })).layers).toEqual([])
    const r = await run('photo.jpg', { action: 'image', file: 'red.png' })
    expect(r.picture).toBe('photo-edit.png')
    expect(r.layers.map((l) => [l.name, l.left, l.top, l.width, l.height])).toEqual([['Background', 0, 0, W, H], ['red', 25, 15, 10, 10]])
    expect(r.versions!.map((v) => [v.note, !!v.current, !!v.thumb])).toEqual([['Original', false, true], ['Added: red', true, true]])
    expect(await pixel('photo-edit.png', 30, 20)).toEqual([200, 0, 0, 255])
    await psdWritten(DIR, 'photo-edit.png')
    const psd = await readPsd(join(DIR, 'photo-edit.psd'))
    expect(psd.layers.map((l) => [l.name, l.left, l.top, l.width])).toEqual([['Background', 0, 0, W], ['red', 25, 15, 10]])
  })

  it('moves, fades and groups: the eye and opacity of a group act on what is in it, in the picture and in Photoshop', async () => {
    let r = await run('photo-edit.png', { action: 'state' })
    r = await run('photo-edit.png', { action: 'set', layers: r.layers.map((l) => (l.name === 'red' ? { ...l, left: 0, top: 0 } : l)) })
    r = await run('photo-edit.png', { action: 'duplicate', layer: 'red' })
    r = await run('photo-edit.png', { action: 'group', layers: ['red', 'red copy'], name: 'Two' })
    expect(r.layers.map((l) => [l.name, l.parent ? 1 : 0])).toEqual([['Background', 0], ['Two', 0], ['red', 1], ['red copy', 1]])
    r = await run('photo-edit.png', { action: 'set', layers: r.layers.map((l) => (l.name === 'Two' ? { ...l, opacity: 0.5 } : l.name === 'red copy' ? { ...l, hidden: true } : l)) })
    expect(shown(r.layers).map((l) => [l.name, l.opacity])).toEqual([['Background', 1], ['red', 0.5]])
    expect((await pixel('photo-edit.png', 5, 5))[0]).toBeGreaterThan(100)
    expect((await pixel('photo-edit.png', 5, 5))[0]).toBeLessThan(120)
    await psdWritten(DIR, 'photo-edit.png')
    const psd = await readPsd(join(DIR, 'photo-edit.psd'))
    expect(psd.layers.map((l) => [l.name, l.group, l.parent > 0, l.visible])).toEqual([['Background', false, false, true], ['Two', true, false, true], ['red', false, true, true], ['red copy', false, true, false]])
  })

  it('traces a layer into a vector one, the others stay pixels; the Photoshop file holds the SVG', async () => {
    const r = await run('photo-edit.png', { action: 'vector', layer: 'red' }), red = r.layers.find((l) => l.name === 'red')!
    expect([red.kind, red.width, red.height]).toEqual(['vector', 10, 10])
    expect(r.layers[0].kind).toBeUndefined()
    await psdWritten(DIR, 'photo-edit.png')
    const psd = await readPsd(join(DIR, 'photo-edit.psd'))
    expect(psd.layers.find((l) => l.name === 'red')!.svg).toContain('<svg')
  })

  it('turns, mirrors and masks a layer without touching its file: in the picture, in Photoshop and on a page alike', async () => {
    // left half red, right half blue, 20 × 10
    const two = Buffer.alloc(20 * 10 * 4)
    for (let i = 0; i < 200; i++) two.set(i % 20 < 10 ? [220, 0, 0, 255] : [0, 0, 220, 255], i * 4)
    await sharp(two, { raw: { width: 20, height: 10, channels: 4 } }).png().toFile(join(DIR, 'two.png'))
    await sharp(box(W, H, [20, 40, 60, 255]), { raw: { width: W, height: H, channels: 4 } }).removeAlpha().png().toFile(join(DIR, 'plain.png'))
    let r = await run('plain.png', { action: 'image', file: 'two.png' })
    const P = r.picture, id = r.layers[1].id!, file = r.layers[1].file, put = (patch: object) => run(P, { action: 'set', layers: r.layers.map((l) => (l.id === id ? { ...l, left: 20, top: 15, ...patch } : l)) })
    r = await put({})
    expect([(await pixel(P, 22, 20))[0], (await pixel(P, 38, 20))[2]]).toEqual([220, 220])
    r = await put({ flipX: true })
    expect([(await pixel(P, 22, 20))[2], (await pixel(P, 38, 20))[0]]).toEqual([220, 220])
    // a quarter clockwise: left goes to the top; its box stays the one before the turn
    r = await put({ flipX: undefined, angle: 90 })
    expect([(await pixel(P, 30, 12))[0], (await pixel(P, 30, 28))[2]]).toEqual([220, 220])
    expect(await pixel(P, 22, 20)).toEqual([20, 40, 60, 255])
    expect([r.layers[1].file, r.layers[1].width]).toEqual([file, 20])
    await psdWritten(DIR, P)
    const top = (await readPsd(join(DIR, P.replace('.png', '.psd')))).layers[1]
    expect([top.left, top.top, top.width, top.height].map((v, i) => Math.abs(v - [25, 10, 10, 20][i]) <= 1)).toEqual([true, true, true, true])
    // the eraser: the right half goes, and comes back when the mask is taken off
    r = await put({ angle: undefined })
    const half = Buffer.alloc(20 * 10 * 4, 255)
    for (let i = 0; i < 200; i++) if (i % 20 >= 10) half[i * 4 + 3] = 0
    r = await run(P, { action: 'mask', layer: id, pixels: { rgba: await sharp(half, { raw: { width: 20, height: 10, channels: 4 } }).png().toBuffer() } })
    expect([(await pixel(P, 22, 20))[0], await pixel(P, 38, 20)]).toEqual([220, [20, 40, 60, 255]])
    expect([r.layers[1].file, !!r.layers[1].mask]).toEqual([file, true])
    await expect(run(P, { action: 'mask', layer: id, pixels: { rgba: await sharp(box(5, 5, [0, 0, 0, 9]), { raw: { width: 5, height: 5, channels: 4 } }).png().toBuffer() } })).rejects.toThrow('5 × 5')
    r = await run(P, { action: 'set', layers: r.layers.map((l) => ({ ...l, mask: undefined })) })
    expect((await pixel(P, 38, 20))[2]).toBe(220)
    // every version says what it holds, so the editor goes back at once
    expect(r.versions!.every((v) => v.layers?.length && v.frame?.join() === `${W},${H}`)).toBe(true)
  })

  it('feathers an edge inwards, and puts another picture in the place of a layer', async () => {
    await sharp(box(30, 30, [220, 0, 0, 255]), { raw: { width: 30, height: 30, channels: 4 } }).png().toFile(join(DIR, 'square.png'))
    await sharp(box(40, 10, [0, 200, 0, 255]), { raw: { width: 40, height: 10, channels: 4 } }).png().toFile(join(DIR, 'wide.png'))
    let r = await run('plain.png', { action: 'image', file: 'square.png' })
    const P = r.picture, id = r.layers[1].id!
    r = await run(P, { action: 'set', layers: r.layers.map((l) => (l.id === id ? { ...l, left: 15, top: 5, feather: 8 } : l)) })
    const [mid, edge, out] = [(await pixel(P, 30, 20))[0], (await pixel(P, 16, 20))[0], (await pixel(P, 12, 20))[0]]
    expect(mid).toBeGreaterThan(215); expect(edge).toBeLessThan(90); expect(out).toBe(20)
    r = await run(P, { action: 'replace', layer: id, file: 'wide.png' })
    const l = r.layers[1]
    expect([l.name, l.left, l.width, l.height, l.feather]).toEqual(['wide', 15, 30, 8, undefined])
    expect((await pixel(P, 30, 20))[1]).toBe(200)
  })

  it('goes back to a version, and takes in what was saved in Photoshop', async () => {
    let r = await run('photo-edit.png', { action: 'state' })
    const n = r.versions!.length
    r = await run('photo-edit.png', { action: 'restore', version: r.versions![1].id })
    expect(r.versions!.length).toBe(n)
    expect(r.versions![1].current).toBe(true)
    expect(await pixel('photo-edit.png', 30, 20)).toEqual([200, 0, 0, 255])
    await psdWritten(DIR, 'photo-edit.png')
    const file = join(DIR, 'photo-edit.psd')
    await writePsd(file, W, H, [{ kind: 'layer', id: 1, name: 'Background', left: 0, top: 0, width: W, height: H, rgba: box(W, H, [0, 90, 0, 255]) }], box(W, H, [0, 90, 0, 255]))
    utimesSync(file, new Date(), new Date(Date.now() + 5000))
    r = await run('photo-edit.png', { action: 'state' })
    expect(r.layers.map((l) => l.name)).toEqual(['Background'])
    expect(r.versions!.at(-1)!.note).toBe('Saved in Photoshop')
    expect(await pixel('photo-edit.png', 1, 1)).toEqual([0, 90, 0, 255])
  })

  it('opens a Photoshop file from outside and never writes over it', async () => {
    await writePsd(join(DIR, 'poster.psd'), W, H, [
      { kind: 'layer', name: 'Grund', left: 0, top: 0, width: W, height: H, rgba: box(W, H, [9, 9, 9, 255]) }, { kind: 'group', name: 'Gruppe' },
      { kind: 'layer', name: 'Punkt', left: 4, top: 4, width: 10, height: 10, rgba: box(10, 10, [200, 0, 0, 255]), opacity: 128 }, { kind: 'end' }], box(W, H, [9, 9, 9, 255]))
    const r = await run('poster.psd', { action: 'open-psd' })
    expect([r.picture, ...r.layers.map((l) => l.name)]).toEqual(['poster.png', 'Grund', 'Gruppe', 'Punkt'])
    await psdWritten(DIR, 'poster.png')
    expect(existsSync(join(DIR, 'poster-original.psd')) && existsSync(join(DIR, 'poster.psd'))).toBe(true)
  })

  it('reads the records from before: whole-frame files moved by dx/dy', async () => {
    const l = await layersOf(DIR, { nb3: { layers: ['red.png', 'red.png'], layerState: [{ file: 'red.png', name: 'A' }, { file: 'red.png', name: 'B', dx: 3, dy: -2 }] } } as never)
    expect(l.map((x) => [x.id, x.left, x.top, x.width, x.height])).toEqual([['1', 0, 0, 10, 10], ['2', 3, -2, 10, 10]])
  })
})
