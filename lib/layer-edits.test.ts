import { describe, expect, it } from 'vitest'
import { lightInWords, settle, shadowOf, cleanAgainst, toPhoto, type Lifted } from './layer-edits'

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

it('FIT IN keeps the shadow of a thing as darkness, and nothing the model redrew elsewhere', async () => {
  const W = 600, H = 400, N = W * H, scene = Buffer.alloc(N * 4, 255), made = Buffer.alloc(N * 4, 255), own = Buffer.alloc(N)
  const man = (x: number, y: number) => x >= 250 && x < 350 && y >= 100 && y < 300, shadow = (x: number, y: number) => x >= 240 && x < 420 && y >= 298 && y < 340
  // what the model does to rock and cloth: patches far off, and a speckle right beside the thing, as light as dark
  const patch = (x: number, y: number) => Math.hypot(x - 90, y - 90) < 30, speckle = (x: number, y: number) => x > 352 && x < 420 && y > 120 && y < 260
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x
    if (man(x, y)) own[i] = 255
    for (let c = 0; c < 3; c++) { scene[i * 4 + c] = 120; made[i * 4 + c] = man(x, y) ? 230 : shadow(x, y) ? 60 : patch(x, y) ? 40 : speckle(x, y) ? ((x + y) % 2 ? 150 : 90) : 121 }
  }
  const d = await shadowOf(scene, made, own, W, H), at = (x: number, y: number) => d[y * W + x]
  expect(at(380, 320)).toBeGreaterThan(90); expect(at(300, 320)).toBeGreaterThan(90)
  expect([at(90, 90), at(390, 190), at(30, 350)].map((v) => v < 8)).toEqual([true, true, true])
})

it('FIT IN gives a pot in front of the thing back to the scene, to the pixel, though the model drew it a little elsewhere', async () => {
  const W = 400, H = 300, N = W * H, scene = Buffer.alloc(N * 4, 255), made = Buffer.alloc(N * 4, 255), alpha = Buffer.alloc(N)
  const pot = (x: number, y: number) => Math.hypot(x - 200, y - 150) < 30, man = (x: number, y: number) => x >= 60 && x < 340 && y >= 30 && y < 270
  // what is known to be hidden comes in rough steps, larger than the pot
  const rough = (x: number, y: number) => Math.abs(x - 200) < 36 && Math.abs(y - 150) < 36, whole = Buffer.alloc(N)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, gold = [190, 140, 50], rock = [120, 60, 50], robe = [225, 220, 225]
    ;(pot(x, y) ? gold : rock).forEach((v, c) => { scene[i * 4 + c] = v })
    ;(pot(x - 1, y) ? gold : man(x, y) ? robe : rock).forEach((v, c) => { made[i * 4 + c] = v + 3 })
    whole[i] = man(x, y) ? 255 : 0; alpha[i] = man(x, y) && !rough(x, y) ? 255 : 0
  }
  await cleanAgainst(Buffer.from(made), alpha, { at: { left: 0, top: 0, width: W, height: H }, alpha: whole } as Lifted, scene, made, W, H)
  const at = (x: number, y: number) => alpha[y * W + x]
  expect([at(200, 150), at(200, 124), at(176, 150)].map((v) => v < 20)).toEqual([true, true, true])
  expect([at(232, 118), at(168, 182), at(100, 100), at(200, 112)].map((v) => v > 235)).toEqual([true, true, true, true])
})

describe('a layer keeps the photo\'s colours (toPhoto)', () => {
  it('a robe drawn pale lilac is purple again; what something before it hides and the drawn hidden part do not count', () => {
    const W = 300, H = 200, w = 200, h = 160, at = { left: 50, top: 20, width: w, height: h }, photo = Buffer.alloc(W * H * 4, 255), rgba = Buffer.alloc(w * h * 4, 0), alpha = Buffer.alloc(w * h, 255), cover = Buffer.alloc(W * H)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, o = ((y + at.top) * W + x + at.left) * 4, shade = 0.6 + 0.4 * (x / w), behindSofa = y >= 130
      const purple = [82 * shade, 28 * shade, 184 * shade]
      // the photo: the robe, and where the sofa stands before it, the sofa; the model: the robe paler, and whole
      for (let c = 0; c < 3; c++) { photo[o + c] = Math.round(behindSofa ? [170, 30, 40][c] : purple[c]); rgba[i * 4 + c] = Math.round(purple[c] * 0.55 + 110) }
      rgba[i * 4 + 3] = 255
      if (x < 40) cover[(y + at.top) * W + x + at.left] = 255 // a thing in front of it: there the photo shows that thing
      if (x < 40) for (let c = 0; c < 3; c++) photo[o + c] = [20, 20, 20][c]
    }
    const g = { thing: { label: 'Man', box: [0, 0, 1, 1] }, at, alpha, rgba, tuned: rgba } as unknown as Lifted
    toPhoto(g, photo, W, cover)
    const px = (x: number, y: number) => [0, 1, 2].map((c) => rgba[(y * w + x) * 4 + c])
    const want = (x: number) => [82, 28, 184].map((v) => v * (0.6 + 0.4 * (x / w)))
    for (const x of [60, 120, 190]) px(x, 60).forEach((v, c) => expect(Math.abs(v - want(x)[c])).toBeLessThan(4))
  })
})
