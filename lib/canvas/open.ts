// ============================================================================
// lib/canvas/open.ts — a vibe page's working copy: `<session>/figma/<page>.figcraft`.
//
// The working copy is kept between edits (D1, Ralph 29 Nov): opening a page that already has one
// returns it as it is — as long as its stamp (lib/canvas/stamp.ts) still matches the page. A page that
// changed underneath its copy (WebDev rewrote it after an exit, someone edited it, a new engine) gets a
// new walk; the old copy stays as <page>.prev.figcraft (F3.5). The page measures itself in Ralph's
// browser (lib/canvas/measure-jobs.ts, public/__canvas__/measure.js — no Chrome on any server since
// 1 Dec 2026); scripts/canvas-worker.cjs builds the copy from that measurement in a child process (the
// design module's memory goes back when it exits). Two opens of the same page at once share one build.
// ============================================================================
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync } from 'node:fs'
import { join, basename, extname, relative } from 'node:path'
import { tmpdir } from 'node:os'
import type { CanvasResult } from '../../scripts/canvas-worker-entry'
import { frameMark, installedFonts, readCopy, sitePages } from './copy'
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

/** How an open reaches the browser that measures: a click in Studio gets the request back and opens the
 *  window itself, then asks again with the jobId; a server job (an agent) waits for the session's tabs. */
export interface MeasureVia { initiator: 'click' | 'server'; jobId?: string; base?: string }
const baseOf = (via: MeasureVia) => via.base || ownUrl()

/**
 * Open (or make) a production session's site file. It stays as it is while every page's stamp matches
 * its page; one changed page → the whole site is walked afresh (the old file kept as site.prev.figcraft).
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
      if (!/\.figcraft$/i.test(f) || /^(site|site\.prev|design-system)\.figcraft$/i.test(f)) continue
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
    note = 'A production page changed since the site file was made, so the site was opened afresh. The earlier file, with any edits not handed over, is kept as figma/site.prev.figcraft.'
  }
  let job = inFlight.get(out)
  if (!job) {
    const pages = prod.pages.map((p) => ({ page: p, pageFile: p.startsWith('/') ? null : join(sessionDir, p) }))
    const got = await measurePages({ sessionId, base: baseOf(via), pages, label: `Opening ${prod.name} on the canvas`, initiator: via.initiator, jobId: via.jobId })
    if ('measure' in got) return got // the old file stays until the new one is built from the measurement
    if (stale && existsSync(out)) renameSync(out, out.replace(/\.figcraft$/, '.prev.figcraft'))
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
  const prev = out.replace(/\.figcraft$/, '.prev.figcraft')
  let stale = false
  if (existsSync(out) && !inFlight.has(out)) {
    const doc = readCopy(out)
    const sameBytes = frameMark(doc, 'stamp') === pageStamp(pageFile, publicRoot)
    if (sameBytes && frameMark(doc, 'proto') === PROTO_VERSION) return { file, created: false, fonts: sessionFonts(sessionId, sessionDir), installed: installedFonts(doc) }
    stale = true
    note = sameBytes
      ? `The working copy was made before the canvas built prototypes, so it was made again with the page's interactions. The earlier copy, with any edits not handed over, is kept as figma/${basename(prev)}.`
      : `The page changed since its working copy was made, so it was opened afresh. The earlier copy, with any edits not handed over, is kept as figma/${basename(prev)}.`
  }
  let job = inFlight.get(out)
  if (!job) {
    const got = await measurePages({ sessionId, base: baseOf(via), pages: [{ page: rel, pageFile }], label: `Opening ${rel} on the canvas`, initiator: via.initiator, jobId: via.jobId })
    if ('measure' in got) return got // the old copy stays until the new one is built from the measurement
    if (stale && existsSync(out)) renameSync(out, prev)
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
