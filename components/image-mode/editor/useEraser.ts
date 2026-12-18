'use client'

/**
 * The eraser: a layer's mask, painted by hand at the layer's own full size and kept apart from its pixels, so what was
 * erased can be painted back. The canvas it returns stands in the layer's place while it is painted on.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { LayerState } from '@/lib/types'

const load = (src: string) => new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error(src)); i.src = src })

export function useEraser(layer: LayerState | null, url: (f: string) => string, save: (id: string, png: Blob) => void) {
  const canvas = useRef<HTMLCanvasElement | null>(null), mask = useRef<HTMLCanvasElement | null>(null), img = useRef<HTMLImageElement | null>(null), last = useRef<{ x: number; y: number } | null>(null), timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [ready, setReady] = useState(false), mine = useRef<string | undefined>(undefined)
  const id = layer?.id, file = layer?.file, known = layer?.mask

  const draw = useCallback((x = 0, y = 0, w = canvas.current?.width || 0, h = canvas.current?.height || 0) => {
    const c = canvas.current, i = img.current, m = mask.current
    if (!c || !i || !m) return
    const ctx = c.getContext('2d')!
    ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip()
    ctx.globalCompositeOperation = 'copy'; ctx.drawImage(i, 0, 0)
    ctx.globalCompositeOperation = 'destination-in'; ctx.drawImage(m, 0, 0)
    ctx.restore()
  }, [])

  useEffect(() => {
    if (!file) { setReady(false); return }
    // what was just painted here comes back as a file: the canvas has it already
    if (mask.current && mine.current === `${id}|${file}`) return
    let gone = false
    setReady(false); mine.current = undefined
    void Promise.all([load(url(file)), known ? load(url(known)) : null]).then(([i, k]) => {
      if (gone || !canvas.current) return
      img.current = i
      const c = canvas.current, m = document.createElement('canvas')
      c.width = m.width = i.naturalWidth; c.height = m.height = i.naturalHeight
      const ctx = m.getContext('2d')!
      if (k) ctx.drawImage(k, 0, 0, m.width, m.height); else { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, m.width, m.height) }
      mask.current = m
      draw(); setReady(true)
    }).catch(() => {})
    return () => { gone = true }
  }, [id, file, known, url, draw])

  /** A dab or a stroke, in the file's pixels; `back` paints in again. */
  const paint = useCallback((p: { x: number; y: number }, size: number, soft: number, back: boolean, first: boolean) => {
    const m = mask.current
    if (!m) return
    const ctx = m.getContext('2d')!, r = Math.max(0.5, size / 2), a = first || !last.current ? p : last.current, d = Math.hypot(p.x - a.x, p.y - a.y), n = Math.max(1, Math.ceil(d / Math.max(0.5, r * 0.2)))
    ctx.globalCompositeOperation = back ? 'source-over' : 'destination-out'
    for (let i = first ? 0 : 1; i <= n; i++) {
      const x = a.x + ((p.x - a.x) * i) / n, y = a.y + ((p.y - a.y) * i) / n, g = ctx.createRadialGradient(x, y, r * Math.min(0.98, 1 - soft), x, y, r)
      g.addColorStop(0, '#fff'); g.addColorStop(1, 'rgba(255,255,255,0)')
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill()
      if (first && d === 0) break
    }
    last.current = p
    draw(Math.floor(Math.min(a.x, p.x) - r - 2), Math.floor(Math.min(a.y, p.y) - r - 2), Math.ceil(Math.abs(p.x - a.x) + 2 * r + 4), Math.ceil(Math.abs(p.y - a.y) + 2 * r + 4))
  }, [draw])
  const keep = useCallback(() => {
    timer.current = null
    const m = mask.current, l = id
    if (!m || !l) return
    mine.current = `${l}|${file}`
    m.toBlob((b) => { if (b) save(l, b) }, 'image/png')
  }, [id, file, save])
  const lift = useCallback(() => { last.current = null; if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(keep, 700) }, [keep])
  // another layer or another tool: what is painted is kept first
  useEffect(() => () => { if (timer.current) { clearTimeout(timer.current); keep() } }, [keep])
  return { canvas, ready, paint, lift, /** After going back in the history: from the file again. */ forget: () => { mine.current = undefined; mask.current = null } }
}
