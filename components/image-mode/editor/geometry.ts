/** Boxes, turns, snapping and the layer tree of the picture editor: plain functions, tested in geometry.test.ts. */
import type { LayerState } from '@/lib/types'

export interface Rect { left: number; top: number; width: number; height: number }
/** A rectangle turned clockwise about its middle, in degrees. */
export interface Placed extends Rect { angle?: number }
export interface Point { x: number; y: number }

const rad = (d = 0) => (d * Math.PI) / 180
export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
export const middle = (r: Rect): Point => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 })
/** A vector as the turned rectangle sees it. */
const unturned = (x: number, y: number, angle?: number): Point => { const c = Math.cos(rad(angle)), s = Math.sin(rad(angle)); return { x: x * c + y * s, y: -x * s + y * c } }
const turnedBy = (x: number, y: number, angle?: number): Point => { const c = Math.cos(rad(angle)), s = Math.sin(rad(angle)); return { x: x * c - y * s, y: x * s + y * c } }

export const corners = (p: Placed): Point[] => {
  const m = middle(p)
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => { const v = turnedBy((a * p.width) / 2, (b * p.height) / 2, p.angle); return { x: m.x + v.x, y: m.y + v.y } })
}
/** The upright box around some turned ones. */
export function around(ps: Placed[]): Rect {
  const c = ps.flatMap(corners), left = Math.min(...c.map((p) => p.x)), top = Math.min(...c.map((p) => p.y))
  return { left, top, width: Math.max(...c.map((p) => p.x)) - left, height: Math.max(...c.map((p) => p.y)) - top }
}
/** A point of the picture in a layer's own box, 0–1 from its left and top, mirrored layers read as they are stored. */
export function within(p: Placed & { flipX?: boolean; flipY?: boolean }, at: Point): Point {
  const m = middle(p), v = unturned(at.x - m.x, at.y - m.y, p.angle), x = v.x / p.width + 0.5, y = v.y / p.height + 0.5
  return { x: p.flipX ? 1 - x : x, y: p.flipY ? 1 - y : y }
}

/**
 * A box whose handle `how` ('nw', 'e', …) was dragged by dx, dy. The other side stays where it is (`centred`: the middle
 * does); a corner keeps the proportions unless `free`.
 */
export function resized<T extends Placed>(r: T, how: string, dx: number, dy: number, o: { free?: boolean; centred?: boolean } = {}): T {
  const d = unturned(dx, dy, r.angle), k = o.centred ? 2 : 1, sx = how.includes('e') ? 1 : how.includes('w') ? -1 : 0, sy = how.includes('s') ? 1 : how.includes('n') ? -1 : 0
  let w = r.width + sx * d.x * k, h = r.height + sy * d.y * k
  if (sx && sy && !o.free) { const f = Math.max(w / r.width, h / r.height, 1 / Math.max(r.width, r.height)); w = r.width * f; h = r.height * f }
  w = Math.max(1, w); h = Math.max(1, h)
  const m = middle(r), shift = o.centred ? { x: 0, y: 0 } : turnedBy((sx * (w - r.width)) / 2, (sy * (h - r.height)) / 2, r.angle)
  return { ...r, width: w, height: h, left: m.x + shift.x - w / 2, top: m.y + shift.y - h / 2 }
}
/** Boxes that were in `from`, now in `to` (turned ones keep their proportions). */
export function carried<T extends Placed>(ps: T[], from: Rect, to: Rect): T[] {
  const kx = to.width / from.width, ky = to.height / from.height
  return ps.map((p) => {
    const m = middle(p), x = to.left + (m.x - from.left) * kx, y = to.top + (m.y - from.top) * ky
    const a = Math.abs(((p.angle || 0) % 180 + 180) % 180), side = a === 90, even = p.angle && a && !side ? Math.sqrt(kx * ky) : 0
    const w = p.width * (even || (side ? ky : kx)), h = p.height * (even || (side ? kx : ky))
    return { ...p, width: w, height: h, left: x - w / 2, top: y - h / 2 }
  })
}
/** Boxes turned together about a point. */
export function spun<T extends Placed>(ps: T[], about: Point, by: number): T[] {
  return ps.map((p) => {
    const m = middle(p), v = turnedBy(m.x - about.x, m.y - about.y, by), a = normal((p.angle || 0) + by)
    return { ...p, left: about.x + v.x - p.width / 2, top: about.y + v.y - p.height / 2, angle: a || undefined }
  })
}
/** −180 … 180, to a tenth. */
export const normal = (a: number) => { const n = Math.round((((a + 180) % 360 + 360) % 360 - 180) * 10) / 10; return n === -180 ? 180 : n }

/**
 * A point of the screen (from the middle of a space turned by CSS `rotateX(x) rotateY(y)` and seen from `far`) on the
 * plane at depth `at` in that space: where the eye's ray meets it.
 */
export function through(p: Point, far: number, turn: { x: number; y: number }, at: number): Point | null {
  const a = rad(-turn.x), b = rad(-turn.y)
  const back = (x: number, y: number, d: number) => { const y1 = y * Math.cos(a) - d * Math.sin(a), d1 = y * Math.sin(a) + d * Math.cos(a); return { x: x * Math.cos(b) + d1 * Math.sin(b), y: y1, d: -x * Math.sin(b) + d1 * Math.cos(b) } }
  const eye = back(0, 0, far), way = back(p.x, p.y, -far)
  if (Math.abs(way.d) < 1e-6) return null
  const t = (at - eye.d) / way.d
  return t > 0 ? { x: eye.x + t * way.x, y: eye.y + t * way.y } : null
}

export interface Guide { x?: number; y?: number }
/** How far a moved box is from lining up with the picture or another box (edges and middles), and the lines to draw. */
export function snapped(b: Rect, others: Rect[], reach: number): { dx: number; dy: number; guides: Guide[] } {
  const best = (mine: number[], theirs: number[]) => {
    let d = reach, at: number | null = null
    for (const m of mine) for (const t of theirs) if (Math.abs(t - m) < Math.abs(d) || (at === null && Math.abs(t - m) <= reach)) { d = t - m; at = t }
    return at === null ? null : { d, at }
  }
  const xs = (r: Rect) => [r.left, r.left + r.width / 2, r.left + r.width], ys = (r: Rect) => [r.top, r.top + r.height / 2, r.top + r.height]
  const x = best(xs(b), others.flatMap(xs)), y = best(ys(b), others.flatMap(ys))
  return { dx: x?.d || 0, dy: y?.d || 0, guides: [...(x ? [{ x: x.at }] : []), ...(y ? [{ y: y.at }] : [])] }
}

// ── the layer tree: one list, bottom to top; a group stands right below what lies in it ──

export const isIn = (layers: LayerState[], l: LayerState, id: string): boolean => { for (let p = l.parent; p; p = layers.find((x) => x.id === p)?.parent) if (p === id) return true; return false }
/** Layers with everything in them, in their order. */
export const blockOf = (layers: LayerState[], ids: string[]): LayerState[] => layers.filter((l) => ids.some((id) => l.id === id || isIn(layers, l, id)))
/** The picked ones that don't already lie in another picked one. */
export const roots = (layers: LayerState[], ids: string[]): string[] => ids.filter((id) => { const l = layers.find((x) => x.id === id); return !!l && !ids.some((o) => o !== id && isIn(layers, l, o)) })
/** What has pixels among them. */
export const leaves = (layers: LayerState[], ids: string[]): LayerState[] => blockOf(layers, ids).filter((l) => l.kind !== 'group')
export const newId = (layers: LayerState[]) => 1 + Math.max(0, ...layers.map((l) => Number(l.id) || 0))

/** Whether a layer shows, and how strongly, with the groups it is in. */
export function seen(layers: LayerState[], l: LayerState): { on: boolean; locked: boolean; opacity: number } {
  let on = !l.hidden, locked = !!l.locked, opacity = l.opacity ?? 1
  for (let p = l.parent; p; ) { const g = layers.find((x) => x.id === p); if (!g) break; on &&= !g.hidden; locked ||= !!g.locked; opacity *= g.opacity ?? 1; p = g.parent }
  return { on, locked, opacity }
}

/** `ids` above, below or inside `over`. Null when that changes nothing or can't be. */
export function movedTo(layers: LayerState[], ids: string[], over: string, where: 'above' | 'below' | 'in'): LayerState[] | null {
  const top = roots(layers, ids), mine = blockOf(layers, top)
  if (!mine.length || mine.some((l) => l.id === over)) return null
  const rest = layers.filter((l) => !mine.includes(l)), target = rest.find((l) => l.id === over)
  if (!target) return null
  const parent = where === 'in' ? over : target.parent, block = blockOf(rest, [over])
  const at = where === 'below' ? rest.indexOf(target) : rest.indexOf(block[block.length - 1]) + 1
  const next = [...rest.slice(0, at), ...mine.map((l) => (top.includes(l.id!) ? { ...l, parent } : l)), ...rest.slice(at)]
  return next.every((l, i) => l.id === layers[i].id && l.parent === layers[i].parent) ? null : next
}
/** One step up or down among its neighbours, or to the end. */
export function ordered(layers: LayerState[], id: string, to: 'up' | 'down' | 'top' | 'bottom'): LayerState[] | null {
  const me = layers.find((l) => l.id === id)
  if (!me) return null
  const row = layers.filter((l) => l.parent === me.parent), i = row.indexOf(me)
  const over = to === 'up' ? row[i + 1] : to === 'down' ? row[i - 1] : to === 'top' ? row[row.length - 1] : row[0]
  return over && over !== me ? movedTo(layers, [id], over.id!, to === 'up' || to === 'top' ? 'above' : 'below') : null
}
export function grouped(layers: LayerState[], ids: string[], name = 'Group'): { layers: LayerState[]; id: string } | null {
  const top = roots(layers, ids)
  if (!top.length) return null
  const id = String(newId(layers)), last = layers.filter((l) => top.includes(l.id!)).pop()!, mine = blockOf(layers, top)
  const group: LayerState = { id, name, kind: 'group', file: '', parent: last.parent }
  const end = layers.indexOf(blockOf(layers, [last.id!]).pop()!)
  const keep = (part: LayerState[]) => part.filter((l) => !mine.includes(l))
  return { id, layers: [...keep(layers.slice(0, end + 1)), group, ...mine.map((l) => (top.includes(l.id!) ? { ...l, parent: id } : l)), ...keep(layers.slice(end + 1))] }
}
export const ungrouped = (layers: LayerState[], id: string): LayerState[] => { const g = layers.find((l) => l.id === id); return layers.filter((l) => l.id !== id).map((l) => (l.parent === id ? { ...l, parent: g?.parent, ...(g?.hidden ? { hidden: true } : {}) } : l)) }
export function duplicated(layers: LayerState[], ids: string[]): { layers: LayerState[]; ids: string[] } {
  let next = layers, n = newId(layers)
  const made: string[] = []
  for (const id of roots(layers, ids)) {
    const block = blockOf(next, [id]), as = new Map(block.map((b) => [b.id!, String(n++)]))
    const copies = block.map((b) => ({ ...b, id: as.get(b.id!)!, parent: b.parent && as.has(b.parent) ? as.get(b.parent) : b.parent, web: undefined, name: b.id === id ? `${b.name.replace(/ copy( \d+)?$/, '')} copy`.slice(0, 60) : b.name }))
    const at = next.indexOf(block[block.length - 1]) + 1
    next = [...next.slice(0, at), ...copies, ...next.slice(at)]
    made.push(as.get(id)!)
  }
  return { layers: next, ids: made }
}
export const removed = (layers: LayerState[], ids: string[]): LayerState[] => { const gone = blockOf(layers, ids); return layers.filter((l) => !gone.includes(l)) }

export interface Row { l: LayerState; depth: number }
/** The panel's rows: the top layer first, what lies in a group under it. */
export function rowsOf(layers: LayerState[], closed: Set<string>): Row[] {
  const rows: Row[] = [], walk = (parent: string | undefined, depth: number) => { for (const l of layers.filter((x) => x.parent === parent).reverse()) { rows.push({ l, depth }); if (l.kind === 'group' && !closed.has(l.id!)) walk(l.id, depth + 1) } }
  walk(undefined, 0)
  return rows
}

// ── outlines ────────────────────────────────────────────────────────────────

/** The closed lines around what is solid in a small mask, 0–1 of its width and height. Specks are left out. */
export function contour(mask: Uint8Array | Uint8ClampedArray, w: number, h: number, least = 100): [number, number][][] {
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] >= least
  // every edge between in and out once, the inside on its right; then joined end to end
  const next = new Map<number, number[]>(), key = (x: number, y: number) => y * (w + 1) + x
  const add = (a: number, b: number) => { const l = next.get(a); if (l) l.push(b); else next.set(a, [b]) }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!on(x, y)) continue
    if (!on(x, y - 1)) add(key(x, y), key(x + 1, y))
    if (!on(x + 1, y)) add(key(x + 1, y), key(x + 1, y + 1))
    if (!on(x, y + 1)) add(key(x + 1, y + 1), key(x, y + 1))
    if (!on(x - 1, y)) add(key(x, y + 1), key(x, y))
  }
  const lines: [number, number][][] = []
  for (const start of next.keys()) {
    while (next.get(start)?.length) {
      const line: [number, number][] = []
      for (let at = start; ; ) { const to = next.get(at)?.pop(); if (to === undefined) break; line.push([at % (w + 1), Math.floor(at / (w + 1))]); at = to; if (at === start) break }
      if (line.length > 14) lines.push(smooth(line).map(([x, y]) => [x / w, y / h]))
    }
  }
  // what is tiny beside the thing itself is a speck of its mask, not a part of its outline
  const size = (l: [number, number][]) => Math.abs(l.reduce((s, [x, y], i) => { const [a, b] = l[(i + 1) % l.length]; return s + x * b - a * y }, 0)), most = Math.max(0, ...lines.map(size))
  return lines.filter((l) => size(l) > most * 0.006)
}
/** The staircase of pixels as the line a hand would draw: its middles, then only the points that bend it. */
function smooth(line: [number, number][]): [number, number][] {
  const mid = line.map(([x, y], i) => { const [a, b] = line[(i + 1) % line.length]; return [(x + a) / 2, (y + b) / 2] as [number, number] })
  const soft = mid.map((_, i) => { let x = 0, y = 0; for (let k = -2; k <= 2; k++) { const p = mid[(i + k + mid.length) % mid.length]; x += p[0]; y += p[1] } return [x / 5, y / 5] as [number, number] })
  const keep = new Uint8Array(soft.length), far = soft.length >> 1
  keep[0] = keep[far] = 1
  const walk = (a: number, b: number) => {
    let worst = 0, at = -1
    const [ax, ay] = soft[a], [bx, by] = soft[b % soft.length], len = Math.hypot(bx - ax, by - ay) || 1
    for (let i = a + 1; i < b; i++) { const d = Math.abs((soft[i][0] - ax) * (by - ay) - (soft[i][1] - ay) * (bx - ax)) / len; if (d > worst) { worst = d; at = i } }
    if (worst > 0.35) { keep[at] = 1; walk(a, at); walk(at, b) }
  }
  walk(0, far); walk(far, soft.length)
  return soft.filter((_, i) => keep[i])
}
export const pathOf = (lines: [number, number][][], W = 1, H = 1) => lines.map((l) => `M${l.map(([x, y]) => `${+(x * W).toFixed(2)} ${+(y * H).toFixed(2)}`).join('L')}Z`).join('')
