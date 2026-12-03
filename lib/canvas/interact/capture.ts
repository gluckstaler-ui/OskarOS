// ============================================================================
// lib/canvas/interact/capture.ts — what a page DOES, recorded in the page itself (WP-INTERACTIVE-PROTOTYPES).
//
// Runs in the page's own window like the walk (lib/canvas/walk.ts). It brings the page to a known
// resting state (endless animations at their start, entry animations finished), walks it, then records
// each behaviour with a walk of the state it leads to:
//   animations  document.getAnimations(): keyframes and timing, a walk at every keyframe offset
//   hovers      React onMouseEnter/onMouseLeave (fired the way React listens: mouseover/mouseout)
//   clicks      React onClick: what it called (alert/confirm/open, hooked) or what it changed
// The builder (lib/canvas/interact/build.ts) turns that into Figma's prototype model. Layers are matched
// across walks by their identity (pluginData.oskar.id, set by the walk).
// ============================================================================
/* eslint-disable */
// @ts-nocheck — browser-side code

import { walkPage } from '../walk'
import { Packer, layersOf, type Pack, type WalkRef } from './pack'

/** A walk of one state: the whole page (`document` = the page frame) or one element's subtree
 *  (`document` = that element), with what its layers need (images, SVG markup, run fonts). */
export interface StateWalk { file: { document: unknown }; images: Record<string, string>; svgs: Record<string, unknown>; runFonts: Record<string, unknown> }

export interface Timing { duration: number; delay: number; iterations: number | null; direction: string; easing: string; fill: string }
export interface CapturedAnimation {
  name: string
  target: string // identity of the animated element
  timing: Timing
  keyframes: { offset: number; easing: string; props: Record<string, string> }[]
  snapshots: { offset: number; walk: StateWalk }[] // the animated element walked at that offset
  at?: WalkRef // the element at rest where it animates (its look and place)
}
/** `at`: the element where it was hovered (its look — its entry in the pack — and place): elsewhere it hovers so only
 *  while it looks so. */
export interface CapturedHover { target: string; at?: WalkRef; walk: StateWalk; transition: { duration: number; easing: string } | null }
/** A state of the page a click leads to (the first is the page at rest). `screen`: the screen it belongs to —
 *  itself when it is a screen of its own (a lead opened, another tab: `walk` holds the whole page, a frame in
 *  Figma), else the screen it changes a small part of (a status button pressed): `walk` holds the elements that
 *  changed (`roots`, outermost) as its document's children. `targets`: what can be clicked there. */
export interface CapturedState { id: string; screen: string; walk: StateWalk | null; path: string[]; explored?: string[]; targets?: string[]; roots?: string[] | null; /** a panel over the whole window: what's behind it can't be clicked */ modal?: string }
/** A click on `target` in state `from`: the state it leads to, or what it calls instead. `shared`: it changes only parts
 *  that look the same on another screen, where it was captured (a chat box beside whatever lead is open): `to` is the
 *  state there, its changed parts are this screen's too. */
export interface CapturedEdge { from: string; target: string; to?: string; shared?: boolean; call?: { alert?: string; confirm?: string; open?: string }; transition: { duration: number; easing: string } | null }
/** Data the page keeps live rather than as states (WP-INTERACTIVE-PROTOTYPES, kanban): what can be dragged where,
 *  numbers that count or sum a list, text fields and the lists they filter. Element identities throughout. */
export interface CapturedData {
  /** rank: where each item sorts (the page keeps its lists in one order; a dropped item lands by it);
   *  looks: an item as the page draws it in each other list (a lead card takes its stage's colours) */
  drag: { items: string[]; zones: { zone: string; list: string }[]; verified: boolean; rank?: Record<string, number>; looks?: Record<string, Record<string, { at: string; walk: StateWalk }>> }
  /** a text (its element, the index among that element's texts) whose number is a list's count or a field's sum */
  computed: { el: string; text: number; kind: 'count' | 'sum'; lists: string[]; field?: string; format: { prefix: string; suffix: string; sep: string }; shown?: boolean; /** which number of the element's whole text it is */ nth?: number; /** the word after a single one, and after any other number */ words?: [string, string] }[]
  /** what a list shows when nothing is in it, and where (from the list's corner) */
  empty?: { list: string; x: number; y: number; walk: StateWalk }[]
  inputs: { el: string; placeholder: string; color: string; filters?: { list: string; items: Record<string, string> }; focus?: StateWalk }[]
}
/** The looks the live data walked (an item in another list, a focused field): taken like the states' walks. */
export const lookWalks = (d?: CapturedData): StateWalk[] => [
  ...Object.values(d?.drag.looks || {}).flatMap((byList) => Object.values(byList).map((l) => l.walk)),
  ...(d?.inputs || []).flatMap((i) => (i.focus ? [i.focus] : [])),
  ...(d?.empty || []).map((e) => e.walk),
]
/** What a click sets going in time (a cinematic): the page walked at every beat, `at` ms after the click;
 *  `moving`: something animated into this beat (the step to it is motion, not a cut); the soundtrack it
 *  played (a WAV, base64), from the click on. */
export interface CapturedTimeline { trigger: string; beats: { at: number; moving: boolean; walk: StateWalk }[]; end: number; sound?: { wav: string; seconds: number } }
/** A slide deck (a <deck-stage>): every slide walked at the deck's authored size, as the deck shows it once its
 *  entry has run. In Figma a deck is its slides: one frame each, side by side, the keys going from one to the next. */
/** Where a deck goes: so many slides on or back, or to a slide (-1: the last). */
export type DeckMove = { by: number } | { to: number }
/** A slide deck: its slides, what the page shows over each (a page counter, a progress bar), and how it is moved through:
 *  its keys, where a click on a slide leads (in parts of its width), its buttons. */
export interface CapturedDeck {
  width: number; height: number
  slides: { label: string; id: string; walk: StateWalk; over?: StateWalk[]; /** how it comes in: the slide at moments of its entry (ms), each moving on to the next; `walk` is where it ends */ beats?: { at: number; moving: boolean; walk: StateWalk }[]; end?: number }[]
  keys?: { key: string; move: DeckMove }[]
  zones?: { from: number; to: number; move: DeckMove }[]
  buttons?: { id: string; slide?: number; move?: DeckMove; open?: string }[]
}
export interface CapturedInteractions { version?: string; animations: CapturedAnimation[]; hovers: CapturedHover[]; states: CapturedState[]; edges: CapturedEdge[]; truncated?: boolean; data?: CapturedData; timelines?: CapturedTimeline[]; deck?: CapturedDeck; pack?: Pack; restAt?: WalkRef }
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

/** A page's own CSS hovers: a script can't put the pointer on an element, so every `:hover` rule gets a copy right after
 *  it with the class `oskar-hover` in its place (the same weight, the same turn in the cascade). Answers the selectors of
 *  what is hovered (`.card:hover .tag` → `.card`). */
const HOVERED = 'oskar-hover'
function cssHovers(): string[] {
  const who = new Set<string>()
  const visit = (box: CSSStyleSheet | CSSGroupingRule) => {
    for (let i = 0; i < box.cssRules.length; i++) {
      const r = box.cssRules[i]
      if (r instanceof CSSMediaRule && !matchMedia(r.conditionText).matches) continue
      if (!(r instanceof CSSStyleRule)) { if (r instanceof CSSGroupingRule) visit(r); continue }
      const sel = r.selectorText
      if (!sel.includes(':hover') || /:not\([^)]*:hover/.test(sel)) continue
      for (const part of sel.split(/,(?![^(]*\))/)) { const at = part.indexOf(':hover'); if (at > 0 && !/[\s>+~]$/.test(part.slice(0, at))) who.add(part.slice(0, at).trim()) }
      try { box.insertRule(r.cssText.replace(sel, sel.replace(/:hover/g, '.' + HOVERED)), i + 1); i++ } catch { /* a rule Chrome won't take back */ }
    }
  }
  for (const sheet of [...document.styleSheets, ...document.adoptedStyleSheets]) { try { visit(sheet) } catch { /* another site's sheet: its rules can't be read */ } }
  return [...who]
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

export async function captureWidth(width: number, log: (s: string) => void = () => {}): Promise<CapturedWidth> {
  // hooks: what a click calls instead of changing the page
  const calls: { alert?: string; confirm?: string; open?: string } = {}
  const w = window as any
  w.alert = (m: unknown) => { calls.alert = String(m) }
  w.confirm = (m: unknown) => { calls.confirm = String(m); return true }
  w.prompt = (m: unknown) => { calls.confirm = String(m ?? ''); return null } // a dialog too (asked and cancelled): left alone it would stop the page
  w.print = () => {}
  w.open = (u: unknown) => { calls.open = new URL(String(u), location.href).href; return null }
  // a link the page lets through would take this window away: what it opens is noted instead. Held on the way
  // down, before the page can stop the click from coming back up (a panel that keeps its clicks to itself);
  // whether the page itself held the link back is known once its handlers have run.
  const onLink = (e: MouseEvent) => {
    const a = (e.target as Element)?.closest?.('a[href]') as HTMLAnchorElement | null
    if (!a || (a.getAttribute('href') || '').startsWith('#')) return
    let prevented = false
    Event.prototype.preventDefault.call(e)
    Object.defineProperty(e, 'preventDefault', { value: () => { prevented = true } })
    Object.defineProperty(e, 'defaultPrevented', { get: () => prevented })
    queueMicrotask(() => { if (!prevented && !a.hasAttribute('download')) calls.open = a.href })
  }
  window.addEventListener('click', onLink, true)
  const onSubmit = (e: Event) => e.preventDefault()
  window.addEventListener('submit', onSubmit, true)
  // a link made on the spot and clicked without ever being on the page ("Download PNG", perhaps seconds later):
  // no click event reaches the window, so its click itself is held
  const linkClick = HTMLAnchorElement.prototype.click as any
  if (!linkClick.__oskar) {
    const held = function (this: HTMLAnchorElement) {
      if (this.isConnected) return linkClick.call(this)
      if (!this.hasAttribute('download') && this.href) calls.open = this.href
    }
    ;(held as any).__oskar = true
    HTMLAnchorElement.prototype.click = held
  }

  // the page's clock stands still while it's captured (a live clock or countdown would make every
  // moment a state of its own): the prototype shows the time it was captured at. With Oskar's hook
  // (lib/canvas/interact/hook.ts, the page opened through /api/canvas/serve) the whole clock stands still —
  // timers and animation frames too — and moves only when a timeline is played.
  const hook = w.__oskarHook
  // a slide deck is its slides (one frame each): taken once, at the deck's own size, whatever the width
  const stage = document.querySelector('deck-stage') as any
  if (stage && typeof stage.goTo === 'function') {
    const base = await walkFull(width)
    const deck = deckTaken ? undefined : await captureDeck(width, stage, hook, log)
    deckTaken = true
    return { width, base, animations: [], hovers: [], states: [{ id: 's0', screen: 's0', walk: null, path: [] }], edges: [], deck }
  }
  if (hook) hook.clock.start()
  else if (!(w.Date as any).__oskarFrozen) {
    const Real = w.Date, at = Real.now()
    class Frozen extends Real { constructor(...a: any[]) { if (a.length) super(...(a as [])); else super(at) } static now() { return at } }
    ;(Frozen as any).__oskarFrozen = true
    w.Date = Frozen
  }
  const anims = document.getAnimations().filter((a) => a.constructor.name !== 'CSSTransition' && a.effect && (a.effect as KeyframeEffect).target)
  rest(anims)
  scrollsAsOpened()
  await frames()
  const base = await walkFull(width)

  // every walk below goes into one table, identical parts once (pack.ts): `refs` = the looks of a screen's elements
  const packer = new Packer()
  const pageOf = (b: any) => b.file.document.children[0].children[0]
  const restRefs = new Map<string, WalkRef>()
  Object.assign(packer.pack.images, (base as any).images || {})
  Object.assign(packer.pack.runFonts, (base as any).runFonts || {})
  const restAt = packer.put(pageOf(base), (base as any).svgs || {}, restRefs)

  // animations: a walk at each keyframe offset (the others stay at rest). Captured on the screen they run on:
  // at rest, and where a click brings new ones.
  const animations: CapturedAnimation[] = []
  const animated = new Set<string>()
  const takeAnimations = async (list: Animation[], refs: Map<string, WalkRef>) => {
    for (const a of list) {
      const fx = a.effect as KeyframeEffect
      const target = identity(fx.target as Element)
      const id = target + '|' + ((a as any).animationName || '')
      if (animated.has(id)) continue
      animated.add(id)
      const t = fx.getTiming()
      const timing: Timing = { duration: Number(t.duration) || 0, delay: Number(t.delay) || 0, iterations: t.iterations === Infinity ? null : Number(t.iterations), direction: String(t.direction), easing: String(t.easing), fill: String(t.fill) }
      const keyframes = fx.getKeyframes().map((k: any) => ({
        offset: k.computedOffset ?? k.offset, easing: k.easing || 'linear',
        props: Object.fromEntries(Object.entries(k).filter(([p]) => !['offset', 'computedOffset', 'easing', 'composite'].includes(p)).map(([p, v]) => [p, String(v)])),
      }))
      const snapshots: { offset: number; walk: StateWalk }[] = []
      for (const o of [...new Set(keyframes.map((k) => k.offset))]) {
        a.currentTime = timing.delay + timing.duration * Math.min(o, 0.9999)
        await frames()
        snapshots.push({ offset: o, walk: packer.walk(await walkState(width, target)) })
      }
      rest([a])
      animations.push({ name: (a as any).animationName || 'animation', target, timing, keyframes, snapshots, at: refs.get(target) })
      log(`animation ${(a as any).animationName} on ${target}`)
    }
  }
  const running = () => document.getAnimations().filter((a) => a.constructor.name !== 'CSSTransition' && a.effect && (a.effect as KeyframeEffect).target)
  await takeAnimations(anims, restRefs)
  await frames()

  const atRest = saveReactState()
  const restAgain = async () => { await restoreReactState(atRest); rest(running()); await settleTransitions(); scrollsAsOpened() }

  const byIdentity = (id: string) => [...document.querySelectorAll('*')].find((e) => identity(e) === id) || null
  const withHandler = (want: (p: any) => boolean) => [...document.querySelectorAll('*')].filter((e) => { const p = propsOf(e); return p && want(p) }).map(identity)

  // hovers: React's enter/leave, fired as React listens for them, and the page's CSS hovers — once per element and look
  const hovers: CapturedHover[] = []
  const hovered = new Set<string>()
  const hoverRules = cssHovers()
  // (something as large as a screen that shows a small thing when pointed at would be that screen a second time)
  const small = (e: Element) => { const r = e.getBoundingClientRect(); return r.width * r.height < innerWidth * innerHeight * 0.4 }
  const byCss = () => hoverRules.flatMap((sel) => { try { return [...document.querySelectorAll(sel)].filter(small).map(identity) } catch { return [] } })
  const takeHovers = async (refs: Map<string, WalkRef>, again: () => Promise<void>) => {
    const react = new Set(withHandler((p) => p.onMouseEnter || p.onMouseOver))
    for (const hid of new Set([...react, ...byCss()])) {
      const at = refs.get(hid)
      if (!at || hovered.has(hid + '|' + at.ref)) continue
      hovered.add(hid + '|' + at.ref)
      if (hovered.size % 25 === 0) log(`${hovered.size} elements pointed at`)
      const el = byIdentity(hid)
      if (!el) continue
      const over = (types: string[]) => { if (react.has(hid)) for (const t of types) el.dispatchEvent(new MouseEvent(t, { bubbles: t === 'mouseover' || t === 'mouseout', relatedTarget: document.body })) }
      el.classList.add(HOVERED)
      over(['mouseover', 'mouseenter'])
      const transition = await settleTransitions()
      const walk = packer.walk(await walkState(width, hid)), now = walk.file?.document as WalkRef | undefined
      // (a CSS hover may change nothing that is drawn: the pointer's shape)
      if (react.has(hid) || !now || now.ref !== at.ref || Math.abs(now.x - at.x) > 0.1 || Math.abs(now.y - at.y) > 0.1) hovers.push({ target: hid, at, walk, transition })
      el.classList.remove(HOVERED)
      over(['mouseout', 'mouseleave'])
      await settleTransitions()
      if (react.has(hid)) await again()
    }
  }
  await takeHovers(restRefs, restAgain)
  log(`${hovers.length} hovers`)

  // ── clicks: the graph of the page's states ──────────────────────────────────────────────────────────
  // From the page at rest everything clickable is clicked (React's onClick, links). A click that changes the
  // page leads to a state, known again by its DOM and reached again through React's own state, no reload. Two
  // kinds: a change of much of the page is a SCREEN (a lead opened, another tab) — a frame in Figma; a change of
  // a small part is a state within its screen (a status button, a star) — a component's variant there.
  // From another screen are clicked: what is new on it, the click that led to it (a toggle), and what changes
  // something else than that click did (the density while a lead is open): which of React's state a click sets
  // tells. Everything else does there what it does at rest, with the rest of the screen's state as it is.
  // (a file holds three widths, and FigCraft opens some 50,000 layers a second: the desktop in full, tablet and phone with
  // every screen that one click leads to and the first beyond)
  const MAX_SCREENS = width >= 1000 ? 120 : 60, MAX_STATES = 450
  const hash = () => { let h = 0; const t = document.body.innerHTML; for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0; return h + ':' + t.length }
  const clickable = () => [...new Set([...withHandler((p) => p.onClick), ...[...document.querySelectorAll('a[href]')].filter((a) => !(a.getAttribute('href') || '').startsWith('#')).map(identity)])]
  // React's state as values by hook: what a click set, and whether a state with given values is known
  const hookNo = new Map<unknown, number>(), objNo = new WeakMap<object, string>(), valueNo = new Map<string, string>()
  const short = (k: string) => { if (!valueNo.has(k)) valueNo.set(k, String(valueNo.size)); return valueNo.get(k)! } // a value by a number: a hook may hold all the data
  const valueKey = (v: any): string => {
    if (v === null || typeof v !== 'object') return short(typeof v + ':' + (typeof v === 'function' ? '' : String(v)))
    let k = objNo.get(v)
    if (!k) { try { k = short('j' + JSON.stringify(v)) } catch { k = short('o' + objNo) } objNo.set(v, k) }
    return k
  }
  const sigOf = (sv: Saved) => new Map(sv.map((h) => { if (!hookNo.has(h.set)) hookNo.set(h.set, hookNo.size); return [hookNo.get(h.set)!, valueKey(h.value)] as [number, string] }))
  const restSig = sigOf(atRest)
  const rootHooks = [...restSig.keys()]
  const sigs = new Map<string, Map<number, string>>([['s0', restSig]])
  const delta = (st: string) => rootHooks.filter((h) => sigs.get(st)!.has(h) && sigs.get(st)!.get(h) !== restSig.get(h))
  /** which of React's state a state of a screen has set otherwise than the screen itself */
  const setBy = (screen: string, st: string) => { const a = sigs.get(screen)!, b = sigs.get(st)!; return [...new Set([...a.keys(), ...b.keys()])].filter((h) => a.get(h) !== b.get(h)).sort((x, y) => x - y) }
  const choice = new Map<string, { same: number; other: number }>() // clicks that set the same thing as the state they're made in: to what the click does on the screen itself, or to something else
  const sigKey = (g: Map<number, string>) => rootHooks.map((h) => g.get(h) ?? '-').join('\u0001')

  /** the fixed element that takes every click of the window (a dialog with its backdrop, a fullscreen view), if one does */
  const modalNow = (): string | undefined => {
    let top: Element | null = null
    for (const fx of [0.04, 0.5, 0.96]) for (const fy of [0.04, 0.5, 0.96]) {
      let hit: Element | null = null
      for (let e = document.elementFromPoint(innerWidth * fx, innerHeight * fy); e && e !== document.body; e = e.parentElement) {
        if (getComputedStyle(e).position !== 'fixed') continue
        const r = e.getBoundingClientRect()
        if (r.left <= 1 && r.top <= 1 && r.right >= innerWidth - 1 && r.bottom >= innerHeight - 1) hit = e
      }
      if (!hit || (top && top !== hit)) return undefined
      top = hit
    }
    return top ? identity(top) : undefined
  }
  const states: CapturedState[] = [{ id: 's0', screen: 's0', walk: null, path: [] }]
  const saved = new Map<string, Saved>([['s0', atRest]])
  const looksOf = new Map<string, Map<string, string>>([['s0', indexLooks(pageOf(base))]])
  const refsOf = new Map<string, Map<string, WalkRef>>([['s0', restRefs]])
  /** clicks that changed a small part of a screen, by what was clicked: elsewhere they do the same where those parts look the same */
  const within = new Map<string, { screen: string; to: string; roots: string[]; transition: CapturedEdge['transition'] }[]>()
  const seen = new Map<string, string>([[hash(), 's0']])
  const edges: CapturedEdge[] = []
  const edgeOf = new Map<string, CapturedEdge>()
  const addEdge = (e: CapturedEdge) => { edges.push(e); edgeOf.set(e.from + '|' + e.target, e) }
  const restTargets = new Set(clickable())
  let truncated = false, screens = 1, clicked = 0
  const beyond = new Set<string>() // at the limit: clicks that lead to yet another screen
  for (let qi = 0; qi < states.length; qi++) {
    const st = states[qi], own = st.screen === st.id
    const back = async () => { await restoreReactState(saved.get(st.id)!); rest(running()); await settleTransitions() }
    await back()
    if (own && st.id !== 's0') st.modal = modalNow()
    const targets = st.modal ? clickable().filter((t) => t === st.modal || t.startsWith(st.modal + '/')) : clickable()
    st.targets = targets
    const led = st.path[st.path.length - 1], mine = delta(st.id)
    const screenTargets = new Set(own ? [] : states.find((x) => x.id === st.screen)!.targets || [])
    const explore = targets.filter((t) => {
      if (st.id === 's0' || t === led) return true
      if (own) {
        const here = refsOf.get(st.id)!
        const same = (within.get(t) || []).find((x) => x.roots.every((r) => here.has(r) && here.get(r)!.ref === refsOf.get(x.screen)!.get(r)?.ref))
        if (same) { addEdge({ from: st.id, target: t, to: same.to, shared: true, transition: same.transition }); return false }
      }
      if (!own) {
        if (!screenTargets.has(t)) return true
        const e = edgeOf.get(st.screen + '|' + t), to = e?.to !== undefined ? states.find((x) => x.id === e.to)! : null
        if (!to || to.screen !== st.screen) return false
        // setting something else than this state did is a state of another part: each part has its own
        const its = setBy(st.screen, to.id), here = setBy(st.screen, st.id)
        if (its.length && here.length && !its.some((h) => here.includes(h))) return false
        // one choice among many (a row of a list, a tab): seen often enough that it just replaces the other, it always does
        const how = choice.get(its.join() + '>' + here.join())
        if (how && how.other === 0 && how.same >= 8) { addEdge({ from: st.id, target: t, to: to.id, transition: e!.transition }); return false }
        return true
      }
      if (!restTargets.has(t)) return true
      const e = edgeOf.get('s0|' + t)
      if (!e?.to) return false
      const its = delta(e.to)
      return its.length > 0 && mine.length > 0 && !its.some((h) => mine.includes(h)) && screens < MAX_SCREENS
    })
    st.explored = explore
    for (const tid of explore) {
      // no room for more states: what a click leads to is worked out below from the clicks that were made
      if (!own && states.length >= MAX_STATES && tid !== led) { truncated = true; continue }
      if (screens >= MAX_SCREENS && beyond.has(tid)) continue
      const el = byIdentity(tid)
      if (!el) continue
      if (++clicked % 100 === 0) log(`${screens} screens, ${clicked} clicks…`)
      for (const k of Object.keys(calls)) delete (calls as any)[k]
      const before = hash()
      ;(el as HTMLElement).click()
      const transition = await settleTransitions()
      const after = hash()
      const call = Object.keys(calls).length ? { ...calls } : undefined
      if (after === before) {
        if (call) addEdge({ from: st.id, target: tid, call, transition: null })
        continue
      }
      let to = seen.get(after)
      if (!own && screenTargets.has(tid)) {
        const e = edgeOf.get(st.screen + '|' + tid)
        if (e?.to !== undefined && tid !== led) { const k = setBy(st.screen, e.to).join() + '>' + setBy(st.screen, st.id).join(), c = choice.get(k) || { same: 0, other: 0 }; if (to === e.to) c.same++; else c.other++; choice.set(k, c) }
      }
      if (!to) {
        // within a screen, only what newly appeared (a menu's entries) leads on to further states: every
        // combination of its toggles comes from its parts' own variables
        if (states.length >= MAX_STATES || (!own && screenTargets.has(tid))) { truncated ||= states.length >= MAX_STATES; await back(); continue }
        rest(running())
        const refs = new Map<string, WalkRef>()
        const sw = await walkState(width, null, looksOf.get(st.screen)!)
        if (!sw.roots && screens >= MAX_SCREENS) { truncated = true; beyond.add(tid); await back(); continue }
        to = 's' + states.length
        seen.set(after, to)
        const page = sw.page
        delete sw.page
        states.push({ id: to, screen: sw.roots ? st.screen : to, walk: packer.walk(sw, refs), roots: sw.roots ?? null, path: [...st.path, tid] })
        const sv = saveReactState()
        saved.set(to, sv)
        sigs.set(to, sigOf(sv))
        if (sw.roots && own) within.set(tid, [...(within.get(tid) || []), { screen: st.id, to, roots: sw.roots, transition }])
        if (!sw.roots) {
          screens++
          refsOf.set(to, refs)
          looksOf.set(to, indexLooks(page))
          // what moves and what answers the pointer on this screen, where it isn't what rest already has
          await takeAnimations(running(), refs)
          const here = async () => { await restoreReactState(sv); rest(running()); await settleTransitions() }
          await takeHovers(refs, here)
        }
      }
      addEdge({ from: st.id, target: tid, to, call, transition })
      await back()
    }
  }
  // what wasn't clicked on a screen does there what it does at rest, to the screen's own state
  const bySig = new Map<string, string>()
  for (const st of [...states].sort((a, b) => Number(a.screen !== a.id) - Number(b.screen !== b.id))) { const k = sigKey(sigs.get(st.id)!); if (!bySig.has(k)) bySig.set(k, st.id) }
  for (const st of states) {
    if (st.id === 's0' || st.screen !== st.id) continue
    for (const t of st.targets || []) {
      const e = edgeOf.get('s0|' + t)
      if (!e || st.explored!.includes(t) || edgeOf.has(st.id + '|' + t)) continue
      if (!e.to) { addEdge({ ...e, from: st.id }); continue }
      const want = new Map(sigs.get(st.id)!)
      for (const h of delta(e.to)) want.set(h, sigs.get(e.to)!.get(h)!)
      const to = bySig.get(sigKey(want)) || (states.find((x) => x.id === e.to)!.screen === e.to ? e.to : undefined)
      if (to && to !== st.id) addEdge({ from: st.id, target: t, to, transition: e.transition })
    }
  }
  // and within a screen: a click made in another state of it, setting the same there from the same, does it here too
  const made = new Map<string, CapturedEdge[]>()
  for (const e of edges) if (e.to) { if (!made.has(e.target)) made.set(e.target, []); made.get(e.target)!.push(e) }
  for (const st of states) {
    if (st.screen === st.id) continue
    const mine = sigs.get(st.id)!
    for (const t of st.targets || []) {
      if (edgeOf.has(st.id + '|' + t)) continue
      for (const e of made.get(t) || []) {
        const a = sigs.get(e.from)!, b = sigs.get(e.to!)!, set = [...b.keys()].filter((h) => a.get(h) !== b.get(h))
        if (!set.length || set.some((h) => a.get(h) !== mine.get(h))) continue
        const want = new Map(mine)
        for (const h of set) want.set(h, b.get(h)!)
        const to = bySig.get(sigKey(want))
        if (!to || to === st.id || states.find((x) => x.id === to)!.screen !== st.screen) continue
        addEdge({ from: st.id, target: t, to, transition: e.transition })
        break
      }
    }
  }
  log(`${screens} screens, ${states.length - screens} states within them, ${edges.length} clicks${truncated ? ' (limit reached)' : ''}`)
  await restAgain()
  const data = await captureData(byIdentity, withHandler, restAgain, async () => { await restoreReactState(atRest); await frames() }, async (id) => packer.walk(await walkState(width, id)))
  log(`data: ${data.drag.items.length} draggable, ${data.drag.zones.length} drop zones, ${data.computed.length} computed numbers, ${data.inputs.length} inputs`)
  await restAgain()
  // a click that a plain listener handles (not React's): it changes the page for good, so it's taken last,
  // once — the first such element; what it sets going in time is played as a timeline
  const timelines: CapturedTimeline[] = []
  if (hook) {
    const gestures = /^(click|pointerdown|pointerup|mousedown|mouseup|touchstart|touchend)$/
    // (React listens for everything on its root: that's no button)
    const react = (e: Element) => Object.keys(e).some((k) => k.startsWith('__reactContainer$') || k.startsWith('_reactListening'))
    const plain = [...document.querySelectorAll('body *')].filter((e) => !propsOf(e) && !react(e) && ((e as any).onclick || hook.listeners(e).some((t: string) => gestures.test(t))))
    const first = plain.find((e) => (e as HTMLElement).offsetParent !== null || getComputedStyle(e).position === 'fixed')
    if (first) {
      const tl = await captureTimeline(width, identity(first), first as HTMLElement, hook, log)
      if (tl) timelines.push(tl)
    }
    hook.clock.stop()
  }
  window.removeEventListener('click', onLink, true)
  window.removeEventListener('submit', onSubmit, true)
  for (const tl of timelines) for (const b of tl.beats) b.walk = packer.walk(b.walk)
  return { width, base, animations, hovers, states, edges, truncated, data, timelines, pack: packer.pack, restAt }
}

let soundTaken = false
let deckTaken = false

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
  const settle = async () => {
    // the slide's entry: timers and frames it set running get 4 s (virtual with the hook), then every
    // finite animation ends where it ends
    if (hook) { if (!hook.clock.virtual()) hook.clock.start(); hook.clock.advance(hook.clock.now() + 4000) }
    else await sleep(1200)
    await frames()
    for (const a of document.getAnimations()) { const t = a.effect?.getTiming(); if (t && t.iterations !== Infinity) a.finish(); else { a.pause(); a.currentTime = 0 } }
    await frames()
  }
  /** Goes to slide i and walks it while it comes in: entrances, counters, lines that draw themselves, pictures that
   *  follow each other — every 0.13 s while something moves, at every change else, until it has settled. */
  const enter = async (i: number): Promise<{ beats: { at: number; moving: boolean; walk: StateWalk }[]; end: number }> => {
    const s = slides[i], beats: { at: number; moving: boolean; walk: StateWalk }[] = []
    if (!hook || !hook.clock) { stage.goTo(i); return { beats, end: 0 } }
    const clock = hook.clock
    if (!clock.virtual()) clock.start()
    const background = new Set<number>(clock.list().map((t: any) => t.id))
    const t0 = clock.now(), STEP = 130, CHANGE = 200
    const born = new Map<Animation, number>()
    let dirty = false, last = -Infinity, look = ''
    const mo = new MutationObserver((recs) => { if (recs.some((r) => s.contains(r.target) && !(r.target instanceof HTMLCanvasElement))) dirty = true })
    const watch = () => mo.observe(s, { subtree: true, attributes: true, childList: true, characterData: true })
    const mine = (a: Animation) => { const t = (a.effect as KeyframeEffect | null)?.target; return !!t && s.contains(t) }
    const endOf = (a: Animation) => { const t = a.effect!.getTiming(); return (Number(t.delay) || 0) + (Number(t.duration) || 0) * (Number(t.iterations) || 1) }
    const finite = (a: Animation) => a.effect?.getTiming().iterations !== Infinity
    let until = t0 + 4000
    const pose = () => {
      let moving = false
      for (const a of document.getAnimations()) {
        if (!born.has(a)) { born.set(a, clock.now()); if (mine(a) && finite(a)) until = Math.max(until, Math.min(t0 + 12000, clock.now() + endOf(a))) }
        a.pause()
        const into = clock.now() - born.get(a)!
        if (finite(a)) { a.currentTime = Math.min(into, endOf(a)); const d = Number(a.effect!.getTiming().delay) || 0; if (mine(a) && into < endOf(a) && into >= d - STEP) moving = true } else a.currentTime = into
      }
      return moving
    }
    const walkBeat = async (moving: boolean) => {
      mo.disconnect()
      // every layer where it stands at this moment, without auto layout: the same layers from moment to moment
      const walk = await walkState(width, identity(s), undefined, 1), now = JSON.stringify([walk.file.document, walk.svgs], (k, v) => (k === 'id' ? undefined : v))
      if (now !== look) { beats.push({ at: Math.round(clock.now() - t0), moving, walk }); look = now }
      else if (beats.length) beats[beats.length - 1].moving = beats[beats.length - 1].moving && moving
      mo.takeRecords(); watch()
      dirty = false; last = clock.now()
    }
    watch()
    stage.goTo(i)
    await task(); await task()
    let moving = pose()
    await walkBeat(moving)
    while (clock.now() < until && beats.length < 90) {
      const timers = clock.list().filter((t: any) => !background.has(t.id) && !t.raf && t.every == null).map((t: any) => t.due as number)
      // an entrance still waiting for its delay: time jumps to just before it
      const starts = document.getAnimations().filter((a) => mine(a) && finite(a)).map((a) => born.get(a)! + (Number(a.effect!.getTiming().delay) || 0)).filter((t) => t > clock.now() + 1)
      const soon = [...timers, ...starts, ...(moving ? [last + STEP] : []), ...(dirty ? [last + CHANGE] : []), clock.now() + (clock.list().some((t: any) => !background.has(t.id) && t.raf) ? STEP : 500)].filter((t) => t > clock.now() + 0.5)
      clock.advance(Math.min(until, ...soon))
      await task(); await task()
      moving = pose()
      if ((dirty || moving) && clock.now() - last >= STEP - 1) await walkBeat(moving)
    }
    mo.disconnect()
    return { beats, end: Math.round(clock.now() - t0) }
  }
  // the deck stands on its first slide already: away from it and back, it comes in like the others
  if (slides.length > 1) { stage.goTo(1); await settle() }
  for (let i = 0; i < slides.length; i++) {
    const { beats, end } = await enter(i)
    await settle()
    const s = slides[i]
    const label = s.getAttribute('data-label') || s.getAttribute('data-screen-label') || `Slide ${i + 1}`
    const over: StateWalk[] = []
    for (const e of furniture()) over.push(await walkState(width, identity(e)))
    out.slides.push({ label, id: identity(s), walk: await walkState(width, identity(s)), ...(over.length ? { over } : {}), ...(beats.length > 1 ? { beats, end } : {}) })
    log(`slide ${i + 1}/${slides.length}: ${label}${beats.length > 1 ? ` (${beats.length} moments over ${(end / 1000).toFixed(1)} s)` : ''}`)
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
async function captureTimeline(width: number, target: string, el: HTMLElement, hook: any, log: (s: string) => void): Promise<CapturedTimeline | null> {
  const clock = hook.clock
  const t0 = clock.now()
  const background = new Set<number>(clock.list().filter((t: any) => t.every != null || t.raf).map((t: any) => t.id))
  let dirty = false
  const mo = new MutationObserver((recs) => { if (recs.some((r) => !(r.target instanceof HTMLCanvasElement))) dirty = true })
  mo.observe(document.documentElement, { subtree: true, attributes: true, childList: true, characterData: true })
  const born = new Map<Animation, number>()
  const finite = (a: Animation) => { const t = a.effect?.getTiming(); return !!t && t.iterations !== Infinity }
  const endOf = (a: Animation) => { const t = a.effect!.getTiming(); return (Number(t.delay) || 0) + (Number(t.duration) || 0) * (Number(t.iterations) || 1) + (Number(t.endDelay) || 0) }
  /** every animation at its virtual time; whether a finite one is still running */
  const pose = () => {
    let moving = false
    for (const a of document.getAnimations()) {
      if (!born.has(a)) born.set(a, clock.now())
      a.pause()
      const into = clock.now() - born.get(a)!
      if (finite(a)) { a.currentTime = Math.min(into, endOf(a)); if (into < endOf(a)) moving = true }
      else a.currentTime = into
    }
    return moving
  }
  const flush = async () => { await task(); await task() }
  const beats: CapturedTimeline['beats'] = []
  let last = -Infinity
  const walkBeat = async (moving: boolean) => {
    mo.disconnect()
    beats.push({ at: Math.round(clock.now() - t0), moving, walk: await walkState(width, null) })
    mo.takeRecords()
    mo.observe(document.documentElement, { subtree: true, attributes: true, childList: true, characterData: true })
    dirty = false
    last = clock.now()
  }
  el.click()
  await flush()
  let moving = pose()
  await walkBeat(moving)
  const END = t0 + 240_000, CHANGE = 250, MOTION = 120
  // what the click set going: timers that weren't there before it (the page's own tickers don't count)
  const ours = () => clock.list().filter((t: any) => !background.has(t.id) && !t.raf)
  while (clock.now() < END) {
    const timer = ours().reduce((m: number | null, t: any) => (m == null || t.due < m ? t.due : m), null as number | null)
    const sample = moving ? last + MOTION : dirty ? last + CHANGE : null
    const to = [timer, sample].filter((x): x is number => x != null).reduce((a, b) => Math.min(a, b), Infinity)
    if (!isFinite(to)) break
    // a change not walked yet is walked before time jumps ahead past it
    if (dirty && to - clock.now() > CHANGE) await walkBeat(moving)
    clock.advance(Math.max(to, clock.now()))
    await flush()
    moving = pose()
    if ((dirty && clock.now() - last >= CHANGE) || (moving && clock.now() - last >= MOTION)) await walkBeat(moving)
    if (!ours().length && !moving && !dirty) break
  }
  if (dirty) await walkBeat(moving)
  mo.disconnect()
  const end = Math.round(clock.now() - t0)
  log(`timeline ${target}: ${beats.length} beats over ${(end / 1000).toFixed(1)} s`)
  let sound: CapturedTimeline['sound']
  if (!soundTaken) {
    soundTaken = true
    const s = await hook.soundtrack(t0, clock.now())
    if (s) {
      let bin = ''
      for (let i = 0; i < s.wav.length; i += 0x8000) bin += String.fromCharCode(...s.wav.subarray(i, i + 0x8000))
      sound = { wav: btoa(bin), seconds: s.seconds }
      log(`soundtrack: ${s.seconds.toFixed(1)} s`)
    }
  }
  return beats.length > 1 || sound ? { trigger: target, beats, end, sound } : null
}

// ── live data: drag and drop, numbers computed from lists, text fields ────────────────────────────────
const textsOf = (el: Element) => { const out: Text[] = []; const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if ((n as Text).data.trim()) out.push(n as Text); return out }
const ownTexts = (el: Element) => [...el.childNodes].filter((n) => n.nodeType === 3 && (n as Text).data.trim()) as Text[]
/** The number a text shows ("CHF 146'300" → 146300, "11 leads" → 11), with what's around it. */
function numberIn(t: string): { n: number; prefix: string; suffix: string; sep: string } | null {
  const m = t.match(/^(.*?)(-?\d{1,3}(?:(['’ .,])\d{3})+|-?\d+)(.*)$/s)
  if (!m) return null
  const sep = m[3] || ''
  return { n: Number(m[2].split(sep || '\u0000').join('')), prefix: m[1], suffix: m[4], sep }
}

async function captureData(byIdentity: (id: string) => Element | null, withHandler: (want: (p: any) => boolean) => string[], restAgain: () => Promise<void>, restQuick: () => Promise<void>, walkOf: (id: string) => Promise<StateWalk>): Promise<CapturedData> {
  const data: CapturedData = { drag: { items: [], zones: [], verified: false }, computed: [], inputs: [] }
  // drag and drop: draggable items, drop zones, and where a dropped item lands (one drop, then back)
  const items = withHandler((p) => p.onDragStart && p.draggable !== false)
  const zones = withHandler((p) => p.onDrop)
  if (items.length && zones.length) {
    data.drag.items = items
    const keyOf = (id: string) => id.split('/').pop()!
    const zoneOfItem = (id: string) => zones.find((z) => id.startsWith(z + '/'))
    const sample = items.find((i) => zoneOfItem(i))
    const target = sample && zones.find((z) => z !== zoneOfItem(sample))
    for (const z of zones) data.drag.zones.push({ zone: z, list: z })
    // (the page may keep what is dragged in its state: each event finds it as the one before left it)
    const drop = async (el: Element, zel: Element) => {
      const dt = new DataTransfer()
      for (const [t, type] of [[el, 'dragstart'], [zel, 'dragenter'], [zel, 'dragover'], [zel, 'drop'], [el, 'dragend']] as const) { t.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt })); await task() }
    }
    if (sample && target) {
      const el = byIdentity(sample), zel = byIdentity(target)
      if (el && zel) {
        await drop(el, zel)
        await settleTransitions()
        // the item, known by its key, now sits in the target zone: its parent there is the list
        const moved = [...document.querySelectorAll('*')].map((e) => identity(e)).find((id) => id.startsWith(target + '/') && keyOf(id) === keyOf(sample))
        if (moved) {
          const list = moved.split('/').slice(0, -1).join('/')
          const rel = list.slice(target.length) // the list inside each zone sits at the same place
          data.drag.zones = zones.map((z) => ({ zone: z, list: z + rel }))
          data.drag.verified = true
        }
        await restAgain()
      }
    }
    // The page keeps its lists in one order (a sort): every item dropped on every other list shows where it
    // sorts among that list's items. Their ranks (a topological order of what sorts before what, ties in
    // the page's order) let the player put a dropped item where the page would.
    if (data.drag.verified) {
      const itemKeys = new Set(items.map(keyOf))
      const orderIn = (list: string) => [...(byIdentity(list)?.children || [])].map((c) => keyOf(identity(c))).filter((k) => itemKeys.has(k))
      const after = new Map<string, Set<string>>()
      const chain = (ks: string[]) => ks.forEach((k, i) => { if (i && ks[i - 1] !== k) { if (!after.has(ks[i - 1])) after.set(ks[i - 1], new Set()); after.get(ks[i - 1])!.add(k) } })
      for (const z of data.drag.zones) chain(orderIn(z.list))
      const looks: NonNullable<CapturedData['drag']['looks']> = {}
      for (const item of items) {
        for (const z of data.drag.zones) {
          if (item.startsWith(z.zone + '/')) continue
          const el = byIdentity(item), zel = byIdentity(z.zone)
          if (!el || !zel) continue
          await drop(el, zel)
          await frames()
          chain(orderIn(z.list))
          // the item as the page draws it there (walked where it is now: `at`)
          const at = [...(byIdentity(z.list)?.children || [])].map((c) => identity(c)).find((id) => keyOf(id) === keyOf(item))
          if (at) (looks[item] ||= {})[z.list] = { at, walk: await walkOf(at) }
          await restQuick()
        }
      }
      data.drag.looks = looks
      const docOrder = items.map(keyOf)
      const before = new Map(docOrder.map((k) => [k, 0]))
      for (const [, bs] of after) for (const b of bs) before.set(b, (before.get(b) || 0) + 1)
      const rank = new Map<string, number>(), left = new Set(docOrder)
      while (left.size) {
        // the first item (in the page's order) nothing left sorts before; a cycle takes the first left
        const next = docOrder.find((k) => left.has(k) && !before.get(k)) || docOrder.find((k) => left.has(k))!
        rank.set(next, rank.size)
        left.delete(next)
        for (const b of after.get(next) || []) before.set(b, (before.get(b) || 1) - 1)
      }
      data.drag.rank = Object.fromEntries(items.map((i) => [i, rank.get(keyOf(i))!]))
      await restAgain()
    }
  }
  // numbers computed from the lists: a text whose number is a list's item count, or the sum of the same
  // field (the k-th text of each item) over one list or all of them
  const lists = data.drag.zones.map((z) => z.list)
  const itemsIn = (list: string) => [...(byIdentity(list)?.children || [])].filter((c) => data.drag.items.some((i) => keyOf2(i) === keyOf2(identity(c))))
  const keyOf2 = (id: string) => id.split('/').pop()!
  // an item's numbers by where they sit in it (the element path inside the item, the text's place in that
  // element): items with an extra badge don't shift the others
  const fieldNumbers = (item: Element) => {
    const base = identity(item), out: Record<string, number> = {}
    for (const t of textsOf(item)) {
      const n = numberIn(t.data.trim())?.n
      if (n == null) continue
      const parent = t.parentElement!
      out[identity(parent).slice(base.length) + '#' + ownTexts(parent).indexOf(t)] = n
    }
    return out
  }
  // which number of an element's whole text a text's is ("3/20 leads" is five texts and two numbers, one layer)
  const nthOf = (el: Element, t: Text) => { let n = 0; for (const x of ownTexts(el)) { if (x === t) break; n += (x.data.match(/\d[\d'’.,\s]*/g) || []).length } return n }
  if (lists.length) {
    for (const el of document.querySelectorAll('body *')) {
      if (data.drag.items.some((i) => identity(el).startsWith(i))) continue // inside an item: its own data
      ownTexts(el).forEach((t, k) => {
        const num = numberIn(t.data.trim())
        if (!num || num.n === 0) return
        const elId = identity(el)
        // count: the list whose zone holds this text (its header), else every list (a total)
        const near = lists.filter((l) => elId.startsWith(data.drag.zones.find((z) => z.list === l)!.zone.split('/').slice(0, -1).join('/') + '/'))
        for (const scope of [near.length === 1 ? near : [], lists]) {
          if (!scope.length) continue
          const all = scope.flatMap(itemsIn)
          if (all.length === num.n) { data.computed.push({ el: elId, text: k, nth: nthOf(el, t), kind: 'count', lists: scope, format: num }); return }
          const fields = all.map(fieldNumbers)
          for (const f of new Set(fields.flatMap((x) => Object.keys(x)))) {
            // a field most items have, adding up to a real amount (not a stray 1)
            if (num.n < 10 || fields.filter((x) => x[f] != null).length * 2 < fields.length) continue
            const sum = fields.reduce((a, x) => a + (x[f] ?? 0), 0)
            if (sum && sum === num.n) { data.computed.push({ el: elId, text: k, nth: nthOf(el, t), kind: 'sum', lists: scope, field: String(f), format: num }); return }
          }
        }
      })
    }
  }
  // "1 lead", "4 leads": the words after a list's count, from lists that hold one and lists that hold more
  const after = (c: CapturedData['computed'][number]) => {
    const el = byIdentity(c.el), w = (el?.textContent || '').replace(/\s+/g, ' ').split(/\d[\d'’.,]*/).pop()!, how = el ? getComputedStyle(el).textTransform : ''
    return how === 'uppercase' ? w.toUpperCase() : how === 'lowercase' ? w.toLowerCase() : w // as it is drawn
  }
  const words = () => {
    const counts = data.computed.filter((c) => c.kind === 'count' && c.lists.length === 1)
    const read = counts.map((c) => ({ c, n: numberIn(byIdentity(c.el)?.textContent?.trim() || '')?.n, w: after(c) }))
    const one = read.find((x) => x.n === 1 && x.w.trim())?.w, many = read.find((x) => x.n != null && x.n !== 1 && x.w.trim())?.w
    if (one && many && one !== many) for (const c of counts) c.words = [one, many]
  }
  words()
  // text fields: their placeholder, and a list they filter (an item stays where its text holds what was typed)
  const setValue = (el: HTMLInputElement | HTMLTextAreaElement, v: string) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, v)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
  for (const id of withHandler((p) => p.onChange || p.onInput)) {
    const el = byIdentity(id) as HTMLInputElement | null
    if (!el || !('value' in el) || (el.type && /checkbox|radio|range|file|color/.test(el.type))) continue
    const entry: CapturedData['inputs'][number] = { el: id, placeholder: el.placeholder || '', color: getComputedStyle(el).color }
    // a probe: three letters of an item's text; which items stay?
    const allItems = lists.flatMap(itemsIn)
    const probeSrc = allItems.map((i) => textsOf(i).map((t) => t.data).join(' ').split(/\s+/).find((w) => /^\p{L}{3,}/u.test(w)) || '').find(Boolean)
    if (probeSrc && allItems.length) {
      const probe = probeSrc.slice(0, 3).toLowerCase()
      const textOf = (i: Element) => textsOf(i).map((t) => t.data).join(' ').replace(/\s+/g, ' ').trim()
      const before = new Map(allItems.map((i) => [identity(i), textOf(i)]))
      setValue(el, probe)
      await settleTransitions()
      const stayed = new Set(lists.flatMap(itemsIn).map((i) => keyOf2(identity(i))))
      // a computed number that follows the filter counts (or sums) the items shown; one that stays, all of them.
      // Where the probe hid none of its items it can't tell: it goes like the others of its kind and scope.
      for (const c of data.computed) {
        const t = byIdentity(c.el) && ownTexts(byIdentity(c.el)!)[c.text]
        const now = t ? numberIn(t.data.trim())?.n : undefined
        const shown = c.lists.flatMap(itemsIn)
        const shownN = c.kind === 'count' ? shown.length : shown.map((i) => fieldNumbers(i)[c.field!] ?? 0).reduce((x, y) => x + y, 0)
        if (now != null && shownN !== (c.format as any).n) c.shown = now === shownN
      }
      for (const c of data.computed) if (c.shown === undefined) c.shown = data.computed.find((o) => o.shown !== undefined && o.kind === c.kind && (o.lists.length === 1) === (c.lists.length === 1))?.shown
      const predicted = [...before].filter(([, t]) => t.toLowerCase().includes(probe)).map(([i]) => keyOf2(i))
      if (stayed.size < before.size && predicted.length === stayed.size && predicted.every((k) => stayed.has(k))) {
        entry.filters = { list: lists.join('|'), items: Object.fromEntries([...before].map(([i, t]) => [i, t.toLowerCase()])) }
        words()
        // nothing matches: what each list shows then
        if (!data.empty) {
          setValue(el, '\u2021no such\u2021')
          await settleTransitions()
          words()
          data.empty = []
          for (const list of lists) {
            const l = byIdentity(list), first = l && !itemsIn(list).length ? [...l.children].find((c) => (c as HTMLElement).offsetHeight > 0) : null
            if (!first) continue
            const a = l!.getBoundingClientRect(), b = first.getBoundingClientRect()
            data.empty.push({ list, x: b.x - a.x, y: b.y - a.y + l!.scrollTop, walk: await walkOf(identity(first)) })
          }
        }
      }
      setValue(el, '')
      await restAgain()
    }
    // its look while it has the focus (a field draws its border in the accent then)
    el.focus({ preventScroll: true })
    await frames()
    entry.focus = await walkOf(id)
    el.blur()
    await restQuick()
    data.inputs.push(entry)
  }
  return data
}
