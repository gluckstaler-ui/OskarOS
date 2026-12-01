'use client'
// ============================================================================
// lib/canvas/measure-client.ts — the browser side of "the page measures itself".
//
// The server never renders a page (WP "Remove headless Chrome from the hub", Ralph 1 Dec 2026). When a
// canvas copy or a design system needs a page's layout, this tab opens the page in a top-level window of
// its own (no iframe), at `?measure=<jobId>`, hands it the job and adds public/__canvas__/measure.js —
// a live page never loads that script. The page measures itself at each width the window reaches, POSTs
// to /api/canvas/measure and tells this tab; the next page follows in the same window; then it closes.
//
// Browsers open a window only inside a click (Chrome allows a few seconds after it). When they refuse,
// askForClick() puts a "Measure" button on screen (components/canvas/MeasureRequests.tsx) and the
// measuring starts from that click.
//
// Fonts installed on the computer (a page without @font-face for them): the page names the CSS stack, this
// tab resolves it against the browser's own fonts (Local Font Access) — the first named family it has, or
// for a generic / the browser's default the installed family with identical glyph widths — and hands
// that family's files to the session (figma/fonts/), so the canvas lays the text out in the very face the
// browser drew. No font folder of any machine is read, nothing is substituted: without the files the
// open stops and says why.
// ============================================================================
import type { InstalledFace, MeasureRequest } from './measure-types'

let win: Window | null = null

/** The measuring window, or null when the browser refuses it (no click behind this call). */
export function openMeasureWindow(): Window | null {
  if (win && !win.closed) return win
  win = window.open('about:blank', 'oskar-measure', 'popup=yes,width=1440,height=900,left=0,top=0')
  return win
}

export class MeasureBlocked extends Error {
  constructor(public req: MeasureRequest) {
    super('The browser blocked the measuring window')
  }
}

/** The window shows `href` and has finished loading it (same origin: this tab can read it). */
async function loaded(w: Window, href: string, ms = 60_000) {
  const t0 = Date.now()
  for (;;) {
    if (w.closed) throw new Error('the measuring window was closed')
    try {
      if (w.location.href === href && w.document.readyState === 'complete') return
    } catch { /* between documents */ }
    if (Date.now() - t0 > ms) throw new Error(`the page did not load within ${ms / 1000} s`)
    await new Promise((r) => setTimeout(r, 100))
  }
}

/** The page's own report: progress, done (with the stacks it draws in installed fonts), or why it couldn't measure. */
function reply(jobId: string, index: number, onProgress?: (s: string) => void, ms = 180_000): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { stop(); reject(new Error('the page did not finish measuring within 3 minutes')) }, ms)
    const on = (e: MessageEvent) => {
      const d = e.data
      if (e.origin !== location.origin || !d || d.oskarMeasure !== jobId || d.index !== index) return
      if (d.progress) onProgress?.(String(d.progress))
      if (d.error) { stop(); reject(new Error(String(d.error))) }
      else if (d.done) { stop(); resolve(Array.isArray(d.installedStacks) ? d.installedStacks : []) }
    }
    const stop = () => { clearTimeout(timer); window.removeEventListener('message', on) }
    window.addEventListener('message', on)
  })
}

/** Measure every page of the request in the measuring window. Throws MeasureBlocked without a window. */
export async function runMeasure(req: MeasureRequest, onProgress?: (s: string) => void): Promise<void> {
  const w = openMeasureWindow()
  if (!w) throw new MeasureBlocked(req)
  const stacks = new Set<string>()
  try {
    for (const [index, p] of req.pages.entries()) {
      onProgress?.(`Measuring ${p.page}${req.pages.length > 1 ? ` (${index + 1} of ${req.pages.length})` : ''}…`)
      // this tab's own origin: the server may name the page by another address of the same app
      const u = new URL(p.url, location.href)
      const target = new URL(u.pathname + u.search, location.origin)
      target.searchParams.set('measure', req.jobId)
      try { w.resizeTo(req.widths[0] + (w.outerWidth - w.innerWidth), w.outerHeight) } catch { /* the window keeps its size */ }
      w.location.href = target.href
      await loaded(w, target.href)
      const pw = w as Window & { __oskarMeasure?: { jobId: string; index: number; widths: number[] } }
      pw.__oskarMeasure = { jobId: req.jobId, index, widths: req.widths }
      const s = w.document.createElement('script')
      s.src = '/__canvas__/measure.js'
      ;(w.document.head || w.document.documentElement).appendChild(s)
      for (const s of await reply(req.jobId, index, onProgress)) stacks.add(s)
    }
  } finally {
    w.close()
    win = null
  }
  await handFonts(req, [...stacks], onProgress)
}

// ── fonts installed on the computer → the session's figma/fonts/ ────────────────────────────────────
interface LocalFont { family: string; style: string; fullName: string; postscriptName: string; blob(): Promise<Blob> }
type LFAWindow = Window & { queryLocalFonts?: () => Promise<LocalFont[]> }

const GENERICS = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded', 'emoji', 'math', 'fangsong', '-apple-system', 'blinkmacsystemfont'])
const splitStack = (stack: string) => stack.split(',').map((f) => f.trim().replace(/^["']|["']$/g, '')).filter(Boolean)
const postJson = (body: unknown) => fetch('/api/canvas/measure', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

async function sha256(bytes: ArrayBuffer): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) => b.toString(16).padStart(2, '0')).join('')
}
function base64(bytes: ArrayBuffer): string {
  const u = new Uint8Array(bytes)
  let s = ''
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000))
  return btoa(s)
}

/** The installed families the browser draws these stacks with, their files handed to the session. */
async function handFonts(req: MeasureRequest, stacks: string[], onProgress?: (s: string) => void): Promise<void> {
  if (!stacks.length) {
    const r = await postJson({ fontsFor: req.jobId, installed: {}, faces: {}, files: [] })
    if (!r.ok) throw new Error(`the server refused the fonts (HTTP ${r.status}): ${(await r.text()).slice(0, 200)}`)
    return
  }
  const names = [...new Set(stacks.map((s) => splitStack(s)[0]))].join(', ')
  const w = window as LFAWindow
  if (!w.queryLocalFonts) throw new Error(`The page draws with fonts installed on this computer (${names}). This browser can't hand font files to a page — open Oskar in Chrome.`)
  const state = await navigator.permissions.query({ name: 'local-fonts' as PermissionName }).then((p) => p.state).catch(() => 'prompt')
  if (state === 'denied') throw new Error(`Chrome refuses Oskar the fonts installed on this computer (${names}), and the canvas needs their files. Allow them: the icon left of the address → Site settings → Fonts → Allow; then open the page again.`)
  let all: LocalFont[]
  try {
    all = await w.queryLocalFonts()
  } catch {
    // the first time, Chrome asks — and only inside a click
    all = await askClickFor<LocalFont[]>(`${req.label}: the page draws with fonts installed on this computer (${names}). The canvas needs their files from your browser.`, 'Allow fonts', () => w.queryLocalFonts!())
  }
  if (!all.length) throw new Error(`Chrome handed over no fonts (${names}). Allow them: the icon left of the address → Site settings → Fonts → Allow; then open the page again.`)
  const byFamily = new Map<string, LocalFont[]>()
  for (const f of all) byFamily.set(f.family, [...(byFamily.get(f.family) || []), f])

  // the installed family a stack is drawn in, read from the browser itself: the first named family it has;
  // for a generic (or no family it has: the browser's default) the family whose glyph widths are identical
  const ctx = document.createElement('canvas').getContext('2d')!
  const sig = (font: string) => ['mmmmmmmmmmlli WQ', 'Hamburgefonstiv 0123', 'The quick brown fox jumps'].map((t) => { ctx.font = `72px ${font}`; return ctx.measureText(t).width }).join('|')
  let sigs: Map<string, string> | null = null
  const byMetrics = (stack: string): string | null => {
    sigs ??= new Map([...byFamily.keys()].map((f) => [f, sig(`"${f}"`)]))
    const target = sig(stack)
    for (const [f, s] of sigs) if (s === target) return f // metric-identical faces lay text out identically
    return null
  }
  const installed: Record<string, string> = {}
  for (const stack of stacks) {
    let fam: string | null = null
    for (const f of splitStack(stack)) {
      if (GENERICS.has(f.toLowerCase())) { fam = byMetrics(stack); break }
      if (byFamily.has(f)) { fam = f; break }
    }
    fam ??= byMetrics(stack)
    if (!fam) throw new Error(`Couldn't tell which font installed on this computer the browser draws "${stack}" with.`)
    installed[stack] = fam
  }

  // every face of those families (the whole family: the canvas is where a word gets made bold), one file per content
  onProgress?.(`Handing over ${[...new Set(Object.values(installed))].join(', ')}…`)
  const faces: Record<string, InstalledFace[]> = {}
  const files = new Map<string, { family: string; bytes: ArrayBuffer }>()
  for (const fam of new Set(Object.values(installed))) {
    faces[fam] = []
    for (const f of byFamily.get(fam) || []) {
      const bytes = await (await f.blob()).arrayBuffer()
      const sha = await sha256(bytes)
      if (!files.has(sha)) files.set(sha, { family: fam, bytes })
      faces[fam].push({ family: fam, style: f.style, fullName: f.fullName, postscript: f.postscriptName, sha })
    }
  }
  const have = await (await postJson({ fontsHave: req.jobId, shas: [...files.keys()] })).json() as { missing?: string[] }
  const missing = new Set(have.missing || [...files.keys()])
  const r = await postJson({
    fontsFor: req.jobId,
    installed,
    faces,
    files: [...files].filter(([sha]) => missing.has(sha)).map(([sha, f]) => ({ sha, family: f.family, data: base64(f.bytes) })),
  })
  if (!r.ok) throw new Error(`the server refused the fonts (HTTP ${r.status}): ${(await r.text()).slice(0, 200)}`)
}

// ── the "Measure" button: one pending request at a time, shown by MeasureRequests ──────────────────
export interface MeasureAsk {
  label: string
  button: string
  run: () => Promise<void>
}
let ask: MeasureAsk | null = null
const listeners = new Set<(a: MeasureAsk | null) => void>()
const show = (a: MeasureAsk | null) => { ask = a; for (const l of listeners) l(a) }

export function onMeasureAsk(l: (a: MeasureAsk | null) => void): () => void {
  listeners.add(l)
  l(ask)
  return () => { listeners.delete(l) }
}

/** Something the browser only does inside a click: a button asks for it, the click does it. */
function askClickFor<T>(label: string, button: string, act: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    show({
      label,
      button,
      run: async () => {
        show(null)
        try { resolve(await act()) } catch (e) { reject(e) }
      },
    })
  })
}

/** The browser refused the window: a button asks for the click, then measures. */
export function askForClick(req: MeasureRequest, onProgress?: (s: string) => void): Promise<void> {
  return askClickFor(`${req.label}: the page measures itself in its own window. Your browser needs a click to open it.`, 'Measure', () => runMeasure(req, onProgress))
}

/** Measure, asking for a click when the browser refuses the window. */
export async function measure(req: MeasureRequest, onProgress?: (s: string) => void): Promise<void> {
  try {
    await runMeasure(req, onProgress)
  } catch (e) {
    if (!(e instanceof MeasureBlocked)) throw e
    await askForClick(req, onProgress)
  }
}

/** POST whose answer may be 202 { measure }: the page is measured here, then the same POST goes again
 *  with the jobId (the server builds from the measurement). */
export async function postMeasured(url: string, body: Record<string, unknown>, onProgress?: (s: string) => void): Promise<Response> {
  const post = (b: Record<string, unknown>) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })
  const r = await post(body)
  if (r.status !== 202) return r
  const { measure: req } = (await r.json()) as { measure: MeasureRequest }
  await measure(req, onProgress)
  return post({ ...body, jobId: req.jobId })
}
