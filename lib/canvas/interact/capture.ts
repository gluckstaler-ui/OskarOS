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
}
export interface CapturedHover { target: string; walk: StateWalk; transition: { duration: number; easing: string } | null }
/** A state of the page a click leads to (the first is the page at rest): the whole page walked. */
/** `roots`: the elements that changed on their own (outermost), whose subtrees `walk` holds as the children of
 *  its document; none: `walk` holds the whole page. */
export interface CapturedState { id: string; walk: StateWalk | null; path: string[]; explored?: string[]; roots?: string[] | null }
/** A click on `target` in state `from`: the state it leads to, or what it calls instead. */
export interface CapturedEdge { from: string; target: string; to?: string; call?: { alert?: string; confirm?: string; open?: string }; transition: { duration: number; easing: string } | null }
/** Data the page keeps live rather than as states (WP-INTERACTIVE-PROTOTYPES, kanban): what can be dragged where,
 *  numbers that count or sum a list, text fields and the lists they filter. Element identities throughout. */
export interface CapturedData {
  /** rank: where each item sorts (the page keeps its lists in one order; a dropped item lands by it);
   *  looks: an item as the page draws it in each other list (a lead card takes its stage's colours) */
  drag: { items: string[]; zones: { zone: string; list: string }[]; verified: boolean; rank?: Record<string, number>; looks?: Record<string, Record<string, { at: string; walk: StateWalk }>> }
  /** a text (its element, the index among that element's texts) whose number is a list's count or a field's sum */
  computed: { el: string; text: number; kind: 'count' | 'sum'; lists: string[]; field?: string; format: { prefix: string; suffix: string; sep: string }; shown?: boolean }[]
  inputs: { el: string; placeholder: string; color: string; filters?: { list: string; items: Record<string, string> }; focus?: StateWalk }[]
}
/** The looks the live data walked (an item in another list, a focused field): taken like the states' walks. */
export const lookWalks = (d?: CapturedData): StateWalk[] => [
  ...Object.values(d?.drag.looks || {}).flatMap((byList) => Object.values(byList).map((l) => l.walk)),
  ...(d?.inputs || []).flatMap((i) => (i.focus ? [i.focus] : [])),
]
/** What a click sets going in time (a cinematic): the page walked at every beat, `at` ms after the click;
 *  `moving`: something animated into this beat (the step to it is motion, not a cut); the soundtrack it
 *  played (a WAV, base64), from the click on. */
export interface CapturedTimeline { trigger: string; beats: { at: number; moving: boolean; walk: StateWalk }[]; end: number; sound?: { wav: string; seconds: number } }
/** A slide deck (a <deck-stage>): every slide walked at the deck's authored size, as the deck shows it once its
 *  entry has run. In Figma a deck is its slides: one frame each, side by side, the keys going from one to the next. */
export interface CapturedDeck { width: number; height: number; slides: { label: string; id: string; walk: StateWalk }[] }
export interface CapturedInteractions { version?: string; animations: CapturedAnimation[]; hovers: CapturedHover[]; states: CapturedState[]; edges: CapturedEdge[]; truncated?: boolean; data?: CapturedData; timelines?: CapturedTimeline[]; deck?: CapturedDeck }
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
type Saved = { set: (v: unknown) => void; value: unknown; read: () => unknown }[]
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
              out.push({ set: q.dispatch, value: hook.memoizedState, read: () => currentHook(fiber, hook) })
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
  for (const r of reactRoots()) visit(r.current ? r.current : r)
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

/** One state: the element `target`'s subtree (or, with `restLooks`, the elements that changed on their
 *  own, else the whole page frame), with what its layers use. */
async function walkState(width: number, target: string | null, restLooks?: Map<string, string>): Promise<StateWalk & { roots?: string[] | null }> {
  const r: any = await walkFull(width)
  const page = r.file.document.children[0].children[0]
  const byId = new Map<string, any>()
  const index = (n: any) => { const id = n.pluginData?.oskar?.id; if (id) byId.set(id, n); (n.children || []).forEach(index) }
  index(page)
  let roots: string[] | null = null
  let doc: any
  if (target) doc = byId.get(target)
  else if (restLooks && (roots = changedRoots(page, restLooks))) doc = { type: 'FRAME', name: 'changed', children: roots.map((id) => byId.get(id)) }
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
    file: { document: doc },
    images: Object.fromEntries(Object.entries(r.images).filter(([k]) => used.has(k))),
    svgs: Object.fromEntries(Object.entries(r.svgs).filter(([k]) => svgKeys.has(k))),
    runFonts: r.runFonts,
  }
}

export async function captureWidth(width: number, log: (s: string) => void = () => {}): Promise<CapturedWidth> {
  // hooks: what a click calls instead of changing the page
  const calls: { alert?: string; confirm?: string; open?: string } = {}
  const w = window as any
  w.alert = (m: unknown) => { calls.alert = String(m) }
  w.confirm = (m: unknown) => { calls.confirm = String(m); return true }
  w.open = (u: unknown) => { calls.open = String(u); return null }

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
    return { width, base, animations: [], hovers: [], states: [{ id: 's0', walk: null, path: [] }], edges: [], deck }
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
  await frames()
  const base = await walkFull(width)

  // animations: a walk at each keyframe offset (the others stay at rest)
  const animations: CapturedAnimation[] = []
  for (const a of anims) {
    const fx = a.effect as KeyframeEffect
    const t = fx.getTiming()
    const timing: Timing = { duration: Number(t.duration) || 0, delay: Number(t.delay) || 0, iterations: t.iterations === Infinity ? null : Number(t.iterations), direction: String(t.direction), easing: String(t.easing), fill: String(t.fill) }
    const keyframes = fx.getKeyframes().map((k: any) => ({
      offset: k.computedOffset ?? k.offset, easing: k.easing || 'linear',
      props: Object.fromEntries(Object.entries(k).filter(([p]) => !['offset', 'computedOffset', 'easing', 'composite'].includes(p)).map(([p, v]) => [p, String(v)])),
    }))
    const snapshots: { offset: number; walk: StateWalk }[] = []
    const target = identity(fx.target as Element)
    for (const o of [...new Set(keyframes.map((k) => k.offset))]) {
      a.currentTime = timing.delay + timing.duration * Math.min(o, 0.9999)
      await frames()
      snapshots.push({ offset: o, walk: await walkState(width, target) })
    }
    rest([a])
    animations.push({ name: (a as any).animationName || 'animation', target: identity(fx.target as Element), timing, keyframes, snapshots })
    log(`animation ${(a as any).animationName} on ${identity(fx.target as Element)}`)
  }
  await frames()

  const atRest = saveReactState()
  const restAgain = async () => { await restoreReactState(atRest); rest(document.getAnimations().filter((a) => a.constructor.name !== 'CSSTransition')); await settleTransitions() }

  // hovers: React's enter/leave, fired as React listens for them
  const hovers: CapturedHover[] = []
  const byIdentity = (id: string) => [...document.querySelectorAll('*')].find((e) => identity(e) === id) || null
  const withHandler = (want: (p: any) => boolean) => [...document.querySelectorAll('*')].filter((e) => { const p = propsOf(e); return p && want(p) }).map(identity)
  for (const hid of withHandler((p) => p.onMouseEnter || p.onMouseOver)) {
    const el = byIdentity(hid)
    if (!el) continue
    el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }))
    el.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false, relatedTarget: document.body }))
    const transition = await settleTransitions()
    hovers.push({ target: identity(el), walk: await walkState(width, identity(el)), transition })
    el.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }))
    el.dispatchEvent(new MouseEvent('mouseleave', { bubbles: false, relatedTarget: document.body }))
    await settleTransitions()
    await restAgain()
  }
  log(`${hovers.length} hovers`)

  // clicks: the innermost element with a handler; what it called, or whether the page changed
  // clicks: a graph of the page's states. From the page at rest every element with a click handler is
  // clicked; a click that changes the page leads to a state (known again by its DOM), walked once. From
  // another state, the elements new in it are clicked (and the one that led there: a toggle); the rest are
  // taken to do there what they do at rest. Each state is reached again through React's own state, no reload.
  const MAX_STATES = 150, MAX_DEPTH = 3
  const restLooks = indexLooks((base as any).file.document.children[0].children[0])
  const hash = () => { let h = 0; const t = document.body.innerHTML; for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0; return h + ':' + t.length }
  const states: CapturedState[] = [{ id: 's0', walk: null, path: [] }]
  const saved = new Map<string, Saved>([['s0', atRest]])
  const seen = new Map<string, string>([[hash(), 's0']])
  const edges: CapturedEdge[] = []
  const restTargets = new Set(withHandler((p) => p.onClick))
  let truncated = false
  for (let qi = 0; qi < states.length; qi++) {
    const st = states[qi]
    const back = async () => { await restoreReactState(saved.get(st.id)!); await settleTransitions() }
    await back()
    if (st.path.length >= MAX_DEPTH) { st.explored = []; truncated = true; continue }
    const targets = withHandler((p) => p.onClick).filter((t) => st.id === 's0' || !restTargets.has(t) || t === st.path[st.path.length - 1])
    st.explored = targets
    for (const tid of targets) {
      const el = byIdentity(tid)
      if (!el) continue
      for (const k of Object.keys(calls)) delete (calls as any)[k]
      const before = hash()
      ;(el as HTMLElement).click()
      const transition = await settleTransitions()
      const after = hash()
      const call = Object.keys(calls).length ? { ...calls } : undefined
      if (after === before) {
        if (call) edges.push({ from: st.id, target: tid, call, transition: null })
        continue
      }
      let to = seen.get(after)
      if (!to) {
        if (states.length >= MAX_STATES) { truncated = true; await back(); continue }
        to = 's' + states.length
        seen.set(after, to)
        const sw = await walkState(width, null, restLooks)
        states.push({ id: to, walk: sw, roots: sw.roots ?? null, path: [...st.path, tid] })
        saved.set(to, saveReactState())
      }
      edges.push({ from: st.id, target: tid, to, call, transition })
      await back()
    }
  }
  log(`${states.length} states, ${edges.length} clicks${truncated ? ' (state limit reached)' : ''}`)
  await restAgain()
  const data = await captureData(byIdentity, withHandler, restAgain, async () => { await restoreReactState(atRest); await frames() }, (id) => walkState(width, id))
  log(`data: ${data.drag.items.length} draggable, ${data.drag.zones.length} drop zones, ${data.computed.length} computed numbers, ${data.inputs.length} inputs`)
  await restAgain()
  // a click that a plain listener handles (not React's): it changes the page for good, so it's taken last,
  // once — the first such element; what it sets going in time is played as a timeline
  const timelines: CapturedTimeline[] = []
  if (hook) {
    const gestures = /^(click|pointerdown|pointerup|mousedown|mouseup|touchstart|touchend)$/
    const plain = [...document.querySelectorAll('body *')].filter((e) => !propsOf(e)?.onClick && ((e as any).onclick || hook.listeners(e).some((t: string) => gestures.test(t))))
    const first = plain.find((e) => (e as HTMLElement).offsetParent !== null || getComputedStyle(e).position === 'fixed')
    if (first) {
      const tl = await captureTimeline(width, identity(first), first as HTMLElement, hook, log)
      if (tl) timelines.push(tl)
    }
    hook.clock.stop()
  }
  return { width, base, animations, hovers, states, edges, truncated, data, timelines }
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
  const out: CapturedDeck = { width: W, height: H, slides: [] }
  const settle = async () => {
    // the slide's entry: timers and frames it set running get 4 s (virtual with the hook), then every
    // finite animation ends where it ends
    if (hook) { if (!hook.clock.virtual()) hook.clock.start(); hook.clock.advance(hook.clock.now() + 4000) }
    else await sleep(1200)
    await frames()
    for (const a of document.getAnimations()) { const t = a.effect?.getTiming(); if (t && t.iterations !== Infinity) a.finish(); else { a.pause(); a.currentTime = 0 } }
    await frames()
  }
  for (let i = 0; i < slides.length; i++) {
    stage.goTo(i)
    await settle()
    const s = slides[i]
    const label = s.getAttribute('data-label') || s.getAttribute('data-screen-label') || `Slide ${i + 1}`
    out.slides.push({ label, id: identity(s), walk: await walkState(width, identity(s)) })
    log(`slide ${i + 1}/${slides.length}: ${label}`)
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
    const drop = (el: Element, zel: Element) => {
      const dt = new DataTransfer()
      const fire = (t: Element, type: string) => t.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }))
      fire(el, 'dragstart'); fire(zel, 'dragenter'); fire(zel, 'dragover'); fire(zel, 'drop'); fire(el, 'dragend')
    }
    if (sample && target) {
      const el = byIdentity(sample), zel = byIdentity(target)
      if (el && zel) {
        drop(el, zel)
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
          drop(el, zel)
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
          if (all.length === num.n) { data.computed.push({ el: elId, text: k, kind: 'count', lists: scope, format: num }); return }
          const fields = all.map(fieldNumbers)
          for (const f of new Set(fields.flatMap((x) => Object.keys(x)))) {
            // a field most items have, adding up to a real amount (not a stray 1)
            if (num.n < 10 || fields.filter((x) => x[f] != null).length * 2 < fields.length) continue
            const sum = fields.reduce((a, x) => a + (x[f] ?? 0), 0)
            if (sum && sum === num.n) { data.computed.push({ el: elId, text: k, kind: 'sum', lists: scope, field: String(f), format: num }); return }
          }
        }
      })
    }
  }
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
      }
      setValue(el, '')
      await restAgain()
    }
    // its look while it has the focus (a field draws its border in the accent then)
    el.focus()
    await frames()
    entry.focus = await walkOf(id)
    el.blur()
    await restQuick()
    data.inputs.push(entry)
  }
  return data
}
