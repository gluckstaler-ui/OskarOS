// ============================================================================
// lib/canvas/measure-entry.ts → public/__canvas__/measure.js — the page measures itself.
//
// WP "Remove headless Chrome from the hub" (Ralph, 1 Dec 2026): our own pages measure their layout in
// Ralph's browser, in a top-level window of their own (no iframe, no Chrome on the server), so
// breakpoints, font loading and line breaks are exactly what a visitor gets.
//
// The opener (lib/canvas/measure-client.ts) opens the page at `?measure=<jobId>`, sets
// window.__oskarMeasure = { jobId, index, widths } and adds this script — a live page never loads it.
// It waits for fonts and images, brings scroll-revealed parts in, measures (lib/canvas/walk.ts, plus
// what the design system reads: lib/canvas/ds-signals.ts), resizes the window to each next width and
// measures again, POSTs everything to /api/canvas/measure and tells the opener. Every width is the one
// the window really reached (innerWidth), never the one it asked for.
//
// Built by `npm run build:measure` (esbuild, IIFE). Same-origin only.
// ============================================================================
import { drawnFamily } from './walk'
import { captureWidth, lookWalks } from './interact/capture'
import { screenHeight } from './interact/screen'
import { PROTO_VERSION } from './interact/version'
import { extractDesktop, pageSignals, typeSizes } from './ds-signals'
import type { MeasuredWidth } from './measure-types'

declare global {
  interface Window {
    __oskarMeasure?: { jobId: string; index: number; widths: number[] }
    __oskarMeasureStarted?: boolean
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const twoFrames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))

/** Fonts loaded, every image the page started either loaded or failed (8 s at most), a frame drawn. */
async function settle() {
  await document.fonts.ready
  const pending = Array.from(document.images).filter((i) => !i.complete)
  await Promise.race([
    Promise.all(pending.map((i) => new Promise((r) => { i.addEventListener('load', r, { once: true }); i.addEventListener('error', r, { once: true }) }))),
    sleep(8000),
  ])
  await twoFrames()
}

/** Scroll-revealed parts into their shown state, then back to the top (as the walk always did). */
async function reveal() {
  const h = document.documentElement.scrollHeight
  for (let y = 0; y < h; y += 500) { window.scrollTo(0, y); await sleep(120) }
  window.scrollTo(0, 0)
  await document.fonts.ready
  await sleep(1500)
}

/** The window's content to `width` × the screen height for it (outer size = content + the window's own frame). */
async function resizeContent(width: number) {
  const height = screenHeight(width)
  if (Math.abs(window.innerWidth - width) < 2 && Math.abs(window.innerHeight - height) < 2) return
  const frame = window.outerWidth - window.innerWidth, bar = window.outerHeight - window.innerHeight
  const resized = new Promise((r) => { window.addEventListener('resize', r, { once: true }); setTimeout(r, 1500) })
  window.resizeTo(width + frame, height + bar)
  await resized
  await sleep(400)
  await twoFrames()
}

async function main() {
  const job = window.__oskarMeasure
  if (!job || window.__oskarMeasureStarted) return
  window.__oskarMeasureStarted = true
  const tell = (msg: Record<string, unknown>) => window.opener?.postMessage({ oskarMeasure: job.jobId, index: job.index, ...msg }, location.origin)
  try {
    await settle()
    await reveal()
    const desktop = extractDesktop()
    const signals = pageSignals()
    const widths: MeasuredWidth[] = []
    // a page that says it is N px wide (<meta name="viewport" content="width=1600">) is that wide on a tablet and
    // a phone too: it has one layout
    const fixed = /(?:^|[\s,;])width\s*=\s*(\d+)/i.exec(document.querySelector('meta[name="viewport" i]')?.getAttribute('content') || '')
    for (const w of fixed ? job.widths.filter((x, i) => i === 0 || x >= Number(fixed[1])) : job.widths) {
      await resizeContent(w)
      const innerWidth = window.innerWidth
      if (widths.some((m) => Math.abs(m.innerWidth - innerWidth) < 8)) continue // the window couldn't get there
      await settle()
      // the page at rest, walked, and what it does (WP-INTERACTIVE-PROTOTYPES): every state walked too
      const cw = await captureWidth(innerWidth, (s) => tell({ progress: `${innerWidth}: ${s}` }))
      widths.push({ innerWidth, walk: cw.base, type: typeSizes({ h1: 44, h2: 30, body: 16 }), interact: { version: PROTO_VERSION, animations: cw.animations, hovers: cw.hovers, states: cw.states, edges: cw.edges, truncated: cw.truncated, data: cw.data, timelines: cw.timelines, deck: cw.deck, pack: cw.pack, restAt: cw.restAt } })
      tell({ progress: `${widths.length} width${widths.length > 1 ? 's' : ''} measured (${innerWidth})` })
      if (cw.deck) break // slides have one size: no tablet, no phone
    }
    // the stacks drawn with a font installed on the computer: the opener resolves and hands them over
    const web = new Set(Array.from(document.fonts).map((f) => f.family.replace(/^['"]|['"]$/g, '')))
    const installedStacks = new Set<string>()
    const visit = (n: any) => {
      if (n.type === 'TEXT') {
        if (n.style?.fontFamily && !web.has(n.style.fontFamily)) installedStacks.add(n.style.fontFamily)
        for (const o of Object.values(n.styleOverrideTable || {}) as any[]) if (o.fontFamily && !web.has(o.fontFamily)) installedStacks.add(o.fontFamily)
      }
      for (const c of n.children || []) visit(c)
    }
    for (const w of widths) {
      visit((w.walk.file as any).document)
      const ix = w.interact!
      for (const st of [...ix.animations.flatMap((a) => a.snapshots.map((s) => s.walk)), ...ix.hovers.map((h) => h.walk), ...ix.states.flatMap((st) => (st.walk ? [st.walk] : [])), ...lookWalks(ix.data), ...(ix.timelines || []).flatMap((t) => t.beats.map((b) => b.walk)), ...(ix.deck?.slides || []).flatMap((sl) => [sl.walk, ...(sl.over || []), ...(sl.beats || []).map((b) => b.walk)])]) visit(st.file.document)
      for (const [n] of ix.pack?.nodes || []) visit(n)
      for (const v of Object.values({ ...(w.walk.runFonts || {}), ...(ix.pack?.runFonts || {}) }) as { family: string }[]) if (!web.has(v.family)) installedStacks.add(v.family)
    }
    for (const s of [desktop.headingStack, desktop.bodyStack, desktop.monoStack]) if (s && !web.has(drawnFamily(s))) installedStacks.add(s)
    const loadedFonts = Array.from(document.fonts)
      .filter((f) => f.status === 'loaded')
      .map((f) => ({ family: f.family.replace(/^['"]|['"]$/g, ''), weight: f.weight, style: f.style, stretch: f.stretch }))
    // gzipped: a page's states walked at three widths run to tens of megabytes of very repetitive JSON
    // the page's own addresses: it was opened through /api/canvas/serve (the hook), its files are where they are
    const serve = '/api/canvas/serve/'
    const json = JSON.stringify({ jobId: job.jobId, index: job.index, href: location.href, title: document.title, widths, desktop, signals, loadedFonts, installedStacks: [...installedStacks] })
      .split(location.origin + serve).join(location.origin + '/').split('"' + serve).join('"/')
    const body = await new Response(new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()
    // in parts of at most 8 MB: the server's proxy (proxy.ts) buffers a request body only up to 10 MB and cuts
    // the rest (a kanban's 150 states at three widths gzip past that); the last part's answer is the answer
    const PART = 8 << 20, parts = Math.max(1, Math.ceil(body.byteLength / PART)), upload = crypto.randomUUID()
    let r: Response | null = null
    for (let i = 0; i < parts; i++) {
      r = await fetch('/api/canvas/measure', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Oskar-Encoding': 'gzip', ...(parts > 1 ? { 'X-Oskar-Upload': upload, 'X-Oskar-Part': `${i}/${parts}` } : {}) },
        body: body.slice(i * PART, (i + 1) * PART),
      })
      if (!r.ok) break
    }
    r = r!
    tell(r.ok ? { done: true, installedStacks: [...installedStacks] } : { error: `the server refused the measurement (HTTP ${r.status}): ${(await r.text()).slice(0, 300)}` })
  } catch (e) {
    tell({ error: e instanceof Error ? e.message : String(e) })
  }
}

void main()
