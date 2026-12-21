/**
 * Where a change touches the picture: told by the server, which lets steps in different places run at once (lib/layers.ts),
 * and by the editor in the browser, which sends them at once.
 */
/** A place in the picture: left, top, right, bottom, each 0–1 of the picture. */
export type Box = [number, number, number, number]

/** One change to one thing. Without a `label` the box is an area drawn by hand: the text says what is there. */
export interface EditStep {
  label?: string
  box: Box
  kind: 'prompt' | 'color' | 'remove' | 'move'
  /** prompt: what should happen · color: "#rrggbb". */
  text?: string
  /** move: where it goes, as large as this box; `angle` turns it clockwise, in degrees. */
  to?: Box
  angle?: number
  /** Its real outline, closed lines of [x, y] 0–1 of the picture: a new colour and an area selected by hand stay inside it. */
  outline?: [number, number][][]
}

export const clampBox = (b: Box): Box => [Math.max(0, Math.min(b[0], b[2])), Math.max(0, Math.min(b[1], b[3])), Math.min(1, Math.max(b[0], b[2])), Math.min(1, Math.max(b[1], b[3]))]

/** Where an edit may touch the picture: a thing's box with room around it, a drawn area nearly as drawn. */
export function places(e: EditStep): Box[] {
  const grow = (b: Box, by: number): Box => { const w = (b[2] - b[0]) * by + 0.004, h = (b[3] - b[1]) * by + 0.004; return clampBox([b[0] - w, b[1] - h, b[2] + w, b[3] + h]) }
  const own = grow(clampBox(e.box), e.label ? (e.kind === 'prompt' ? 0.16 : 0.08) : 0.05)
  return e.kind === 'move' && e.to ? [own, grow(clampBox(e.to), 0.12)] : [own]
}

/** The places as a step is asked for with them; none: it may touch everything. */
export const placesOf = (a: { action: string; edits?: EditStep[]; prompt?: string; at?: Box[] }): Box[] | undefined => (a.action === 'change' && a.edits?.length && !a.prompt ? touched(a.edits) : a.action === 'heal' || a.action === 'lift' ? a.at : undefined)
/** The layers a step writes, when it writes only some: steps that write different layers never wait for each other (the
 *  painting behind a lifted thing writes the ground, Camera Raw the layer it develops). None: it may write any. */
export const writesOf = (a: { action: string; layer?: string; ground?: string; edits?: EditStep[]; prompt?: string }): string[] | undefined =>
  a.action === 'heal' && a.ground ? [a.ground] : a.action === 'develop' && a.layer ? [a.layer] : a.action === 'change' && a.layer && a.edits?.length && !a.prompt ? [a.layer] : undefined
/** Must the later step wait for the earlier one? */
export const waitsFor = (a: { at?: Box[]; writes?: string[] }, b: { at?: Box[]; writes?: string[] }): boolean =>
  a.writes && b.writes && !a.writes.some((x) => b.writes!.includes(x)) ? false : !a.at || !b.at || meet(a.at, b.at)
/** Everything these changes may touch. */
export const touched = (edits: EditStep[]): Box[] => edits.flatMap(places)

/** Is it the same thing, found twice? By what it is called and where it lies: an outline can be shorter than the box it was
 *  found in (a foot under the table), so they have to cover each other for the most part, not to the corner. */
export const alike = (a: { label: string; box: Box }, b: { label: string; box: Box }): boolean => {
  const size = (x: Box) => Math.max(0, x[2] - x[0]) * Math.max(0, x[3] - x[1]), both = size([Math.max(a.box[0], b.box[0]), Math.max(a.box[1], b.box[1]), Math.min(a.box[2], b.box[2]), Math.min(a.box[3], b.box[3])])
  return a.label.toLowerCase() === b.label.toLowerCase() && both > 0.5 * (size(a.box) + size(b.box) - both)
}
/** Do two lots of places touch? */
export const meet = (a: Box[], b: Box[]) => a.some((p) => b.some((q) => p[0] < q[2] && q[0] < p[2] && p[1] < q[3] && q[1] < p[3]))
