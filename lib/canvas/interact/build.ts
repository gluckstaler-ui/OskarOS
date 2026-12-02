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
import { screenHeight } from './screen'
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

export interface BuiltPage { canvas: N; components: Record<string, N>; componentSets: Record<string, N>; variables: N[] }

/** One width's captured page → its canvas page: the screen, the component sets beside it, the overlays. */
export function buildWidth(cw: CapturedWidth, opts: { title: string; uid: () => string; pageId: string; collection: string; mode: string }): BuiltPage {
  const { uid } = opts
  const base = clone((cw.base as any).document.children[0].children[0]) as N
  const rawBase = clone(base) // the page at rest as walked
  const W = cw.width
  const screenName = `${opts.title} · ${W}`
  base.name = screenName

  // behaviours by the element they belong to
  const by = new Map<string, Behaviour>()
  const of = (t: string) => by.get(t) || (by.set(t, { target: t, anims: [] }), by.get(t)!)
  for (const h of cw.hovers) of(h.target).hover = h
  for (const a of cw.animations) of(a.target).anims.push(a)

  // ── the page's states as Figma designers keep them: one screen; each part a state changes on its own
  // (a selected card, the open lead, a count) is a component with a variant per look, its instance bound to
  // a string variable; a click sets the variables of the parts it changes. A state that changed the whole
  // page stays a frame of its own.
  const restIndex = new Map<string, N>()
  each(rawBase, (n) => { const id = idOf(n); if (id) restIndex.set(id, n) })
  const pageStates = cw.states.filter((st) => st.id !== 's0' && st.walk && !st.roots)
  const rootsOf = new Map<string, Map<string, N>>() // state → its changed elements by identity
  for (const st of cw.states) {
    const m = new Map<string, N>()
    if (st.walk && st.roots) for (const c of (st.walk.file.document as N).children || []) if (idOf(c)) m.set(idOf(c)!, c)
    rootsOf.set(st.id, m)
  }
  // every element a state changed on its own is a region, also inside another region: its instance sits in
  // the outer region's variants, bound to its own variable
  const regions = [...new Set([...rootsOf.values()].flatMap((m) => [...m.keys()]))].filter((id) => restIndex.has(id))
  /** A region's look in a state: inside a changed element of that state, as it is there; else as at rest
   *  with the state's changed elements inside it. */
  const lookIn = (g: string, state: string): N | null => {
    for (const [id, sub] of rootsOf.get(state) || []) {
      if (id === g) return sub
      if (g.startsWith(id + '/')) return find(sub, g)
    }
    const t = clone(restIndex.get(g)!)
    for (const [id, sub] of rootsOf.get(state) || []) {
      if (!id.startsWith(g + '/')) continue
      const swap = (n: N): boolean => { const kids: N[] = n.children || []; for (let i = 0; i < kids.length; i++) { if (idOf(kids[i]) === id) { kids[i] = clone(sub); return true } if (swap(kids[i])) return true } return false }
      swap(t)
    }
    return t
  }
  /** A region's look without the regions inside it (they have variants of their own). */
  const ownRegionLook = (tree: N, g: string) => {
    const t = clone(tree)
    const mask = (n: N) => { const kids: N[] = n.children || []; for (let i = 0; i < kids.length; i++) { const id = idOf(kids[i]); if (id && id !== g && regions.includes(id)) kids[i] = { name: id, absoluteBoundingBox: { x: 0, y: 0, width: 0, height: 0 } }; else mask(kids[i]) } }
    mask(t)
    return placedLook(t)
  }
  const stateLabel = (st: { path: string[] }) => {
    const target = st.path[st.path.length - 1] || ''
    let t = ''
    const n = restIndex.get(target)
    if (n) each(n, (k) => { if (k.characters) t += k.characters + ' ' })
    return (t.replace(/\s+/g, ' ').trim() || target.split('/').pop() || '').slice(0, 32)
  }
  interface Region { id: string; varId: string; name: string; variants: { name: string; tree: N; states: string[] }[]; of: Map<string, string> }
  const regionOf = new Map<string, Region>()
  for (const g of regions) {
    const r: Region = { id: g, varId: `VariableID:${uid()}`, name: `${restIndex.get(g)!.name} · ${W}`, variants: [], of: new Map() }
    const restLook = ownRegionLook(restIndex.get(g)!, g)
    for (const st of cw.states) {
      if (pageStates.includes(st)) continue
      const tree = lookIn(g, st.id)
      if (!tree) continue // not on the page in this state
      const l = ownRegionLook(tree, g)
      let v = r.variants.find((x) => ownRegionLook(x.tree, g) === l)
      if (!v) {
        const used = new Set(r.variants.map((x) => x.name))
        // a variant's name is its property value: no comma or '=' (they split "Prop=Value, Prop=Value"),
        // no space at either end (trimmed when read back)
        const clean = (t: string) => t.replace(/[,=]/g, ' ').replace(/\s+/g, ' ').trim()
        let name = l === restLook ? 'Rest' : clean(stateLabel(st)) || st.id
        for (let k = 2; used.has(name); k++) name = `${clean(stateLabel(st)) || st.id} ${k}`
        v = { name, tree, states: [] }
        r.variants.push(v)
      }
      v.states.push(st.id)
      r.of.set(st.id, v.name)
    }
    if (r.variants.length >= 2) regionOf.set(g, r)
  }
  const regionAt = (id: string) => regionOf.get(id)
  const insideRegion = (id: string) => [...regionOf.keys()].find((g) => id === g || id.startsWith(g + '/'))

  // clicks: an element a state didn't explore does there what it does at rest
  const edgesFrom = new Map<string, Map<string, CapturedEdge>>()
  for (const e of cw.edges) {
    if (!edgesFrom.has(e.from)) edgesFrom.set(e.from, new Map())
    edgesFrom.get(e.from)!.set(e.target, e)
  }
  const explored = new Map(cw.states.map((st) => [st.id, new Set(st.explored || [])]))
  const edgeIn = (states: string[], target: string): CapturedEdge | undefined => {
    for (const s of states) { const e = edgesFrom.get(s)?.get(target); if (e) return e }
    for (const s of states) if (s !== 's0' && explored.get(s)?.has(target)) return undefined // explored there: it does nothing
    return edgesFrom.get('s0')?.get(target)
  }
  const frameIdOf = new Map<string, string>([['s0', base.id as string], ...pageStates.map((st) => [st.id, uid()] as [string, string])])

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
  /** What a click on `target` does where `states` show: set the parts it changes (from the state it was
   *  captured in to the state it leads to), go to a whole-page state's frame, open what it calls. */
  const clickInteractions = (target: string, states: string[]): N[] => {
    const e = edgeIn(states, target)
    if (!e) return []
    const actions: N[] = []
    if (e.call?.alert != null) actions.push({ type: 'NODE', destinationId: overlay('alert', e.call.alert), navigation: 'OVERLAY', transition: null })
    else if (e.call?.confirm != null) actions.push({ type: 'NODE', destinationId: overlay('confirm', e.call.confirm), navigation: 'OVERLAY', transition: null })
    else if (e.call?.open) actions.push({ type: 'URL', url: e.call.open, openInNewTab: true })
    const tr = e.transition ? smart(e.transition.duration, e.transition.easing) : null
    if (e.to && frameIdOf.has(e.to) && e.to !== 's0' && !states.includes(e.to)) {
      actions.push({ type: 'NODE', destinationId: frameIdOf.get(e.to)!, navigation: 'NAVIGATE', transition: tr, preserveScrollPosition: true })
    } else if (e.to) {
      for (const r of regionOf.values()) {
        const want = r.of.get(e.to), had = r.of.get(e.from)
        if (want != null && want !== had) actions.push({ type: 'SET_VARIABLE', variableId: r.varId, variableValue: { type: 'STRING', resolvedType: 'STRING', value: want } })
      }
    }
    // Oskar's extension: the transition of variables that change variants (a drawer sliding open)
    return actions.length ? [{ trigger: { type: 'ON_CLICK' }, actions, ...(tr ? { transition: tr } : {}) }] : []
  }

  // Elements that get a component: a hover or an animation of their own. Deepest first, so an outer
  // component's variants hold the inner one's instance.
  const targets = [...by.values()].filter((b) => b.hover || b.anims.length).sort((a, b) => b.target.split('/').length - a.target.split('/').length)
  const componentTargets = new Set(targets.map((b) => b.target))
  const baseDoc = (cw.base as N).document as N
  const restLook = new Map<string, string>()
  const looksAtRest = (target: string, n: N) => {
    if (!restLook.has(target)) { const r = find(baseDoc, target); restLook.set(target, r ? placedLook(r) : '') }
    return restLook.get(target) === placedLook(n)
  }

  /** A subtree as the prototype shows it where `states` show: the parts that change as their region's
   *  instance, elements with a behaviour as their component's instance (where they look as at rest),
   *  clicks wired. The root itself is left to the caller. */
  const componentize = (root: N, states: string[], pick: (t: string) => string = (t) => startVariant.get(t)!) => {
    const visit = (n: N, isRoot: boolean) => {
      const kids: N[] = n.children || []
      for (let i = 0; i < kids.length; i++) {
        const k = kids[i], kid = idOf(k)
        if (kid && regionAt(kid) && regionNodes.has(kid)) kids[i] = regionInstance(k, kid)
        else if (kid && startVariant.has(kid) && looksAtRest(kid, k)) kids[i] = instanceOf(k, kid, pick(kid))
        else visit(k, false)
      }
      const own = idOf(n)
      if (own && !isRoot && !componentTargets.has(own)) {
        const ix = clickInteractions(own, states)
        if (ix.length) n.interactions = [...(n.interactions || []), ...ix]
      }
    }
    visit(root, true)
  }
  /** A state's subtree for `target`, fresh ids, with what's inside it componentized. */
  const stateTree = (doc: N, target: string): N | null => {
    const n = find(doc, target)
    if (!n) return null
    const t = clone(n)
    each(t, (k) => { k.id = uid() })
    componentize(t, ['s0'])
    return t
  }
  /** An instance of `target`'s component (variant `variantId`) in place of its element node `el`. */
  const instanceOf = (el: N, target: string, variantId = startVariant.get(target)!): N => {
    const main = components[variantId].__node as N
    const inst: N = { id: uid(), name: el.name, type: 'INSTANCE', componentId: variantId, visible: true, children: clone(main.children), absoluteBoundingBox: clone(el.absoluteBoundingBox), fills: [], strokes: [], effects: [], clipsContent: false, pluginData: el.pluginData }
    for (const f of CHILD_LAYOUT) if (el[f] !== undefined) inst[f] = el[f]
    const mb = main.absoluteBoundingBox
    for (const c of inst.children) shift(c, el.absoluteBoundingBox.x - mb.x, el.absoluteBoundingBox.y - mb.y)
    each(inst, (k) => { if (k !== inst) k.id = `I${inst.id};${k.id}` })
    return inst
  }
  const regionNodes = new Map<string, string>() // region → its Rest variant's component id (once built)
  /** The region's instance in place of its element node, its variant bound to the region's variable. */
  const regionInstance = (el: N, g: string): N => {
    const inst = instanceOf(el, g, regionNodes.get(g)!)
    inst.boundVariables = { componentProperties: { State: { type: 'VARIABLE_ALIAS', id: regionOf.get(g)!.varId } } }
    return inst
  }

  let setY = 0
  const setX = (pageStates.length + 1) * (W + 200) + 200
  let introMs = 0 // the entries' end: the Intro hands over to the screen then
  const entryTargets = new Set<string>()
  /** A component set beside the screens: one component per variant, each the size of its look. */
  const addSet = (name: string, variants: Variant[], slotBox: N, rootClicks: N[]) => {
    const setId = uid()
    const props = [...new Set(variants.flatMap((v) => Object.keys(v.props)))]
    const gap = 40
    let vx = setX, hMax = 0
    const kids: N[] = []
    for (const v of variants) {
      v.id = uid()
      const vname = props.map((p) => `${p}=${v.props[p] ?? ''}`).join(', ')
      const box = v.tree.absoluteBoundingBox || slotBox
      const w = Math.max(slotBox.width, box.width), h = Math.max(slotBox.height, box.height)
      const comp: N = { id: v.id, name: vname, type: 'COMPONENT', visible: true, absoluteBoundingBox: { x: vx, y: setY + gap, width: w, height: h }, fills: [], strokes: [], effects: [], clipsContent: false, children: [] }
      const tree = clone(v.tree)
      shift(tree, vx - slotBox.x, setY + gap - slotBox.y)
      if (rootClicks.length) tree.interactions = [...(tree.interactions || []), ...rootClicks]
      comp.children = [tree]
      kids.push(comp)
      components[v.id] = { key: v.id, name: vname, description: '', componentSetId: setId, __node: comp }
      vx += w + gap
      hMax = Math.max(hMax, h)
    }
    for (const v of variants) {
      const comp = kids.find((k) => k.id === v.id)!
      comp.interactions = v.interactions.map((it) => ({ trigger: it.trigger, actions: [changeTo(it.__to.id, it.__transition)] }))
    }
    sets.push({
      id: setId, name: `${name} · ${W}`, type: 'COMPONENT_SET', visible: true,
      absoluteBoundingBox: { x: setX, y: setY, width: vx - setX, height: hMax + 2 * gap },
      fills: [], strokes: [{ type: 'SOLID', visible: true, opacity: 1, blendMode: 'NORMAL', color: { r: 0.59, g: 0.28, b: 1, a: 1 } }], strokeWeight: 1, effects: [], clipsContent: false,
      componentPropertyDefinitions: Object.fromEntries(props.map((p) => [p, { type: 'VARIANT', defaultValue: variants[0].props[p] ?? '', variantOptions: [...new Set(variants.map((v) => v.props[p] ?? ''))] }])),
      children: kids,
    })
    componentSets[setId] = { key: setId, name: `${name} · ${W}`, description: '' }
    setY += hMax + 2 * gap + 60
  }

  for (const b of targets) {
    const slot = find(base, b.target)
    if (!slot) continue
    const variants: Variant[] = []
    const restTree = stateTree(baseDoc, b.target)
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
    } else if (b.hover) {
      const dv: Variant = { props: { State: 'Default' }, tree: restTree, interactions: [] }
      const hv: Variant = { props: { State: 'Hover' }, tree: stateTree(b.hover.walk.file.document as N, b.target) || restTree, interactions: [] }
      dv.interactions.push({ trigger: { type: 'ON_HOVER' }, actions: [], __to: hv, __transition: b.hover.transition ? smart(b.hover.transition.duration, b.hover.transition.easing) : null })
      variants.push(dv, hv)
    }
    if (variants.length < 2) continue
    addSet(slot.name || b.target.split('/').pop() || 'Component', variants, slot.absoluteBoundingBox, clickInteractions(b.target, ['s0']))
    restVariant.set(b.target, variants.find((v) => v.props.Enter !== 'From' && v.props.State !== 'Hover')?.id || variants[0].id!)
    startVariant.set(b.target, variants[0].id!)
  }

  // the regions' component sets (outermost last: an inner region's instance sits in an outer one's variants)
  for (const g of [...regionOf.keys()].sort((a, b) => b.split('/').length - a.split('/').length)) {
    const r = regionOf.get(g)!
    const slot = restIndex.get(g)!
    const variants: Variant[] = r.variants.map((v) => {
      const t = clone(v.tree)
      each(t, (k) => { k.id = uid() })
      componentize(t, v.states)
      // the region's own element: its behaviour component (as at rest) or its clicks
      const own = startVariant.has(g) && looksAtRest(g, t) ? instanceOf(t, g) : t
      if (own === t) { const ix = clickInteractions(g, v.states); if (ix.length) t.interactions = [...(t.interactions || []), ...ix] }
      return { props: { State: v.name }, tree: own, interactions: [] }
    })
    addSet(slot.name, variants, slot.absoluteBoundingBox, [])
    regionNodes.set(g, variants[0].id!) // 'Rest' first: the regions' variants start with the rest look's state
  }

  // the screen at rest, with its parts as instances. When the page animates in, an Intro frame plays the
  // entries (its instances start at their first keyframe) and hands over to the screen once they've run.
  const intro = introMs > 0 ? clone(base) : null
  const screen = base
  const atRest = (t: string) => (entryTargets.has(t) ? restVariant.get(t)! : startVariant.get(t)!)
  componentize(screen, ['s0'], atRest)
  // whole-page states: a frame each, to the right of the screen, named after the click that leads there
  const frames: N[] = []
  pageStates.forEach((st, k) => {
    const f = clone(st.walk!.file.document as N)
    each(f, (n) => { n.id = uid() })
    f.id = frameIdOf.get(st.id)!
    f.name = `${screenName} · ${stateLabel(st)}`
    shift(f, (k + 1) * (W + 200) - f.absoluteBoundingBox.x, -f.absoluteBoundingBox.y)
    componentize(f, [st.id], atRest)
    frames.push(f)
  })
  if (intro) {
    each(intro, (k) => { k.id = uid() })
    componentize(intro, ['s0'], (t) => startVariant.get(t)!)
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
  const deviceH = screenHeight(W)
  for (const f of [screen, ...frames, ...(intro ? [intro] : [])]) if (f.absoluteBoundingBox.height > deviceH + 1) f.overflowDirection = 'VERTICAL_SCROLLING'
  const start = intro || screen
  const canvas: N = {
    id: opts.pageId, name: `${W}`, type: 'CANVAS', backgroundColor: { r: 0.9, g: 0.9, b: 0.9, a: 1 },
    children: [screen, ...frames, ...(intro ? [intro] : []), ...overlays, ...sets],
    flowStartingPoints: [{ nodeId: start.id, name: screenName }],
    prototypeStartNodeID: start.id,
    prototypeDevice: { type: 'CUSTOM', size: { width: W, height: deviceH }, rotation: 'NONE' },
  }
  // the regions' variables (one string each, starting at the rest look's variant)
  const variables = [...regionOf.values()].map((r) => ({
    id: r.varId, name: r.name, key: r.varId, variableCollectionId: opts.collection, resolvedType: 'STRING',
    valuesByMode: { [opts.mode]: r.variants[0].name }, remote: false, scopes: ['ALL_SCOPES'], hiddenFromPublishing: false,
  }))
  return { canvas, components, componentSets, variables }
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
  const collection = 'VariableCollectionId:9000:0', mode = '9000:0'
  const variables: N[] = []
  const canvases = widths.map((cw, i) => {
    const b = buildWidth(cw, { title, uid, pageId: `0:${i + 1}`, collection, mode })
    Object.assign(components, b.components)
    Object.assign(componentSets, b.componentSets)
    variables.push(...b.variables)
    return b.canvas
  })
  // the prototype's state: the variables the regions' instances are bound to (Figma's local variables, embedded)
  const meta = variables.length ? {
    variableCollections: { [collection]: { id: collection, name: 'Prototype state', key: collection, modes: [{ modeId: mode, name: 'State' }], defaultModeId: mode, variableIds: variables.map((v) => v.id), remote: false, hiddenFromPublishing: false } },
    variables: Object.fromEntries(variables.map((v) => [v.id, v])),
  } : undefined
  return { name: title, document: { id: '0:0', name: 'Document', type: 'DOCUMENT', children: canvases }, components, componentSets, styles: {}, schemaVersion: 0, ...(meta ? { meta } : {}) }
}
