// ============================================================================
// scripts/canvas-worker-entry.ts — a vibe page into a FigCraft working copy (F2).
//
// Runs in a FRESH node process, like the capture worker: the Next server can't load puppeteer, and the
// design module peaks at several hundred MB on a big page (craft/F0-RESULTS.md, F0.5) — a worker per
// job gives that memory back when it exits.
//
// One job: open the vibe in Chrome at each width, walk it (lib/canvas/walk.ts, level two), find the
// font FILE every text uses (Chrome's own report for the node, then the page's @font-face rules), load
// those files into the design module so FigCraft measures text with the faces the browser used, set
// the three walked pages side by side as three frames, and write `<session>/figma/<name>.figcraft`.
//
// esbuild-bundled → scripts/canvas-worker.cjs (puppeteer EXTERNAL). The design module
// (scripts/craft/craft_design.js + .wasm, built by craft/build.sh on the MacBook) is required at run
// time from the working directory. Invoked with one JSON arg (CanvasJob); writes a CanvasResult to
// job.resultPath; exits non-zero with the error on stderr if it throws.
// ============================================================================
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, dirname, extname, basename } from 'node:path'
import { homedir } from 'node:os'
import { createRequire } from 'node:module'
import puppeteer, { type Page } from 'puppeteer'
import { walkPage } from '../lib/canvas/walk'
import { matchFace, faceFiles, parseCssImports, parseFontFaces, type FontFace } from '../lib/canvas/font-match'
import { findBinary } from '../lib/cli-paths'
import { pageStamp } from '../lib/canvas/stamp'
import { parseCopy, sections, topFrames } from '../lib/canvas/copy'
import sharp from 'sharp'

export interface CanvasJob {
  url: string // the vibe page, served (fonts and images resolve against it)
  widths: number[] // e.g. [1440, 768, 390]
  out: string // <session>/figma/<name>.figcraft
  publicRoot: string // public/ — a same-origin font's OTF/TTF twin is looked up on disk
  resultPath: string
  shotsDir?: string // tests only: the browser's full-page PNG per width
  pageFile?: string // the page on disk: its stamp goes on the copy (F3.5)
  /** A production SITE file (Ralph 2026-12-01): every production page walked into ONE document,
   *  one canvas page each. `page` = the session path (`index.html`) or app route (`/crm`); every frame
   *  is marked `oskar.page` with it, and stamped with its own page's stamp. */
  pages?: { url: string; page: string; pageFile?: string }[]
}

export interface CanvasFont {
  key: string // family stack|weight|style|stretch, as the page asks for it
  file: string | null // the file loaded (a path; a font from another origin is its copy in <session>/figma/fonts)
  source?: string // where a cached copy came from
  postscript: string | null // Chrome's name for the face it used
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
  baseline: { frame: string; sections: number; entries: number; ms: number }[]
}

const SYSTEM_FONT_DIRS = ['/System/Library/Fonts', '/System/Library/Fonts/Supplemental', '/Library/Fonts', join(homedir(), 'Library/Fonts'), '/usr/share/fonts', join(homedir(), '.fonts')]
const STYLE_WORDS = /^(regular|roman|normal|bold|italic|oblique|ital|light|extralight|ultralight|hairline|medium|semibold|demibold|extrabold|ultrabold|black|heavy|thin|condensed|compressed|narrow|wide|expanded|extended|book|mt|std|pro|display|text|variablefont|variable|vf|slnt|wght|opsz|wdth)*$/

/** macOS / CSS generic & system-UI font names whose files on disk don't share the CSS name. */
const SYSTEM_FONT_ALIASES: Record<string, string[]> = {
  'applesystem': ['/System/Library/Fonts/SFNS.ttf', '/System/Library/Fonts/SFNSItalic.ttf'],
  'blinkmacsystemfont': ['/System/Library/Fonts/SFNS.ttf', '/System/Library/Fonts/SFNSItalic.ttf'],
  'systemui': ['/System/Library/Fonts/SFNS.ttf', '/System/Library/Fonts/SFNSItalic.ttf'],
  'uisansserif': ['/System/Library/Fonts/SFNS.ttf', '/System/Library/Fonts/SFNSItalic.ttf'],
  'sfns': ['/System/Library/Fonts/SFNS.ttf', '/System/Library/Fonts/SFNSItalic.ttf'],
  'sfnstext': ['/System/Library/Fonts/SFNS.ttf', '/System/Library/Fonts/SFNSItalic.ttf'],
  'sfnsdisplay': ['/System/Library/Fonts/SFNS.ttf', '/System/Library/Fonts/SFNSItalic.ttf'],
  'sfpro': ['/System/Library/Fonts/SFNS.ttf', '/System/Library/Fonts/SFNSItalic.ttf'],
  'sfprotext': ['/System/Library/Fonts/SFNS.ttf', '/System/Library/Fonts/SFNSItalic.ttf'],
  'sfprodisplay': ['/System/Library/Fonts/SFNS.ttf', '/System/Library/Fonts/SFNSItalic.ttf'],
  'applesystemuifont': ['/System/Library/Fonts/SFNS.ttf', '/System/Library/Fonts/SFNSItalic.ttf'],
  'systemfont': ['/System/Library/Fonts/SFNS.ttf', '/System/Library/Fonts/SFNSItalic.ttf'],
  'sfnsmono': ['/System/Library/Fonts/SFNSMono.ttf', '/System/Library/Fonts/SFNSMonoItalic.ttf', '/System/Library/Fonts/Menlo.ttc'],
  'sfmono': ['/System/Library/Fonts/SFNSMono.ttf', '/System/Library/Fonts/SFNSMonoItalic.ttf', '/System/Library/Fonts/Menlo.ttc'],
  'applesystemuifontmonospaced': ['/System/Library/Fonts/SFNSMono.ttf', '/System/Library/Fonts/SFNSMonoItalic.ttf', '/System/Library/Fonts/Menlo.ttc'],
  'uimonospace': ['/System/Library/Fonts/SFNSMono.ttf', '/System/Library/Fonts/SFNSMonoItalic.ttf', '/System/Library/Fonts/Menlo.ttc'],
  'sfnsrounded': ['/System/Library/Fonts/SFNSRounded.ttf'],
  'uirounded': ['/System/Library/Fonts/SFNSRounded.ttf'],
  'uiserif': ['/System/Library/Fonts/NewYork.ttf', '/System/Library/Fonts/NewYorkItalic.ttf', '/System/Library/Fonts/Times.ttc'],
  'newyork': ['/System/Library/Fonts/NewYork.ttf', '/System/Library/Fonts/NewYorkItalic.ttf'],
  'sansserif': ['/System/Library/Fonts/HelveticaNeue.ttc', '/System/Library/Fonts/Helvetica.ttc', '/System/Library/Fonts/Supplemental/Arial.ttf'],
  'serif': ['/System/Library/Fonts/Times.ttc', '/System/Library/Fonts/Supplemental/Georgia.ttf'],
  'monospace': ['/System/Library/Fonts/Menlo.ttc', '/System/Library/Fonts/SFNSMono.ttf'],
}

type Node = Record<string, any>
const walkTree = (n: Node, f: (n: Node) => void) => { f(n); for (const c of n.children || []) walkTree(c, f) }

/** A font installed on this computer, by family: `Palatino` → Palatino.ttc, `-apple-system` → SFNS.ttf,
 *  `Inter` → Inter-VariableFont_slnt,wght.ttf. Only files matching the family (plus style/axis words)
 *  or an explicit OS alias count; load_font then confirms the family is inside it. */
function systemFontFiles(family: string): string[] {
  const want = family.toLowerCase().replace(/[^a-z0-9]/g, '')
  if (!want) return []
  const out: string[] = []
  const seen = new Set<string>()
  const push = (p: string) => { if (!seen.has(p) && existsSync(p)) { seen.add(p); out.push(p) } }
  const aliased = SYSTEM_FONT_ALIASES[want]
  if (aliased) {
    for (const p of aliased) push(p)
    if (out.length) return out
  }
  for (const dir of SYSTEM_FONT_DIRS) {
    let names: string[] = []
    try { names = readdirSync(dir) } catch { continue }
    for (const f of names) {
      if (!/\.(ttf|otf|ttc|otc)$/i.test(f)) continue
      const n = basename(f, extname(f)).toLowerCase().replace(/[^a-z0-9]/g, '')
      if (n === want || (n.startsWith(want) && STYLE_WORDS.test(n.slice(want.length)))) push(join(dir, f))
    }
  }
  return out
}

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

async function reveal(page: Page) {
  // bring scroll-revealed parts into their shown state, then back to the top
  await page.evaluate(async () => {
    const h = document.documentElement.scrollHeight
    for (let y = 0; y < h; y += 500) { window.scrollTo(0, y); await new Promise(r => setTimeout(r, 120)) }
    window.scrollTo(0, 0)
    await document.fonts.ready
    await new Promise(r => setTimeout(r, 1500))
  })
}

/** Chrome's own report: the face that drew most of each element's text. */
async function platformFonts(page: Page, selectors: Map<string, string>): Promise<Map<string, { family: string; postscript: string; custom: boolean }>> {
  const cdp = await page.createCDPSession()
  await cdp.send('DOM.enable'); await cdp.send('CSS.enable')
  const { root } = await cdp.send('DOM.getDocument', { depth: 0 })
  const out = new Map<string, { family: string; postscript: string; custom: boolean }>()
  for (const [key, selector] of selectors) {
    try {
      const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector })
      if (!nodeId) continue
      // Asked about an element, Chrome counts the text of the tags inside it too (two levels down):
      // a bold headline that is mostly an italic <em> came back as Bold Italic. The element's own
      // text is asked about; an element with none of its own (its text sits in one inline child) as a whole.
      let ask = nodeId
      const { object } = await cdp.send('DOM.resolveNode', { nodeId })
      const own = await cdp.send('Runtime.callFunctionOn', { objectId: object.objectId!, functionDeclaration: 'function () { for (const c of this.childNodes) if (c.nodeType === 3 && c.textContent.trim()) return c; return null }' })
      if (own.result.objectId) ask = (await cdp.send('DOM.requestNode', { objectId: own.result.objectId })).nodeId || nodeId
      const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId: ask })
      const top = [...fonts].sort((a, b) => b.glyphCount - a.glyphCount)[0]
      if (top) out.set(key, { family: top.familyName, postscript: top.postScriptName, custom: top.isCustomFont })
    } catch { /* an element the walk saw but CDP can't find: CSS matching decides */ }
  }
  await cdp.detach()
  return out
}

/** The variables as they are, as one hash: the exit compares it with the one taken at open. */
function variablesHash(tokens: string): string {
  return createHash('sha256').update(tokens).digest('hex').slice(0, 16)
}

const frameName = (w: number) => (w >= 1024 ? 'Desktop' : w >= 600 ? 'Tablet' : 'Mobile') + ' ' + w

// ---- reading a working copy for the agents (F3.4: design_context, design_compare, design_audit) ----

export type ReadJob =
  | { mode: 'context'; copy: string; resultPath: string; ids?: number[]; selectors?: string[] }
  | { mode: 'audit'; copy: string; resultPath: string }
  | { mode: 'compare'; copy: string; resultPath: string; url: string }
  | { mode: 'inspect_assets'; copy: string; resultPath: string }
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
    sections: number
    // differences the walk didn't leave (the baseline): what the page and the canvas disagree on now
    newDifferences: { section: string; id: number; kind: string; percent: number | null; selector: string | null }[]
    // a text on the canvas that the page doesn't show at its element (the pixel compare can miss these, F0.9)
    textMismatches: { selector: string; canvas: string; page: string }[]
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
      // the page as the browser draws it now, against the canvas copy, section by section at each width
      let executablePath = findBinary('chromium')
      if (!existsSync(executablePath)) executablePath = await puppeteer.executablePath()
      const browser = await puppeteer.launch({ headless: true, executablePath, args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'] })
      const frames: CompareResult['frames'] = []
      try {
        for (const frame of topFrames(doc)) {
          // only the widths Ralph changed on the canvas: a frame he left alone still shows the page as it was
          // walked, and the page has since taken edits made in another frame (one DOM, three frames)
          const edits = JSON.parse(design.changes(h, BigInt(frame.id)))
          if (!((edits.added || 0) + (edits.modified || 0) + (edits.removed || 0))) continue
          const width = Number(frame.plugin_data?.['oskar.viewport']) || 1440
          const page = await browser.newPage()
          await page.setViewport({ width, height: 900, deviceScaleFactor: 1 })
          await page.goto(job.url, { waitUntil: 'networkidle2', timeout: 60_000 })
          await reveal(page)
          const shot = Buffer.from(await page.screenshot({ fullPage: true }))
          const meta = await sharp(shot).metadata()
          const newDifferences: CompareResult['frames'][number]['newDifferences'] = []
          const secs = sections(doc, frame)
          for (const s of secs) {
            const left = Math.max(0, Math.round(s.x)), top = Math.max(0, Math.round(s.y))
            const w = Math.min(Math.round(s.width), (meta.width || 0) - left), hh = Math.min(Math.round(s.height), (meta.height || 0) - top)
            if (w < 1 || hh < 1) continue
            const crop = await sharp(shot).extract({ left, top, width: w, height: hh }).png().toBuffer()
            const now = (JSON.parse(design.compare(h, BigInt(s.node.id), new Uint8Array(crop), 1.0)).differences || []) as { id: number; kind: string; percent?: number }[]
            const base = JSON.parse(s.node.plugin_data?.['oskar.baseline'] || '[]') as { id: number; kind: string; percent: number | null }[]
            for (const d of now) {
              const was = base.find(b => b.id === d.id && b.kind === d.kind)
              if (was && !((d.percent ?? 0) - (was.percent ?? 0) > 10)) continue // the walk left this one: not WebDev's
              newDifferences.push({ section: s.node.name, id: d.id, kind: d.kind, percent: d.percent ?? null, selector: selectorOf(doc, d.id) })
            }
          }
          // every text on the canvas, at its element on the page (whitespace aside; the element may hold more)
          const texts = Object.values(doc.nodes).filter(n => n.type === 'text' && n.plugin_data?.['oskar.selector'] && (n as any).characters && isIn(doc, n.id, frame.id))
          const pageTexts: Record<string, string> = await page.evaluate((sels: string[]) => Object.fromEntries(sels.map(s => [s, ((document.querySelector(s) as HTMLElement | null)?.innerText || '').replace(/\s+/g, ' ').trim()])), [...new Set(texts.map(n => n.plugin_data!['oskar.selector']))])
          const textMismatches: CompareResult['frames'][number]['textMismatches'] = []
          for (const n of texts) {
            const sel = n.plugin_data!['oskar.selector'], canvas = String((n as any).characters).replace(/\s+/g, ' ').trim()
            if (canvas && !(pageTexts[sel] || '').toLowerCase().includes(canvas.toLowerCase())) textMismatches.push({ selector: sel, canvas, page: (pageTexts[sel] || '').slice(0, 200) })
          }
          frames.push({ name: frame.name, width, sections: secs.length, newDifferences, textMismatches })
          await page.close()
        }
      } finally {
        await browser.close().catch(() => {})
      }
      out = { clean: frames.every(f => !f.newDifferences.length && !f.textMismatches.length), frames, ms: Date.now() - t0 } satisfies CompareResult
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

  let executablePath = findBinary('chromium')
  if (!existsSync(executablePath)) executablePath = await puppeteer.executablePath()
  const browser = await puppeteer.launch({
    headless: true, executablePath,
    env: { ...process.env, LD_LIBRARY_PATH: [join(homedir(), 'lib'), process.env.LD_LIBRARY_PATH].filter(Boolean).join(':') },
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--no-first-run', '--no-default-browser-check'],
  })

  const roots: Node[] = []
  const shots: Buffer[] = [] // full-page screenshots, one per width (per page, in order)
  // one entry per walked page: a single page's working copy, or every page of a production site
  const pageJobs = job.pages?.length ? job.pages : [{ url: job.url, page: '', pageFile: job.pageFile }]
  const multi = !!job.pages?.length
  if (!job.url) job.url = pageJobs[0].url
  const walked: { page: string; pageFile?: string; title: string; roots: Node[]; shots: Buffer[] }[] = []
  const images: Record<string, Uint8Array> = {}
  const widths: CanvasResult['widths'] = []
  const faces: FontFace[] = []
  const sheetsRead = new Set<string>()
  const keyInfo = new Map<string, { selector: string; family: string; weight: number; italic: boolean }>()
  const chrome = new Map<string, { family: string; postscript: string; custom: boolean }>()
  let title = 'Vibe'

  try {
   for (const [pi, pj] of pageJobs.entries()) {
    const entry = { page: pj.page, pageFile: pj.pageFile, title: '', roots: [] as Node[], shots: [] as Buffer[] }
    walked.push(entry)
    for (const [i, width] of job.widths.entries()) {
      const page = await browser.newPage()
      await page.setViewport({ width, height: 900, deviceScaleFactor: 1 })
      await page.goto(pj.url, { waitUntil: 'networkidle2', timeout: 60_000 })
      await reveal(page)
      const res = await page.evaluate(walkPage, { level: 2, viewport: width }) as any
      title = res.file.name || title
      entry.title = res.file.name || entry.title
      const root: Node = res.file.document.children[0].children[0]
      // the page as the browser draws it at this width: the baseline's reference (and the tests')
      const shot = Buffer.from(await page.screenshot({ fullPage: true }))
      shots.push(shot)
      entry.shots.push(shot)
      if (job.shotsDir) { mkdirSync(job.shotsDir, { recursive: true }); writeFileSync(join(job.shotsDir, `${multi ? `p${pi}-` : ''}w${width}.png`), shot) }

      // ids and element shots restart per page: make them unique per width (and per page in a site file)
      const prefix = `${pi * job.widths.length + i + 1}:`
      const shotKey = (k: string) => `${multi ? `p${pi}-` : ''}w${width}-${k}`
      const svgBox = new Map<string, { width: number; height: number }>()
      walkTree(root, n => {
        if (typeof n.id === 'string') n.id = prefix + n.id.slice(n.id.indexOf(':') + 1)
        for (const f of n.fills || []) if (f.imageRef && res.shots.includes(f.imageRef)) f.imageRef = shotKey(f.imageRef)
        const o = n.pluginData?.oskar
        if (o?.svg) { o.svg = shotKey(o.svg); svgBox.set(o.svg, n.absoluteBoundingBox) }
      })
      let got = 0, failed = 0
      for (const [k, src] of Object.entries(res.images as Record<string, string>)) {
        if (images[k]) { got++; continue }
        try { images[k] = new Uint8Array(await fetchBytes(new URL(src, pj.url).href)); got++ } catch { failed++ }
      }
      for (const [k, s] of Object.entries(res.svgs as Record<string, { src?: string; markup?: string }>)) {
        try {
          const box = svgBox.get(shotKey(k))!
          const text = s.markup ?? sizeSvg((await fetchBytes(new URL(s.src!, pj.url).href)).toString('utf8'), box.width, box.height)
          images[shotKey(k)] = new Uint8Array(Buffer.from(text, 'utf8')); got++
        } catch { failed++ }
      }
      for (const k of res.shots as string[]) {
        try { const h = await page.$(`[data-fcw="${k}"]`); images[shotKey(k)] = new Uint8Array(await h!.screenshot()); got++ } catch { failed++ }
      }

      // the font each text asks for, and the element Chrome can tell us about
      const fresh = new Map<string, string>()
      walkTree(root, n => {
        const o = n.pluginData?.oskar
        if (n.type !== 'TEXT' || !o?.font || keyInfo.has(o.font)) return
        keyInfo.set(o.font, { selector: o.selector, family: n.style.fontFamily, weight: n.style.fontWeight, italic: !!n.style.italic })
        fresh.set(o.font, o.selector)
      })
      // …and the font of every run set in another face than its text (an <em>, a <strong>)
      for (const [k, v] of Object.entries((res.runFonts || {}) as Record<string, { selector: string; family: string; weight: number; italic: boolean }>)) {
        if (keyInfo.has(k)) continue
        keyInfo.set(k, v)
        fresh.set(k, v.selector)
      }
      for (const [k, v] of await platformFonts(page, fresh)) chrome.set(k, v)
      for (const f of res.fontFaces as FontFace[]) faces.push(f)
      // Recursively fetch cross-origin stylesheets (including @import rules such as Google Fonts inside styles.css)
      const sheetQueue: Array<{ href: string; depth: number }> = (res.crossOriginSheets as string[]).map(href => ({ href, depth: 0 }))
      while (sheetQueue.length) {
        const { href, depth } = sheetQueue.shift()!
        if (!href || sheetsRead.has(href) || depth > 4) continue
        sheetsRead.add(href)
        try {
          // a plain agent gets Google's full TTF per weight instead of WOFF2 cut per script
          const cssText = await (await fetch(href, { headers: { 'user-agent': 'node' } })).text()
          faces.push(...parseFontFaces(cssText, href))
          for (const nested of parseCssImports(cssText, href)) {
            if (!sheetsRead.has(nested)) sheetQueue.push({ href: nested, depth: depth + 1 })
          }
        } catch { /* unreadable sheet: its faces stay unresolved */ }
      }

      root.name = frameName(width)
      widths.push({ width, height: res.H, frameName: multi ? `${pj.page} · ${root.name}` : root.name, stats: res.stats, images: { got, failed } })
      roots.push(root)
      entry.roots.push(root)
      await page.close()
    }
   }
  } finally {
    await browser.close().catch(() => {})
  }

  // ---- fonts: the file per face, loaded once, then FigCraft's name for the face
  const loaded = new Map<string, string[]>() // file → families
  const load = async (file: string, read: () => Promise<Buffer> | Buffer) => {
    if (!loaded.has(file)) loaded.set(file, JSON.parse(design.load_font(new Uint8Array(await read()))))
    return loaded.get(file)!
  }
  const tryLoadSystemFamily = async (famName: string, weight: string): Promise<{ file: string; source: string; families: string[] } | null> => {
    let lastFile: string | null = null
    let lastSource: string | null = null
    let lastFamilies: string[] = []
    for (const p of systemFontFiles(famName)) {
      const fams = await load(p, () => readFileSync(p))
      if (!fams.length) continue
      lastFile = await cachedFont(p, () => readFileSync(p), join(dirname(job.out), 'fonts'), famName, weight)
      lastSource = p
      lastFamilies = fams
    }
    return lastFile && lastSource ? { file: lastFile, source: lastSource, families: lastFamilies } : null
  }
  // The whole family, not only the faces this page happens to draw with (Ralph, 1 Dec): the canvas
  // is where a word gets made bold or italic, and FigCraft can only set it in a face it has. Every
  // @font-face the page declares under the family goes into figma/fonts/ (the canvas's font list:
  // the editor and the agents' reads load that folder) and into this module. An installed family
  // already comes whole (tryLoadSystemFamily takes every file of it).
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
        const src = faceSource(url, job.url, job.publicRoot)
        const from = src.path || src.url
        if (!from) continue
        try {
          const p = await cachedFont(from, () => (src.path ? readFileSync(src.path) : fetchBytes(src.url!)), join(dirname(job.out), 'fonts'), cssFamily, face.weight)
          await load(p, () => readFileSync(p))
          tally.loaded++
          break
        } catch { /* an unreadable file: the next source of this face */ }
      }
    }
  }
  const styleLabelFor =(weightStr: string, styleStr: string): string => {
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
  const fonts: CanvasFont[] = []
  for (const [key, info] of keyInfo) {
    const [family, weight, style, stretch] = key.split('|')
    const seen = chrome.get(key)
    const f: CanvasFont = { key, file: null, postscript: seen?.postscript || null, face: null }
    let loadedFamilies: string[] = []
    try {
      const stackFamilies = family.split(',').map(s => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean)
      const trySystemStack = async (extraFirst?: string) => {
        const candidates = extraFirst ? [extraFirst, ...stackFamilies] : stackFamilies
        for (const cand of candidates) {
          const hit = await tryLoadSystemFamily(cand, weight)
          if (hit) {
            f.file = hit.file
            f.source = hit.source
            loadedFamilies = hit.families
            delete f.missing
            return true
          }
        }
        return false
      }
      if (seen && !seen.custom) {
        // A font installed on this Mac: its file goes into the session's figma/fonts/ like a web font's,
        // so the editor measures with the very file the walk measured with — no browser permission (the
        // built-in pane refuses Local Font Access, Safari has none), no text re-measured in a fallback
        // face (one edit re-lays out the page: 10 phantom changes on QAHWA, 29 Nov). figma/ is never
        // synced or deployed: the copy stays on this computer.
        if (!(await trySystemStack(seen.family))) {
          f.missing = `installed font "${seen.family}" not on this computer`
        }
      } else {
        const { face } = matchFace({ family, weight, style, stretch }, faces)
        const urls = face ? faceFiles(face) : []
        if (!urls.length) {
          f.missing = 'no @font-face for it'
        } else {
          let lastMissing = 'no @font-face for it'
          for (const url of urls) {
            const src = faceSource(url, job.url, job.publicRoot)
            const from = src.path || src.url
            if (from) {
              const p = await cachedFont(from, () => (src.path ? readFileSync(src.path) : fetchBytes(src.url!)), join(dirname(job.out), 'fonts'), family, weight)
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
        if (!f.file) {
          // No readable web face: fall back to the installed/system font Chrome actually uses across the CSS stack.
          await trySystemStack(seen?.family || info.family)
        }
      }
    } catch (e) { f.missing = 'load failed: ' + (e as Error).message.slice(0, 120) }
    if (f.postscript) f.face = JSON.parse(design.face(f.postscript))
    if (!f.face && f.file && loadedFamilies.length && !loadedFamilies.includes(info.family)) {
      f.face = { family: loadedFamilies[0], style: styleLabelFor(weight, style) }
    }
    fonts.push(f)
  }

  // name every text by the face FigCraft loaded; record the file on the layer
  const byKey = new Map(fonts.map(f => [f.key, f]))
  const rename = new Map<string, string>() // the walk's family → FigCraft's, where they differ
  for (const f of fonts) if (f.face) { const from = keyInfo.get(f.key)!.family; if (from !== f.face.family) rename.set(from, f.face.family) }
  // A run is named by its own face: the walk's family, weight and slant → the face Chrome drew it with.
  const faceOf = new Map<string, { family: string; style: string }>()
  for (const f of fonts) if (f.face) { const i = keyInfo.get(f.key)!; faceOf.set(`${i.family}|${i.weight}|${!!i.italic}`, f.face) }
  for (const root of roots) walkTree(root, n => {
    if (n.type !== 'TEXT') return
    const f = byKey.get(n.pluginData?.oskar?.font)
    if (f?.file) n.pluginData.oskar.fontFile = f.file.startsWith('/') && !f.file.startsWith(job.publicRoot) ? 'local:' + f.file : f.file.replace(job.publicRoot, '')
    if (f?.face) { n.style.fontFamily = f.face.family; n.style.fontStyle = f.face.style }
    for (const o of Object.values(n.styleOverrideTable || {}) as Node[]) {
      const own = o.fontFamily && faceOf.get(`${o.fontFamily}|${o.fontWeight}|${!!o.italic}`)
      if (own) { o.fontFamily = own.family; o.fontStyle = own.style }
      else if (o.fontFamily && rename.has(o.fontFamily)) o.fontFamily = rename.get(o.fontFamily)
    }
  })

  // ---- three frames side by side, 160 px apart (per canvas page)
  for (const w of walked) {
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
  const file = { name: multi ? `${title} — site` : title, document: { id: '0:0', name: 'Document', type: 'DOCUMENT', children: canvases }, components: {}, componentSets: {}, styles: {}, schemaVersion: 0 }

  const imported: Uint8Array = design.import_page(JSON.stringify(file), images)

  // ---- what the copy was made from, and what it looks like next to the page (F3.5)
  // Every frame is marked ready for dev (FigCraft then lists what's edited since: design_changes) and
  // stamped. The baseline is each section compared with its own crop of the page as the browser drew
  // it: the differences the walk itself leaves, which the exit check subtracts (by layer id and kind).
  const h = design.open(imported)
  // every canvas page's top frames (design.frames lists only the current page; a site file has many)
  const pagesInfo = (JSON.parse(design.inspect_assets(h)).pages || []) as { id: number; topFrames: { id: number; name: string }[] }[]
  const frameGroups = walked.map((w, pi) => ({ w, frames: (pagesInfo[pi]?.topFrames || []) as { id: number; name: string }[] }))
  const frames = frameGroups.flatMap(g => g.frames)
  const stamp = job.pageFile ? pageStamp(job.pageFile, job.publicRoot) : undefined
  const atOpen = { 'oskar.framesAtOpen': JSON.stringify(frames.map(f => f.id)), 'oskar.variablesAtOpen': variablesHash(design.tokens(h)) }
  for (const g of frameGroups) {
    const pageStampHere = multi ? (g.w.pageFile ? pageStamp(g.w.pageFile, job.publicRoot) : undefined) : stamp
    for (const f of g.frames) {
      design.ready(h, BigInt(f.id))
      design.mark(h, BigInt(f.id), JSON.stringify({ ...(pageStampHere ? { 'oskar.stamp': pageStampHere } : {}), ...(multi ? { 'oskar.page': g.w.page } : {}), ...atOpen }))
    }
  }
  const doc = parseCopy(Buffer.from(design.save(h)))
  const baseline: CanvasResult['baseline'] = []
  const frameShots = walked.flatMap((w) => topFrames(doc, multi ? w.page : undefined).map((frame, i) => ({ frame, shot: w.shots[i] })))
  for (const { frame, shot } of frameShots) {
    if (!shot) continue
    const t1 = Date.now()
    const meta = await sharp(shot).metadata()
    let entries = 0
    const secs = sections(doc, frame)
    for (const s of secs) {
      const left = Math.max(0, Math.round(s.x)), top = Math.max(0, Math.round(s.y))
      const width = Math.min(Math.round(s.width), (meta.width || 0) - left), height = Math.min(Math.round(s.height), (meta.height || 0) - top)
      if (width < 1 || height < 1) continue
      const crop = await sharp(shot).extract({ left, top, width, height }).png().toBuffer()
      const r = JSON.parse(design.compare(h, BigInt(s.node.id), new Uint8Array(crop), 1.0))
      const list = ((r.differences || []) as { id: number; kind: string; percent?: number }[]).map(d => ({ id: d.id, kind: d.kind, percent: d.percent ?? null }))
      entries += list.length
      design.mark(h, BigInt(s.node.id), JSON.stringify({ 'oskar.baseline': JSON.stringify(list) }))
    }
    baseline.push({ frame: frame.name, sections: secs.length, entries, ms: Date.now() - t1 })
  }
  // The copy equals the page as of now: the status pill reads "Synced" until the editor saves it later
  // (lib/canvas/status.ts compares the copy's mtime with this mark).
  const syncedAt = new Date().toISOString()
  for (const f of frames) design.mark(h, BigInt(f.id), JSON.stringify({ 'oskar.syncedAt': syncedAt }))
  // a site file gets a cover image for the Assets panel (its first page's desktop frame, top crop)
  if (multi && frames[0]) {
    try {
      const png: Uint8Array = design.render(h, BigInt(frames[0].id), 0.25)
      const thumb = await sharp(Buffer.from(png)).resize({ width: 480, height: 270, fit: 'cover', position: 'top' }).png().toBuffer()
      mkdirSync(dirname(job.out), { recursive: true })
      writeFileSync(job.out.replace(/\.figcraft$/, '.thumb.png'), thumb)
    } catch { /* cover optional */ }
  }
  const bytes: Uint8Array = design.save(h)
  design.close(h)
  mkdirSync(dirname(job.out), { recursive: true })
  const tmp = job.out + '.tmp-' + process.pid
  writeFileSync(tmp, bytes)
  renameSync(tmp, job.out)

  const result: CanvasResult = { out: job.out, bytes: bytes.length, ms: Date.now() - t0, widths, fonts, families: Object.fromEntries(families), stamp, baseline }
  writeFileSync(job.resultPath, JSON.stringify(result))
}

main().catch((e) => {
  process.stderr.write('canvas-worker fatal: ' + (e && e.stack ? e.stack : String(e)) + '\n')
  process.exit(1)
})
