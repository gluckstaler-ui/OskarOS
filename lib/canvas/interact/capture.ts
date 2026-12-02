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
export interface CapturedInteractions { version?: string; animations: CapturedAnimation[]; hovers: CapturedHover[]; states: CapturedState[]; edges: CapturedEdge[]; truncated?: boolean }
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
  // moment a state of its own): the prototype shows the time it was captured at
  if (!(w.Date as any).__oskarFrozen) {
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
  return { width, base, animations, hovers, states, edges, truncated }
}
