'use client'

/**
 * IMAGE › EDIT: the picture, as large as its card allows, its versions at the right edge, its layers in the library's card
 * (LayerPanel, put into `panel`). The third version (18 Dec 2026, evening), after two that nobody could use.
 *
 *   · What is a layer and what is still in the photo is told apart everywhere (after Ralph's picture desk prototype):
 *     green and "layer", teal, dashed and "in the photo". Every thing in the photo has a button that makes it a layer;
 *     a colour, a sentence, a move or a removal need none. What does need one (vector, eraser, Camera Raw) makes it first.
 *   · One thing is picked, in the picture or in the list. The field is where the thing is; with nothing picked it is
 *     below, for the whole picture. There are never two.
 *   · Every step runs when it is asked for: ↵, a click on a tile, letting go. What will happen shows at once (the cut-out
 *     at its new place, the hole closed, the new colour) until Nano Banana has made it real.
 *   · What is still in the photo moves in the scene (Nano Banana: contact, shadow, what stands before it). A layer moves as
 *     it is, at once; FIT IN does the same for it when it is asked for. Layers are made only when the button is pressed, all
 *     that are marked in one go (Ralph, 18 Dec 2026).
 *   · Sizes grow with the card (`--pe-u`): Ralph's window is 3887 px wide.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Feather, type FeatherName } from '@/components/Feather'
import { VersionSidebar } from '@/components/advanced/CanvasPreview'
import { EDITOR_STYLES } from '@/lib/image-presets'
import type { EditStep, Light } from '@/lib/layer-edits'
import type { LayerState, SourceImage } from '@/lib/types'
import { CameraRawOverlay } from '../CameraRawTool'
import { Colour } from './Colour'
import { EDITOR_CSS } from './css'
import { Explode, FRONT, type Turn } from './Explode'
import { around, blockOf, carried, clamp, contour, duplicated, grouped, isIn, leaves, middle, normal, ordered, pathOf, removed, resized, roots, seen, snapped, spun, ungrouped, within, type Guide, type Placed, type Point, type Rect } from './geometry'
import { LayerPanel, type Align } from './LayerPanel'
import { Menu, type MenuAt, type MenuItem } from './Menu'
import type { Cutout, Lines, Shape } from './select'
import { useEraser } from './useEraser'
import { usePicture, type Box, type Job, type Thing } from './usePicture'

type Tool = 'select' | 'brush' | 'erase' | 'frame' | 'shot' | 'light' | 'style'
const DOCK: { id: Tool; label: string; icon: FeatherName; tip: string }[] = [
  { id: 'brush', label: 'Brush', icon: 'edit-3', tip: 'Brush over any part to pick it (W)' },
  { id: 'frame', label: 'Crop', icon: 'crop', tip: 'Crop, or go on beyond the edges (C)' },
  { id: 'shot', label: 'Camera', icon: 'camera', tip: 'The same moment from another camera (S)' },
  { id: 'light', label: 'Light', icon: 'sun', tip: 'New light (L)' },
  { id: 'style', label: 'Style', icon: 'droplet', tip: 'Another look (Y)' },
]
const KEYS: Record<string, Tool> = { v: 'select', w: 'brush', e: 'erase', c: 'frame', s: 'shot', l: 'light', y: 'style' }
const SHOTS: [string, string, FeatherName, string][] = [
  ['overhead', 'From above', 'chevrons-down', 'Looking down from above'], ['low', 'From below', 'chevrons-up', 'Seen from below'], ['side', 'From the side', 'corner-right-down', 'Seen from the side'], ['back', 'From behind', 'repeat', 'Seen from behind'],
  ['left', 'Look left', 'arrow-left', 'Looking left'], ['right', 'Look right', 'arrow-right', 'Looking right'], ['up', 'Look up', 'arrow-up', 'Looking up'], ['down', 'Look down', 'arrow-down', 'Looking down'],
  ['in', 'Closer', 'zoom-in', 'Going closer'], ['out', 'Farther', 'zoom-out', 'Stepping back'], ['detail', 'Detail', 'search', 'Going very close'],
]
const LIGHTS: ({ name: string } & Light)[] = [
  { name: 'Cinematic', x: 22, y: 45, kelvin: 3200, power: 60, contrast: 70 },
  { name: 'Golden rim', x: 84, y: 24, kelvin: 2900, power: 82, contrast: 75 },
  { name: 'Tungsten', x: 26, y: 76, kelvin: 2400, power: 55, contrast: 78 },
  { name: 'Overhead', x: 50, y: 12, kelvin: 4200, power: 78, contrast: 85 },
  { name: 'Clean key', x: 76, y: 32, kelvin: 5600, power: 76, contrast: 62 },
  { name: 'Split noir', x: 92, y: 48, kelvin: 5000, power: 85, contrast: 92 },
  { name: 'Blue hour', x: 20, y: 26, kelvin: 6800, power: 55, contrast: 60 },
  { name: 'Moonlight', x: 78, y: 16, kelvin: 8200, power: 42, contrast: 82 },
]
const RATIOS: [string, number | null][] = [['Free', null], ['1:1', 1], ['4:5', 4 / 5], ['3:4', 3 / 4], ['2:3', 2 / 3], ['9:16', 9 / 16], ['4:3', 4 / 3], ['3:2', 3 / 2], ['16:9', 16 / 9], ['21:9', 21 / 9]]
const ZOOMS = [0.05, 0.1, 0.17, 0.25, 0.33, 0.5, 0.67, 1, 2, 3, 4, 8, 16]
/** Room around the picture for what floats over its card; `u`: how much larger everything is drawn. */
const roomIn = (w: number, h: number, u: number) => (w < 600 || h < 520 ? { left: 12, right: 12, top: 52, bottom: 112 } : { left: 20 * u, right: 20 * u, top: 56 * u, bottom: 122 * u })
const kelvin = (k: number) => (k < 2800 ? '#ff9a3c' : k < 3800 ? '#ffc26b' : k < 5000 ? '#ffe2b0' : k < 6200 ? '#ffffff' : k < 7500 ? '#bcd8ff' : '#8fb8ff')

/** Where a step happens: the thing or area, its outline, the layer it is in. */
interface Target { label?: string; box: Box; outline?: Lines; layer?: string; /** Its name in the selection worker, when its outline is known there. */ name?: string }
/** What a step will look like, until it is made: the hole closed, the cut-out at its new place or in its new colour. */
interface Ghost { job: number; gap?: Cutout | null; cut?: Cutout | null; from?: Rect; at?: Placed }
/** A thing in the hand: where it was, where it is. `hand`: selected with the brush. Pixels of the picture. */
interface Held { name?: string; label: string; /** A logo, lettering: lies flat on the picture. */ flat?: boolean; own?: boolean; hand?: boolean; layer?: string; kind?: Thing['kind']; from: Rect; at: Placed; lines?: Lines }
/** What is solid of a layer, small: for pointing at it, and its outline (0–1 of its box). */
interface Solid { w: number; h: number; a: Uint8Array; lines: Lines; full: boolean; /** The file's own size. */ own: { w: number; h: number } }
type Under = { layer: LayerState; thing?: Thing } | null
type Grab =
  | { do: 'pan'; x: number; y: number; cx: number; cy: number; moved: boolean }
  | { do: 'area' | 'maybe'; p: Point; thing?: Thing; layer?: LayerState; moved: boolean }
  | { do: 'layers'; how: string; p: Point; ids: string[]; box: Placed; twice?: string; moved: boolean; final?: (ls: LayerState[]) => LayerState[] }
  | { do: 'thing'; how: string; p: Point; at: Placed; moved: boolean }
  | { do: 'frame'; how: string; p: Point; box: Rect; moved: boolean }
  | { do: 'stroke'; pts: Point[]; less: boolean }
  | { do: 'erase'; back: boolean }
  | { do: 'light' }

export interface PictureEditorProps {
  sessionId: string
  filename: string
  /** The session's pictures, to add as a layer or to go by. */
  pictures: string[]
  /** Where the layers go: the library's card. */
  panel: HTMLElement | null
  /** Saved: the picture's name now (a flat picture becomes a layered one beside it). */
  onChanged: (picture: string) => void
  onAssets?: () => void
  /** More room for the picture: the chat steps aside. */
  wide?: boolean
  onWide?: () => void
}

export function PictureEditor({ sessionId, filename, pictures, panel, onChanged, onAssets, wide, onWide }: PictureEditorProps) {
  const pic = usePicture(sessionId, filename, onChanged)
  const { doc, layers, jobs, versions, current, selector } = pic
  const [tool, setTool] = useState<Tool>('select')
  const [picks, setPicks] = useState<string[]>([])
  const [held, setHeld] = useState<Held | null>(null)
  const [cut, setCut] = useState<(Cutout & { name: string }) | null>(null)
  const [gap, setGap] = useState<(Cutout & { name: string }) | null>(null)
  const [ghosts, setGhosts] = useState<Ghost[]>([])
  const [inside, setInside] = useState<string | null>(null)
  const [hover, setHover] = useState<{ layer?: string; thing?: Thing } | null>(null)
  const [draft, setDraft] = useState<LayerState[] | null>(null)
  const [guides, setGuides] = useState<Guide[]>([])
  const [busyHand, setBusyHand] = useState(false)
  const [say, setSay] = useState('')
  const [colour, setColour] = useState(false)
  const [whole, setWhole] = useState('')
  const [adding, setAdding] = useState(false)
  const [refs, setRefs] = useState<string[]>([])
  const [choose, setChoose] = useState<'reference' | 'layer' | { replace: string } | null>(null)
  const [space3, setSpace3] = useState(false), [depth, setDepth] = useState(80), [turn, setTurn] = useState<Turn>(FRONT)
  const [menu, setMenu] = useState<MenuAt | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [frame, setFrame] = useState<Rect | null>(null)
  const [ratio, setRatio] = useState<number | null>(null)
  const [light, setLight] = useState<Light>(LIGHTS[0])
  const [brush, setBrush] = useState({ size: 60, soft: 35, less: false, lasso: false })
  const [stroke, setStroke] = useState<Point[] | null>(null)
  const [area, setArea] = useState<Rect | null>(null)
  const [pointer, setPointer] = useState<Point | null>(null)
  const [before, setBefore] = useState(false)
  const [raw, setRaw] = useState<LayerState | null>(null)
  const [clock, setClock] = useState(0)
  const [space, setSpace] = useState(false)
  const [drop, setDrop] = useState(false)
  const areas = useRef(1), root = useRef<HTMLDivElement | null>(null), sayRef = useRef<HTMLTextAreaElement | null>(null), upload = useRef<HTMLInputElement | null>(null)

  const W = doc?.width || 0, H = doc?.height || 0, isLayered = !!doc?.layers.length
  const url = useCallback((f: string) => `/${sessionId}/${f}`, [sessionId])
  const all = draft || layers
  const shown = useMemo(() => all.map((l) => ({ l, ...seen(all, l) })).filter((x) => x.on && x.l.kind !== 'group'), [all])
  const placed = (l: LayerState): Placed => ({ left: l.left!, top: l.top!, width: l.width!, height: l.height!, angle: l.angle })
  const chosen = all.filter((l) => picks.includes(l.id!)), one = chosen.length === 1 ? chosen[0] : null
  /** The steps somebody waits for; what is painted behind a lifted thing is none. */
  const front = jobs.filter((j) => !j.behind)

  // another picture: nothing of the last one stays in the hand
  useEffect(() => { setPicks([]); setHeld(null); setInside(null); setHover(null); setDraft(null); setGhosts([]); setMarks([]); setSay(''); setWhole(''); setRefs([]); setTool('select'); setSpace3(false); setView({ zoom: null, cx: 0, cy: 0 }) }, [filename, sessionId])
  // what is gone can't be picked
  useEffect(() => {
    setPicks((p) => (p.every((id) => layers.some((l) => l.id === id)) ? p : p.filter((id) => layers.some((l) => l.id === id))))
    setHeld((h) => (h?.layer && layers.length && !layers.some((l) => l.id === h.layer) ? null : h))
  }, [layers])
  // (the cut-out belongs to its name: it may be there before this runs)
  useEffect(() => { setColour(false) }, [held?.name])
  useEffect(() => { setColour(false); setSay('') }, [picks])
  // made, or failed: the real picture is there
  useEffect(() => { setGhosts((g) => (g.every((x) => jobs.some((j) => j.id === x.job)) ? g : g.filter((x) => jobs.some((j) => j.id === x.job)))) }, [jobs])
  useEffect(() => { setFrame(tool === 'frame' && W ? { left: 0, top: 0, width: W, height: H } : null); setRatio(null); setHover(null); setStroke(null); if (tool !== 'select') setInside(null) }, [tool, W, H])
  useEffect(() => { if (!jobs.length) return; setClock(Date.now()); const t = setInterval(() => setClock(Date.now()), 1000); return () => clearInterval(t) }, [jobs.length])

  // ── the view: screen pixels per picture pixel, and the picture's point in the middle of the free room ──
  const stageRef = useRef<HTMLDivElement | null>(null)
  const [stage, setStage] = useState({ w: 0, h: 0, dpr: 1 })
  const [view, setView] = useState<{ zoom: number | null; cx: number; cy: number }>({ zoom: null, cx: 0, cy: 0 })
  const u = clamp(Math.min(stage.w / 1150, stage.h / 900), 1, 1.8)
  useEffect(() => { document.documentElement.style.setProperty('--pe-u', u.toFixed(3)) }, [u])
  const PAD = roomIn(stage.w, stage.h, u), room = { w: Math.max(80, stage.w - PAD.left - PAD.right), h: Math.max(80, stage.h - PAD.top - PAD.bottom) }, mid = { x: PAD.left + room.w / 2, y: PAD.top + room.h / 2 }
  const span = tool === 'frame' && frame ? { w: Math.max(W, frame.width) * 1.2, h: Math.max(H, frame.height) * 1.2 } : { w: W, h: H }
  const fit = W && stage.w ? Math.min((room.w * stage.dpr) / span.w, (room.h * stage.dpr) / span.h, stage.dpr) : 1
  const zoom = view.zoom ?? fit, z = zoom / stage.dpr
  const cx = view.zoom === null ? W / 2 : view.cx, cy = view.zoom === null ? H / 2 : view.cy, ox = mid.x - cx * z, oy = mid.y - cy * z
  const toPicture = (e: { clientX: number; clientY: number }): Point => { const r = stageRef.current!.getBoundingClientRect(); return { x: (e.clientX - r.left - ox) / z, y: (e.clientY - r.top - oy) / z } }
  const zoomTo = useCallback((next: number | null, x = mid.x, y = mid.y) => {
    if (next === null) { setView({ zoom: null, cx: 0, cy: 0 }); return }
    const n = clamp(next, 0.02, 16), nz = n / stage.dpr
    setView({ zoom: n, cx: (x - ox) / z - (x - mid.x) / nz, cy: (y - oy) / z - (y - mid.y) / nz })
  }, [stage.dpr, ox, oy, z, mid.x, mid.y])
  const step = (d: 1 | -1) => { const n = d > 0 ? ZOOMS.find((v) => v > zoom * 1.01) : [...ZOOMS].reverse().find((v) => v < zoom * 0.99); if (n) zoomTo(n) }
  const wheel = useRef<(e: WheelEvent) => void>(() => {})
  wheel.current = (e) => {
    if ((e.target as HTMLElement).closest('.pe-float')) return
    e.preventDefault()
    const r = stageRef.current!.getBoundingClientRect()
    if (e.ctrlKey || e.metaKey) zoomTo(zoom * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.003)), e.clientX - r.left, e.clientY - r.top)
    else if (view.zoom !== null) setView({ zoom, cx: cx + e.deltaX / z, cy: cy + e.deltaY / z })
  }
  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const on = (e: WheelEvent) => wheel.current(e), size = () => { setStage({ w: el.clientWidth, h: el.clientHeight, dpr: window.devicePixelRatio || 1 }) }
    el.addEventListener('wheel', on, { passive: false })
    size()
    const ro = new ResizeObserver(size)
    ro.observe(el)
    return () => { el.removeEventListener('wheel', on); ro.disconnect() }
  }, [])

  // ── what is solid where ──
  const solids = useRef(new Map<string, Solid>()), [, setKnown] = useState(0)
  const solidOf = (l: LayerState) => solids.current.get(`${l.file}|${l.mask || ''}`)
  const learn = useCallback(async (l: LayerState, img: HTMLImageElement) => {
    const key = `${l.file}|${l.mask || ''}`
    if (solids.current.has(key) || !img.naturalWidth) return
    const k = Math.min(1, 480 / Math.max(img.naturalWidth, img.naturalHeight)), w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k))
    const c = document.createElement('canvas'); c.width = w; c.height = h
    const ctx = c.getContext('2d', { willReadFrequently: true })!
    ctx.drawImage(img, 0, 0, w, h)
    if (l.mask) { const m = new Image(); m.src = url(l.mask); await m.decode().catch(() => {}); if (m.naturalWidth) { ctx.globalCompositeOperation = 'destination-in'; ctx.drawImage(m, 0, 0, w, h) } }
    const d = ctx.getImageData(0, 0, w, h).data, a = new Uint8Array(w * h)
    let n = 0
    for (let i = 0; i < a.length; i++) { a[i] = d[i * 4 + 3]; if (a[i] > 200) n++ }
    const full = n > a.length * 0.985
    solids.current.set(key, { w, h, a, full, own: { w: img.naturalWidth, h: img.naturalHeight }, lines: full ? [] : contour(a, w, h) })
    setKnown((v) => v + 1)
  }, [url])
  /** A layer that fills the picture: not picked by pointing at it, but what is in it is. */
  const isGround = (l: LayerState) => !l.angle && l.left! <= W * 0.01 && l.top! <= H * 0.01 && l.left! + l.width! >= W * 0.99 && l.top! + l.height! >= H * 0.99 && (solidOf(l)?.full ?? l === shown[0]?.l)
  const ground = [...shown].reverse().find((x) => isGround(x.l))?.l || null
  const look = pic.look
  useEffect(() => { if (ground && !ground.locked) look(ground) }, [ground?.id, ground?.file, ground?.locked, look]) // eslint-disable-line react-hooks/exhaustive-deps
  const insideLayer = all.find((l) => l.id === inside) || null
  useEffect(() => { if (insideLayer) look(insideLayer) }, [insideLayer?.file, inside, look]) // eslint-disable-line react-hooks/exhaustive-deps

  /** What is in a layer and not lifted out of it yet. */
  const inPhoto = (l: LayerState | null) => { const k = pic.thingsOf(l), up = l ? layers.filter((x) => x.hole?.in === l.id) : []; return up.length ? { ...k, things: k.things.filter((t) => !up.some((x) => { const b = box01(x.hole!); return x.name.toLowerCase() === t.label.toLowerCase() && b.every((v, i) => Math.abs(v - t.box[i]) < 0.03) })) } : k }
  const thingsAt = (l: LayerState, p: Point): Thing[] => {
    const x = p.x / W, y = p.y / H, size = (t: Thing) => (t.box[2] - t.box[0]) * (t.box[3] - t.box[1]), rank = (t: Thing) => (t.kind === 'part' ? 1 : t.kind === 'area' ? 2 : 0)
    return inPhoto(l).things.filter((t) => x >= t.box[0] && x <= t.box[2] && y >= t.box[1] && y <= t.box[3] && (!t.lines || holds(t.lines, x, y))).sort((a, b) => rank(a) - rank(b) || size(a) - size(b))
  }
  const under = (p: Point): Under => {
    if (!W || p.x < 0 || p.y < 0 || p.x > W || p.y > H) return null
    if (insideLayer) { const t = thingsAt(insideLayer, p)[0]; if (t) return { layer: insideLayer, thing: t } }
    for (const { l, locked } of [...shown].reverse()) {
      if (locked) continue
      if (isGround(l)) { const t = thingsAt(l, p)[0]; return { layer: l, thing: t } }
      const q = within({ ...placed(l), flipX: l.flipX, flipY: l.flipY }, p), s = solidOf(l)
      if (q.x < 0 || q.y < 0 || q.x >= 1 || q.y >= 1) continue
      if (!s || s.a[Math.floor(q.y * s.h) * s.w + Math.floor(q.x * s.w)] > 40) return { layer: l }
    }
    return null
  }

  // ── picking ──
  const pick = useCallback((ids: string[]) => { setPicks(ids); setHeld(null); setInside(null); setHover(null) }, [])
  const px = (b: Box): Rect => ({ left: b[0] * W, top: b[1] * H, width: (b[2] - b[0]) * W, height: (b[3] - b[1]) * H })
  const box01 = (r: Rect): Box => [r.left / W, r.top / H, (r.left + r.width) / W, (r.top + r.height) / H]
  /** What is held, for the pointer: a quick drag ends before the page has drawn itself again. */
  const heldRef = useRef<Held | null>(null)
  heldRef.current = held
  const hold = (t: Thing, l: LayerState | null) => {
    setPicks([]); setSay(''); setHover(null)
    heldRef.current = { name: t.name, label: t.label, kind: t.kind, layer: isLayered ? l?.id : undefined, from: px(t.box), at: px(t.box), lines: t.lines, flat: t.kind === 'graphic' }
    setHeld(heldRef.current)
  }
  const clear = () => { setPicks([]); setHeld(null); setInside(null); setSay('') }
  useEffect(() => { if (held && !held.hand) sayRef.current?.focus() }, [held?.name, held?.from.left]) // eslint-disable-line react-hooks/exhaustive-deps

  // its real outline was found while it is held
  const heldNow = held?.name && !held.lines && !held.own ? pic.thingsOf(layers.find((l) => l.id === held.layer) || ground).things.find((t) => t.name === held.name && t.lines) : undefined
  useEffect(() => { if (heldNow) setHeld((h) => { if (!h || h.name !== heldNow.name || h.lines) return h; const from = px(heldNow.box), still = h.at.left === h.from.left && h.at.top === h.from.top && h.at.width === h.from.width && !h.at.angle; return { ...h, lines: heldNow.lines, from, at: still ? from : h.at } }) }, [heldNow?.name]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── what the hand does to layers ──
  const names = (ids: string[]) => (ids.length === 1 ? layers.find((l) => l.id === ids[0])?.name || 'Layer' : `${ids.length} layers`)
  const tops = roots(layers, picks)
  const free = () => tops.filter((id) => { const l = layers.find((x) => x.id === id); return l && !seen(layers, l).locked })
  const doDuplicate = () => { if (!tops.length || !isLayered) return; const ids = tops, next = duplicated(layers, ids).ids; pic.arrange((ls) => duplicated(ls, ids).layers, `Duplicated: ${names(ids)}`, 0); setPicks(next) }
  const doDelete = () => {
    const ids = free()
    if (!ids.length || !isLayered) return
    if (!leaves(layers, layers.filter((l) => !blockOf(layers, ids).includes(l)).map((l) => l.id!)).length) { pic.setError('The last layer stays: a picture has at least one.'); return }
    pic.arrange((ls) => removed(ls, ids), `Deleted: ${names(ids)}`, 0); setPicks([])
  }
  const doGroup = () => { if (!tops.length || !isLayered) return; const ids = tops, g = grouped(layers, ids); if (!g) return; pic.arrange((ls) => grouped(ls, ids)?.layers || ls, `Grouped: ${names(ids)}`, 0); setPicks([g.id]); setRenaming(g.id) }
  const doUngroup = () => { if (one?.kind !== 'group') return; const id = one.id!, inIt = layers.filter((l) => l.parent === id).map((l) => l.id!); pic.arrange((ls) => ungrouped(ls, id), `Ungrouped: ${one.name}`, 0); setPicks(inIt) }
  const doMerge = () => {
    let ids = tops
    if (ids.length === 1 && one && one.kind !== 'group') { const row = layers.filter((l) => l.parent === one.parent), low = row[row.indexOf(layers.find((l) => l.id === one.id)!) - 1]; if (!low) return; ids = [low.id!, one.id!] }
    if (ids.length) void pic.run('Merging', { action: 'merge', layers: ids }).then((r) => { if (r?.touched) setPicks(r.touched) })
  }
  const doOrder = (to: 'up' | 'down' | 'top' | 'bottom') => { if (one && isLayered) { const id = one.id!; if (ordered(layers, id, to)) pic.arrange((ls) => ordered(ls, id, to) || ls, `${one.name} ${to === 'up' ? 'forward' : to === 'down' ? 'backward' : to === 'top' ? 'to the front' : 'to the back'}`, 250) } }
  const doFlip = (k: 'flipX' | 'flipY') => { const ids = leaves(layers, free()).map((l) => l.id!); if (ids.length) pic.arrange((ls) => ls.map((l) => (ids.includes(l.id!) ? { ...l, [k]: !l[k] || undefined, ...(l.angle ? { angle: -l.angle } : {}) } : l)), `${names(tops)} mirrored`, 200) }
  const at01 = (ids: string[]): Box | undefined => { const ls = leaves(layers, ids); return ls.length ? box01(around(ls.map(placed))) : undefined }
  /** Made to belong where it is now: contact, shadow, light, and what stands in front of it. Asked for, never by itself. */
  const doSeat = (l: LayerState) => { setMoved(null); void pic.run(`Fitting in the ${l.name.toLowerCase()}`, { action: 'fit', layer: l.id! }, { at: at01([l.id!]) }) }
  const [moved, setMoved] = useState<string | null>(null)
  const doVector = (l: LayerState) => void pic.run(`${l.name} into shapes`, { action: 'vector', layer: l.id! }, { at: at01([l.id!]) })
  const doRaw = (l: LayerState) => { pic.flush(); setRaw(l) }
  const doExport = (ids: string[]) => void pic.run('Saving to the library', { action: 'extract', layers: ids })

  // ── one thing, whether it has been lifted out of the photo already or not ──
  const the = (h: { label: string; own?: boolean }) => `the ${h.own ? 'selection' : h.label.toLowerCase()}`
  const heldOf = (t: Thing, l: LayerState | null): Held => ({ name: t.name, label: t.label, kind: t.kind, flat: t.kind === 'graphic', layer: isLayered ? l?.id : undefined, from: px(t.box), at: px(t.box), lines: t.lines })
  const targetOf = (h: Held): Target => ({ ...(h.own ? {} : { label: h.label }), box: box01(h.from), outline: h.lines, layer: h.layer, name: h.hand ? 'hand' : h.lines ? h.name : undefined })
  const cutStep = (h: Held) => ({ action: 'cut' as const, subject: h.own ? 'object' : h.label, box: box01(h.from), ...(h.layer ? { layer: h.layer } : {}) })
  /** Things onto layers at once, with their own pixels along their outlines. What is behind them is painted in the background
   *  (`heal`, below); until then a fill of this browser stands there. Null: an outline is missing. */
  const lift = async (hs: Held[]): Promise<LayerState[] | null> => {
    const from = layers.find((x) => x.id === hs[0].layer) || ground, key = (h: Held) => (h.hand ? 'hand' : h.lines && h.name) || ''
    if (!from || hs.some((h) => !key(h))) return null
    const got = await Promise.all(hs.map(async (h) => ({ mask: await selector.current?.mask(...sourceOf(key(h), from)).catch(() => null), gap: gap?.name === key(h) ? gap : await gapOf(key(h), from) })))
    if (got.some((g) => !g.mask)) return null
    const r = await pic.run(hs.length > 1 ? `Lifting out ${hs.length} things` : `Lifting out ${the(hs[0])}`, { action: 'lift', layer: isLayered ? from.id! : '1', at: hs.map((h) => box01(h.from)), things: hs.map((h, i) => ({ label: h.own ? 'Selection' : h.label, box: got[i].mask!.box, bytes: got[i].mask!.png.size, ...(h.flat ? { graphic: true } : {}) })), pixels: {} as never }, { at: box01(around(hs.map((h) => h.from))), pixels: new Blob(got.map((g) => g.mask!.png)) })
    if (!r?.touched) return []
    setGaps((m) => { const n = new Map(m); r.touched!.forEach((id, i) => { const g = got[i].gap; if (g) n.set(id, g) }); return n })
    return r.touched.map((id) => r.layers.find((x) => x.id === id)!)
  }
  /** As a layer of its own; then `then`. */
  const asLayer = async (h: Held | null, then?: (l: LayerState) => void): Promise<LayerState | null> => {
    if (!h) { if (one) then?.(one); return one }
    setHeld(null); setSay(''); setHover(null)
    let l = (await lift([h]))?.[0]
    // its outline is not there yet: Nano Banana finds it, which takes longer
    if (l === undefined) { const r = await pic.run(`Lifting out ${the(h)}`, cutStep(h), { at: box01(h.from) }); l = r?.layers.find((x) => x.id === r.touched?.[0]) }
    if (l) { setPicks([l.id!]); then?.(l) }
    return l || null
  }
  /** From the photo onto layers of their own, one or several in one step. */
  // (kept by what and where it is: the file below gets a new name whenever something behind a layer has been painted)
  type Mark = { label: string; box: Box }
  const [marks, setMarks] = useState<Mark[]>([])
  const same = (a: Mark, b: Mark) => a.label === b.label && a.box.every((v, i) => Math.abs(v - b.box[i]) < 0.03), isMarked = (t: Mark) => marks.some((m) => same(m, t))
  const mark = (ts: Mark[], on: boolean) => setMarks((m) => [...m.filter((x) => !ts.some((t) => same(x, t))), ...(on ? ts.map(({ label, box }) => ({ label, box })) : [])])
  const makeLayers = (l: LayerState) => {
    const t = inPhoto(l).things.filter(isMarked)
    if (!t.length) return
    setMarks([]); setHover(null); setHeld(null); setSay('')
    if (t.length === 1) { void asLayer(heldOf(t[0], l)); return }
    const ready = t.filter((x) => x.lines), rest = t.filter((x) => !x.lines)
    setPicks([])
    if (ready.length) void lift(ready.map((x) => heldOf(x, l)))
    if (rest.length) void pic.run(`Lifting out ${rest.length > 1 ? `${rest.length} things` : `the ${rest[0].label.toLowerCase()}`}`, { action: 'split', layer: isLayered ? l.id! : '1', things: rest.slice(0, 12).map((x) => ({ label: x.label, box: x.box })) }, { at: box01(around(rest.map((x) => px(x.box)))) })
  }
  // ── behind what was lifted: painted in the background, once ──
  const [gaps, setGaps] = useState(new Map<string, Cutout>()), [unpainted, setUnpainted] = useState(new Set<string>()), asked = useRef(new Set<string>())
  useEffect(() => {
    const open = layers.filter((l) => l.hole && !asked.current.has(l.hole.file))
    if (!open.length || !isLayered || jobs.some((j) => j.behind)) return
    for (const l of open) asked.current.add(l.hole!.file)
    const boxes = open.map((l) => box01(l.hole!))
    void pic.run(`Painting what is behind the ${open.map((l) => l.name.toLowerCase()).join(', ')}`, { action: 'heal', layers: open.map((l) => l.id!), at: boxes }, { at: box01(around(open.map((l) => l.hole!))), behind: true }).then((r) => { if (!r) setUnpainted((s) => new Set([...s, ...open.map((l) => l.hole!.file)])) })
  }, [layers, jobs]) // eslint-disable-line react-hooks/exhaustive-deps
  // opened again before that was done: the fill of this browser is made anew from the cut-out
  useEffect(() => {
    for (const l of layers.filter((x) => x.hole && !gaps.has(x.id!) && !adopted.current.has(x.hole.file))) {
      const from = layers.find((x) => x.id === l.hole!.in)
      if (!from || from.angle || from.flipX || from.flipY) continue
      adopted.current.add(l.hole!.file)
      const h = l.hole!, src = url(from.file), box = [(h.left - from.left!) / from.width!, (h.top - from.top!) / from.height!, (h.left + h.width - from.left!) / from.width!, (h.top + h.height - from.top!) / from.height!]
      void (async () => { if (await selector.current?.adopt(src, h.file, url(h.file), box)) { const g = await gapOf(h.file, from); if (g) setGaps((m) => new Map(m).set(l.id!, g)) } })().catch(() => {})
    }
  }, [layers]) // eslint-disable-line react-hooks/exhaustive-deps
  const adopted = useRef(new Set<string>())
  const paintBehind = (l: LayerState) => { asked.current.delete(l.hole!.file); setUnpainted((s) => new Set([...s].filter((f) => f !== l.hole!.file))); pic.arrange((ls) => [...ls], `${l.name}: painted behind`, 0) }
  /** Where a cut-out of a layer lies in the picture, 0–1. */
  const inPicture = (c: Cutout, l?: LayerState | null): Cutout => { const f = l && isLayered ? around([placed(l)]) : { left: 0, top: 0, width: W, height: H }; return { ...c, x: (f.left + c.x * f.width) / W, y: (f.top + c.y * f.height) / H, w: (c.w * f.width) / W, h: (c.h * f.height) / H } }
  const sourceOf = (name: string, l?: LayerState | null): [string, string | undefined] => (name === 'hand' ? [handUrl, undefined] : [url(isLayered && l ? l.file : pic.picture()), name])
  const liftOf = async (name: string, l?: LayerState | null) => { const c = await selector.current?.lift(...sourceOf(name, l)).catch(() => null); return c ? { ...inPicture(c, name === 'hand' ? null : l), name } : null }
  const gapOf = async (name: string, l?: LayerState | null) => {
    const size = (t: Thing) => (t.box[2] - t.box[0]) * (t.box[3] - t.box[1]), all3 = pic.thingsOf(l || ground).things, me = all3.find((t) => t.name === name)
    // the small things around are not copied into the hole
    const not = l && isLayered && !isGround(l) ? [] : all3.filter((t) => t.name !== name && !t.kind && (!me || size(t) < size(me) * 0.8)).map((t) => t.box)
    const c = await selector.current?.behind(...sourceOf(name, l), not).catch(() => null)
    return c ? { ...inPicture(c, name === 'hand' ? null : l), name } : null
  }
  /** What a step will look like, until it is made. */
  const foresee = async (job: number, t: Target, kind: EditStep['kind'], at?: Placed, colour?: string) => {
    if (!job || !t.name) return
    const l = layers.find((x) => x.id === t.layer), from = px(t.box)
    const [g, c] = await Promise.all([kind === 'color' ? null : gap?.name === t.name ? gap : gapOf(t.name, l), kind === 'remove' ? null : cut?.name === t.name ? cut : liftOf(t.name, l)])
    setGhosts((list) => [...list, { job, gap: g, cut: c && kind === 'color' ? tinted(c, colour!) : c, from, at: at || from }])
  }
  const change = (t: Target, e: { kind: EditStep['kind']; text?: string; to?: Box; angle?: number }, label: string, at?: Placed) => {
    let job = 0
    const done = pic.run(label, { action: 'change', ...(t.layer ? { layer: t.layer } : {}), edits: [{ ...(t.label ? { label: t.label } : {}), box: t.box, ...(t.outline ? { outline: t.outline } : {}), ...e }], references: e.kind === 'prompt' && refs.length ? refs : undefined }, { at: e.to || t.box, id: (n) => { job = n } })
    if (e.kind !== 'prompt') void foresee(job, t, e.kind, at, e.text)
    return done
  }
  /** Let go at another place, size or angle: there it sits. A logo keeps its own pixels. */
  const settle = (h: Held) => {
    const b = box01(h.from), to = box01(h.at), still = to.every((v, i) => Math.abs(v - b[i]) < 0.002) && !h.at.angle
    if (still) { setHeld((x) => x && { ...x, at: x.from }); return }
    setHeld(null); setSay('')
    if (!h.flat) { void change(targetOf(h), { kind: 'move', to, angle: h.at.angle || undefined }, `Moving ${the(h)}`, h.at); return }
    const kx = h.at.width / h.from.width, ky = h.at.height / h.from.height
    void asLayer(h, (x) => pic.arrange((ls) => ls.map((l) => (l.id === x.id ? { ...l, left: Math.round(h.at.left + (l.left! - h.from.left) * kx), top: Math.round(h.at.top + (l.top! - h.from.top) * ky), width: Math.round(l.width! * kx), height: Math.round(l.height! * ky), angle: h.at.angle || undefined } : l)), `${h.label} moved`, 0))
  }
  const doPrompt = (l: LayerState, text: string) => { const g = isGround(l), b = at01([l.id!])!; void pic.run(`${l.name}: ${text}`, { action: 'change', layer: l.id!, ...(g ? { prompt: text } : { edits: [{ label: l.name, box: b, kind: 'prompt' as const, text }] }) }, { at: b }) }
  const doRecolour = (l: LayerState, c: string) => { const b = at01([l.id!])!; void pic.run(`${l.name}: ${c.toUpperCase()}`, { action: 'change', layer: l.id!, edits: [{ label: l.name, box: b, kind: 'color', text: c, outline: linesOf(l) }] }, { at: b }) }
  const doUpscale = (l: LayerState) => void pic.run(`Drawing ${l.name} finer`, { action: 'upscale', layer: l.id! }, { at: at01([l.id!]) })
  /** To an edge or the middle of the picture; several: of the box around them. */
  const doAlign = (to: Align) => {
    const ids = free(), all4 = ids.map((id) => ({ id, box: around(leaves(layers, [id]).map(placed)) })), r = ids.length > 1 ? around(all4.map((x) => x.box)) : { left: 0, top: 0, width: W, height: H }
    const by = new Map(all4.map(({ id, box: b }) => [id, { x: to === 'left' ? r.left - b.left : to === 'middle' ? r.left + r.width / 2 - b.left - b.width / 2 : to === 'right' ? r.left + r.width - b.left - b.width : 0, y: to === 'top' ? r.top - b.top : to === 'centre' ? r.top + r.height / 2 - b.top - b.height / 2 : to === 'bottom' ? r.top + r.height - b.top - b.height : 0 }]))
    pic.arrange((ls) => ls.map((l) => { const d = [...by].find(([id]) => l.id === id || isIn(ls, l, id)); return d && l.kind !== 'group' ? { ...l, left: Math.round(l.left! + d[1].x), top: Math.round(l.top! + d[1].y), web: undefined } : l }), `${names(ids)} lined up`, 250)
  }
  const pictureFor = (f: string, as: typeof choose) => { if (as === 'layer') addPicture(f); else if (as && typeof as === 'object') void pic.run(`Replacing by ${f}`, { action: 'replace', layer: as.replace, file: f }, { at: at01([as.replace]) }); else setRefs((l) => (l.includes(f) ? l : [...l, f].slice(-6))) }
  const uploadFor = useRef<typeof choose>('layer')
  const addPicture = (f: string) => void pic.run(`Adding ${f}`, { action: 'image', file: f }).then((r) => { if (r?.touched) { setPicks(r.touched); setTool('select') } })
  const addFile = async (f: File, as: typeof choose = 'layer') => {
    uploadFor.current = as
    const body = new FormData(); body.set('file', f); body.set('sessionId', sessionId)
    const j = await fetch('/api/upload', { method: 'POST', body }).then((r) => r.json()).catch(() => null), name = j?.filename || j?.path?.split('/').pop()
    if (name) pictureFor(name, uploadFor.current); else pic.setError(j?.error || `${f.name} could not be added`)
  }
  /** The same list for everything; what needs a layer makes one first. */
  const itemsForThing = (h: Held): MenuItem[] => [
    { label: 'Make it a layer now', icon: 'layers', do: () => void asLayer(h) },
    null,
    { label: 'Duplicate', icon: 'copy', keys: '⌘J', do: () => void asLayer(h, (l) => { pic.arrange((ls) => duplicated(ls, [l.id!]).layers, `Duplicated: ${l.name}`, 0) }) },
    { label: 'Into shapes (SVG)', icon: 'pen-tool', do: () => void asLayer(h, doVector) },
    { label: 'Finer, with more pixels', icon: 'zoom-in', do: () => void asLayer(h, doUpscale) },
    { label: 'Another picture in its place…', icon: 'image', do: () => void asLayer(h, (l) => setChoose({ replace: l.id! })) },
    { label: 'Camera Raw', icon: 'sliders', do: () => void asLayer(h, doRaw) },
    { label: 'Erase by hand', icon: 'feather', keys: 'E', do: () => void asLayer(h, () => setTool('erase')) },
    null,
    { label: 'To the library, cut out', icon: 'folder-plus', do: () => void asLayer(h, (l) => doExport([l.id!])) },
    { label: 'Remove', icon: 'trash-2', keys: '⌫', danger: true, do: () => { setHeld(null); void change(targetOf(h), { kind: 'remove' }, `Removing ${the(h)}`) } },
  ]
  const itemsFor = (id: string): MenuItem[] => {
    const l = layers.find((x) => x.id === id)
    if (!l) return []
    const many = picks.includes(id) && tops.length > 1, pixels = l.kind !== 'group' && !many, f = !isLayered
    return [
      ...(pixels ? [{ label: 'Fit in', icon: 'target' as const, off: f || isGround(l) || l.kind === 'vector', do: () => doSeat(l) }, { label: 'Pick things in it', icon: 'scissors' as const, off: l.kind === 'vector' || isGround(l), do: () => { setPicks([id]); setInside(id) } }, { label: 'Into shapes (SVG)', icon: 'pen-tool' as const, off: l.kind === 'vector', do: () => doVector(l) }, { label: 'Finer, with more pixels', icon: 'zoom-in' as const, off: l.kind === 'vector', do: () => doUpscale(l) }, { label: 'Another picture in its place…', icon: 'image' as const, do: () => setChoose({ replace: id }) }, { label: 'Camera Raw', icon: 'sliders' as const, do: () => doRaw(l) }, { label: 'Erase by hand', icon: 'feather' as const, keys: 'E', off: f, do: () => setTool('erase') }, ...(l.mask ? [{ label: 'Take the mask off', icon: 'rotate-ccw' as const, do: () => pic.arrange((ls) => ls.map((x) => (x.id === id ? { ...x, mask: undefined } : x)), `${l.name}: mask off`, 0) }] : []), null] : []),
      ...(many ? [] : [{ label: 'Rename', icon: 'edit-2' as const, off: f, do: () => setRenaming(id) }]),
      { label: 'Duplicate', icon: 'copy', keys: '⌘J', off: f, do: doDuplicate },
      l.kind === 'group' && !many ? { label: 'Ungroup', icon: 'folder-minus', keys: '⇧⌘G', do: doUngroup } : { label: 'Group', icon: 'folder-plus', keys: '⌘G', off: f, do: doGroup },
      { label: many || l.kind === 'group' ? 'Merge' : 'Merge down', icon: 'git-merge', keys: '⌘E', off: f, do: doMerge },
      { label: 'Mirror left to right', icon: 'repeat', off: f, do: () => doFlip('flipX') },
      { label: 'Mirror top to bottom', off: f, do: () => doFlip('flipY') },
      null,
      ...(many ? [] : [{ label: 'To the front', icon: 'chevron-up' as const, keys: '⇧⌘]', off: f, do: () => doOrder('top') }, { label: 'To the back', icon: 'chevron-down' as const, keys: '⇧⌘[', off: f, do: () => doOrder('bottom') }, null]),
      { label: 'To the library', icon: 'image', off: f, do: () => doExport(many ? tops : [id]) },
      ...(pixels ? [{ label: 'Download', icon: 'download' as const, do: () => fetchFile(l.svg || l.file, `${l.name}.${(l.svg || l.file).split('.').pop()}`) }] : []),
      { label: 'Delete', icon: 'trash-2', keys: '⌫', off: f, danger: true, do: doDelete },
    ]
  }
  const fetchFile = (f: string, as?: string) => { const a = document.createElement('a'); a.href = url(f); a.download = as || f.split('/').pop()!; a.click() }
  const addMenu = (e: React.MouseEvent) => setMenu({ x: e.clientX, y: e.clientY, items: [
    { label: 'A picture of the library…', icon: 'image', do: () => setChoose('layer') }, { label: 'A file…', icon: 'upload', do: () => { uploadFor.current = 'layer'; upload.current?.click() } }, { label: 'Something new, in words…', icon: 'edit-3', do: () => { setAdding(true); setTool('select'); requestAnimationFrame(() => root.current?.querySelector<HTMLTextAreaElement>('[data-testid="pe-whole"]')?.focus()) } },
  ] })

  // ── words, a colour, gone ──
  /** A layer's outline in the picture, 0–1. */
  const linesOf = (l: LayerState): Lines | undefined => {
    const s = solidOf(l)
    if (!s?.lines.length) return undefined
    const m = middle(placed(l)), r = ((l.angle || 0) * Math.PI) / 180, c = Math.cos(r), n = Math.sin(r)
    return s.lines.map((ln) => ln.map(([x, y]) => { const dx = ((l.flipX ? 1 - x : x) - 0.5) * l.width!, dy = ((l.flipY ? 1 - y : y) - 0.5) * l.height!; return [(m.x + dx * c - dy * n) / W, (m.y + dx * n + dy * c) / H] as [number, number] }))
  }
  const words = () => {
    const text = say.trim(), h = held
    if (!text) return
    if (h) { setHeld(null); setSay(''); void change(targetOf(h), { kind: 'prompt', text }, `${h.own ? 'Selection' : h.label}: ${text}`).then((r) => { if (r) setRefs([]) }) }
    else if (one && one.kind !== 'group') { setSay(''); setPicks([]); doPrompt(one, text) }
  }
  const recolour = (c: string) => {
    const h = held
    setColour(false)
    if (h) { setHeld(null); void change(targetOf(h), { kind: 'color', text: c }, `${h.own ? 'Selection' : h.label} in ${c.toUpperCase()}`) } else if (one) { setPicks([]); doRecolour(one, c) }
  }
  const remove = () => { const h = held; if (h) { setHeld(null); setSay(''); void change(targetOf(h), { kind: 'remove' }, `Removing ${the(h)}`) } else doDelete() }
  const lookOf = (name: string, prompt: string) => {
    const h = held
    setTool('select')
    if (h) { setHeld(null); void change(targetOf(h), { kind: 'prompt', text: prompt }, `${h.label}: ${name}`) }
    else if (one && one.kind !== 'group' && !isGround(one)) { const l = one; setPicks([]); doPrompt(l, prompt) }
    else void pic.run(name, { action: 'change', prompt }, { at: [0, 0, 1, 1] })
  }
  /** The field below: the whole picture, or something new in it. */
  const apply = () => {
    const text = whole.trim()
    if (!text) return
    setWhole('')
    const again = (r: unknown) => { if (!r) setWhole((v) => v || text) }
    if (adding) { setAdding(false); void pic.run(`Adding ${text}`, { action: 'add', prompt: text }, { at: [0, 0, 1, 1] }).then((r) => { if (r?.touched) setPicks(r.touched); again(r) }); return }
    void pic.run(text, { action: 'change', prompt: text, references: refs.length ? refs : undefined }, { at: [0, 0, 1, 1] }).then((r) => { if (r) setRefs([]); again(r) })
  }

  // ── the eraser ──
  const eraseLayer = tool === 'erase' && one && one.kind !== 'group' && isLayered ? one : null
  const saveMask = useCallback((id: string, png: Blob) => { void pic.run('', { action: 'mask', layer: id, pixels: {} as never }, { quiet: true, pixels: png }) }, [pic.run]) // eslint-disable-line react-hooks/exhaustive-deps
  const eraseReady = !!one && one.kind !== 'group' && isLayered
  const eraser = useEraser(eraseLayer, url, saveMask)
  const back = (f: () => void) => { eraser.forget(); setMoved(null); f() }

  // ── the selection by hand ──
  const handUrl = url(pic.picture())
  const toHand = (s: Shape | null) => {
    if (!s) { setHeld((h) => (h?.hand ? null : h)); return }
    const r = { left: s.x * W, top: s.y * H, width: s.w * W, height: s.h * H }
    setPicks([]); setHeld({ name: 'hand', label: 'Selection', own: true, hand: true, from: r, at: r, lines: s.lines, layer: undefined })
  }
  const strokeEnd = async (pts: Point[], less: boolean) => {
    setStroke(null); setCut(null)
    const s = selector.current, p01 = pts.map((p) => [p.x / W, p.y / H] as [number, number])
    if (!s || !p01.length) return
    setBusyHand(true)
    try {
      // the first stroke on a thing that is held begins with it
      if (!held?.hand) await s.begin(handUrl, undefined)
      toHand(brush.lasso ? (p01.length > 2 ? await s.lasso(handUrl, p01, less) : null) : await s.brush(handUrl, p01, brush.size / z / W, less))
    } catch (e) { pic.setError((e as Error).message) } finally { setBusyHand(false) }
  }

  // ── pointer ──
  const grab = useRef<Grab | null>(null)
  const startLayers = (how: string, p: Point, ids: string[], twice?: string): Grab => { const ls = leaves(layers, ids), single = ls.length === 1; return { do: 'layers', how, p, ids, box: single ? placed(ls[0]) : around(ls.map(placed)), twice, moved: false } }
  const down = (e: React.PointerEvent) => {
    if (!W || (e.target as HTMLElement).closest('.pe-float') || (e.button !== 0 && e.button !== 1)) return
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    const how = (e.target as HTMLElement).dataset.how, p = toPicture(e)
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    if (space || e.button === 1 || tool === 'shot') { grab.current = { do: 'pan', x: e.clientX, y: e.clientY, cx, cy, moved: false }; return }
    if (tool === 'frame' && frame) { grab.current = { do: 'frame', how: how || 'move', p, box: frame, moved: false }; return }
    if (tool === 'light') { grab.current = { do: 'light' }; setLight((l) => ({ ...l, x: clamp((p.x / W) * 100, 4, 96), y: clamp((p.y / H) * 100, 4, 96) })); return }
    if (tool === 'brush') { if (!busyHand) { grab.current = { do: 'stroke', pts: [p], less: brush.less !== e.altKey }; setStroke([p]) } return }
    if (tool === 'erase') {
      if (eraseLayer && eraser.ready) { const back = brush.less !== e.altKey; grab.current = { do: 'erase', back }; dab(p, back, true) } else { const u = under(p); if (u && !u.thing && !isGround(u.layer)) pick([u.layer.id!]) }
      return
    }
    if (how && held) { grab.current = { do: 'thing', how, p, at: held.at, moved: false }; return }
    if (how && picks.length) { if (free().length) grab.current = startLayers(how, p, free()); return }
    const u = under(p)
    if (u && !u.thing && !isGround(u.layer)) {
      const id = u.layer.id!
      if (e.shiftKey || e.metaKey) { setHeld(null); setPicks((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id])); return }
      // one of several picked ones, or in a picked group: all of it moves; a click alone narrows it down
      const mine = picks.includes(id) || picks.some((g) => isIn(layers, u.layer, g))
      if (!mine) pick([id])
      grab.current = startLayers('move', p, mine ? free() : [id], mine && picks.length !== 1 ? id : mine && picks[0] !== id ? id : undefined)
      return
    }
    if (u?.thing) { grab.current = held && held.name === u.thing.name ? { do: 'thing', how: 'move', p, at: held.at, moved: false } : { do: 'maybe', p, thing: u.thing, layer: u.layer, moved: false }; return }
    grab.current = { do: 'area', p, layer: u?.layer, moved: false }
  }
  const dab = (p: Point, back: boolean, first: boolean) => {
    const l = eraseLayer!, q = within({ ...placed(l), flipX: l.flipX, flipY: l.flipY }, p), c = eraser.canvas.current!
    eraser.paint({ x: q.x * c.width, y: q.y * c.height }, ((brush.size / z) * c.width) / l.width!, brush.soft / 100, back, first)
  }
  const carry = (g: Extract<Grab, { do: 'layers' }>, p: Point, e: { shiftKey: boolean; altKey: boolean; metaKey: boolean }) => {
    let dx = p.x - g.p.x, dy = p.y - g.p.y, lines: Guide[] = []
    const ids = g.ids, mine = new Set(leaves(layers, ids).map((l) => l.id!))
    let change: (ls: LayerState[]) => LayerState[]
    if (g.how === 'move') {
      if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0 }
      if (!e.metaKey) {
        const b = around([{ ...g.box, left: g.box.left + dx, top: g.box.top + dy }]), s = snapped(b, [{ left: 0, top: 0, width: W, height: H }, ...shown.filter((x) => !mine.has(x.l.id!) && !isGround(x.l)).map((x) => around([placed(x.l)]))], 6 / z)
        if (!(e.shiftKey && dx === 0)) dx += s.dx
        if (!(e.shiftKey && dy === 0)) dy += s.dy
        lines = s.guides
      }
      const x = Math.round(dx), y = Math.round(dy)
      change = (ls) => ls.map((l) => (mine.has(l.id!) ? { ...l, left: l.left! + x, top: l.top! + y, web: undefined } : l))
    } else {
      const c = middle(g.box)
      let f: (ps: LayerState[]) => LayerState[]
      if (g.how === 'turn') {
        let by = ((Math.atan2(p.y - c.y, p.x - c.x) - Math.atan2(g.p.y - c.y, g.p.x - c.x)) * 180) / Math.PI
        const own = g.box.angle || 0, to = normal(own + by)
        // ⇧ in steps of 15°; level and upright hold a little by themselves
        const still = e.shiftKey ? Math.round(to / 15) * 15 : [0, 90, 180, -90].find((a) => Math.abs(to - a) < 1.5) ?? to
        by = still - own
        f = (ps) => spun(ps as (LayerState & Placed)[], c, by)
      } else {
        const r = resized(g.box, g.how, dx, dy, { free: e.shiftKey, centred: e.altKey })
        f = (ps) => (ps.length === 1 ? [{ ...ps[0], left: r.left, top: r.top, width: r.width, height: r.height }] : carried(ps as (LayerState & Placed)[], g.box, r))
      }
      change = (ls) => {
        const done = new Map(f(ls.filter((l) => mine.has(l.id!))).map((l) => [l.id!, { ...l, left: Math.round(l.left!), top: Math.round(l.top!), width: Math.max(1, Math.round(l.width!)), height: Math.max(1, Math.round(l.height!)), web: undefined }]))
        return ls.map((l) => done.get(l.id!) || l)
      }
    }
    // ⌥ while moving: the copy goes, the layer stays
    g.final = g.how === 'move' && e.altKey && isLayered ? (ls) => { const d = duplicated(ls, ids), mineToo = leaves(d.layers, d.ids), x = Math.round(dx), y = Math.round(dy); return d.layers.map((l) => (mineToo.includes(l) ? { ...l, left: l.left! + x, top: l.top! + y } : l)) } : change
    setGuides(lines); setDraft(g.final(layers))
  }
  /** Where the thing in the hand is now. */
  const wherePut = (g: Extract<Grab, { do: 'thing' }>, p: Point, e: { shiftKey: boolean; altKey: boolean }): Placed => {
    const dx = p.x - g.p.x, dy = p.y - g.p.y, c = middle(g.at)
    if (g.how === 'move') return { ...g.at, left: g.at.left + dx, top: g.at.top + dy }
    if (g.how !== 'turn') return resized(g.at, g.how, dx, dy, { centred: e.altKey })
    const to = normal((g.at.angle || 0) + ((Math.atan2(p.y - c.y, p.x - c.x) - Math.atan2(g.p.y - c.y, g.p.x - c.x)) * 180) / Math.PI)
    return { ...g.at, angle: e.shiftKey ? Math.round(to / 15) * 15 : Math.abs(to) < 1.5 ? 0 : to }
  }
  const move = (e: React.PointerEvent) => {
    if (!W) return
    const p = toPicture(e), g = grab.current
    if (tool === 'brush' || tool === 'erase') setPointer(p)
    if (!g) {
      if ((e.target as HTMLElement).closest('.pe-float')) { if (hover) setHover(null); return }
      if (tool !== 'select' && tool !== 'style') return
      const u = under(p)
      setHover(!u ? null : u.thing ? { thing: u.thing } : isGround(u.layer) ? null : { layer: u.layer.id })
      return
    }
    if (g.do === 'light') { setLight((l) => ({ ...l, x: clamp((p.x / W) * 100, 4, 96), y: clamp((p.y / H) * 100, 4, 96) })); return }
    if (g.do === 'pan') { if (Math.hypot(e.clientX - g.x, e.clientY - g.y) > 3) g.moved = true; if (g.moved) setView({ zoom, cx: g.cx - (e.clientX - g.x) / z, cy: g.cy - (e.clientY - g.y) / z }); return }
    if (g.do === 'stroke') { const l = g.pts[g.pts.length - 1]; if (Math.hypot(p.x - l.x, p.y - l.y) * z > 3) { g.pts.push(p); setStroke([...g.pts]) } return }
    if (g.do === 'erase') { dab(p, g.back, false); return }
    if (Math.hypot(p.x - g.p.x, p.y - g.p.y) * z > 4) g.moved = true
    if (!g.moved) return
    if (g.do === 'layers') { carry(g, p, e); return }
    if (g.do === 'maybe') {
      // a thing whose outline is known goes along at once; from anywhere else an area is drawn
      if (g.thing && g.thing.kind !== 'area') { hold(g.thing, g.layer || null); liftUp(g.thing.name, g.layer); grab.current = { do: 'thing', how: 'move', p: g.p, at: px(g.thing.box), moved: true } } else grab.current = { ...g, do: 'area' }
      return
    }
    if (g.do === 'area') { setArea({ left: clamp(Math.min(g.p.x, p.x), 0, W), top: clamp(Math.min(g.p.y, p.y), 0, H), width: Math.abs(clamp(p.x, 0, W) - clamp(g.p.x, 0, W)), height: Math.abs(clamp(p.y, 0, H) - clamp(g.p.y, 0, H)) }); return }
    const dx = p.x - g.p.x, dy = p.y - g.p.y
    if (g.do === 'thing') {
      if (held?.name && held.lines && cut?.name !== held.name) liftUp(held.name, layers.find((l) => l.id === held.layer))
      const at = wherePut(g, p, e)
      setHeld((h) => h && { ...h, at })
    } else if (g.do === 'frame') { const r = g.how === 'move' ? { ...g.box, left: g.box.left + dx, top: g.box.top + dy } : resized(g.box as Placed, g.how, dx, dy, { free: true }); setFrame(ratio && g.how !== 'move' ? keepRatio(g.box, r, g.how, ratio) : r) }
  }
  const lifting = useRef('')
  const liftUp = (name: string, l?: LayerState | null) => {
    if (lifting.current === name) return
    lifting.current = name
    void liftOf(name, l).then((c) => { if (c) setCut(c) }).finally(() => { lifting.current = '' })
    // the hole closes while it is still in the hand
    void gapOf(name, l).then((c) => { if (c) setGap(c) })
  }
  const up = (e: React.PointerEvent) => {
    const g = grab.current
    grab.current = null
    setGuides([])
    if (!g || !W) return
    const p = toPicture(e)
    if (g.do === 'layers') {
      if (g.moved) { carry(g, p, e); setGuides([]) }
      if (g.moved && g.final) {
        const f = g.final, copy = g.how === 'move' && e.altKey && isLayered, ids = g.ids
        pic.arrange(f, copy ? `Duplicated: ${names(ids)}` : `${names(ids)} ${g.how === 'move' ? 'moved' : g.how === 'turn' ? 'turned' : 'resized'}`)
        if (copy) setPicks(duplicated(layers, ids).ids)
        else if (ids.length === 1 && isLayered) setMoved(ids[0])
      } else if (g.twice) pick([g.twice])
      setDraft(null)
    } else if (g.do === 'area') {
      setArea(null)
      const r = { left: clamp(Math.min(g.p.x, p.x), 0, W), top: clamp(Math.min(g.p.y, p.y), 0, H), width: Math.abs(clamp(p.x, 0, W) - clamp(g.p.x, 0, W)), height: Math.abs(clamp(p.y, 0, H) - clamp(g.p.y, 0, H)) }
      if (g.moved && r.width * z > 14 && r.height * z > 14) { setPicks([]); setSay(''); setHeld({ name: `area-${areas.current++}`, label: 'Area', own: true, from: r, at: r, layer: isLayered && ground && layers.filter((l) => l.kind !== 'group').length === 1 ? ground.id : undefined }) } else if (!g.moved) clear()
    } else if (g.do === 'maybe') { if (g.thing) hold(g.thing, g.layer || null) }
    else if (g.do === 'thing' && heldRef.current) {
      const held = heldRef.current
      if (g.moved) {
        if (held.own) setHeld((h) => h && { ...h, from: h.hand ? h.from : { left: h.at.left, top: h.at.top, width: h.at.width, height: h.at.height }, at: h.hand ? h.from : h.at })
        else settle({ ...held, at: wherePut(g, p, e) })
      } else if (g.how === 'move' && !held.own) {
        // clicked again: its parts, then what lies behind, then round to the front
        const l = layers.find((x) => x.id === held.layer) || ground, here = l ? thingsAt(l, p) : []
        const partOf = (t: Thing) => t.kind === 'part', i = here.findIndex((t) => t.name === held.name), parts = here.filter((t) => partOf(t) && t.name !== held.name)
        const next = i >= 0 && held.kind !== 'part' && parts.length ? parts[0] : here[(i + 1) % Math.max(1, here.length)]
        if (next && next.name !== held.name) hold(next, l)
      }
    } else if (g.do === 'stroke') void strokeEnd(g.pts, g.less)
    else if (g.do === 'erase') eraser.lift()
  }
  const twice = (e: React.MouseEvent) => {
    if (tool !== 'select' || (e.target as HTMLElement).closest('.pe-float')) return
    const u = under(toPicture(e))
    // into the layer: its parts can be picked now
    if (u && !u.thing && !isGround(u.layer) && u.layer.kind !== 'vector') { setPicks([u.layer.id!]); setInside(u.layer.id!) }
  }
  const context = (e: React.MouseEvent) => {
    e.preventDefault()
    if ((e.target as HTMLElement).closest('.pe-float') || tool !== 'select') return
    const u = under(toPicture(e))
    if (!u) return
    if (u.thing) { hold(u.thing, u.layer); setMenu({ x: e.clientX, y: e.clientY, items: itemsForThing(heldOf(u.thing, u.layer)) }); return }
    const id = u.layer.id!
    if (!picks.includes(id)) setPicks([id])
    setHeld(null)
    setMenu({ x: e.clientX, y: e.clientY, items: itemsFor(id) })
  }

  // ── keys ──
  const keys = useRef<(e: KeyboardEvent) => void>(() => {})
  keys.current = (e) => {
    if (raw || menu || choose || document.querySelector('.modal-backdrop')) return
    const t = e.target as HTMLElement, field = t && (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable || (t.tagName === 'INPUT' && !['range', 'checkbox'].includes((t as HTMLInputElement).type)))
    if (field && !root.current?.contains(t) && !panel?.contains(t)) return
    // an empty field leaves the keys to what is picked: nothing has to be clicked away first
    const writing = field && (!!(t as HTMLInputElement).value || t.tagName === 'SELECT'), cmd = e.metaKey || e.ctrlKey, k = e.key.toLowerCase()
    const go = (f: () => void) => { e.preventDefault(); f() }
    if (cmd && e.key === 'Enter') return go(held || one ? words : apply)
    if (e.key === 'Escape') return go(() => { if (adding) setAdding(false); else if (colour) setColour(false); else if (held || inside || picks.length) clear(); else if (space3) setSpace3(false); else if (tool !== 'select') setTool('select'); else t.blur?.() })
    if (writing) return
    if (cmd && k === 'z') return go(() => { if (!front.length) back(e.shiftKey ? pic.redo : pic.undo) })
    if (cmd && k === 'j') return go(() => { const h = held; if (h) void asLayer(h, (l) => { pic.arrange((ls) => duplicated(ls, [l.id!]).layers, `Duplicated: ${l.name}`, 0) }); else doDuplicate() })
    if (cmd && k === 'g') return go(e.shiftKey ? doUngroup : doGroup)
    if (cmd && k === 'e') return go(doMerge)
    if (cmd && k === 'a') return go(() => pick(layers.filter((l) => !l.parent && !l.locked && !isGround(l)).map((l) => l.id!)))
    if (cmd && k === 'd') return go(clear)
    if (cmd && (e.code === 'BracketRight' || e.code === 'BracketLeft')) return go(() => doOrder(e.code === 'BracketRight' ? (e.shiftKey ? 'top' : 'up') : e.shiftKey ? 'bottom' : 'down'))
    if (cmd) return
    if (e.key === 'Delete' || e.key === 'Backspace') { if (held || picks.length) return go(remove); return }
    if (e.key.startsWith('Arrow') && (tool === 'select' || tool === 'style') && free().length) return go(() => {
      const n = e.shiftKey ? 10 : 1, dx = e.key === 'ArrowLeft' ? -n : e.key === 'ArrowRight' ? n : 0, dy = e.key === 'ArrowUp' ? -n : e.key === 'ArrowDown' ? n : 0, ids = free()
      pic.arrange((ls) => { const mine = leaves(ls, ids); return ls.map((l) => (mine.includes(l) ? { ...l, left: l.left! + dx, top: l.top! + dy, web: undefined } : l)) }, `${names(ids)} moved`, 900)
    })
    if (field) return
    if (e.key === ' ') return go(() => setSpace(true))
    if (e.altKey) return
    if (KEYS[k] && (k !== 'e' || eraseReady)) return go(() => setTool(KEYS[k]))
    if (k === 'f' && onWide) return go(onWide)
    if (e.key === '[' || e.key === ']') return go(() => setBrush((b) => ({ ...b, size: clamp(Math.round(b.size * (e.key === '[' ? 0.8 : 1.25)), 4, 400) })))
    if (e.key === '+' || e.key === '=') return go(() => step(1))
    if (e.key === '-') return go(() => step(-1))
    if (k === 'd') return go(() => setSpace3((v) => !v && shown.length > 1))
    if (e.key === '0') return go(() => zoomTo(null))
    if (e.key === '1') return go(() => zoomTo(1))
  }
  useEffect(() => {
    const d = (e: KeyboardEvent) => keys.current(e), u = (e: KeyboardEvent) => { if (e.key === ' ') setSpace(false) }
    window.addEventListener('keydown', d); window.addEventListener('keyup', u)
    return () => { window.removeEventListener('keydown', d); window.removeEventListener('keyup', u) }
  }, [])

  // ── drawn ──
  const on = (r: Rect) => ({ left: ox + r.left * z, top: oy + r.top * z, width: r.width * z, height: r.height * z })
  const turnedCss = (a?: number) => (a ? `rotate(${a}deg)` : undefined)
  const selLeaves = leaves(all, picks), selBox: Placed | null = !selLeaves.length ? null : selLeaves.length === 1 ? placed(selLeaves[0]) : around(selLeaves.map(placed))
  const selGround = one ? isGround(one) : false, handLock = one ? seen(all, one).locked : false
  const hoverLayer = hover?.layer ? all.find((l) => l.id === hover.layer) : null
  const hoverThing = hover?.thing && hover.thing.name !== held?.name ? hover.thing : null
  const layerPath = (l: LayerState) => { const ln = linesOf(l); return ln ? pathOf(ln, W * z, H * z) : null }
  const boxPath = (r: Placed) => { const c = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([a, b]) => { const m = middle(r), an = ((r.angle || 0) * Math.PI) / 180, dx = (a - 0.5) * r.width, dy = (b - 0.5) * r.height; return `${(m.x + dx * Math.cos(an) - dy * Math.sin(an)) * z} ${(m.y + dx * Math.sin(an) + dy * Math.cos(an)) * z}` }); return `M${c.join('L')}Z` }
  const heldMoved = !!held && (Math.abs(held.at.left - held.from.left) + Math.abs(held.at.top - held.from.top) + Math.abs(held.at.width - held.from.width) > 1 || !!held.at.angle)
  const handling = !!draft || !!(grab.current && 'moved' in grab.current && grab.current.moved)
  const heldMarked = !!held && !held.own && isMarked({ label: held.label, box: box01(held.from) })
  const inHand = held ? held.at : one && one.kind !== 'group' && !selGround && selBox ? selBox : null
  const field = inHand && (tool === 'select' || tool === 'brush' && held?.hand) ? { box: around([inHand]), name: held ? (held.own ? 'this area' : `the ${held.label.toLowerCase()}`) : `the ${one!.name.toLowerCase()}`, group: false } : null
  const many = !held && tool === 'select' && selBox && (chosen.length > 1 || one?.kind === 'group') ? { box: around([selBox]) } : null
  const seconds = (j: Job) => Math.max(0, Math.round((clock - (j.since || clock)) / 1000))
  const strip = useMemo(() => (versions.length ? versions.map((v) => ({ id: v.id, path: v.thumb ? url(v.thumb) : '', filename: v.note } as SourceImage)) : [{ id: 'first', path: url(filename), filename: 'Original' } as SourceImage]), [versions, url, filename])
  /** The things a step is at work on, and what their card says meanwhile. */
  const working = new Map(jobs.flatMap((j) => { const step = j.same ? JSON.parse(j.same) as { action: string; box?: Box; things?: { box: Box }[]; edits?: { box: Box }[] } : null, boxes = step ? [step.box, ...(step.things || []).map((x) => x.box), ...(step.edits || []).map((x) => x.box)].flatMap((b) => (b ? [b] : [])) : []; return [ground, insideLayer].flatMap((l) => (l ? pic.thingsOf(l).things : [])).filter((t) => boxes.some((b) => b.every((v, i) => Math.abs(v - t.box[i]) < 0.003))).map((t) => [t.name, j.since === null ? 'Next' : step!.action === 'cut' || step!.action === 'split' ? 'Lifting out' : 'Changing'] as const) }))

  const handles = (free8: boolean) => <>{['nw', 'ne', 'sw', 'se', ...(free8 ? ['n', 's', 'e', 'w'] : [])].map((h) => <i key={h} className={`h ${h}`} data-how={h} />)}<i className="turn" data-how="turn" /></>
  const seg = (items: [string, boolean, () => void, string?][]) => <div className="pe-seg">{items.map(([l, a, f, tip]) => <button key={l} className={a ? 'on' : ''} onClick={f} title={tip}>{l}</button>)}</div>
  const lookNow = insideLayer ? pic.thingsOf(insideLayer) : ground ? pic.thingsOf(ground) : null

  const exportItems: MenuItem[] = [{ label: 'Photoshop file, all layers', icon: 'layers', off: !isLayered, do: () => void pic.run('Writing the Photoshop file', { action: 'psd' }).then((r) => { if (r) fetchFile(r.files[0]) }) }, { label: 'The picture as it looks', icon: 'image', do: () => fetchFile(pic.picture()) }, ...(picks.length ? [{ label: `${names(tops)} to the library`, icon: 'folder-plus' as const, off: !isLayered, do: () => doExport(tops) }] : [])]
  return (
    <div className="pe" ref={root} data-testid="picture-editor">
      <style>{EDITOR_CSS}</style>
      {panel && createPortal(
        <LayerPanel
          layers={layers} flat={!isLayered} W={W} H={H} picks={picks} pick={pick} hover={hover?.layer || null} setHover={(id) => setHover(id ? { layer: id } : null)} url={url} arrange={pic.arrange}
          photo={insideLayer && insideLayer.id !== ground?.id ? { of: insideLayer, look: inPhoto(insideLayer), ground: false } : ground && !ground.locked ? { of: ground, look: inPhoto(ground), ground: true } : null}
          heldThing={held?.name || null} hoverThing={hover?.thing?.name || null} onThing={(t) => setHover(t ? { thing: t } : null)} pickThing={(t, l) => { setSpace3(false); setTool('select'); hold(t, l) }}
          marked={isMarked} mark={mark} makeLayers={makeLayers} colourThing={(t, l) => { setSpace3(false); setTool('select'); hold(t, l); setTimeout(() => setColour(true), 0) }} removeThing={(t, l) => { setHeld(null); void change(targetOf(heldOf(t, l)), { kind: 'remove' }, `Removing the ${t.label.toLowerCase()}`) }}
          thingMenu={(t, l) => itemsForThing(heldOf(t, l))} busy={(name) => working.get(name) || null} lookAgain={() => pic.look(insideLayer || ground, true)} leave={() => setInside(null)} behind={(l) => (!l.hole ? null : unpainted.has(l.hole.file) ? 'failed' : 'painting')} paintBehind={paintBehind} natural={(l) => solidOf(l)?.own}
          doing={{ seat: () => { if (one) doSeat(one) }, open: () => { if (one) { const id = one.id!; setPicks([]); setInside(id) } }, vector: () => void asLayer(held, doVector), raw: () => void asLayer(held, doRaw), erase: () => { setSpace3(false); void asLayer(held, () => setTool('erase')) }, replace: () => void asLayer(held, (l) => setChoose({ replace: l.id! })), upscale: () => void asLayer(held, doUpscale), order: doOrder, align: doAlign, flip: doFlip, merge: doMerge, ungroup: doUngroup, group: doGroup, duplicate: () => { const h = held; if (h) void asLayer(h, (l) => { pic.arrange((ls) => duplicated(ls, [l.id!]).layers, `Duplicated: ${l.name}`, 0) }); else doDuplicate() }, remove, add: addMenu, download: (e) => setMenu({ x: e.clientX, y: e.clientY - 130, items: exportItems }) }}
          menu={(e, items) => setMenu({ x: e.clientX, y: e.clientY, items })} itemsFor={itemsFor} renaming={renaming} setRenaming={setRenaming} onAssets={onAssets}
        />, panel)}

      <div
        ref={stageRef} className={`pe-stage t-${tool}${space ? ' pan' : ''}${hover && tool === 'select' ? ' over' : ''}`} data-testid="pe-stage"
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { grab.current = null; setDraft(null); setArea(null); setStroke(null) }} onPointerLeave={() => { setPointer(null); if (!grab.current) setHover(null) }} onDoubleClick={twice} onContextMenu={context}
        onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDrop(true) } }} onDragLeave={() => setDrop(false)} onDrop={(e) => { e.preventDefault(); setDrop(false); for (const f of e.dataTransfer.files) void addFile(f, 'layer') }}
      >
        {W > 0 && space3 && <Explode layers={shown} W={W} H={H} z={z * 0.82} mid={mid} depth={depth} turn={turn} setTurn={setTurn} url={url} picks={picks} hover={hover?.layer || null} setHover={(id) => setHover(id ? { layer: id } : null)} solid={(l, x, y) => { const o = solidOf(l); return !o || o.a[Math.min(o.h - 1, Math.floor(y * o.h)) * o.w + Math.min(o.w - 1, Math.floor(x * o.w))] > 40 }} outline={(l) => { const o = solidOf(l); return o?.lines.length ? o.lines : undefined }} pick={(id, e) => { if (!id) clear(); else if (e.shiftKey || e.metaKey) setPicks((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id])); else pick([id]) }} menu={(id, e) => { if (!picks.includes(id)) pick([id]); setMenu({ x: e.clientX, y: e.clientY, items: itemsFor(id) }) }} />}
        {W > 0 && !space3 && (
          <>{shown.some((x) => x.l.feather) && <svg width={0} height={0} style={{ position: 'absolute' }}>{shown.filter((x) => x.l.feather).map(({ l }) => <filter key={l.id} id={`pe-feather-${l.id}`} x="0" y="0" width="1" height="1"><feGaussianBlur in="SourceAlpha" stdDeviation={Math.max(0.5, (l.feather! / 2) * z)} /><feComponentTransfer result="soft"><feFuncA type="linear" slope={2} intercept={-1} /></feComponentTransfer><feComposite in="SourceGraphic" in2="soft" operator="in" /></filter>)}</svg>}
          <div className={`pe-paper${tool === 'frame' ? ' open' : ''}`} style={{ left: ox, top: oy, width: W * z, height: H * z, imageRendering: zoom >= 3 ? 'pixelated' : undefined }}>
            {before && doc?.original
              ? <img src={url(doc.original)} alt="" draggable={false} style={{ left: 0, top: 0, width: W * z, height: H * z }} />
              : shown.map(({ l, opacity }) => {
                const style: React.CSSProperties = { left: l.left! * z, top: l.top! * z, width: l.width! * z, height: l.height! * z, opacity, filter: l.feather ? `url(#pe-feather-${l.id})` : undefined, mixBlendMode: (l.blend as React.CSSProperties['mixBlendMode']) || undefined, transform: [turnedCss(l.angle), l.flipX || l.flipY ? `scale(${l.flipX ? -1 : 1}, ${l.flipY ? -1 : 1})` : ''].filter(Boolean).join(' ') || undefined }
                const painted = eraseLayer?.id === l.id
                const open = all.filter((x) => x.hole?.in === l.id && gaps.has(x.id!))
                return [
                  painted && <canvas key={`${l.id}-c`} ref={eraser.canvas} style={{ ...style, visibility: eraser.ready ? undefined : 'hidden' }} />,
                  !(painted && eraser.ready) && <img key={l.id} src={url(l.file)} alt={l.name} draggable={false} onLoad={(e) => void learn(l, e.currentTarget)} ref={(el) => { if (el?.complete) void learn(l, el) }} style={{ ...style, ...(l.mask ? { maskImage: `url(${url(l.mask)})`, maskSize: '100% 100%' } : {}) }} />,
                  ...open.map((x) => <Cut key={`${x.id}-gap`} cut={gaps.get(x.id!)!} from={{ left: 0, top: 0, width: W, height: H }} at={{ left: 0, top: 0, width: W, height: H }} W={W} H={H} z={z} ox={0} oy={0} plain />),
                ]
              })}
          </div></>
        )}

        {W > 0 && !before && !space3 && (
          <svg className="pe-lines" style={{ left: ox, top: oy }} width={1} height={1}>
            {hoverLayer && !picks.includes(hoverLayer.id!) && leaves(all, [hoverLayer.id!]).map((l) => <Outline key={l.id} d={layerPath(l) || boxPath(placed(l))} fill tone="layer" />)}
            {marks.length > 0 && [ground, insideLayer].flatMap((l) => (l ? inPhoto(l).things : [])).filter((t) => isMarked(t) && t.name !== held?.name).map((t) => <Outline key={t.name} d={t.lines ? pathOf(t.lines, W * z, H * z) : boxPath(px(t.box))} fill tone="photo" />)}
            {hoverThing && <Outline d={hoverThing.lines ? pathOf(hoverThing.lines, W * z, H * z) : boxPath(px(hoverThing.box))} fill tone="photo" />}
            {held?.lines && !heldMoved && <Outline d={pathOf(held.lines, W * z, H * z)} fill={held.hand} tone="photo" />}
            {held && heldMoved && gap?.name !== held.name && <Outline d={held.lines ? pathOf(held.lines, W * z, H * z) : boxPath(held.from)} dashed dim />}
            {tool === 'select' && !draft && selLeaves.map((l) => { const d = isGround(l) ? null : layerPath(l); return d && <Outline key={l.id} d={d} tone="layer" /> })}
            {stroke && stroke.length > 0 && (brush.lasso
              ? <Outline d={`M${stroke.map((p) => `${p.x * z} ${p.y * z}`).join('L')}`} />
              : <path d={`M${stroke.map((p) => `${p.x * z} ${p.y * z}`).join('L')}${stroke.length === 1 ? 'h.01' : ''}`} fill="none" stroke="var(--brand-green-bright)" strokeOpacity={0.45} strokeWidth={brush.size} strokeLinecap="round" strokeLinejoin="round" />)}
            {guides.map((g, i) => <path key={i} className="guide" d={g.x !== undefined ? `M${g.x * z} ${-oy}V${stage.h - oy}` : `M${-ox} ${g.y! * z}H${stage.w - ox}`} />)}
          </svg>
        )}

        {(hoverLayer || hoverThing) && tool === 'select' && !handling && !space3 && (() => { const b = around([hoverLayer ? (leaves(all, [hoverLayer.id!]).length ? around(leaves(all, [hoverLayer.id!]).map(placed)) : { left: 0, top: 0, width: 0, height: 0 }) : px(hoverThing!.box)]); return <span className={`pe-nametag ${hoverLayer ? 'layer' : 'photo'}`} style={{ left: ox + (b.left + b.width / 2) * z, top: Math.max(8, oy + b.top * z - 8) }}><b>{hoverLayer ? hoverLayer.name : hoverThing!.label}</b>{hoverLayer ? 'layer' : 'in the photo'}</span> })()}

        {!space3 && !before && ghosts.map((g) => <div key={g.job} className="pe-ghost">{g.gap && <Cut cut={g.gap} from={g.from!} at={g.from!} W={W} H={H} z={z} ox={ox} oy={oy} plain />}{g.cut && <Cut cut={g.cut} from={g.from!} at={g.at!} W={W} H={H} z={z} ox={ox} oy={oy} plain />}</div>)}
        {!space3 && jobs.filter((j) => j.at && !j.behind).map((j) => <Working key={j.id} job={j} at={on(px(j.at!))} stage={stage} u={u} seconds={seconds(j)} stop={() => pic.stop(j.id)} />)}
        {area && <div className="pe-area" style={on(area)} />}

        {held && heldMoved && gap?.name === held.name && <Cut cut={gap} from={held.from} at={held.from} W={W} H={H} z={z} ox={ox} oy={oy} plain />}
        {held && heldMoved && cut?.name === held.name && <Cut cut={cut} from={held.from} at={held.at} W={W} H={H} z={z} ox={ox} oy={oy} />}
        {held && !held.hand && !space3 && <div className={`pe-sel photo${held.lines ? ' slim' : ''}`} style={{ ...on(held.at), transform: turnedCss(held.at.angle) }} data-how="move">{!held.at.angle && <span className="pe-nametag at photo"><b>{held.label}</b>{held.own ? 'selected' : 'in the photo'}</span>}{handles(false)}</div>}
        {tool === 'select' && selBox && !selGround && !before && !space3 && <div className={`pe-sel slim layer${handLock ? ' locked' : ''}`} style={{ ...on(selBox), transform: turnedCss(selBox.angle) }}>{one && !selBox.angle && <span className="pe-nametag at layer"><b>{one.name}</b>{handLock ? 'locked' : one.kind === 'group' ? 'group' : 'layer'}</span>}{!handLock && handles(true)}</div>}
        {tool === 'frame' && frame && <div className="pe-sel pe-frame" style={on(frame)} data-how="move">{['nw', 'ne', 'sw', 'se', 'n', 's', 'e', 'w'].map((h) => <i key={h} className={`h ${h}`} data-how={h} />)}</div>}
        {tool === 'light' && W > 0 && <><div className="pe-glow" style={{ ...on({ left: 0, top: 0, width: W, height: H }), background: `radial-gradient(circle at ${light.x}% ${light.y}%, ${kelvin(light.kelvin)}${Math.round(light.power * 1.4).toString(16).padStart(2, '0')} 0%, transparent 45%), rgba(0,0,0,${(light.contrast / 100) * 0.35})` }} /><div className="pe-sun" style={{ left: ox + (light.x / 100) * W * z, top: oy + (light.y / 100) * H * z, background: kelvin(light.kelvin) }} /></>}
        {(tool === 'brush' && !brush.lasso || tool === 'erase' && eraseLayer) && pointer && <div className="pe-round" style={{ left: ox + pointer.x * z, top: oy + pointer.y * z, width: brush.size, height: brush.size }} />}
        {/* at the thing: the one field, and what is done most */}
        {field && !handling && !space3 && (
          <div className="pe-float pe-field" style={spot(on(field.box), stage, 430 * u, (colour ? 250 : 92) * u, u)} data-testid="pe-field">
            {colour ? <Colour onDone={recolour} onBack={() => setColour(false)} /> : <>
              <div className="pe-say">
                <textarea ref={sayRef} rows={1} value={say} onChange={(e) => setSay(e.target.value)} placeholder={`What should change about ${field.name}?`} data-testid="pe-say" onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey) { e.preventDefault(); words() } }} />
                {refs.map((f) => <button key={f} className="pe-ref" title={`${f}: click to take it away`} onClick={() => setRefs((l) => l.filter((x) => x !== f))}><img src={url(f)} alt={f} /></button>)}
                <button className="pe-ic" onClick={() => setChoose('reference')} title="A picture to go by" aria-label="A picture to go by"><Feather name="image" size={14} /></button>
                <button className="pe-send" disabled={!say.trim()} onClick={words} title="Do it (↵)" aria-label="Do it"><Feather name="arrow-up" size={14} strokeWidth={2.5} /></button>
              </div>
              <div className="pe-do">
                {held && (held.own ? <button className="photo" onClick={() => void asLayer(held)} title="Onto a layer of its own"><Feather name="layers" size={14} />Make layer</button> : <button className="photo" aria-pressed={heldMarked} onClick={() => mark([{ label: held.label, box: box01(held.from) }], !heldMarked)} title="Mark it: all that are marked become layers together, with the button in the list"><Feather name={heldMarked ? 'check' : 'layers'} size={14} />{heldMarked ? 'Marked' : 'Make layer'}</button>)}
                {one && !held && one.kind !== 'vector' && !one.graphic && <button className={moved === one.id ? 'lit' : ''} onClick={() => doSeat(one)} title="Contact, shadow and light for where it stands now, and what stands in front of it"><Feather name="target" size={14} />Fit in</button>}
                <button onClick={() => setColour(true)}><Feather name="droplet" size={14} />Colour</button>
                <button onClick={() => void asLayer(held, (l) => setChoose({ replace: l.id! }))}><Feather name="image" size={14} />Replace</button>
                <button onClick={() => void asLayer(held, doRaw)}><Feather name="sliders" size={14} />Raw</button>
                <button onClick={remove}><Feather name="trash-2" size={14} />Remove</button>
                <button aria-label="More" title="More" onClick={(e) => setMenu({ x: e.clientX, y: e.clientY, items: held ? itemsForThing(held) : itemsFor(one!.id!) })}><Feather name="more-horizontal" size={14} /></button>
              </div>
            </>}
          </div>
        )}
        {many && !handling && (
          <div className="pe-float pe-field slim" style={spot(on(many.box), stage, 360 * u, 44 * u, u)}>
            <div className="pe-do">{one ? <button onClick={doUngroup}>Ungroup</button> : <button onClick={doGroup}>Group</button>}<button onClick={doMerge}>Merge</button><button onClick={doDuplicate}>Duplicate</button><button onClick={doDelete}>Delete</button></div>
          </div>
        )}

        <div className="pe-float pe-top left">
          <div className="pe-group"><button className="pe-ic" disabled={!!front.length || (current <= 0 && !pic.canUndo)} onClick={() => back(pic.undo)} title="Undo (⌘Z)" aria-label="Undo"><Feather name="corner-up-left" size={14} /></button><button className="pe-ic" disabled={!!front.length} onClick={() => back(pic.redo)} title="Redo (⇧⌘Z)" aria-label="Redo"><Feather name="corner-up-right" size={14} /></button></div>
          <span className="pe-file" title={`${pic.picture()} · ${W} × ${H}`}>{isLayered ? pic.picture().replace(/\.[^.]+$/, '.psd') : pic.picture()}{W > 0 && <em>{W} × {H}</em>}</span>
        </div>
        <div className="pe-float pe-top right">
          {shown.length > 1 && seg([['2D', !space3, () => setSpace3(false), 'The picture'], ['3D', space3, () => { setTool('select'); setSpace3(true) }, 'The layers pulled apart (D)']])}
          {doc?.original && versions.length > 1 && !space3 && <button className="pe-pillbtn" onPointerDown={() => setBefore(true)} onPointerUp={() => setBefore(false)} onPointerLeave={() => setBefore(false)} title="Hold to see the original">Original</button>}
          <div className="pe-group"><button className="pe-ic" onClick={() => step(-1)} title="Zoom out (−)" aria-label="Zoom out"><Feather name="minus" size={14} /></button><button className="pe-zoom" onClick={() => zoomTo(view.zoom === null ? 1 : null)} title="All of it, or one to one (0, 1)">{zoom < 0.1 ? (zoom * 100).toFixed(1) : Math.round(zoom * 100)} %</button><button className="pe-ic" onClick={() => step(1)} title="Zoom in (+)" aria-label="Zoom in"><Feather name="plus" size={14} /></button></div>
          {onWide && <div className="pe-group">
            {onWide && <button className="pe-ic" onClick={onWide} title={wide ? 'Bring the chat back (F)' : 'More room (F)'} aria-label={wide ? 'Bring the chat back' : 'More room'}><Feather name={wide ? 'minimize-2' : 'maximize-2'} size={14} /></button>}
          </div>}
        </div>

        {tool === 'select' && W > 0 && !space3 && lookNow && (lookNow.blind
          ? <div className="pe-float pe-note">What is in it could not be read just now.<button className="pe-pillbtn" onClick={() => pic.look(insideLayer || ground, true)}>Look again</button></div>
          : insideLayer ? <div className="pe-float pe-note">Inside {insideLayer.name}{lookNow.looking && !lookNow.things.length ? ': looking…' : ''}<button className="pe-pillbtn" onClick={() => setInside(null)}>Leave</button></div>
          : null)}
        {!W && !pic.error && <div className="pe-empty">Opening {filename}…</div>}
        {drop && <div className="pe-drop">Drop it: it becomes a layer</div>}

        {/* below: the whole picture, or the tool in the hand */}
        <div className="pe-float pe-dock">
          {pic.error && <div className="pe-error" role="alert"><span>{pic.error}</span><button className="pe-ic" onClick={() => pic.setError(null)} aria-label="Close"><Feather name="x" size={12} /></button></div>}
          {space3 ? (
            <div className="pe-composer row">
              <label className="pe-slider"><span>Depth</span><input type="range" min={0} max={320} value={depth} onChange={(e) => setDepth(Number(e.target.value))} /><em>{depth}</em></label>
              <button className="pe-pillbtn" onClick={() => { setTurn(FRONT); setDepth(80) }}>Reset view</button>
              <span className="pe-dim">Drag to turn it, click a layer to pick it</span>
              <button className="pe-btn" onClick={() => setSpace3(false)}>Done</button>
            </div>
          ) : (
            <div className="pe-composer">
              {tool === 'select' && !field && !many && (
                <div className="pe-ask">
                  <textarea rows={1} value={whole} onChange={(e) => setWhole(e.target.value)} data-testid="pe-whole" placeholder={adding ? 'What should be added?' : 'What should change in the picture?'} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); apply() } }} />
                  {refs.map((f) => <button key={f} className="pe-ref" title={`${f}: click to take it away`} onClick={() => setRefs((l) => l.filter((x) => x !== f))}><img src={url(f)} alt={f} /></button>)}
                  {adding ? <button className="pe-pillbtn" onClick={() => setAdding(false)}>Cancel</button> : <button className="pe-ic" onClick={() => setChoose('reference')} title="A picture to go by" aria-label="A picture to go by"><Feather name="image" size={15} /></button>}
                  <button className="pe-send" disabled={!whole.trim()} onClick={apply} data-testid="pe-apply" aria-label="Do it" title="Do it (↵)"><Feather name="arrow-up" size={14} strokeWidth={2.5} /></button>
                </div>
              )}
              {tool === 'brush' && (
                <div className="pe-opts">
                  {seg([['Finds the edge', !brush.lasso, () => setBrush((b) => ({ ...b, lasso: false })), 'Brush roughly: the selection finds the edge'], ['Free line', brush.lasso, () => setBrush((b) => ({ ...b, lasso: true })), 'Exactly the line you draw']])}
                  {seg([['Add', !brush.less, () => setBrush((b) => ({ ...b, less: false }))], ['Take away', brush.less, () => setBrush((b) => ({ ...b, less: true })), 'Or hold ⌥']])}
                  {!brush.lasso && <label className="pe-slider"><span>Size</span><input type="range" min={6} max={240} value={brush.size} onChange={(e) => setBrush((b) => ({ ...b, size: Number(e.target.value) }))} /></label>}
                  {held?.hand && <button className="pe-pillbtn" onClick={() => setHeld(null)}>Start again</button>}
                  {busyHand ? <span className="pe-spin" /> : !held?.hand && <span className="pe-dim">Brush over the part that should change</span>}
                </div>
              )}
              {tool === 'erase' && (
                <div className="pe-opts">
                  {eraseLayer ? <>
                    {seg([['Erase', !brush.less, () => setBrush((b) => ({ ...b, less: false }))], ['Paint back', brush.less, () => setBrush((b) => ({ ...b, less: true })), 'Or hold ⌥']])}
                    <label className="pe-slider"><span>Size</span><input type="range" min={4} max={400} value={brush.size} onChange={(e) => setBrush((b) => ({ ...b, size: Number(e.target.value) }))} /></label>
                    <label className="pe-slider"><span>Soft</span><input type="range" min={0} max={100} value={brush.soft} onChange={(e) => setBrush((b) => ({ ...b, soft: Number(e.target.value) }))} /></label>
                    <span className="pe-dim">on {eraseLayer.name}</span>
                  </> : <span className="pe-dim">Click what you want to erase from.</span>}
                  <button className="pe-btn go" onClick={() => setTool('select')}>Done</button>
                </div>
              )}
              {tool === 'frame' && frame && (
                <div className="pe-opts">
                  <div className="pe-seg">{RATIOS.map(([n, r]) => <button key={n} className={ratio === r ? 'on' : ''} onClick={() => { setRatio(r); if (r) setFrame(W / H > r ? { width: Math.round(H * r), height: H, left: Math.round((W - H * r) / 2), top: 0 } : { width: W, height: Math.round(W / r), left: 0, top: Math.round((H - W / r) / 2) }) }}>{n}</button>)}</div>
                  {ratio && <button className="pe-pillbtn" title="The whole picture stays, the rest is painted" onClick={() => setFrame(W / H > ratio ? { width: W, height: Math.round(W / ratio), left: 0, top: Math.round((H - W / ratio) / 2) } : { width: Math.round(H * ratio), height: H, left: Math.round((W - H * ratio) / 2), top: 0 })}>Around all of it</button>}
                  <span className="pe-mono">{Math.round(frame.width)} × {Math.round(frame.height)}</span>
                  <button className="pe-btn go" disabled={frame.width === W && frame.height === H && !frame.left && !frame.top} onClick={() => { const f = { left: Math.round(frame.left), top: Math.round(frame.top), width: Math.round(frame.width), height: Math.round(frame.height) }, more = beyond(f, W, H); setTool('select'); void pic.run(more ? 'Painting the new room' : 'Cropping', { action: 'frame', ...f, fill: true }, { at: [0, 0, 1, 1] }) }}>{beyond(frame, W, H) ? 'Expand' : 'Crop'}</button>
                </div>
              )}
              {tool === 'shot' && <>
                <div className="pe-tilegrid">{SHOTS.map(([id, label, icon, doing]) => <button key={id} onClick={() => { setTool('select'); void pic.run(doing, { action: 'shot', shot: id }, { at: [0, 0, 1, 1] }) }}><Feather name={icon} size={18} /><span>{label}</span></button>)}</div>
                <form className="pe-ask" onSubmit={(e) => { e.preventDefault(); const v = String(new FormData(e.currentTarget).get('shot') || '').trim(); if (v) { setTool('select'); void pic.run(`Camera: ${v}`, { action: 'shot', shot: v }, { at: [0, 0, 1, 1] }) } }}><input name="shot" className="pe-line1" placeholder="Or say where the camera stands: over the man’s shoulder" /><button className="pe-send" type="submit" aria-label="Take it" title="Take it (↵)"><Feather name="arrow-up" size={14} strokeWidth={2.5} /></button></form>
              </>}
              {tool === 'light' && <>
                <div className="pe-tilegrid lights">{LIGHTS.map(({ name, ...l }) => <button key={name} className={l.x === light.x && l.y === light.y && l.kelvin === light.kelvin && l.power === light.power && l.contrast === light.contrast ? 'on' : ''} onClick={() => setLight(l)}><i style={{ background: `radial-gradient(circle at ${l.x}% ${l.y}%, ${kelvin(l.kelvin)}, rgba(20,16,24,${0.35 + l.contrast / 200}) 72%)` }} /><span>{name}</span></button>)}</div>
                <div className="pe-opts">
                  {([['kelvin', 'Colour', 2000, 8500, 100, 'K'], ['power', 'Strength', 10, 100, 1, '%'], ['contrast', 'Contrast', 10, 100, 1, '%']] as const).map(([k, label, min, max, st, unit]) => <label key={k} className="pe-slider"><span>{label}</span><input type="range" min={min} max={max} step={st} value={light[k]} onChange={(e) => setLight((l) => ({ ...l, [k]: Number(e.target.value) }))} /><em>{light[k]} {unit}</em></label>)}
                  <button className="pe-btn go" onClick={() => { const { x, y, kelvin: kv, power, contrast } = light; setTool('select'); void pic.run('Lighting the scene', { action: 'light', light: { x, y, kelvin: kv, power, contrast } }, { at: [0, 0, 1, 1] }) }}>Light it</button>
                </div>
                <span className="pe-dim">Drag the sun in the picture to where the light should come from.</span>
              </>}
              {tool === 'style' && <>
                <div className="pe-chips">{EDITOR_STYLES.map((x) => <button key={x.label} className="pe-chipbtn" onClick={() => lookOf(x.label, x.prompt)}>{x.label}</button>)}</div>
                <span className="pe-dim">{held || (one && one.kind !== 'group' && !selGround) ? `One click, for ${held ? the(held) : one!.name}.` : 'One click, for the whole picture. Pick a thing first to change only that.'}</span>
              </>}
              <nav className="pe-tools" aria-label="Tools">
                <button onClick={addMenu} title="Something new: from the library, a file, or in words"><Feather name="plus" size={15} /><span>Add</span></button>
                <i />
                {DOCK.map((t) => <button key={t.id} className={tool === t.id ? 'on' : ''} aria-pressed={tool === t.id} onClick={() => setTool(tool === t.id ? 'select' : t.id)} title={t.tip}><Feather name={t.icon} size={15} /><span>{t.label}</span></button>)}
                <button onClick={() => { const l = one && one.kind !== 'group' ? one : ground || shown[0]?.l; if (l) doRaw(l) }} disabled={!W} title="Camera Raw"><Feather name="sliders" size={15} /><span>Raw</span></button>
              </nav>
            </div>
          )}
        </div>
      </div>

      <div className="pe-history" style={{ zoom: u }}><VersionSidebar versions={strip} selectedId={versions[current]?.id || 'first'} onSelect={(v) => { const i = versions.findIndex((x) => x.id === v.id); if (i >= 0 && i !== current && !front.length) { setHeld(null); back(() => pic.goTo(i)) } }} captions={strip.map((v) => v.filename)} follow /></div>

      {choose && (
        <div className="pe-choose" onClick={() => setChoose(null)}>
          <div onClick={(e) => e.stopPropagation()}>
            <header className="pe-cardhead"><span className="pe-cardtitle"><Feather name="image" size={14} />{choose === 'reference' ? 'A picture to go by' : choose === 'layer' ? 'A picture as a layer' : 'A picture in its place'}</span><button className="pe-ic" onClick={() => setChoose(null)} aria-label="Close"><Feather name="x" size={14} /></button></header>
            <div className="pe-grid"><button onClick={() => { uploadFor.current = choose; setChoose(null); upload.current?.click() }}><span className="pe-uploadtile"><Feather name="upload" size={18} />Upload</span></button>{pictures.filter((f) => f !== pic.picture()).map((f) => <button key={f} title={f} onClick={() => { const as = choose; setChoose(null); pictureFor(f, as) }}><img src={url(f)} alt="" loading="lazy" /><span>{f}</span></button>)}</div>
          </div>
        </div>
      )}
      {menu && createPortal(<Menu at={menu} onClose={() => setMenu(null)} />, document.body)}
      <input ref={upload} type="file" accept="image/*" multiple hidden onChange={(e) => { for (const f of e.target.files || []) void addFile(f, uploadFor.current); e.target.value = '' }} />
      {raw && createPortal(<CameraRawOverlay sessionId={sessionId} filename={pic.picture()} layer={{ layers, id: raw.id!, width: W, height: H }} onClose={() => { setRaw(null); void pic.reopen(pic.picture()) }} onSaved={(f) => { setRaw(null); void pic.reopen(f) }} />, document.body)}
    </div>
  )
}

/** A line over the picture that shows on any ground. */
function Outline({ d, dashed, fill, dim, tone }: { d: string; dashed?: boolean; fill?: boolean; dim?: boolean; /** What it goes round: a layer, or something still in the photo. */ tone?: 'layer' | 'photo' }) {
  return <g className={`line${dashed ? ' dashed' : ''}${tone ? ` ${tone}` : ''}`}><path d={d} className="halo" fill={dim ? 'rgba(0,0,0,.42)' : fill ? 'rgba(255,255,255,.16)' : 'none'} fillRule="evenodd" /><path d={d} className="ink" fill="none" /></g>
}
/** A cut-out, or what was behind it: `from` is where the thing was, `at` where it is now. */
function Cut({ cut, from, at, W, H, z, ox, oy, plain }: { cut: Cutout; from: Rect; at: Placed; W: number; H: number; z: number; ox: number; oy: number; plain?: boolean }) {
  const ref = useRef<HTMLCanvasElement | null>(null)
  useEffect(() => { const c = ref.current; if (c) { c.width = cut.bmp.width; c.height = cut.bmp.height; c.getContext('2d')!.drawImage(cut.bmp, 0, 0) } }, [cut])
  const kx = at.width / from.width, ky = at.height / from.height, left = at.left + (cut.x * W - from.left) * kx, top = at.top + (cut.y * H - from.top) * ky, c = middle(at)
  return <canvas ref={ref} className={`pe-cut${plain ? ' plain' : ''}`} style={{ left: ox + left * z, top: oy + top * z, width: cut.w * W * kx * z, height: cut.h * H * ky * z, transform: at.angle ? `rotate(${at.angle}deg)` : undefined, transformOrigin: `${(c.x - left) * z}px ${(c.y - top) * z}px` }} />
}
/** A cut-out in a new colour: its own light and shadow stay. */
function tinted(c: Cutout, colour: string): Cutout {
  const o = new OffscreenCanvas(c.bmp.width, c.bmp.height), x = o.getContext('2d')!, t = new OffscreenCanvas(1, 1).getContext('2d')!
  t.imageSmoothingQuality = 'high'; t.drawImage(c.bmp, 0, 0, 1, 1)
  const [r, g, b, a] = t.getImageData(0, 0, 1, 1).data, light = a ? (0.3 * r + 0.59 * g + 0.11 * b) / 255 : 0.5, n = parseInt(colour.slice(1), 16), want = (0.3 * (n >> 16) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255)) / 255, k = Math.round(255 * clamp((want + 0.12) / (light + 0.12), 0.15, 1))
  x.drawImage(c.bmp, 0, 0)
  x.globalCompositeOperation = 'multiply'; x.fillStyle = `rgb(${k},${k},${k})`; x.fillRect(0, 0, o.width, o.height)
  x.globalCompositeOperation = 'color'; x.fillStyle = colour; x.fillRect(0, 0, o.width, o.height)
  x.globalCompositeOperation = 'destination-in'; x.drawImage(c.bmp, 0, 0)
  return { ...c, bmp: o.transferToImageBitmap() }
}
/** A step at its place in the picture: what is being done, for how long, and the way out. */
function Working({ job, at, stage, u, seconds, stop }: { job: Job; at: React.CSSProperties & { left: number; top: number; width: number; height: number }; stage: { w: number; h: number }; u: number; seconds: number; stop: () => void }) {
  const on = job.since !== null, full = at.width > stage.w * 0.6
  return <>
    {on && <div className={`pe-shimmer${full ? ' full' : ''}`} style={at} />}
    <div className="pe-float pe-working" role="status" style={{ left: clamp(at.left + at.width / 2, 130 * u, stage.w - 130 * u), top: clamp(at.top + (full ? at.height / 2 : Math.min(at.height / 2, at.height - 20 * u)), 70 * u, stage.h - 150 * u) }}>
      {on ? <span className="pe-spin" /> : <Feather name="clock" size={13} />}
      <b>{job.label}</b>
      <span className="pe-mono">{on ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : 'next'}</span>
      {on && job.tries > 2 && <em>Google is full, still asking</em>}
      <button onClick={stop} title="Stop it: the picture stays as it was" aria-label={`Stop: ${job.label}`}><Feather name="x" size={13} /></button>
    </div>
  </>
}

const holds = (lines: Lines, x: number, y: number) => { let inIt = false; for (const l of lines) for (let i = 0, j = l.length - 1; i < l.length; j = i++) if (l[i][1] > y !== l[j][1] > y && x < ((l[j][0] - l[i][0]) * (y - l[i][1])) / (l[j][1] - l[i][1]) + l[i][0]) inIt = !inIt; return inIt }
const beyond = (f: Rect, W: number, H: number) => f.left < 0 || f.top < 0 || f.left + f.width > W || f.top + f.height > H
function keepRatio(from: Rect, r: Rect, how: string, ratio: number): Rect {
  const w = how === 'n' || how === 's' ? r.height * ratio : r.width, h = w / ratio
  return { width: w, height: h, left: how.includes('w') ? from.left + from.width - w : how === 'n' || how === 's' ? from.left + (from.width - w) / 2 : from.left, top: how.includes('n') ? from.top + from.height - h : how === 'e' || how === 'w' ? from.top + (from.height - h) / 2 : from.top }
}
/** Where the field at the thing goes: above it, below when there is no room, always in sight. */
function spot(s: Rect, stage: { w: number; h: number }, wide: number, h: number, u: number): React.CSSProperties {
  const w = Math.min(wide, stage.w - 24), left = clamp(s.left + s.width / 2 - w / 2, 12, Math.max(12, stage.w - w - 12)), above = s.top - h - 34 * u, below = s.top + s.height + 34 * u, floor = stage.h - 78 * u
  return { width: w, left, top: above > 52 * u ? above : below + h < floor ? below : clamp(s.top + 14 * u, 52 * u, Math.max(52 * u, floor - h)) }
}
