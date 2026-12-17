'use client'

/**
 * CameraRawTool — PhotoCraft's Camera Raw filter in IMAGE (work package CR, 2026-12-01).
 *
 * Ralph 2026-12-01: "Like in photoshop, the camera raw filter is an overlay over everything else." So it
 * opens over the whole window: the preview fills the left, the right column holds the histogram, Auto,
 * the eight sections of PhotoCraft's own control column (Light, Color, Effects, Curve, Color Mixer,
 * Color Grading, Detail, Calibration; rows, ranges and track colours from lib/craft/camera-raw.ts) and
 * Cancel / Save.
 *
 * Preview: public/__craft_image__/worker.js holds the photo at most 1200 px and a 480 px draft. While a
 * slider of the long stages (Light, white balance, Texture/Clarity/Dehaze, Calibration) is dragged the
 * draft develops; every release, and every other control, develops the 1200 px preview exactly (the
 * module keeps the long stages' result and reruns the rest). "Draft" shows on the preview until the
 * exact render lands.
 *
 * Save: /api/mcp/image-ops `camera-raw` renders the full photo on the server and writes `<stem>-cr.<ext>`
 * beside it (never over it) with its lineage record. A photo made here opens with its settings and
 * renders again from the photo it was made from (CR.8); saving then updates that file.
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

const PREVIEW_SIDE = 1200
const DRAFT_SIDE = 480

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
  /** After a save: the file written. */
  onSaved: (filename: string) => void
}

type Update = (fn: (s: CameraRawSettings) => CameraRawSettings) => void

export function CameraRawOverlay({ sessionId, filename, onClose, onSaved }: CameraRawOverlayProps) {
  const [settings, setSettings] = useState<CameraRawSettings>(defaultSettings)
  const [src, setSrc] = useState<{ file: string; replace?: string } | null>(null)
  const [phase, setPhase] = useState<'loading' | 'ready' | 'saving' | 'error'>('loading')
  const [message, setMessage] = useState<string | null>(null)
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null)
  const [stats, setStats] = useState<Stats | null>(null)
  const [render, setRender] = useState<{ ms: number; draft: boolean; current: boolean } | null>(null)
  const [before, setBefore] = useState(false)
  const [clip, setClip] = useState({ shadows: false, highlights: false })
  const [open, setOpen] = useState<Record<string, boolean>>({ light: true, color: true })

  const workerRef = useRef<Worker | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const beforeRef = useRef<ImageData | null>(null)
  const afterRef = useRef<{ img: ImageData; draft: boolean } | null>(null)
  const settingsRef = useRef(settings)
  const draggingRef = useRef(false)
  const seqRef = useRef(0)
  const readyRef = useRef(false)
  settingsRef.current = settings

  const set: Update = useCallback((fn) => setSettings((s) => fn(s)), [])

  // ── Paint: the after (or before) picture, with the clipping overlay ──
  const paint = useCallback(() => {
    const c = canvasRef.current
    const base = before ? beforeRef.current : afterRef.current?.img ?? beforeRef.current
    if (!c || !base) return
    const ctx = c.getContext('2d')!
    let img = base
    if (img.width !== c.width) {
      // the draft: drawn up to the preview's size
      const tmp = new OffscreenCanvas(img.width, img.height)
      tmp.getContext('2d')!.putImageData(img, 0, 0)
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(tmp, 0, 0, c.width, c.height)
      if (!clip.shadows && !clip.highlights) return
      img = ctx.getImageData(0, 0, c.width, c.height)
    }
    if (clip.shadows || clip.highlights) {
      const d = new Uint8ClampedArray(img.data)
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], g = d[i + 1], b = d[i + 2]
        if (clip.highlights && (r === 255 || g === 255 || b === 255)) { d[i] = 255; d[i + 1] = 0; d[i + 2] = 0 }
        else if (clip.shadows && (r === 0 || g === 0 || b === 0)) { d[i] = 0; d[i + 1] = 90; d[i + 2] = 255 }
      }
      img = new ImageData(d, img.width, img.height)
    }
    ctx.putImageData(img, 0, 0)
  }, [before, clip])
  useEffect(paint, [paint])

  const develop = useCallback((draft: boolean) => {
    if (!readyRef.current) return
    seqRef.current += 1
    setRender((r) => (r ? { ...r, current: false } : r))
    workerRef.current?.postMessage({ type: 'develop', settings: JSON.stringify(settingsRef.current), draft, seq: seqRef.current })
  }, [])

  // ── Open: which photo (CR.8), the worker, the proxies ──
  useEffect(() => {
    let dead = false
    let worker: Worker | null = null
    ;(async () => {
      try {
        const lineage = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/lineage`).then((r) => r.json()).catch(() => ({ records: [] }))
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
        if (!blob) {
          const res = await fetch(`/${sessionId}/${filename}`)
          if (!res.ok) throw new Error(`${filename}: ${res.status}`)
          blob = await res.blob()
        }
        if (dead) return
        setSrc({ file, replace })
        const v = (await fetch('/__craft_image__/VERSION', { cache: 'no-store' }).then((r) => (r.ok ? r.text() : ''))).trim()
        if (!v) throw new Error('the Camera Raw module is not built here (craft/build.sh image)')
        worker = new Worker(`/__craft_image__/worker.js?v=${v}`, { type: 'module' })
        workerRef.current = worker
        const ready = new Promise<void>((res, rej) => {
          worker!.onerror = (e) => rej(new Error(e.message || 'the preview worker did not start'))
          worker!.onmessage = (e) => { if (e.data.type === 'ready') res() }
        })
        const bmp = await createImageBitmap(blob)
        const nat = { w: bmp.width, h: bmp.height }
        const fit = (side: number) => {
          const k = Math.min(1, side / Math.max(nat.w, nat.h))
          return { w: Math.max(1, Math.round(nat.w * k)), h: Math.max(1, Math.round(nat.h * k)) }
        }
        const pixels = async (size: { w: number; h: number }) => {
          const b = await createImageBitmap(bmp, { resizeWidth: size.w, resizeHeight: size.h, resizeQuality: 'high' })
          const oc = new OffscreenCanvas(size.w, size.h)
          const ctx = oc.getContext('2d')!
          ctx.drawImage(b, 0, 0)
          return ctx.getImageData(0, 0, size.w, size.h)
        }
        const [p, s] = [fit(PREVIEW_SIDE), fit(DRAFT_SIDE)]
        const [pi, si] = await Promise.all([pixels(p), pixels(s)])
        await ready
        if (dead) return
        setNatural(nat)
        beforeRef.current = pi
        const c = canvasRef.current
        if (c) { c.width = p.w; c.height = p.h }
        worker.onmessage = (e) => {
          const m = e.data
          if (m.type === 'opened') {
            readyRef.current = true
            setStats(m.stats)
            setPhase('ready')
            // the photo as it is until the first develop lands (marked Rendering…)
            setRender({ ms: 0, draft: false, current: false })
            develop(false)
          } else if (m.type === 'developed') {
            afterRef.current = { img: new ImageData(new Uint8ClampedArray(m.rgba), m.w, m.h), draft: m.draft }
            setStats(m.stats)
            setRender({ ms: m.ms, draft: m.draft, current: m.seq === seqRef.current && !m.draft })
          } else if (m.type === 'auto') {
            setSettings(fromJson(m.settings))
          } else if (m.type === 'error') {
            setMessage(m.message)
          }
        }
        worker.postMessage(
          { type: 'open', rgba: pi.data.buffer.slice(0), w: p.w, h: p.h, scale: p.w / nat.w, seed: 1, small: { rgba: si.data.buffer, w: s.w, h: s.h, scale: s.w / nat.w } },
        )
      } catch (e) {
        if (!dead) { setPhase('error'); setMessage((e as Error).message) }
      }
    })()
    return () => { dead = true; readyRef.current = false; worker?.terminate() }
  }, [sessionId, filename, develop])

  // a landed render repaints
  useEffect(paint, [render, paint])

  // every settings change develops (a draft while a slider is held)
  useEffect(() => { develop(draggingRef.current) }, [settings, develop])
  useEffect(() => {
    const up = () => { if (draggingRef.current) { draggingRef.current = false; develop(false) } }
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    return () => { window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up) }
  }, [develop])

  const save = useCallback(async () => {
    if (!src || phase !== 'ready') return
    setPhase('saving')
    setMessage(null)
    try {
      const res = await fetch('/api/mcp/image-ops', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, filename: src.file, operation: 'camera-raw', params: { settings: nonDefaults(settingsRef.current), replace: src.replace }, tag: 'B-ROLL' }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok || !body.ok) throw new Error(body.error || `save failed (${res.status})`)
      onSaved(body.outputs[0].filename)
    } catch (e) {
      setPhase('ready')
      setMessage((e as Error).message)
    }
  }, [src, phase, sessionId, onSaved])

  // Esc cancels (as Photoshop's), P shows the photo before
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT') && (t as HTMLInputElement).type !== 'range') return
      if (e.key === 'Escape') onClose()
      else if (e.key === 'p' || e.key === 'P') setBefore((b) => !b)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])

  const stem = (src?.file ?? filename).replace(/\.[^.]+$/, '')
  const ext = (src?.file ?? filename).split('.').pop()?.toLowerCase() ?? 'png'
  const target = src?.replace ?? `${stem}-cr.${['jpg', 'jpeg', 'png', 'webp'].includes(ext) ? ext : 'png'}`

  return createPortal(
    <div className="cr-overlay" onPointerDownCapture={(e) => { if ((e.target as HTMLElement).closest('[data-cr-drag]')) draggingRef.current = true }}>
      <style>{CSS}</style>
      {/* ── header ── */}
      <div className="cr-head">
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, minWidth: 0 }}>
          <span className="cr-title">Camera Raw</span>
          <span className="cr-file" title={src?.file ?? filename}>{src?.file ?? filename}</span>
          {natural && <span className="cr-dim">{natural.w} × {natural.h}</span>}
          {src?.replace && <span className="cr-dim">re-editing {src.replace}</span>}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          {render && render.ms > 0 && <span className="cr-dim">{render.draft ? 'draft' : 'preview'} {render.ms} ms</span>}
          <button className="cr-x" onClick={onClose} title="Cancel (Esc)" aria-label="Close">×</button>
        </div>
      </div>

      {/* ── preview ── */}
      <div className="cr-stage">
        <canvas ref={canvasRef} className="cr-canvas" />
        {phase === 'loading' && <div className="cr-center cr-dim">Opening {filename}…</div>}
        {phase === 'error' && <div className="cr-center cr-err">{message}</div>}
        {render && !render.current && phase !== 'error' && <span className="cr-badge">{render.draft ? 'Draft' : 'Rendering…'}</span>}
        <div className="cr-stagebar">
          <span className="cr-dim">{before ? 'Before' : 'After'} · Fit</span>
          <div className="cr-seg">
            <button className={!before ? 'on' : ''} onClick={() => setBefore(false)}>After</button>
            <button className={before ? 'on' : ''} onClick={() => setBefore(true)} title="P toggles">Before</button>
          </div>
        </div>
      </div>

      {/* ── the column ── */}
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
            {message && phase !== 'error' ? <span className="cr-err">{message}</span> : src?.replace ? `Save updates ${target}` : `Save writes ${target} beside ${src?.file ?? filename}`}
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button className="cr-btn" onClick={onClose}>Cancel</button>
            <button className="cr-btn cr-primary" disabled={phase !== 'ready' || (isIdentity(settings) && !src?.replace)} onClick={save}>
              {phase === 'saving' ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
      </div>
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
      <input type="range" data-cr-drag className={`cr-range ${stops ? 'stops' : ''}`} min={min} max={max} step={step} value={value}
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
      <svg ref={svgRef} data-cr-drag className="cr-curve" viewBox="0 0 255 255" onPointerDown={down} onPointerMove={move} onPointerUp={() => { drag.current = null }}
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
      <div ref={ref} data-cr-drag className="cr-wheel" title="Drag: hue and saturation · double-click to reset"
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
.cr-head { grid-column: 1 / span 2; display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 0 12px 0 18px; border-bottom: 1px solid var(--border-card); }
.cr-title { font-size: 12px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; }
.cr-file { font-size: 12px; color: var(--text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cr-dim { color: var(--text-muted); font-size: 10px; }
.cr-err { color: #f87171; }
.cr-x { width: 28px; height: 28px; border-radius: 6px; border: 1px solid var(--border-card); background: transparent; color: var(--text-muted); font-size: 18px; line-height: 1; cursor: pointer; }
.cr-x:hover { color: var(--text-main); border-color: var(--border-strong); }
.cr-stage { position: relative; min-height: 0; display: flex; align-items: center; justify-content: center; padding: 20px 20px 52px; overflow: hidden; }
.cr-canvas { width: 100%; height: 100%; object-fit: contain; display: block; }
.cr-center { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-size: 12px; }
.cr-badge { position: absolute; top: 14px; left: 50%; transform: translateX(-50%); padding: 3px 9px; border-radius: 4px; background: rgba(0,0,0,0.6); color: #fff;
  font-size: 9px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; }
.cr-stagebar { position: absolute; left: 20px; right: 20px; bottom: 12px; height: 28px; display: flex; align-items: center; justify-content: space-between; }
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
