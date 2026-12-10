// ============================================================================
// lib/canvas/copy.ts — a working copy read in Node, without the design module.
//
// A .figcraft is a zip; its document.json holds every layer with its plugin_data (Oskar's oskar.* marks),
// the pages and the variables. The open and exit routes read the stamp, the frames and the variables at
// open from it in milliseconds — the design module (hundreds of MB on a big page) stays in its worker.
// ============================================================================
import { closeSync, fstatSync, openSync, readFileSync, readSync, statSync } from 'node:fs'
import { constants as zlibConstants, inflateRawSync } from 'node:zlib'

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

/** `length` bytes of an open file from `at` (a read may return fewer than asked for). */
function readAt(fd: number, length: number, at: number): Buffer {
  const out = Buffer.alloc(length)
  for (let got = 0; got < length; ) {
    const n = readSync(fd, out, got, length - got, at + got)
    if (n === 0) return out.subarray(0, got)
    got += n
  }
  return out
}

/**
 * One entry of a zip on disk, reading only the zip's directory and that entry — a canvas copy of a big
 * page is 40 MB on disk and 400 MB unpacked. With `limit`, only the entry's first `limit` stored bytes:
 * a deflate stream cut short unpacks to the start of the entry. `whole` says whether all of it was read.
 */
export function zipFileEntry(path: string, name: string, limit = Infinity): { data: Buffer; whole: boolean } | null {
  const fd = openSync(path, 'r')
  try {
    const size = fstatSync(fd).size
    const tailLength = Math.min(size, 65_557)
    const tail = readAt(fd, tailLength, size - tailLength)
    let eocd = -1
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
    }
    if (eocd < 0) return null
    const count = tail.readUInt16LE(eocd + 10)
    const dir = readAt(fd, tail.readUInt32LE(eocd + 12), tail.readUInt32LE(eocd + 16))
    let p = 0
    for (let i = 0; i < count && p + 46 <= dir.length && dir.readUInt32LE(p) === 0x02014b50; i++) {
      const method = dir.readUInt16LE(p + 10), stored = dir.readUInt32LE(p + 20)
      const nameLen = dir.readUInt16LE(p + 28), extraLen = dir.readUInt16LE(p + 30), commentLen = dir.readUInt16LE(p + 32)
      if (dir.toString('utf8', p + 46, p + 46 + nameLen) === name) {
        const local = dir.readUInt32LE(p + 42)
        const header = readAt(fd, 30, local)
        const start = local + 30 + header.readUInt16LE(26) + header.readUInt16LE(28)
        const whole = stored <= limit
        const raw = readAt(fd, whole ? stored : limit, start)
        if (method === 0) return { data: raw, whole }
        if (method !== 8) return null
        return { data: inflateRawSync(raw, whole ? {} : { finishFlush: zlibConstants.Z_SYNC_FLUSH }), whole }
      }
      p += 46 + nameLen + extraLen + commentLen
    }
    return null
  } finally {
    closeSync(fd)
  }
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
    const raw = zipFileEntry(path, 'library/manifest.json')
    if (!raw) return null
    const m = JSON.parse(raw.data.toString('utf8')) as {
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

/**
 * The pages and the frames on them that carry Oskar's marks — what `frameMark` and `hasEdits` read — without
 * the rest of the copy. Reading a 400 MB document whole takes 2 s and 2.5 GB, and the status route reads
 * every copy of a session; FigCraft writes `pages` before `nodes` and the layers by id, so the pages and their
 * first frames sit in the first few hundred KB. A site file (`sitePage` given) needs every page's frames, a
 * page's copy only the first page's. `topFrames` of it lists only the frames read (see `copyHead`).
 */
export function readCopyHead(path: string, sitePage?: string): CopyDoc {
  for (let limit = 1 << 18; ; limit *= 8) {
    const entry = zipFileEntry(path, 'document.json', limit)
    if (!entry) throw new Error(`${path}: no document.json`)
    const head = copyHead(entry.data.toString('utf8'), sitePage, entry.whole)
    if (head) return head
    if (entry.whole) throw new Error(`${path}: document.json ends inside a value`)
  }
}

/** The index after the JSON value that starts at s[i], or -1 when the text stops inside it. */
function valueEnd(s: string, i: number): number {
  const c = s.charCodeAt(i)
  if (c === 34) {
    for (i++; i < s.length; i++) {
      const d = s.charCodeAt(i)
      if (d === 92) i++
      else if (d === 34) return i + 1
    }
    return -1
  }
  if (c === 123 || c === 91) {
    let depth = 0
    for (; i < s.length; i++) {
      const d = s.charCodeAt(i)
      if (d === 34) {
        for (i++; i < s.length; i++) {
          const e = s.charCodeAt(i)
          if (e === 92) i++
          else if (e === 34) break
        }
      } else if (d === 123 || d === 91) depth++
      else if ((d === 125 || d === 93) && --depth === 0) return i + 1
    }
    return -1
  }
  for (; i < s.length; i++) {
    const d = s.charCodeAt(i)
    if (d === 44 || d === 125 || d === 93 || d <= 32) return i
  }
  return -1
}

/**
 * `readCopyHead` on the text of document.json (whole, or its start): the doc, or null when the start ends
 * before the frames it needs. A prototype's page holds hundreds of screens spread through the document, so a
 * page counts as read once its frames are, in order, up to the first that carries each mark (`oskar.stamp`,
 * `oskar.syncedAt`, and `oskar.page` in a site file) — the frame `frameMark` returns — or all of them.
 * Read whole, a layer listed before its page is found on a second pass.
 */
export function copyHead(s: string, sitePage?: string, whole = false): CopyDoc | null {
  const skip = (i: number) => {
    while (i < s.length && s.charCodeAt(i) <= 32) i++
    return i
  }
  const marks = sitePage ? ['oskar.stamp', 'oskar.syncedAt', 'oskar.page'] : ['oskar.stamp', 'oskar.syncedAt']
  let name = ''
  let pages: number[] | null = null
  const nodes: Record<string, CopyNode> = {}
  const pagesRead = () => (pages ? (sitePage ? pages : pages.slice(0, 1)) : [])
  let wanted = new Set<string>()
  const want = () => {
    wanted = new Set()
    for (const p of pagesRead()) {
      wanted.add(String(p))
      for (const c of nodes[String(p)]?.children || []) wanted.add(String(c))
    }
  }
  const pageRead = (p: number) => {
    const page = nodes[String(p)]
    if (!page) return false
    const missing = new Set(marks)
    for (const c of page.children || []) {
      const frame = nodes[String(c)]
      if (!frame) return false
      for (const m of missing) if (frame.plugin_data?.[m]) missing.delete(m)
      if (!missing.size) return true
    }
    return true
  }
  const complete = () => !!pages && pagesRead().every(pageRead)
  const doc = (): CopyDoc => ({ name, pages: pages || [], nodes })

  for (let pass = 0; pass < 2; pass++) {
    let i = skip(0)
    if (s[i] !== '{') return null
    i++
    for (;;) {
      i = skip(i)
      if (i >= s.length) return whole ? doc() : null
      if (s[i] === '}') break
      if (s[i] === ',') { i++; continue }
      const keyEnd = valueEnd(s, i)
      if (keyEnd < 0) return null
      const key = JSON.parse(s.slice(i, keyEnd)) as string
      i = skip(skip(keyEnd) + 1) // past the colon
      if (key !== 'nodes') {
        const end = valueEnd(s, i)
        if (end < 0) return null
        if (key === 'pages') {
          pages = JSON.parse(s.slice(i, end)) as number[]
          want()
        } else if (key === 'name') name = JSON.parse(s.slice(i, end)) as string
        i = end
        continue
      }
      i++ // into the layers
      for (;;) {
        i = skip(i)
        if (i >= s.length) return null
        if (s[i] === '}') { i++; break }
        if (s[i] === ',') { i++; continue }
        const idEnd = valueEnd(s, i)
        if (idEnd < 0) return null
        const id = JSON.parse(s.slice(i, idEnd)) as string
        i = skip(skip(idEnd) + 1)
        const end = valueEnd(s, i)
        if (end < 0) return null
        if (wanted.has(id) && !nodes[id]) {
          nodes[id] = JSON.parse(s.slice(i, end)) as CopyNode
          if (nodes[id].type === 'page') want()
          if (complete()) return doc()
        }
        i = end
      }
    }
    if (complete() || !whole) break
  }
  return whole ? doc() : null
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
