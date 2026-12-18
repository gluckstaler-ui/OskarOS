'use client'

/**
 * The layers pulled apart in space, after Flow's Image Extract: every layer on a plane of its own, turned with the mouse,
 * as far apart as the depth says. What is under the pointer is found through the planes by its own pixels, the front one
 * first, so layers are pointed at and picked here as in the flat view.
 */
import { useEffect, useRef, useState } from 'react'
import type { LayerState } from '@/lib/types'
import { pathOf, through, within } from './geometry'
import type { Lines } from './select'

const FAR = 1700
export interface Turn { x: number; y: number }
export const FRONT: Turn = { x: -11, y: -27 }

export function Explode({ layers, W, H, z, mid, depth, turn, setTurn, url, picks, hover, setHover, pick, solid, outline, menu }: {
  layers: { l: LayerState; opacity: number }[]
  W: number
  H: number
  /** Screen pixels per picture pixel, and where the middle of the picture is. */
  z: number
  mid: { x: number; y: number }
  depth: number
  turn: Turn
  setTurn: (t: Turn) => void
  url: (f: string) => string
  picks: string[]
  hover: string | null
  setHover: (id: string | null) => void
  pick: (id: string | null, e: React.PointerEvent) => void
  /** Whether a layer is solid at a point of its box, 0–1. */
  solid: (l: LayerState, x: number, y: number) => boolean
  /** Its outline, 0–1 of its box; none for what fills it. */
  outline: (l: LayerState) => Lines | undefined
  menu: (id: string, e: React.MouseEvent) => void
}) {
  // they come apart from the flat picture
  const [apart, setApart] = useState(false), [held, setHeld] = useState(false), grab = useRef<{ x: number; y: number; t: Turn; moved: boolean } | null>(null), box = useRef<HTMLDivElement | null>(null)
  useEffect(() => { const t = requestAnimationFrame(() => requestAnimationFrame(() => setApart(true))); return () => cancelAnimationFrame(t) }, [])
  const now = apart ? turn : { x: 0, y: 0 }, at = (i: number) => (apart ? (i - (layers.length - 1) / 2) * depth : 0)
  const under = (e: { clientX: number; clientY: number }): string | null => {
    const r = box.current!.getBoundingClientRect(), p = { x: e.clientX - r.left - mid.x, y: e.clientY - r.top - mid.y }
    // the plane nearest to the eye first: turned round, that is the last one
    const order = layers.map((x, i) => ({ ...x, i })).sort((a, b) => (Math.cos((turn.y * Math.PI) / 180) * Math.cos((turn.x * Math.PI) / 180) >= 0 ? b.i - a.i : a.i - b.i))
    for (const { l, i } of order) {
      const q = through(p, FAR, turn, at(i))
      if (!q) continue
      const s = within({ left: l.left!, top: l.top!, width: l.width!, height: l.height!, angle: l.angle, flipX: l.flipX, flipY: l.flipY }, { x: q.x / z + W / 2, y: q.y / z + H / 2 })
      if (s.x >= 0 && s.y >= 0 && s.x < 1 && s.y < 1 && solid(l, s.x, s.y)) return l.id!
    }
    return null
  }
  return (
    <div ref={box} className={`pe-space${held ? ' held' : ''}`} style={{ perspective: FAR, perspectiveOrigin: `${mid.x}px ${mid.y}px` }} data-testid="pe-space"
      onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); grab.current = { x: e.clientX, y: e.clientY, t: turn, moved: false }; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId) }}
      onPointerMove={(e) => {
        const g = grab.current
        if (!g) { const id = under(e); if (id !== hover) setHover(id); return }
        if (!g.moved && Math.hypot(e.clientX - g.x, e.clientY - g.y) < 4) return
        g.moved = true; setHeld(true); setHover(null)
        setTurn({ y: g.t.y + (e.clientX - g.x) * 0.28, x: Math.max(-80, Math.min(80, g.t.x - (e.clientY - g.y) * 0.22)) })
      }}
      onPointerUp={(e) => { const g = grab.current; grab.current = null; setHeld(false); if (g && !g.moved) pick(under(e), e) }}
      onPointerLeave={() => setHover(null)} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); const id = under(e); if (id) menu(id, e) }} onDoubleClick={(e) => e.stopPropagation()}>
      <div className="pe-cube" style={{ left: mid.x - (W * z) / 2, top: mid.y - (H * z) / 2, width: W * z, height: H * z, transform: `rotateX(${now.x}deg) rotateY(${now.y}deg)` }}>
        {layers.map(({ l, opacity }, i) => {
          const on = picks.includes(l.id!), lit = hover === l.id, lines = on || lit ? outline(l) : undefined, w = l.width! * z, h = l.height! * z
          return (
            <div key={l.id} className={`pe-plane${on ? ' on' : ''}${lit ? ' lit' : ''}`} style={{ left: l.left! * z, top: l.top! * z, width: w, height: h, transform: `translateZ(${at(i)}px)${l.angle ? ` rotate(${l.angle}deg)` : ''}${l.flipX || l.flipY ? ` scale(${l.flipX ? -1 : 1}, ${l.flipY ? -1 : 1})` : ''}` }}>
              <img src={url(l.file)} alt={l.name} draggable={false} style={{ opacity, ...(l.mask ? { maskImage: `url(${url(l.mask)})`, maskSize: '100% 100%' } : {}) }} />
              {(on || lit) && <svg width={w} height={h}>{lines ? <><path d={pathOf(lines, w, h)} className="halo" /><path d={pathOf(lines, w, h)} className="ink" /></> : <rect x={1} y={1} width={Math.max(0, w - 2)} height={Math.max(0, h - 2)} className="ink" />}</svg>}
              {(on || lit) && <span style={{ transform: l.flipX ? 'translate(-50%, 0) scaleX(-1)' : undefined }}>{l.name}</span>}
            </div>
          )
        })}
      </div>
    </div>
  )
}
