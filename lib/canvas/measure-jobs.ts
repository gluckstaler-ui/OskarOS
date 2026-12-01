// ============================================================================
// lib/canvas/measure-jobs.ts — pages measured in Ralph's browser, handed to the workers as files.
//
// A job is a folder in the temp dir (shared by every Node worker LiteSpeed runs, like the Chrome lock
// was): job.json (what to measure), <index>.json (each page's measurement, POSTed by measure.js), claim/
// (the one browser tab that drives it). A page measurement is also kept per page under cache/, with
// the page's stamp (lib/canvas/stamp.ts): the same page bytes are never measured twice — opening a page
// on the canvas, then building its design system, opens the browser window once.
//
// measurePages() is the one way in. A click in Studio gets the request back (the browser opens the
// window inside the click); a server job (an agent's canvas_open, design_compare, a design system from a
// card answer) publishes `canvas_measure_request` on the session bus and waits — the open Studio or
// canvas tab opens the window, or shows a "Measure" button when the browser blocks it.
// ============================================================================
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { extname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { pageStamp } from './stamp'
import { PROTO_VERSION } from './interact/version'
import { familyFaces, fontFolders, installedFaces, type SystemFace } from './system-fonts'
import { publish } from '@/lib/event-bus'
import { resolveSessionDir } from '@/lib/session-paths'
import { MEASURE_WIDTHS, type InstalledFace, type MeasureRequest, type PageMeasure } from './measure-types'

const ROOT = join(tmpdir(), 'oskar-measure')
const WAIT_MS = 15 * 60_000 // a server job waits this long for Ralph's browser

interface JobFile extends MeasureRequest { createdAt: string; pageFiles: (string | null)[] }

const jobDir = (jobId: string) => join(ROOT, jobId.replace(/[^\w-]/g, ''))
const cachePath = (sessionId: string, page: string) =>
  join(ROOT, 'cache', sessionId.replace(/[^\w.-]/g, '_'), createHash('sha256').update(page).digest('hex').slice(0, 16) + '.json')

function writeAtomic(path: string, data: string | Buffer) {
  mkdirSync(join(path, '..'), { recursive: true })
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`
  writeFileSync(tmp, data)
  renameSync(tmp, path)
}

/** Page (`index.html` or app route `/crm`) → the URL the browser opens. */
export function servedUrl(base: string, sessionId: string, page: string): string {
  return page.startsWith('/') ? `${base}${page}` : `${base}/${encodeURIComponent(sessionId)}/${page.split('/').map(encodeURIComponent).join('/')}`
}

export function readJob(jobId: string): JobFile | null {
  try { return JSON.parse(readFileSync(join(jobDir(jobId), 'job.json'), 'utf8')) as JobFile } catch { return null }
}

/** The first tab to claim a job drives it; the others leave it. */
export function claimJob(jobId: string): boolean {
  try { mkdirSync(join(jobDir(jobId), 'claim')); return true } catch { return false }
}

/** A page's measurement, from measure.js: kept for the job and, stamped, for the page. */
export function saveMeasurement(jobId: string, index: number, body: Omit<PageMeasure, 'jobId' | 'index' | 'page' | 'url' | 'stamp' | 'measuredAt'> & { href?: string }): PageMeasure {
  const job = readJob(jobId)
  if (!job) throw new Error('no such measuring job (it may have expired)')
  const p = job.pages[index]
  if (!p) throw new Error(`job ${jobId} has no page ${index}`)
  const pageFile = job.pageFiles[index]
  // the address the browser really loaded (its image addresses resolve against it), without ?measure=
  let url = p.url
  if (body.href) { const u = new URL(body.href); u.searchParams.delete('measure'); url = u.href }
  const { href: _href, ...rest } = body
  const m: PageMeasure = {
    ...rest,
    jobId, index, page: p.page, url,
    ...(pageFile ? { stamp: pageStamp(pageFile, join(process.cwd(), 'public')) } : {}),
    measuredAt: new Date().toISOString(),
  }
  const text = JSON.stringify(m)
  writeAtomic(join(jobDir(jobId), `${index}.json`), text)
  if (m.stamp) writeAtomic(cachePath(job.sessionId, p.page), text)
  return m
}

/** Paths of a page's latest measurement when it still matches the page on disk (same stamp) and its
 *  installed fonts were handed over. */
function cached(sessionId: string, page: string, pageFile: string | null): string | null {
  if (!pageFile) return null // an app route renders data: measure it every time
  const path = cachePath(sessionId, page)
  try {
    const m = JSON.parse(readFileSync(path, 'utf8')) as PageMeasure
    // measured with its behaviour (WP-INTERACTIVE-PROTOTYPES); an older measurement is measured again
    return m.fontsResolved && m.stamp && m.widths.every((w) => w.interact?.version === PROTO_VERSION) && m.stamp === pageStamp(pageFile, join(process.cwd(), 'public')) ? path : null
  } catch { return null }
}

/** A job is done when every page sent its measurement AND the tab handed the installed fonts over. */
function jobPaths(jobId: string, count: number): string[] | null {
  const paths = Array.from({ length: count }, (_, i) => join(jobDir(jobId), `${i}.json`))
  return existsSync(join(jobDir(jobId), 'fonts.json')) && paths.every((p) => existsSync(p)) ? paths : null
}

// ── fonts installed on the computer, handed over by the measuring tab (Local Font Access) ─────────────
const fontsDirOf = (job: JobFile) => {
  const dir = resolveSessionDir(job.sessionId)
  if (!dir) throw new Error(`no session ${job.sessionId}`)
  return join(dir, 'figma', 'fonts')
}
const fileOfSha = (fontsDir: string, sha: string): string | null => {
  try { return readdirSync(fontsDir).find((f) => f.includes(`-${sha.slice(0, 12)}.`)) || null } catch { return null }
}

/** The installed font families this machine can hand to the canvas: its own font folders, then the
 *  session's figma/fonts/ (on the hub: families a Mac's canvas put there). The measuring tab names the
 *  family the browser draws each stack with from this list — no browser permission, nobody asked. */
export function fontFamilies(jobId: string): string[] {
  const job = readJob(jobId)
  if (!job) throw new Error('no such measuring job (it may have expired)')
  const all = [...installedFaces(), ...installedFaces([fontsDirOf(job)])]
  return [...new Set(all.flatMap((f) => f.names))].sort((a, b) => a.localeCompare(b))
}

/** The installed fonts: each family's files from this machine (its font folders first, then the session's
 *  figma/fonts/) into <session>/figma/fonts/ (the canvas's font list), the stack → family map and the
 *  faces onto every page measurement of the job (and its cache), then the job's fonts.json. */
export function saveFonts(jobId: string, installed: Record<string, string>) {
  const job = readJob(jobId)
  if (!job) throw new Error('no such measuring job (it may have expired)')
  const dir = fontsDirOf(job)
  mkdirSync(dir, { recursive: true })
  const machine = installedFaces()
  const shaOf = new Map<string, string>() // file → content hash
  const faces: Record<string, InstalledFace[]> = {}
  for (const fam of new Set(Object.values(installed))) {
    let found: SystemFace[] = familyFaces(fam, machine)
    if (!found.length) found = familyFaces(fam, installedFaces([dir]))
    if (!found.length) throw new Error(`The browser draws with ${fam}, and this machine has no file of it (${fontFolders().join(', ')}, the session's figma/fonts/).`)
    faces[fam] = found.map((f) => {
      let sha = shaOf.get(f.file)
      if (!sha) {
        const bytes = readFileSync(f.file)
        sha = createHash('sha256').update(bytes).digest('hex')
        shaOf.set(f.file, sha)
        if (!fileOfSha(dir, sha)) writeAtomic(join(dir, `${fam.replace(/[^A-Za-z0-9]+/g, '-')}-${sha.slice(0, 12)}${extname(f.file).toLowerCase()}`), bytes)
      }
      return { family: f.family, style: f.style, fullName: f.fullName, postscript: f.postscript, sha }
    })
  }
  job.pages.forEach((p, i) => {
    const path = join(jobDir(jobId), `${i}.json`)
    if (!existsSync(path)) return
    const m = JSON.parse(readFileSync(path, 'utf8')) as PageMeasure
    const own = Object.fromEntries((m.installedStacks || []).filter((st) => installed[st]).map((st) => [st, installed[st]]))
    const next: PageMeasure = { ...m, installed: own, installedFaces: Object.fromEntries(Object.values(own).map((fam) => [fam, faces[fam] || []])), fontsResolved: true }
    const text = JSON.stringify(next)
    writeAtomic(path, text)
    if (next.stamp) writeAtomic(cachePath(job.sessionId, p.page), text)
  })
  writeAtomic(join(jobDir(jobId), 'fonts.json'), JSON.stringify({ installed, at: new Date().toISOString() }))
}

/** The file of an installed face in the session's figma/fonts/. */
export function installedFontFile(fontsDir: string, sha: string): string | null {
  const f = fileOfSha(fontsDir, sha)
  return f ? join(fontsDir, f) : null
}

async function waitFor(jobId: string, count: number, ms: number): Promise<string[]> {
  const t0 = Date.now()
  for (;;) {
    const done = jobPaths(jobId, count)
    if (done) return done
    if (Date.now() - t0 > ms) throw new Error('the page was not measured: no Oskar tab measured it in time. Open Studio or the canvas in your browser and press Measure.')
    await new Promise((r) => setTimeout(r, 500))
  }
}

/** Old jobs (a day) go; the per-page cache stays. */
function sweep() {
  try {
    for (const d of readdirSync(ROOT)) {
      if (d === 'cache') continue
      const p = join(ROOT, d)
      if (Date.now() - statSync(p).mtimeMs > 24 * 3600_000) rmSync(p, { recursive: true, force: true })
    }
  } catch { /* nothing to sweep */ }
}

export type MeasureOutcome =
  | { measured: { page: string; path: string }[] }
  | { measure: MeasureRequest } // a click: the browser measures, then asks again with the jobId

/**
 * The measurements of `pages`, in order. Unchanged pages come from the cache. Otherwise:
 *  - `jobId` given: the browser has just measured them for this job — read the job's files;
 *  - `initiator: 'click'`: hand the request back (the click's browser opens the window);
 *  - `initiator: 'server'`: ask the session's open tabs (event bus) and wait for the files.
 */
export async function measurePages(opts: {
  sessionId: string
  base: string
  pages: { page: string; pageFile: string | null }[]
  label: string
  initiator: 'click' | 'server'
  jobId?: string
  fresh?: boolean // the page as it is NOW, even if its bytes match a cached measurement (never needed so far)
}): Promise<MeasureOutcome> {
  if (opts.jobId) {
    const job = readJob(opts.jobId)
    if (job) {
      const paths = await waitFor(opts.jobId, job.pages.length, 10_000)
      const byPage = new Map(job.pages.map((p, i) => [p.page, paths[i]]))
      const missing = opts.pages.filter((p) => !byPage.has(p.page) && !cached(opts.sessionId, p.page, p.pageFile))
      if (!missing.length) return { measured: opts.pages.map((p) => ({ page: p.page, path: byPage.get(p.page) || cached(opts.sessionId, p.page, p.pageFile)! })) }
    }
  }
  const have = new Map<string, string>()
  if (!opts.fresh) for (const p of opts.pages) { const c = cached(opts.sessionId, p.page, p.pageFile); if (c) have.set(p.page, c) }
  const todo = opts.pages.filter((p) => !have.has(p.page))
  if (!todo.length) return { measured: opts.pages.map((p) => ({ page: p.page, path: have.get(p.page)! })) }

  sweep()
  const req: MeasureRequest = {
    jobId: randomUUID(),
    sessionId: opts.sessionId,
    pages: todo.map((p) => ({ page: p.page, url: servedUrl(opts.base, opts.sessionId, p.page) })),
    widths: MEASURE_WIDTHS,
    label: opts.label,
  }
  writeAtomic(join(jobDir(req.jobId), 'job.json'), JSON.stringify({ ...req, createdAt: new Date().toISOString(), pageFiles: todo.map((p) => p.pageFile) } satisfies JobFile))
  if (opts.initiator === 'click') return { measure: req }

  publish(opts.sessionId, { type: 'canvas_measure_request', ...req })
  const paths = await waitFor(req.jobId, todo.length, WAIT_MS)
  todo.forEach((p, i) => have.set(p.page, paths[i]))
  return { measured: opts.pages.map((p) => ({ page: p.page, path: have.get(p.page)! })) }
}

export function readMeasure(path: string): PageMeasure {
  return JSON.parse(readFileSync(path, 'utf8')) as PageMeasure
}
