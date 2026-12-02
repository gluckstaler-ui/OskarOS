// ============================================================================
// lib/canvas/interact/build.ts — a captured page (lib/canvas/interact/capture.ts) as a prototyped Figma file
// (REST file JSON), the way a designer builds it in Figma (WP-INTERACTIVE-PROTOTYPES):
//   - each width on its own canvas page with its own flow (its first screen is the starting point);
//   - every screen of the page is a frame, side by side; a click goes from one to the other (Ralph, 2 Dec 2026: "in
//     figma interactivities are delivered with frames and jumping from one frame to the next");
//   - what a click changes in a small part of a screen only is a component with a variant per look there;
//   - an element that behaves on its own (hover, an entry animation, an endless animation) is an interactive
//     component: one variant per state, Change to between them (with the CSS timing as Smart animate);
//   - a click that calls alert()/confirm() opens a modal overlay with the message; a link opens its page.
// Layers are matched across the captured states by their identity (pluginData.oskar.id): every screen
// names its layers alike, so Smart animate matches them.
// ============================================================================
import type { CapturedDeck, DeckMove } from './capture'
import type { CapturedAnimation, CapturedEdge, CapturedHover, CapturedState, CapturedWidth } from './capture'
import { layersOf, unpack } from './pack'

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
const CHILD_LAYOUT = ['layoutAlign', 'layoutGrow', 'layoutPositioning', 'layoutSizingHorizontal', 'layoutSizingVertical', 'constraints', 'gridColumnAnchorIndex', 'gridColumnSpan', 'gridRowAnchorIndex', 'gridRowSpan', 'gridChildHorizontalAlign', 'gridChildVerticalAlign'] as const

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

export interface BuiltPage { canvas: N; components: Record<string, N>; componentSets: Record<string, N>; variables: N[] }
export interface BuildOpts { title: string; uid: () => string; pageId: string; collection: string; mode: string; sound?: string; pageUrl?: string }

/** A part of a screen its clicks change on its own: a component with a variant per look, its instance bound to a variable. */
interface Region { id: string; ref: number; varId: string; name: string; slot: N; variants: { name: string; tree: N; states: string[] }[]; of: Map<string, string> }
/** A screen of the page: its frame, what its own states change in it, its place in the flow. */
interface Screen { id: string; frameId: string; label: string; index: Map<string, N>; states: CapturedState[]; regions: Map<string, Region>; parts: Region[]; modal?: string }

// a variant's name is its property value: no comma or '=' (they split "Prop=Value, Prop=Value"), no space at either end
const clean = (t: string) => t.replace(/[,=]/g, ' ').replace(/\s+/g, ' ').trim()

/** The outermost elements in which `b` differs from `a` (two looks of the same element, from the pack: the same entry is
 *  the same look). An element whose own paint, size, children or their places differ is one; else what differs inside it. */
function differing(a: N, b: N): string[] {
  if (!a._stale && !b._stale && a._ref !== undefined && a._ref === b._ref) return []
  const id = idOf(a)
  const own = (n: N) => JSON.stringify(n, (k, v) => (k === 'id' || k === 'children' || k === '_ref' || k === '_stale' ? undefined : k === 'absoluteBoundingBox' && v ? { w: Math.round(v.width * 2), h: Math.round(v.height * 2) } : v))
  const x: N[] = a.children || [], y: N[] = b.children || []
  const A = a.absoluteBoundingBox, B = b.absoluteBoundingBox
  const alike = own(a) === own(b) && x.length === y.length && x.every((c, i) => {
    const d = y[i], p = c.absoluteBoundingBox, q = d.absoluteBoundingBox
    if (idOf(c) !== idOf(d)) return false
    if (p && q && A && B && (Math.abs(p.x - A.x - (q.x - B.x)) > 0.6 || Math.abs(p.y - A.y - (q.y - B.y)) > 0.6)) return false
    return !!idOf(c) || c._ref === d._ref || own(c) === own(d) && (c.children || []).length === (d.children || []).length
  })
  if (!alike) return id ? [id] : ['']
  const out: string[] = []
  for (let i = 0; i < x.length; i++) {
    const r = differing(x[i], y[i])
    if (r.includes('')) return id ? [id] : ['']
    out.push(...r)
  }
  return out
}

/**
 * One width's captured page → its canvas page, as a designer lays a flow out in Figma: every screen of the page a
 * frame, side by side, and every click a way from one to another (the page's own timing as Smart animate). What
 * a click changes in a small part of a screen only (a status button, a star) is a component there. An element that
 * answers the pointer or moves on its own is an interactive component, shared by every screen it looks the same on.
 */
export function buildWidth(cw: CapturedWidth, opts: BuildOpts): BuiltPage {
  const { uid } = opts
  const W = cw.width
  const deviceH = screenHeight(W)
  const screenName = `${opts.title} · ${W}`
  /** a captured walk's tree, fresh: from the pack, or as it was walked */
  const treeOf = (doc: N): N => (cw.pack && doc.ref !== undefined ? unpack(cw.pack, doc as any) : clone(doc))
  const docOf = (w: { file: { document: unknown } }) => treeOf(w.file.document as N)
  const basePage = () => (cw.pack && cw.restAt ? unpack(cw.pack, cw.restAt) : clone((cw.base as any).document.children[0].children[0]) as N)

  // ── the screens, and what the states within each change of it ───────────────────────────────────────
  const stateOf = new Map(cw.states.map((st) => [st.id, st]))
  const screens = new Map<string, Screen>()
  const pageTree = (id: string): N => (id === 's0' ? basePage() : docOf(stateOf.get(id)!.walk!))
  const textIn = (n: N | undefined) => { let t = ''; if (n) each(n, (k) => { if (k.characters) t += k.characters + ' ' }); return clean(t).slice(0, 36).trim() }
  for (const st of cw.states) {
    if (st.screen !== st.id && st.id !== 's0') continue
    const index = new Map<string, N>()
    each(pageTree(st.id), (n) => { const id = idOf(n); if (id && !index.has(id)) index.set(id, n) })
    // named by the clicks that lead to it, read where they were clicked
    const label = st.path.map((t, k) => {
      const from = cw.states.find((x) => x.path.length === k && x.path.every((v, i) => v === st.path[i]))
      const at = screens.get(from?.screen || 's0')?.index.get(t) || screens.get('s0')?.index.get(t)
      const key = t.match(/\[([^\]]+)\]$/)?.[1]
      return [key, textIn(at)].filter(Boolean).join(' ') || t.split('/').pop()!
    }).filter((l, k, a) => a.indexOf(l) === k).join(' › ')
    screens.set(st.id, { id: st.id, frameId: uid(), label, index, states: [], regions: new Map(), parts: [], modal: st.modal })
  }
  for (const st of cw.states) if (st.id !== st.screen && screens.has(st.screen) && st.walk && st.roots) screens.get(st.screen)!.states.push(st)

  const variables: N[] = []
  const variable = (r: Region) => variables.push({ id: r.varId, name: r.name, key: r.varId, variableCollectionId: opts.collection, resolvedType: 'STRING', valuesByMode: { [opts.mode]: r.variants[0].name }, remote: false, scopes: ['ALL_SCOPES'], hiddenFromPublishing: false })
  // a changing part by its look: on every screen where it looks the same it is the same part, with one variable
  const regionAt = new Map<string, Region>()
  // a state that only changes something inside what another state shows (a tab of an opened lead) is a part inside that
  // one's variant, not another copy of the whole: opened state → the parts changing in it
  const insideOf = new Map<string, Map<string, Region>>()
  for (const F of screens.values()) {
    if (!F.states.length) continue
    const rootsOf = new Map<string, Map<string, N>>([[F.id, new Map()]])
    for (const st of F.states) rootsOf.set(st.id, new Map((docOf(st.walk!).children || []).filter((c: N) => idOf(c)).map((c: N) => [idOf(c)!, c])))
    const lookIn = (g: string, state: string): N | null => {
      for (const [id, sub] of rootsOf.get(state)!) {
        if (id === g) return sub
        if (g.startsWith(id + '/')) return find(sub, g)
      }
      const t = clone(F.index.get(g)!)
      for (const [id, sub] of rootsOf.get(state)!) {
        if (!id.startsWith(g + '/')) continue
        const swap = (n: N): boolean => { const kids: N[] = n.children || []; for (let i = 0; i < kids.length; i++) { if (idOf(kids[i]) === id) { kids[i] = clone(sub); n._stale = true; return true } if (swap(kids[i])) { n._stale = true; return true } } return false }
        swap(t)
      }
      return t
    }
    // which states live inside another one (the first state on the way to them), and what they change there
    const nested = new Map<string, { top: string; changed: string[] }>(), outside = new Set<string>()
    const lookMemo = new Map<string, N | null>()
    const lookOnce = (g: string, state: string) => { const k = g + '|' + state; if (!lookMemo.has(k)) lookMemo.set(k, lookIn(g, state)); return lookMemo.get(k)! }
    for (const st of F.states) {
      const depth = stateOf.get(F.id)!.path.length + 1
      const top = st.path.length > depth ? F.states.find((x) => x.path.length === depth && x.path.every((v, i) => v === st.path[i])) : undefined
      if (!top) continue
      const its = rootsOf.get(st.id)!, tops = rootsOf.get(top.id)!
      const changed: string[] = []
      let whole = [...tops.keys()].some((id) => ![...its.keys()].some((x) => x === id || id.startsWith(x + '/') || x.startsWith(id + '/'))) // something went back to rest
      for (const [id, sub] of its) {
        if (whole) break
        const was = lookOnce(id, top.id)
        if (!was) { whole = true; break }
        changed.push(...differing(was, sub))
      }
      if (whole || !changed.length || changed.some((c) => !c || tops.has(c))) continue
      const inside = (c: string) => [...tops.keys()].some((t) => c.startsWith(t + '/'))
      const out = changed.filter((c) => !inside(c))
      if (out.some((c) => !F.index.has(c))) continue
      const size = (id: string, state: string) => { const t = lookOnce(id, state); return t ? layersOf(t) : 0 }
      const within = changed.filter(inside)
      if (!within.length || within.reduce((a, c) => a + size(c, top.id), 0) > 0.6 * [...tops.values()].reduce((a, t) => a + layersOf(t), 0)) continue
      nested.set(st.id, { top: top.id, changed: within })
      for (const c of out) outside.add(c)
    }
    // an element a state changed on its own is a region, also inside another one
    const ids = [...new Set([...[...rootsOf].filter(([id]) => !nested.has(id)).flatMap(([, m]) => [...m.keys()]), ...outside])].filter((id) => F.index.has(id))
    /** a region's look without the regions inside it (they have variants of their own) */
    const ownLook = (tree: N, g: string, parts: string[] = ids) => {
      const t = clone(tree)
      const mask = (n: N) => { delete n._ref; delete n._stale; const kids: N[] = n.children || []; for (let i = 0; i < kids.length; i++) { const id = idOf(kids[i]); if (id && id !== g && parts.includes(id)) kids[i] = { name: id, absoluteBoundingBox: { x: 0, y: 0, width: 0, height: 0 } }; else mask(kids[i]) } }
      mask(t)
      return placedLook(t)
    }
    for (const g of ids) {
      const slotOf = F.index.get(g)!
      const r: Region = { id: g, ref: slotOf._ref, slot: slotOf.absoluteBoundingBox, varId: `VariableID:${uid()}`, name: `${F.label || 'Start'} / ${textIn(F.index.get(g)) || F.index.get(g)!.name} · ${W}`, variants: [], of: new Map() }
      const looks = new Map<string, Region['variants'][number]>()
      for (const id of [F.id, ...F.states.map((x) => x.id)]) {
        // a state inside another one shows that one's variant here (the first state on the way comes before it)
        const nest = nested.get(id)
        if (nest && rootsOf.get(nest.top)!.size && [...rootsOf.get(nest.top)!.keys()].some((x) => x === g || x.startsWith(g + '/') && !outside.has(g))) { const v = r.of.get(nest.top); if (v) { r.of.set(id, v); r.variants.find((x) => x.name === v)!.states.push(id) } continue }
        const tree = lookOnce(g, id)
        if (!tree) continue
        const l = ownLook(tree, g)
        let v = looks.get(l)
        if (!v) {
          const st = stateOf.get(id)!, t = st.path[st.path.length - 1]
          const label = id === F.id ? 'Rest' : textIn(F.index.get(t)) || clean((t || '').split('/').pop() || id)
          const used = new Set(r.variants.map((x) => x.name))
          let name = label
          for (let k = 2; used.has(name); k++) name = `${label} ${k}`
          v = { name, tree, states: [] }
          r.variants.push(v)
          looks.set(l, v)
        }
        v.states.push(id)
        r.of.set(id, v.name)
      }
      if (r.variants.length < 2) continue
      F.regions.set(g, r)
      if (!regionAt.has(g + '|' + r.ref)) regionAt.set(g + '|' + r.ref, r)
      variable(r)
    }
    // the parts inside an opened state
    for (const top of new Set([...nested.values()].map((n) => n.top))) {
      const own = [...nested].filter(([, n]) => n.top === top), parts = [...new Set(own.flatMap(([, n]) => n.changed))]
      const map = new Map<string, Region>()
      const openedBy = stateOf.get(top)!.path.at(-1)!, label = openedBy.match(/\[([^\]]+)\]$/)?.[1] || textIn(F.index.get(openedBy)) || 'Open'
      for (const g of parts) {
        const restLook = lookOnce(g, top)
        if (!restLook) continue
        const r: Region = { id: g, ref: restLook._ref, slot: restLook.absoluteBoundingBox, varId: `VariableID:${uid()}`, name: `${F.label || 'Start'} / ${label} / ${textIn(restLook) || restLook.name} · ${W}`, variants: [], of: new Map() }
        const looks = new Map<string, Region['variants'][number]>()
        for (const id of [top, ...own.map(([x]) => x)]) {
          const tree = lookOnce(g, id)
          if (!tree) continue
          const l = ownLook(tree, g, parts)
          let v = looks.get(l)
          if (!v) {
            const t = stateOf.get(id)!.path.at(-1) || ''
            const name0 = id === top ? 'Rest' : clean(t.match(/\[([^\]]+)\]$/)?.[1] || t.split('/').pop() || id), used = new Set(r.variants.map((x) => x.name))
            let name = name0
            for (let k = 2; used.has(name); k++) name = `${name0} ${k}`
            v = { name, tree, states: [] }
            r.variants.push(v)
            looks.set(l, v)
          }
          v.states.push(id)
          r.of.set(id, v.name)
        }
        if (r.variants.length < 2) continue
        map.set(g, r)
        F.parts.push(r)
        variable(r)
      }
      insideOf.set(top, map)
    }
  }

  /** The changing part element `n` is on screen F: its own, or one it shares with another screen. */
  const regionOf = (F: Screen, n: N, states: string[]): Region | undefined => {
    const id = idOf(n)
    if (!id) return undefined
    for (const s of states) { const r = insideOf.get(s)?.get(id); if (r) return r }
    return F.regions.get(id) || regionAt.get(id + '|' + n._ref)
  }

  // ── clicks ──────────────────────────────────────────────────────────────────────────────────────────
  const edgesFrom = new Map<string, Map<string, CapturedEdge>>()
  for (const e of cw.edges) { if (!edgesFrom.has(e.from)) edgesFrom.set(e.from, new Map()); edgesFrom.get(e.from)!.set(e.target, e) }
  const explored = new Map(cw.states.map((st) => [st.id, new Set(st.explored || [])]))
  const overlays: N[] = []
  const overlayFor = new Map<string, string>()
  const overlay = (kind: 'alert' | 'confirm', message: string): string => {
    const k = kind + '\u0000' + message
    if (!overlayFor.has(k)) { const f = alertFrame(kind, message, uid); overlays.push(f); overlayFor.set(k, f.id) }
    return overlayFor.get(k)!
  }
  // a link to another page of the session opens that page's own canvas copy
  const linkTo = (url: string) => {
    try { const u = new URL(url), p = opts.pageUrl ? new URL(opts.pageUrl) : null; return p && u.origin === p.origin && /\.html?$/i.test(u.pathname) ? `${u.origin}/canvas${u.pathname}` : url } catch { return url }
  }
  /** What a click on `target` does on screen F where its `states` show: go to the screen it leads to, change the parts
   *  of this one it changes, open what it calls. */
  const clicks = (F: Screen, target: string, states: string[]): N[] => {
    let e: CapturedEdge | undefined
    const inScreen = (x: CapturedEdge | undefined) => !!x?.to && stateOf.get(x.to)!.screen !== x.to
    // in a state of one of its parts: what that click changes there; anything else as on the screen itself
    // (a part as the screen itself shows it: what the click does on the screen, whatever other states show it so too)
    if (states.includes(F.id)) e = edgesFrom.get(F.id)?.get(target)
    if (!e) for (const s of states) if (s !== F.id && inScreen(edgesFrom.get(s)?.get(target))) { e = edgesFrom.get(s)!.get(target); break }
    if (!e) e = edgesFrom.get(F.id)?.get(target)
    if (!e) for (const s of states) if (s !== F.id && (e = edgesFrom.get(s)?.get(target))) break
    if (!e && !screens.get('s0')!.states.some((x) => states.includes(x.id))) {
      const rest = edgesFrom.get('s0')?.get(target)
      if (rest && F.id !== 's0' && (inScreen(rest) || rest.call)) e = rest // a part of the first screen, here as well
    }
    if (!e) return []
    const actions: N[] = []
    if (e.call?.alert != null) actions.push({ type: 'NODE', destinationId: overlay('alert', e.call.alert), navigation: 'OVERLAY', transition: null })
    else if (e.call?.confirm != null) actions.push({ type: 'NODE', destinationId: overlay('confirm', e.call.confirm), navigation: 'OVERLAY', transition: null })
    else if (e.call?.open) actions.push({ type: 'URL', url: linkTo(e.call.open), openInNewTab: false })
    const tr = e.transition ? smart(e.transition.duration, e.transition.easing) : null
    const to = e.to ? stateOf.get(e.to) : undefined
    if (to) {
      const G = screens.get(to.screen)!
      const here = G === F || e.shared || stateOf.get(e.from)!.screen === G.id // it changes parts of what shows
      const from = here && stateOf.get(e.from)!.screen === G.id ? e.from : G.id
      for (const r of [...G.regions.values(), ...G.parts]) {
        const want = r.of.get(to.id), had = r.of.get(from)
        if (want != null && want !== had) actions.push({ type: 'SET_VARIABLE', variableId: r.varId, variableValue: { type: 'STRING', resolvedType: 'STRING', value: want } })
      }
      if (!here) actions.push({ type: 'NODE', destinationId: G.frameId, navigation: 'NAVIGATE', transition: tr, preserveScrollPosition: true })
    }
    // Oskar's extension: the transition of variables that change variants
    return actions.length ? [{ trigger: { type: 'ON_CLICK' }, actions, ...(tr ? { transition: tr } : {}) }] : []
  }

  // ── component sets, below the screens ───────────────────────────────────────────────────────────────
  const PER_ROW = 10
  const order = [...screens.values()]
  const heightOf = (F: Screen) => [...F.index.values()][0]?.absoluteBoundingBox?.height || deviceH
  const rowH: number[] = []
  order.forEach((F, k) => { const r = Math.floor(k / PER_ROW); rowH[r] = Math.max(rowH[r] || 0, heightOf(F)) })
  const rowY = rowH.map((_, r) => rowH.slice(0, r).reduce((a, h) => a + h + 300, 0))
  const components: Record<string, N> = {}
  const componentSets: Record<string, N> = {}
  const sets: N[] = []
  let setY = rowY[rowY.length - 1] + rowH[rowH.length - 1] + 900
  /** A component set: one component per variant, each the size of its look. */
  const addSet = (name: string, variants: Variant[], slot: N) => {
    const setId = uid()
    const props = [...new Set(variants.flatMap((v) => Object.keys(v.props)))]
    const gap = 40
    let vx = 0, hMax = 0
    const kids: N[] = []
    for (const v of variants) {
      v.id = uid()
      const vname = props.map((p) => `${p}=${v.props[p] ?? ''}`).join(', ')
      const box = v.tree.absoluteBoundingBox || slot
      const w = Math.max(slot.width, box.width), h = Math.max(slot.height, box.height)
      const comp: N = { id: v.id, name: vname, type: 'COMPONENT', visible: true, absoluteBoundingBox: { x: vx, y: setY + gap, width: w, height: h }, fills: [], strokes: [], effects: [], clipsContent: false, children: [v.tree] }
      shift(v.tree, vx - slot.x, setY + gap - slot.y)
      kids.push(comp)
      components[v.id] = { key: v.id, name: vname, description: '', componentSetId: setId, __node: comp }
      vx += w + gap
      hMax = Math.max(hMax, h)
    }
    for (const v of variants) kids.find((k) => k.id === v.id)!.interactions = v.interactions.map((it) => ({ trigger: it.trigger, actions: [changeTo(it.__to.id, it.__transition)] }))
    sets.push({
      id: setId, name: `${name} · ${W}`, type: 'COMPONENT_SET', visible: true,
      absoluteBoundingBox: { x: 0, y: setY, width: vx, height: hMax + 2 * gap },
      fills: [], strokes: [{ type: 'SOLID', visible: true, opacity: 1, blendMode: 'NORMAL', color: { r: 0.59, g: 0.28, b: 1, a: 1 } }], strokeWeight: 1, effects: [], clipsContent: false,
      componentPropertyDefinitions: Object.fromEntries(props.map((p) => [p, { type: 'VARIANT', defaultValue: variants[0].props[p] ?? '', variantOptions: [...new Set(variants.map((v) => v.props[p] ?? ''))] }])),
      children: kids,
    })
    componentSets[setId] = { key: setId, name: `${name} · ${W}`, description: '' }
    setY += hMax + 2 * gap + 60
  }
  /** An instance of a component in place of the element `el`. */
  const instanceOf = (el: N, variantId: string): N => {
    const main = components[variantId].__node as N
    const inst: N = { id: uid(), name: el.name, type: 'INSTANCE', componentId: variantId, visible: true, children: clone(main.children), absoluteBoundingBox: clone(el.absoluteBoundingBox), fills: [], strokes: [], effects: [], clipsContent: false, pluginData: el.pluginData }
    for (const f of CHILD_LAYOUT) if (el[f] !== undefined) inst[f] = el[f]
    const mb = main.absoluteBoundingBox
    for (const c of inst.children) shift(c, el.absoluteBoundingBox.x - mb.x, el.absoluteBoundingBox.y - mb.y)
    each(inst, (k) => { if (k !== inst) k.id = `I${inst.id};${k.id}` })
    return inst
  }

  // ── what an element does on its own: its hover, its animation, its looks under a condition of the live data ──
  const hoverAt = new Map<string, CapturedHover>(), animAt = new Map<string, CapturedAnimation[]>()
  for (const h of cw.hovers) hoverAt.set(h.target + '|' + h.at?.ref, h)
  for (const a of cw.animations) { const k = a.target + '|' + a.at?.ref; animAt.set(k, [...(animAt.get(k) || []), a]) }
  // an item as the page draws it in another list (a lead card in its stage's colours), a field with the focus: variants
  // the player's live data picks — pluginData oskar.looks {in: {<list>: <variant>}, focus: <variant>}
  const looksOf = new Map<string, { in: Record<string, string>; focus?: string }>()
  const lookTrees = new Map<string, { name: string; tree: () => N }[]>()
  if (cw.data) {
    const add = (g: string, name: string, tree: () => N) => {
      const list = lookTrees.get(g) || (lookTrees.set(g, []), lookTrees.get(g)!)
      let nm = name
      for (let k = 2; list.some((l) => l.name === nm); k++) nm = `${name} ${k}`
      list.push({ name: nm, tree })
      return nm
    }
    const listName = (l: string, k: number) => l.match(/\[([^\]]+)\]/g)?.pop()?.slice(1, -1) || `list ${k + 1}`
    for (const [item, byList] of Object.entries(cw.data.drag.looks || {})) for (const [list, lk] of Object.entries(byList)) {
      const name = add(item, `In ${listName(list, cw.data.drag.zones.findIndex((z) => z.list === list))}`, () => {
        // walked where it was dropped: its layers named as where it stands at rest (fields are found by path)
        const t = docOf(lk.walk)
        each(t, (n) => { const id = idOf(n); if (id && id.startsWith(lk.at)) n.pluginData.oskar.id = item + id.slice(lk.at.length) })
        return t
      })
      const m = looksOf.get(item) || { in: {} }
      m.in[list] = name
      looksOf.set(item, m)
    }
    for (const i of cw.data.inputs) if (i.focus) looksOf.set(i.el, { ...(looksOf.get(i.el) || { in: {} }), focus: add(i.el, 'Focus', () => docOf(i.focus!)) })
  }
  const restRef = new Map<string, number>()
  for (const [id, n] of screens.get('s0')!.index) restRef.set(id, n._ref)

  interface Built { start: string; rest: string; entry: boolean }
  const builtFor = new Map<string, Built | null>()
  let introMs = 0 // the page's own entries' end: the Intro hands over to the first screen then
  const behaves = (id: string, ref: number) => hoverAt.has(id + '|' + ref) || animAt.has(id + '|' + ref) || (lookTrees.has(id) && restRef.get(id) === ref)
  /** What the inside of an element does on a screen: elements that do it alike share a component. */
  /** behind a panel that covers the window: there to be seen, nothing there can be clicked or pointed at */
  const hidden = (F: Screen, n: N) => { const id = idOf(n); return !!F.modal && !!id && id !== F.modal && !id.startsWith(F.modal + '/') && !F.modal.startsWith(id + '/') }
  const doesInside = (F: Screen, n: N, states: string[]) => {
    const out: string[] = []
    for (const c of n.children || []) each(c, (k) => { const id = idOf(k); if (!id) return; if (hidden(F, k)) return; const r = regionOf(F, k, states); if (r) out.push(r.varId); const ix = clicks(F, id, states); if (ix.length) out.push(id + JSON.stringify(ix)) })
    return out.join('\u0001')
  }
  /** The interactive component of element `el` (as it looks) on screen F. */
  const behaviourOf = (F: Screen, el: N, states: string[]): Built | null => {
    const id = idOf(el)!, at = id + '|' + el._ref
    const key = at + '\u0002' + doesInside(F, el, states)
    if (builtFor.has(key)) return builtFor.get(key)!
    builtFor.set(key, null) // while it's being built, the element itself is drawn plain inside it
    const slot = el.absoluteBoundingBox
    /** a captured look of the element, where the element stands here */
    const placed = (t: N, from?: { x: number; y: number }) => {
      const o = from || t.absoluteBoundingBox
      shift(t, slot.x - o.x, slot.y - o.y)
      each(t, (k) => { k.id = uid() })
      wire(F, t, states)
      return t
    }
    const rest = () => placed(clone(el), slot)
    const hover = hoverAt.get(at), anims = (animAt.get(at) || []).filter((a) => a.snapshots.length >= 2)
    const hoverV = (props: Record<string, string>): Variant => ({ props: { ...props, State: 'Hover' }, tree: placed(docOf(hover!.walk), hover!.at), interactions: [] })
    const hoverTr = hover?.transition ? smart(hover.transition.duration, hover.transition.easing) : null
    const entry = anims.find((a) => a.timing.iterations != null), loop = anims.find((a) => a.timing.iterations == null)
    const variants: Variant[] = []
    let start = 0, restAt = 0
    if (entry) {
      // an entry animation: it starts at its first keyframe and runs once, after its delay
      const fromV: Variant = { props: { Enter: 'From', State: 'Default' }, tree: placed(docOf(entry.snapshots[0].walk), entry.at), interactions: [] }
      const toV: Variant = { props: { Enter: 'To', State: 'Default' }, tree: rest(), interactions: [] }
      variants.push(fromV, toV)
      restAt = 1
      if (F.id === 's0') introMs = Math.max(introMs, entry.timing.delay + entry.timing.duration)
      const ease = entry.keyframes[0]?.easing !== 'linear' ? entry.keyframes[0]?.easing : entry.timing.easing
      fromV.interactions.push({ trigger: afterDelay(entry.timing.delay), actions: [], __to: toV, __transition: smart(entry.timing.duration, ease) })
      if (hover) { const hv = hoverV({ Enter: 'To' }); variants.push(hv); toV.interactions.push({ trigger: { type: 'ON_HOVER' }, actions: [], __to: hv, __transition: hoverTr }) }
    } else if (loop) {
      // an endless animation: one variant per distinct keyframe state, each holding as long as the keyframes do, then
      // Smart animate to the next (the wrap from the last keyframe back is a jump)
      const D = loop.timing.duration
      const seq = loop.snapshots.map((sn, i) => ({ offset: sn.offset, easing: loop.keyframes[i]?.easing || loop.timing.easing, look: JSON.stringify(sn.walk.file.document), sn, v: null as Variant | null }))
      const states_: { look: string; v: Variant }[] = []
      for (const f of seq) {
        let k = states_.find((x) => x.look === f.look)
        if (!k) { k = { look: f.look, v: { props: { Frame: String(states_.length + 1) }, tree: placed(docOf(f.sn.walk), loop.at), interactions: [] } }; states_.push(k) }
        f.v = k.v
      }
      if (states_.length >= 2) {
        let hold = 0
        for (let i = 0; i < seq.length; i++) {
          const a = seq[i], next = seq[(i + 1) % seq.length]
          const span = i + 1 < seq.length ? (next.offset - a.offset) * D : 0
          if (next.v === a.v) { hold += span; continue }
          a.v!.interactions.push({ trigger: afterDelay(hold), actions: [], __to: next.v, __transition: i + 1 < seq.length ? smart(span, a.easing) : null })
          hold = 0
        }
        variants.push(...states_.map((x) => x.v))
      }
    } else {
      const dv: Variant = { props: { State: 'Default' }, tree: rest(), interactions: [] }
      variants.push(dv)
      if (hover) { const hv = hoverV({}); variants.push(hv); dv.interactions.push({ trigger: { type: 'ON_HOVER' }, actions: [], __to: hv, __transition: hoverTr }) }
      if (restRef.get(id) === el._ref) for (const l of lookTrees.get(id) || []) variants.push({ props: { State: l.name }, tree: placed(l.tree()), interactions: [] })
    }
    if (variants.length < 2) return null
    addSet(textIn(el) || el.name || 'Component', variants, slot)
    const b = { start: variants[start].id!, rest: variants[restAt].id!, entry: !!entry }
    builtFor.set(key, b)
    return b
  }
  const setFor = new Map<string, string>(), building = new Set<string>()
  /** The component set of a changing part as screen F has it (screens where everything inside does the same share it):
   *  its first variant's component, or nothing while it is being built (it doesn't hold itself). */
  const setOf = (F: Screen, r: Region): string | undefined => {
    if (building.has(r.varId)) return undefined
    // a part another screen changes, shared because it looks the same here: as it first looks, it does what this screen does
    const borrowed = F.regions.get(r.id) !== r && !F.parts.includes(r)
    const statesOf = (v: Region['variants'][number]) => (borrowed && v === r.variants[0] ? [F.id, ...v.states] : v.states)
    const key = r.varId + '\u0002' + r.variants.map((v) => doesInside(F, { children: [v.tree] }, statesOf(v))).join('\u0003')
    if (setFor.has(key)) return setFor.get(key)
    building.add(r.varId)
    const variants: Variant[] = r.variants.map((v) => {
      const t = clone(v.tree)
      each(t, (n) => { n.id = uid() })
      const box = { children: [t] } as N // the part's own element too: what it does, and its click
      wire(F, box, statesOf(v))
      return { props: { State: v.name }, tree: box.children[0], interactions: [] }
    })
    building.delete(r.varId)
    addSet(r.name.replace(/ · \d+$/, ''), variants, r.slot)
    setFor.set(key, variants[0].id!)
    return variants[0].id!
  }
  /** Everything inside `root` as screen F has it where its `states` show: the parts that change as their region's instance,
   *  elements that behave as their component's, clicks wired. `play`: entries run from their start. */
  const wire = (F: Screen, root: N, states: string[], play?: (id: string) => boolean) => {
    const visit = (n: N, isRoot: boolean) => {
      const kids: N[] = n.children || []
      for (let i = 0; i < kids.length; i++) {
        const k = kids[i], id = idOf(k)
        if (hidden(F, k)) continue
        const r = regionOf(F, k, states), set = r && setOf(F, r)
        if (r && set) {
          const inst = instanceOf(k, set)
          inst.boundVariables = { componentProperties: { State: { type: 'VARIABLE_ALIAS', id: r.varId } } }
          kids[i] = inst
          continue
        }
        const b = id && behaves(id, k._ref) ? behaviourOf(F, k, states) : null
        if (b) {
          const inst = instanceOf(k, b.entry && !(play ? play(id!) : F.id !== 's0' && !restRef.has(id!)) ? b.rest : b.start)
          const ix = clicks(F, id!, states)
          if (ix.length) inst.interactions = ix
          kids[i] = inst
        } else visit(k, false)
      }
      const own = idOf(n)
      if (own && !isRoot) { const ix = clicks(F, own, states); if (ix.length) n.interactions = [...(n.interactions || []), ...ix] }
    }
    visit(root, true)
  }

  // ── the frames ──────────────────────────────────────────────────────────────────────────────────────
  const frames: N[] = []
  order.forEach((F, k) => {
    const f = pageTree(F.id)
    each(f, (n) => { n.id = uid() })
    f.id = F.frameId
    f.name = F.label ? `${screenName} · ${F.label}` : screenName
    wire(F, f, [F.id])
    shift(f, (k % PER_ROW) * (W + 200) - f.absoluteBoundingBox.x, rowY[Math.floor(k / PER_ROW)] - f.absoluteBoundingBox.y)
    frames.push(f)
  })
  const screen = frames[0]
  // when the page animates in, an Intro frame plays the entries and hands over to the first screen once they've run
  let intro: N | null = null
  if (introMs > 0) {
    const F = screens.get('s0')!
    intro = pageTree('s0')
    each(intro, (n) => { n.id = uid() })
    intro.name = `${screenName} · Intro`
    wire(F, intro, ['s0'], () => true)
    shift(intro, -(W + 200) - intro.absoluteBoundingBox.x, -intro.absoluteBoundingBox.y)
    intro.interactions = [{ trigger: afterDelay(introMs + 50), actions: [{ type: 'NODE', destinationId: screen.id, navigation: 'NAVIGATE', transition: null, preserveScrollPosition: false }] }]
  }
  // timelines (a click that sets the page going in time — a cinematic): a frame per beat, each handing over to the next
  // once its time is up — with Smart animate over the beat's real duration where something moved in between, as a cut
  // where the page only changed. The first beat carries the soundtrack (oskar.sound, the player plays it).
  for (const tl of cw.timelines || []) {
    const ids = tl.beats.map(() => uid())
    const y0 = rowY[rowY.length - 1] + rowH[rowH.length - 1] + 400
    tl.beats.forEach((b, k) => {
      const f = docOf(b.walk)
      each(f, (n) => { n.id = uid() })
      f.id = ids[k]
      f.name = `${screenName} · ${(b.at / 1000).toFixed(2)} s`
      shift(f, k * (W + 200) - f.absoluteBoundingBox.x, y0 - f.absoluteBoundingBox.y)
      const next = tl.beats[k + 1]
      if (next) {
        const gap = Math.max(1, next.at - b.at), motion = next.moving || b.moving
        f.interactions = [{ trigger: afterDelay(motion ? 1 : gap), actions: [{ type: 'NODE', destinationId: ids[k + 1], navigation: 'NAVIGATE', transition: motion ? smart(gap, 'linear') : null, preserveScrollPosition: false }] }]
      }
      if (k === 0 && opts.sound) f.pluginData = { ...(f.pluginData || {}), oskar: { ...(f.pluginData?.oskar || {}), sound: opts.sound } }
      frames.push(f)
    })
    // the trigger works from the first moment: on the screen and on the Intro that plays its entries
    for (const f of [screen, ...(intro ? [intro] : [])]) {
      const trig = find(f, tl.trigger)
      if (trig && ids.length) trig.interactions = [...(trig.interactions || []), { trigger: { type: 'ON_CLICK' }, actions: [{ type: 'NODE', destinationId: ids[0], navigation: 'NAVIGATE', transition: null, preserveScrollPosition: false }] }]
    }
  }

  // ── live data, for the player (Oskar's patch) to keep live on whatever screen shows: what can be dragged into which
  // list, numbers that count or sum lists, text fields and the items they filter — pluginData.oskar.*, lists and fields
  // by the walk's identities (oskar.id)
  const data = cw.data
  if (data) {
    const items = new Set(data.drag.items)
    const zoneList = new Map(data.drag.zones.map((z) => [z.zone, z.list]))
    const computedAt = new Map<string, N[]>()
    for (const c of data.computed) computedAt.set(c.el, [...(computedAt.get(c.el) || []), c])
    const emptyOf = new Map((data.empty || []).map((e) => [e.list, e]))
    const inputAt = new Map(data.inputs.map((i) => [i.el, i]))
    const filterOf = new Map<string, { input: string; text: string }>()
    for (const i of data.inputs) for (const [item, text] of Object.entries(i.filters?.items || {})) filterOf.set(item, { input: i.el, text })
    const rgb = (c: string) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const [r, g, b, a = '1'] = m[1].split(/[ ,/]+/).filter(Boolean); return { r: +r / 255, g: +g / 255, b: +b / 255, a: +a } }
    const mark = (n: N, k: string, v: string) => { n.pluginData = { ...(n.pluginData || {}), oskar: { ...(n.pluginData?.oskar || {}), [k]: v } } }
    const texts = (n: N) => (n.children || []).filter((c: N) => c.type === 'TEXT')
    for (const root of [...frames, ...(intro ? [intro] : []), ...sets]) each(root, (n) => {
      const id = idOf(n)
      if (!id) return
      if (items.has(id)) mark(n, 'drag', String(data.drag.rank?.[id] ?? ''))
      if (zoneList.has(id)) mark(n, 'dropList', zoneList.get(id)!)
      const f = filterOf.get(id)
      if (f) mark(n, 'filter', JSON.stringify(f))
      // the element's texts are one layer, or one each; a layer may hold several numbers ("3/20 leads")
      const layers = texts(n), one = layers.length === 1, perLayer = new Map<N, N[]>()
      for (const c of computedAt.get(id) || []) {
        const t = layers[Math.min(c.text, layers.length - 1)]
        if (t) perLayer.set(t, [...(perLayer.get(t) || []), { kind: c.kind, lists: c.lists, field: c.field, sep: c.format.sep, shown: !!c.shown, nth: one ? c.nth || 0 : 0, ...(c.words ? { one: c.words[0], many: c.words[1] } : {}) }])
      }
      for (const [t, specs] of perLayer) mark(t, 'computed', JSON.stringify(specs))
      const none = emptyOf.get(id)
      if (none && n.type === 'FRAME' && !(n.children || []).some((c: N) => c.pluginData?.oskar?.empty)) {
        const e = docOf(none.walk), b = n.absoluteBoundingBox
        each(e, (k) => { k.id = uid() })
        shift(e, b.x + none.x - e.absoluteBoundingBox.x, b.y + none.y - e.absoluteBoundingBox.y)
        e.visible = false
        mark(e, 'empty', '1')
        ;(n.children ||= []).push(e)
      }
      if (looksOf.has(id)) mark(n, 'looks', JSON.stringify(looksOf.get(id)))
      const inp = inputAt.get(id)
      if (inp) { const t = texts(n)[0]; if (t) mark(t, 'input', JSON.stringify({ key: inp.el, placeholder: inp.placeholder, color: rgb(inp.color) })) }
    })
  }

  // overlays between the screens and the components
  let ox = 0
  const oy = rowY[rowY.length - 1] + rowH[rowH.length - 1] + 300
  for (const o of overlays) { shift(o, ox - o.absoluteBoundingBox.x, oy - o.absoluteBoundingBox.y); ox += o.absoluteBoundingBox.width + 80 }
  for (const c of Object.values(components)) delete c.__node
  // a screen taller than the window scrolls, as the page does
  for (const f of [...frames, ...(intro ? [intro] : [])]) if (f.absoluteBoundingBox.height > deviceH + 1) f.overflowDirection = 'VERTICAL_SCROLLING'
  const start = intro || screen
  const canvas: N = {
    id: opts.pageId, name: `${W}`, type: 'CANVAS', backgroundColor: { r: 0.9, g: 0.9, b: 0.9, a: 1 },
    children: [...frames, ...(intro ? [intro] : []), ...overlays, ...sets],
    flowStartingPoints: [{ nodeId: start.id, name: screenName }],
    prototypeStartNodeID: start.id,
    prototypeDevice: { type: 'CUSTOM', size: { width: W, height: deviceH }, rotation: 'NONE' },
  }
  each(canvas, (n) => { delete n._ref; delete n._stale })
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
/** A slide deck as Figma keeps one: a frame per slide at the deck's size, side by side; on every slide the deck's
 *  keys (→ Space PageDown: next, ← PageUp: back, Home, End, 1–9) and a click go to the slide they name. */
function buildDeck(title: string, deck: CapturedDeck, uid: () => string): N {
  const ids = deck.slides.map(() => uid())
  // where a slide is entered: its first moment, or itself
  const firsts = deck.slides.map((sl, i) => (sl.beats?.length ? uid() : ids[i]))
  // slides that share a morphing layer (the page's view-transition-name) go to each other with Smart animate
  const morphs = deck.slides.map((sl) => { const m = new Set<string>(); each(sl.walk.file.document as N, (n) => { if (n.pluginData?.oskar?.morph) m.add(n.pluginData.oskar.morph) }); return m })
  const n = ids.length
  let from = 0
  const go = (k: number) => {
    const to = Math.max(0, Math.min(n - 1, k))
    const shared = [...morphs[from]].some((m) => morphs[to].has(m))
    // (back to a slide: it comes in again, as on the page)
    return { type: 'NODE', destinationId: firsts[to], navigation: 'NAVIGATE', transition: shared ? smart(400, 'ease') : null, preserveScrollPosition: false }
  }
  /** where a move leads from slide i; nowhere at the ends of the deck */
  const target = (m: DeckMove, i: number): number | null => { const k = 'by' in m ? i + m.by : m.to < 0 ? n - 1 : m.to; return k === i || k < 0 || k >= n ? null : k }
  const CODE: Record<string, number> = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, ' ': 32, PageUp: 33, PageDown: 34, End: 35, Home: 36, Enter: 13, Backspace: 8 }
  const codeOf = (key: string) => CODE[key] ?? key.toUpperCase().charCodeAt(0)
  // a deck measured before its own ways were: the usual ones
  const keys: { key: string; move: DeckMove }[] = deck.keys?.length ? deck.keys : [['ArrowRight', 1], [' ', 1], ['PageDown', 1], ['ArrowLeft', -1], ['PageUp', -1]].map(([key, by]) => ({ key: key as string, move: { by: by as number } }))
  // a deck whose slides do nothing when clicked goes on at a click, as a presentation does
  const zones = deck.zones?.length ? deck.zones : [{ from: 0, to: 1, move: { by: 1 } as DeckMove }]
  /** Slide i as it looks in `walk`, at (x, y): its frame, the page's furniture over it, its ways on. */
  const slideFrame = (i: number, walk: CapturedDeck['slides'][number]['walk'], id: string, name: string, x: number, y: number): N => {
    from = i
    const sl = deck.slides[i], f = clone(walk.file.document as N), at = f.absoluteBoundingBox
    const over = (sl.over || []).map((w) => clone(w.file.document as N))
    for (const o of over) if (o.absoluteBoundingBox) { shift(o, x - at.x, y - at.y); o.layoutPositioning = 'ABSOLUTE' }
    each(f, (k) => { k.id = uid() })
    for (const o of over) each(o, (k) => { k.id = uid() })
    f.id = id
    f.type = 'FRAME'
    f.name = name
    shift(f, x - at.x, y - at.y)
    f.absoluteBoundingBox = { x, y, width: deck.width, height: deck.height }
    // a slide is as tall as the deck, whatever it holds
    if (f.layoutMode) { f.primaryAxisSizingMode = 'FIXED'; f.counterAxisSizingMode = 'FIXED'; delete f.layoutSizingVertical; delete f.layoutSizingHorizontal }
    f.clipsContent = true
    f.visible = true
    f.opacity = 1
    const ix: N[] = []
    // a key that leads nowhere from here (on from the last slide) stays here, as on the page: without an answer of the
    // slide's own, the player's arrow keys go through the file's frames
    const stay = { type: 'NODE', destinationId: ids[i], navigation: 'NAVIGATE', transition: null, preserveScrollPosition: false }
    for (const k of keys) { const to = target(k.move, i); ix.push({ trigger: { type: 'ON_KEY_DOWN', device: 'KEYBOARD', keyCodes: [codeOf(k.key)] }, actions: [to == null ? stay : go(to)] }) }
    const click = (m: DeckMove) => { const to = target(m, i); return to == null ? null : { trigger: { type: 'ON_CLICK' }, actions: [go(to)] } }
    const everywhere = zones.length === 1 && zones[0].from <= 0 && zones[0].to >= 1, whole = everywhere ? click(zones[0].move) : null
    if (whole) ix.push(whole)
    f.interactions = ix
    const areas: N[] = everywhere ? [] : zones.flatMap((z) => {
      const c = click(z.move)
      return c ? [{ id: uid(), name: 'by' in z.move ? (z.move.by > 0 ? 'Click: next' : 'Click: back') : 'Click: go', type: 'RECTANGLE', visible: true, absoluteBoundingBox: { x: x + z.from * deck.width, y, width: (z.to - z.from) * deck.width, height: deck.height }, fills: [], strokes: [], effects: [], layoutPositioning: 'ABSOLUTE', interactions: [c] }] : []
    })
    // under the slide's content: a button on it is clicked first
    f.children = [...areas, ...(f.children || []), ...over]
    for (const b of deck.buttons || []) {
      if (b.slide != null && b.slide !== i) continue
      const el = find(f, b.id)
      if (!el) continue
      const it = b.open ? { trigger: { type: 'ON_CLICK' }, actions: [{ type: 'URL', url: b.open, openInNewTab: false }] } : b.move ? click(b.move) : null
      if (it) el.interactions = [it]
    }
    return f
  }
  // the slides side by side, as they stand; under each the moments of its entrance, which hand over to one another
  // (Smart animate while something moves, a cut where the page only changed) and then to the slide
  const frames = deck.slides.flatMap((sl, i) => {
    const x = i * (deck.width + 200), name = `${String(i + 1).padStart(2, '0')} ${sl.label}`
    const beats = sl.beats || [], bids = beats.map((_, k) => (k ? uid() : firsts[i]))
    const out = [slideFrame(i, sl.walk, ids[i], name, x, 0)]
    beats.forEach((b, k) => {
      const f = slideFrame(i, b.walk, bids[k], `${name} · ${(b.at / 1000).toFixed(2)} s`, x, (k + 1) * (deck.height + 200))
      const next = beats[k + 1], gap = Math.max(1, (next ? next.at : Math.max(sl.end || 0, b.at + 130)) - b.at)
      const motion = b.moving || !!next?.moving, wait = motion && gap <= 400 ? 1 : motion ? gap - 130 : gap
      f.interactions.push({ trigger: afterDelay(wait), actions: [{ type: 'NODE', destinationId: next ? bids[k + 1] : ids[i], navigation: 'NAVIGATE', transition: motion && next ? smart(Math.max(1, gap - wait), 'linear') : null, preserveScrollPosition: false }] })
      out.push(f)
    })
    return out
  })
  return {
    name: title,
    document: { id: '0:0', name: 'Document', type: 'DOCUMENT', children: [{
      id: '0:1', name: 'Deck', type: 'CANVAS', backgroundColor: { r: 0.9, g: 0.9, b: 0.9, a: 1 }, children: frames,
      flowStartingPoints: [{ nodeId: firsts[0], name: title }], prototypeStartNodeID: firsts[0],
      prototypeDevice: { type: 'CUSTOM', size: { width: deck.width, height: deck.height }, rotation: 'NONE' },
    }] },
    components: {}, componentSets: {}, styles: {}, schemaVersion: 0,
  }
}

export function buildPrototype(title: string, widths: CapturedWidth[], sound?: string, pageUrl?: string): N {
  const deck = widths.find((w) => w.deck)?.deck
  if (deck) { let k = 0; return buildDeck(title, deck, () => `9000:${++k}`) }
  let n = 0
  const uid = () => `9000:${++n}` // the walks' ids are <walk>:<n> with small walk numbers
  const components: Record<string, N> = {}
  const componentSets: Record<string, N> = {}
  const collection = 'VariableCollectionId:9000:0', mode = '9000:0'
  const variables: N[] = []
  const canvases = widths.map((cw, i) => {
    const b = buildWidth(cw, { title, uid, pageId: `0:${i + 1}`, collection, mode, sound, pageUrl })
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
