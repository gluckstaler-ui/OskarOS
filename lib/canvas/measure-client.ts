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

/** The page's own report: progress, done, or why it couldn't measure. */
function reply(jobId: string, index: number, onProgress?: (s: string) => void, ms = 180_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { stop(); reject(new Error('the page did not finish measuring within 3 minutes')) }, ms)
    const on = (e: MessageEvent) => {
      const d = e.data
      if (e.origin !== location.origin || !d || d.oskarMeasure !== jobId || d.index !== index) return
      if (d.progress) onProgress?.(String(d.progress))
      if (d.error) { stop(); reject(new Error(String(d.error))) }
      else if (d.done) { stop(); resolve() }
    }
    const stop = () => { clearTimeout(timer); window.removeEventListener('message', on) }
    window.addEventListener('message', on)
  })
}

/** Measure every page of the request in the measuring window. Throws MeasureBlocked without a window. */
export async function runMeasure(req: MeasureRequest, onProgress?: (s: string) => void): Promise<void> {
  const w = openMeasureWindow()
  if (!w) throw new MeasureBlocked(req)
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
      await reply(req.jobId, index, onProgress)
    }
  } finally {
    w.close()
    win = null
  }
}

// ── the "Measure" button: one pending request at a time, shown by MeasureRequests ──────────────────
export interface MeasureAsk {
  req: MeasureRequest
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

/** The browser refused the window: a button asks for the click, then measures. */
export function askForClick(req: MeasureRequest, onProgress?: (s: string) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    show({
      req,
      run: async () => {
        show(null)
        try { await runMeasure(req, onProgress); resolve() } catch (e) { reject(e) }
      },
    })
  })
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
