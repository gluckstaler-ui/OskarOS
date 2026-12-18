'use client'

/**
 * The picture editor in IMAGE, over the whole window (18 Dec 2026), built after Google Flow's: the layers on the left,
 * the picture in the middle, what can be done with the tool in hand below it, the history always on the right.
 *
 *   Select   point at a thing and click it, or draw an area: say what should happen to it, recolour it, remove it, take
 *            it out onto its own layer, or drag it to another place, size or angle. The changes are collected, and
 *            Apply makes them in one go, on the picked layer only. The rest of the picture keeps its pixels.
 *   Layer    moves and resizes the picked layer itself.
 *   Frame    crops, or goes on beyond the edges.
 *   Shot     the same moment from another camera (Flow's Shot Explorer).
 *   Light    new light (Flow's Relight).
 *   Style    the looks; a click puts one's words into the field.
 *   Camera Raw   on the picked layer, the others around it.
 *
 * Every layer is shown at its full size: at 100 % one pixel of the picture is one of the screen. The picture is a
 * Photoshop file that is written with every change (lib/layers.ts).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { EDITOR_STYLES } from '@/lib/image-presets'
import type { LayerState } from '@/lib/types'
import type { EditStep, Light } from '@/lib/layer-edits'
import { CameraRawOverlay } from '../CameraRawTool'
import { LayerColumn } from './LayerColumn'
import { EDITOR_CSS } from './css'
import { Icon, type IconName } from './icons'
import { usePicture, type Box, type Thing } from './usePicture'

type Tool = 'select' | 'layer' | 'frame' | 'shot' | 'light' | 'style'
type Edit = EditStep & { id: number }
interface Picked { label: string; box: Box; to: Box; angle: number; own?: boolean }

const TOOLS: { id: Tool; label: string; key: string; tip: string }[] = [
  { id: 'select', label: 'Select', key: 'v', tip: 'Click a thing, or draw an area (V)' },
  { id: 'layer', label: 'Move', key: 'm', tip: 'Move and resize the picked layer (M)' },
  { id: 'frame', label: 'Frame', key: 'c', tip: 'Crop, or go on beyond the edges (C)' },
  { id: 'shot', label: 'Shot', key: 's', tip: 'The same moment from another camera (S)' },
  { id: 'light', label: 'Light', key: 'l', tip: 'New light (L)' },
  { id: 'style', label: 'Style', key: 'y', tip: 'Another look (Y)' },
]
const SHOT_GROUPS: { label: string; shots: [string, string][] }[] = [
  { label: 'Perspective', shots: [['overhead', 'Overhead'], ['side', 'Side'], ['back', 'Back'], ['low', 'Low']] },
  { label: 'Pan', shots: [['left', 'Left'], ['right', 'Right'], ['up', 'Up'], ['down', 'Down']] },
  { label: 'Zoom', shots: [['in', 'In'], ['out', 'Out'], ['detail', 'Detail']] },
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
const RATIOS: [string, number | null][] = [['Free', null], ['1:1', 1], ['4:5', 4 / 5], ['3:4', 3 / 4], ['2:3', 2 / 3], ['9:16', 9 / 16], ['5:4', 5 / 4], ['4:3', 4 / 3], ['3:2', 3 / 2], ['16:9', 16 / 9], ['21:9', 21 / 9]]
const SWATCHES = ['#ffffff', '#f1e6d2', '#d8b98a', '#8a5a34', '#1c1c1e', '#8e8e93', '#b3261e', '#e8590c', '#f2b705', '#2f7d4f', '#1f6f8b', '#23408e', '#6b3fa0', '#d46a9f']
const ZOOMS = [0.05, 0.1, 0.17, 0.25, 0.33, 0.5, 0.67, 1, 2, 3, 4, 8, 16]
const MARGIN = 28
const kelvinColour = (k: number) => (k < 2800 ? '#ff9a3c' : k < 3800 ? '#ffc26b' : k < 5000 ? '#ffe2b0' : k < 6200 ? '#ffffff' : k < 7500 ? '#bcd8ff' : '#8fb8ff')

export interface PictureEditorProps {
  sessionId: string
  filename: string
  /** The session's pictures, to add as a layer or as a reference. */
  pictures: string[]
  /** The picture's files changed (the library lists them again). */
  onChanged: () => void
  /** Closed: the picture's name now (a flat picture became a layered one beside it). */
  onClose: (picture: string) => void
  onPlaceOnCanvas?: (picture: string) => void
}

export function PictureEditor({ sessionId, filename, pictures, onChanged, onClose }: PictureEditorProps) {
  const pic = usePicture(sessionId, filename, onChanged)
  const { doc, layers, things, work } = pic
  const [tool, setTool] = useState<Tool>('select')
  const [picks, setPicks] = useState<string[]>([])
  const [picked, setPicked] = useState<Picked | null>(null)
  const [hover, setHover] = useState<number | null>(null)
  const [edits, setEdits] = useState<Edit[]>([])
  const [say, setSay] = useState('')
  const [whole, setWhole] = useState('')
  const [refs, setRefs] = useState<string[]>([])
  const [choose, setChoose] = useState<'reference' | 'layer' | null>(null)
  const [colours, setColours] = useState(false)
  const [frame, setFrame] = useState<{ left: number; top: number; width: number; height: number } | null>(null)
  const [ratio, setRatio] = useState<number | null>(null)
  const [light, setLight] = useState<Light>(LIGHTS[0])
  const [before, setBefore] = useState(false)
  const [raw, setRaw] = useState<LayerState | null>(null)
  const [download, setDownload] = useState(false)
  const [now, setNow] = useState(0)
  const nextId = useRef(1)

  const W = doc?.width || 0, H = doc?.height || 0
  const url = useCallback((f: string) => `/${sessionId}/${f}`, [sessionId])

  // ── the picked layer: always one, the lowest to begin with ──
  const target = layers.find((l) => l.id === picks[0]) || null
  useEffect(() => {
    if (layers.length && !layers.some((l) => picks.includes(l.id!))) setPicks([(layers.find((l) => l.kind !== 'group' && !l.hidden) || layers[0]).id!])
  }, [layers, picks])
  const look = pic.look
  useEffect(() => { if (tool === 'select' && target && target.kind !== 'group' && !work) look(target) }, [tool, target, look, work])
  useEffect(() => { setPicked(null); setHover(null) }, [target?.id, tool])
  useEffect(() => { setFrame(tool === 'frame' && W ? { left: 0, top: 0, width: W, height: H } : null); setRatio(null) }, [tool, W, H])
  useEffect(() => { if (!work) return; setNow(Date.now()); const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [work])

  // ── the view: screen pixels per picture pixel, and the picture's point in the middle ──
  const stageRef = useRef<HTMLDivElement | null>(null)
  const [stage, setStage] = useState({ w: 0, h: 0, dpr: 1 })
  const [view, setView] = useState<{ zoom: number | null; cx: number; cy: number }>({ zoom: null, cx: 0, cy: 0 })
  const span = tool === 'frame' && frame ? { w: Math.max(W, frame.width) * 1.25, h: Math.max(H, frame.height) * 1.25 } : { w: W, h: H }
  const fit = W && stage.w ? Math.min(((stage.w - 2 * MARGIN) * stage.dpr) / span.w, ((stage.h - 2 * MARGIN) * stage.dpr) / span.h, stage.dpr) : 1
  const zoom = view.zoom ?? fit
  const z = zoom / stage.dpr // CSS pixels per picture pixel
  const cx = view.zoom === null ? W / 2 : view.cx, cy = view.zoom === null ? H / 2 : view.cy
  const ox = stage.w / 2 - cx * z, oy = stage.h / 2 - cy * z
  const toPicture = (e: { clientX: number; clientY: number }) => { const r = stageRef.current!.getBoundingClientRect(); return { x: (e.clientX - r.left - ox) / z, y: (e.clientY - r.top - oy) / z } }
  const zoomTo = useCallback((next: number | null, x = stage.w / 2, y = stage.h / 2) => {
    if (next === null) { setView({ zoom: null, cx: 0, cy: 0 }); return }
    const n = Math.min(16, Math.max(0.02, next)), nz = n / stage.dpr
    setView({ zoom: n, cx: (x - ox) / z - (x - stage.w / 2) / nz, cy: (y - oy) / z - (y - stage.h / 2) / nz })
  }, [stage, ox, oy, z])
  const step = useCallback((d: 1 | -1) => { const n = d > 0 ? ZOOMS.find((v) => v > zoom * 1.01) : [...ZOOMS].reverse().find((v) => v < zoom * 0.99); if (n) zoomTo(n) }, [zoom, zoomTo])
  const wheel = useRef<(e: WheelEvent) => void>(() => {})
  wheel.current = (e) => {
    e.preventDefault()
    const r = stageRef.current!.getBoundingClientRect()
    if (e.ctrlKey || e.metaKey) zoomTo(zoom * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.003)), e.clientX - r.left, e.clientY - r.top)
    else if (view.zoom !== null) setView({ zoom, cx: cx + e.deltaX / z, cy: cy + e.deltaY / z })
  }
  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const on = (e: WheelEvent) => wheel.current(e)
    el.addEventListener('wheel', on, { passive: false })
    const size = () => setStage({ w: el.clientWidth, h: el.clientHeight, dpr: window.devicePixelRatio || 1 })
    size()
    const ro = new ResizeObserver(size)
    ro.observe(el)
    return () => { el.removeEventListener('wheel', on); ro.disconnect() }
  }, [])

  // ── the history ──
  const versions = useMemo(() => doc?.versions || [], [doc])
  const current = versions.findIndex((v) => v.current)
  const go = useCallback((i: number) => { const v = versions[i]; if (v && i !== current && !work) { setEdits([]); setPicked(null); void pic.run('Going back', { action: 'restore', version: v.id }) } }, [versions, current, work, pic])
  const historyRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => { historyRef.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest' }) }, [current, versions.length])

  // ── changes to things ──
  const put = (e: Omit<Edit, 'id'>) => setEdits((list) => {
    const same = (x: Edit) => x.label === e.label && x.box.join() === e.box.join()
    // one move, one colour, one removal per thing: the last counts
    const rest = list.filter((x) => !(same(x) && (e.kind === 'remove' || x.kind === 'remove' || (x.kind === e.kind && e.kind !== 'prompt'))))
    return [...rest, { ...e, id: nextId.current++ }]
  })
  const named = picked && !picked.own ? { label: picked.label } : {}
  const addWords = () => { if (!picked || !say.trim()) return; put({ ...named, box: picked.box, kind: 'prompt', text: say.trim() }); setSay('') }
  const apply = async () => {
    const list = [...edits]
    // words still in the thing's field count too
    if (picked && say.trim()) list.push({ ...named, box: picked.box, kind: 'prompt', text: say.trim(), id: 0 })
    if (!list.length && !whole.trim()) return
    const n = list.length
    const r = await pic.run(n ? `Making ${n} change${n > 1 ? 's' : ''}${target && layers.length > 1 ? ` in ${target.name}` : ''}` : 'Changing the picture', {
      action: 'change', ...(doc?.layers.length && target ? { layer: target.id! } : {}), edits: list.map(({ id: _id, ...e }) => e), prompt: whole.trim() || undefined, references: refs.length ? refs : undefined,
    })
    if (r) { setEdits([]); setPicked(null); setSay(''); setWhole(''); setRefs([]) }
  }
  const takeOut = async () => {
    if (!picked) return
    const label = picked.own ? say.trim() : picked.label
    if (!label) { pic.setError('Write what is in the area, then Extract takes it out.'); return }
    const r = await pic.run(`Taking out ${label}`, { action: 'cut', subject: label, box: picked.box, ...(doc?.layers.length && target ? { layer: target.id! } : {}) })
    if (r?.touched?.length) { setPicks(r.touched); setPicked(null); setSay('') }
  }

  // ── pointer: things, areas, layers, the frame, the light, and the picture itself ──
  type Grab =
    | { kind: 'pan'; x: number; y: number; cx: number; cy: number; moved: boolean }
    | { kind: 'area'; x: number; y: number; moved: boolean }
    | { kind: 'thing'; how: string; x: number; y: number; to: Box; angle: number; moved: boolean }
    | { kind: 'layer'; how: string; x: number; y: number; from: LayerState[]; moved: boolean }
    | { kind: 'frame'; how: string; x: number; y: number; from: { left: number; top: number; width: number; height: number }; moved: boolean }
    | { kind: 'light' }
  const grab = useRef<Grab | null>(null)
  const lastPick = useRef<Box | undefined>(undefined)
  const [area, setArea] = useState<Box | null>(null)
  const [space, setSpace] = useState(false)
  /** What a click at `p` means: the whole thing there; on a thing already picked, the part of it, then what is behind. */
  const thingAt = (p: { x: number; y: number }, again?: Box) => {
    const under = (things || []).map((t, i) => ({ t, i, size: (t.box[2] - t.box[0]) * (t.box[3] - t.box[1]) }))
      .filter(({ t }) => p.x / W >= t.box[0] && p.x / W <= t.box[2] && p.y / H >= t.box[1] && p.y / H <= t.box[3])
    const rank = (t: Thing) => (t.kind === 'part' ? 1 : t.kind === 'area' ? 2 : 0)
    under.sort((a, b) => rank(a.t) - rank(b.t) || a.size - b.size)
    if (!under.length) return -1
    if (!again) return under[0].i
    // clicked again: its parts first, then what lies behind, then round to the front
    const of = (t: Thing) => t.kind === 'part' && t.box[0] >= again[0] - 0.02 && t.box[1] >= again[1] - 0.02 && t.box[2] <= again[2] + 0.02 && t.box[3] <= again[3] + 0.02
    under.sort((a, b) => Number(of(b.t)) - Number(of(a.t)))
    const at = under.findIndex((u) => u.t.box.join() === again.join()), parts = under.filter((u) => of(u.t) && u.t.box.join() !== again.join())
    return at >= 0 && parts.length && !of(under[at].t) ? parts[0].i : under[(at + 1) % under.length].i
  }
  const layerAt = (p: { x: number; y: number }) => [...layers].reverse().find((l) => l.kind !== 'group' && !l.hidden && !l.locked && p.x >= l.left! && p.y >= l.top! && p.x < l.left! + l.width! && p.y < l.top! + l.height! && (l.width! < W * 0.98 || l.height! < H * 0.98))
  const unit = () => layers.filter((l) => target && (l.id === target.id || inGroup(layers, l, target.id!)) && l.kind !== 'group')

  const down = (e: React.PointerEvent) => {
    if (!W || (e.button !== 0 && e.button !== 1)) return
    const how = (e.target as HTMLElement).dataset.how, p = toPicture(e)
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    if (space || e.button === 1) { grab.current = { kind: 'pan', x: e.clientX, y: e.clientY, cx, cy, moved: false }; return }
    if (work) { grab.current = { kind: 'pan', x: e.clientX, y: e.clientY, cx, cy, moved: false }; return }
    if (tool === 'select') {
      lastPick.current = picked && inside(p, picked.box, W, H) ? picked.box : undefined
      if (picked && how) { grab.current = { kind: 'thing', how, x: p.x, y: p.y, to: picked.to, angle: picked.angle, moved: false }; return }
      grab.current = { kind: 'area', x: p.x, y: p.y, moved: false }
    } else if (tool === 'layer') {
      let t = target, id = target?.id
      // the picked layer, where it is a thing of its own; over a ground that fills the picture, the thing lying there
      const ground = !!target && target.kind !== 'group' && target.width! >= W * 0.98 && target.height! >= H * 0.98
      if (!how || (how === 'move' && ground)) { const l = layerAt(p); if (l && l.id !== target?.id && !(target && inGroup(layers, l, target.id!))) { t = l; id = l.id; setPicks([l.id!]) } }
      if (t && !t.locked && (how || (p.x >= 0 && p.y >= 0 && p.x <= W && p.y <= H))) grab.current = { kind: 'layer', how: how || 'move', x: p.x, y: p.y, from: layers.map((l) => ({ ...l, ...(l.id === id || inGroup(layers, l, id!) ? { web: undefined } : {}) })), moved: false }
    } else if (tool === 'frame' && frame) grab.current = { kind: 'frame', how: how || 'move', x: p.x, y: p.y, from: frame, moved: false }
    else if (tool === 'light') { grab.current = { kind: 'light' }; setLight((l) => ({ ...l, x: clamp((p.x / W) * 100, 4, 96), y: clamp((p.y / H) * 100, 4, 96) })) }
    else grab.current = { kind: 'pan', x: e.clientX, y: e.clientY, cx, cy, moved: false }
  }
  const move = (e: React.PointerEvent) => {
    const g = grab.current
    if (!W) return
    const p = toPicture(e)
    if (!g) { if (tool === 'select' && !picked) setHover(things?.length && !work ? thingAt(p) : null); return }
    if (g.kind === 'light') { setLight((l) => ({ ...l, x: clamp((p.x / W) * 100, 4, 96), y: clamp((p.y / H) * 100, 4, 96) })); return }
    if (g.kind === 'pan') {
      if (Math.hypot(e.clientX - g.x, e.clientY - g.y) > 3) g.moved = true
      if (g.moved) setView({ zoom, cx: g.cx - (e.clientX - g.x) / z, cy: g.cy - (e.clientY - g.y) / z })
      return
    }
    if (Math.hypot(p.x - g.x, p.y - g.y) * z > 4) g.moved = true
    if (!g.moved) return
    const dx = p.x - g.x, dy = p.y - g.y
    if (g.kind === 'area') setArea([clamp(Math.min(g.x, p.x) / W, 0, 1), clamp(Math.min(g.y, p.y) / H, 0, 1), clamp(Math.max(g.x, p.x) / W, 0, 1), clamp(Math.max(g.y, p.y) / H, 0, 1)])
    else if (g.kind === 'thing') setPicked((s) => {
      if (!s) return s
      if (g.how === 'turn') { const mx = ((g.to[0] + g.to[2]) / 2) * W, my = ((g.to[1] + g.to[3]) / 2) * H; return { ...s, angle: Math.round((Math.atan2(p.x - mx, my - p.y) * 180) / Math.PI) } }
      const r = resized({ left: g.to[0] * W, top: g.to[1] * H, width: (g.to[2] - g.to[0]) * W, height: (g.to[3] - g.to[1]) * H }, g.how, dx, dy, true)
      return { ...s, to: [r.left / W, r.top / H, (r.left + r.width) / W, (r.top + r.height) / H] }
    })
    else if (g.kind === 'frame') setFrame(ratio && g.how !== 'move' ? keepRatio(g.from, resized(g.from, g.how, dx, dy, false), g.how, ratio) : resized(g.from, g.how, dx, dy, false))
    else if (g.kind === 'layer') {
      const id = picks[0], mine = g.from.filter((l) => l.kind !== 'group' && (l.id === id || inGroup(g.from, l, id)))
      if (!mine.length) return
      const b = bounds(mine), r = resized(b, g.how, dx, dy, !e.altKey), k = r.width / b.width, v = r.height / b.height
      pic.setLocal(g.from.map((l) => (mine.includes(l) ? { ...l, left: Math.round(r.left + (l.left! - b.left) * k), top: Math.round(r.top + (l.top! - b.top) * v), width: Math.max(1, Math.round(l.width! * k)), height: Math.max(1, Math.round(l.height! * v)) } : l)))
    }
  }
  const up = (e: React.PointerEvent) => {
    const g = grab.current
    grab.current = null
    if (!g || !W) return
    const p = toPicture(e)
    if (g.kind === 'area') {
      setArea(null)
      if (g.moved) {
        const b: Box = [clamp(Math.min(g.x, p.x) / W, 0, 1), clamp(Math.min(g.y, p.y) / H, 0, 1), clamp(Math.max(g.x, p.x) / W, 0, 1), clamp(Math.max(g.y, p.y) / H, 0, 1)]
        if ((b[2] - b[0]) * W > 8 && (b[3] - b[1]) * H > 8) { setPicked({ label: 'area', box: b, to: b, angle: 0, own: true }); setSay(''); setColours(false) }
      } else {
        const i = things?.length ? thingAt(p, lastPick.current) : -1
        setSay(''); setColours(false)
        lastPick.current = i >= 0 ? things![i].box : undefined
        if (i >= 0) { const t = things![i]; const moved = edits.find((x) => x.kind === 'move' && x.label === t.label && x.box.join() === t.box.join()); setPicked({ ...t, to: moved?.to || t.box, angle: moved?.angle || 0 }) } else setPicked(null)
      }
    } else if (g.kind === 'thing' && !g.moved && g.how === 'move' && picked && !picked.own && things?.length && picked.to.join() === picked.box.join()) {
      // a click on what is picked: the part under the pointer, or what lies behind
      const t = things[thingAt(p, picked.box)]
      if (t && t.box.join() !== picked.box.join()) { setSay(''); setColours(false); setPicked({ ...t, to: t.box, angle: 0 }) }
    } else if (g.kind === 'thing' && g.moved && picked) put({ ...named, box: picked.box, kind: 'move', to: picked.to, angle: picked.angle || undefined })
    else if (g.kind === 'layer' && g.moved) pic.arrange(pic.layers, `${target?.name || 'Layer'} ${g.how === 'move' ? 'moved' : 'resized'}`)
  }

  // ── keys ──
  const keys = useRef<(e: KeyboardEvent) => void>(() => {})
  keys.current = (e) => {
    if (raw) return
    const t = e.target as HTMLElement, typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') && (t as HTMLInputElement).type !== 'range'
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); void apply(); return }
    if (e.key === 'Escape') { e.preventDefault(); if (choose) setChoose(null); else if (download) setDownload(false); else if (picked) setPicked(null); else if (typing) t.blur(); return }
    if (typing) return
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); go(current + (e.shiftKey ? 1 : -1)); return }
    if (e.metaKey || e.ctrlKey || e.altKey) return
    if (e.key === ' ') { e.preventDefault(); setSpace(true); return }
    const tl = TOOLS.find((x) => x.key === e.key.toLowerCase())
    if (tl) setTool(tl.id)
    else if (e.key === '+' || e.key === '=') step(1)
    else if (e.key === '-') step(-1)
    else if (e.key === '0') zoomTo(null)
    else if (e.key === '1') zoomTo(1)
    else if (tool === 'layer' && e.key.startsWith('Arrow') && target && !target.locked) {
      e.preventDefault()
      const n = e.shiftKey ? 10 : 1, dx = e.key === 'ArrowLeft' ? -n : e.key === 'ArrowRight' ? n : 0, dy = e.key === 'ArrowUp' ? -n : e.key === 'ArrowDown' ? n : 0, mine = unit()
      pic.arrange(layers.map((l) => (mine.includes(l) ? { ...l, left: l.left! + dx, top: l.top! + dy } : l)), `${target.name} moved`, 900)
    }
  }
  useEffect(() => {
    const d = (e: KeyboardEvent) => keys.current(e), u = (e: KeyboardEvent) => { if (e.key === ' ') setSpace(false) }
    window.addEventListener('keydown', d); window.addEventListener('keyup', u)
    return () => { window.removeEventListener('keydown', d); window.removeEventListener('keyup', u) }
  }, [])

  const close = () => { pic.flush(); onClose(pic.picture()) }
  const save = async (what: 'psd' | 'png' | 'layer') => {
    setDownload(false)
    const a = document.createElement('a')
    if (what === 'psd') {
      const r = await pic.run('Writing the Photoshop file', { action: 'psd' })
      if (!r) return
      a.href = url(r.files[0]); a.download = r.files[0].split('/').pop()!
    } else if (what === 'layer' && target) { const f = target.svg || target.file; a.href = url(f); a.download = `${target.name}.${f.split('.').pop()}` }
    else { a.href = url(pic.picture()); a.download = pic.picture().split('/').pop()! }
    a.click()
  }

  const isLayered = !!doc?.layers.length
  const shownLayers = layers.map((l) => ({ l, ...seen(layers, l) })).filter((x) => x.on && x.l.kind !== 'group')
  const thing = hover !== null && hover >= 0 && !picked ? things?.[hover] : null
  const seconds = work ? Math.max(0, Math.round((now - work.since) / 1000)) : 0
  const pending = edits.length + (picked && say.trim() ? 1 : 0)
  const rect = (b: Box) => ({ left: ox + b[0] * W * z, top: oy + b[1] * H * z, width: (b[2] - b[0]) * W * z, height: (b[3] - b[1]) * H * z })
  const px = (r: { left: number; top: number; width: number; height: number }) => ({ left: ox + r.left * z, top: oy + r.top * z, width: r.width * z, height: r.height * z })
  const sel = picked ? rect(picked.to) : null
  const layerBox = tool === 'layer' && target && unit().length ? px(bounds(unit())) : null
  const movedAway = picked && picked.to.join() !== picked.box.join()

  return createPortal(
    <div className="pe" data-testid="picture-editor">
      <style>{EDITOR_CSS}</style>

      <header className="pe-head">
        <div className="pe-who">
          <span className="pe-name" title={pic.picture()}>{pic.picture()}</span>
          {W > 0 && <span className="pe-dim">{W} × {H}</span>}
          {isLayered && <span className="pe-psd" title="Kept as a Photoshop file, written with every change">PSD</span>}
        </div>
        <div className="pe-mid">
          <button className="pe-ic" disabled={current <= 0 || !!work} onClick={() => go(current - 1)} title="Undo (⌘Z)" aria-label="Undo"><Icon name="undo" /></button>
          <button className="pe-ic" disabled={current < 0 || current >= versions.length - 1 || !!work} onClick={() => go(current + 1)} title="Redo (⇧⌘Z)" aria-label="Redo"><Icon name="redo" /></button>
          <span className="pe-gap" />
          <button className="pe-ic" onClick={() => step(-1)} title="Zoom out (−)" aria-label="Zoom out"><Icon name="minus" /></button>
          <button className={`pe-tx ${view.zoom === null ? 'on' : ''}`} onClick={() => zoomTo(null)} title="The whole picture (0)">Fit</button>
          <button className={`pe-tx ${view.zoom === 1 ? 'on' : ''}`} onClick={() => zoomTo(1)} title="One pixel of the picture is one of the screen (1)">100 %</button>
          <button className="pe-ic" onClick={() => step(1)} title="Zoom in (+)" aria-label="Zoom in"><Icon name="plus" /></button>
          <span className="pe-zoom">{W ? `${zoom < 0.1 ? (zoom * 100).toFixed(1) : Math.round(zoom * 100)} %` : ''}</span>
          <span className="pe-gap" />
          <button className="pe-tx" disabled={!doc?.original || versions.length < 2} onPointerDown={() => setBefore(true)} onPointerUp={() => setBefore(false)} onPointerLeave={() => setBefore(false)} title="Hold to see the original">Original</button>
        </div>
        <div className="pe-right">
          <div className="pe-pop">
            <button className="pe-btn" disabled={!doc} onClick={() => setDownload((v) => !v)}><Icon name="download" />Download</button>
            {download && (
              <div className="pe-menu">
                <button onClick={() => void save('psd')} disabled={!isLayered}>Photoshop file, all layers<small>.psd</small></button>
                <button onClick={() => void save('png')}>The picture as it looks<small>.{pic.picture().split('.').pop()}</small></button>
                <button onClick={() => void save('layer')} disabled={!target || target.kind === 'group'}>Only “{target?.name}”<small>{target?.svg ? '.svg' : '.png'}</small></button>
              </div>
            )}
          </div>
          <button className="pe-btn pe-go" onClick={close}>Done</button>
        </div>
      </header>

      <LayerColumn
        layers={layers} picks={picks} setPicks={setPicks} url={url} busy={!!work} flat={!isLayered} arrange={pic.arrange}
        run={pic.run} onRaw={(l) => { pic.flush(); setRaw(l) }} onAddPicture={() => setChoose('layer')}
      />

      <nav className="pe-rail" aria-label="Tools">
        {TOOLS.map((t) => (
          <button key={t.id} className={tool === t.id ? 'on' : ''} onClick={() => setTool(t.id)} title={t.tip}>
            <Icon name={t.id as IconName} size={20} /><span>{t.label}</span>
          </button>
        ))}
        <button onClick={() => { if (target && target.kind !== 'group') { pic.flush(); setRaw(target) } }} disabled={!target || target.kind === 'group' || !!work} title="Camera Raw on the picked layer"><Icon name="sliders" size={20} /><span>Camera Raw</span></button>
      </nav>

      <div className="pe-centre">
        <div
          ref={stageRef} className={`pe-stage tool-${tool}${space ? ' pan' : ''}${work ? ' busy' : ''}`} data-testid="pe-stage"
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={() => { if (!grab.current) setHover(null) }}
        >
          {W > 0 && (
            <div className={`pe-paper${tool === 'frame' ? ' open' : ''}`} style={{ left: ox, top: oy, width: W * z, height: H * z, imageRendering: zoom >= 3 ? 'pixelated' : undefined }}>
              {before && doc?.original
                ? <img src={url(doc!.original!)} alt="" draggable={false} style={{ left: 0, top: 0, width: W * z, height: H * z }} />
                : shownLayers.map(({ l, opacity }) => (
                  <img key={l.id} src={url(l.file)} alt={l.name} draggable={false}
                    style={{ left: l.left! * z, top: l.top! * z, width: l.width! * z, height: l.height! * z, opacity, mixBlendMode: (l.blend as React.CSSProperties['mixBlendMode']) || undefined }} />
                ))}
            </div>
          )}

          {tool === 'select' && thing && <div className="pe-hover" style={rect(thing.box)}><b>{thing.label}</b></div>}
          {area && <div className="pe-area" style={rect(area)} />}
          {tool === 'select' && edits.filter((x) => !(picked && x.box.join() === picked.box.join())).map((x) => (
            <button key={x.id} className="pe-mark" style={{ left: rect(x.to || x.box).left, top: rect(x.to || x.box).top }} onPointerDown={(e) => e.stopPropagation()} onClick={() => setPicked({ label: x.label || 'area', box: x.box, to: x.to || x.box, angle: x.angle || 0, own: !x.label })}>{chipText(x)}</button>
          ))}

          {tool === 'select' && picked && sel && (
            <>
              {movedAway && <div className="pe-from" style={rect(picked.box)} />}
              <div className="pe-sel" style={{ ...sel, transform: picked.angle ? `rotate(${picked.angle}deg)` : undefined }} data-how="move">
                {movedAway && W > 0 && (
                  <div className="pe-ghost"><img src={url(pic.picture())} alt="" draggable={false} style={ghost(picked, W, H, z)} /></div>
                )}
                {['nw', 'ne', 'sw', 'se'].map((h) => <i key={h} className={`h ${h}`} data-how={h} />)}
                <i className="turn" data-how="turn" title="Turn" />
                <b>{picked.own ? 'Your area' : picked.label}</b>
              </div>
              <div className="pe-do" style={place(sel, stage)} onPointerDown={(e) => e.stopPropagation()}>
                <div className="pe-dorow">
                  <input autoFocus value={say} onChange={(e) => setSay(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); addWords() } }}
                    placeholder={picked.own ? 'What should be here?' : `What should happen to the ${picked.label}?`} data-testid="pe-say" />
                  <button className="pe-ic" disabled={!say.trim()} onClick={addWords} title="Add this change (↵)" aria-label="Add this change"><Icon name="plus" /></button>
                </div>
                <div className="pe-dorow">
                  <button className="pe-act" onClick={() => void takeOut()} disabled={!!work} title="Onto its own layer; what is behind it is filled in"><Icon name="extract" />Extract</button>
                  <button className={`pe-act${colours ? ' on' : ''}`} onClick={() => setColours((v) => !v)}><Icon name="colour" />Colour</button>
                  <button className="pe-act" onClick={() => put({ ...named, box: picked.box, kind: 'remove' })}><Icon name="trash" />Remove</button>
                </div>
                {colours && (
                  <div className="pe-sw">
                    {SWATCHES.map((c) => <button key={c} style={{ background: c }} title={c} aria-label={c} onClick={() => { put({ ...named, box: picked.box, kind: 'color', text: c }); setColours(false) }} />)}
                    <label title="Any colour"><input type="color" defaultValue="#c8a06a" onBlur={(e) => { put({ ...named, box: picked.box, kind: 'color', text: e.target.value }); setColours(false) }} /></label>
                  </div>
                )}
                {!picked.own && <p className="pe-hint">Drag it to move it, a corner to resize it, the round handle to turn it. Click again for a part of it.</p>}
              </div>
            </>
          )}

          {layerBox && <div className="pe-sel pe-lay" style={layerBox} data-how="move">{['nw', 'ne', 'sw', 'se', 'n', 's', 'e', 'w'].map((h) => <i key={h} className={`h ${h}`} data-how={h} />)}<b>{target!.name}</b></div>}
          {tool === 'frame' && frame && <div className="pe-frame" style={px(frame)} data-how="move">{['nw', 'ne', 'sw', 'se', 'n', 's', 'e', 'w'].map((h) => <i key={h} className={`h ${h}`} data-how={h} />)}</div>}
          {tool === 'light' && W > 0 && (
            <>
              <div className="pe-glow" style={{ left: ox, top: oy, width: W * z, height: H * z, background: `radial-gradient(circle at ${light.x}% ${light.y}%, ${kelvinColour(light.kelvin)}${Math.round(light.power * 1.4).toString(16).padStart(2, '0')} 0%, transparent 45%), rgba(0,0,0,${(light.contrast / 100) * 0.35})` }} />
              <div className="pe-sun" style={{ left: ox + (light.x / 100) * W * z, top: oy + (light.y / 100) * H * z, background: kelvinColour(light.kelvin) }} />
            </>
          )}
          {!W && !pic.error && <div className="pe-note">Opening {filename}…</div>}
          {tool === 'select' && pic.blind && !pic.looking && !work && <div className="pe-tag act" onPointerDown={(e) => e.stopPropagation()}>What is in it could not be read just now. Drawing an area works.<button onClick={() => pic.lookAgain(target)}>Look again</button></div>}
          {tool === 'select' && pic.looking && !work && <div className="pe-tag">Finding what can be clicked. You can draw an area already.</div>}
        </div>

        <div className="pe-dock">
          {pic.error && <div className="pe-err" role="alert"><span>{pic.error}</span><button onClick={() => pic.setError(null)} aria-label="Close">×</button></div>}
          {work ? (
            <div className="pe-work" role="status">
              <span className="pe-spin" /><b>{work.label}</b><span className="pe-dim">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</span>
              {work.tries > 2 && <span className="pe-dim">Google’s image model is full at the moment ({work.tries} refusals). {work.priority ? 'Oskar is asking on the priority lane now.' : 'Oskar asks again every few seconds.'}</span>}
            </div>
          ) : tool === 'select' || tool === 'style' ? (
            <>
              {tool === 'style' && (
                <div className="pe-pills">{EDITOR_STYLES.map((s) => <button key={s.label} className={whole === s.prompt ? 'on' : ''} onClick={() => setWhole((v) => (v === s.prompt ? '' : s.prompt))}>{s.label}</button>)}</div>
              )}
              {edits.length > 0 && (
                <div className="pe-chips">
                  {edits.map((x) => (
                    <span key={x.id} className="pe-chip">
                      <button onClick={() => { setTool('select'); setPicked({ label: x.label || 'area', box: x.box, to: x.to || x.box, angle: x.angle || 0, own: !x.label }) }}>{x.kind === 'color' && <i style={{ background: x.text }} />}{x.label ? <b>{x.label}</b> : <b>Area</b>} {chipText(x)}</button>
                      <button aria-label="Drop this change" onClick={() => { setEdits((l) => l.filter((y) => y.id !== x.id)); if (x.kind === 'move' && picked?.box.join() === x.box.join()) setPicked({ ...picked, to: picked.box, angle: 0 }) }}>×</button>
                    </span>
                  ))}
                </div>
              )}
              <div className="pe-bar">
                <button className="pe-ic" onClick={() => setChoose('reference')} title="A picture as reference" aria-label="Add a reference"><Icon name="image" /></button>
                {refs.map((f) => <button key={f} className="pe-ref" title={`${f}: click to take it away`} onClick={() => setRefs((l) => l.filter((x) => x !== f))}><img src={url(f)} alt={f} /></button>)}
                <textarea rows={1} value={whole} onChange={(e) => setWhole(e.target.value)} data-testid="pe-whole"
                  placeholder={edits.length || picked ? 'Anything for all of it (optional)' : `Describe a change to ${isLayered && layers.length > 1 && target ? `“${target.name}”` : 'the picture'}, or click something in it`}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void apply() } }} />
                <button className="pe-btn pe-go" disabled={!pending && !whole.trim()} onClick={() => void apply()} data-testid="pe-apply">{pending ? `Apply ${pending} change${pending > 1 ? 's' : ''}` : 'Apply'}</button>
              </div>
              {isLayered && layers.filter((l) => l.kind !== 'group').length > 1 && target && <p className="pe-hint">Only “{target.name}” changes. Pick another layer on the left to change that one.</p>}
            </>
          ) : tool === 'layer' ? (
            <div className="pe-row">
              {target && target.kind !== 'group' ? (['left', 'top', 'width', 'height'] as const).map((k) => (
                <label key={k} className="pe-n">{{ left: 'X', top: 'Y', width: 'W', height: 'H' }[k]}
                  <input value={target[k]} onChange={(e) => { const v = Math.round(Number(e.target.value)); if (Number.isFinite(v) && (k === 'left' || k === 'top' || v > 0)) pic.arrange(layers.map((l) => (l.id === target.id ? { ...l, [k]: v } : l)), `${target.name} ${k === 'left' || k === 'top' ? 'moved' : 'resized'}`, 900) }} />
                </label>
              )) : null}
              <span className="pe-dim">{target?.locked ? `“${target.name}” is locked.` : 'Drag the layer, or a corner. ⌥ lets go of its proportions. Arrow keys move it by a pixel, with ⇧ by ten.'}</span>
            </div>
          ) : tool === 'frame' && frame ? (
            <div className="pe-row">
              <div className="pe-pills">{RATIOS.map(([n, r]) => (
                <button key={n} className={ratio === r ? 'on' : ''} onClick={() => { setRatio(r); if (r) setFrame(W / H > r ? { width: Math.round(H * r), height: H, left: Math.round((W - H * r) / 2), top: 0 } : { width: W, height: Math.round(W / r), left: 0, top: Math.round((H - W / r) / 2) }) }}>{n}</button>
              ))}
              {ratio && <button onClick={() => setFrame(W / H > ratio ? { width: W, height: Math.round(W / ratio), left: 0, top: Math.round((H - W / ratio) / 2) } : { width: Math.round(H * ratio), height: H, left: Math.round((W - H * ratio) / 2), top: 0 })}>Around the whole picture</button>}</div>
              <span className="pe-dim">{Math.round(frame.width)} × {Math.round(frame.height)}</span>
              <button className="pe-btn pe-go" disabled={frame.width === W && frame.height === H && !frame.left && !frame.top}
                onClick={async () => { const more = beyond(frame, W, H); if (await pic.run(more ? 'Painting the new room' : 'Cropping', { action: 'frame', ...frame, fill: true })) setTool('select') }}>{beyond(frame, W, H) ? 'Expand' : 'Crop'}</button>
            </div>
          ) : tool === 'shot' ? (
            <div className="pe-groups">
              {SHOT_GROUPS.map((g) => (
                <div key={g.label}><span className="pe-lab">{g.label}</span><div className="pe-pills">{g.shots.map(([id, label]) => <button key={id} onClick={() => void pic.run(`Shot: ${label}`, { action: 'shot', shot: id })}><Icon name={`shot-${id}` as IconName} />{label}</button>)}</div></div>
              ))}
              <form onSubmit={(e) => { e.preventDefault(); const v = new FormData(e.currentTarget).get('shot') as string; if (v.trim()) void pic.run('Another shot', { action: 'shot', shot: v }) }}>
                <span className="pe-lab">In your words</span>
                <input name="shot" className="pe-in" placeholder="over the man’s shoulder, towards the park" />
              </form>
            </div>
          ) : tool === 'light' ? (
            <div className="pe-lightbox">
              <div className="pe-pills">{LIGHTS.map(({ name, ...l }) => <button key={name} className={JSON.stringify(l) === JSON.stringify({ x: light.x, y: light.y, kelvin: light.kelvin, power: light.power, contrast: light.contrast }) ? 'on' : ''} onClick={() => setLight(l)}><i style={{ background: kelvinColour(l.kelvin) }} />{name}</button>)}</div>
              <div className="pe-row">
                {([['kelvin', 'Colour', 2000, 8500, 100, (v: number) => `${v} K`], ['power', 'Strength', 10, 100, 1, (v: number) => `${v} %`], ['contrast', 'Contrast', 10, 100, 1, (v: number) => `${v} %`]] as const).map(([k, label, min, max, st, f]) => (
                  <label key={k} className={`pe-sl ${k}`}><span>{label}<em>{f(light[k])}</em></span><input type="range" min={min} max={max} step={st} value={light[k]} onChange={(e) => setLight((l) => ({ ...l, [k]: Number(e.target.value) }))} /></label>
                ))}
                <button className="pe-btn pe-go" onClick={() => void pic.run('New light', { action: 'light', light })}>Apply light</button>
              </div>
              <p className="pe-hint">Drag the lamp in the picture to where the light should come from.</p>
            </div>
          ) : null}
        </div>
      </div>

      <aside className="pe-hist" ref={historyRef} aria-label="History">
        <div className="pe-colhead">History</div>
        {versions.map((v, i) => (
          <button key={v.id} className={i === current ? 'on' : i > current ? 'later' : ''} onClick={() => go(i)} disabled={!!work} title={`${v.note}\n${new Date(v.at).toLocaleString()}`}>
            {v.thumb ? <img src={url(v.thumb)} alt="" loading="lazy" /> : <span className="pe-noimg" />}
            <span>{v.note}</span>
          </button>
        ))}
        {!versions.length && doc && <button className="on" disabled><img src={url(pic.picture())} alt="" /><span>Original</span></button>}
      </aside>

      {choose && (
        <div className="pe-choose" onClick={() => setChoose(null)}>
          <div onClick={(e) => e.stopPropagation()}>
            <div className="pe-colhead">{choose === 'layer' ? 'A picture as a new layer' : 'A picture to go by'}<button className="pe-ic" onClick={() => setChoose(null)} aria-label="Close">×</button></div>
            <div className="pe-grid">
              {pictures.filter((f) => f !== pic.picture()).map((f) => (
                <button key={f} title={f} onClick={() => { setChoose(null); if (choose === 'layer') void pic.run(`Adding ${f}`, { action: 'image', file: f }).then((r) => { if (r?.touched) { setPicks(r.touched); setTool('layer') } }); else setRefs((l) => (l.includes(f) ? l : [...l, f].slice(-6))) }}><img src={url(f)} alt="" loading="lazy" /><span>{f}</span></button>
              ))}
            </div>
          </div>
        </div>
      )}

      {raw && (
        <CameraRawOverlay sessionId={sessionId} filename={pic.picture()} layer={{ layers, id: raw.id!, width: W, height: H }}
          onClose={() => { setRaw(null); void pic.reopen(pic.picture()) }} onSaved={(f) => { setRaw(null); void pic.reopen(f) }} />
      )}
    </div>,
    document.body,
  )
}

const inside = (p: { x: number; y: number }, b: Box, W: number, H: number) => p.x / W >= b[0] && p.x / W <= b[2] && p.y / H >= b[1] && p.y / H <= b[3]
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
const beyond = (f: { left: number; top: number; width: number; height: number }, W: number, H: number) => f.left < 0 || f.top < 0 || f.left + f.width > W || f.top + f.height > H
const chipText = (x: EditStep) => (x.kind === 'remove' ? 'removed' : x.kind === 'color' ? 'new colour' : x.kind === 'move' ? (moveText(x)) : x.text || '')
function moveText(x: EditStep): string {
  const k = ((x.to![2] - x.to![0]) / Math.max(1e-6, x.box[2] - x.box[0])), moved = Math.abs(x.to![0] + x.to![2] - x.box[0] - x.box[2]) + Math.abs(x.to![1] + x.to![3] - x.box[1] - x.box[3]) > 0.01
  return [moved ? 'moved' : '', Math.abs(k - 1) > 0.02 ? `${Math.round(k * 100)} %` : '', x.angle ? `turned ${x.angle}°` : ''].filter(Boolean).join(', ') || 'in place'
}

/** Whether a layer is in a group, at any depth. */
export function inGroup(layers: LayerState[], l: LayerState, id: string): boolean {
  for (let p = l.parent; p; p = layers.find((x) => x.id === p)?.parent) if (p === id) return true
  return false
}
/** Whether a layer shows, and how strongly, with the groups it is in. */
function seen(layers: LayerState[], l: LayerState): { on: boolean; opacity: number } {
  let on = !l.hidden, opacity = l.opacity ?? 1
  for (let p = l.parent; p; ) { const g = layers.find((x) => x.id === p); if (!g) break; on &&= !g.hidden; opacity *= g.opacity ?? 1; p = g.parent }
  return { on, opacity }
}
function bounds(ls: LayerState[]) {
  const left = Math.min(...ls.map((l) => l.left!)), top = Math.min(...ls.map((l) => l.top!))
  return { left, top, width: Math.max(...ls.map((l) => l.left! + l.width!)) - left, height: Math.max(...ls.map((l) => l.top! + l.height!)) - top }
}
/** A box after its handle `how` was dragged by dx, dy; a corner keeps the proportions when asked. */
function resized(r: { left: number; top: number; width: number; height: number }, how: string, dx: number, dy: number, proportions: boolean) {
  if (how === 'move') return { ...r, left: r.left + dx, top: r.top + dy }
  let w = r.width + (how.includes('e') ? dx : how.includes('w') ? -dx : 0), h = r.height + (how.includes('s') ? dy : how.includes('n') ? -dy : 0)
  if (proportions && how.length === 2) { const k = Math.max(w / r.width, h / r.height); w = r.width * k; h = r.height * k }
  w = Math.max(8, w); h = Math.max(8, h)
  return { width: w, height: h, left: how.includes('w') ? r.left + r.width - w : r.left, top: how.includes('n') ? r.top + r.height - h : r.top }
}
function keepRatio(from: { left: number; top: number; width: number; height: number }, r: { left: number; top: number; width: number; height: number }, how: string, ratio: number) {
  const w = how === 'n' || how === 's' ? r.height * ratio : r.width, h = w / ratio
  return { width: w, height: h, left: how.includes('w') ? from.left + from.width - w : how === 'n' || how === 's' ? from.left + (from.width - w) / 2 : from.left, top: how.includes('n') ? from.top + from.height - h : how === 'e' || how === 'w' ? from.top + (from.height - h) / 2 : from.top }
}
/** The thing itself under the moved frame: the picture, so shifted and scaled that its old place fills the frame. */
function ghost(p: Picked, W: number, H: number, z: number): React.CSSProperties {
  const k = (p.to[2] - p.to[0]) / (p.box[2] - p.box[0]), v = (p.to[3] - p.to[1]) / (p.box[3] - p.box[1])
  return { width: W * z * k, height: H * z * v, left: -p.box[0] * W * z * k, top: -p.box[1] * H * z * v }
}
/** Where the little panel goes: under the thing, above it when there is no room, always inside the stage. */
function place(s: { left: number; top: number; width: number; height: number }, stage: { w: number; h: number }): React.CSSProperties {
  const w = 320, h = 132, left = clamp(s.left + s.width / 2 - w / 2, 12, Math.max(12, stage.w - w - 12))
  const below = s.top + s.height + 14, above = s.top - h - 34
  return { width: w, left, top: below + h < stage.h ? below : above > 8 ? above : Math.max(8, stage.h - h - 12) }
}

export type { Thing }
