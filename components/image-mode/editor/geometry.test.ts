import { describe, expect, it } from 'vitest'
import type { LayerState } from '@/lib/types'
import { around, carried, contour, corners, duplicated, grouped, movedTo, normal, ordered, removed, resized, rowsOf, snapped, spun, through, ungrouped, within, type Placed } from './geometry'

const box: Placed = { left: 100, top: 100, width: 200, height: 100 }
const near = (a: { x: number; y: number }, b: { x: number; y: number }) => { expect(a.x).toBeCloseTo(b.x, 4); expect(a.y).toBeCloseTo(b.y, 4) }
const L = (id: string, parent?: string, kind?: 'group'): LayerState => ({ id, name: id, file: kind ? '' : `${id}.png`, kind, parent, left: 0, top: 0, width: 10, height: 10 })
const names = (ls: LayerState[] | null) => ls?.map((l) => (l.parent ? `${l.parent}/${l.id}` : l.id))

describe('a box and its handles', () => {
  it('keeps its proportions at a corner, the other corner stays; ⇧ lets go, ⌥ keeps the middle', () => {
    expect(resized(box, 'se', 100, 0)).toMatchObject({ left: 100, top: 100, width: 300, height: 150 })
    expect(resized(box, 'nw', -100, 0)).toMatchObject({ left: 0, top: 50, width: 300, height: 150 })
    expect(resized(box, 'se', 50, 10, { free: true })).toMatchObject({ left: 100, top: 100, width: 250, height: 110 })
    expect(resized(box, 'e', 50, 10, { centred: true })).toMatchObject({ left: 50, top: 100, width: 300, height: 100 })
  })
  it('a turned box is resized along its own sides, and the corner across stays put', () => {
    const t = { ...box, angle: 30 }, r = resized(t, 'se', 40, 60, { free: true })
    near(corners(r)[0], corners(t)[0])
    const e = resized(t, 'e', 40, 60)
    expect(e.height).toBeCloseTo(100)
    near(corners(e)[0], corners(t)[0]); near(corners(e)[3], corners(t)[3])
  })
  it('never turns inside out', () => { const r = resized(box, 'se', -500, -500); expect(r.width).toBeGreaterThan(0); expect(r.height).toBeGreaterThan(0) })
  it('turns together about a point, and reads a point in a turned, mirrored box', () => {
    const [p] = spun([box], { x: 0, y: 0 }, 90)
    expect([p.left, p.top, p.angle].map(Math.round)).toEqual([-250, 150, 90])
    expect(around([p])).toMatchObject({ width: expect.closeTo(100, 4), height: expect.closeTo(200, 4) })
    near(within({ ...box, angle: 90 }, { x: 200, y: 150 }), { x: 0.5, y: 0.5 })
    near(within({ ...box, angle: 90 }, { x: 200, y: 50 }), { x: 0, y: 0.5 })
    near(within({ ...box, flipX: true }, { x: 100, y: 100 }), { x: 1, y: 0 })
    expect([normal(370), normal(-190), normal(180), normal(-180)]).toEqual([10, 170, 180, 180])
  })
  it('the point of a layer under the pointer in the space the layers are pulled apart in', () => {
    // as CSS does it: rotateX(x) rotateY(y) on the point, then the perspective
    const seenAt = (q: { x: number; y: number }, d: number, t: { x: number; y: number }, far: number) => {
      const r = Math.PI / 180, b = t.y * r, a = t.x * r, x1 = q.x * Math.cos(b) + d * Math.sin(b), z1 = -q.x * Math.sin(b) + d * Math.cos(b), y2 = q.y * Math.cos(a) - z1 * Math.sin(a), z2 = q.y * Math.sin(a) + z1 * Math.cos(a), k = far / (far - z2)
      return { x: x1 * k, y: y2 * k }
    }
    for (const t of [{ x: 0, y: 0 }, { x: -12, y: 30 }, { x: 40, y: -55 }]) for (const d of [-150, 0, 90]) near(through(seenAt({ x: 120, y: -70 }, d, t, 1700), 1700, t, d)!, { x: 120, y: -70 })
  })
  it('several are resized as one', () => {
    const r = carried([box, { left: 300, top: 100, width: 100, height: 100 }], { left: 100, top: 100, width: 300, height: 100 }, { left: 100, top: 100, width: 600, height: 200 })
    expect(r).toMatchObject([{ left: 100, top: 100, width: 400, height: 200 }, { left: 500, top: 100, width: 200, height: 200 }])
  })
  it('lines up with the nearest edge or middle, and only within reach', () => {
    const s = snapped({ left: 97, top: 300, width: 50, height: 50 }, [{ left: 0, top: 0, width: 1000, height: 600 }, box], 5)
    expect(s).toMatchObject({ dx: 3, dy: 0 })
    expect(s.guides).toContainEqual({ x: 100 })
    expect(snapped({ left: 60, top: 433, width: 31, height: 31 }, [box], 5)).toEqual({ dx: 0, dy: 0, guides: [] })
  })
})

describe('the layer tree', () => {
  const tree = [L('1'), L('2'), L('g', undefined, 'group'), L('3', 'g'), L('4', 'g'), L('5')]
  it('shows the top one first, groups with what is in them', () => {
    expect(rowsOf(tree, new Set()).map((r) => `${r.depth}${r.l.id}`)).toEqual(['05', '0g', '14', '13', '02', '01'])
    expect(rowsOf(tree, new Set(['g'])).map((r) => r.l.id)).toEqual(['5', 'g', '2', '1'])
  })
  it('moves layers above, below and into others, several at once, never into themselves', () => {
    expect(names(movedTo(tree, ['5'], 'g', 'in'))).toEqual(['1', '2', 'g', 'g/3', 'g/4', 'g/5'])
    expect(names(movedTo(tree, ['1', '5'], '3', 'above'))).toEqual(['2', 'g', 'g/3', 'g/1', 'g/5', 'g/4'])
    expect(names(movedTo(tree, ['g'], '1', 'below'))).toEqual(['g', 'g/3', 'g/4', '1', '2', '5'])
    expect(movedTo(tree, ['g'], '3', 'above')).toBeNull()
    expect(movedTo(tree, ['2'], '1', 'above')).toBeNull()
  })
  it('steps up and down among its neighbours, over whole groups', () => {
    expect(names(ordered(tree, '2', 'up'))).toEqual(['1', 'g', 'g/3', 'g/4', '2', '5'])
    expect(names(ordered(tree, '5', 'bottom'))).toEqual(['5', '1', '2', 'g', 'g/3', 'g/4'])
    expect(ordered(tree, '5', 'up')).toBeNull()
  })
  it('groups, ungroups, duplicates and deletes', () => {
    const g = grouped(tree, ['1', '4', '3'])!
    expect(names(g.layers)).toEqual(['2', 'g', `g/${g.id}`, `${g.id}/1`, `${g.id}/3`, `${g.id}/4`, '5'])
    expect(names(ungrouped(tree, 'g'))).toEqual(['1', '2', '3', '4', '5'])
    const d = duplicated(tree, ['g'])
    expect(names(d.layers)).toEqual(['1', '2', 'g', 'g/3', 'g/4', '6', '6/7', '6/8', '5'])
    expect(d.layers[5].name).toBe('g copy')
    expect(names(removed(tree, ['g', '1']))).toEqual(['2', '5'])
  })
})

it('a mask has its outline, holes too, specks not', () => {
  const m = new Uint8Array(40 * 40)
  for (let y = 5; y < 30; y++) for (let x = 5; x < 35; x++) m[y * 40 + x] = x > 12 && x < 24 && y > 12 && y < 22 ? 0 : 255
  m[38 * 40 + 38] = 255
  const lines = contour(m, 40, 40)
  expect(lines.length).toBe(2)
  const xs = lines[0].map((p) => p[0] * 40)
  expect(Math.min(...xs)).toBeCloseTo(5, 0); expect(Math.max(...xs)).toBeCloseTo(35, 0)
  expect(lines[0].length).toBeLessThan(40)
})
