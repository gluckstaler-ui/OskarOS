'use client'

/**
 * CameraRawTool — PhotoCraft's Camera Raw filter in IMAGE, over the whole window ("Like in photoshop, the camera raw
 * filter is an overlay over everything else", Ralph 2026-12-01).
 *
 * The stage holds the photo at its FULL size and nothing else: no small copy, no draft. Every move of a slider
 * develops every pixel on the GPU (public/__craft_image_gpu__/worker.js, craft/image-gpu) and the canvas, as many
 * pixels as the screen has, shows it at Fit, at 100 % or anywhere between ("I want to see the 4k picture with full
 * detail and when I change a lever then it does it on the real picture", 18 Dec 2026). Save keeps exactly these
 * pixels: they go to /api/mcp/image-ops `camera-raw`, which writes `<stem>-cr.<ext>` beside the photo (never over it)
 * with its lineage record. A photo made here opens with its settings, on the photo it was made from; saving then
 * updates that file.
 *
 * The right column: histogram, Auto, the looks, and the eight sections of PhotoCraft's own control column (rows,
 * ranges and track colours from lib/craft/camera-raw.ts).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  BANDS, COLOR, CURVE_REGIONS, CURVE_SPLITS, DETAIL, EFFECTS, GRAIN, GRADING_TAIL, LIGHT, PRIMARIES, SECTIONS,
  VIGNETTE, VIGNETTE_STYLES, WHEELS, bandStops, defaultSettings, formatValue, fromJson, isIdentity, nonDefaults,
  resetSection, sectionEdited,
  type CameraRawSettings, type GradeWheel, type MixerTab, type PointCurve, type SliderRow,
} from '@/lib/craft/camera-raw'
import { LOOKS } from '@/lib/craft/looks'
import type { LayerState } from '@/lib/types'

/** Room around the photo at Fit, in CSS pixels. */
const FIT_MARGIN = 20
/** Zoom steps of + and −, screen pixels per photo pixel. */
const ZOOMS = [0.05, 0.1, 0.17, 0.25, 0.33, 0.5, 0.67, 1, 2, 3, 4, 8, 16]
const FLAGS = { before: 1, shadows: 2, highlights: 4, alone: 8 }

interface Stats {
  pixels: number
  red: number[]
  green: number[]
  blue: number[]
  luminance: number[]
  clip: { shadows: { any: number; all: number }; highlights: { any: number; all: number } }
}

export interface CameraRawOverlayProps {
  sessionId: string
  /** The photo the user opened (a Camera Raw save re-opens on the photo it was made from). */
  filename: string
  onClose: () => void
  /** After a save: the file written; `layered` when it went into one layer of a picture. */
  onSaved: (filename: string, layered?: boolean) => void
  /** One layer of a picture (`filename`): it alone is developed, the others stand around it as they are. */
  layer?: { layers: LayerState[]; id: string; width: number; height: number }
  /** In the picture desk: its stage over the picture, its column in the desk's right column (no window over everything). */
  into?: { stage: HTMLElement; panel: HTMLElement }
}

type Update = (fn: (s: CameraRawSettings) => CameraRawSettings) => void

/**
 * One layer, at its place in the picture, and the layers below and above it: three pictures of the same size, the frame
 * and whatever of the layer reaches beyond it. Every pixel as it is in the files.
 */
async function layerStage(sessionId: string, { layers, id, width, height }: NonNullable<CameraRawOverlayProps['layer']>) {
  const me = layers.find((l) => l.id === id)!, left = Math.min(0, me.left || 0), top = Math.min(0, me.top || 0)
  const w = Math.max(width, me.left! + me.width!) - left, h = Math.max(height, me.top! + me.height!) - top
  const at = layers.indexOf(me)
  const paint = async (ls: LayerState[], alone = false) => {
    const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!
    let any = false
    for (const l of ls) {
      if (l.kind === 'group') continue
      let on = alone || !l.hidden, opacity = alone ? 1 : l.opacity ?? 1
      for (let g = alone ? undefined : layers.find((x) => x.id === l.parent); g; g = layers.find((x) => x.id === g!.parent)) { on &&= !g.hidden; opacity *= g.opacity ?? 1 }
      if (!on) continue
      const res = await fetch(`/${sessionId}/${l.file}`)
      if (!res.ok) throw new Error(`${l.name}: ${res.status}`)
      const bmp = await createImageBitmap(await res.blob())
      ctx.globalAlpha = opacity
      ctx.globalCompositeOperation = (!alone && l.blend && l.blend !== 'normal' ? l.blend : 'source-over') as GlobalCompositeOperation
      ctx.drawImage(bmp, l.left! - left, l.top! - top, l.width!, l.height!)
      bmp.close()
      any = true
    }
    return any ? ctx.getImageData(0, 0, w, h).data.buffer : undefined
  }
  const [rgba, below, above] = await Promise.all([paint([me], true), paint(layers.slice(0, at)), paint(layers.slice(at + 1))])
  return { w, h, rgba: rgba!, below, above, left, top, opacity: me.opacity ?? 1 }
}

/**
 * The filter on a picture. One with layers (a Photoshop file) shows them on the left: the whole picture, or one layer
 * with the others standing around it untouched. Going to another layer keeps what was done on this one.
 */
export function CameraRawOverlay(props: CameraRawOverlayProps) {
  const { sessionId, filename, layer } = props
  const [stack, setStack] = useState<CameraRawOverlayProps['layer'] | null | undefined>(layer)
  const [opened, setOpened] = useState(0)
  const read = useCallback(async (id: string | null) => {
    const r = await fetch('/api/mcp/image-ops', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId, filename, operation: 'layers', params: { action: 'state' } }) }).then((x) => x.json()).catch(() => null)
    const L = r?.layers
    setStack(L?.layers?.length ? { layers: L.layers, id: id ?? '', width: L.width, height: L.height } : null)
    setOpened((n) => n + 1)
  }, [sessionId, filename])
  useEffect(() => { if (!layer) void read(null) }, [layer, read])
  if (stack === undefined) return null
  const one = stack?.id ? stack : undefined
  return <CameraRawStage key={`${opened}-${stack?.id || ''}`} {...props} layer={one} stack={stack || undefined}
    onGo={(id, kept) => { if (kept) void read(id); else if (stack) setStack({ ...stack, id: id ?? '' }) }} />
}

function CameraRawStage({ sessionId, filename, onClose, onSaved, layer, stack, onGo, into }: CameraRawOverlayProps & {
  stack?: CameraRawOverlayProps['layer']
  /** To another layer, or (null) the whole picture; `kept`: this one was saved first. */
  onGo: (id: string | null, kept: boolean) => void
}) {
  const me = layer?.layers.find((l) => l.id === layer.id)
  // the layer as it was when the filter opened
  const layerRef = useRef(layer), placeRef = useRef({ left: 0, top: 0 })
  const [alone, setAlone] = useState(false)
  const [settings, setSettings] = useState<CameraRawSettings>(defaultSettings)
  const [src, setSrc] = useState<{ file: string; replace?: string } | null>(null)
  const [phase, setPhase] = useState<'loading' | 'ready' | 'saving' | 'error'>('loading')
  const [message, setMessage] = useState<string | null>(null)
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null)
  const [stats, setStats] = useState<Stats | null>(null)
  const [ms, setMs] = useState<number | null>(null)
  const [before, setBefore] = useState(false)
  const [clip, setClip] = useState({ shadows: false, highlights: false })
  const [open, setOpen] = useState<Record<string, boolean>>({ light: true, color: true })
  /** What the stage shows: `zoom` in screen pixels per photo pixel (null: Fit), around the photo's point (cx, cy). */
  const [view, setView] = useState<{ zoom: number | null; cx: number; cy: number }>({ zoom: null, cx: 0, cy: 0 })
  const [stage, setStage] = useState({ w: 0, h: 0, dpr: 1 })

  const workerRef = useRef<Worker | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const pixelsRef = useRef<((m: { rgba: ArrayBuffer; w: number; h: number }) => void) | null>(null)
  const settingsRef = useRef(settings)
  settingsRef.current = settings

  const set: Update = useCallback((fn) => setSettings((s) => fn(s)), [])

  // ── The view: screen pixels per photo pixel, and the photo's point in the middle of the stage ──
  const cw = Math.round(stage.w * stage.dpr), ch = Math.round(stage.h * stage.dpr)
  const fit = natural && cw && ch
    ? Math.min((cw - 2 * FIT_MARGIN * stage.dpr) / natural.w, (ch - 2 * FIT_MARGIN * stage.dpr) / natural.h, stage.dpr)
    : 1
  const zoom = view.zoom ?? fit
  const middle = useCallback((z: number, cx: number, cy: number) => {
    // never past the photo's edge by more than the margin; a side that fits stays in the middle
    if (!natural) return { cx, cy }
    const m = (FIT_MARGIN * stage.dpr) / z
    const along = (c: number, size: number, canvas: number) => {
      const half = canvas / z / 2
      return size + 2 * m <= canvas / z ? size / 2 : Math.min(size + m - half, Math.max(half - m, c))
    }
    return { cx: along(cx, natural.w, cw), cy: along(cy, natural.h, ch) }
  }, [natural, stage.dpr, cw, ch])
  const at = natural ? (view.zoom === null ? { cx: natural.w / 2, cy: natural.h / 2 } : middle(zoom, view.cx, view.cy)) : { cx: 0, cy: 0 }

  useEffect(() => {
    if (!natural || !cw || !ch) return
    workerRef.current?.postMessage({
      type: 'view', cw, ch, step: 1 / zoom, x: at.cx - cw / zoom / 2, y: at.cy - ch / zoom / 2, opacity: alone ? 1 : layerRef.current?.layers.find((l) => l.id === layerRef.current!.id)?.opacity ?? 1,
      flags: (alone ? FLAGS.alone : 0) | (before ? FLAGS.before : 0) | (clip.shadows ? FLAGS.shadows : 0) | (clip.highlights ? FLAGS.highlights : 0),
    })
  }, [natural, cw, ch, zoom, at.cx, at.cy, before, clip, alone])

  /** Zooms to `z` (null: Fit) with the photo's point under the stage's point (x, y), CSS pixels, staying there. */
  const zoomTo = useCallback((z: number | null, x = stage.w / 2, y = stage.h / 2) => {
    if (z === null) { setView({ zoom: null, cx: 0, cy: 0 }); return }
    z = Math.min(16, Math.max(Math.min(fit, 0.05), z))
    const dx = (x - stage.w / 2) * stage.dpr, dy = (y - stage.h / 2) * stage.dpr
    const c = middle(z, at.cx + dx / zoom - dx / z, at.cy + dy / zoom - dy / z)
    setView({ zoom: z, ...c })
  }, [stage, fit, middle, at.cx, at.cy, zoom])
  const step = useCallback((dir: 1 | -1) => {
    const next = dir > 0 ? ZOOMS.find((z) => z > zoom * 1.01) : [...ZOOMS].reverse().find((z) => z < zoom * 0.99)
    if (next) zoomTo(next)
  }, [zoom, zoomTo])

  // pinch or ⌘-scroll zooms at the pointer, a plain scroll moves the photo (a listener of its own: React's is passive)
  const wheel = useRef<(e: WheelEvent) => void>(() => {})
  wheel.current = (e) => {
    e.preventDefault()
    const r = stageRef.current!.getBoundingClientRect()
    if (e.ctrlKey || e.metaKey) zoomTo(zoom * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.003)), e.clientX - r.left, e.clientY - r.top)
    else if (view.zoom !== null) setView({ zoom, ...middle(zoom, at.cx + (e.deltaX * stage.dpr) / zoom, at.cy + (e.deltaY * stage.dpr) / zoom) })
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

  // drag moves the photo; a click goes to 100 % at that point, and back to Fit
  const grab = useRef<{ x: number; y: number; cx: number; cy: number; moved: boolean } | null>(null)
  const down = (e: React.PointerEvent) => {
    if (e.button !== 0 || !natural) return
    grab.current = { x: e.clientX, y: e.clientY, cx: at.cx, cy: at.cy, moved: false }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const move = (e: React.PointerEvent) => {
    const g = grab.current
    if (!g) return
    if (Math.hypot(e.clientX - g.x, e.clientY - g.y) > 3) g.moved = true
    if (g.moved && view.zoom !== null) setView({ zoom, ...middle(zoom, g.cx - ((e.clientX - g.x) * stage.dpr) / zoom, g.cy - ((e.clientY - g.y) * stage.dpr) / zoom) })
  }
  const up = (e: React.PointerEvent) => {
    const g = grab.current
    grab.current = null
    if (!g || g.moved) return
    const r = stageRef.current!.getBoundingClientRect()
    if (view.zoom === null) zoomTo(1, e.clientX - r.left, e.clientY - r.top)
    else zoomTo(null)
  }

  // ── Open: which photo (CR.8), the worker and its canvas, every pixel of the photo ──
  useEffect(() => {
    let dead = false
    let worker: Worker | null = null
    const canvas = document.createElement('canvas')
    canvas.className = 'cr-canvas'
    stageRef.current?.prepend(canvas)
    ;(async () => {
      try {
        const one = layerRef.current
        const lineage = one ? { records: [] } : await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/lineage`).then((r) => r.json()).catch(() => ({ records: [] }))
        const rec = (lineage.records ?? []).filter((r: { mode?: string; resultImage?: string }) => r.mode === 'camera-raw' && r.resultImage === filename).pop()
        let file = filename
        let replace: string | undefined
        let blob: Blob | null = null
        if (rec?.parentImage) {
          const res = await fetch(`/${sessionId}/${rec.parentImage}`)
          if (res.ok) {
            file = rec.parentImage
            replace = filename
            blob = await res.blob()
            setSettings(fromJson(rec.cameraRaw?.settings))
          }
        }
        if (!blob && !one) {
          const res = await fetch(`/${sessionId}/${filename}`)
          if (!res.ok) throw new Error(`${filename}: ${res.status}`)
          blob = await res.blob()
        }
        if (dead) return
        setSrc({ file, replace })
        const v = (await fetch('/__craft_image_gpu__/VERSION', { cache: 'no-store' }).then((r) => (r.ok ? r.text() : ''))).trim()
        if (!v) throw new Error('the Camera Raw module is not built here (craft/build.sh image-gpu)')
        worker = new Worker(`/__craft_image_gpu__/worker.js?v=${v}`, { type: 'module' })
        // listened to from the first moment: it says `loaded` while the photo is still being decoded
        const photo: Promise<{ w: number; h: number; rgba: ArrayBuffer; below?: ArrayBuffer; above?: ArrayBuffer }> = one ? layerStage(sessionId, one).then(({ left, top, opacity: _o, ...p }) => { placeRef.current = { left, top }; return p }) : createImageBitmap(blob!).then((bmp) => {
          const { width: w, height: h } = bmp
          const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!
          ctx.drawImage(bmp, 0, 0)
          bmp.close()
          return { w, h, rgba: ctx.getImageData(0, 0, w, h).data.buffer }
        })
        worker.onerror = (e) => { setPhase('error'); setMessage(e.message || 'the Camera Raw worker did not start') }
        worker.onmessage = async (e) => {
          const m = e.data
          if (m.type === 'loaded') {
            const off = canvas.transferControlToOffscreen()
            worker!.postMessage({ type: 'start', canvas: off }, [off])
          } else if (m.type === 'ready') {
            try {
              const p = await photo
              worker!.postMessage({ type: 'open', ...p }, [p.rgba, p.below, p.above].filter((b): b is ArrayBuffer => !!b))
            } catch (err) { setPhase('error'); setMessage((err as Error).message) }
          } else if (m.type === 'opened') {
            const { w, h } = await photo
            if (dead) return
            workerRef.current = worker
            setStats(m.stats)
            setNatural({ w, h })
            setPhase('ready')
            worker!.postMessage({ type: 'develop', settings: JSON.stringify(settingsRef.current) })
          } else if (m.type === 'developed') setMs(m.ms)
          else if (m.type === 'stats') setStats(m.stats)
          else if (m.type === 'auto') setSettings(fromJson(m.settings))
          else if (m.type === 'pixels') { pixelsRef.current?.(m); pixelsRef.current = null }
          else if (m.type === 'error') { setMessage(m.message); setPhase((p) => (p === 'loading' ? 'error' : p === 'saving' ? 'ready' : p)) }
        }
      } catch (e) {
        if (!dead) { setPhase('error'); setMessage((e as Error).message) }
      }
    })()
    return () => { dead = true; workerRef.current = null; worker?.terminate(); canvas.remove() }
  }, [sessionId, filename])

  // every move of a slider develops the photo
  useEffect(() => { workerRef.current?.postMessage({ type: 'develop', settings: JSON.stringify(settings) }) }, [settings])

  const save = useCallback(async (then?: () => void) => {
    if (!src || phase !== 'ready' || !workerRef.current) return
    setPhase('saving')
    setMessage(null)
    try {
      const px = await new Promise<{ rgba: ArrayBuffer; w: number; h: number }>((ok) => {
        pixelsRef.current = ok
        workerRef.current!.postMessage({ type: 'pixels' })
      })
      const form = new FormData()
      const one = layerRef.current
      form.set('body', JSON.stringify(one ? {
        sessionId, filename, operation: 'layers',
        params: { action: 'develop', layer: one.id, settings: nonDefaults(settingsRef.current), pixels: { w: px.w, h: px.h, ...placeRef.current } },
      } : {
        sessionId, filename: src.file, operation: 'camera-raw', tag: 'B-ROLL',
        params: { settings: nonDefaults(settingsRef.current), replace: src.replace, pixels: { w: px.w, h: px.h } },
      }))
      form.set('pixels', new Blob([px.rgba]))
      const res = await fetch('/api/mcp/image-ops', { method: 'POST', body: form })
      const body = await res.json().catch(() => ({}))
      if (!res.ok || !body.ok) throw new Error(body.error || `save failed (${res.status})`)
      if (then) then()
      else if (one) onSaved(body.layers.picture, true)
      else onSaved(body.outputs[0].filename)
    } catch (e) {
      setPhase('ready')
      setMessage((e as Error).message)
    }
  }, [src, phase, sessionId, filename, onSaved])

  // Esc cancels (as Photoshop's), P shows the photo before
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT') && (t as HTMLInputElement).type !== 'range') return
      if (e.key === 'Escape') onClose()
      else if (e.key === 'p' || e.key === 'P') setBefore((b) => !b)
      else if (e.key === '+' || e.key === '=') { e.preventDefault(); step(1) }
      else if (e.key === '-') { e.preventDefault(); step(-1) }
      else if (e.key === '0') { e.preventDefault(); zoomTo(null) }
      else if (e.key === '1') { e.preventDefault(); zoomTo(1) }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose, step, zoomTo])

  const all = stack?.layers.filter((l) => l.kind !== 'group') || [], listed = all.length > 1 ? all : null
  const go = (id: string | null) => {
    if ((layer?.id ?? null) === id) return
    // what was done on this layer stays; the whole picture's copy is only written by Save
    if (layer && !isIdentity(settingsRef.current)) void save(() => onGo(id, true))
    else onGo(id, false)
  }

  const stem = (src?.file ?? filename).replace(/\.[^.]+$/, '')
  const ext = (src?.file ?? filename).split('.').pop()?.toLowerCase() ?? 'png'
  const target = src?.replace ?? `${stem}-cr.${['jpg', 'jpeg', 'png', 'webp'].includes(ext) ? ext : 'png'}`

  const headEl = (
      <div className="cr-head">
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, minWidth: 0 }}>
          <span className="cr-title">Camera Raw</span>
          <span className="cr-file" title={src?.file ?? filename}>{me ? `${me.name} · ${filename}` : src?.file ?? filename}</span>
          {natural && <span className="cr-dim">{natural.w} × {natural.h}</span>}
          {src?.replace && <span className="cr-dim">re-editing {src.replace}</span>}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button className="cr-x" onClick={onClose} title="Cancel (Esc)" aria-label="Close">×</button>
        </div>
      </div>
  )
  const stageEl = (
      <div className="cr-stagebox">
        <div ref={stageRef} className={`cr-stage ${view.zoom === null ? 'fit' : 'in'}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} data-testid="cr-stage" data-ms={ms ?? ''} />
        {phase === 'loading' && <div className="cr-center cr-dim">Opening {filename}…</div>}
        {phase === 'error' && <div className="cr-center cr-err">{message}</div>}
        <div className="cr-stagebar">
          <div className="cr-seg">
            <button onClick={() => step(-1)} title="Zoom out (−)" aria-label="Zoom out">−</button>
            <button className={view.zoom === null ? 'on' : ''} onClick={() => zoomTo(null)} title="The whole photo (0)">Fit</button>
            <button className={view.zoom === 1 ? 'on' : ''} onClick={() => zoomTo(1)} title="One photo pixel is one screen pixel (1)">100 %</button>
            <button onClick={() => step(1)} title="Zoom in (+)" aria-label="Zoom in">+</button>
            <span className="cr-zoom">{natural ? `${zoom * 100 < 10 ? (zoom * 100).toFixed(1) : Math.round(zoom * 100)} %` : ''}</span>
          </div>
          {layer && layer.layers.filter((l) => l.kind !== 'group').length > 1 && (
            <div className="cr-seg">
              <button className={!alone ? 'on' : ''} onClick={() => setAlone(false)} title="With the other layers around it, as they are">In the picture</button>
              <button className={alone ? 'on' : ''} onClick={() => setAlone(true)}>Layer alone</button>
            </div>
          )}
          <div className="cr-seg">
            <button className={!before ? 'on' : ''} onClick={() => setBefore(false)}>After</button>
            <button className={before ? 'on' : ''} onClick={() => setBefore(true)} title="P toggles">Before</button>
          </div>
        </div>
      </div>
  )
  const panelEl = (
      <div className="cr-panel">
        <Histogram stats={stats} clip={clip} onClip={(k) => setClip((c) => ({ ...c, [k]: !c[k] }))} />
        <div className="cr-tools">
          <button className="cr-btn" disabled={phase !== 'ready'} onClick={() => workerRef.current?.postMessage({ type: 'auto', settings: JSON.stringify(settingsRef.current) })} title="Exposure, Contrast, Highlights, Shadows, Whites and Blacks from the photo">Auto</button>
          <button className="cr-btn" disabled={isIdentity(settings)} onClick={() => setSettings(defaultSettings())}>Reset all</button>
        </div>
        {/* H (17 Dec 2026): the looks — the tone presets as slider values (lib/craft/looks.ts); a click sets the sliders */}
        <div className="cr-looks">
          <span className="cr-looks-label">Looks</span>
          {LOOKS.map((l) => {
            const on = JSON.stringify(nonDefaults(fromJson(l.settings))) === JSON.stringify(nonDefaults(settings))
            return (
              <button key={l.name} className={`cr-look${on ? ' on' : ''}`} title={`${l.note}${l.replaces ? ` · was Edit › ${l.replaces}` : ''}`}
                onClick={() => setSettings(fromJson(l.settings))}>{l.name}</button>
            )
          })}
        </div>
        <div className="cr-sections">
          {SECTIONS.map((sec) => {
            const edited = sectionEdited(settings, sec.id)
            return (
              <div key={sec.id} className="cr-section">
                <div className="cr-sechead" onClick={() => setOpen((o) => ({ ...o, [sec.id]: !o[sec.id] }))}>
                  <span className={`cr-chev ${open[sec.id] ? 'open' : ''}`}>▸</span>
                  <span>{sec.label}</span>
                  {edited && <span className="cr-dot" title="edited" />}
                  <span style={{ flex: 1 }} />
                  {edited && (
                    <button className="cr-reset" onClick={(e) => { e.stopPropagation(); set((s) => resetSection(s, sec.id)) }} title={`Reset ${sec.label}`}>Reset</button>
                  )}
                </div>
                {open[sec.id] && <div className="cr-secbody">{sectionBody(sec.id, settings, set, stats)}</div>}
              </div>
            )
          })}
        </div>
        <div className="cr-foot">
          <div className="cr-dim cr-target" title={target}>
            {message && phase !== 'error' ? <span className="cr-err">{message}</span> : me ? `Only “${me.name}” changes` : src?.replace ? `Save updates ${target}` : `Save writes ${target} beside ${src?.file ?? filename}`}
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button className="cr-btn" onClick={onClose}>Cancel</button>
            <button className="cr-btn cr-primary" disabled={phase !== 'ready' || (isIdentity(settings) && !src?.replace)} onClick={() => void save()}>
              {phase === 'saving' ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
      </div>
  )
  // in the picture desk: no window over everything; the layer is picked in the desk's own list
  if (into) return <>
    {createPortal(<div className="cr-embed"><style>{CSS}</style>{headEl}{stageEl}</div>, into.stage)}
    {createPortal(<div className="cr-embedpanel">{panelEl}</div>, into.panel)}
  </>
  return createPortal(
    <div className={`cr-overlay${listed ? ' with-layers' : ''}`}>
      <style>{CSS}</style>
      {headEl}
      {listed && (
        <div className="cr-layers">
          <button className={!layer ? 'on' : ''} onClick={() => go(null)} disabled={phase !== 'ready'}><span><img src={`/${sessionId}/${filename}`} alt="" /></span>The whole picture</button>
          {[...listed].reverse().map((l) => (
            <button key={l.id} className={layer?.id === l.id ? 'on' : ''} onClick={() => go(l.id!)} disabled={phase !== 'ready'} title={l.name} style={{ opacity: l.hidden ? 0.5 : 1 }}><span><img src={`/${sessionId}/${l.file}`} alt="" /></span>{l.name}</button>
          ))}
        </div>
      )}
      {stageEl}
      {panelEl}
    </div>,
    document.body,
  )
}

// ── Sections ────────────────────────────────────────────────────────────────

function sectionBody(id: string, s: CameraRawSettings, set: Update, stats: Stats | null) {
  const rows = (table: SliderRow[]) => table.map((r) => <Row key={r.key} row={r} value={s[r.key] as number} set={set} />)
  switch (id) {
    case 'light': return rows(LIGHT)
    case 'color': return rows(COLOR)
    case 'effects':
      return (
        <>
          {rows(EFFECTS)}
          <div className="cr-sub">Vignette</div>
          <label className="cr-row cr-select">
            <span className="cr-label">Style</span>
            <select value={s.vignetteStyle} onChange={(e) => set((x) => ({ ...x, vignetteStyle: e.target.value as CameraRawSettings['vignetteStyle'] }))}>
              {VIGNETTE_STYLES.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
            </select>
          </label>
          {rows(VIGNETTE)}
          <div className="cr-sub">Grain</div>
          {rows(GRAIN)}
        </>
      )
    case 'curve': return <CurveSection s={s} set={set} stats={stats} />
    case 'mixer': return <MixerSection s={s} set={set} />
    case 'grading': return <GradingSection s={s} set={set} />
    case 'detail': return rows(DETAIL)
    case 'calibration':
      return (
        <>
          <Row row={{ key: 'shadowTint', label: 'Shadows Tint', min: -100, max: 100, step: 1, stops: ['#4caf50', '#e8e8e8', '#d040b0'] }} value={s.shadowTint} set={set} />
          {PRIMARIES.map((p, i) => (
            <div key={p}>
              <div className="cr-sub">{p} Primary</div>
              <Slider label="Hue" value={s.calibrationHue[i]} min={-100} max={100} step={1} def={0}
                onChange={(v) => set((x) => { const a = [...x.calibrationHue] as [number, number, number]; a[i] = v; return { ...x, calibrationHue: a } })} />
              <Slider label="Saturation" value={s.calibrationSat[i]} min={-100} max={100} step={1} def={0}
                onChange={(v) => set((x) => { const a = [...x.calibrationSat] as [number, number, number]; a[i] = v; return { ...x, calibrationSat: a } })} />
            </div>
          ))}
        </>
      )
  }
  return null
}

function Row({ row, value, set }: { row: SliderRow; value: number; set: Update }) {
  const def = defaultSettings()[row.key] as number
  return (
    <Slider label={row.label} value={value} min={row.min} max={row.max} step={row.step} def={def} stops={row.stops} fmt={(v) => formatValue(row.key, v)}
      onChange={(v) => set((s) => ({ ...s, [row.key]: v }))} />
  )
}

/** One slider row: label, value (type to set), the track; double-click the label or the track to reset. */
function Slider({ label, value, min, max, step, def, stops, fmt, onChange }: {
  label: string; value: number; min: number; max: number; step: number; def: number; stops?: string[]
  fmt?: (v: number) => string; onChange: (v: number) => void
}) {
  const [text, setText] = useState<string | null>(null)
  const shown = fmt ? fmt(value) : String(Math.round(value))
  const commit = () => {
    if (text !== null) {
      const v = Number(text.replace(',', '.'))
      if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, v)))
    }
    setText(null)
  }
  const track = stops ? `linear-gradient(90deg, ${stops.join(', ')})` : undefined
  return (
    <div className="cr-row">
      <div className="cr-rowtop">
        <span className="cr-label" onDoubleClick={() => onChange(def)} title="Double-click to reset">{label}</span>
        <input className={`cr-num ${value !== def ? 'edited' : ''}`} value={text ?? shown} onChange={(e) => setText(e.target.value)}
          onFocus={(e) => { setText(shown); e.target.select() }} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
      </div>
      <input type="range" className={`cr-range ${stops ? 'stops' : ''}`} min={min} max={max} step={step} value={value}
        style={track ? ({ ['--track' as string]: track } as React.CSSProperties) : undefined}
        onChange={(e) => onChange(Number(e.target.value))} onDoubleClick={() => onChange(def)} />
    </div>
  )
}

// ── Curve ───────────────────────────────────────────────────────────────────

const CHANNELS: { key: 'pointCurve' | 'pointCurveRed' | 'pointCurveGreen' | 'pointCurveBlue'; label: string; color: string }[] = [
  { key: 'pointCurve', label: 'RGB', color: 'var(--text-main)' },
  { key: 'pointCurveRed', label: 'Red', color: '#ef4444' },
  { key: 'pointCurveGreen', label: 'Green', color: '#22c55e' },
  { key: 'pointCurveBlue', label: 'Blue', color: '#3b82f6' },
]

/** Fritsch–Carlson monotone cubic through the points (what craft-develop's curve_lut evaluates), sampled for drawing. */
function monotone(pts: PointCurve, samples = 96): [number, number][] {
  const p = [...pts].sort((a, b) => a[0] - b[0])
  if (p.length < 2) return [[0, 0], [255, 255]]
  const n = p.length
  const d: number[] = [], m: number[] = new Array(n).fill(0)
  for (let i = 0; i < n - 1; i++) d.push((p[i + 1][1] - p[i][1]) / (p[i + 1][0] - p[i][0]))
  m[0] = d[0]; m[n - 1] = d[n - 2]
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue }
    const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i] }
  }
  const out: [number, number][] = []
  for (let k = 0; k <= samples; k++) {
    const x = (255 * k) / samples
    let y: number
    if (x <= p[0][0]) y = p[0][1]
    else if (x >= p[n - 1][0]) y = p[n - 1][1]
    else {
      let i = 0
      while (x > p[i + 1][0]) i++
      const h = p[i + 1][0] - p[i][0], t = (x - p[i][0]) / h
      const h00 = 2 * t ** 3 - 3 * t ** 2 + 1, h10 = t ** 3 - 2 * t ** 2 + t, h01 = -2 * t ** 3 + 3 * t ** 2, h11 = t ** 3 - t ** 2
      y = h00 * p[i][1] + h10 * h * m[i] + h01 * p[i + 1][1] + h11 * h * m[i + 1]
    }
    out.push([x, Math.min(255, Math.max(0, y))])
  }
  return out
}

function CurveSection({ s, set, stats }: { s: CameraRawSettings; set: Update; stats: Stats | null }) {
  const [ch, setCh] = useState(0)
  const channel = CHANNELS[ch]
  const pts = s[channel.key]
  const svgRef = useRef<SVGSVGElement | null>(null)
  const drag = useRef<number | null>(null)
  const write = (next: PointCurve) => {
    const identity = next.length === 2 && next[0][0] === 0 && next[0][1] === 0 && next[1][0] === 255 && next[1][1] === 255
    set((x) => ({ ...x, [channel.key]: identity ? [] : next }))
  }
  const at = (e: React.PointerEvent) => {
    const r = svgRef.current!.getBoundingClientRect()
    return [((e.clientX - r.left) / r.width) * 255, 255 - ((e.clientY - r.top) / r.height) * 255]
  }
  const down = (e: React.PointerEvent) => {
    const [x, y] = at(e)
    const cur: PointCurve = pts.length ? pts.map((q) => [q[0], q[1]] as [number, number]) : [[0, 0], [255, 255]]
    const r = svgRef.current!.getBoundingClientRect(), tol = (10 / r.width) * 255
    let i = cur.findIndex((q) => Math.hypot(q[0] - x, q[1] - y) < tol)
    if (i < 0) {
      if (cur.length >= 16) return
      cur.push([Math.round(x), Math.round(y)])
      cur.sort((a, b) => a[0] - b[0])
      i = cur.findIndex((q) => q[0] === Math.round(x) && q[1] === Math.round(y))
      if (cur.some((q, k) => k > 0 && q[0] - cur[k - 1][0] < 1)) return
      write(cur)
    }
    drag.current = i
    ;(e.target as Element).setPointerCapture?.(e.pointerId)
  }
  const move = (e: React.PointerEvent) => {
    const i = drag.current
    if (i === null) return
    const [x, y] = at(e)
    const cur: PointCurve = (pts.length ? pts : [[0, 0], [255, 255]]).map((q) => [q[0], q[1]] as [number, number])
    if (i >= cur.length) return
    // dragged well outside: the point goes (two stay)
    if ((y < -24 || y > 279) && cur.length > 2) { cur.splice(i, 1); drag.current = null; write(cur); return }
    const lo = i > 0 ? cur[i - 1][0] + 1 : 0, hi = i < cur.length - 1 ? cur[i + 1][0] - 1 : 255
    cur[i] = [Math.round(Math.min(hi, Math.max(lo, x))), Math.round(Math.min(255, Math.max(0, y)))]
    write(cur)
  }
  const shown = pts.length ? pts : [[0, 0], [255, 255]] as PointCurve
  const path = monotone(shown).map(([x, y], k) => `${k ? 'L' : 'M'}${x.toFixed(1)} ${(255 - y).toFixed(1)}`).join(' ')
  const hist = stats?.luminance
  const hmax = hist ? Math.max(1, ...hist.slice(1, 255)) : 1
  const histPath = hist ? `M0 255 ${hist.map((v, i) => `L${i} ${(255 - Math.min(1, v / hmax) * 200).toFixed(1)}`).join(' ')} L255 255 Z` : ''
  return (
    <>
      <div className="cr-seg cr-seg-full" style={{ marginBottom: 8 }}>
        {CHANNELS.map((c, i) => (
          <button key={c.key} className={i === ch ? 'on' : ''} onClick={() => setCh(i)}>
            {c.label}{s[c.key].length ? ' •' : ''}
          </button>
        ))}
      </div>
      <svg ref={svgRef} className="cr-curve" viewBox="0 0 255 255" onPointerDown={down} onPointerMove={move} onPointerUp={() => { drag.current = null }}
        onDoubleClick={() => write([[0, 0], [255, 255]])}>
        <rect x="0" y="0" width="255" height="255" className="cr-curve-bg" />
        {hist && <path d={histPath} className="cr-curve-hist" />}
        {[64, 128, 191].map((g) => <g key={g}><line x1={g} y1="0" x2={g} y2="255" className="cr-grid" /><line x1="0" y1={g} x2="255" y2={g} className="cr-grid" /></g>)}
        <line x1="0" y1="255" x2="255" y2="0" className="cr-grid" />
        <path d={path} fill="none" stroke={channel.color} strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
        {pts.map((q, i) => <circle key={i} cx={q[0]} cy={255 - q[1]} r="3.6" className="cr-pt" style={{ stroke: channel.color }} />)}
      </svg>
      <div className="cr-hint cr-dim">Click to add a point, drag it off the box to remove it, double-click to reset.</div>
      {CURVE_REGIONS.map((r) => <Row key={r.key} row={r} value={s[r.key] as number} set={set} />)}
      {CURVE_SPLITS.map((label, i) => (
        <Slider key={label} label={label} value={s.curveSplits[i]} min={0} max={100} step={1} def={[25, 50, 75][i]}
          onChange={(v) => set((x) => { const a = [...x.curveSplits] as [number, number, number]; a[i] = v; return { ...x, curveSplits: a } })} />
      ))}
    </>
  )
}

// ── Color Mixer ─────────────────────────────────────────────────────────────

function MixerSection({ s, set }: { s: CameraRawSettings; set: Update }) {
  const [tab, setTab] = useState<MixerTab>('hue')
  const key = tab === 'hue' ? 'hslHue' : tab === 'sat' ? 'hslSat' : 'hslLum'
  return (
    <>
      <div className="cr-seg cr-seg-full" style={{ marginBottom: 6 }}>
        {(['hue', 'sat', 'lum'] as MixerTab[]).map((t) => (
          <button key={t} className={t === tab ? 'on' : ''} onClick={() => setTab(t)}>{t === 'hue' ? 'Hue' : t === 'sat' ? 'Saturation' : 'Luminance'}</button>
        ))}
      </div>
      {BANDS.map((b, k) => (
        <Slider key={b.label} label={b.label} value={s[key][k]} min={-100} max={100} step={1} def={0} stops={bandStops(tab, b.hue)}
          fmt={(v) => (v > 0 ? '+' : '') + Math.round(v)}
          onChange={(v) => set((x) => { const a = [...x[key]]; a[k] = v; return { ...x, [key]: a } })} />
      ))}
    </>
  )
}

// ── Color Grading ───────────────────────────────────────────────────────────

function Wheel({ label, w, onChange }: { label: string; w: GradeWheel; onChange: (w: GradeWheel) => void }) {
  const ref = useRef<HTMLDivElement | null>(null)
  const pick = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect()
    const dx = e.clientX - (r.left + r.width / 2), dy = (r.top + r.height / 2) - e.clientY
    const hue = Math.round(((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360)
    const sat = Math.round(Math.min(1, Math.hypot(dx, dy) / (r.width / 2)) * 100)
    onChange({ ...w, hue, sat })
  }
  const a = (w.hue * Math.PI) / 180, k = w.sat / 100
  return (
    <div className="cr-wheelbox">
      <div className="cr-sub" style={{ margin: '0 0 4px' }}>{label}</div>
      <div ref={ref} className="cr-wheel" title="Drag: hue and saturation · double-click to reset"
        onPointerDown={(e) => { (e.target as Element).setPointerCapture?.(e.pointerId); pick(e) }}
        onPointerMove={(e) => { if (e.buttons) pick(e) }}
        onDoubleClick={() => onChange({ hue: 0, sat: 0, lum: w.lum })}>
        <span className="cr-puck" style={{ left: `${50 + 50 * k * Math.cos(a)}%`, top: `${50 - 50 * k * Math.sin(a)}%` }} />
      </div>
      <div className="cr-wheelread cr-dim">H {Math.round(w.hue)} · S {Math.round(w.sat)}</div>
      <Slider label="Luminance" value={w.lum} min={-100} max={100} step={1} def={0} fmt={(v) => (v > 0 ? '+' : '') + Math.round(v)}
        onChange={(v) => onChange({ ...w, lum: v })} />
    </div>
  )
}

function GradingSection({ s, set }: { s: CameraRawSettings; set: Update }) {
  return (
    <>
      <div className="cr-wheels">
        {WHEELS.map((wh) => (
          <Wheel key={wh.key} label={wh.label} w={s[wh.key]} onChange={(w) => set((x) => ({ ...x, [wh.key]: w }))} />
        ))}
      </div>
      {GRADING_TAIL.map((r) => <Row key={r.key} row={r} value={s[r.key] as number} set={set} />)}
    </>
  )
}

// ── Histogram ───────────────────────────────────────────────────────────────

function Histogram({ stats, clip, onClip }: { stats: Stats | null; clip: { shadows: boolean; highlights: boolean }; onClip: (k: 'shadows' | 'highlights') => void }) {
  const ref = useRef<HTMLCanvasElement | null>(null)
  useEffect(() => {
    const c = ref.current
    if (!c) return
    const dpr = window.devicePixelRatio || 1
    const W = c.clientWidth, H = c.clientHeight
    c.width = Math.round(W * dpr); c.height = Math.round(H * dpr)
    const ctx = c.getContext('2d')!
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.fillStyle = '#161618'
    ctx.fillRect(0, 0, W, H)
    if (!stats) return
    const peak = Math.max(1, ...[stats.red, stats.green, stats.blue].flatMap((b) => b.slice(1, 255)))
    ctx.globalCompositeOperation = 'lighter'
    for (const [bins, color] of [[stats.red, 'rgba(230,60,60,0.85)'], [stats.green, 'rgba(60,200,80,0.85)'], [stats.blue, 'rgba(70,110,255,0.85)']] as [number[], string][]) {
      ctx.beginPath()
      ctx.moveTo(0, H)
      for (let i = 0; i < 256; i++) ctx.lineTo((i / 255) * W, H - Math.min(1, bins[i] / peak) * (H - 6))
      ctx.lineTo(W, H)
      ctx.closePath()
      ctx.fillStyle = color
      ctx.fill()
    }
    ctx.globalCompositeOperation = 'source-over'
  }, [stats])
  const sh = stats?.clip.shadows.any ?? 0, hi = stats?.clip.highlights.any ?? 0
  const pct = (v: number) => (v * 100 < 0.1 && v > 0 ? '<0.1' : (v * 100).toFixed(1))
  return (
    <div className="cr-hist">
      <canvas ref={ref} />
      <button className={`cr-tri left ${clip.shadows ? 'on' : ''} ${sh > 0.0005 ? 'hot' : ''}`} onClick={() => onClip('shadows')} title={`Shadow clipping ${pct(sh)} % · click to show`} />
      <button className={`cr-tri right ${clip.highlights ? 'on' : ''} ${hi > 0.0005 ? 'hot' : ''}`} onClick={() => onClip('highlights')} title={`Highlight clipping ${pct(hi)} % · click to show`} />
    </div>
  )
}

// ── Style ───────────────────────────────────────────────────────────────────

const CSS = `
.cr-overlay { position: fixed; inset: 0; z-index: 10000; display: grid; grid-template-rows: 48px minmax(0, 1fr); grid-template-columns: minmax(0, 1fr) 340px;
  background: var(--bg-app); color: var(--text-main); font-family: var(--font-sans); font-size: 11px; }
.cr-overlay.with-layers { grid-template-columns: 190px minmax(0, 1fr) 340px; }
.cr-embed { position: absolute; inset: 0; z-index: 6; display: grid; grid-template-rows: 48px minmax(0, 1fr); background: var(--bg-app); color: var(--text-main); font-family: var(--font-sans); }
.cr-embedpanel { flex: 1; min-height: 0; display: flex; } .cr-embedpanel .cr-panel { flex: 1; border-left: 0; }
.cr-layers { min-height: 0; overflow-y: auto; padding: 8px 6px; border-right: 1px solid var(--border-card); background: var(--bg-card); }
.cr-layers button { display: flex; align-items: center; gap: 9px; width: 100%; height: 44px; padding: 0 8px; border: 0; border-radius: 8px; background: transparent; color: var(--text-main); font: inherit; font-size: 12px; text-align: left; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer; }
.cr-layers button:hover { background: var(--hover-overlay); } .cr-layers button.on { background: var(--accent-dim, rgba(59,130,246,.16)); font-weight: 600; }
.cr-layers span { width: 40px; height: 30px; flex: none; border-radius: 4px; overflow: hidden; background: repeating-conic-gradient(#c9c9c9 0 25%, #fff 0 50%) 0 0 / 10px 10px; } .cr-layers img { width: 100%; height: 100%; object-fit: contain; display: block; }
.cr-head { grid-column: 1 / -1; display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 0 12px 0 18px; border-bottom: 1px solid var(--border-card); }
.cr-title { font-size: 12px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; }
.cr-file { font-size: 12px; color: var(--text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cr-dim { color: var(--text-muted); font-size: 10px; }
.cr-err { color: #f87171; }
.cr-x { width: 28px; height: 28px; border-radius: 6px; border: 1px solid var(--border-card); background: transparent; color: var(--text-muted); font-size: 18px; line-height: 1; cursor: pointer; }
.cr-x:hover { color: var(--text-main); border-color: var(--border-strong); }
.cr-stagebox { position: relative; min-height: 0; min-width: 0; display: grid; grid-template-rows: minmax(0, 1fr) 52px; grid-template-columns: minmax(0, 1fr); }
.cr-stage { position: relative; min-height: 0; overflow: hidden; touch-action: none; }
.cr-stage.fit { cursor: zoom-in; } .cr-stage.in { cursor: grab; } .cr-stage.in:active { cursor: grabbing; }
.cr-canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.cr-center { position: absolute; inset: 0 0 52px; pointer-events: none; display: flex; align-items: center; justify-content: center; font-size: 12px; }
.cr-stagebar { min-width: 0; gap: 12px; white-space: nowrap; padding: 0 20px; display: flex; align-items: center; justify-content: space-between; border-top: 1px solid var(--border-card); }
.cr-zoom { align-self: center; min-width: 44px; padding: 0 8px 0 6px; font-family: var(--font-mono); font-size: 10px; text-align: right; color: var(--text-muted); }
.cr-seg { display: inline-flex; gap: 2px; padding: 3px; background: var(--pill-bg); border: 1px solid var(--pill-border); border-radius: 6px; }
.cr-seg button { padding: 4px 10px; border: none; border-radius: 4px; background: transparent; color: var(--text-muted); font: inherit; font-size: 9px; font-weight: 700;
  letter-spacing: 0.05em; text-transform: uppercase; cursor: pointer; }
.cr-seg button.on { background: var(--accent); color: #fff; }
.cr-seg-full { display: flex; } .cr-seg-full button { flex: 1; padding: 4px 4px; }
.cr-panel { min-height: 0; display: flex; flex-direction: column; border-left: 1px solid var(--border-card); background: var(--bg-card); }
.cr-hist { position: relative; margin: 12px 12px 8px; height: 104px; border-radius: 6px; overflow: hidden; border: 1px solid var(--border-card); }
.cr-hist canvas { width: 100%; height: 100%; display: block; }
.cr-tri { position: absolute; top: 6px; width: 0; height: 0; padding: 0; border: none; background: transparent; cursor: pointer; }
.cr-tri.left { left: 6px; border-top: 9px solid #5a5a60; border-right: 9px solid transparent; }
.cr-tri.right { right: 6px; border-top: 9px solid #5a5a60; border-left: 9px solid transparent; }
.cr-tri.left.hot { border-top-color: #3b82f6; } .cr-tri.right.hot { border-top-color: #ef4444; }
.cr-tri.on { filter: drop-shadow(0 0 2px #fff); }
.cr-tools { display: flex; gap: 6px; padding: 0 12px 10px; border-bottom: 1px solid var(--border-card); }
.cr-looks { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; padding: 8px 12px 10px; border-bottom: 1px solid var(--border-card); }
.cr-looks-label { font-size: 9px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: var(--text-dim); margin-right: 4px; }
.cr-look { height: 22px; padding: 0 9px; border-radius: 11px; border: 1px solid var(--border-card); background: transparent; color: var(--text-muted); font: inherit; font-size: 10px; cursor: pointer; white-space: nowrap; }
.cr-look:hover { border-color: var(--border-strong); color: var(--text-main); background: var(--hover-overlay); }
.cr-look.on { border-color: #64748B; background: rgba(100,116,139,0.2); color: var(--text-main); font-weight: 700; }
.cr-btn { padding: 6px 12px; border-radius: 6px; border: 1px solid var(--border-card); background: transparent; color: var(--text-main); font: inherit; font-size: 9px;
  font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; cursor: pointer; }
.cr-btn:hover:not(:disabled) { border-color: var(--border-strong); background: var(--hover-overlay); }
.cr-btn:disabled { opacity: 0.45; cursor: default; }
.cr-primary { border-color: rgba(34,197,94,0.55); background: rgba(34,197,94,0.18); color: #22C55E; min-width: 84px; }
.cr-primary:hover:not(:disabled) { background: rgba(34,197,94,0.26); border-color: rgba(34,197,94,0.7); }
.cr-sections { flex: 1; min-height: 0; overflow-y: auto; }
.cr-section { border-bottom: 1px solid var(--border-card); }
.cr-sechead { display: flex; align-items: center; gap: 8px; height: 34px; padding: 0 12px; cursor: pointer; font-size: 10px; font-weight: 700; letter-spacing: 0.08em;
  text-transform: uppercase; user-select: none; }
.cr-sechead:hover { background: var(--hover-overlay); }
.cr-chev { display: inline-block; width: 8px; color: var(--text-muted); transition: transform 0.12s; font-size: 9px; }
.cr-chev.open { transform: rotate(90deg); }
.cr-dot { width: 5px; height: 5px; border-radius: 50%; background: var(--accent); }
.cr-reset { border: none; background: transparent; color: var(--text-muted); font: inherit; font-size: 9px; font-weight: 600; letter-spacing: 0.04em; cursor: pointer; padding: 2px 4px; }
.cr-reset:hover { color: var(--text-main); }
.cr-secbody { padding: 2px 12px 12px; }
.cr-sub { margin: 10px 0 2px; font-size: 9px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: var(--text-muted); }
.cr-row { display: block; padding: 3px 0 2px; }
.cr-rowtop { display: flex; align-items: center; justify-content: space-between; height: 18px; }
.cr-label { color: var(--text-main); font-size: 11px; cursor: default; user-select: none; }
.cr-num { width: 52px; height: 18px; padding: 0 4px; border: 1px solid transparent; border-radius: 3px; background: transparent; color: var(--text-muted);
  font-family: var(--font-mono); font-size: 10px; text-align: right; }
.cr-num.edited { color: var(--text-main); }
.cr-num:hover { border-color: var(--border-card); } .cr-num:focus { outline: none; border-color: var(--accent); color: var(--text-main); }
.cr-select { display: flex; align-items: center; justify-content: space-between; height: 26px; }
.cr-select select { font: inherit; font-size: 11px; color: var(--text-main); background: var(--bg-app); border: 1px solid var(--border-card); border-radius: 4px; padding: 2px 4px; }
.cr-range { -webkit-appearance: none; appearance: none; width: 100%; height: 16px; margin: 0; background: transparent; cursor: pointer; display: block; }
.cr-range::-webkit-slider-runnable-track { height: 3px; border-radius: 2px; background: var(--track, var(--border-strong)); }
.cr-range::-moz-range-track { height: 3px; border-radius: 2px; background: var(--track, var(--border-strong)); }
.cr-range.stops::-webkit-slider-runnable-track { height: 4px; }
.cr-range::-webkit-slider-thumb { -webkit-appearance: none; width: 12px; height: 12px; margin-top: -4.5px; border-radius: 50%; background: #f4f4f5; border: 1px solid rgba(0,0,0,0.5);
  box-shadow: 0 1px 2px rgba(0,0,0,0.35); }
.cr-range.stops::-webkit-slider-thumb { margin-top: -4px; }
.cr-range::-moz-range-thumb { width: 12px; height: 12px; border-radius: 50%; background: #f4f4f5; border: 1px solid rgba(0,0,0,0.5); }
.cr-range:focus { outline: none; } .cr-range:focus-visible::-webkit-slider-thumb { box-shadow: 0 0 0 3px var(--accent-dim); }
.cr-curve { display: block; width: 100%; aspect-ratio: 1; border-radius: 4px; cursor: crosshair; touch-action: none; }
.cr-curve-bg { fill: #161618; } .cr-curve-hist { fill: rgba(255,255,255,0.10); }
.cr-grid { stroke: rgba(255,255,255,0.12); stroke-width: 1; vector-effect: non-scaling-stroke; }
.cr-pt { fill: #161618; stroke-width: 1.6; vector-effect: non-scaling-stroke; }
.cr-hint { margin: 4px 0 6px; font-size: 9px; }
.cr-wheels { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 14px; margin-top: 4px; }
.cr-wheelbox { min-width: 0; }
.cr-wheel { position: relative; width: 100%; aspect-ratio: 1; border-radius: 50%; cursor: crosshair; touch-action: none;
  background: radial-gradient(circle closest-side, rgb(150,150,150) 0%, rgba(150,150,150,0) 100%),
    conic-gradient(from 90deg, hsl(0 85% 55%), hsl(330 85% 55%), hsl(300 85% 55%), hsl(270 85% 55%), hsl(240 85% 55%), hsl(210 85% 55%), hsl(180 85% 55%),
      hsl(150 85% 55%), hsl(120 85% 55%), hsl(90 85% 55%), hsl(60 85% 55%), hsl(30 85% 55%), hsl(0 85% 55%));
  box-shadow: inset 0 0 0 1px rgba(0,0,0,0.25); }
.cr-puck { position: absolute; width: 10px; height: 10px; margin: -5px 0 0 -5px; border-radius: 50%; border: 2px solid #fff; box-shadow: 0 0 0 1px rgba(0,0,0,0.5); pointer-events: none; }
.cr-wheelread { margin: 3px 0 0; font-family: var(--font-mono); font-size: 9px; text-align: center; }
.cr-foot { padding: 10px 12px 12px; border-top: 1px solid var(--border-card); display: flex; flex-direction: column; gap: 8px; }
.cr-target { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
`
