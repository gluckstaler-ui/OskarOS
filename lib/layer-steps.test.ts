import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'

/** Nano Banana's stand-in: puts something violet in the middle of what it was sent, when it is told to. */
const asked: { prompt: string; go: () => void }[] = []
const colour = { r: 200, g: 0, b: 200 }
let hold = false
vi.mock('./gemini', async (real) => ({
  ...(await real<typeof import('./gemini')>()),
  callGemini: vi.fn(async (a: { prompt: string; sourceImages: { data: string }[] }) => {
    await new Promise<void>((go) => { asked.push({ prompt: a.prompt, go }); if (!hold) go() })
    const own = Buffer.from(a.sourceImages[0].data, 'base64'), m = await sharp(own).metadata(), w = Math.round(m.width! / 2), h = Math.round(m.height! / 2)
    const png = await sharp(own).composite([{ input: { create: { width: w, height: h, channels: 3, background: colour } }, left: Math.round(w / 2), top: Math.round(h / 2) }]).png().toBuffer()
    return { outputs: [{ dataUrl: `data:image/png;base64,${png.toString('base64')}`, ext: 'png' }] }
  }),
  // the text model: what is in the picture, or a view from another camera
  generateContentRaw: vi.fn(async (b: unknown) => {
    const text = JSON.stringify(b).includes('photographer') ? '{"view":"the same scene"}' : JSON.stringify([
      { label: 'Cat', kind: 'thing', box_2d: [100, 100, 300, 300] }, { label: 'Dog', kind: 'thing', box_2d: [600, 700, 800, 900] }, { label: 'Logo', kind: 'graphic', box_2d: [50, 800, 150, 950] },
    ])
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }))
  }),
}))
import { runLayersAction, stepNow, type LayersAction } from './layers'

const ID = `layer-steps-test-${process.pid}`, DIR = join(process.cwd(), 'public', ID), W = 1000, H = 800
const run = (picture: string, a: LayersAction) => runLayersAction(DIR, picture, a, async () => {})
const pixel = async (file: string, x: number, y: number) => [...(await sharp(join(DIR, file)).removeAlpha().extract({ left: x, top: y, width: 1, height: 1 }).raw().toBuffer())]
const until = async (f: () => boolean) => { for (let i = 0; i < 200 && !f(); i++) await new Promise((ok) => setTimeout(ok, 20)) }
const cat = { label: 'Cat', box: [0.1, 0.1, 0.3, 0.3] as [number, number, number, number] }, dog = { label: 'Dog', box: [0.7, 0.6, 0.9, 0.8] as [number, number, number, number] }

beforeAll(async () => {
  mkdirSync(DIR, { recursive: true })
  for (const f of ['a', 'b', 'c', 'd']) await sharp({ create: { width: W, height: H, channels: 3, background: { r: 40, g: 80, b: 120 } } }).jpeg({ quality: 100 }).toFile(join(DIR, `${f}.jpg`))
})
afterAll(() => rmSync(DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 }))
beforeEach(() => { asked.length = 0; hold = false })

it('what is in a picture stays known through a change: the removed thing is gone, the others are where they were', async () => {
  expect((await run('a.jpg', { action: 'objects' })).objects!.map((o) => [o.label, o.kind])).toEqual([['Cat', undefined], ['Dog', undefined], ['Logo', 'graphic']])
  const r = await run('a.jpg', { action: 'change', edits: [{ ...cat, kind: 'remove' }] })
  const { generateContentRaw } = await import('./gemini'), before = vi.mocked(generateContentRaw).mock.calls.length
  const now = (await run(r.picture, { action: 'objects', layer: r.layers[0].id })).objects!
  expect(now.map((o) => o.label)).toEqual(['Dog', 'Logo'])
  expect(now[0].box.map((v) => Math.round(v * 100))).toEqual([70, 60, 90, 80])
  const moved = await run(r.picture, { action: 'change', layer: r.layers[0].id, edits: [{ ...dog, kind: 'move', to: [0.1, 0.6, 0.3, 0.8] }] })
  expect((await run(r.picture, { action: 'objects', layer: moved.layers[0].id })).objects!.find((o) => o.label === 'Dog')!.box.map((v) => Math.round(v * 100))).toEqual([10, 60, 30, 80])
  expect(vi.mocked(generateContentRaw).mock.calls.length).toBe(before)
})

it('steps in different places run at once and both stay; one that touches another waits for it', async () => {
  const first = await run('b.jpg', { action: 'change', edits: [{ label: 'Cup', box: [0.45, 0.45, 0.5, 0.5], kind: 'prompt', text: 'blue' }] }), layer = first.layers[0].id
  asked.length = 0; hold = true
  const a = run(first.picture, { action: 'change', layer, edits: [{ ...cat, kind: 'prompt', text: 'one' }] }), b = run(first.picture, { action: 'change', layer, edits: [{ ...dog, kind: 'prompt', text: 'two' }] })
  const c = run(first.picture, { action: 'change', layer, edits: [{ ...cat, kind: 'prompt', text: 'three' }] })
  await until(() => asked.length === 2)
  await new Promise((ok) => setTimeout(ok, 150))
  expect(asked.map((x) => /one|two|three/.exec(x.prompt)![0]).sort()).toEqual(['one', 'two'])
  // the second one is ready first
  asked.find((x) => x.prompt.includes('two'))!.go(); await b
  asked.find((x) => x.prompt.includes('one'))!.go(); await a
  expect([await pixel(first.picture, 200, 160), await pixel(first.picture, 800, 560)].map(([r]) => r > 120)).toEqual([true, true])
  await until(() => asked.length === 3); asked[2].go()
  const r = await c
  expect(r.versions!.length).toBe(5)
})

it('a step that was stopped saves nothing', async () => {
  const first = await run('c.jpg', { action: 'change', edits: [{ ...cat, kind: 'remove' }] }), job: { stopped?: boolean } = {}
  asked.length = 0; hold = true
  const p = stepNow.run(job, () => run(first.picture, { action: 'change', layer: first.layers[0].id, edits: [{ ...dog, kind: 'remove' }] })).then(() => 'saved', (e) => (e as Error).message)
  await until(() => asked.length === 1)
  job.stopped = true; asked[0].go()
  expect(await p).toBe('Stopped')
  expect((await run(first.picture, { action: 'state' })).versions!.length).toBe(first.versions!.length)
})

it('another camera is for the scene: a logo that lies on the picture stays, on top and untouched', async () => {
  await sharp({ create: { width: 100, height: 60, channels: 4, background: { r: 250, g: 250, b: 250, alpha: 1 } } }).png().toFile(join(DIR, 'logo.png'))
  let r = await run('d.jpg', { action: 'image', file: 'logo.png' })
  r = await run(r.picture, { action: 'set', layers: r.layers.map((l) => (l.name === 'logo' ? { ...l, left: 20, top: 20, graphic: true } : l)) })
  const logo = r.layers.find((l) => l.name === 'logo')!
  r = await run(r.picture, { action: 'shot', shot: 'out' })
  expect(r.layers.map((l) => l.name)).toEqual(['Background', 'logo'])
  expect(r.layers[1].file).toBe(logo.file)
  expect((await pixel(r.picture, 60, 45))[1]).toBeGreaterThan(240)
  expect((await pixel(r.picture, 500, 500))[1]).toBeLessThan(20)
})

it('several things become layers in one go, with their own pixels, before anything is painted; then what is behind them is, without a version of its own', async () => {
  await sharp({ create: { width: W, height: H, channels: 3, background: { r: 40, g: 80, b: 120 } } }).composite([{ input: { create: { width: 200, height: 160, channels: 3, background: { r: 250, g: 240, b: 10 } } }, left: 100, top: 80 }]).jpeg({ quality: 100 }).toFile(join(DIR, 'e.jpg'))
  await run('e.jpg', { action: 'objects' })
  const png = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } } }).png().toBuffer(), masks = [await png(200, 160), await png(200, 160)]
  hold = true
  let r = await run('e.jpg', { action: 'lift', layer: '1', at: [cat.box, dog.box], things: [{ ...cat, bytes: masks[0].length }, { ...dog, bytes: masks[1].length }], pixels: { rgba: Buffer.concat(masks) } })
  // nobody was asked, one version, the first thing in front
  expect(asked.length).toBe(0)
  expect(r.layers.map((l) => [l.name, l.left, l.top, l.width, l.height, !!l.hole])).toEqual([['Background', 0, 0, W, H, false], ['Dog', 700, 480, 200, 160, true], ['Cat', 100, 80, 200, 160, true]])
  expect(r.versions!.map((v) => v.note)).toEqual(['Original', 'Cat, Dog on layers'])
  expect((await pixel(r.layers[2].file, 100, 80))[0]).toBeGreaterThan(240)
  expect((await run(r.picture, { action: 'objects', layer: '1' })).objects!.map((o) => o.label)).toEqual(['Logo'])
  // a hand moves one of them while the painting goes on; both stay
  const ids = r.layers.filter((l) => l.hole).map((l) => l.id!), behind = run(r.picture, { action: 'heal', layers: ids, at: [cat.box, dog.box] })
  await until(() => asked.length > 0); hold = false; asked.forEach((a) => a.go())
  const h = await behind
  expect(h.layers.map((l) => [l.name, !!l.hole])).toEqual([['Background', false], ['Dog', false], ['Cat', false]])
  expect(h.layers[0].file).not.toBe(r.layers[0].file)
  expect(h.versions!.map((v) => v.note)).toEqual(['Original', 'Cat, Dog on layers'])
  expect(h.versions![1].layers!.some((l) => l.hole)).toBe(false)
  r = await run(h.picture, { action: 'restore', version: h.versions![1].id })
  expect(r.layers[0].file).toBe(h.layers[0].file)
})

it('Camera Raw on a lifted layer does not wait for the painting behind it, and neither undoes the other', async () => {
  await sharp({ create: { width: W, height: H, channels: 3, background: { r: 40, g: 80, b: 120 } } }).jpeg({ quality: 100 }).toFile(join(DIR, 'f.jpg'))
  await run('f.jpg', { action: 'objects' })
  const mask = await sharp({ create: { width: 200, height: 160, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } } }).png().toBuffer()
  const r = await run('f.jpg', { action: 'lift', layer: '1', at: [cat.box], things: [{ ...cat, bytes: mask.length }], pixels: { rgba: mask } }), lifted = r.layers.find((l) => l.hole)!
  asked.length = 0; hold = true
  const behind = run(r.picture, { action: 'heal', layers: [lifted.id!], at: [cat.box], ground: '1' })
  await until(() => asked.length > 0)
  // the painting is still at Nano Banana's: Camera Raw's save goes through meanwhile
  const px = { w: lifted.width!, h: lifted.height!, left: lifted.left!, top: lifted.top!, rgba: Buffer.alloc(lifted.width! * lifted.height! * 4, 255) }
  const developed = await run(r.picture, { action: 'develop', layer: lifted.id!, pixels: px })
  expect(asked.length).toBe(1)
  asked[0].go()
  const healed = await behind
  expect(healed.layers.find((l) => l.id === lifted.id)!.file).toBe(developed.layers.find((l) => l.id === lifted.id)!.file)
  expect(healed.layers[0].file).not.toBe(r.layers[0].file)
})
