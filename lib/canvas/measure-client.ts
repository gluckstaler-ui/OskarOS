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
import type { MeasureRequest } from './measure-types'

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
    // a page with many screens takes its time and says how far it is: only silence counts
    const giveUp = () => setTimeout(() => { stop(); reject(new Error('the page has said nothing for 3 minutes while it was measured')) }, ms)
    let timer = giveUp()
    const on = (e: MessageEvent) => {
      const d = e.data
      if (e.origin !== location.origin || !d || d.oskarMeasure !== jobId || d.index !== index) return
      clearTimeout(timer)
      timer = giveUp()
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
  const installed: Record<string, string> = {}
  let families: string[] | null = null
  try {
    for (const [index, p] of req.pages.entries()) {
      onProgress?.(`Measuring ${p.page}${req.pages.length > 1 ? ` (${index + 1} of ${req.pages.length})` : ''}…`)
      // this tab's own origin: the server may name the page by another address of the same app
      const u = new URL(p.url, location.href)
      // a page file opens through /api/canvas/serve: the same page with Oskar's hook first in its <head>
      // (lib/canvas/interact/hook.ts — its listeners, clock and sound for the capture)
      const path = /\.html?$/i.test(u.pathname) ? `/api/canvas/serve${u.pathname}` : u.pathname
      const target = new URL(path + u.search, location.origin)
      target.searchParams.set('measure', req.jobId)
      try { w.resizeTo(req.widths[0] + (w.outerWidth - w.innerWidth), w.outerHeight) } catch { /* the window keeps its size */ }
      w.location.href = target.href
      await loaded(w, target.href)
      const pw = w as Window & { __oskarMeasure?: { jobId: string; index: number; widths: number[] } }
      pw.__oskarMeasure = { jobId: req.jobId, index, widths: req.widths }
      const s = w.document.createElement('script')
      s.src = '/__canvas__/measure.js'
      ;(w.document.head || w.document.documentElement).appendChild(s)
      const stacks = (await reply(req.jobId, index, onProgress)).filter((st) => !installed[st])
      if (stacks.length) {
        // named in the page's own window, where the text was drawn (this tab has web fonts of its own)
        families ??= await fontList(req)
        Object.assign(installed, nameInstalled(req, w.document, stacks, families))
      }
    }
  } finally {
    w.close()
    win = null
  }
  if (Object.keys(installed).length) onProgress?.(`Fonts: ${[...new Set(Object.values(installed))].join(', ')}…`)
  const r = await postJson({ fontsFor: req.jobId, installed })
  if (!r.ok) throw new Error(`the server couldn't take the fonts (HTTP ${r.status}): ${(await r.text()).slice(0, 300)}`)
}

// ── fonts installed on the computer → the session's figma/fonts/ ────────────────────────────────────
// The files come from the server's machine (lib/canvas/system-fonts.ts); this tab only names the family
// the browser draws each stack with, from the server's list. No browser permission, nobody asked.

const GENERICS = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded', 'emoji', 'math', 'fangsong', '-apple-system', 'blinkmacsystemfont'])
const splitStack = (stack: string) => stack.split(',').map((f) => f.trim().replace(/^["']|["']$/g, '')).filter(Boolean)
const postJson = (body: unknown) => fetch('/api/canvas/measure', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

/** The installed families the server's machine has files of. */
async function fontList(req: MeasureRequest): Promise<string[]> {
  const r = await postJson({ fontsList: req.jobId })
  if (!r.ok) throw new Error(`the server didn't list its fonts (HTTP ${r.status}): ${(await r.text()).slice(0, 200)}`)
  return ((await r.json()) as { families: string[] }).families
}

/** stack → the installed family the browser draws it with in this document, from the server's families. */
function nameInstalled(req: MeasureRequest, doc: Document, stacks: string[], families: string[]): Record<string, string> {
  const known = new Map(families.map((f) => [f.toLowerCase(), f]))
  // a font's fingerprint in this browser: advance widths AND glyph heights (monospace fonts share widths)
  const ctx = doc.createElement('canvas').getContext('2d')!
  const sig = (font: string) => ['mmmmmmmmmmlli WQ', 'Hamburgefonstiv 0123', 'The quick brown fox jumps', 'gjpqy ÅÉ'].map((t) => {
    ctx.font = `72px ${font}`
    const m = ctx.measureText(t)
    return [m.width, m.actualBoundingBoxAscent, m.actualBoundingBoxDescent, m.fontBoundingBoxAscent, m.fontBoundingBoxDescent].map((v) => v.toFixed(2)).join(',')
  }).join('|')
  const mono = sig('monospace'), serif = sig('serif')
  const has = (f: string) => sig(`"${f}", monospace`) !== mono || sig(`"${f}", serif`) !== serif // the browser has it
  let available: string[] | null = null
  const out: Record<string, string> = {}
  for (const stack of stacks) {
    let fam: string | null = null
    for (const f of splitStack(stack)) {
      if (GENERICS.has(f.toLowerCase())) break
      if (!has(f)) continue // not on this computer: the browser goes on to the next name
      fam = known.get(f.toLowerCase()) ?? null
      if (!fam) throw new Error(`${req.label}: the page draws with ${f}, installed on this computer, and the server has no file of it (its font folders, the session's figma/fonts/).`)
      break
    }
    if (!fam) {
      // a generic family, or none of the names installed: the browser's default — the family that draws identically
      available ??= families.filter(has)
      const target = sig(stack)
      fam = available.find((f) => sig(`"${f}"`) === target) ?? null
    }
    // the system's own UI face (-apple-system, system-ui) has no file the server lists: the stack's first named
    // family the server has stands in (Helvetica Neue for SF) — one face can't stop a page from opening
    fam ??= splitStack(stack).map((f) => known.get(f.toLowerCase())).find(Boolean) ?? null
    // a stack of system names only (-apple-system, system-ui, sans-serif): a family with the weights of the UI face
    fam ??= ['helvetica neue', 'arial', 'liberation sans', 'dejavu sans'].map((f) => known.get(f)).find(Boolean) ?? null
    if (fam) out[stack] = fam
  }
  return out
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
