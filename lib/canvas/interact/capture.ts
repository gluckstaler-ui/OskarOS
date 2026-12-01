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
export interface CapturedClick { target: string; effect: { alert?: string; confirm?: string; open?: string; changed?: boolean; walk?: StateWalk } }
export interface CapturedInteractions { animations: CapturedAnimation[]; hovers: CapturedHover[]; clicks: CapturedClick[] }
export interface CapturedWidth extends CapturedInteractions { width: number; base: any }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))

const propsOf = (el: Element) => {
  const k = Object.keys(el).find((x) => x.startsWith('__reactProps$'))
  return k ? (el as any)[k] : null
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

/** One state: the element `target`'s subtree (or the whole page frame), with what it needs. */
async function walkState(width: number, target: string | null): Promise<StateWalk> {
  const r: any = await walkFull(width)
  const page = r.file.document.children[0].children[0]
  const pick = (n: any): any => { if (n.pluginData?.oskar?.id === target) return n; for (const c of n.children || []) { const x = pick(c); if (x) return x } return null }
  const doc = target ? pick(page) : page
  if (!doc) return { file: { document: { type: 'FRAME', name: 'missing', children: [] } }, images: {}, svgs: {}, runFonts: {} }
  // only what this subtree uses
  const used = new Set<string>(), svgKeys = new Set<string>(), fonts = new Set<string>()
  const visit = (n: any) => {
    for (const f of n.fills || []) if (f.imageRef) used.add(f.imageRef)
    if (n.pluginData?.oskar?.svg) svgKeys.add(n.pluginData.oskar.svg)
    for (const s of n.pluginData?.oskar?.runFonts || []) fonts.add(s)
    for (const c of n.children || []) visit(c)
  }
  visit(doc)
  return {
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

  // hovers: React's enter/leave, fired as React listens for them
  const hovers: CapturedHover[] = []
  for (const el of document.querySelectorAll('*')) {
    const p = propsOf(el)
    if (!p || !(p.onMouseEnter || p.onMouseOver)) continue
    el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }))
    el.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false, relatedTarget: document.body }))
    const transition = await settleTransitions()
    hovers.push({ target: identity(el), walk: await walkState(width, identity(el)), transition })
    el.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }))
    el.dispatchEvent(new MouseEvent('mouseleave', { bubbles: false, relatedTarget: document.body }))
    await settleTransitions()
  }
  log(`${hovers.length} hovers`)

  // clicks: the innermost element with a handler; what it called, or whether the page changed
  const clicks: CapturedClick[] = []
  for (const el of document.querySelectorAll('*')) {
    const p = propsOf(el)
    if (!p || !p.onClick) continue
    for (const k of Object.keys(calls)) delete (calls as any)[k]
    const before = document.body.innerHTML
    ;(el as HTMLElement).click()
    await settleTransitions()
    const changed = document.body.innerHTML !== before
    clicks.push({ target: identity(el), effect: { ...calls, changed, ...(changed ? { walk: await walkState(width, null) } : {}) } })
  }
  log(`${clicks.length} clicks`)
  return { width, base, animations, hovers, clicks }
}
