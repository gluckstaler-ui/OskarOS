// ============================================================================
// lib/canvas/interact/pack.ts — a page's captured walks with every identical part stored once.
//
// A page's screens repeat almost everything (a lead opened in a kanban is the same board around another
// panel): sixty screens walked whole ran to 100 MB per width. Here every layer is one entry of a table —
// itself without id, its place relative to its parent, its children by their entries — so two walks share
// every subtree that looks alike. An entry's number also IS the subtree's look: two elements look the same
// exactly when their entries are the same (the capture and the builder compare looks by it).
// Pure data: used in the page (capture.ts) and in the worker.
// ============================================================================
export interface WalkRef { ref: number; x: number; y: number }
export interface Pack {
  nodes: [Record<string, any>, number[]][]
  images: Record<string, string>
  svgs: Record<string, unknown>
  runFonts: Record<string, unknown>
}

const r3 = (v: number) => Math.round(v * 1000) / 1000
const hash = (s: string) => { let a = 5381, b = 52711; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = ((a << 5) + a + c) >>> 0; b = ((b << 5) + b + (c ^ 0x5a)) >>> 0 } return a.toString(36) + b.toString(36) }

export class Packer {
  pack: Pack = { nodes: [], images: {}, svgs: {}, runFonts: {} }
  private index = new Map<string, number>()

  /** A layer tree into the table. `seen` gets every element's entry and place by its identity (pluginData.oskar.id). */
  put(root: any, svgs: Record<string, unknown> = {}, seen?: Map<string, WalkRef>): WalkRef {
    const visit = (n: any, px: number, py: number): number => {
      const b = n.absoluteBoundingBox
      const kids = (n.children || []).map((c: any) => visit(c, b ? b.x : px, b ? b.y : py))
      const { id: _id, children: _children, absoluteBoundingBox: _box, ...own } = n
      if (b) own.absoluteBoundingBox = { x: r3(b.x - px), y: r3(b.y - py), width: r3(b.width), height: r3(b.height) }
      const svg = n.pluginData?.oskar?.svg
      if (svg && svgs[svg] !== undefined) {
        // an SVG by its content: the walks number theirs each from 1
        const k = 'svg' + hash(JSON.stringify(svgs[svg]) + '|' + r3(b?.width || 0) + 'x' + r3(b?.height || 0))
        this.pack.svgs[k] = svgs[svg]
        own.pluginData = { ...own.pluginData, oskar: { ...own.pluginData.oskar, svg: k } }
      }
      const key = JSON.stringify(own) + kids.join(',')
      let i = this.index.get(key)
      if (i === undefined) {
        i = this.pack.nodes.length
        this.pack.nodes.push([own, kids])
        this.index.set(key, i)
      }
      const oid = n.pluginData?.oskar?.id
      if (seen && oid && !seen.has(oid)) seen.set(oid, { ref: i, x: b ? b.x : px, y: b ? b.y : py })
      return i
    }
    const b = root.absoluteBoundingBox || { x: 0, y: 0 }
    return { ref: visit(root, b.x, b.y), x: b.x, y: b.y }
  }

  /** A captured state's walk into the table: its place there is what the measurement keeps of it. */
  walk(w: any, seen?: Map<string, WalkRef>): any {
    if (!w?.file?.document || w.file.document.ref !== undefined) return w
    Object.assign(this.pack.images, w.images || {})
    Object.assign(this.pack.runFonts, w.runFonts || {})
    const at = this.put(w.file.document, w.svgs || {}, seen)
    return { ...w, file: { document: at }, images: {}, svgs: {}, runFonts: {} }
  }
}

/** The layer tree an entry stands for, its boxes absolute again. Every layer keeps its entry as `_ref` (its look). */
export function unpack(pack: Pack, at: WalkRef): any {
  const visit = (i: number, px: number, py: number): any => {
    const [own, kids] = pack.nodes[i]
    const b = own.absoluteBoundingBox
    const n: any = { ...own, _ref: i }
    const x = b ? b.x + px : px, y = b ? b.y + py : py
    if (b) n.absoluteBoundingBox = { x, y, width: b.width, height: b.height }
    if (own.pluginData) n.pluginData = { ...own.pluginData, ...(own.pluginData.oskar ? { oskar: { ...own.pluginData.oskar } } : {}) }
    if (kids.length || own.type === 'FRAME') n.children = kids.map((k) => visit(k, x, y))
    return n
  }
  return visit(at.ref, at.x, at.y)
}

/** How many layers a subtree has. */
export const layersOf = (n: any): number => 1 + (n.children || []).reduce((a: number, c: any) => a + layersOf(c), 0)
