'use client'

/**
 * K (Nano Banana 3 plan, 17 Dec 2026): finishing tools in the Img Ops Workshop, no model call, the photo's own
 * pixels at full size.
 *   (Sharpen and denoise are Camera Raw's Detail section — and image_camera_raw's sharpen and noise settings for the
 *    agents — so they are not tools here a second time.)
 *   STRAIGHTEN        a fine angle; the picture shows the turned photo inside its crop with a grid to align to
 *   SCAN              four corners dragged onto the page's corners; it comes back flat (lib/craft/finish.ts)
 */
import { useRef, type CSSProperties } from 'react'
import type { SourceImage } from '@/lib/types'
import type { ImageOpsState } from './types'
import { computeProposedFilename } from './proposed-filename'

export const FINISH_ACCENT = '#64748B' // slate: Camera Raw's, a correction without the model

interface BodyProps {
  state: ImageOpsState
  patch: (p: Partial<ImageOpsState>) => void
  natural: { naturalW: number; naturalH: number }
  sourceFilename: string
  image: SourceImage
}

const leftCol: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }
const rightCol: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }
const labelStyle: CSSProperties = { fontSize: 9, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 8 }
const noteStyle: CSSProperties = { fontSize: 9, color: 'var(--text-dim)', lineHeight: 1.5 }
const readoutStyle: CSSProperties = { fontSize: 11, color: 'var(--text-main)', fontFamily: 'JetBrains Mono, var(--font-mono), monospace', marginTop: 'auto' }
const fileStyle: CSSProperties = { fontSize: 9, color: 'var(--text-muted)', fontFamily: 'JetBrains Mono, var(--font-mono), monospace', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }

function Slider({ label, value, min, max, step = 1, unit = '', onChange }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void }) {
  return (
    <label style={labelStyle}>
      <span style={{ width: 74 }}>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} style={{ flex: 1, accentColor: FINISH_ACCENT }} aria-label={label} />
      <span style={{ width: 44, textAlign: 'right', fontFamily: 'JetBrains Mono, var(--font-mono), monospace', textTransform: 'none' }}>{value > 0 && unit === '°' ? '+' : ''}{value}{unit}</span>
    </label>
  )
}

function Tail({ state, sourceFilename, natural, note }: { state: ImageOpsState; sourceFilename: string; natural: BodyProps['natural']; note: string }) {
  const preview = computeProposedFilename(sourceFilename, state)
  return (
    <div style={rightCol}>
      <div style={noteStyle}>{note}</div>
      <div style={readoutStyle}><span style={{ color: 'var(--text-muted)' }}>full size</span> <strong>{natural.naturalW}×{natural.naturalH}</strong></div>
      {preview && <div style={fileStyle} title={preview.summary}>{preview.summary}</div>}
    </div>
  )
}

export function StraightenBody({ state, patch, natural, sourceFilename }: BodyProps) {
  return (
    <>
      <div style={leftCol}>
        <Slider label="Angle" value={state.straightenAngle} min={-15} max={15} step={0.1} unit="°" onChange={(v) => patch({ straightenAngle: Math.round(v * 10) / 10 })} />
        <div style={{ display: 'flex', gap: 5 }}>
          {[-1, -0.1, 0.1, 1].map((d) => (
            <button key={d} type="button" onClick={() => patch({ straightenAngle: Math.round((state.straightenAngle + d) * 10) / 10 })}
              style={{ height: 22, padding: '0 8px', borderRadius: 4, border: '1px solid var(--border-card)', background: 'transparent', color: 'var(--text-muted)', fontSize: 10, cursor: 'pointer', fontFamily: 'inherit' }}>
              {d > 0 ? '+' : ''}{d}°
            </button>
          ))}
          <button type="button" onClick={() => patch({ straightenAngle: 0 })} style={{ height: 22, padding: '0 8px', borderRadius: 4, border: '1px solid var(--border-card)', background: 'transparent', color: 'var(--text-muted)', fontSize: 10, cursor: 'pointer', fontFamily: 'inherit' }}>0</button>
        </div>
      </div>
      <Tail state={state} sourceFilename={sourceFilename} natural={natural}
        note="Turn until a horizon or a wall lines up with the grid. The photo is cut to the largest rectangle of its own proportions that fits — what you see in the picture is what you get." />
    </>
  )
}

export function ScanBody({ state, patch, natural, sourceFilename }: BodyProps) {
  return (
    <>
      <div style={leftCol}>
        <div style={noteStyle}>Drag the four corners onto the corners of the page, print or photo.</div>
        <label style={labelStyle}>
          <input type="checkbox" checked={state.scanPaper} onChange={(e) => patch({ scanPaper: e.target.checked })} />
          Make the paper white
        </label>
        <button type="button" onClick={() => patch({ scanCorners: null })} style={{ alignSelf: 'flex-start', height: 22, padding: '0 8px', borderRadius: 4, border: '1px solid var(--border-card)', background: 'transparent', color: 'var(--text-muted)', fontSize: 10, cursor: 'pointer', fontFamily: 'inherit' }}>Reset corners</button>
      </div>
      <Tail state={state} sourceFilename={sourceFilename} natural={natural}
        note="It comes back flat and square, as large as its longest edges. White paper stretches the levels so a page photographed in room light reads like a scan." />
    </>
  )
}

/** The default corners: the frame, 6 % in. */
export const defaultScanCorners = (n: { naturalW: number; naturalH: number }): [number, number][] => {
  const ix = n.naturalW * 0.06, iy = n.naturalH * 0.06
  return [[ix, iy], [n.naturalW - ix, iy], [n.naturalW - ix, n.naturalH - iy], [ix, n.naturalH - iy]]
}

/** STRAIGHTEN on the picture: the photo turned and scaled to its crop (what comes out), with a grid to align to. */
export function StraightenOverlay({ imageUrl, angle, natural }: { imageUrl: string; angle: number; natural: { naturalW: number; naturalH: number } }) {
  const t = (Math.abs(angle) * Math.PI) / 180, W = natural.naturalW, H = natural.naturalH
  const k = Math.min(W / (W * Math.cos(t) + H * Math.sin(t)), H / (W * Math.sin(t) + H * Math.cos(t)))
  return (
    <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none', background: '#000' }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={imageUrl} alt="" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', transform: `rotate(${angle}deg) scale(${1 / k})`, transformOrigin: '50% 50%' }} />
      <div style={{ position: 'absolute', inset: 0, backgroundImage: 'linear-gradient(rgba(255,255,255,0.35) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.35) 1px, transparent 1px)', backgroundSize: '12.5% 12.5%' }} />
    </div>
  )
}

/** SCAN on the picture: four corner handles and the outline between them, in the photo's pixels. */
export function ScanCornersOverlay({ corners, natural, onChange }: { corners: [number, number][]; natural: { naturalW: number; naturalH: number }; onChange: (c: [number, number][]) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const drag = useRef<number | null>(null)
  const W = natural.naturalW, H = natural.naturalH
  const toPhoto = (e: React.PointerEvent): [number, number] => {
    const r = box.current!.getBoundingClientRect()
    return [Math.max(0, Math.min(W, ((e.clientX - r.left) / r.width) * W)), Math.max(0, Math.min(H, ((e.clientY - r.top) / r.height) * H))]
  }
  return (
    <div ref={box} style={{ position: 'absolute', inset: 0, touchAction: 'none' }}
      onPointerMove={(e) => { if (drag.current == null) return; const next = corners.map((c) => [...c] as [number, number]); next[drag.current] = toPhoto(e); onChange(next) }}
      onPointerUp={() => { drag.current = null }}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}>
        <path d={`M0 0H${W}V${H}H0Z M${corners.map((c) => c.join(' ')).join(' L')} Z`} fill="rgba(0,0,0,0.45)" fillRule="evenodd" />
        <polygon points={corners.map((c) => c.join(',')).join(' ')} fill="none" stroke={FINISH_ACCENT === '#64748B' ? '#38bdf8' : FINISH_ACCENT} strokeWidth={Math.max(W, H) / 400} />
      </svg>
      {corners.map(([x, y], i) => (
        <div key={i} role="slider" aria-label={['top-left', 'top-right', 'bottom-right', 'bottom-left'][i] + ' corner'} aria-valuenow={Math.round(x)}
          onPointerDown={(e) => { e.stopPropagation(); drag.current = i; box.current?.setPointerCapture(e.pointerId) }}
          style={{ position: 'absolute', left: `${(x / W) * 100}%`, top: `${(y / H) * 100}%`, width: 16, height: 16, marginLeft: -8, marginTop: -8, borderRadius: 8, background: '#fff', border: '2px solid #38bdf8', boxShadow: '0 1px 4px rgba(0,0,0,0.5)', cursor: 'grab' }} />
      ))}
    </div>
  )
}
