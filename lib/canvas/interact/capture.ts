// ============================================================================
// lib/canvas/interact/capture.ts — a page as a designer's Figma file holds it, recorded in the page itself.
//
// Ralph, 10 Dec 2026: "design + screens", measured ONCE, desktop only. Runs inside the page (measure.js, in a
// hidden frame of the Oskar tab). The page is brought to rest (endless animations at their start, entries
// finished, the clock standing still) and walked; then what can be clicked is clicked:
//   - a click that changes much of the page leads to a SCREEN, walked once. Screens that differ only in their
//     data (one lead's detail and the next) are one screen: their elements are the same, keys and counts aside;
//   - a click that changes a small part (a menu, a star, a toggle) is no screen and is left out;
//   - a link to another page is noted, not followed; alert()/confirm() are answered, never shown.
// From the page at rest everything clickable is clicked; from a screen, what it adds (its close button, its tabs),
// two screens deep at most. A slide deck is its slides (captureDeck): one frame each.
// The builder (lib/canvas/interact/build.ts) makes a frame per screen, side by side, the clicks between them.
// ============================================================================
/* eslint-disable */
// @ts-nocheck — browser-side code

import { walkPage } from '../walk'

/** A walk of one state: the whole page (`document` = the page frame) or one element's subtree
 *  (`document` = that element), with what its layers need (images, SVG markup, run fonts). */
export interface StateWalk { file: { document: unknown }; images: Record<string, string>; svgs: Record<string, unknown>; runFonts: Record<string, unknown> }

/** A screen a click leads to: the whole page, walked. `label`: what was clicked to get there (the frame's name). */
export interface CapturedScreen { id: string; label: string; walk: StateWalk }
/** A click on `target` (an element's identity) on screen `from` (`s0`: the page at rest): the screen it leads to,
 *  or the page a link opens. */
export interface CapturedClick { from: string; target: string; to?: string; open?: string }
/** Where a deck goes: so many slides on or back, or to a slide (-1: the last). */
export type DeckMove = { by: number } | { to: number }
/** A slide deck: its slides, what the page shows over each (a page counter, a progress bar), and how it is moved through:
 *  its keys, where a click on a slide leads (in parts of its width), its buttons. */
export interface CapturedDeck {
  width: number; height: number
  /** a slide as it stands once its entry has run: one frame in Figma (Ralph, 10 Dec: never a frame per moment) */
  slides: { label: string; id: string; walk: StateWalk; over?: StateWalk[] }[]
  keys?: { key: string; move: DeckMove }[]
  zones?: { from: number; to: number; move: DeckMove }[]
  buttons?: { id: string; slide?: number; move?: DeckMove; open?: string }[]
}
/** What the page is at the desktop width: its screens and the clicks between them, or its slides. */
export interface CapturedInteractions { version?: string; screens: CapturedScreen[]; clicks: CapturedClick[]; deck?: CapturedDeck }
export interface CapturedWidth extends CapturedInteractions { width: number; base: any }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
// Not animation frames: a window that isn't in front gets few or none, and the capture runs in one.
// React flushes its updates in MessageChannel tasks; a style read makes the browser apply the change.
const task = () => new Promise<void>((r) => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0) })
const frames = async () => { await task(); await task(); void document.body.getBoundingClientRect(); await task() }

const propsOf = (el: Element) => {
  const k = Object.keys(el).find((x) => x.startsWith('__reactProps$'))
  return k ? (el as any)[k] : null
}

// ── React's state: recorded before a trigger, set back after it, so every trigger starts from the
// same page (no reload). Each function component's useState/useReducer hooks are set back through
// their own dispatch; a class component through setState.
type Saved = { set: (v: unknown) => void; value: unknown; read: () => unknown }[] & { store?: [string, string][][] }
function reactRoots(): any[] {
  const roots: any[] = []
  for (const el of document.querySelectorAll('*')) {
    const k = Object.keys(el).find((x) => x.startsWith('__reactContainer$'))
    if (k) roots.push((el as any)[k])
  }
  return roots
}
export function saveReactState(): Saved {
  const out: Saved = []
  // what the page keeps in the browser belongs to the state too (a dismissed card, the density) — and to the person
  // whose browser this is: the capture leaves it as it was
  out.store = [localStorage, sessionStorage].map((st) => Object.keys(st).map((k) => [k, st.getItem(k)!] as [string, string]))
  const seen = new Set<any>()
  const visit = (f: any) => {
    for (; f; f = f.sibling) {
      // the committed fiber of each pair (alternate) is enough: hooks share their queues
      if (!seen.has(f) && !seen.has(f.alternate)) {
        seen.add(f)
        if (f.tag === 0 || f.tag === 11 || f.tag === 15) {
          for (let h = f.memoizedState; h; h = h.next) {
            const q = h.queue
            if (q && typeof q.dispatch === 'function' && 'lastRenderedState' in q) {
              const hook = h, fiber = f
              out.push({ set: q.dispatch, value: currentHook(fiber, hook), read: () => currentHook(fiber, hook) })
            }
          }
        } else if (f.tag === 1 && f.stateNode && typeof f.stateNode.setState === 'function') {
          const inst = f.stateNode
          out.push({ set: (v) => inst.setState(v), value: inst.state, read: () => inst.state })
        }
      }
      if (f.child) visit(f.child)
    }
  }
  // React keeps two trees and swaps them at every render; the container holds on to the first one it made. The
  // live one is the root's `current` (reading the other gave a state back as it was one render ago).
  for (const r of reactRoots()) visit(r.stateNode?.current || r.current || r)
  return out
}
/** A hook's value now (the fiber pair swaps on every render: read the queue's last rendered state). */
function currentHook(_fiber: any, hook: any) {
  return hook.queue ? hook.queue.lastRenderedState : hook.memoizedState
}
export async function restoreReactState(saved: Saved) {
  for (const s of saved) if (!Object.is(s.read(), s.value)) s.set(() => s.value)
  await frames()
  await frames()
  // after the page's own effects have written theirs
  ;[localStorage, sessionStorage].forEach((st, i) => {
    const was = new Map(saved.store?.[i] || [])
    for (const k of Object.keys(st)) if (!was.has(k)) st.removeItem(k)
    for (const [k, v] of was) if (st.getItem(k) !== v) st.setItem(k, v)
  })
}

/** The identity the walk gives an element (same rule as walk.ts: tag + React key, else place among same-tag siblings). */
export function identity(el: Element): string {
  const key = (e: Element) => {
    const fk = Object.keys(e).find((k) => k.startsWith('__reactFiber$'))
    for (let f = fk && (e as any)[fk]; f; f = f.return) {
      if (f.key != null) return String(f.key)
      if (f.return && f.return.stateNode instanceof Element) break
    }
    return null
  }
  const steps: string[] = []
  for (let e: Element | null = el; e && e !== document.documentElement; e = e.parentElement) {
    const tag = e.tagName.toLowerCase(), k = key(e)
    if (k != null) { steps.unshift(`${tag}[${k}]`); continue }
    let nth = 1
    for (let p = e.previousElementSibling; p; p = p.previousElementSibling) if (p.tagName === e.tagName && key(p) == null) nth++
    steps.unshift(nth > 1 ? `${tag}:${nth}` : tag)
  }
  return steps.join('/')
}

/** Every CSS transition started by a change, run to its end; the longest one's timing. */
async function settleTransitions(): Promise<{ duration: number; easing: string } | null> {
  await frames()
  let longest: { duration: number; easing: string } | null = null
  for (const a of document.getAnimations()) {
    if (a.constructor.name !== 'CSSTransition') continue
    const t = a.effect!.getTiming()
    const d = Number(t.duration) || 0
    if (!longest || d > longest.duration) longest = { duration: d, easing: String(t.easing) }
    a.finish()
  }
  await frames()
  return longest
}

/** The page at rest: endless animations at their start, finite ones finished, all paused. */
function rest(anims: Animation[]) {
  for (const a of anims) {
    const t = a.effect!.getTiming()
    a.pause()
    if (t.iterations === Infinity) a.currentTime = 0
    else a.currentTime = (Number(t.delay) || 0) + (Number(t.duration) || 0) * (Number(t.iterations) || 1)
  }
}

const walkFull = (width: number) => walkPage({ level: 2, viewport: width })

/** A layer's own look (not its place: a list that moved down is the same list), and its children's
 *  identities (one added, removed or moved is a change of its parent). */
const ownLook = (n: any) => JSON.stringify({
  // a child without an identity of its own (a text, a gap, a ::before box) counts with its whole look
  ...n, id: undefined, children: (n.children || []).map((c: any) => c.pluginData?.oskar?.id || JSON.stringify(c, (k, v) => (k === 'id' ? undefined : k === 'absoluteBoundingBox' ? { width: v.width, height: v.height } : v))),
  absoluteBoundingBox: n.absoluteBoundingBox ? { width: n.absoluteBoundingBox.width, height: n.absoluteBoundingBox.height } : undefined,
})
function indexLooks(root: any): Map<string, string> {
  const m = new Map<string, string>()
  const v = (n: any) => { const id = n.pluginData?.oskar?.id; if (id) m.set(id, ownLook(n)); (n.children || []).forEach(v) }
  v(root)
  return m
}
/** The elements that changed on their own between the page at rest and `page`: the outermost changed ones
 *  (a selected card, an opened drawer, a count), each kept whole. Null when the page itself changed, or so
 *  much that the state is the page. */
function changedRoots(page: any, rest: Map<string, string>): string[] | null {
  const now = indexLooks(page)
  const changed = new Set<string>()
  for (const [id, l] of now) if (rest.has(id) && rest.get(id) !== l) changed.add(id)
  const roots = [...changed].filter((id) => ![...changed].some((o) => o !== id && id.startsWith(o + '/')))
  const pageId = page.pluginData?.oskar?.id
  if (!roots.length || roots.length > 40 || roots.some((r) => r.split('/').length <= 2 || r === pageId)) return null
  return roots
}

/** One state: the element `target`'s subtree (or, with a screen's `looks`, the elements that changed on their
 *  own when they are a small part of the page, else the whole page frame), with what its layers use. */
async function walkState(width: number, target: string | null, looks?: Map<string, string>, level = 2): Promise<StateWalk & { roots?: string[] | null; page?: any }> {
  const one = target ? [...document.querySelectorAll('*')].find((e) => identity(e) === target) : null
  const r: any = one ? await walkPage({ level, viewport: width, root: one }) : await walkFull(width)
  const page = r.file.document.children[0].children[0]
  const byId = new Map<string, any>()
  const index = (n: any) => { const id = n.pluginData?.oskar?.id; if (id) byId.set(id, n); (n.children || []).forEach(index) }
  index(page)
  let roots: string[] | null = null
  let doc: any
  if (target) doc = byId.get(target)
  else if (looks && (roots = changedRoots(page, looks))) {
    const part = roots.map((id) => byId.get(id))
    // one change of much of the page (a lead opened over it): a screen of its own. Many small ones, however much they come
    // to together (every card in another density), and changes side by side in separate places, are parts: each a
    // component with its looks, so the switch goes with the visitor from screen to screen instead of doubling them all.
    const sizes = part.map(layersOf), total = sizes.reduce((a, n) => a + n, 0), all = layersOf(page)
    if (total > Math.max(60, all * 0.4) && (total > all * 0.95 || Math.max(...sizes) > Math.max(60, all * 0.4))) { roots = null; doc = page }
    else doc = { type: 'FRAME', name: 'changed', children: part }
  }
  else doc = page
  if (!doc) return { file: { document: { type: 'FRAME', name: 'missing', children: [] } }, images: {}, svgs: {}, runFonts: {} }
  // only what these layers use
  const used = new Set<string>(), svgKeys = new Set<string>()
  const visit = (n: any) => {
    for (const f of n.fills || []) if (f.imageRef) used.add(f.imageRef)
    if (n.pluginData?.oskar?.svg) svgKeys.add(n.pluginData.oskar.svg)
    for (const c of n.children || []) visit(c)
  }
  visit(doc)
  return {
    roots,
    ...(target ? {} : { page }),
    file: { document: doc },
    images: Object.fromEntries(Object.entries(r.images).filter(([k]) => used.has(k))),
    svgs: Object.fromEntries(Object.entries(r.svgs).filter(([k]) => svgKeys.has(k))),
    runFonts: r.runFonts,
  }
}

/** Every scroll position as the page opened: what the capture did (a field with the cursor in it, the width before this
 *  one) leaves the page's boxes scrolled, also those that only hide what overflows them. */
const opened = new Map<Element, { left: number; top: number; end: boolean }>()
let openedSeen = false
function scrollsAsOpened() {
  const all = [document.scrollingElement || document.documentElement, ...document.querySelectorAll('body, body *')]
  if (!openedSeen) { openedSeen = true; for (const e of all) if (e.scrollLeft || e.scrollTop) opened.set(e, { left: e.scrollLeft, top: e.scrollTop, end: e.scrollTop + e.clientHeight >= e.scrollHeight - 2 }); return }
  for (const e of all) {
    if (!e.scrollLeft && !e.scrollTop && !opened.has(e)) continue
    const o = opened.get(e)
    e.scrollLeft = o?.left || 0
    e.scrollTop = o ? (o.end ? e.scrollHeight : o.top) : 0
  }
}
const layersOf = (n: any): number => 1 + (n.children || []).reduce((a: number, c: any) => a + layersOf(c), 0)

/** The page: at rest, its screens and the clicks between them — or, a slide deck, its slides. */
export async function captureScreens(width: number, log: (s: string) => void = () => {}): Promise<CapturedWidth> {
  // what a click calls instead of leaving or stopping the page: noted, never shown or followed
  const calls: { open?: string } = {}
  const w = window as any
  w.alert = () => {}
  w.confirm = () => true
  w.prompt = () => null
  w.print = () => {}
  w.open = (u: unknown) => { calls.open = new URL(String(u), location.href).href; return null }
  // a link the page lets through would take this page away: where it goes is noted instead. Held on the way down,
  // before the page can stop the click from coming back up; whether the page itself held it back is known after.
  const onLink = (e: MouseEvent) => {
    const a = (e.target as Element)?.closest?.('a[href]') as HTMLAnchorElement | null
    if (!a || (a.getAttribute('href') || '').startsWith('#')) return
    let prevented = false
    Event.prototype.preventDefault.call(e)
    Object.defineProperty(e, 'preventDefault', { value: () => { prevented = true } })
    Object.defineProperty(e, 'defaultPrevented', { get: () => prevented })
    queueMicrotask(() => { if (!prevented && !a.hasAttribute('download')) calls.open = a.href })
  }
  const onSubmit = (e: Event) => e.preventDefault()
  window.addEventListener('click', onLink, true)
  window.addEventListener('submit', onSubmit, true)
  const done = () => { window.removeEventListener('click', onLink, true); window.removeEventListener('submit', onSubmit, true) }

  const hook = w.__oskarHook
  // a slide deck is its slides, one frame each, at the deck's own size
  const stage = document.querySelector('deck-stage') as any
  if (stage && typeof stage.goTo === 'function') {
    const base = await walkFull(width)
    const deck = await captureDeck(width, stage, hook, log)
    done()
    return { width, base, screens: [], clicks: [], deck }
  }

  // the clock stands still while the page is captured (a live clock would make every moment another page)
  if (hook) hook.clock.start()
  else if (!(w.Date as any).__oskarFrozen) {
    const Real = w.Date, at = Real.now()
    class Frozen extends Real { constructor(...a: any[]) { if (a.length) super(...(a as [])); else super(at) } static now() { return at } }
    ;(Frozen as any).__oskarFrozen = true
    w.Date = Frozen
  }
  const running = () => document.getAnimations().filter((a) => a.constructor.name !== 'CSSTransition' && a.effect && (a.effect as KeyframeEffect).target)
  rest(running())
  scrollsAsOpened()
  await frames()
  const base = await walkFull(width)
  const restPage = base.file.document.children[0].children[0]

  const byIdentity = (id: string) => [...document.querySelectorAll('*')].find((e) => identity(e) === id) || null
  const clickable = () => [...new Set([
    ...[...document.querySelectorAll('*')].filter((e) => propsOf(e)?.onClick).map(identity),
    ...[...document.querySelectorAll('a[href]')].filter((a) => !(a.getAttribute('href') || '').startsWith('#')).map(identity),
  ])]
  const hash = () => { let h = 0; const t = document.body.innerHTML; for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0; return h + ':' + t.length }
  /** a screen known again whatever data it shows: its elements, without React keys or places among siblings */
  const signature = (page: any) => {
    const paths = new Set<string>()
    const v = (n: any) => { const id = n.pluginData?.oskar?.id; if (id) paths.add(id.replace(/\[[^\]]*\]/g, '[]').replace(/:\d+/g, '')); (n.children || []).forEach(v) }
    v(page)
    return [...paths].sort().join('\n')
  }
  /** a change of much of the page (another view, a lead opened over it), not of a part of it */
  const isScreen = (page: any, looks: Map<string, string>) => {
    const roots = changedRoots(page, looks)
    if (!roots) return true
    const byId = new Map<string, any>()
    const index = (n: any) => { const id = n.pluginData?.oskar?.id; if (id) byId.set(id, n); (n.children || []).forEach(index) }
    index(page)
    const sizes = roots.map((id) => layersOf(byId.get(id) || {})), total = sizes.reduce((a, n) => a + n, 0), all = layersOf(page)
    return total > Math.max(60, all * 0.4) && (total > all * 0.95 || Math.max(...sizes) > Math.max(60, all * 0.4))
  }
  /** what was clicked, in its own words: its texts one after the other (an avatar's letter, a name, a town) */
  const labelOf = (el: Element) => {
    const parts: string[] = []
    const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let n = tw.nextNode(); n && parts.join(' ').length < 48; n = tw.nextNode()) { const t = n.textContent!.replace(/\s+/g, ' ').trim(); if (t) parts.push(t) }
    const t = parts.join(' ') || el.getAttribute('aria-label') || el.getAttribute('title') || el.tagName.toLowerCase()
    return t.length > 48 ? t.slice(0, 47) + '…' : t
  }
  /** an item of a list the page draws from its data (React keys): every item of it opens the same kind of screen */
  const kindOf = (target: string) => target.replace(/\[[^\]]*\]/g, '[]')

  const MAX_SCREENS = 12, MAX_CLICKS = 600
  const screens: CapturedScreen[] = []
  const clicks: CapturedClick[] = []
  const restTargets = new Set(clickable())
  const known = [{ id: 's0', saved: saveReactState(), looks: indexLooks(restPage), depth: 0 }]
  const bySignature = new Map<string, string>([[signature(restPage), 's0']])
  const byHash = new Map<string, string>([[hash(), 's0']])
  let clicked = 0
  for (let qi = 0; qi < known.length && clicked < MAX_CLICKS; qi++) {
    const here = known[qi]
    const back = async () => { await restoreReactState(here.saved); rest(running()); await settleTransitions(); scrollsAsOpened() }
    await back()
    // an item of a list led to a screen: the list's other items lead to that screen too (one lead's detail is the
    // lead detail), without a click each
    const ledBy = new Map<string, string>()
    // at rest everything; on a screen what it adds (the rest does there what it does at rest)
    for (const target of clickable().filter((t) => here.id === 's0' || !restTargets.has(t))) {
      if (clicked >= MAX_CLICKS) break
      const kind = kindOf(target)
      if (kind !== target && ledBy.has(kind)) { clicks.push({ from: here.id, target, to: ledBy.get(kind) }); continue }
      const el = byIdentity(target)
      if (!el) continue
      if (++clicked % 50 === 0) log(`${screens.length + 1} screens, ${clicked} clicks…`)
      delete calls.open
      const before = hash()
      ;(el as HTMLElement).click()
      await settleTransitions()
      const after = hash()
      if (calls.open) clicks.push({ from: here.id, target, open: calls.open })
      if (after === before) continue
      let to = byHash.get(after)
      if (!to) {
        rest(running())
        const sw = await walkState(width, null)
        const page = sw.page
        delete sw.page
        if (!isScreen(page, here.looks)) { await back(); continue } // a part of the page changed: no screen
        const sig = signature(page)
        to = bySignature.get(sig)
        if (!to) {
          if (screens.length + 1 >= MAX_SCREENS || here.depth >= 2) { await back(); continue }
          to = 's' + known.length
          bySignature.set(sig, to)
          screens.push({ id: to, label: labelOf(el), walk: sw })
          known.push({ id: to, saved: saveReactState(), looks: indexLooks(page), depth: here.depth + 1 })
        }
        byHash.set(after, to)
      }
      if (to !== here.id) { clicks.push({ from: here.id, target, to }); if (kind !== target) ledBy.set(kind, to) }
      await back()
    }
  }
  log(`${screens.length + 1} screens, ${clicks.length} clicks between them`)
  const atRest = known[0].saved
  await restoreReactState(atRest)
  if (hook) hook.clock.stop()
  done()
  return { width, base, screens, clicks }
}

/** Every slide of a <deck-stage>, at its authored size (its `noscale`: 1920×1080 unscaled), each walked once
 *  the deck has gone to it (its own goTo) and the slide's entry (counters, reveals, the page's timers) has run. */
async function captureDeck(width: number, stage: any, hook: any, log: (s: string) => void): Promise<CapturedDeck> {
  const W = Number(stage.getAttribute('width')) || 1920, H = Number(stage.getAttribute('height')) || 1080
  stage.setAttribute('noscale', '')
  // a deck that fits itself to the window by a transform (its own script's scale(innerWidth/1920)): the slides
  // are measured at their authored size, never shrunk — the stage and what holds it are drawn unscaled
  for (let e: HTMLElement | null = stage; e && e !== document.documentElement; e = e.parentElement) {
    if (getComputedStyle(e).transform !== 'none') e.style.setProperty('transform', 'none', 'important')
  }
  const slides = [...stage.children].filter((e: Element) => e.hasAttribute('data-slide') || e.tagName === 'SECTION' || e.tagName === 'ARTICLE') as HTMLElement[]
  // what the page keeps over its slides (fixed to the window) is laid out over a window of the slides' size: inside a
  // transformed box, fixed is fixed to that box
  for (const [k, v] of [['margin', '0'], ['width', W + 'px'], ['height', H + 'px'], ['min-height', '0'], ['position', 'relative'], ['transform', 'translateZ(0)']]) document.body.style.setProperty(k, v, 'important')
  const out: CapturedDeck = { width: W, height: H, slides: [] }
  /** what stands over the slides: every visible element outside the stage */
  const furniture = (): HTMLElement[] => {
    const found: HTMLElement[] = []
    const visit = (e: Element) => {
      for (const c of e.children) {
        if (!(c instanceof HTMLElement) || c === stage || /^(SCRIPT|STYLE|LINK|TEMPLATE|NOSCRIPT)$/.test(c.tagName)) continue
        if (c.contains(stage)) { visit(c); continue }
        const cs = getComputedStyle(c), r = c.getBoundingClientRect()
        if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.02 || r.width < 1 || r.height < 1) continue
        found.push(c)
      }
    }
    visit(document.body)
    return found
  }
  /** The slide's entry runs to its end: timers and frames it set running get `ms` (virtual with the hook), then
   *  every finite animation ends where it ends. A slide is one frame, as it stands once it has come in. */
  const settle = async (ms = 4000) => {
    if (hook) { if (!hook.clock.virtual()) hook.clock.start(); hook.clock.advance(hook.clock.now() + ms) }
    else await sleep(1200)
    await frames()
    for (const a of document.getAnimations()) { const t = a.effect?.getTiming(); if (t && t.iterations !== Infinity) a.finish(); else { a.pause(); a.currentTime = 0 } }
    await frames()
  }
  // the deck stands on its first slide already: away from it and back, it comes in like the others
  if (slides.length > 1) { stage.goTo(1); await settle() }
  for (let i = 0; i < slides.length; i++) {
    stage.goTo(i)
    await task(); await task()
    // as long as the moments of an entry were followed before (4 s, then 4 s more): counters, typed lines, pictures in turn
    await settle(8000)
    const s = slides[i]
    const label = s.getAttribute('data-label') || s.getAttribute('data-screen-label') || `Slide ${i + 1}`
    const over: StateWalk[] = []
    for (const e of furniture()) over.push(await walkState(width, identity(e)))
    out.slides.push({ label, id: identity(s), walk: await walkState(width, identity(s)), ...(over.length ? { over } : {}) })
    log(`slide ${i + 1}/${slides.length}: ${label}`)
  }

  // ── how it is moved through: every key and every place of a slide tried from two slides
  const step = async () => { if (hook) hook.clock.advance(hook.clock.now() + 900); await frames() }
  const current = () => {
    const shown = slides.map((s, i) => ({ i, cs: getComputedStyle(s), r: s.getBoundingClientRect() })).filter(({ cs, r }) => cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity) > 0.5 && r.width > 0 && Math.abs(r.left - stage.getBoundingClientRect().left) < W / 2)
    return shown.length === 1 ? shown[0].i : typeof stage.index === 'number' ? stage.index : shown.length ? shown[shown.length - 1].i : -1
  }
  const last = slides.length - 1
  // two slides from which neither end is one step away tell a way on from a place; a short deck has none: all its slides do
  const from = last >= 6 ? [2, 5] : slides.map((_, i) => i)
  /** what `act` does from them: the same slide each time, or the same way on (as far as the deck goes) */
  const moveOf = async (act: () => void): Promise<DeckMove | null> => {
    const got: number[] = []
    for (const f of from) { stage.goTo(f); await step(); act(); await step(); got.push(current()) }
    if (got.some((g) => g < 0) || got.every((g, k) => g === from[k])) return null
    if (got.every((g) => g === got[0])) return { to: got[0] === last && last > 9 ? -1 : got[0] }
    const by = got.map((g, k) => g - from[k]).find((d) => d)!
    return got.every((g, k) => g === from[k] + by || (g === from[k] && (from[k] + by < 0 || from[k] + by > last))) ? { by } : null
  }
  if (slides.length > 1) {
    const codes: Record<string, string> = { ' ': 'Space' }
    const press = (key: string) => () => { (document.activeElement && document.activeElement !== document.body ? document.activeElement : document.body).dispatchEvent(new KeyboardEvent('keydown', { key, code: codes[key] || (/^\d$/.test(key) ? 'Digit' + key : /^[a-z]$/.test(key) ? 'Key' + key.toUpperCase() : key), bubbles: true, cancelable: true })) }
    out.keys = []
    for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', ' ', 'PageDown', 'PageUp', 'Home', 'End', 'Enter', 'Backspace', ...'1234567890', 'r', 'n', 'p']) { const move = await moveOf(press(key)); if (move) out.keys.push({ key, move }) }
    // a click on the slide itself, across its width
    const clickAt = (at: number) => moveOf(() => { const s = slides[current()] || slides[0], r = stage.getBoundingClientRect(); s.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, clientX: r.left + r.width * at, clientY: r.top + r.height / 2 })) })
    const same = (x: DeckMove | null, y: DeckMove | null) => JSON.stringify(x) === JSON.stringify(y)
    const marks: { at: number; move: DeckMove | null }[] = []
    for (const at of [0.02, 0.14, 0.26, 0.38, 0.5, 0.62, 0.74, 0.86, 0.98]) marks.push({ at, move: await clickAt(at) })
    out.zones = []
    let start = 0
    for (let k = 0; k < marks.length; k++) {
      const next = marks[k + 1]
      if (next && same(next.move, marks[k].move)) continue
      // where one way of answering ends and the next begins, to half a percent
      let lo = marks[k].at, hi = next ? next.at : 1
      if (next) for (let i = 0; i < 5; i++) { const mid = (lo + hi) / 2; if (same(await clickAt(mid), marks[k].move)) lo = mid; else hi = mid }
      const end = next ? Math.round((lo + hi) / 2 * 200) / 200 : 1
      if (marks[k].move) out.zones.push({ from: start, to: end, move: marks[k].move! })
      start = end
    }
    // its buttons, over the slides and on them
    out.buttons = []
    const opens: string[] = []
    const hold = (e: MouseEvent) => { const a = (e.target as Element)?.closest?.('a[href]') as HTMLAnchorElement | null; if (a && !(a.getAttribute('href') || '').startsWith('#')) { opens.push(a.href); e.preventDefault() } }
    window.addEventListener('click', hold, true)
    const acts = (root: Element) => [root, ...root.querySelectorAll('*')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && ((e as any).onclick || e.tagName === 'BUTTON' || (e.tagName === 'A' && e.hasAttribute('href')) || (hook && hook.listeners(e).includes('click'))) }) as HTMLElement[]
    for (const e of furniture().flatMap(acts)) { const move = await moveOf(() => e.click()); if (move) out.buttons.push({ id: identity(e), move }) }
    for (let i = 0; i < slides.length; i++) {
      stage.goTo(i); await step()
      for (const e of acts(slides[i]).filter((x) => x !== slides[i]).slice(0, 40)) {
        opens.length = 0
        e.click(); await step()
        const now = current()
        if (opens.length) out.buttons.push({ id: identity(e), slide: i, open: opens[0] })
        else if (now >= 0 && now !== i) out.buttons.push({ id: identity(e), slide: i, move: now === i + 1 ? { by: 1 } : now === i - 1 ? { by: -1 } : { to: now } })
        if (now !== i) { stage.goTo(i); await step() }
      }
    }
    window.removeEventListener('click', hold, true)
    log(`deck: ${out.keys.length} keys, ${out.zones.length} click zones, ${out.buttons.length} buttons`)
  }
  stage.goTo(0)
  if (hook) hook.clock.stop()
  return out
}
/** The page played in virtual time from a click on `el` until it comes to rest (or 4 minutes): walked at every
 *  beat — when the page changed (at most every 250 ms) and, while something animates, every 120 ms. Animations
 *  are posed at their virtual time. The first timeline of a measurement also takes the soundtrack. */
