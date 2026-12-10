// ============================================================================
// lib/canvas/interact/build.ts — a captured page (lib/canvas/interact/capture.ts) as a Figma file (REST file JSON),
// the way a designer builds it (Ralph, 10 Dec 2026: "design + screens"):
//   - every screen of the page is a frame, side by side, the page at rest first (the prototype's start);
//   - a click goes from one frame to the other; on a screen, what it shows of the page at rest clicks as it does
//     at rest; a link opens its page;
//   - a slide deck: one frame per slide, its keys and clicks going from slide to slide.
// No components, variants, variables, hovers or animations: the file is the design, its screens and their links.
// ============================================================================
import type { CapturedDeck, CapturedWidth, DeckMove } from './capture'
import { PROTO_VERSION } from './version'
import { screenHeight } from './screen'
export { PROTO_VERSION }

type N = Record<string, any>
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
const navigate = (dest: string) => ({ type: 'NODE', destinationId: dest, navigation: 'NAVIGATE', transition: null, preserveScrollPosition: false })

/** A page and its screens: a frame each, side by side, the clicks between them. */
function buildScreens(title: string, cw: CapturedWidth, uid: () => string): N {
  const rest = cw.base.document.children[0].children[0] as N
  const walks = [{ id: 's0', name: title, doc: rest }, ...cw.screens.map((s) => ({ id: s.id, name: `${title} · ${s.label}`, doc: s.walk.file.document as N }))]
  const frameOf = new Map(walks.map((s) => [s.id, uid()]))
  let x = 0
  const frames = walks.map((s) => {
    const f = clone(s.doc), at = f.absoluteBoundingBox
    each(f, (k) => { k.id = uid() })
    f.id = frameOf.get(s.id)
    f.type = 'FRAME'
    f.name = s.name
    shift(f, x - at.x, -at.y)
    x += at.width + 200
    // its own clicks; and where it shows what the page at rest shows, the clicks of rest
    const own = cw.clicks.filter((c) => c.from === s.id)
    const fromRest = s.id === 's0' ? [] : cw.clicks.filter((c) => c.from === 's0' && !own.some((o) => o.target === c.target))
    for (const c of [...own, ...fromRest]) {
      const el = find(f, c.target)
      if (!el) continue
      const action = c.open ? { type: 'URL', url: c.open, openInNewTab: false } : c.to && c.to !== s.id && frameOf.has(c.to) ? navigate(frameOf.get(c.to)!) : null
      if (action) el.interactions = [...(el.interactions || []), { trigger: { type: 'ON_CLICK' }, actions: [action] }]
    }
    return f
  })
  const start = frameOf.get('s0')!
  return {
    name: title,
    document: { id: '0:0', name: 'Document', type: 'DOCUMENT', children: [{
      id: '0:1', name: String(cw.width), type: 'CANVAS', backgroundColor: { r: 0.9, g: 0.9, b: 0.9, a: 1 }, children: frames,
      flowStartingPoints: [{ nodeId: start, name: title }], prototypeStartNodeID: start,
      prototypeDevice: { type: 'CUSTOM', size: { width: cw.width, height: screenHeight(cw.width) }, rotation: 'NONE' },
    }] },
    components: {}, componentSets: {}, styles: {}, schemaVersion: 0,
  }
}

/** A slide deck as Figma keeps one: a frame per slide at the deck's size, side by side; on every slide the deck's
 *  keys (→ Space PageDown: next, ← PageUp: back, Home, End, 1–9) and a click go to the slide they name. */
function buildDeck(title: string, deck: CapturedDeck, uid: () => string): N {
  const ids = deck.slides.map(() => uid())
  // slides that share a morphing layer (the page's view-transition-name) go to each other with Smart animate
  const morphs = deck.slides.map((sl) => { const m = new Set<string>(); each(sl.walk.file.document as N, (n) => { if (n.pluginData?.oskar?.morph) m.add(n.pluginData.oskar.morph) }); return m })
  const n = ids.length
  let from = 0
  const go = (k: number) => {
    const to = Math.max(0, Math.min(n - 1, k))
    const shared = [...morphs[from]].some((m) => morphs[to].has(m))
    return { type: 'NODE', destinationId: ids[to], navigation: 'NAVIGATE', transition: shared ? smart(400, 'ease') : null, preserveScrollPosition: false }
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
  // the slides side by side, one frame each, as they stand once they have come in
  const frames = deck.slides.map((sl, i) => slideFrame(i, sl.walk, ids[i], `${String(i + 1).padStart(2, '0')} ${sl.label}`, i * (deck.width + 200), 0))
  return {
    name: title,
    document: { id: '0:0', name: 'Document', type: 'DOCUMENT', children: [{
      id: '0:1', name: 'Deck', type: 'CANVAS', backgroundColor: { r: 0.9, g: 0.9, b: 0.9, a: 1 }, children: frames,
      flowStartingPoints: [{ nodeId: ids[0], name: title }], prototypeStartNodeID: ids[0],
      prototypeDevice: { type: 'CUSTOM', size: { width: deck.width, height: deck.height }, rotation: 'NONE' },
    }] },
    components: {}, componentSets: {}, styles: {}, schemaVersion: 0,
  }
}

/** The captured page (one width: the desktop) as a Figma file: its slides, or its screens. */
export function buildPrototype(title: string, widths: CapturedWidth[]): N {
  let k = 0
  const uid = () => `9000:${++k}` // the walks' ids are <walk>:<n> with small walk numbers
  const cw = widths[0]
  return cw.deck ? buildDeck(title, cw.deck, uid) : buildScreens(title, cw, uid)
}
