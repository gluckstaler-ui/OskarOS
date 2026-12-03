// ============================================================================
// lib/canvas/open.ts — a vibe page's working copy: `<session>/figma/<page>.figcraft`.
//
// The working copy is kept between edits (D1, Ralph 29 Nov): opening a page that already has one
// returns it as it is — as long as its stamp (lib/canvas/stamp.ts) still matches the page. A page that
// changed underneath its copy (WebDev rewrote it after an exit, someone edited it) gets a new walk; a copy
// with edits stays beside it (keepEdits), one the walk made and nobody touched is replaced. A FigCraft
// update changes no copy. The page measures itself in Ralph's
// browser (lib/canvas/measure-jobs.ts, public/__canvas__/measure.js — no Chrome on any server since
// 1 Dec 2026); scripts/canvas-worker.cjs builds the copy from that measurement in a child process (the
// design module's memory goes back when it exits). Two opens of the same page at once share one build.
// ============================================================================
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync } from 'node:fs'
import { join, basename, dirname, extname, relative } from 'node:path'
import { tmpdir } from 'node:os'
import type { CanvasResult } from '../../scripts/canvas-worker-entry'
import { frameMark, hasEdits, installedFonts, readCopy, sitePages, type CopyDoc } from './copy'
import { PROTO_VERSION } from './interact/build'
import { pageStamp } from './stamp'
import { readSessionConfig } from '@/lib/session-config'
import { measurePages, servedUrl, type MeasureOutcome } from './measure-jobs'
import type { MeasureRequest } from './measure-types'
import { ownUrl } from '@/lib/own-url'

export type { CanvasResult, CanvasFont } from '../../scripts/canvas-worker-entry'

const WORKER = join(process.cwd(), 'scripts', 'canvas-worker.cjs')
const inFlight = new Map<string, Promise<CanvasResult>>()

/** A production session's shipped pages (session config `production.pages`), or null. */
export function productionOf(sessionDir: string): { name: string; pages: string[] } | null {
  const prod = readSessionConfig(basename(sessionDir)).production
  return prod && Array.isArray(prod.pages) && prod.pages.length ? prod : null
}

/** The production site file: ONE document holding every production page (Ralph 2026-12-01). */
export function siteCopyPath(sessionDir: string): string {
  return join(sessionDir, 'figma', 'site.figcraft')
}

/** `<session>/figma/<page name>.figcraft` for a page file inside the session folder — or, for a page of
 *  a production session, the site file every production page lives in. */
export function workingCopyPath(sessionDir: string, pageFile: string): string {
  const prod = productionOf(sessionDir)
  if (prod && prod.pages.includes(relative(sessionDir, pageFile).split('\\').join('/'))) return siteCopyPath(sessionDir)
  return join(sessionDir, 'figma', copyStem(sessionDir, pageFile) + '.figcraft')
}

/** A page's working-copy name: its path in the session without the extension, folders joined by `--`
 *  (`territoryXfathom/kanban.html` → `territoryXfathom--kanban`), so two folders' `kanban.html` never share a
 *  copy. A page at the session's top keeps its plain name. */
export function copyStem(sessionDir: string, pageFile: string): string {
  const rel = relative(sessionDir, pageFile).split('\\').join('/')
  if (!rel || rel.startsWith('..')) return basename(pageFile, extname(pageFile))
  return rel.replace(/\.[^./]+$/, '').split('/').join('--')
}

/** Before a copy is made again: what somebody changed in it is never lost. Edits BUILD HTML handed to WebDev go
 *  to <page>.prev.figcraft (the next ones replace it); edits nobody handed over get a file of their own,
 *  <page>.edited-<date>-<time>.figcraft, which nothing ever replaces. Answers its name (none: nothing to keep). */
export function keepEdits(copy: string, doc: CopyDoc, page?: string, sitePage?: string): string | undefined {
  if (!hasEdits(copy, doc, sitePage)) return undefined
  const stem = copy.replace(/\.figcraft$/, '')
  const t = statSync(copy).mtime, two = (n: number) => String(n).padStart(2, '0') // the time of the last save, as on this machine's clock
  const when = `${t.getFullYear()}-${two(t.getMonth() + 1)}-${two(t.getDate())}-${two(t.getHours())}${two(t.getMinutes())}${two(t.getSeconds())}`
  const to = handedOver(copy, page) ? `${stem}.prev.figcraft` : `${stem}.edited-${when}.figcraft`
  renameSync(copy, to)
  return basename(to)
}

/** Whether BUILD HTML took the page's edits (app/api/canvas/sync-html writes what it took) after the copy's last save. */
function handedOver(copy: string, page?: string): boolean {
  if (!page) return false
  const diff = join(dirname(copy), `${basename(page, extname(page))}.sync-diff.json`)
  try { return statSync(diff).mtimeMs >= statSync(copy).mtimeMs && JSON.parse(readFileSync(diff, 'utf8')).htmlFile === page } catch { return false }
}
const kept = (name: string | undefined) => (name ? ` The copy with your edits is kept as figma/${name}.` : '')

/** How an open reaches the browser that measures: a click in Studio gets the request back and opens the
 *  window itself, then asks again with the jobId; a server job (an agent) waits for the session's tabs. */
export interface MeasureVia { initiator: 'click' | 'server'; jobId?: string; base?: string }
const baseOf = (via: MeasureVia) => via.base || ownUrl()

/**
 * Open (or make) a production session's site file. It stays as it is while every page's stamp matches
 * its page; one changed page → the whole site is walked afresh (a file with edits is kept beside it).
 * Other .figcraft files in figma/ are moved to figma/archive/: a production session has ONE figma file
 * (+ the design system).
 */
export async function openSiteCopy(sessionId: string, sessionDir: string, page: string | undefined, via: MeasureVia): Promise<(OpenResult & { page?: string }) | { measure: MeasureRequest }> {
  const prod = productionOf(sessionDir)
  if (!prod) throw new Error('not a production session')
  const out = siteCopyPath(sessionDir)
  const file = `/${sessionId}/figma/site.figcraft`
  const publicRoot = join(process.cwd(), 'public')
  const figmaDir = join(sessionDir, 'figma')
  if (existsSync(figmaDir)) {
    for (const f of readdirSync(figmaDir)) {
      if (!/\.figcraft$/i.test(f) || /^(site(\.prev|\.edited-[\d-]+)?|design-system)\.figcraft$/i.test(f)) continue
      mkdirSync(join(figmaDir, 'archive'), { recursive: true })
      renameSync(join(figmaDir, f), join(figmaDir, 'archive', f))
    }
  }
  let note: string | undefined
  let stale = false
  if (existsSync(out) && !inFlight.has(out)) {
    const doc = readCopy(out)
    const have = sitePages(doc)
    const fresh =
      prod.pages.every((p) => have.some((h) => h.page === p)) &&
      prod.pages.every((p) => p.startsWith('/') || frameMark(doc, 'stamp', p) === pageStamp(join(sessionDir, p), publicRoot))
    if (fresh) return { file, created: false, fonts: sessionFonts(sessionId, sessionDir), installed: installedFonts(doc), page }
    stale = true
  }
  let job = inFlight.get(out)
  if (!job) {
    const pages = prod.pages.map((p) => ({ page: p, pageFile: p.startsWith('/') ? null : join(sessionDir, p) }))
    const got = await measurePages({ sessionId, base: baseOf(via), pages, label: `Opening ${prod.name} on the canvas`, initiator: via.initiator, jobId: via.jobId })
    if ('measure' in got) return got // the old file stays until the new one is built from the measurement
    if (stale && existsSync(out)) note = 'A production page changed since the site file was made, so the site was opened afresh.' + kept(keepEdits(out, readCopy(out)))
    job = build(sessionId, sessionDir, out, publicRoot, got, true).finally(() => inFlight.delete(out))
    inFlight.set(out, job)
  }
  const walked = await job
  return { file, created: true, fonts: sessionFonts(sessionId, sessionDir), installed: installedFonts(readCopy(out)), walk: walked, note, page }
}

export interface OpenResult {
  file: string // URL path of the working copy, /<session>/figma/<name>.figcraft
  created: boolean
  fonts: string[] // URL paths of the session's font files (figma/fonts/), for text.loadFont
  installed: string[] // families drawn with fonts installed on the computer (the editor asks the browser)
  walk?: CanvasResult // only when this open walked the page
  note?: string // what the person should know (the page changed under its copy)
}

/** The session's canvas fonts: every file in `figma/fonts/` (the worker keeps each face a page
 *  uses there). Installed Mac fonts aren't files here; the editor asks Chrome for them. */
function sessionFonts(sessionId: string, sessionDir: string): string[] {
  try {
    return readdirSync(join(sessionDir, 'figma', 'fonts')).filter(f => /\.(ttf|otf|ttc|otc)$/i.test(f)).sort()
      .map(f => `/${sessionId}/figma/fonts/${encodeURIComponent(f)}`)
  } catch { return [] }
}

export async function openWorkingCopy(sessionId: string, sessionDir: string, pageFile: string, via: MeasureVia): Promise<OpenResult | { measure: MeasureRequest }> {
  const prod = productionOf(sessionDir)
  const rel = relative(sessionDir, pageFile).split('\\').join('/')
  if (prod && prod.pages.includes(rel)) return openSiteCopy(sessionId, sessionDir, rel, via)
  const out = workingCopyPath(sessionDir, pageFile)
  const file = '/' + sessionId + '/' + relative(sessionDir, out).split('\\').join('/')
  const publicRoot = join(process.cwd(), 'public')
  let note: string | undefined
  let stale = ''
  if (existsSync(out) && !inFlight.has(out)) {
    const doc = readCopy(out)
    const sameBytes = frameMark(doc, 'stamp') === pageStamp(pageFile, publicRoot)
    if (sameBytes && frameMark(doc, 'proto') === PROTO_VERSION) return { file, created: false, fonts: sessionFonts(sessionId, sessionDir), installed: installedFonts(doc) }
    // a copy with edits whose page is the same opens as it is, whatever Oskar's converter learned since
    if (sameBytes && hasEdits(out, doc)) return { file, created: false, fonts: sessionFonts(sessionId, sessionDir), installed: installedFonts(doc) }
    stale = sameBytes ? "Oskar's converter is newer than this copy, so it was made again." : 'The page changed since its working copy was made, so it was opened afresh.'
  }
  let job = inFlight.get(out)
  if (!job) {
    const got = await measurePages({ sessionId, base: baseOf(via), pages: [{ page: rel, pageFile }], label: `Opening ${rel} on the canvas`, initiator: via.initiator, jobId: via.jobId })
    if ('measure' in got) return got // the old copy stays until the new one is built from the measurement
    if (stale && existsSync(out)) note = stale + kept(keepEdits(out, readCopy(out), rel))
    job = build(sessionId, sessionDir, out, publicRoot, got, false).finally(() => inFlight.delete(out))
    inFlight.set(out, job)
  }
  const walked = await job
  return { file, created: true, fonts: sessionFonts(sessionId, sessionDir), installed: installedFonts(readCopy(out)), walk: walked, note }
}

/** The copy from the pages' measurements (no browser: the worker reads the files). */
function build(sessionId: string, sessionDir: string, out: string, publicRoot: string, got: Extract<MeasureOutcome, { measured: unknown }>, multi: boolean): Promise<CanvasResult> {
  const base = ownUrl()
  const pages = got.measured.map((m) => ({
    page: m.page,
    url: servedUrl(base, sessionId, m.page), // the worker resolves images against the URL the page was measured at
    measure: m.path,
    ...(m.page.startsWith('/') ? {} : { pageFile: join(sessionDir, m.page) }),
  }))
  // a page with many screens at three widths is a large file to build
  return runWorker<CanvasResult>({ out, publicRoot, pages, multi }, 600_000 + pages.length * 60_000)
}

/** One job in the canvas worker: a build from measurements, or a read of a working copy for the agents. */
export function runWorker<T>(job: object, timeout = 180_000): Promise<T> {
  return new Promise((resolve, reject) => {
    const resultPath = join(tmpdir(), `canvas-walk-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.json`)
    const env = { ...process.env, LD_LIBRARY_PATH: [join(process.env.HOME || '', 'lib'), process.env.LD_LIBRARY_PATH].filter(Boolean).join(':') }
    execFile(process.execPath, [WORKER, JSON.stringify({ ...job, resultPath })],
      { cwd: process.cwd(), env, timeout, maxBuffer: 16 * 1024 * 1024 },
      (err, _stdout, stderr) => {
        try {
          const data = readFileSync(resultPath, 'utf8')
          try { unlinkSync(resultPath) } catch { /* best-effort */ }
          resolve(JSON.parse(data) as T)
        } catch {
          reject(new Error('canvas-worker produced no result (' + (err ? err.message : 'exit') + '): ' + String(stderr || '').slice(-600)))
        }
      })
  })
}
