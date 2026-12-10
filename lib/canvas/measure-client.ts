'use client'
// ============================================================================
// lib/canvas/measure-client.ts — the browser side of "the page measures itself".
//
// The server never renders a page (WP "Remove headless Chrome from the hub", Ralph 1 Dec 2026). A page is
// measured ONCE, when it first goes onto the canvas (Ralph, 10 Dec: "the measuring can only be done once"),
// at the desktop width: this tab loads it, at `?measure=<jobId>`, in a hidden frame exactly that wide and as
// tall as its screen — no window, no click, no button — hands it the job and adds public/__canvas__/measure.js
// (a live page never loads that script). The page measures itself, POSTs to /api/canvas/measure and tells
// this tab; the next page of the job follows in the same frame; then the frame goes.
//
// Fonts installed on the computer (a page without @font-face for them): the page names the CSS stack, this
// tab names the family the browser draws it with, from the server's list, and the server hands that family's
// files to the session (figma/fonts/), so the canvas lays the text out in the very face the browser drew.
// Nothing is substituted: without the files the open stops and says why.
// ============================================================================
import type { MeasureRequest } from './measure-types'
import { screenHeight } from './interact/screen'

/** A frame the page lays out in exactly as in a window of `width` × its screen height: invisible, out of the way. */
function measureFrame(width: number): HTMLIFrameElement {
  const f = document.createElement('iframe')
  f.setAttribute('aria-hidden', 'true')
  f.tabIndex = -1
  Object.assign(f.style, { position: 'fixed', left: '0', top: '0', width: `${width}px`, height: `${screenHeight(width)}px`, border: '0', opacity: '0', pointerEvents: 'none', zIndex: '-1' })
  document.body.appendChild(f)
  return f
}

/** The frame shows `href` and has finished loading it (same origin: this tab can read it). */
async function loaded(f: HTMLIFrameElement, href: string, ms = 60_000) {
  const t0 = Date.now()
  for (;;) {
    try {
      if (f.contentWindow?.location.href === href && f.contentDocument?.readyState === 'complete') return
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

/** Measure every page of the request, one after the other, in a hidden frame of this tab. */
export async function runMeasure(req: MeasureRequest, onProgress?: (s: string) => void): Promise<void> {
  const f = measureFrame(req.widths[0])
  const installed: Record<string, string> = {}
  let families: string[] | null = null
  try {
    for (const [index, p] of req.pages.entries()) {
      onProgress?.(`Measuring ${p.page}${req.pages.length > 1 ? ` (${index + 1} of ${req.pages.length})` : ''}…`)
      // this tab's own origin: the server may name the page by another address of the same app
      const u = new URL(p.url, location.href)
      // a page file opens through /api/canvas/serve: the same page with Oskar's hook first in its <head>
      // (lib/canvas/interact/hook.ts — its listeners and clock for the capture)
      const path = /\.html?$/i.test(u.pathname) ? `/api/canvas/serve${u.pathname}` : u.pathname
      const target = new URL(path + u.search, location.origin)
      target.searchParams.set('measure', req.jobId)
      f.src = target.href
      await loaded(f, target.href)
      const pw = f.contentWindow as Window & { __oskarMeasure?: { jobId: string; index: number; widths: number[] } }
      const doc = f.contentDocument!
      pw.__oskarMeasure = { jobId: req.jobId, index, widths: req.widths }
      const s = doc.createElement('script')
      s.src = '/__canvas__/measure.js'
      ;(doc.head || doc.documentElement).appendChild(s)
      const stacks = (await reply(req.jobId, index, onProgress)).filter((st) => !installed[st])
      if (stacks.length) {
        // named in the page's own document, where the text was drawn (this tab has web fonts of its own)
        families ??= await fontList(req)
        Object.assign(installed, nameInstalled(req, doc, stacks, families))
      }
    }
  } finally {
    f.remove()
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

/** Measure: in this tab, invisibly. */
export const measure = runMeasure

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
