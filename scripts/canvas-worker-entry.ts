// ============================================================================
// scripts/canvas-worker-entry.ts — a page's own measurement into a FigCraft working copy (F2).
//
// No browser here (WP "Remove headless Chrome from the hub", Ralph 1 Dec 2026): the page measured
// itself in Ralph's browser (public/__canvas__/measure.js → lib/canvas/measure-jobs.ts) and this worker
// gets that measurement as a file. It runs in a fresh node process because the design module peaks at
// several hundred MB on a big page (craft/F0-RESULTS.md, F0.5) — a worker per job gives that back.
//
// One job: per page and per width the page reached, the walk (lib/canvas/walk.ts, level two); every
// image layer takes the ORIGINAL file (same-origin from public/ on disk, else downloaded) with its crop
// and position; an element with no source file is a flagged placeholder (listed in the result); the
// @font-face file each text asks for goes into the design module so FigCraft measures with the face
// the browser used — for a font installed on the computer, the family's files the measuring tab handed
// over (figma/fonts/, Local Font Access); without them the build stops, nothing is substituted; the
// walked widths side by side as frames; `<session>/figma/<name>.figcraft` and its cover
// `<name>.thumb.png`, drawn by FigCraft.
//
// esbuild-bundled → scripts/canvas-worker.cjs (sharp EXTERNAL). The design module
// (scripts/craft/craft_design.js + .wasm, built by craft/build.sh on the MacBook) is required at run
// time from the working directory. Invoked with one JSON arg (CanvasJob | ReadJob); writes its result to
// job.resultPath; exits non-zero with the error on stderr if it throws.
// ============================================================================
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, readdirSync, utimesSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, dirname, extname, basename } from 'node:path'
import { createRequire } from 'node:module'
import { matchFace, faceFiles, parseCssImports, parseFontFaces, type FontFace } from '../lib/canvas/font-match'
import { parseCopy, topFrames, type CopyDoc, type CopyNode } from '../lib/canvas/copy'
import type { InstalledFace, PageMeasure } from '../lib/canvas/measure-types'
import { buildPrototype, PROTO_VERSION } from '../lib/canvas/interact/build'
import { lookWalks, type CapturedWidth } from '../lib/canvas/interact/capture'
import { installedFaces, familyFaces } from '../lib/canvas/system-fonts'
import { emojiFont, hasGlyph } from '../lib/canvas/glyph-fonts'
import { obliqueFont } from '../lib/canvas/oblique-font'
import sharp from 'sharp'

export interface CanvasJob {
  out: string // <session>/figma/<name>.figcraft
  publicRoot: string // public/ — same-origin images and fonts are read from disk
  resultPath: string
  /** Every page walked into this file, each with its measurement (a PageMeasure JSON from the browser).
   *  One page for a page's working copy; every production page for a production SITE file (Ralph
   *  2026-12-01), one canvas page each, every frame marked `oskar.page` and stamped with its own page. */
  pages: { page: string; url: string; pageFile?: string; measure: string }[]
  multi: boolean
}

export interface CanvasFont {
  key: string // family stack|weight|style|stretch, as the page asks for it
  file: string | null // the file loaded (a path; a font from another origin is its copy in <session>/figma/fonts)
  source?: string // where a cached copy came from
  postscript: string | null // (kept for the result's shape: no browser reports it any more)
  face: { family: string; style: string } | null // FigCraft's name for that face
  missing?: string // why no file was loaded
}

export interface CanvasResult {
  out: string
  bytes: number
  ms: number
  widths: { width: number; height: number; frameName: string; stats: Record<string, number>; images: { got: number; failed: number } }[]
  fonts: CanvasFont[]
  families: Record<string, { faces: number; loaded: number }> // per web family: the faces the page declares, and how many have a file FigCraft reads
  stamp?: string
  baseline: { frame: string; anchors: number; entries: number }[]
  placeholders: { page: string; width: number; selector: string; tag: string; width_px: number; height_px: number }[]
}

type Node = Record<string, any>
const walkTree = (n: Node, f: (n: Node) => void) => { f(n); for (const c of n.children || []) walkTree(c, f) }

/** The OTF/TTF a web face loads, or why there is none. WOFF and WOFF2 can't be read by FigCraft:
 *  a same-origin file's twin on disk (public/fonts/families keeps every face in both formats). */
function faceSource(url: string, pageUrl: string, publicRoot: string): { path?: string; url?: string; missing?: string } {
  if (url.startsWith('data:')) {
    if (/^data:(?:font\/(?:ttf|otf|sfnt)|application\/(?:x-font-ttf|font-sfnt|octet-stream))/i.test(url)) return { url }
    return { missing: 'embedded non-TTF/OTF data URI' }
  }
  const u = new URL(url)
  const ext = extname(u.pathname).toLowerCase()
  const sameOrigin = u.origin === new URL(pageUrl).origin
  if (sameOrigin) {
    const onDisk = join(publicRoot, decodeURIComponent(u.pathname))
    if (!onDisk.startsWith(publicRoot + '/')) return { missing: 'outside public/' }
    if (ext === '.ttf' || ext === '.otf' || ext === '.ttc' || ext === '.otc') return existsSync(onDisk) ? { path: onDisk } : { missing: 'not on disk' }
    for (const twin of ['.otf', '.ttf']) {
      const p = onDisk.slice(0, -ext.length) + twin
      if (existsSync(p)) return { path: p }
    }
    return { missing: `only ${ext.slice(1)} (no OTF/TTF twin beside it)` }
  }
  if (ext === '.ttf' || ext === '.otf' || ext === '.ttc' || ext === '.otc') return { url }
  return { missing: `only ${ext.slice(1) || 'an unknown format'} from ${u.host}` }
}

/** An SVG drawn at its box: the root's width and height set to it, a viewBox kept (or made from the
 *  old size) so the drawing scales the way the browser scaled it into the <img>. */
function sizeSvg(svg: string, w: number, h: number): string {
  return svg.replace(/<svg\b[^>]*>/i, tag => {
    const attr = (n: string) => tag.match(new RegExp(`\\s${n}\\s*=\\s*["']([^"']*)["']`, 'i'))?.[1]
    let t = tag
    if (!attr('viewBox')) { const ow = parseFloat(attr('width') || ''), oh = parseFloat(attr('height') || ''); if (ow && oh) t = t.replace(/<svg\b/i, `<svg viewBox="0 0 ${ow} ${oh}"`) }
    t = t.replace(/\s(width|height)\s*=\s*["'][^"']*["']/gi, '')
    return t.replace(/<svg\b/i, `<svg width="${w}" height="${h}"`)
  })
}

async function fetchBytes(url: string): Promise<Buffer> {
  if (url.startsWith('data:')) return Buffer.from(url.slice(url.indexOf(',') + 1), url.includes(';base64') ? 'base64' : 'utf8')
  // three tries: a font server that doesn't answer once must not leave a page's text without its face
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url)
      if (!r.ok) throw new Error(`${r.status} ${url}`)
      return Buffer.from(await r.arrayBuffer())
    } catch (e) {
      if (i === 2) throw e
      await new Promise(res => setTimeout(res, 1000 * (i + 1) * 2))
    }
  }
}

/** Every face a page uses, kept in the session (`figma/fonts/`): a font from another origin fetched
 *  once, a same-origin twin copied. That folder is the canvas's font list: the editor loads what is
 *  in it, from Oskar, never from the font's host. One file per source. */
async function cachedFont(source: string, read: () => Promise<Buffer> | Buffer, dir: string, family: string, weight: string): Promise<string> {
  let h = 5381; for (const c of source) h = ((h << 5) + h + c.charCodeAt(0)) >>> 0
  const ext = source.startsWith('data:')
    ? (/otf/i.test(source.slice(0, 40)) ? '.otf' : '.ttf')
    : extname(source.startsWith('/') ? source : new URL(source).pathname).toLowerCase() || '.ttf'
  const p = join(dir, `${family.split(',')[0].replace(/['"]/g, '').trim().replace(/[^A-Za-z0-9]+/g, '-')}-${h.toString(16)}${ext}`) // one copy per source file, whatever weights it serves
  if (!existsSync(p)) { mkdirSync(dir, { recursive: true }); const tmp = p + '.tmp-' + process.pid; writeFileSync(tmp, await read()); renameSync(tmp, p) }
  return p
}

/** The face CSS font matching picks for a weight and slant among an installed family's faces (CSS Fonts 4,
 *  §5.2: italic first; 400–500 look up to 500, then down, then up; below 400 down then up; above 500 up
 *  then down). A face's weight is its style name's standard weight (Thin 100 … Black 900). */
function cssFaceMatch(faces: InstalledFace[], weight: number, italic: boolean): InstalledFace | null {
  const W = (st: string) => {
    const s = st.toLowerCase().replace(/[\s-]+/g, '')
    return /thin|hairline/.test(s) ? 100 : /(ultra|extra)light/.test(s) ? 200 : /light/.test(s) ? 300 : /medium/.test(s) ? 500
      : /(semi|demi)bold/.test(s) ? 600 : /(ultra|extra)bold/.test(s) ? 800 : /black|heavy/.test(s) ? 900 : /bold/.test(s) ? 700 : 400
  }
  const slanted = (st: string) => /italic|oblique/i.test(st)
  const plainWidth = (st: string) => !/condensed|narrow|compressed|expanded|extended|wide/i.test(st)
  const pool = [faces.filter((x) => slanted(x.style) === italic && plainWidth(x.style)), faces.filter((x) => slanted(x.style) === italic), faces].find((p) => p.length) || []
  const by = (w: number) => pool.find((x) => W(x.style) === w)
  const order = weight >= 400 && weight <= 500
    ? [...range(weight, 500, 1), ...range(weight - 1, 1, -1), ...range(501, 1000, 1)]
    : weight < 400 ? [...range(weight, 1, -1), ...range(weight + 1, 1000, 1)] : [...range(weight, 1000, 1), ...range(weight - 1, 1, -1)]
  for (const w of order) { const hit = by(w); if (hit) return hit }
  return null
}
function range(from: number, to: number, step: number): number[] {
  const out: number[] = []
  for (let w = from; step > 0 ? w <= to : w >= to; w += step) if (w % 100 === 0) out.push(w)
  return out
}
/** The file of an installed face in figma/fonts/ (named <Family>-<sha12>.<ext> by /api/canvas/measure). */
function installedFontFile(fontsDir: string, sha: string): string | null {
  try { const f = readdirSync(fontsDir).find((n) => n.includes(`-${sha.slice(0, 12)}.`)); return f ? join(fontsDir, f) : null } catch { return null }
}

/** An image's bytes: the ORIGINAL file — same-origin from public/ on disk, else downloaded. */
async function readSrc(src: string, pageUrl: string, publicRoot: string): Promise<Buffer> {
  if (src.startsWith('data:')) return fetchBytes(src)
  const u = new URL(src, pageUrl)
  if (u.origin === new URL(pageUrl).origin) {
    const onDisk = join(publicRoot, decodeURIComponent(u.pathname))
    if (onDisk.startsWith(publicRoot + '/') && existsSync(onDisk)) return readFileSync(onDisk)
  }
  return fetchBytes(u.href)
}

/** The variables as they are, as one hash: the exit compares it with the one taken at open. */
function variablesHash(tokens: string): string {
  return createHash('sha256').update(tokens).digest('hex').slice(0, 16)
}

const frameName = (w: number) => (w >= 1024 ? 'Desktop' : w >= 600 ? 'Tablet' : 'Mobile') + ' ' + w

// ---- the page against its canvas copy, by measurement (the exit compare and its baseline) ----
//
// Every anchored layer (oskar.selector) of a frame against the element the page measured at that
// width: position and size in the frame's own coordinates, 4 px tolerance. The walk records what it
// leaves itself (FigCraft lays text and auto layout out a little differently from the browser) as the
// frame's oskar.baseline; the compare subtracts it. Until 1 Dec 2026 both were pixel compares against a
// headless Chrome's screenshot.

type Box = { x: number; y: number; w: number; h: number }
export interface Diff { key: string; selector: string; kind: 'position' | 'size' | 'missing'; delta: number }

/** Anchored boxes of a walked page width, relative to its root, keyed type|selector#occurrence. */
function pageAnchors(root: Node): Map<string, Box & { selector: string }> {
  const out = new Map<string, Box & { selector: string }>()
  const count = new Map<string, number>()
  const r0 = root.absoluteBoundingBox
  walkTree(root, (n) => {
    const sel = n.pluginData?.oskar?.selector
    const b = n.absoluteBoundingBox
    if (!sel || !b || n === root) return
    const base = `${String(n.type).toLowerCase()}|${sel}`
    const i = count.get(base) || 0
    count.set(base, i + 1)
    out.set(`${base}#${i}`, { selector: sel, x: b.x - r0.x, y: b.y - r0.y, w: b.width, h: b.height })
  })
  return out
}

/** Anchored layers of a canvas frame, in the frame's coordinates, keyed like pageAnchors. */
function canvasAnchors(doc: CopyDoc, frame: CopyNode): Map<string, Box & { selector: string; id: number }> {
  const out = new Map<string, Box & { selector: string; id: number }>()
  const count = new Map<string, number>()
  const visit = (id: number, ox: number, oy: number) => {
    const n = doc.nodes[String(id)] as CopyNode & { transform?: number[]; width?: number; height?: number }
    if (!n) return
    const x = ox + (n.transform?.[4] || 0), y = oy + (n.transform?.[5] || 0)
    const sel = n.plugin_data?.['oskar.selector']
    if (sel) {
      const base = `${String(n.type).toLowerCase()}|${sel}`
      const i = count.get(base) || 0
      count.set(base, i + 1)
      out.set(`${base}#${i}`, { selector: sel, id: n.id, x, y, w: n.width || 0, h: n.height || 0 })
    }
    for (const c of n.children || []) visit(c, x, y)
  }
  for (const c of frame.children || []) visit(c, 0, 0)
  return out
}

function structuralDiff(doc: CopyDoc, frame: CopyNode, root: Node): Diff[] {
  const page = pageAnchors(root)
  const diffs: Diff[] = []
  for (const [key, c] of canvasAnchors(doc, frame)) {
    const p = page.get(key)
    if (!p) { diffs.push({ key, selector: c.selector, kind: 'missing', delta: 0 }); continue }
    const dPos = Math.max(Math.abs(c.x - p.x), Math.abs(c.y - p.y))
    const dSize = Math.max(Math.abs(c.w - p.w), Math.abs(c.h - p.h))
    if (dPos > 4) diffs.push({ key, selector: c.selector, kind: 'position', delta: Math.round(dPos) })
    if (dSize > 4) diffs.push({ key, selector: c.selector, kind: 'size', delta: Math.round(dSize) })
  }
  return diffs
}

/** Every text of a walked page width, by the selector of each element that holds it. */
function pageTexts(root: Node): Map<string, string> {
  const out = new Map<string, string>()
  const visit = (n: Node, holders: string[]) => {
    const sel = n.pluginData?.oskar?.selector
    const here = sel && sel !== holders[holders.length - 1] ? [...holders, sel] : holders
    if (n.type === 'TEXT' && n.characters) for (const s of here) out.set(s, `${out.get(s) || ''} ${n.characters}`)
    for (const c of n.children || []) visit(c, here)
  }
  visit(root, [])
  for (const [k, v] of out) out.set(k, v.replace(/\s+/g, ' ').trim())
  return out
}

/** The measured width closest to a frame's (a frame of 1440 against what the window reached). */
function nearestWidth(m: PageMeasure, width: number) {
  return [...m.widths].sort((a, b) => Math.abs(a.innerWidth - width) - Math.abs(b.innerWidth - width))[0]
}

// ---- reading a working copy for the agents (F3.4: design_context, design_compare, design_audit) ----

// ---- reading a working copy for the agents (F3.4: design_context, design_compare, design_audit) ----

export type ReadJob =
  | { mode: 'context'; copy: string; resultPath: string; ids?: number[]; selectors?: string[] }
  | { mode: 'audit'; copy: string; resultPath: string }
  | { mode: 'compare'; copy: string; resultPath: string; measure: string; page?: string } // measure: the page as the browser measured it NOW (lib/canvas/measure-jobs.ts)
  | { mode: 'inspect_assets'; copy: string; resultPath: string }
  | { mode: 'cover'; copy: string; resultPath: string } // the copy's cover, <name>.thumb.png beside it (copies made before covers)
  | {
      mode: 'edit'
      copy: string
      sessionDir: string
      resultPath: string
      commands: Array<{ command: string; params?: Record<string, unknown> }>
      publishLibrary?: boolean
      libraryDescription?: string
    }
  | {
      mode: 'place_image'
      copy: string
      imagePath: string
      imageName: string
      resultPath: string
      target?: number
      selector?: string
      modeFit?: string
      x?: number
      y?: number
      width?: number
      height?: number
      replace?: boolean
    }
  | {
      mode: 'library_sync'
      copy: string
      resultPath: string
      subaction: 'publish' | 'link' | 'update'
      libraryCopy?: string
      libraryPath?: string
      description?: string
    }

export interface CompareResult {
  clean: boolean // nothing new differs and every text on the canvas is on the page
  frames: {
    name: string
    width: number
    measuredWidth: number // the width the page was measured at for this frame
    anchors: number
    // what differs now that the walk didn't leave (its baseline subtracted), by page selector
    newDifferences: { selector: string; id: number | null; kind: string; delta: number; percent: null }[]
    // a text on the canvas that the page doesn't show at its element
    textMismatches: { selector: string; canvas: string; page: string }[]
    note?: string
  }[]
  ms: number
}

function selectorOf(doc: ReturnType<typeof parseCopy>, id: number): string | null {
  // the layer's own anchor, else the nearest parent's
  for (let n: any = doc.nodes[String(id)]; n; n = n.parent !== undefined ? doc.nodes[String(n.parent)] : null) {
    const s = n.plugin_data?.['oskar.selector']
    if (s) return s
  }
  return null
}

/** A frame drawn by FigCraft (no browser, no screenshot) as a 480×270 cover: Studio's cards and the
 *  admin's vibe thumbnails read it (/api/canvas/thumb, /api/admin/thumbnail). */
async function writeCover(design: any, h: unknown, frameId: number, path: string) {
  const png: Uint8Array = design.render(h, BigInt(frameId), 0.25)
  const thumb = await sharp(Buffer.from(png)).resize({ width: 480, height: 270, fit: 'cover', position: 'top' }).png().toBuffer()
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, thumb)
}

function atomicWriteBytes(target: string, bytes: Uint8Array) {
  mkdirSync(dirname(target), { recursive: true })
  const tmp = `${target}.tmp-${process.pid}-${Date.now()}`
  writeFileSync(tmp, bytes)
  renameSync(tmp, target)
}

function resolveSelectorIds(doc: ReturnType<typeof parseCopy>, selector: string): number[] {
  const exact: number[] = []
  const fuzzy: number[] = []
  const lower = selector.toLowerCase()
  for (const n of Object.values(doc.nodes)) {
    const s = n.plugin_data?.['oskar.selector']
    if (s === selector) exact.push(n.id)
    else if (s && s.toLowerCase().includes(lower)) fuzzy.push(n.id)
  }
  return exact.length ? exact : fuzzy
}

async function read(job: ReadJob, design: any) {
  const t0 = Date.now()
  const bytes = readFileSync(job.copy)
  const doc = parseCopy(bytes)
  // the faces the walk measured and drew with (figma/fonts/): without them every text draws in the
  // fallback face and reads as a difference
  const fontDir = join(dirname(job.copy), 'fonts')
  if (existsSync(fontDir)) for (const f of readdirSync(fontDir)) if (/\.(ttf|otf|ttc|otc)$/i.test(f)) design.load_font(new Uint8Array(readFileSync(join(fontDir, f))))
  const h = design.open(new Uint8Array(bytes))
  let out: unknown
  try {
    if (job.mode === 'audit') out = JSON.parse(design.audit(h))
    else if (job.mode === 'cover') {
      const first = topFrames(doc)[0]
      if (!first) throw new Error(`${basename(job.copy)} has no frame to draw`)
      const path = job.copy.replace(/\.figcraft$/, '.thumb.png')
      await writeCover(design, h, first.id, path)
      out = { cover: path }
    }
    else if (job.mode === 'inspect_assets') {
      const assets = JSON.parse(design.inspect_assets(h)) as Record<string, unknown>
      const anchors = JSON.parse(design.anchors(h)) as Array<{ id: number; name: string; type: string; oskar: Record<string, string> }>
      out = {
        ...assets,
        anchorCount: anchors.length,
        anchors: anchors.slice(0, 120).map((a) => ({ id: a.id, name: a.name, type: a.type, selector: a.oskar?.selector, tag: a.oskar?.tag })),
        ms: Date.now() - t0,
      }
    } else if (job.mode === 'edit') {
      // Pre-seed session design-system.figcraft into library cache if present so library.* commands work seamlessly
      const dsCopy = join(job.sessionDir, 'figma', 'design-system.figcraft')
      if (existsSync(dsCopy) && dsCopy !== job.copy && typeof design.register_library === 'function') {
        try {
          design.register_library(h, 'session://design-system.figcraft', new Uint8Array(readFileSync(dsCopy)))
        } catch {
          /* design system may not be published yet */
        }
      }
      const prepared = job.commands.map((step) => {
        const params: Record<string, unknown> = { ...(step.params || {}) }
        // Convenience: resolve `selector` → node IDs (`ids` / `id` / `target`)
        if (typeof params.selector === 'string' && params.selector.trim()) {
          const matched = resolveSelectorIds(doc, params.selector.trim())
          if (!matched.length) throw new Error(`No canvas layer matches selector "${params.selector}"`)
          delete params.selector
          if (step.command === 'image.place') {
            if (params.target == null) params.target = matched[0]
          } else if (params.id == null && params.ids == null) {
            params.ids = matched
          }
        }
        // Convenience: resolve `imageFile` (session-relative image filename) → base64 `data`
        if (typeof params.imageFile === 'string' && params.imageFile.trim()) {
          const rel = params.imageFile.trim().replace(/^\/+/, '')
          const fullImg = join(job.sessionDir, rel)
          if (!fullImg.startsWith(job.sessionDir + '/') || !existsSync(fullImg)) {
            throw new Error(`Session image not found: ${params.imageFile}`)
          }
          params.data = readFileSync(fullImg).toString('base64')
          if (!params.name && step.command === 'image.place') params.name = basename(fullImg)
          delete params.imageFile
        }
        return { command: step.command, params }
      })
      const batchRes = JSON.parse(design.edit_batch(h, JSON.stringify(prepared))) as Record<string, unknown>
      let libraryPublished: unknown = undefined
      if (job.publishLibrary && typeof design.publish_library === 'function') {
        libraryPublished = JSON.parse(design.publish_library(h, job.libraryDescription || undefined))
      }
      const savedBytes: Uint8Array = design.save(h)
      atomicWriteBytes(job.copy, savedBytes)
      out = { ...batchRes, libraryPublished, bytes: savedBytes.length, ms: Date.now() - t0 }
    } else if (job.mode === 'place_image') {
      let target = job.target
      if (target == null && job.selector) {
        const matched = resolveSelectorIds(doc, job.selector)
        if (!matched.length) throw new Error(`No canvas layer matches selector "${job.selector}"`)
        target = matched[0]
      }
      const imgBytes = readFileSync(job.imagePath)
      const res = JSON.parse(
        design.place_image(
          h,
          new Uint8Array(imgBytes),
          job.imageName,
          JSON.stringify({
            target,
            mode: job.modeFit || 'fill',
            x: job.x,
            y: job.y,
            width: job.width,
            height: job.height,
            replace: job.replace !== false,
          }),
        ),
      ) as Record<string, unknown>
      const savedBytes: Uint8Array = design.save(h)
      atomicWriteBytes(job.copy, savedBytes)
      out = { ...res, image: job.imageName, bytes: savedBytes.length, ms: Date.now() - t0 }
    } else if (job.mode === 'library_sync') {
      let syncRes: unknown
      if (job.subaction === 'publish') {
        syncRes = JSON.parse(design.publish_library(h, job.description || undefined))
      } else if (job.subaction === 'link') {
        if (!job.libraryCopy || !existsSync(job.libraryCopy)) throw new Error('Library .figcraft file not found')
        const libBytes = readFileSync(job.libraryCopy)
        syncRes = JSON.parse(design.add_library(h, job.libraryPath || `session://${basename(job.libraryCopy)}`, new Uint8Array(libBytes)))
      } else {
        if (job.libraryCopy && existsSync(job.libraryCopy)) {
          const libBytes = readFileSync(job.libraryCopy)
          design.register_library(h, job.libraryPath || `session://${basename(job.libraryCopy)}`, new Uint8Array(libBytes))
        }
        syncRes = JSON.parse(design.accept_library_updates(h))
      }
      const savedBytes: Uint8Array = design.save(h)
      atomicWriteBytes(job.copy, savedBytes)
      out = { action: job.subaction, result: syncRes, bytes: savedBytes.length, ms: Date.now() - t0 }
    } else if (job.mode === 'context') {
      const ids = new Set(job.ids || [])
      for (const sel of job.selectors || []) for (const n of Object.values(doc.nodes)) if (n.plugin_data?.['oskar.selector'] === sel) ids.add(n.id)
      if (!ids.size) for (const f of topFrames(doc)) ids.add(f.id)
      out = JSON.parse(design.context(h, JSON.stringify([...ids])))
    } else {
      // the page as Ralph's browser measured it NOW, against the canvas copy, frame by frame
      const m = JSON.parse(readFileSync(job.measure, 'utf8')) as PageMeasure
      const frames: CompareResult['frames'] = []
      const site = job.page && Object.values(doc.nodes).some((n) => n.plugin_data?.['oskar.page']) ? job.page : undefined
      for (const frame of topFrames(doc, site)) {
        // only the widths Ralph changed on the canvas: a frame he left alone still shows the page as it was
        // walked, and the page has since taken edits made in another frame (one DOM, several frames)
        const edits = JSON.parse(design.changes(h, BigInt(frame.id)))
        if (!((edits.added || 0) + (edits.modified || 0) + (edits.removed || 0))) continue
        const width = Number(frame.plugin_data?.['oskar.viewport']) || 1440
        const mw = nearestWidth(m, width)
        const root: Node = (mw.walk.file as Node).document.children[0].children[0]
        const anchors = canvasAnchors(doc, frame)
        const ids = new Map([...anchors].map(([k, a]) => [k, a.id]))
        const raw = frame.plugin_data?.['oskar.baseline'] || ''
        const base = (raw.startsWith('[') ? JSON.parse(raw) : []) as Diff[]
        const baselineKnown = !!raw && Array.isArray(base) && (base.length === 0 || 'key' in base[0])
        const newDifferences: CompareResult['frames'][number]['newDifferences'] = []
        for (const d of structuralDiff(doc, frame, root)) {
          const was = baselineKnown ? base.find((b) => b.key === d.key && b.kind === d.kind) : undefined
          if (was && !(d.delta - was.delta > 8)) continue // the walk left this one: not WebDev's
          newDifferences.push({ selector: d.selector, id: ids.get(d.key) ?? null, kind: d.kind, delta: d.delta, percent: null })
        }
        const texts = pageTexts(root)
        const textMismatches: CompareResult['frames'][number]['textMismatches'] = []
        for (const n of Object.values(doc.nodes)) {
          const sel = n.plugin_data?.['oskar.selector']
          if (n.type !== 'text' || !sel || !n.characters || !isIn(doc, n.id, frame.id)) continue
          const canvas = String(n.characters).replace(/\s+/g, ' ').trim()
          const pageText = texts.get(sel) || ''
          if (canvas && !pageText.toLowerCase().includes(canvas.toLowerCase())) textMismatches.push({ selector: sel, canvas, page: pageText.slice(0, 200) })
        }
        const notes = [
          Math.abs(mw.innerWidth - width) > 16 ? `the browser window reached ${mw.innerWidth}, not ${width}: compared at ${mw.innerWidth}` : '',
          baselineKnown ? '' : 'this copy was made before the measured baseline: every difference is listed, including what the walk left',
        ].filter(Boolean).join('; ')
        frames.push({ name: frame.name, width, measuredWidth: mw.innerWidth, anchors: anchors.size, newDifferences, textMismatches, ...(notes ? { note: notes } : {}) })
      }
      out = { clean: frames.every((f) => !f.newDifferences.length && !f.textMismatches.length), frames, ms: Date.now() - t0 } satisfies CompareResult
    }
  } finally {
    design.close(h)
  }
  writeFileSync(job.resultPath, JSON.stringify(out))
}

/** Whether a layer sits inside a frame (its parent chain reaches it). */
function isIn(doc: ReturnType<typeof parseCopy>, id: number, frameId: number): boolean {
  for (let n: any = doc.nodes[String(id)]; n; n = n.parent !== undefined ? doc.nodes[String(n.parent)] : null) if (n.id === frameId) return true
  return false
}

async function main() {
  const arg = process.argv[2]
  if (!arg) { process.stderr.write('canvas-worker: missing payload arg\n'); process.exit(2) }
  const payload = JSON.parse(arg) as CanvasJob | ReadJob
  const design = createRequire(join(process.cwd(), 'package.json'))('./scripts/craft/craft_design.js')
  if ('mode' in payload) return read(payload, design)
  const job = payload as CanvasJob
  const t0 = Date.now()
  const multi = job.multi
  const fontDir = join(dirname(job.out), 'fonts')

  const roots: Node[] = []
  const walked: { page: string; pageFile?: string; stamp?: string; title: string; roots: Node[] }[] = []
  const images: Record<string, Uint8Array> = {}
  const widths: CanvasResult['widths'] = []
  const placeholders: CanvasResult['placeholders'] = []
  const faces: FontFace[] = []
  const sheetsRead = new Set<string>()
  const keyInfo = new Map<string, { selector: string; family: string; weight: number; italic: boolean }>()
  let title = 'Vibe'
  let pageHref: string | undefined // the page's address in the browser that measured it
  let seq = 0
  // states of the page's behaviour (WP-INTERACTIVE-PROTOTYPES): their walks, and the capture per width
  const stateRoots: Node[] = []
  const captured: CapturedWidth[] = []
  // fonts installed on the computer: stack → family, and the family's faces (files in figma/fonts/)
  const installedOf = new Map<string, string>()
  const facesOf = new Map<string, InstalledFace[]>()

  for (const [pi, pj] of job.pages.entries()) {
    const m = JSON.parse(readFileSync(pj.measure, 'utf8')) as PageMeasure
    if ((m.installedStacks || []).length && !m.fontsResolved) throw new Error(`${pj.page} draws with fonts installed on the computer and the browser hasn't handed them over yet`)
    for (const [stack, fam] of Object.entries(m.installed || {})) installedOf.set(stack, fam)
    for (const [fam, faces] of Object.entries(m.installedFaces || {})) facesOf.set(fam, faces)
    const entry = { page: pj.page, pageFile: pj.pageFile, stamp: m.stamp, title: m.title || '', roots: [] as Node[] }
    const pageUrl = m.url || pj.url // what the browser loaded: its image addresses resolve against it
    pageHref ??= pageUrl
    walked.push(entry)
    // one walk (the page at a width, or one state of an element) into the file's terms: ids unique across
    // the file, SVG keys likewise, its images read, the fonts its texts ask for noted
    const takeWalk = async (res: any, tree: Node, label: string) => {
      const prefix = `${++seq}:`
      const svgKey = (k: string) => `${label}-${k}`
      const svgBox = new Map<string, { width: number; height: number }>()
      walkTree(tree, n => {
        if (typeof n.id === 'string') n.id = prefix + n.id.slice(n.id.indexOf(':') + 1)
        const o = n.pluginData?.oskar
        if (o?.svg) { o.svg = svgKey(o.svg); svgBox.set(o.svg, n.absoluteBoundingBox) }
      })
      let got = 0, failed = 0
      for (const [k, src] of Object.entries((res.images || {}) as Record<string, string>)) {
        if (images[k]) { got++; continue }
        try { images[k] = new Uint8Array(await readSrc(src, pageUrl, job.publicRoot)); got++ } catch { failed++ }
      }
      for (const [k, sv] of Object.entries((res.svgs || {}) as Record<string, { src?: string; markup?: string }>)) {
        const box = svgBox.get(svgKey(k))
        if (!box) continue
        try {
          const text = sv.markup ?? sizeSvg((await readSrc(sv.src!, pageUrl, job.publicRoot)).toString('utf8'), box.width, box.height)
          images[svgKey(k)] = new Uint8Array(Buffer.from(text, 'utf8')); got++
        } catch { failed++ }
      }
      // the font each text asks for…
      walkTree(tree, n => {
        const o = n.pluginData?.oskar
        if (n.type !== 'TEXT' || !o?.font || keyInfo.has(o.font)) return
        keyInfo.set(o.font, { selector: o.selector, family: n.style.fontFamily, weight: n.style.fontWeight, italic: !!n.style.italic })
      })
      // …and the font of every run set in another face than its text (an <em>, a <strong>)
      for (const [k, v] of Object.entries((res.runFonts || {}) as Record<string, { selector: string; family: string; weight: number; italic: boolean }>)) {
        if (!keyInfo.has(k)) keyInfo.set(k, v)
      }
      return { got, failed }
    }
    for (const mw of m.widths) {
      const res = mw.walk as any
      const width = mw.innerWidth
      title = res.file.name || title
      entry.title = res.file.name || entry.title
      const root: Node = res.file.document.children[0].children[0]
      const { got, failed } = await takeWalk(res, root, `${multi ? `p${pi}-` : ''}w${width}`)
      for (const p of (res.placeholders || []) as { selector: string; tag: string; width: number; height: number }[]) {
        placeholders.push({ page: pj.page, width, selector: p.selector, tag: p.tag, width_px: p.width, height_px: p.height })
      }
      for (const f of res.fontFaces as FontFace[]) faces.push(f)
      // cross-origin stylesheets the page couldn't read (Google Fonts…), and their @imports
      const sheetQueue: Array<{ href: string; depth: number }> = (res.crossOriginSheets as string[]).map(href => ({ href, depth: 0 }))
      while (sheetQueue.length) {
        const { href, depth } = sheetQueue.shift()!
        if (!href || sheetsRead.has(href) || depth > 4) continue
        sheetsRead.add(href)
        try {
          // a plain agent gets Google's full TTF per weight instead of WOFF2 cut per script
          const cssText = await (await fetch(href, { headers: { 'user-agent': 'node' } })).text()
          faces.push(...parseFontFaces(cssText, href))
          for (const nested of parseCssImports(cssText, href)) if (!sheetsRead.has(nested)) sheetQueue.push({ href: nested, depth: depth + 1 })
        } catch { /* unreadable sheet: its faces stay unresolved */ }
      }
      // what the page does at this width (WP-INTERACTIVE-PROTOTYPES): every state walked, taken the same way
      if (mw.interact && !multi) {
        let k = 0
        const states = [
          ...mw.interact.animations.flatMap(a => a.snapshots.map(sn => sn.walk)),
          ...mw.interact.hovers.map(hv => hv.walk),
          ...mw.interact.states.flatMap(st => (st.walk ? [st.walk] : [])),
          ...lookWalks(mw.interact.data),
          ...(mw.interact.timelines || []).flatMap(t => t.beats.map(b => b.walk)),
          ...(mw.interact.deck?.slides || []).flatMap(sl => [sl.walk, ...(sl.over || []), ...(sl.beats || []).map(b => b.walk)]),
        ] as any[]
        // the walks share one table of layers (lib/canvas/interact/pack.ts): its entries are taken once
        const pack = mw.interact.pack
        if (pack) {
          const layers = { type: 'FRAME', children: pack.nodes.map(([n]) => n) } as unknown as Node
          await takeWalk(pack, layers, `w${width}`)
          stateRoots.push(layers)
        }
        for (const st of states) {
          if ((st.file.document as any).ref !== undefined) continue
          await takeWalk(st, st.file.document as Node, `w${width}-s${++k}`)
          stateRoots.push(st.file.document as Node)
        }
        captured.push({ width, base: res.file, ...mw.interact } as CapturedWidth)
      }

      root.name = frameName(width)
      widths.push({ width, height: res.H, frameName: multi ? `${pj.page} · ${root.name}` : root.name, stats: res.stats, images: { got, failed } })
      roots.push(root)
      entry.roots.push(root)
    }
  }

  // ---- fonts: the @font-face file per face, loaded once, then FigCraft's name for the face
  const loaded = new Map<string, string[]>() // file → families
  const load = async (file: string, read: () => Promise<Buffer> | Buffer) => {
    if (!loaded.has(file)) loaded.set(file, JSON.parse(design.load_font(new Uint8Array(await read()))))
    return loaded.get(file)!
  }
  // The whole family, not only the faces this page happens to draw with (Ralph, 1 Dec): the canvas
  // is where a word gets made bold or italic, and FigCraft can only set it in a face it has. Every
  // @font-face the page declares under the family goes into figma/fonts/ (the canvas's font list:
  // the editor and the agents' reads load that folder) and into this module.
  const families = new Map<string, { faces: number; loaded: number }>()
  const familyName = (s: string) => s.trim().replace(/^['"]|['"]$/g, '').toLowerCase()
  const loadFamily = async (cssFamily: string) => {
    const name = familyName(cssFamily)
    if (families.has(name)) return
    const tally = { faces: 0, loaded: 0 }
    families.set(name, tally)
    const done = new Set<string>() // a face is declared once per width walked, and again in fetched sheets
    for (const face of faces) {
      if (familyName(face.family) !== name || done.has(face.src)) continue
      done.add(face.src)
      tally.faces++
      for (const url of faceFiles(face)) {
        const src = faceSource(url, job.pages[0].url, job.publicRoot)
        const from = src.path || src.url
        if (!from) continue
        try {
          const p = await cachedFont(from, () => (src.path ? readFileSync(src.path) : fetchBytes(src.url!)), fontDir, cssFamily, face.weight)
          await load(p, () => readFileSync(p))
          tally.loaded++
          break
        } catch { /* an unreadable file: the next source of this face */ }
      }
    }
  }
  const styleLabelFor = (weightStr: string, styleStr: string): string => {
    const w = parseInt(weightStr, 10) || 400
    const italic = /italic|oblique/i.test(styleStr)
    const base =
      w >= 850 ? 'Black' :
      w >= 750 ? 'ExtraBold' :
      w >= 650 ? 'Bold' :
      w >= 550 ? 'SemiBold' :
      w >= 450 ? 'Medium' :
      w <= 150 ? 'Thin' :
      w <= 250 ? 'ExtraLight' :
      w <= 350 ? 'Light' : 'Regular'
    return italic ? (base === 'Regular' ? 'Italic' : `${base} Italic`) : base
  }
  // italic text in a family without an italic: the browser slants the upright letters, so does a font made here
  const slanted = async (file: string, weight: string): Promise<{ file: string; face: { family: string; style: string } } | null> => {
    const w = parseInt(weight, 10) || 400, style = styleLabelFor(weight, 'italic')
    const src = readFileSync(file), p = join(fontDir, `slanted-${createHash('sha256').update(src).digest('hex').slice(0, 12)}-${w}.ttf`)
    if (!existsSync(p)) { let made: Buffer | null = null; try { made = obliqueFont(src, w, style) } catch { /* not a TrueType outline font this reader understands */ } if (!made) return null; writeFileSync(p, made) }
    const fams = await load(p, () => readFileSync(p))
    return fams.length ? { file: p, face: { family: fams[0], style } } : null
  }
  const fonts: CanvasFont[] = []
  for (const [key, info] of keyInfo) {
    const [family, weight, style, stretch] = key.split('|')
    const f: CanvasFont = { key, file: null, postscript: null, face: null }
    let loadedFamilies: string[] = []
    const installedFamily = installedOf.get(family)
    if (installedFamily) {
      // a font installed on the computer: the face the browser picks for this weight and slant (CSS
      // matching) among the family's faces, its file as the measuring tab handed it over
      const all = facesOf.get(installedFamily) || []
      const pick = cssFaceMatch(all, parseInt(weight, 10) || 400, /italic|oblique/i.test(style))
      const file = pick && installedFontFile(fontDir, pick.sha)
      if (!pick || !file) throw new Error(`"${family}" is drawn with ${installedFamily}, installed on the computer, but its file isn't in figma/fonts — the browser didn't hand it over`)
      for (const other of all) { const p = installedFontFile(fontDir, other.sha); if (p) await load(p, () => readFileSync(p)) } // the whole family
      loadedFamilies = await load(file, () => readFileSync(file))
      f.file = file
      f.source = `installed: ${pick.fullName}`
      f.postscript = pick.postscript
      f.face = JSON.parse(design.face(pick.postscript)) || { family: pick.family, style: pick.style }
      if (/italic|oblique/i.test(style) && !/italic|oblique/i.test(pick.style)) { const sl = await slanted(file, weight); if (sl) { f.file = sl.file; f.face = sl.face } }
      fonts.push(f)
      continue
    }
    try {
      const { face } = matchFace({ family, weight, style, stretch }, faces)
      const urls = face ? faceFiles(face) : []
      if (!urls.length) {
        f.missing = 'no @font-face for it'
      } else {
        let lastMissing = 'no @font-face for it'
        for (const url of urls) {
          const src = faceSource(url, job.pages[0].url, job.publicRoot)
          const from = src.path || src.url
          if (from) {
            const p = await cachedFont(from, () => (src.path ? readFileSync(src.path) : fetchBytes(src.url!)), fontDir, family, weight)
            loadedFamilies = await load(p, () => readFileSync(p))
            f.file = p
            f.source = src.path ? src.path.replace(job.publicRoot, '') : src.url
            delete f.missing
            break
          } else if (src.missing) {
            lastMissing = src.missing
          }
        }
        if (!f.file) f.missing = lastMissing
        if (face) await loadFamily(face.family)
      }
    } catch (e) { f.missing = 'load failed: ' + (e as Error).message.slice(0, 120) }
    if (f.file && /italic|oblique/i.test(style)) {
      const { face } = matchFace({ family, weight, style, stretch }, faces)
      const sl = face && !/italic|oblique/i.test(face.style) ? await slanted(f.file, weight) : null
      if (sl) { f.file = sl.file; f.face = sl.face; fonts.push(f); continue }
    }
    if (f.file && loadedFamilies.length && !loadedFamilies.includes(info.family)) {
      f.face = { family: loadedFamilies[0], style: styleLabelFor(weight, style) }
    }
    fonts.push(f)
  }

  // name every text by the face FigCraft loaded; record the file (or the installed family) on the layer
  const byKey = new Map(fonts.map(f => [f.key, f]))
  const rename = new Map<string, string>() // the walk's family → FigCraft's, where they differ
  for (const f of fonts) if (f.face) { const from = keyInfo.get(f.key)!.family; if (from !== f.face.family) rename.set(from, f.face.family) }
  // A run is named by its own face: the walk's family, weight and slant → the face loaded for it.
  const faceOf = new Map<string, { family: string; style: string }>()
  for (const f of fonts) if (f.face) { const i = keyInfo.get(f.key)!; faceOf.set(`${i.family}|${i.weight}|${!!i.italic}`, f.face) }
  for (const root of [...roots, ...stateRoots]) walkTree(root, n => {
    if (n.type !== 'TEXT') return
    const f = byKey.get(n.pluginData?.oskar?.font)
    if (f?.file) n.pluginData.oskar.fontFile = f.file.replace(job.publicRoot, '')
    if (f?.face) { n.style.fontFamily = f.face.family; n.style.fontStyle = f.face.style }
    for (const o of Object.values(n.styleOverrideTable || {}) as Node[]) {
      const own = o.fontFamily && faceOf.get(`${o.fontFamily}|${o.fontWeight}|${!!o.italic}`)
      if (own) { o.fontFamily = own.family; o.fontStyle = own.style }
      else if (o.fontFamily && rename.has(o.fontFamily)) o.fontFamily = rename.get(o.fontFamily)
    }
  })

  // ---- single characters the browser borrowed from an installed font (an arrow, a star, an emoji): the first
  // family it can have been that has the character on this machine, its file beside the others, its own run in the text
  {
    const texts: Node[] = []
    for (const root of [...roots, ...stateRoots]) walkTree(root, n => { if (n.type === 'TEXT' && n.pluginData?.oskar?.lent) texts.push(n) })
    const machine = texts.length ? installedFaces() : []
    const faceFor = new Map<string, { family: string; file: string; bold: boolean } | null>()
    const lender = (cp: number, families: string[]) => {
      const k = cp + '|' + families.join()
      if (!faceFor.has(k)) {
        let hit: { family: string; file: string; bold: boolean } | null = null
        for (const fam of families) { const f = familyFaces(fam, machine).find(x => /^(regular|book|roman)?$/i.test(x.style)) || familyFaces(fam, machine)[0]; if (f && hasGlyph(f.file, cp)) { hit = { family: f.family, file: f.file, bold: familyFaces(fam, machine).some(x => /^bold$/i.test(x.style) && x.file === f.file) }; break } }
        faceFor.set(k, hit)
      }
      return faceFor.get(k)!
    }
    const emoji = new Map<string, Set<number>>() // an emoji font's file → the emoji used
    const plain = new Map<string, string>() // another font's file → its family
    const runs: { n: Node; at: Map<string, string> }[] = [], hasBold = new Set<string>()
    for (const n of texts) {
      const lent = JSON.parse(n.pluginData.oskar.lent) as Record<string, string[]>
      delete n.pluginData.oskar.lent
      const at = new Map<string, string>()
      for (const [ch, fams] of Object.entries(lent)) {
        const cp = ch.codePointAt(0)!, f = lender(cp, fams)
        if (!f) continue
        at.set(ch, f.family)
        if (f.bold) hasBold.add(f.family)
        if (/emoji/i.test(f.family)) { if (!emoji.has(f.file)) emoji.set(f.file, new Set()); emoji.get(f.file)!.add(cp) } else plain.set(f.file, f.family)
      }
      if (at.size) runs.push({ n, at })
    }
    mkdirSync(fontDir, { recursive: true })
    const keep = async (name: string, bytes: Buffer) => { const p = join(fontDir, name); if (!existsSync(p)) writeFileSync(p, bytes); await load(p, () => readFileSync(p)) }
    for (const [file, family] of plain) await keep(`${family.replace(/[^A-Za-z0-9]+/g, '-')}-${createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 12)}${extname(file).toLowerCase()}`, readFileSync(file))
    for (const [file, cps] of emoji) {
      // one emoji font per session, growing: what its pages used so far and what this one uses
      const list = join(fontDir, 'emoji.json')
      const all = new Set<number>([...(existsSync(list) ? JSON.parse(readFileSync(list, 'utf8')) as number[] : []), ...cps])
      const font = emojiFont(file, [...all])
      if (!font) continue
      const p = join(fontDir, 'Apple-Color-Emoji-used.ttf')
      writeFileSync(p, font); writeFileSync(list, JSON.stringify([...all].sort((a, b) => a - b)))
      await load(p, () => readFileSync(p))
    }
    for (const { n, at } of runs) {
      const table = n.styleOverrideTable = n.styleOverrideTable || {}
      const over: number[] = n.characterStyleOverrides?.length ? n.characterStyleOverrides : Array(n.characters.length).fill(0)
      const ids = new Map<string, number>()
      let i = 0
      for (const ch of n.characters as string) {
        const fam = at.get(ch)
        if (fam) {
          const k = over[i] + '|' + fam
          if (!ids.has(k)) { const id = Math.max(0, ...Object.keys(table).map(Number)) + 1; const own = over[i] ? table[over[i]] : null, w = own?.fontWeight ?? n.style.fontWeight ?? 400, bold = w >= 600 && hasBold.has(fam); table[id] = { ...(own || { fontSize: n.style.fontSize, letterSpacing: n.style.letterSpacing }), fontFamily: fam, fontStyle: bold ? 'Bold' : 'Regular', fontWeight: bold ? 700 : 400, italic: false }; ids.set(k, id) }
          for (let k2 = 0; k2 < ch.length; k2++) over[i + k2] = ids.get(k)!
        }
        i += ch.length
      }
      n.characterStyleOverrides = over
    }
  }

  // ---- a captured page becomes a prototype: each width its own canvas page with its own flow
  const proto = captured.length > 0
  // ---- else the widths side by side, 160 px apart (per canvas page)
  if (!proto) for (const w of walked) {
    let x = 0
    for (const root of w.roots) {
      const dx = x - root.absoluteBoundingBox.x
      walkTree(root, n => { if (n.absoluteBoundingBox) n.absoluteBoundingBox.x += dx })
      x += root.absoluteBoundingBox.width + 160
    }
  }
  const canvasBg = { r: 0.9, g: 0.9, b: 0.9, a: 1 }
  const canvases = multi
    ? walked.map((w, pi) => ({ id: `0:${pi + 1}`, name: `${w.page}${w.title ? ` — ${w.title}` : ''}`, type: 'CANVAS', backgroundColor: canvasBg, children: w.roots }))
    : [{ id: '0:1', name: title, type: 'CANVAS', backgroundColor: canvasBg, children: roots }]
  // a timeline's soundtrack (WP-INTERACTIVE-PROTOTYPES, cinematics): one WAV beside the copy, played by the
  // prototype from the timeline's first beat (the same sound at every width)
  let sound: string | undefined
  const track = captured.flatMap(c => c.timelines || []).find(t => t.sound)?.sound
  if (track && job.out.startsWith(job.publicRoot + '/')) {
    const wav = job.out.replace(/\.figcraft$/, '.sound.wav')
    writeFileSync(wav, Buffer.from(track.wav, 'base64'))
    sound = '/' + wav.slice(job.publicRoot.length + 1).split('/').map(encodeURIComponent).join('/')
  }
  const file = proto
    ? buildPrototype(title, captured, sound, pageHref)
    : { name: multi ? `${title} — site` : title, document: { id: '0:0', name: 'Document', type: 'DOCUMENT', children: canvases }, components: {}, componentSets: {}, styles: {}, schemaVersion: 0 }

  const imported: Uint8Array = design.import_page(JSON.stringify(file), images)

  // ---- what the copy was made from, and what the walk itself leaves (F3.5)
  // Every frame is marked ready for dev (FigCraft then lists what's edited since: design_changes) and
  // stamped with its page's stamp AS MEASURED (lib/canvas/measure-jobs.ts). The baseline is every
  // anchored layer against the element the page measured: the differences the walk leaves, which the
  // exit compare subtracts.
  const h = design.open(imported)
  // every canvas page's top frames (design.frames lists only the current page; a site file has many)
  const pagesInfo = (JSON.parse(design.inspect_assets(h)).pages || []) as { id: number; topFrames: { id: number; name: string }[] }[]
  // everything that was built is in the file: FigCraft's reader leaves out what is past its limit without a word
  ;(file.document.children as Node[]).forEach((cv, i) => {
    const built = (cv.children || []).length, got = pagesInfo[i]?.topFrames?.length ?? 0
    if (got < built) throw new Error(`${job.pages[0].page} is too large for one file: of "${cv.name}" ${got} of ${built} frames and components are in it`)
  })
  const frameGroups = proto
    ? [{ w: walked[0], frames: pagesInfo.map(p => p.topFrames?.[0]).filter(Boolean) as { id: number; name: string }[] }]
    : walked.map((w, pi) => ({ w, frames: (pagesInfo[pi]?.topFrames || []) as { id: number; name: string }[] }))
  const frames = frameGroups.flatMap(g => g.frames)
  const stamp = multi ? undefined : walked[0]?.stamp
  const atOpen = { 'oskar.framesAtOpen': JSON.stringify(frames.map(f => f.id)), 'oskar.variablesAtOpen': variablesHash(design.tokens(h)) }
  for (const g of frameGroups) {
    for (const f of g.frames) {
      design.ready(h, BigInt(f.id))
      design.mark(h, BigInt(f.id), JSON.stringify({ ...(g.w.stamp ? { 'oskar.stamp': g.w.stamp } : {}), ...(multi ? { 'oskar.page': g.w.page } : {}), ...(proto ? { 'oskar.proto': PROTO_VERSION } : {}), ...atOpen }))
    }
  }
  const doc = parseCopy(Buffer.from(design.save(h)))
  const baseline: CanvasResult['baseline'] = []
  for (const w of walked) {
    const screens = proto ? doc.pages.map(pid => topFrames({ ...doc, pages: [pid] } as CopyDoc)[0]).filter(Boolean) : topFrames(doc, multi ? w.page : undefined)
    screens.forEach((frame, i) => {
      const root = w.roots[i]
      if (!root) return
      const diffs = structuralDiff(doc, frame, root)
      design.mark(h, BigInt(frame.id), JSON.stringify({ 'oskar.baseline': JSON.stringify(diffs) }))
      baseline.push({ frame: multi ? `${w.page} · ${frame.name}` : frame.name, anchors: canvasAnchors(doc, frame).size, entries: diffs.length })
    })
  }
  // The copy equals the page as of now: the status pill reads "Synced" until the editor saves it later
  // (lib/canvas/status.ts compares the copy's mtime with this mark).
  const syncedAt = new Date().toISOString()
  for (const f of frames) design.mark(h, BigInt(f.id), JSON.stringify({ 'oskar.syncedAt': syncedAt }))
  // the cover: FigCraft draws the first frame (no browser, no screenshot) → <name>.thumb.png beside the
  // copy; Studio's cards and the admin's vibe thumbnails read it (/api/admin/thumbnail)
  const cover = async (frameId: number, path: string) => {
    try { await writeCover(design, h, frameId, path) } catch { /* cover optional */ }
  }
  if (frames[0]) await cover(frames[0].id, job.out.replace(/\.figcraft$/, '.thumb.png'))
  // a site file: each page's own cover too (figma/<page>.thumb.png — what /api/admin/thumbnail reads)
  if (multi) for (const g of frameGroups) if (g.frames[0]) await cover(g.frames[0].id, join(dirname(job.out), `${basename(g.w.page.replace(/^\//, '') || 'index', extname(g.w.page)) || 'page'}.thumb.png`))
  const bytes: Uint8Array = design.save(h)
  design.close(h)
  mkdirSync(dirname(job.out), { recursive: true })
  const tmp = job.out + '.tmp-' + process.pid
  writeFileSync(tmp, bytes)
  utimesSync(tmp, new Date(syncedAt), new Date(syncedAt)) // a later file time is somebody's save (lib/canvas/copy.ts hasEdits)
  renameSync(tmp, job.out)

  const result: CanvasResult = { out: job.out, bytes: bytes.length, ms: Date.now() - t0, widths, fonts, families: Object.fromEntries(families), stamp, baseline, placeholders }
  writeFileSync(job.resultPath, JSON.stringify(result))
}

main().catch((e) => {
  process.stderr.write('canvas-worker fatal: ' + (e && e.stack ? e.stack : String(e)) + '\n')
  process.exit(1)
})
