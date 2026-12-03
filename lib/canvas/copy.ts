// ============================================================================
// lib/canvas/copy.ts — a working copy read in Node, without the design module.
//
// A .figcraft is a zip; its document.json holds every layer with its plugin_data (Oskar's oskar.* marks),
// the pages and the variables. The open and exit routes read the stamp, the frames and the variables at
// open from it in milliseconds — the design module (hundreds of MB on a big page) stays in its worker.
// ============================================================================
import { readFileSync, statSync } from 'node:fs'
import { inflateRawSync } from 'node:zlib'

/** One entry of a zip, by name (stored or deflated), or null when the zip has no such entry. */
export function zipEntry(zip: Buffer, name: string): Buffer | null {
  // the end-of-central-directory record: the last 22 bytes, or earlier when the zip has a comment
  let eocd = -1
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65_557); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) return null
  const count = zip.readUInt16LE(eocd + 10)
  let p = zip.readUInt32LE(eocd + 16)
  for (let i = 0; i < count && zip.readUInt32LE(p) === 0x02014b50; i++) {
    const method = zip.readUInt16LE(p + 10), size = zip.readUInt32LE(p + 20)
    const nameLen = zip.readUInt16LE(p + 28), extraLen = zip.readUInt16LE(p + 30), commentLen = zip.readUInt16LE(p + 32)
    const local = zip.readUInt32LE(p + 42)
    if (zip.toString('utf8', p + 46, p + 46 + nameLen) === name) {
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
      const data = zip.subarray(start, start + size)
      return method === 0 ? Buffer.from(data) : method === 8 ? inflateRawSync(data) : null
    }
    p += 46 + nameLen + extraLen + commentLen
  }
  return null
}

export interface CopyNode {
  id: number
  name: string
  type: string
  parent?: number
  children?: number[]
  plugin_data?: Record<string, string>
  style?: { font_family?: string }
  characters?: string
}

export interface CopyDoc {
  name: string
  pages: number[]
  nodes: Record<string, CopyNode>
  variables?: unknown
}

export interface LibraryManifestSummary {
  id: string
  name: string
  version: number
  description?: string
  components: number
  styles: number
  collections: number
  variables: number
}

/** Reads `library/manifest.json` from a `.figcraft` zip in <1 ms, or null if not published as a library. */
export function readLibraryManifest(path: string): LibraryManifestSummary | null {
  try {
    const raw = zipEntry(readFileSync(path), 'library/manifest.json')
    if (!raw) return null
    const m = JSON.parse(raw.toString('utf8')) as {
      id?: string
      name?: string
      version?: number
      description?: string
      components?: Array<{ published?: boolean }>
      styles?: Array<{ published?: boolean }>
      collections?: Array<{ published?: boolean }>
      variables?: Array<{ published?: boolean }>
    }
    if (!m?.id || !m?.name) return null
    return {
      id: m.id,
      name: m.name,
      version: Number(m.version || 1),
      description: m.description,
      components: (m.components || []).filter((x) => x.published !== false).length,
      styles: (m.styles || []).filter((x) => x.published !== false).length,
      collections: (m.collections || []).filter((x) => x.published !== false).length,
      variables: (m.variables || []).filter((x) => x.published !== false).length,
    }
  } catch {
    return null
  }
}

export function readCopy(path: string): CopyDoc {
  return parseCopy(readFileSync(path), path)
}

export function parseCopy(zip: Buffer, label = 'working copy'): CopyDoc {
  const json = zipEntry(zip, 'document.json')
  if (!json) throw new Error(`${label}: no document.json`)
  return wholeLayers(JSON.parse(json.toString('utf8')))
}

/** What every layer has, whatever its kind (FigCraft's Node); the rest of a record belongs to its kind. */
const LAYER = new Set(('id name parent children source visible locked opacity blend transform width height fills strokes stroke effects corners constraints layout child_layout '
  + 'clip is_mask mask_type grids guides exports interactions motion overflow scroll_position styles bound var_modes scale_factor bool_op constrain_proportions exposed dev_status dev_changed '
  + 'dev_note overrides prop_refs plugin_data annotations code_links dev_resources measurements board').split(' '))

/**
 * The layers as Oskar reads them, each whole. Since 3 Dec 2026 FigCraft writes a layer inside a component's
 * copy as what differs from its `source` (`mirror: true`, a changed kind under `kind`), and a vector shape
 * used twice once, in `vectors` (crates/format/src/compact). Files written before are whole already.
 */
export function wholeLayers(doc: CopyDoc & { vectors?: unknown[] }): CopyDoc {
  type Rec = Record<string, unknown> & { mirror?: boolean; source?: number; kind?: object; vectorRef?: number }
  const nodes = doc.nodes as unknown as Record<string, Rec>
  const shape = (n: Rec): object | undefined => (n.vectorRef !== undefined ? { type: 'vector', network: doc.vectors?.[n.vectorRef] } : n.kind)
  for (const id of Object.keys(nodes)) {
    // from the layer back to the first whole one of its sources, then forward again
    const chain: string[] = []
    for (let at = id; nodes[at]?.mirror; at = String(nodes[at].source)) chain.push(at)
    for (const at of chain.reverse()) {
      const { mirror: _mirror, kind: _kind, vectorRef: _ref, ...own } = nodes[at]
      const source = nodes[String(own.source)] || {}
      const { parent: _parent, children: _children, ...kept } = source
      const changed = shape(nodes[at])
      nodes[at] = { ...(changed ? Object.fromEntries(Object.entries(kept).filter(([k]) => LAYER.has(k))) : kept), ...changed, ...own }
    }
    const n = nodes[id]
    if (n.vectorRef !== undefined) { Object.assign(n, shape(n)); delete n.vectorRef }
  }
  delete doc.vectors
  return doc
}

/** Whether a copy holds anything the walk didn't put there: the walk writes its file at the time of its own
 *  `oskar.syncedAt`, so a later file time is somebody's save. A copy without the mark counts as edited. */
export function hasEdits(path: string, doc: CopyDoc, sitePage?: string): boolean {
  const at = Date.parse(frameMark(doc, 'syncedAt', sitePage) || '')
  return !at || statSync(path).mtimeMs - at > 2000
}

/** A layer's offset inside its parent (FigCraft keeps [a, b, c, d, x, y]; none means 0, 0). */
export function offset(n: CopyNode & { transform?: number[] }): [number, number] {
  return n.transform ? [n.transform[4] || 0, n.transform[5] || 0] : [0, 0]
}

/** A page frame's sections: the body's children at least 24 px tall, with their boxes in the frame
 *  (the page's own coordinates at that width) — what the baseline and the exit compare, one by one. */
export function sections(doc: CopyDoc, frame: CopyNode): { node: CopyNode; x: number; y: number; width: number; height: number }[] {
  const kids = (n: CopyNode) => (n.children || []).map(id => doc.nodes[String(id)] as CopyNode & { height?: number; width?: number; visible?: boolean }).filter(Boolean)
  const body = kids(frame).find(k => (k.height || 0) > 40)
  if (!body) return []
  const [bx, by] = offset(body)
  return kids(body).filter(k => (k.height || 0) >= 24 && k.visible !== false).map(k => {
    const [x, y] = offset(k)
    return { node: k, x: bx + x, y: by + y, width: k.width || 0, height: k.height || 0 }
  })
}

/** The top-level frames of one canvas page, in order: one per width the walk made.
 *  A page's working copy has one canvas page. A production SITE file (figma/site.figcraft) has one
 *  canvas page per production page, every frame marked `oskar.page` = the page's session path —
 *  pass that path to read its frames; without it, the first canvas page (the single-page case). */
export function topFrames(doc: CopyDoc, sitePage?: string): CopyNode[] {
  const framesOf = (pageId: number) => (doc.nodes[String(pageId)]?.children || []).map(id => doc.nodes[String(id)]).filter(Boolean)
  if (sitePage) {
    for (const pid of doc.pages) {
      const frames = framesOf(pid)
      if (frames.some(f => f.plugin_data?.['oskar.page'] === sitePage)) return frames
    }
    return []
  }
  return framesOf(doc.pages[0])
}

/** Every canvas page's frames, keyed by its `oskar.page` mark (site files), in document order. */
export function sitePages(doc: CopyDoc): { page: string; frames: CopyNode[] }[] {
  const out: { page: string; frames: CopyNode[] }[] = []
  for (const pid of doc.pages) {
    const frames = (doc.nodes[String(pid)]?.children || []).map(id => doc.nodes[String(id)]).filter(Boolean)
    const page = frames.find(f => f.plugin_data?.['oskar.page'])?.plugin_data?.['oskar.page']
    if (page) out.push({ page, frames })
  }
  return out
}

/** A mark on the first top-level frame that carries it (the stamp is the same on every frame of a page). */
export function frameMark(doc: CopyDoc, key: string, sitePage?: string): string | null {
  for (const f of topFrames(doc, sitePage)) if (f.plugin_data?.[`oskar.${key}`]) return f.plugin_data[`oskar.${key}`]
  return null
}

/** The families of texts drawn with a font installed on the computer (`oskar.fontFile` = local:…): the
 *  editor reaches them only through the browser's Local Font Access, so the canvas page asks first. */
export function installedFonts(doc: CopyDoc): string[] {
  const out = new Set<string>()
  for (const n of Object.values(doc.nodes)) {
    if (n.type === 'text' && n.plugin_data?.['oskar.fontFile']?.startsWith('local:') && n.style?.font_family) out.add(n.style.font_family)
  }
  return [...out].sort()
}
