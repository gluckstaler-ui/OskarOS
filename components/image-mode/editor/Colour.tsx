'use client'

/** A colour for a thing: its field and hue, as text, or picked from the picture. */
import { useRef, useState } from 'react'
import { Feather } from '@/components/Feather'

type Hsv = [number, number, number]
const hex = ([h, s, v]: Hsv) => { const f = (n: number) => { const k = (n + h / 60) % 6; return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1)))) }; return `#${[f(5), f(3), f(1)].map((x) => x.toString(16).padStart(2, '0')).join('')}` }
const hsv = (c: string): Hsv | null => {
  const m = c.trim().match(/^#?([0-9a-f]{6})$/i)
  if (!m) return null
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255), v = Math.max(r, g, b), d = v - Math.min(r, g, b)
  const h = !d ? 0 : v === r ? ((g - b) / d + 6) % 6 : v === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h * 60, v ? d / v : 0, v]
}

export function Colour({ first, onDone, onBack }: { first?: string; onDone: (c: string) => void; onBack?: () => void }) {
  const [c, setC] = useState<Hsv>(hsv(first || '') || [160, 0.85, 0.72]), [text, setText] = useState<string | null>(null), field = useRef<HTMLDivElement | null>(null)
  const at = (e: React.PointerEvent) => { const r = field.current!.getBoundingClientRect(), x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), y = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)); setC(([h]) => [h, x, 1 - y]); setText(null) }
  const Pipette = typeof window !== 'undefined' ? (window as unknown as { EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> } }).EyeDropper : undefined
  return (
    <div className="pe-colour">
      <div ref={field} className="pe-sv" style={{ background: `linear-gradient(transparent, #000), linear-gradient(90deg, #fff, hsl(${c[0]} 100% 50%))` }} onPointerDown={(e) => { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); at(e) }} onPointerMove={(e) => { if (e.buttons) at(e) }}>
        <i style={{ left: `${c[1] * 100}%`, top: `${(1 - c[2]) * 100}%`, background: hex(c) }} />
      </div>
      <input className="pe-hue" type="range" min={0} max={359} value={Math.round(c[0])} aria-label="Hue" onChange={(e) => { setC(([, s, v]) => [Number(e.target.value), s, v]); setText(null) }} />
      <div className="pe-colourrow">
        <span className="pe-hex"><i style={{ background: hex(c) }} /><input value={text ?? hex(c).toUpperCase()} aria-label="Colour as text" onChange={(e) => { setText(e.target.value); const v = hsv(e.target.value); if (v) setC(v) }} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') onDone(hex(c)) }} /></span>
        {Pipette && <button className="pe-ic" title="Pick a colour from the screen" aria-label="Pick a colour from the screen" onClick={() => { void new Pipette().open().then((r) => { const v = hsv(r.sRGBHex); if (v) { setC(v); setText(null) } }).catch(() => {}) }}><Feather name="crosshair" size={14} /></button>}
        <span className="pe-grow" />{onBack && <button className="pe-btn" onClick={onBack}>Back</button>}
        <button className="pe-btn go" onClick={() => onDone(hex(c))}>Colour it</button>
      </div>
    </div>
  )
}
