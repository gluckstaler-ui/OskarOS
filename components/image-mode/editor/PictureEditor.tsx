'use client'

/**
 * IMAGE › EDIT: the picture desk (after the two picture desk prototypes, 18 Dec 2026, and Ralph's word on them, 21 Dec).
 * Everything about one picture has its own place, nothing floats over it:
 *   the picture card   its header (file, undo, Original, zoom, Flat/Depth, Download), a strip with the tool in the hand, the
 *                      tools at its left, the picture, and THE BAR under it: what is picked and its verbs, the one field
 *                      for words, and the changes that wait, made together with APPLY;
 *   slots of the desk  LAYERS (layers, and what is in the photo with a tick each; MAKE LAYERS at its foot makes all that
 *                      are ticked in one go), HISTORY, RECIPES, and PICKED with DEVELOP in the right column.
 * By hand is at once (move, size, turn, eye, lock, opacity, erase, develop, crop). What Nano Banana does waits in the bar,
 * shows at its place what it will look like (the hole closed, the thing at its new place, its new colour) and is made with
 * APPLY: changes of one layer that touch each other in one step, the others side by side.
 * Sizes grow with the card (`--pe-u`): Ralph works at 1934 and at 3887 px.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { alike } from '@/lib/layer-places'
import { Feather, type FeatherName } from '@/components/Feather'
import { EDITOR_STYLES } from '@/lib/image-presets'
import type { EditStep, Light } from '@/lib/layer-edits'
import type { LayersAction } from '@/lib/layers'
import { meet, touched } from '@/lib/layer-places'
import type { LayerState } from '@/lib/types'
import { CameraRawOverlay } from '../CameraRawTool'
import { Colour } from './Colour'
import { EDITOR_CSS } from './css'
import { Explode, FRONT, type Turn } from './Explode'
import { around, blockOf, carried, clamp, contour, duplicated, grouped, isIn, leaves, middle, normal, ordered, pathOf, removed, resized, roots, seen, snapped, spun, ungrouped, within, type Guide, type Placed, type Point, type Rect } from './geometry'
import { History } from './History'
import { LayerPanel, type Align, type LayerPanelProps } from './LayerPanel'
import { Picked } from './Picked'
import { Recipes } from './Recipes'
import { Menu, type MenuAt, type MenuItem } from './Menu'
import type { Cutout, Lines, Shape } from './select'
import { useEraser } from './useEraser'
import { usePicture, type Box, type Job, type Thing } from './usePicture'

type Tool = 'select' | 'brush' | 'erase' | 'frame' | 'shot' | 'light' | 'style'
const KEYS: Record<string, Tool> = { v: 'select', b: 'brush', w: 'brush', e: 'erase', c: 'frame', s: 'shot', l: 'light', y: 'style' }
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
/** Room around the picture inside its stage; `u`: how much larger everything is drawn. */
const roomIn = (w: number, h: number, u: number) => (w < 600 || h < 400 ? { left: 10, right: 10, top: 10, bottom: 10 } : { left: 18 * u, right: 18 * u, top: 30 * u, bottom: 18 * u })
const kelvin = (k: number) => (k < 2800 ? '#ff9a3c' : k < 3800 ? '#ffc26b' : k < 5000 ? '#ffe2b0' : k < 6200 ? '#ffffff' : k < 7500 ? '#bcd8ff' : '#8fb8ff')

/** Where a step happens: the thing or area, its outline, the layer it is in. */
interface Target { label?: string; box: Box; outline?: Lines; layer?: string; /** Its name in the selection worker, when its outline is known there. */ name?: string }
/** What a step will look like, until it is made: the hole closed, the cut-out at its new place or in its new colour. */
interface Ghost { key: string; gap?: Cutout | null; cut?: Cutout | null; from?: Rect; at?: Placed }
/** A change for Nano Banana that waits for APPLY: what it does, where, and what it will look like meanwhile. */
interface Waiting { id: number; label: string; act: LayersAction; at: Box; /** A later change of the same kind to the same thing takes its place. */ same: string }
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
  /** The desk's cards the editor fills: the layers, the history, the recipes, and what is picked (right column). */
  slots: { layers: HTMLElement | null; history: HTMLElement | null; recipes: HTMLElement | null; picked: HTMLElement | null }
  /** The right column is to show what is picked (Develop lives there). */
  onPicked?: () => void
  /** Saved: the picture's name now (a flat picture becomes a layered one beside it). */
  onChanged: (picture: string) => void
  /** More room for the picture: the chat steps aside. */
  wide?: boolean
  onWide?: () => void
}

export function PictureEditor({ sessionId, filename, pictures, slots, onPicked, onChanged, wide, onWide }: PictureEditorProps) {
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
  const [raw, setRaw] = useState<LayerState | null>(null), [rawStage, setRawStage] = useState<HTMLElement | null>(null)
  const [clock, setClock] = useState(0)
  const [space, setSpace] = useState(false)
  const [dropping, setDropping] = useState(false)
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
  useEffect(() => { setPicks([]); setHeld(null); setInside(null); setHover(null); setDraft(null); setGhosts([]); setMarks([]); setSay(''); setRefs([]); setWaiting([]); setTool('select'); setSpace3(false); setView({ zoom: null, cx: 0, cy: 0 }) }, [filename, sessionId])
  // what is gone can't be picked
  useEffect(() => {
    setPicks((p) => (p.every((id) => layers.some((l) => l.id === id)) ? p : p.filter((id) => layers.some((l) => l.id === id))))
    setHeld((h) => (h?.layer && layers.length && !layers.some((l) => l.id === h.layer) ? null : h))
  }, [layers])
  // (the cut-out belongs to its name: it may be there before this runs)
  useEffect(() => { setColour(false) }, [held?.name])
  useEffect(() => { setColour(false); setSay('') }, [picks])
  // made, or failed: the real picture is there
  useEffect(() => { setGhosts((g) => { const keep = g.filter((x) => x.key[0] === 'w' || jobs.some((j) => `j${j.id}` === x.key)); return keep.length === g.length ? g : keep }) }, [jobs])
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
  const fit = W && stage.w ? Math.min((room.w * stage.dpr) / span.w, (room.h * stage.dpr) / span.h, stage.dpr * 3) : 1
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
  const inPhoto = (l: LayerState | null) => { const k = pic.thingsOf(l), up = l ? layers.filter((x) => x.hole?.in === l.id) : []; return up.length ? { ...k, things: k.things.filter((t) => !up.some((x) => alike({ label: x.name, box: box01(x.hole!) }, t))) } : k }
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
  // ── what Nano Banana is to do: collected, seen at its place, made together with APPLY (by hand is at once) ──
  const [waiting, setWaiting] = useState<Waiting[]>([]), waits = useRef(1), wantApply = useRef(false)
  // (⌘↵ with words in the field: they join first, then all are made)
  useEffect(() => { if (wantApply.current && waiting.length) { wantApply.current = false; applyAll() } }) // eslint-disable-line react-hooks/exhaustive-deps
  const wait = (w: Omit<Waiting, 'id'>, look?: (key: string) => void) => {
    const id = waits.current++
    setWaiting((q) => { const gone = q.filter((x) => x.same === w.same); if (gone.length) setGhosts((g) => g.filter((x) => !gone.some((y) => x.key === `w${y.id}`))); return [...q.filter((x) => x.same !== w.same), { ...w, id }] })
    look?.(`w${id}`)
  }
  const drop = (id: number) => { setWaiting((q) => q.filter((x) => x.id !== id)); setGhosts((g) => g.filter((x) => x.key !== `w${id}`)) }
  const dropAll = () => { setWaiting([]); setGhosts((g) => g.filter((x) => x.key[0] !== 'w')) }
  /** All that waits, in one go: changes of one layer that touch each other are one step, the model sees them together; the
   *  others run side by side; what concerns the whole picture comes after them. */
  const applyAll = () => {
    const q = waiting
    if (!q.length) return
    setWaiting([])
    const edits = q.filter((w) => w.act.action === 'change' && w.act.edits?.length && !w.act.prompt), rest = q.filter((w) => !edits.includes(w)), groups: Waiting[][] = []
    for (const w of edits) {
      const a = w.act as Extract<LayersAction, { action: 'change' }>, near = groups.filter((g) => (g[0].act as typeof a).layer === a.layer && g.some((x) => meet(touched((x.act as typeof a).edits!), touched(a.edits!))))
      for (const g of near) groups.splice(groups.indexOf(g), 1)
      groups.push([...near.flat(), w])
    }
    const go = (members: Waiting[], label: string, act: LayersAction, at: Box) => void pic.run(label, act, { at, id: (n) => setGhosts((g) => g.map((x) => (members.some((m) => x.key === `w${m.id}`) ? { ...x, key: `j${n}` } : x))) })
    for (const g of groups) {
      const a = g[0].act as Extract<LayersAction, { action: 'change' }>, refsOf = [...new Set(g.flatMap((w) => (w.act as typeof a).references || []))]
      go(g, g.length > 1 ? `${g.length} changes` : g[0].label, { action: 'change', ...(a.layer ? { layer: a.layer } : {}), edits: g.flatMap((w) => (w.act as typeof a).edits!), ...(refsOf.length ? { references: refsOf } : {}) }, [Math.min(...g.map((w) => w.at[0])), Math.min(...g.map((w) => w.at[1])), Math.max(...g.map((w) => w.at[2])), Math.max(...g.map((w) => w.at[3]))])
    }
    for (const w of rest) go([w], w.label, w.act, w.at)
  }
  /** Made to belong where it is now: contact, shadow, light, and what stands in front of it. Asked for, never by itself. */
  const doSeat = (l: LayerState) => { setMoved(null); wait({ label: `Fit in the ${l.name.toLowerCase()}`, act: { action: 'fit', layer: l.id! }, at: at01([l.id!])!, same: `fit ${l.id}` }) }
  const [moved, setMoved] = useState<string | null>(null)
  const doVector = (l: LayerState) => void pic.run(`${l.name} into shapes`, { action: 'vector', layer: l.id! }, { at: at01([l.id!]) })
  const doRaw = (l: LayerState) => { pic.flush(); onPicked?.(); setRaw(l) }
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
  const isMarked = (t: Mark) => marks.some((m) => alike(m, t))
  const mark = (ts: Mark[], on: boolean) => setMarks((m) => [...m.filter((x) => !ts.some((t) => alike(x, t))), ...(on ? ts.map(({ label, box }) => ({ label, box })) : [])])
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
    void pic.run(`Painting what is behind the ${open.map((l) => l.name.toLowerCase()).join(', ')}`, { action: 'heal', layers: open.map((l) => l.id!), at: boxes, ...(open.every((l) => l.hole!.in === open[0].hole!.in) ? { ground: open[0].hole!.in } : {}) }, { at: box01(around(open.map((l) => l.hole!))), behind: true }).then((r) => { if (!r) setUnpainted((s) => new Set([...s, ...open.map((l) => l.hole!.file)])) })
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
  const foresee = async (key: string, t: Target, kind: EditStep['kind'], at?: Placed, colour?: string) => {
    if (!t.name) return
    const l = layers.find((x) => x.id === t.layer), from = px(t.box)
    const [g, c] = await Promise.all([kind === 'color' ? null : gap?.name === t.name ? gap : gapOf(t.name, l), kind === 'remove' ? null : cut?.name === t.name ? cut : liftOf(t.name, l)])
    setGhosts((list) => [...list.filter((x) => x.key !== key), { key, gap: g, cut: c && kind === 'color' ? tinted(c, colour!) : c, from, at: at || from }])
  }
  /** A change of one thing for Nano Banana: it waits, and shows meanwhile what it will look like. */
  const change = (t: Target, e: { kind: EditStep['kind']; text?: string; to?: Box; angle?: number }, label: string, at?: Placed) => {
    const where = e.to ? [Math.min(t.box[0], e.to[0]), Math.min(t.box[1], e.to[1]), Math.max(t.box[2], e.to[2]), Math.max(t.box[3], e.to[3])] as Box : t.box
    const words = e.kind === 'prompt', key = `${t.layer || ''} ${t.label || 'area'} ${t.box.map((v) => v.toFixed(3)).join(',')}`
    wait({ label, at: where, same: words ? `${key} words ${waits.current}` : `${key} ${e.kind === 'remove' ? 'move' : e.kind}`, act: { action: 'change', ...(t.layer ? { layer: t.layer } : {}), edits: [{ ...(t.label ? { label: t.label } : {}), box: t.box, ...(t.outline ? { outline: t.outline } : {}), ...e }], ...(words && refs.length ? { references: refs } : {}) } }, (k) => { if (!words) void foresee(k, t, e.kind, at, e.text) })
    if (words) setRefs([])
  }
  /** Let go at another place, size or angle: there it sits. A logo keeps its own pixels. */
  const settle = (h: Held) => {
    const b = box01(h.from), to = box01(h.at), still = to.every((v, i) => Math.abs(v - b[i]) < 0.002) && !h.at.angle
    if (still) { setHeld((x) => x && { ...x, at: x.from }); return }
    setHeld(null); setSay('')
    if (!h.flat) { change(targetOf(h), { kind: 'move', to, angle: h.at.angle || undefined }, `Move ${the(h)}`, h.at); return }
    const kx = h.at.width / h.from.width, ky = h.at.height / h.from.height
    void asLayer(h, (x) => pic.arrange((ls) => ls.map((l) => (l.id === x.id ? { ...l, left: Math.round(h.at.left + (l.left! - h.from.left) * kx), top: Math.round(h.at.top + (l.top! - h.from.top) * ky), width: Math.round(l.width! * kx), height: Math.round(l.height! * ky), angle: h.at.angle || undefined } : l)), `${h.label} moved`, 0))
  }
  const doPrompt = (l: LayerState, text: string) => { const g = isGround(l), b = at01([l.id!])!; wait({ label: `${l.name}: ${text}`, at: b, same: `${l.id} words ${waits.current}`, act: { action: 'change', layer: l.id!, ...(g ? { prompt: text } : { edits: [{ label: l.name, box: b, kind: 'prompt' as const, text }] }), ...(refs.length ? { references: refs } : {}) } }); setRefs([]) }
  const doRecolour = (l: LayerState, c: string) => { const b = at01([l.id!])!; wait({ label: `${l.name} in ${c.toUpperCase()}`, at: b, same: `${l.id} color`, act: { action: 'change', layer: l.id!, edits: [{ label: l.name, box: b, kind: 'color', text: c, outline: linesOf(l) }] } }) }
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
    { label: 'Remove', icon: 'trash-2', keys: '⌫', danger: true, do: () => { setHeld(null); change(targetOf(h), { kind: 'remove' }, `Remove ${the(h)}`) } },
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
  /** The words of the bar: for the picked thing, the picked layer, or the whole picture. Enter puts them with the changes. */
  const words = () => {
    const text = say.trim(), h = held
    if (!text) return
    setSay('')
    if (adding) { setAdding(false); wait({ label: `Add ${text}`, at: [0, 0, 1, 1], same: `add ${waits.current}`, act: { action: 'add', prompt: text } }); return }
    if (h) change(targetOf(h), { kind: 'prompt', text }, `${h.own ? 'Selection' : h.label}: ${text}`)
    else if (one && one.kind !== 'group' && !isGround(one)) doPrompt(one, text)
    else { wait({ label: text, at: [0, 0, 1, 1], same: `whole ${waits.current}`, act: { action: 'change', prompt: text, ...(refs.length ? { references: refs } : {}) } }); setRefs([]) }
  }
  const recolour = (c: string) => {
    const h = held
    setColour(false)
    if (h) change(targetOf(h), { kind: 'color', text: c }, `${h.own ? 'Selection' : h.label} in ${c.toUpperCase()}`)
    else if (one) doRecolour(one, c)
  }
  /** A thing goes from the photo (Nano Banana, it waits); a layer is deleted at once. */
  const remove = () => { const h = held; if (h) { setHeld(null); change(targetOf(h), { kind: 'remove' }, `Remove ${the(h)}`) } else doDelete() }
  const lookOf = (name: string, prompt: string) => {
    const h = held
    if (h) change(targetOf(h), { kind: 'prompt', text: prompt }, `${h.label}: ${name}`)
    else if (one && one.kind !== 'group' && !isGround(one)) doPrompt(one, prompt)
    else wait({ label: name, at: [0, 0, 1, 1], same: 'style', act: { action: 'change', prompt } })
  }
  const shoot = (id: string, label: string) => { setTool('select'); wait({ label: `Camera: ${label}`, at: [0, 0, 1, 1], same: 'shot', act: { action: 'shot', shot: id } }) }
  const relight = () => { const { x, y, kelvin: kv, power, contrast } = light; setTool('select'); wait({ label: 'New light', at: [0, 0, 1, 1], same: 'light', act: { action: 'light', light: { x, y, kelvin: kv, power, contrast } } }) }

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
    if (field && !root.current?.contains(t) && !Object.values(slots).some((s) => s?.contains(t))) return
    // an empty field leaves the keys to what is picked: nothing has to be clicked away first
    const writing = field && (!!(t as HTMLInputElement).value || t.tagName === 'SELECT'), cmd = e.metaKey || e.ctrlKey, k = e.key.toLowerCase()
    const go = (f: () => void) => { e.preventDefault(); f() }
    // ⌘↵: what is in the field joins the changes, and all are made
    if (cmd && e.key === 'Enter') return go(() => { if (say.trim()) wantApply.current = true; if (say.trim()) words(); else applyAll() })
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
  /** The things a step is at work on, and what their card says meanwhile. */
  const working = new Map(jobs.flatMap((j) => { const step = j.same ? JSON.parse(j.same) as { action: string; box?: Box; things?: { box: Box }[]; edits?: { box: Box }[] } : null, boxes = step ? [step.box, ...(step.things || []).map((x) => x.box), ...(step.edits || []).map((x) => x.box)].flatMap((b) => (b ? [b] : [])) : []; return [ground, insideLayer].flatMap((l) => (l ? pic.thingsOf(l).things : [])).filter((t) => boxes.some((b) => b.every((v, i) => Math.abs(v - t.box[i]) < 0.003))).map((t) => [t.name, j.since === null ? 'Next' : step!.action === 'cut' || step!.action === 'split' ? 'Lifting out' : 'Changing'] as const) }))

  const handles = (free8: boolean) => <>{['nw', 'ne', 'sw', 'se', ...(free8 ? ['n', 's', 'e', 'w'] : [])].map((h) => <i key={h} className={`h ${h}`} data-how={h} />)}<i className="turn" data-how="turn" /></>
  const seg = (items: [string, boolean, () => void, string?][]) => <div className="pe-seg">{items.map(([l, a, f, tip]) => <button key={l} className={a ? 'on' : ''} onClick={f} title={tip}>{l}</button>)}</div>
  const lookNow = insideLayer ? pic.thingsOf(insideLayer) : ground ? pic.thingsOf(ground) : null

  const exportItems: MenuItem[] = [{ label: 'Photoshop file, all layers', icon: 'layers', off: !isLayered, do: () => void pic.run('Writing the Photoshop file', { action: 'psd' }).then((r) => { if (r) fetchFile(r.files[0]) }) }, { label: 'The picture as it looks', icon: 'image', do: () => fetchFile(pic.picture()) }, ...(one && one.kind !== 'group' ? [{ label: `${one.name} alone, cut out`, icon: 'download' as const, do: () => fetchFile(one.svg || one.file, `${one.name}.${(one.svg || one.file).split('.').pop()}`) }] : []), ...(picks.length ? [{ label: `${names(tops)} to the library`, icon: 'folder-plus' as const, off: !isLayered, do: () => doExport(tops) }] : [])]
  const panelProps: LayerPanelProps = {
    layers, flat: !isLayered, W, H, picks, pick, hover: hover?.layer || null, setHover: (id) => setHover(id ? { layer: id } : null), url, arrange: pic.arrange,
    photo: insideLayer && insideLayer.id !== ground?.id ? { of: insideLayer, look: inPhoto(insideLayer), ground: false } : ground && !ground.locked ? { of: ground, look: inPhoto(ground), ground: true } : null,
    heldThing: held?.name || null, hoverThing: hover?.thing?.name || null, onThing: (t) => setHover(t ? { thing: t } : null), pickThing: (t, l) => { setSpace3(false); setTool('select'); hold(t, l) },
    marked: isMarked, mark, makeLayers, colourThing: (t, l) => { setSpace3(false); setTool('select'); hold(t, l); setTimeout(() => setColour(true), 0) }, removeThing: (t, l) => { setHeld(null); change(targetOf(heldOf(t, l)), { kind: 'remove' }, `Remove the ${t.label.toLowerCase()}`) },
    thingMenu: (t, l) => itemsForThing(heldOf(t, l)), busy: (name) => working.get(name) || null, lookAgain: () => pic.look(insideLayer || ground, true), leave: () => setInside(null), behind: (l) => (!l.hole ? null : unpainted.has(l.hole.file) ? 'failed' : 'painting'), paintBehind, natural: (l) => solidOf(l)?.own,
    doing: { seat: () => { if (one) doSeat(one) }, open: () => { if (one) { const id = one.id!; setPicks([]); setInside(id) } }, vector: () => void asLayer(held, doVector), raw: () => void asLayer(held, doRaw), erase: () => { setSpace3(false); void asLayer(held, () => setTool('erase')) }, replace: () => void asLayer(held, (l) => setChoose({ replace: l.id! })), upscale: () => void asLayer(held, doUpscale), order: doOrder, align: doAlign, flip: doFlip, merge: doMerge, ungroup: doUngroup, group: doGroup, duplicate: () => { const h = held; if (h) void asLayer(h, (l) => { pic.arrange((ls) => duplicated(ls, [l.id!]).layers, `Duplicated: ${l.name}`, 0) }); else doDuplicate() }, remove, add: addMenu, download: (e) => setMenu({ x: e.clientX, y: e.clientY, items: exportItems }) },
    menu: (e, items) => setMenu({ x: e.clientX, y: e.clientY, items }), itemsFor, renaming, setRenaming,
  }
  /** What the bar is about now, and what can be done with it there. */
  const target = held ? { name: held.own ? 'Selection' : held.label, sub: held.own ? 'picked by hand' : 'in the photo', tone: 'photo' }
    : chosen.length > 1 ? { name: `${chosen.length} layers`, sub: 'layers', tone: 'layer' }
    : one && !selGround ? { name: one.name, sub: one.kind === 'group' ? 'group' : 'layer', tone: 'layer' }
    : { name: 'Whole picture', sub: '', tone: 'whole' }
  const verb = (icon: FeatherName, label: string, f: () => void, o: { nb?: boolean; tip?: string; on?: boolean; off?: boolean } = {}) => <button key={label} className={`pe-verb${o.nb ? ' nb' : ''}${o.on ? ' on' : ''}`} onClick={f} disabled={o.off} title={o.tip}><Feather name={icon} size={14} />{label}</button>
  const NB = { nb: true }
  const verbs = held ? [
    verb('droplet', 'Colour', () => setColour(true), { ...NB, tip: 'A new colour; it waits with the changes' }),
    verb('trash-2', 'Remove', remove, { ...NB, tip: 'Out of the picture, what was behind it painted; it waits with the changes (⌫)' }),
    held.own ? verb('layers', 'Make it a layer', () => void asLayer(held), { tip: 'At once, with its own pixels' }) : verb(heldMarked ? 'check' : 'layers', heldMarked ? 'Will be a layer' : 'Make a layer', () => mark([{ label: held.label, box: box01(held.from) }], !heldMarked), { on: heldMarked, tip: 'Tick it: all that are ticked become layers together, with the button at the bottom of the list' }),
    verb('more-horizontal', 'More', () => { const b = root.current?.querySelector('.pe-deskbar')?.getBoundingClientRect(); setMenu({ x: (b?.left || 0) + 40, y: (b?.top || 0) - 8, items: itemsForThing(held) }) }),
  ] : chosen.length > 1 ? [
    verb('folder-plus', 'Group', doGroup), verb('git-merge', 'Merge', doMerge), verb('copy', 'Duplicate', doDuplicate), verb('trash-2', 'Delete', doDelete),
  ] : one && !selGround ? [
    ...(one.kind !== 'group' ? [verb('droplet', 'Colour', () => setColour(true), { ...NB, tip: 'A new colour; it waits with the changes' })] : []),
    ...(one.kind !== 'group' && one.kind !== 'vector' && !one.graphic ? [verb('target', 'Fit in', () => doSeat(one), { ...NB, on: moved === one.id, tip: 'Nano Banana seats it where it stands now: contact, shadow, light; it waits with the changes' })] : []),
    ...(one.kind !== 'group' ? [verb('feather', 'Erase', () => setTool('erase'), { tip: 'Rub out parts of it by hand, at once (E)' }), verb('sliders', 'Develop', () => doRaw(one), { tip: 'Camera Raw on this layer alone, at once' })] : []),
    verb('copy', 'Duplicate', doDuplicate), verb('trash-2', 'Delete', doDelete, { tip: 'At once (⌫)' }),
    verb('more-horizontal', 'More', () => { const b = root.current?.querySelector('.pe-deskbar')?.getBoundingClientRect(); setMenu({ x: (b?.left || 0) + 40, y: (b?.top || 0) - 8, items: itemsFor(one.id!) }) }),
  ] : [
    verb('camera', 'Camera', () => setTool('shot'), { ...NB, on: tool === 'shot', tip: 'The same moment from another camera' }),
    verb('sun', 'Light', () => setTool('light'), { ...NB, on: tool === 'light', tip: 'New light for the scene' }),
    verb('plus', 'Add something', () => { setAdding(true); requestAnimationFrame(() => sayRef.current?.focus()) }, { ...NB, on: adding, tip: 'Something new in the scene, on a layer of its own' }),
    verb('image', 'A picture as a layer', () => setChoose('layer')),
    verb('sliders', 'Develop', () => { const l = ground || shown[0]?.l; if (l) doRaw(l) }, { tip: 'Camera Raw on the whole picture, at once' }),
  ]
  const hint = tool !== 'select' ? null : held ? `${held.own ? 'The selection' : `The ${held.label.toLowerCase()}`} is still part of the photo. Drag it to move it in the scene. Colour, Remove and your words wait below until Apply.`
    : one && !selGround ? `${one.name} is a layer: drag, scale and turn it at once. Fit in lets Nano Banana seat it where it stands.`
    : 'Point at anything: everything in the picture answers. Click picks it, a click beside it lets go. The wheel zooms, space pans.'
  const RAIL: { id: Tool; label: string; icon: FeatherName; key: string }[] = [
    { id: 'select', label: 'Pick', icon: 'mouse-pointer', key: 'V' }, { id: 'brush', label: 'Area', icon: 'edit-3', key: 'B' }, { id: 'erase', label: 'Erase', icon: 'feather', key: 'E' }, { id: 'frame', label: 'Frame', icon: 'crop', key: 'C' },
    { id: 'light', label: 'Light', icon: 'sun', key: 'L' }, { id: 'shot', label: 'Camera', icon: 'camera', key: 'S' }, { id: 'style', label: 'Style', icon: 'droplet', key: 'Y' },
  ]
  const thingSize = held ? { width: held.from.width, height: held.from.height } : null

  return (
    <div className={`pe${wide ? ' wide' : ''}`} ref={root} data-testid="picture-editor">
      <style>{EDITOR_CSS}</style>
      {slots.layers && createPortal(<LayerPanel {...panelProps} />, slots.layers)}
      {slots.history && createPortal(<History versions={versions} first={filename} go={(i) => { if (i !== current && !front.length) { setHeld(null); back(() => pic.goTo(i)) } }} url={url} jobs={jobs} seconds={seconds} stop={pic.stop} />, slots.history)}
      {slots.recipes && createPortal(<Recipes target={held ? `the ${held.label.toLowerCase()}` : one && !selGround && one.kind !== 'group' ? one.name : 'the whole picture'} use={lookOf} />, slots.recipes)}
      {slots.picked && !raw && createPortal(<Picked panel={panelProps} thing={held && thingSize ? { label: held.own ? 'Selection' : held.label, own: !!held.own, ...thingSize, marked: heldMarked, toggle: () => mark([{ label: held.label, box: box01(held.from) }], !heldMarked), layerNow: () => void asLayer(held) } : null} whole={{ file: isLayered ? pic.picture().replace(/\.[^.]+$/, '.psd') : pic.picture(), width: W, height: H, layers: layers.filter((l) => l.kind !== 'group').length, versions: Math.max(1, versions.length) }} develop={W ? { name: held ? (held.own ? 'Selection' : held.label) : one && one.kind !== 'group' && !selGround ? one.name : 'whole picture', go: () => { if (held) { void asLayer(held, doRaw); return } const l = one && one.kind !== 'group' ? one : ground || shown[0]?.l; if (l) doRaw(l) } } : null} />, slots.picked)}

      <header className="pe-head">
        <span className="pe-name" title={`${pic.picture()} · ${W} × ${H}`}><b>{isLayered ? pic.picture().replace(/\.[^.]+$/, '.psd') : pic.picture()}</b>{(held || one) && <em> › {target.name}</em>}</span>
        {W > 0 && <span className="pe-facts">{W} × {H} · {layers.filter((l) => l.kind !== 'group').length} {layers.filter((l) => l.kind !== 'group').length === 1 ? 'layer' : 'layers'}</span>}
        <span className="pe-grow" />
        <div className="pe-group"><button className="pe-ic" disabled={!!front.length || (current <= 0 && !pic.canUndo)} onClick={() => back(pic.undo)} title="Undo (⌘Z)" aria-label="Undo"><Feather name="corner-up-left" size={15} /></button><button className="pe-ic" disabled={!!front.length} onClick={() => back(pic.redo)} title="Redo (⇧⌘Z)" aria-label="Redo"><Feather name="corner-up-right" size={15} /></button></div>
        {doc?.original && versions.length > 1 && !space3 && <button className="pe-pillbtn" onPointerDown={() => setBefore(true)} onPointerUp={() => setBefore(false)} onPointerLeave={() => setBefore(false)} title="Hold to see the original (O)">Original</button>}
        <div className="pe-group"><button className="pe-ic" onClick={() => step(-1)} title="Zoom out (−)" aria-label="Zoom out"><Feather name="minus" size={15} /></button><span className="pe-zoom">{zoom < 0.1 ? (zoom * 100).toFixed(1) : Math.round(zoom * 100)} %</span><button className="pe-ic" onClick={() => step(1)} title="Zoom in (+)" aria-label="Zoom in"><Feather name="plus" size={15} /></button></div>
        <button className="pe-pillbtn" onClick={() => zoomTo(null)} title="All of it (0)">Fit</button>
        <button className="pe-pillbtn" onClick={() => zoomTo(1)} title="Every pixel of the picture (1)">100 %</button>
        {shown.length > 1 && seg([['Flat', !space3, () => setSpace3(false), 'The picture'], ['Depth', space3, () => { setTool('select'); setSpace3(true) }, 'The layers stand apart (D)']])}
        <button className="pe-pillbtn" onClick={(e) => setMenu({ x: e.clientX, y: e.clientY + 18, items: exportItems })} title="Download: as a Photoshop file with its layers, as it looks, or the picked layer alone" aria-label="Download"><Feather name="download" size={14} /><span className="pe-wordy">Download</span></button>
        {onWide && <button className="pe-ic" onClick={onWide} title={wide ? 'Everything back (F)' : 'Only the picture (F)'} aria-label={wide ? 'Everything back' : 'Only the picture'}><Feather name={wide ? 'minimize-2' : 'maximize-2'} size={15} /></button>}
      </header>

      <div className={`pe-strip${tool === 'shot' || tool === 'light' || tool === 'style' ? ' tall' : ''}`}>
        <span className="pe-label">{RAIL.find((t) => t.id === tool)?.label}</span>
        {space3 ? <>
          <label className="pe-slider"><span>Apart</span><input type="range" min={0} max={320} value={depth} onChange={(e) => setDepth(Number(e.target.value))} /><em>{depth}</em></label>
          <button className="pe-pillbtn" onClick={() => { setTurn(FRONT); setDepth(80) }}>Front again</button>
          <span className="pe-dim">Drag to turn it, click a layer to pick it.</span>
        </> : tool === 'select' ? <span className="pe-dim">{hint}</span>
        : tool === 'brush' ? <>
          {seg([['Finds the edge', !brush.lasso, () => setBrush((b) => ({ ...b, lasso: false })), 'Brush roughly: the selection finds the edge'], ['Free line', brush.lasso, () => setBrush((b) => ({ ...b, lasso: true })), 'Exactly the line you draw']])}
          {seg([['Add', !brush.less, () => setBrush((b) => ({ ...b, less: false }))], ['Take away', brush.less, () => setBrush((b) => ({ ...b, less: true })), 'Or hold ⌥']])}
          {!brush.lasso && <label className="pe-slider"><span>Size</span><input type="range" min={6} max={240} value={brush.size} onChange={(e) => setBrush((b) => ({ ...b, size: Number(e.target.value) }))} /></label>}
          {held?.hand && <button className="pe-pillbtn" onClick={() => setHeld(null)}>Start again</button>}
          {busyHand ? <span className="pe-spin" /> : <span className="pe-dim">Paint over a place: only that place is changed.</span>}
        </> : tool === 'erase' ? <>
          {eraseLayer ? <>
            {seg([['Erase', !brush.less, () => setBrush((b) => ({ ...b, less: false }))], ['Paint back', brush.less, () => setBrush((b) => ({ ...b, less: true })), 'Or hold ⌥']])}
            <label className="pe-slider"><span>Size</span><input type="range" min={4} max={400} value={brush.size} onChange={(e) => setBrush((b) => ({ ...b, size: Number(e.target.value) }))} /></label>
            <label className="pe-slider"><span>Soft</span><input type="range" min={0} max={100} value={brush.soft} onChange={(e) => setBrush((b) => ({ ...b, soft: Number(e.target.value) }))} /></label>
            <span className="pe-dim">on {eraseLayer.name}, at once</span>
          </> : <span className="pe-dim">Pick the layer to rub out from: what lies below shows through.</span>}
          <button className="pe-btn go" onClick={() => setTool('select')}>Done</button>
        </> : tool === 'frame' && frame ? <>
          <div className="pe-seg">{RATIOS.map(([n, r]) => <button key={n} className={ratio === r ? 'on' : ''} onClick={() => { setRatio(r); if (r) setFrame(W / H > r ? { width: Math.round(H * r), height: H, left: Math.round((W - H * r) / 2), top: 0 } : { width: W, height: Math.round(W / r), left: 0, top: Math.round((H - W / r) / 2) }) }}>{n}</button>)}</div>
          {ratio && <button className="pe-pillbtn" title="The whole picture stays, the rest is painted" onClick={() => setFrame(W / H > ratio ? { width: W, height: Math.round(W / ratio), left: 0, top: Math.round((H - W / ratio) / 2) } : { width: Math.round(H * ratio), height: H, left: Math.round((W - H * ratio) / 2), top: 0 })}>Around all of it</button>}
          <span className="pe-mono">{Math.round(frame.width)} × {Math.round(frame.height)}</span>
          <span className="pe-grow" />
          {beyond(frame, W, H)
            ? <button className="pe-btn go" onClick={() => { const f = { left: Math.round(frame.left), top: Math.round(frame.top), width: Math.round(frame.width), height: Math.round(frame.height) }; setTool('select'); wait({ label: 'Go on beyond the edge', at: [0, 0, 1, 1], same: 'frame', act: { action: 'frame', ...f, fill: true } }) }} title="Nano Banana paints the new room: it waits with the changes">Go on beyond the edge</button>
            : <button className="pe-btn go" disabled={frame.width === W && frame.height === H && !frame.left && !frame.top} onClick={() => { const f = { left: Math.round(frame.left), top: Math.round(frame.top), width: Math.round(frame.width), height: Math.round(frame.height) }; setTool('select'); void pic.run('Cropping', { action: 'frame', ...f, fill: true }, { at: [0, 0, 1, 1] }) }}>Crop</button>}
        </> : tool === 'shot' ? <>
          <div className="pe-tilegrid">{SHOTS.map(([id, label, icon]) => <button key={id} onClick={() => shoot(id, label)}><Feather name={icon} size={18} /><span>{label}</span></button>)}</div>
          <form className="pe-ask slim" onSubmit={(e) => { e.preventDefault(); const v = String(new FormData(e.currentTarget).get('shot') || '').trim(); if (v) shoot(v, v) }}><input name="shot" className="pe-line1" placeholder="Or say where the camera stands: over the man’s shoulder" /><button className="pe-send" type="submit" aria-label="With the changes" title="With the changes (↵)"><Feather name="arrow-up" size={14} strokeWidth={2.5} /></button></form>
          <span className="pe-dim">A new camera makes a new picture: the layers do not come along, the logo stays.</span>
        </> : tool === 'light' ? <>
          <div className="pe-tilegrid lights">{LIGHTS.map(({ name, ...l }) => <button key={name} className={l.x === light.x && l.y === light.y && l.kelvin === light.kelvin && l.power === light.power && l.contrast === light.contrast ? 'on' : ''} onClick={() => setLight(l)}><i style={{ background: `radial-gradient(circle at ${l.x}% ${l.y}%, ${kelvin(l.kelvin)}, rgba(20,16,24,${0.35 + l.contrast / 200}) 72%)` }} /><span>{name}</span></button>)}</div>
          {([['kelvin', 'Colour', 2000, 8500, 100, 'K'], ['power', 'Strength', 10, 100, 1, '%'], ['contrast', 'Contrast', 10, 100, 1, '%']] as const).map(([k, label, min, max, st, unit]) => <label key={k} className="pe-slider"><span>{label}</span><input type="range" min={min} max={max} step={st} value={light[k]} onChange={(e) => setLight((l) => ({ ...l, [k]: Number(e.target.value) }))} /><em>{light[k]} {unit}</em></label>)}
          <span className="pe-dim">Drag the lamp in the picture.</span>
          <span className="pe-grow" />
          <button className="pe-btn go" onClick={relight} title="It waits with the changes">Add this light</button>
        </> : tool === 'style' ? <>
          <div className="pe-chips">{EDITOR_STYLES.map((x) => <button key={x.label} className="pe-chipbtn" onClick={() => lookOf(x.label, x.prompt)}>{x.label}</button>)}</div>
          <span className="pe-dim">{held || (one && one.kind !== 'group' && !selGround) ? `For ${held ? the(held) : one!.name} only.` : 'For the whole picture. Pick a thing first to change only that.'} It waits with the changes.</span>
        </> : null}
      </div>

      <div className="pe-body">
        <nav className="pe-rail" aria-label="Tools">
          {RAIL.map((t) => <button key={t.id} className={tool === t.id ? 'on' : ''} aria-pressed={tool === t.id} onClick={() => setTool(tool === t.id && t.id !== 'select' ? 'select' : t.id)} title={`${t.label} (${t.key})`}><Feather name={t.icon} size={17} /><span>{t.label}</span><i>{t.key}</i></button>)}
        </nav>
        <div
          ref={stageRef} className={`pe-stage t-${tool}${space ? ' pan' : ''}${hover && tool === 'select' ? ' over' : ''}`} data-testid="pe-stage"
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { grab.current = null; setDraft(null); setArea(null); setStroke(null) }} onPointerLeave={() => { setPointer(null); if (!grab.current) setHover(null) }} onDoubleClick={twice} onContextMenu={context}
          onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDropping(true) } }} onDragLeave={() => setDropping(false)} onDrop={(e) => { e.preventDefault(); setDropping(false); for (const f of e.dataTransfer.files) void addFile(f, 'layer') }}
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

          {!space3 && !before && ghosts.map((g) => <div key={g.key} className="pe-ghost">{g.gap && <Cut cut={g.gap} from={g.from!} at={g.from!} W={W} H={H} z={z} ox={ox} oy={oy} plain />}{g.cut && <Cut cut={g.cut} from={g.from!} at={g.at!} W={W} H={H} z={z} ox={ox} oy={oy} plain />}</div>)}
          {!space3 && jobs.filter((j) => j.at && !j.behind).map((j) => <Working key={j.id} job={j} at={on(px(j.at!))} stage={stage} u={u} seconds={seconds(j)} stop={() => pic.stop(j.id)} />)}
          {area && <div className="pe-area" style={on(area)} />}

          {held && heldMoved && gap?.name === held.name && <Cut cut={gap} from={held.from} at={held.from} W={W} H={H} z={z} ox={ox} oy={oy} plain />}
          {held && heldMoved && cut?.name === held.name && <Cut cut={cut} from={held.from} at={held.at} W={W} H={H} z={z} ox={ox} oy={oy} />}
          {held && !held.hand && !space3 && <div className={`pe-sel photo${held.lines ? ' slim' : ''}`} style={{ ...on(held.at), transform: turnedCss(held.at.angle) }} data-how="move">{!held.at.angle && <span className="pe-nametag at photo"><b>{held.label}</b>{held.own ? 'selected' : 'in the photo'}</span>}{handles(false)}</div>}
          {tool === 'select' && selBox && !selGround && !before && !space3 && <div className={`pe-sel slim layer${handLock ? ' locked' : ''}`} style={{ ...on(selBox), transform: turnedCss(selBox.angle) }}>{one && !selBox.angle && <span className="pe-nametag at layer"><b>{one.name}</b>{handLock ? 'locked' : one.kind === 'group' ? 'group' : 'layer'}</span>}{!handLock && handles(true)}</div>}
          {tool === 'frame' && frame && <div className="pe-sel pe-frame" style={on(frame)} data-how="move">{['nw', 'ne', 'sw', 'se', 'n', 's', 'e', 'w'].map((h) => <i key={h} className={`h ${h}`} data-how={h} />)}</div>}
          {tool === 'light' && W > 0 && <><div className="pe-glow" style={{ ...on({ left: 0, top: 0, width: W, height: H }), background: `radial-gradient(circle at ${light.x}% ${light.y}%, ${kelvin(light.kelvin)}${Math.round(light.power * 1.4).toString(16).padStart(2, '0')} 0%, transparent 45%), rgba(0,0,0,${(light.contrast / 100) * 0.35})` }} /><div className="pe-sun" style={{ left: ox + (light.x / 100) * W * z, top: oy + (light.y / 100) * H * z, background: kelvin(light.kelvin) }} /></>}
          {(tool === 'brush' && !brush.lasso || tool === 'erase' && eraseLayer) && pointer && <div className="pe-round" style={{ left: ox + pointer.x * z, top: oy + pointer.y * z, width: brush.size, height: brush.size }} />}
          {!space3 && !before && waiting.filter((w) => w.at.join() !== '0,0,1,1').map((w) => { const r = on(px(w.at)); return <span key={w.id} className="pe-float pe-wtag" style={{ left: r.left + r.width / 2, top: Math.max(10, r.top - 6) }}><Feather name="clock" size={11} />{w.label}<button onClick={() => drop(w.id)} aria-label={`Drop: ${w.label}`} title="Drop this change"><Feather name="x" size={11} /></button></span> })}
          {!W && !pic.error && <div className="pe-empty">Opening {filename}…</div>}
          {dropping && <div className="pe-drop">Drop it: it becomes a layer</div>}
        </div>
        {raw && slots.picked && <div className="pe-rawstage" ref={setRawStage} />}
      </div>

      <section className="pe-deskbar" aria-label="The picked thing and the changes">
        {pic.error && <div className="pe-error" role="alert"><span>{pic.error}</span><button className="pe-ic" onClick={() => pic.setError(null)} aria-label="Close"><Feather name="x" size={12} /></button></div>}
        <div className="pe-barrow">
          <span className={`pe-target ${target.tone}`}><b>{target.name}</b>{target.sub && <em>{target.sub}</em>}{(held || picks.length > 0) && <button onClick={clear} aria-label="Let go" title="Let go (Esc)"><Feather name="x" size={12} /></button>}</span>
          {verbs}
        </div>
        {colour ? <div className="pe-colourrow"><Colour onDone={recolour} onBack={() => setColour(false)} /></div> : (
          <div className="pe-ask">
            <textarea ref={sayRef} rows={1} value={say} onChange={(e) => setSay(e.target.value)} data-testid="pe-say" placeholder={adding ? 'What should be added to the scene?' : held ? `What should change about the ${held.own ? 'selection' : held.label.toLowerCase()}?` : one && !selGround ? `What should change about ${one.name}?` : 'What should change in the whole picture?'} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey) { e.preventDefault(); words() } }} />
            {refs.map((f) => <button key={f} className="pe-ref" title={`${f}: click to take it away`} onClick={() => setRefs((l) => l.filter((x) => x !== f))}><img src={url(f)} alt={f} /></button>)}
            {adding && <button className="pe-pillbtn" onClick={() => setAdding(false)}>Cancel</button>}
            <button className="pe-ic" onClick={() => setChoose('reference')} title="A picture to go by" aria-label="A picture to go by"><Feather name="image" size={16} /></button>
            <button className="pe-btn" disabled={!say.trim()} onClick={words} title="With the changes below (↵)">Add <kbd>↵</kbd></button>
          </div>
        )}
        <div className="pe-queue">
          {waiting.length ? <>
            <span className="pe-label">Waiting</span>
            {waiting.map((w) => <span key={w.id} className="pe-qchip"><Feather name="clock" size={11} /><b title={w.label}>{w.label}</b><button onClick={() => drop(w.id)} aria-label={`Drop: ${w.label}`} title="Drop this change"><Feather name="x" size={11} /></button></span>)}
            <span className="pe-grow" />
            <button className="pe-btn" onClick={dropAll}>Drop all</button>
            <button className="pe-btn go big" onClick={applyAll} data-testid="pe-apply" title="Nano Banana makes them, together (⌘↵)">Apply {waiting.length} {waiting.length === 1 ? 'change' : 'changes'}</button>
          </> : <span className="pe-dim">Changes for Nano Banana wait here and are made together with Apply. What you do by hand happens at once.</span>}
        </div>
      </section>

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
      {raw && (!slots.picked || rawStage) && <CameraRawOverlay sessionId={sessionId} filename={pic.picture()} layer={{ layers, id: raw.id!, width: W, height: H }} into={slots.picked && rawStage ? { stage: rawStage, panel: slots.picked } : undefined} onClose={() => { setRaw(null); void pic.reopen(pic.picture()) }} onSaved={(f) => { setRaw(null); void pic.reopen(f) }} />}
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
