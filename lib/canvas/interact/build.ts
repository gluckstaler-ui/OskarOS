// ============================================================================
// lib/canvas/interact/build.ts — a captured page (lib/canvas/interact/capture.ts) as a prototyped Figma file
// (REST file JSON), the way a designer builds it in Figma (WP-INTERACTIVE-PROTOTYPES):
//   - each width on its own canvas page with its own flow (its screen is the starting point);
//   - an element that behaves on its own (hover, an entry animation, an endless animation) becomes an
//     interactive component: one variant per state, Change to between them — While hovering, After delay
//     (with the CSS timing as Smart animate). Its instance sits where the element was; components nested
//     in it keep running on their own;
//   - a click that calls alert()/confirm() opens a modal overlay with the message; open() opens the link.
// Layers are matched across the captured states by their identity (pluginData.oskar.id): every variant
// names its layers alike, so Smart animate matches them.
// ============================================================================
import type { CapturedAnimation, CapturedEdge, CapturedHover, CapturedWidth } from './capture'

type N = Record<string, any>

import { PROTO_VERSION } from './version'
export { PROTO_VERSION }
const idOf = (n: N): string | undefined => n?.pluginData?.oskar?.id

function find(n: N, id: string): N | null {
  if (idOf(n) === id) return n
  for (const c of n.children || []) {
    const r = find(c, id)
    if (r) return r
  }
  return null
}
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x))
const each = (n: N, f: (n: N) => void) => { f(n); for (const c of n.children || []) each(c, f) }
const shift = (n: N, dx: number, dy: number) => each(n, (k) => { if (k.absoluteBoundingBox) { k.absoluteBoundingBox.x += dx; k.absoluteBoundingBox.y += dy } })
/** A subtree's look without ids: two states are the same when this is. */
const look = (n: N) => JSON.stringify(n, (k, v) => (k === 'id' ? undefined : v))
/** A subtree's look wherever it sits (moved by content above it, it's still the same look). */
const placedLook = (n: N) => { const c = clone(n); shift(c, -c.absoluteBoundingBox.x, -c.absoluteBoundingBox.y); return look(c) }
/** The layout fields an element has as a child of its parent, which its instance takes over. */
const CHILD_LAYOUT = ['layoutAlign', 'layoutGrow', 'layoutPositioning', 'layoutSizingHorizontal', 'layoutSizingVertical', 'constraints'] as const

/** CSS easing → Figma's (a cubic-bezier as a custom curve). */
export function easingOf(css: string | undefined): N {
  const c = (css || 'ease').trim()
  const named: Record<string, [number, number, number, number]> = { ease: [0.25, 0.1, 0.25, 1], 'ease-in': [0.42, 0, 1, 1], 'ease-out': [0, 0, 0.58, 1], 'ease-in-out': [0.42, 0, 0.58, 1] }
  if (c === 'linear') return { type: 'LINEAR' }
  const m = c.match(/^cubic-bezier\(([^)]+)\)$/)
  const b = m ? m[1].split(',').map(Number) : named[c]
  if (!b || b.length !== 4 || b.some((x) => !Number.isFinite(x))) return { type: 'EASE_OUT' }
  return { type: 'CUSTOM_CUBIC_BEZIER', easingFunctionCubicBezier: { x1: b[0], y1: b[1], x2: b[2], y2: b[3] } }
}
const smart = (ms: number, css?: string) => ({ type: 'SMART_ANIMATE', duration: Math.max(1, Math.round(ms)), easing: easingOf(css) })
const changeTo = (dest: string, transition: N | null) => ({ type: 'NODE', destinationId: dest, navigation: 'CHANGE_TO', transition, preserveScrollPosition: false })
const afterDelay = (ms: number) => ({ type: 'AFTER_TIMEOUT', timeout: Math.max(1, Math.round(ms)) })

interface Variant { props: Record<string, string>; tree: N; id?: string; interactions: N[] }
interface Behaviour { target: string; hover?: CapturedHover; anims: CapturedAnimation[] }

export interface BuiltPage { canvas: N; components: Record<string, N>; componentSets: Record<string, N> }

/** One width's captured page → its canvas page: the screen, the component sets beside it, the overlays. */
export function buildWidth(cw: CapturedWidth, opts: { title: string; uid: () => string; pageId: string }): BuiltPage {
  const { uid } = opts
  const base = clone((cw.base as any).document.children[0].children[0]) as N
  const rawBase = clone(base) // the page at rest as walked: other states are it with their region swapped
  const W = cw.width
  const screenName = `${opts.title} · ${W}`
  base.name = screenName

  // behaviours by the element they belong to
  const by = new Map<string, Behaviour>()
  const of = (t: string) => by.get(t) || (by.set(t, { target: t, anims: [] }), by.get(t)!)
  for (const h of cw.hovers) of(h.target).hover = h
  for (const a of cw.animations) of(a.target).anims.push(a)

  // clicks: the captured state graph. Each state is a frame; a click leads to another state's frame, or
  // calls alert/confirm/open. An element a state didn't explore does there what it does at rest.
  const edgesFrom = new Map<string, Map<string, CapturedEdge>>()
  for (const e of cw.edges) {
    if (!edgesFrom.has(e.from)) edgesFrom.set(e.from, new Map())
    edgesFrom.get(e.from)!.set(e.target, e)
  }
  const explored = new Map(cw.states.map((st) => [st.id, new Set(st.explored || [])]))
  const edgeFor = (state: string, target: string): CapturedEdge | undefined =>
    edgesFrom.get(state)?.get(target) ?? (state !== 's0' && !explored.get(state)?.has(target) ? edgesFrom.get('s0')?.get(target) : undefined)
  const frameIdOf = new Map<string, string>(cw.states.map((st) => [st.id, st.id === 's0' ? (base.id as string) : uid()]))

  const components: Record<string, N> = {}
  const componentSets: Record<string, N> = {}
  const sets: N[] = []
  const overlays: N[] = []
  const restVariant = new Map<string, string>() // target → the variant its instances start at
  const startVariant = new Map<string, string>()

  // the overlay a click opens (one per message)
  const overlayFor = new Map<string, string>()
  const overlay = (kind: 'alert' | 'confirm', message: string): string => {
    const k = kind + '\u0000' + message
    if (overlayFor.has(k)) return overlayFor.get(k)!
    const f = alertFrame(kind, message, uid)
    overlays.push(f)
    overlayFor.set(k, f.id)
    return f.id
  }
  /** What a click on `target` does in `state`: navigate to the state it leads to, or open what it calls. */
  const clickInteractions = (target: string, state: string): N[] => {
    const e = edgeFor(state, target)
    if (!e) return []
    const actions: N[] = []
    if (e.call?.alert != null) actions.push({ type: 'NODE', destinationId: overlay('alert', e.call.alert), navigation: 'OVERLAY', transition: null })
    else if (e.call?.confirm != null) actions.push({ type: 'NODE', destinationId: overlay('confirm', e.call.confirm), navigation: 'OVERLAY', transition: null })
    else if (e.call?.open) actions.push({ type: 'URL', url: e.call.open, openInNewTab: true })
    if (e.to && e.to !== state && frameIdOf.has(e.to)) {
      actions.push({ type: 'NODE', destinationId: frameIdOf.get(e.to)!, navigation: 'NAVIGATE', transition: e.transition ? smart(e.transition.duration, e.transition.easing) : null, preserveScrollPosition: true })
    }
    return actions.length ? [{ trigger: { type: 'ON_CLICK' }, actions }] : []
  }

  // Elements that get a component: a hover or an animation of their own. Deepest first, so an outer
  // component's variants hold the inner one's instance.
  const targets = [...by.values()].filter((b) => b.hover || b.anims.length).sort((a, b) => b.target.split('/').length - a.target.split('/').length)
  const componentTargets = new Set(targets.map((b) => b.target))

  /** A state's subtree for `target`, with the components inside it as instances and clicks wired. */
  const stateTree = (doc: N, target: string): N | null => {
    const n = find(doc, target)
    if (!n) return null
    const t = clone(n)
    each(t, (k) => { k.id = uid() }) // every captured state walked with the same ids: fresh ones
    instancesInside(t, true)
    return t
  }
  /** Replace descendants that are component targets by instances of their start variant; wire clicks. */
  const instancesInside = (root: N, skipRoot: boolean) => {
    const visit = (n: N, isRoot: boolean) => {
      const kids: N[] = n.children || []
      for (let i = 0; i < kids.length; i++) {
        const k = kids[i], kid = idOf(k)
        if (kid && componentTargets.has(kid) && startVariant.has(kid)) kids[i] = instanceOf(k, kid)
        else visit(k, false)
      }
      const own = idOf(n)
      if (own && !(isRoot && skipRoot)) {
        const ix = clickInteractions(own, 's0')
        if (ix.length && !componentTargets.has(own)) n.interactions = [...(n.interactions || []), ...ix]
      }
    }
    visit(root, false)
  }
  /** An instance of `target`'s component in place of its element node `el`. */
  const instanceOf = (el: N, target: string): N => {
    const variantId = startVariant.get(target)!
    const main = components[variantId].__node as N
    const inst: N = { id: uid(), name: el.name, type: 'INSTANCE', componentId: variantId, visible: true, children: clone(main.children), absoluteBoundingBox: clone(el.absoluteBoundingBox), fills: [], strokes: [], effects: [], clipsContent: false, pluginData: el.pluginData }
    for (const f of CHILD_LAYOUT) if (el[f] !== undefined) inst[f] = el[f]
    // the instance's own copy of the main's layers, where the element is
    const mb = main.absoluteBoundingBox
    for (const c of inst.children) shift(c, el.absoluteBoundingBox.x - mb.x, el.absoluteBoundingBox.y - mb.y)
    each(inst, (k) => { if (k !== inst) k.id = `I${inst.id};${k.id}` })
    return inst
  }

  let setY = 0
  const setX = cw.states.length * (W + 200) + 200
  let introMs = 0 // the entries' end: the Intro hands over to the screen then
  const entryTargets = new Set<string>()
  for (const b of targets) {
    const slot = find(base, b.target)
    if (!slot) continue
    const slotBox = slot.absoluteBoundingBox
    const variants: Variant[] = []
    const restTree = stateTree((cw.base as N).document, b.target)
    if (!restTree) continue
    const entry = b.anims.find((a) => a.timing.iterations != null && a.snapshots.length >= 2)
    const loop = b.anims.find((a) => a.timing.iterations == null && a.snapshots.length >= 2)
    if (entry) {
      // an entry animation: it starts at its first keyframe and runs once, after its delay
      const from = stateTree(entry.snapshots[0].walk.file.document as N, b.target) || restTree
      const fromV: Variant = { props: { Enter: 'From', ...(b.hover ? { State: 'Default' } : {}) }, tree: from, interactions: [] }
      const toV: Variant = { props: { Enter: 'To', ...(b.hover ? { State: 'Default' } : {}) }, tree: restTree, interactions: [] }
      variants.push(fromV, toV)
      entryTargets.add(b.target)
      introMs = Math.max(introMs, entry.timing.delay + entry.timing.duration)
      const ease = entry.keyframes[0]?.easing !== 'linear' ? entry.keyframes[0]?.easing : entry.timing.easing
      fromV.interactions.push({ trigger: afterDelay(entry.timing.delay), actions: [], __to: toV, __transition: smart(entry.timing.duration, ease) })
      if (b.hover) {
        const hv: Variant = { props: { Enter: 'To', State: 'Hover' }, tree: stateTree(b.hover.walk.file.document as N, b.target) || restTree, interactions: [] }
        variants.push(hv)
        toV.interactions.push({ trigger: { type: 'ON_HOVER' }, actions: [], __to: hv, __transition: b.hover.transition ? smart(b.hover.transition.duration, b.hover.transition.easing) : null })
      }
    } else if (loop) {
      // an endless animation: one variant per distinct keyframe state, each holding as long as the
      // keyframes do, then Smart animate to the next (the wrap from the last keyframe back is instant)
      const D = loop.timing.duration
      const frames = loop.snapshots.map((s, i) => ({ offset: s.offset, easing: loop.keyframes[i]?.easing || loop.timing.easing, tree: stateTree(s.walk.file.document as N, b.target) || restTree }))
      const states: Variant[] = []
      const stateOf = (t: N) => {
        const l = look(t)
        let v = states.find((s) => look(s.tree) === l)
        if (!v) { v = { props: { Frame: String(states.length + 1) }, tree: t, interactions: [] }; states.push(v) }
        return v
      }
      const seq = frames.map((f) => ({ ...f, v: stateOf(f.tree) }))
      if (states.length >= 2) {
        let hold = 0
        for (let i = 0; i < seq.length; i++) {
          const a = seq[i], next = seq[(i + 1) % seq.length]
          const span = i + 1 < seq.length ? (next.offset - a.offset) * D : 0
          if (next.v === a.v) { hold += span; continue }
          const tr = i + 1 < seq.length ? smart(span, a.easing) : null // the wrap back is a jump
          a.v.interactions.push({ trigger: afterDelay(hold), actions: [], __to: next.v, __transition: tr })
          hold = 0
        }
        variants.push(...states)
      }
      if (b.hover && variants.length === 0) {
        variants.push({ props: { State: 'Default' }, tree: restTree, interactions: [] })
      }
    } else if (b.hover) {
      const dv: Variant = { props: { State: 'Default' }, tree: restTree, interactions: [] }
      const hv: Variant = { props: { State: 'Hover' }, tree: stateTree(b.hover.walk.file.document as N, b.target) || restTree, interactions: [] }
      dv.interactions.push({ trigger: { type: 'ON_HOVER' }, actions: [], __to: hv, __transition: b.hover.transition ? smart(b.hover.transition.duration, b.hover.transition.easing) : null })
      variants.push(dv, hv)
    }
    if (variants.length < 2) continue

    // the component set: each variant a component the size of the element's place, its layers inside
    const setId = uid()
    const props = [...new Set(variants.flatMap((v) => Object.keys(v.props)))]
    const gap = 40
    let vx = setX
    const kids: N[] = []
    for (const v of variants) {
      v.id = uid()
      const name = props.map((p) => `${p}=${v.props[p] ?? ''}`).join(', ')
      const comp: N = { id: v.id, name, type: 'COMPONENT', visible: true, absoluteBoundingBox: { x: vx, y: setY + gap, width: slotBox.width, height: slotBox.height }, fills: [], strokes: [], effects: [], clipsContent: false, children: [] }
      const tree = clone(v.tree)
      shift(tree, vx - slotBox.x, setY + gap - slotBox.y)
      // clicks on the element itself work in every state
      const ix = clickInteractions(b.target, 's0')
      if (ix.length) tree.interactions = [...(tree.interactions || []), ...ix]
      comp.children = [tree]
      kids.push(comp)
      components[v.id] = { key: v.id, name, description: '', componentSetId: setId, __node: comp }
      vx += slotBox.width + gap
    }
    for (const v of variants) {
      const comp = kids.find((k) => k.id === v.id)!
      comp.interactions = v.interactions.map((it) => ({ trigger: it.trigger, actions: [changeTo(it.__to.id, it.__transition)] }))
    }
    const setName = (slot.name || b.target.split('/').pop()) + ` · ${W}`
    const set: N = {
      id: setId, name: setName, type: 'COMPONENT_SET', visible: true,
      absoluteBoundingBox: { x: setX, y: setY, width: vx - setX, height: slotBox.height + 2 * gap },
      fills: [], strokes: [{ type: 'SOLID', visible: true, opacity: 1, blendMode: 'NORMAL', color: { r: 0.59, g: 0.28, b: 1, a: 1 } }], strokeWeight: 1, effects: [], clipsContent: false,
      componentPropertyDefinitions: Object.fromEntries(props.map((p) => [p, { type: 'VARIANT', defaultValue: variants[0].props[p] ?? '', variantOptions: [...new Set(variants.map((v) => v.props[p] ?? ''))] }])),
      children: kids,
    }
    sets.push(set)
    componentSets[setId] = { key: setId, name: setName, description: '' }
    restVariant.set(b.target, variants.find((v) => v.props.Enter !== 'From' && v.props.State !== 'Hover')?.id || variants[0].id!)
    startVariant.set(b.target, variants[0].id!)
    setY += slotBox.height + 2 * gap + 60
  }

  // the screen: components where their elements were (at rest), clicks wired everywhere else. When the
  // page animates in, an Intro frame plays the entries (its instances start at their first keyframe) and
  // hands over to the screen once they've run: the screen is the design, the Intro its opening.
  const intro = introMs > 0 ? clone(base) : null
  const screen = base
  const atRest = (t: string) => (entryTargets.has(t) ? restVariant.get(t)! : startVariant.get(t)!)
  const baseDoc = (cw.base as N).document as N
  const restLook = new Map<string, string>()
  const looksAtRest = (target: string, n: N) => {
    if (!restLook.has(target)) { const r = find(baseDoc, target); restLook.set(target, r ? placedLook(r) : '') }
    return restLook.get(target) === placedLook(n)
  }
  const replace = (n: N, pick: (t: string) => string, state: string): void => {
    const kids: N[] = n.children || []
    for (let i = 0; i < kids.length; i++) {
      const kid = idOf(kids[i])
      // in another state an element that looks different there (a selected card) stays as it was walked
      if (kid && startVariant.has(kid) && (state === 's0' || looksAtRest(kid, kids[i]))) {
        const v = pick(kid)
        const saved = startVariant.get(kid)!
        startVariant.set(kid, v)
        kids[i] = instanceOf(kids[i], kid)
        startVariant.set(kid, saved)
      } else replace(kids[i], pick, state)
    }
    const own = idOf(n)
    if (own && !startVariant.has(own)) {
      const ix = clickInteractions(own, state)
      if (ix.length) n.interactions = [...(n.interactions || []), ...ix]
    }
  }
  replace(screen, atRest, 's0')
  // the other states: a frame each, to the right of the screen, named after the click that leads there
  const labelOf = (doc: N, target: string) => {
    let t = ''
    const n = find(doc, target)
    if (n) each(n, (k) => { if (k.characters) t += k.characters + ' ' })
    t = t.replace(/\s+/g, ' ').trim()
    return (t || target.split('/').pop() || '').slice(0, 40)
  }
  const frames: N[] = []
  cw.states.forEach((st, k) => {
    if (st.id === 's0' || !st.walk) return
    // the page at rest with the state's changed region in place (or the state's whole page)
    let f: N
    if (st.region) {
      f = clone(rawBase)
      const swap = (n: N): boolean => {
        const kids: N[] = n.children || []
        for (let i = 0; i < kids.length; i++) {
          if (idOf(kids[i]) === st.region) { kids[i] = clone(st.walk.file.document as N); return true }
          if (swap(kids[i])) return true
        }
        return false
      }
      swap(f)
      each(f, (k) => { if (k !== f) k.id = uid() })
    } else f = clone(st.walk.file.document as N)
    f.id = frameIdOf.get(st.id)!
    const from = cw.states.find((x) => x.id === (cw.edges.find((e) => e.to === st.id)?.from || 's0'))
    const fromDoc = from && from.id !== 's0' && from.walk ? (from.walk.file.document as N) : (base as N)
    f.name = `${screenName} · ${labelOf(fromDoc, st.path[st.path.length - 1] || '')}`
    shift(f, k * (W + 200) - f.absoluteBoundingBox.x, -f.absoluteBoundingBox.y)
    replace(f, atRest, st.id)
    frames.push(f)
  })
  if (intro) {
    each(intro, (k) => { k.id = uid() })
    replace(intro, (t) => startVariant.get(t)!, 's0')
    intro.name = `${screenName} · Intro`
    shift(intro, -(W + 200), 0)
    intro.interactions = [{ trigger: afterDelay(introMs + 50), actions: [{ type: 'NODE', destinationId: screen.id, navigation: 'NAVIGATE', transition: null, preserveScrollPosition: false }] }]
  }

  // overlays below the screen
  let oy = screen.absoluteBoundingBox.y + screen.absoluteBoundingBox.height + 200
  for (const o of overlays) {
    shift(o, screen.absoluteBoundingBox.x - o.absoluteBoundingBox.x, oy - o.absoluteBoundingBox.y)
    oy += o.absoluteBoundingBox.height + 80
  }
  for (const c of Object.values(components)) delete c.__node
  // a screen taller than the window scrolls, as the page does
  const deviceH = W >= 1200 ? 900 : W >= 700 ? 1024 : 844
  if (screen.absoluteBoundingBox.height > deviceH + 1) screen.overflowDirection = 'VERTICAL_SCROLLING'
  if (intro && intro.absoluteBoundingBox.height > deviceH + 1) intro.overflowDirection = 'VERTICAL_SCROLLING'
  for (const f of frames) if (f.absoluteBoundingBox.height > deviceH + 1) f.overflowDirection = 'VERTICAL_SCROLLING'
  const start = intro || screen
  const canvas: N = {
    id: opts.pageId, name: `${W}`, type: 'CANVAS', backgroundColor: { r: 0.9, g: 0.9, b: 0.9, a: 1 },
    children: [screen, ...frames, ...(intro ? [intro] : []), ...overlays, ...sets],
    flowStartingPoints: [{ nodeId: start.id, name: screenName }],
    prototypeStartNodeID: start.id,
    prototypeDevice: { type: 'CUSTOM', size: { width: W, height: deviceH }, rotation: 'NONE' },
  }
  return { canvas, components, componentSets }
}

/** The browser's alert()/confirm() as a modal dialog frame (top centre, as the browser shows it). */
function alertFrame(kind: 'alert' | 'confirm', message: string, uid: () => string): N {
  const W = 448, pad = 24
  const lines = Math.max(1, Math.ceil(message.length / 52))
  const H = pad + 20 + 12 + lines * 20 + 24 + 32 + pad
  const font = { fontFamily: 'Inter', fontPostScriptName: null, fontWeight: 400, fontSize: 14, textAlignHorizontal: 'LEFT', textAlignVertical: 'TOP', letterSpacing: 0, lineHeightPx: 20, lineHeightUnit: 'PIXELS' }
  const ink = { type: 'SOLID', visible: true, opacity: 1, blendMode: 'NORMAL', color: { r: 0.13, g: 0.13, b: 0.13, a: 1 } }
  const text = (chars: string, y: number, h: number, extra: N = {}): N => ({ id: uid(), name: 'Text', type: 'TEXT', visible: true, characters: chars, absoluteBoundingBox: { x: pad, y, width: W - 2 * pad, height: h }, style: { ...font, ...extra }, fills: [ink], strokes: [], effects: [], characterStyleOverrides: [], styleOverrideTable: {} })
  const btnY = H - pad - 32
  const button = (label: string, x: number, primary: boolean, close: boolean): N => ({
    id: uid(), name: label, type: 'FRAME', visible: true, absoluteBoundingBox: { x, y: btnY, width: 72, height: 32 }, cornerRadius: 16,
    fills: [primary ? { type: 'SOLID', visible: true, opacity: 1, blendMode: 'NORMAL', color: { r: 0.1, g: 0.45, b: 0.91, a: 1 } } : { type: 'SOLID', visible: true, opacity: 1, blendMode: 'NORMAL', color: { r: 1, g: 1, b: 1, a: 1 } }],
    strokes: primary ? [] : [{ type: 'SOLID', visible: true, opacity: 1, blendMode: 'NORMAL', color: { r: 0.85, g: 0.86, b: 0.88, a: 1 } }], strokeWeight: 1, effects: [], clipsContent: false,
    interactions: close ? [{ trigger: { type: 'ON_CLICK' }, actions: [{ type: 'CLOSE' }] }] : [],
    children: [{ id: uid(), name: 'Text', type: 'TEXT', visible: true, characters: label, absoluteBoundingBox: { x, y: btnY + 6, width: 72, height: 20 }, style: { ...font, fontWeight: 500, textAlignHorizontal: 'CENTER' }, fills: [primary ? { ...ink, color: { r: 1, g: 1, b: 1, a: 1 } } : { ...ink, color: { r: 0.1, g: 0.45, b: 0.91, a: 1 } }], strokes: [], effects: [], characterStyleOverrides: [], styleOverrideTable: {} }],
  })
  const kids = [
    text('localhost says', pad, 20, { fontWeight: 600, fontSize: 15 }),
    text(message, pad + 20 + 12, lines * 20),
    button('OK', W - pad - 72, true, true),
    ...(kind === 'confirm' ? [button('Cancel', W - pad - 72 - 8 - 72, false, true)] : []),
  ]
  return {
    id: uid(), name: `${kind === 'alert' ? 'Alert' : 'Confirm'} · ${message.slice(0, 48)}`, type: 'FRAME', visible: true,
    absoluteBoundingBox: { x: 0, y: 0, width: W, height: H }, cornerRadius: 8, clipsContent: true,
    fills: [{ type: 'SOLID', visible: true, opacity: 1, blendMode: 'NORMAL', color: { r: 1, g: 1, b: 1, a: 1 } }], strokes: [],
    effects: [{ type: 'DROP_SHADOW', visible: true, blendMode: 'NORMAL', color: { r: 0, g: 0, b: 0, a: 0.3 }, offset: { x: 0, y: 4 }, radius: 16, spread: 0 }],
    overlayPositionType: 'TOP_CENTER', overlayBackgroundInteraction: 'NONE', overlayBackground: { type: 'NONE' },
    children: kids,
  }
}

/** Every width of a captured page → one prototyped file: a canvas page per width. */
export function buildPrototype(title: string, widths: CapturedWidth[]): N {
  let n = 0
  const uid = () => `9000:${++n}` // the walks' ids are <walk>:<n> with small walk numbers
  const components: Record<string, N> = {}
  const componentSets: Record<string, N> = {}
  const canvases = widths.map((cw, i) => {
    const b = buildWidth(cw, { title, uid, pageId: `0:${i + 1}` })
    Object.assign(components, b.components)
    Object.assign(componentSets, b.componentSets)
    return b.canvas
  })
  return { name: title, document: { id: '0:0', name: 'Document', type: 'DOCUMENT', children: canvases }, components, componentSets, styles: {}, schemaVersion: 0 }
}
