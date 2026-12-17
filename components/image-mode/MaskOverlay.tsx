'use client'

/**
 * MaskOverlay — 1:1 hard binary mask painter for Nano Banana 3 (`BASE_IMAGE` + `MASK`).
 *
 * Mounts inside CanvasPreview's shrink-wrapped `imageOpsOverlay` container so pointer
 * coordinates map 1:1 onto the image's natural pixels. Displays the masked edit area in
 * semi-transparent magenta while exporting a clean black/white PNG data URL
 * (#FFFFFF = edit region, #000000 = strictly locked pixels).
 */
import { useCallback, useEffect, useRef, useState } from 'react'

export interface MaskOverlayProps {
  natural: { naturalW: number; naturalH: number }
  /** Called whenever the painted mask changes (`null` when cleared/empty). */
  onMaskChange: (maskDataUrl: string | null) => void
  onClose?: () => void
  expandPx: number
  onExpandChange: (v: number) => void
  featherPx: number
  onFeatherChange: (v: number) => void
  /** Pick the area by naming it (E, 17 Dec 2026): Nano Banana 3 finds it; answers the mask's URL (white = the thing). */
  onPick?: (subject: string) => Promise<string>
}

type MaskTool = 'brush' | 'eraser' | 'rect'

export function MaskOverlay({
  natural,
  onMaskChange,
  onClose,
  expandPx,
  onExpandChange,
  featherPx,
  onFeatherChange,
  onPick,
}: MaskOverlayProps) {
  const [pickText, setPickText] = useState('')
  const [picking, setPicking] = useState<'idle' | 'busy' | string>('idle')
  const displayCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const [tool, setTool] = useState<MaskTool>('brush')
  const [brushSize, setBrushSize] = useState(48) // in natural pixels (auto-scaled)
  const [hasStrokes, setHasStrokes] = useState(false)
  const drawingRef = useRef(false)
  const lastPtRef = useRef<{ x: number; y: number } | null>(null)
  const rectStartRef = useRef<{ x: number; y: number } | null>(null)
  const rectPrevImgRef = useRef<ImageData | null>(null)

  const w = Math.max(1, Math.min(2048, natural.naturalW))
  const h = Math.max(1, Math.min(2048, Math.round((natural.naturalH * w) / Math.max(1, natural.naturalW))))

  // Initialize offscreen binary mask canvas whenever natural dimensions change
  useEffect(() => {
    const off = document.createElement('canvas')
    off.width = w
    off.height = h
    const ctx = off.getContext('2d')
    if (ctx) {
      ctx.fillStyle = '#000000'
      ctx.fillRect(0, 0, w, h)
    }
    maskCanvasRef.current = off
    const disp = displayCanvasRef.current
    if (disp) {
      disp.width = w
      disp.height = h
      disp.getContext('2d')?.clearRect(0, 0, w, h)
    }
    setHasStrokes(false)
    onMaskChange(null)
    // Scale default brush reasonably to canvas width (~6%)
    setBrushSize(Math.max(16, Math.round(w * 0.06)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [w, h])

  const redrawDisplay = useCallback(() => {
    const off = maskCanvasRef.current
    const disp = displayCanvasRef.current
    if (!off || !disp) return
    const octx = off.getContext('2d')
    const dctx = disp.getContext('2d')
    if (!octx || !dctx) return
    const src = octx.getImageData(0, 0, off.width, off.height)
    const dst = dctx.createImageData(off.width, off.height)
    let anyWhite = false
    for (let i = 0; i < src.data.length; i += 4) {
      const v = src.data[i]
      if (v > 127) {
        anyWhite = true
        dst.data[i] = 236     // magenta-pink highlight
        dst.data[i + 1] = 72
        dst.data[i + 2] = 153
        dst.data[i + 3] = 118
      }
    }
    dctx.putImageData(dst, 0, 0)
    setHasStrokes(anyWhite)
    onMaskChange(anyWhite ? off.toDataURL('image/png') : null)
  }, [onMaskChange])

  const toCanvasCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const el = displayCanvasRef.current!
    const r = el.getBoundingClientRect()
    return {
      x: ((e.clientX - r.left) / Math.max(1, r.width)) * el.width,
      y: ((e.clientY - r.top) / Math.max(1, r.height)) * el.height,
    }
  }

  const paintStroke = (from: { x: number; y: number }, to: { x: number; y: number }, erase: boolean) => {
    const off = maskCanvasRef.current
    const ctx = off?.getContext('2d')
    if (!ctx) return
    ctx.save()
    ctx.strokeStyle = erase ? '#000000' : '#ffffff'
    ctx.fillStyle = erase ? '#000000' : '#ffffff'
    ctx.lineWidth = brushSize
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.moveTo(from.x, from.y)
    ctx.lineTo(to.x, to.y)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(to.x, to.y, brushSize / 2, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    const pt = toCanvasCoords(e)
    drawingRef.current = true
    if (tool === 'rect') {
      rectStartRef.current = pt
      const octx = maskCanvasRef.current?.getContext('2d')
      if (octx && maskCanvasRef.current) {
        rectPrevImgRef.current = octx.getImageData(0, 0, maskCanvasRef.current.width, maskCanvasRef.current.height)
      }
    } else {
      lastPtRef.current = pt
      paintStroke(pt, pt, tool === 'eraser')
      redrawDisplay()
    }
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return
    const pt = toCanvasCoords(e)
    if (tool === 'rect' && rectStartRef.current && rectPrevImgRef.current) {
      const octx = maskCanvasRef.current?.getContext('2d')
      if (!octx) return
      octx.putImageData(rectPrevImgRef.current, 0, 0)
      const s = rectStartRef.current
      octx.fillStyle = '#ffffff'
      octx.fillRect(Math.min(s.x, pt.x), Math.min(s.y, pt.y), Math.abs(pt.x - s.x), Math.abs(pt.y - s.y))
      redrawDisplay()
    } else if (lastPtRef.current) {
      paintStroke(lastPtRef.current, pt, tool === 'eraser')
      lastPtRef.current = pt
      redrawDisplay()
    }
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return
    drawingRef.current = false
    lastPtRef.current = null
    rectStartRef.current = null
    rectPrevImgRef.current = null
    try { e.currentTarget.releasePointerCapture(e.pointerId) } catch {}
    redrawDisplay()
  }

  const handleInvert = () => {
    const off = maskCanvasRef.current
    const ctx = off?.getContext('2d')
    if (!off || !ctx) return
    const img = ctx.getImageData(0, 0, off.width, off.height)
    for (let i = 0; i < img.data.length; i += 4) {
      const v = img.data[i] > 127 ? 0 : 255
      img.data[i] = v
      img.data[i + 1] = v
      img.data[i + 2] = v
      img.data[i + 3] = 255
    }
    ctx.putImageData(img, 0, 0)
    redrawDisplay()
  }

  const handleClear = () => {
    const off = maskCanvasRef.current
    const ctx = off?.getContext('2d')
    if (!off || !ctx) return
    ctx.fillStyle = '#000000'
    ctx.fillRect(0, 0, off.width, off.height)
    redrawDisplay()
  }

  /** Named area → mask: Nano Banana 3 finds it (~20 s); it lands in the painted mask, where Brush and Erase still work. */
  const handlePick = async () => {
    if (!onPick || !pickText.trim() || picking === 'busy') return
    setPicking('busy')
    try {
      const url = await onPick(pickText.trim())
      const im = new Image()
      await new Promise<void>((ok, bad) => { im.onload = () => ok(); im.onerror = () => bad(new Error('the mask did not load')); im.src = url })
      const off = maskCanvasRef.current
      const ctx = off?.getContext('2d')
      if (!off || !ctx) return
      // add to what is painted already (lighten: white wins)
      ctx.globalCompositeOperation = 'lighten'
      ctx.drawImage(im, 0, 0, off.width, off.height)
      ctx.globalCompositeOperation = 'source-over'
      redrawDisplay()
      setPicking('idle')
    } catch (e) {
      setPicking(e instanceof Error ? e.message : String(e))
    }
  }

  const btnStyle = (active: boolean): React.CSSProperties => ({
    padding: '3px 7px',
    borderRadius: 4,
    border: `1px solid ${active ? '#EC4899' : 'rgba(255,255,255,0.2)'}`,
    background: active ? '#EC4899' : 'rgba(15,15,18,0.82)',
    color: '#fff',
    fontSize: 10,
    fontWeight: 700,
    fontFamily: 'var(--font-mono, monospace)',
    cursor: 'pointer',
    letterSpacing: '0.04em',
  })

  return (
    <div style={{ position: 'absolute', inset: 0, zIndex: 12 }}>
      <canvas
        ref={displayCanvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        style={{
          width: '100%',
          height: '100%',
          display: 'block',
          cursor: tool === 'rect' ? 'crosshair' : 'cell',
          touchAction: 'none',
        }}
      />
      {/* Compact floating Mask Painter HUD — docked bottom-center so it never collides
          with TagOverlay (top-left) or the filename pill (top-right). */}
      <div
        onPointerDown={(e) => e.stopPropagation()}
        style={{
          position: 'absolute',
          bottom: 12,
          left: '50%',
          transform: 'translateX(-50%)',
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          padding: '5px 10px',
          borderRadius: 8,
          background: 'rgba(12, 12, 16, 0.88)',
          border: '1px solid rgba(236, 72, 153, 0.55)',
          backdropFilter: 'blur(8px)',
          boxShadow: '0 6px 20px rgba(0,0,0,0.35)',
          zIndex: 15,
          whiteSpace: 'nowrap',
          // never wider than the picture: the bar wraps to a second row (the Pick field made it wider, 17 Dec 2026)
          flexWrap: 'wrap',
          justifyContent: 'center',
          width: 'max-content',
          maxWidth: 'calc(100% - 16px)',
        }}
      >
        <span style={{ fontSize: 10, fontWeight: 700, color: '#F472B6', fontFamily: 'var(--font-mono, monospace)', letterSpacing: '0.06em' }}>
          HARD MASK
        </span>
        {onPick && (
          <span style={{ display: 'flex', alignItems: 'center', gap: 4 }} title={typeof picking === 'string' && picking !== 'idle' && picking !== 'busy' ? picking : 'Name the area; Nano Banana 3 finds it'}>
            <input
              value={pickText}
              onChange={(e) => setPickText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void handlePick() }}
              placeholder="pick: the sofa"
              aria-label="Pick an area by naming it"
              style={{ width: 110, padding: '2px 6px', borderRadius: 3, border: `1px solid ${picking !== 'idle' && picking !== 'busy' ? '#f87171' : 'rgba(255,255,255,0.2)'}`, background: '#18181b', color: '#fff', fontSize: 10 }}
            />
            <button type="button" onClick={() => void handlePick()} disabled={!pickText.trim() || picking === 'busy'} style={{ ...btnStyle(false), opacity: !pickText.trim() || picking === 'busy' ? 0.5 : 1 }}>
              {picking === 'busy' ? 'Finding…' : 'Pick'}
            </button>
          </span>
        )}
        <button type="button" onClick={() => setTool('brush')} style={btnStyle(tool === 'brush')}>Brush</button>
        <button type="button" onClick={() => setTool('rect')} style={btnStyle(tool === 'rect')}>Box</button>
        <button type="button" onClick={() => setTool('eraser')} style={btnStyle(tool === 'eraser')}>Erase</button>
        {tool !== 'rect' && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10, color: '#e5e7eb', fontFamily: 'var(--font-mono, monospace)' }}>
            <span>Sz</span>
            <input
              type="range"
              min={8}
              max={Math.max(120, Math.round(w * 0.25))}
              value={brushSize}
              onChange={(e) => setBrushSize(Number(e.target.value))}
              style={{ width: 58, accentColor: '#EC4899' }}
            />
          </label>
        )}
        <label
          title="PhotoCraft morphological expand/contract before sending MASK to Nano Banana 3"
          style={{ display: 'flex', alignItems: 'center', gap: 3, fontSize: 10, color: '#e5e7eb', fontFamily: 'var(--font-mono, monospace)' }}
        >
          <span>Exp</span>
          <input
            type="number"
            min={-16}
            max={24}
            value={expandPx}
            onChange={(e) => onExpandChange(Number(e.target.value) || 0)}
            style={{ width: 38, padding: '1px 4px', borderRadius: 3, border: '1px solid rgba(255,255,255,0.2)', background: '#18181b', color: '#fff', fontSize: 10 }}
          />
        </label>
        <label
          title="PhotoCraft Gaussian feather (px)"
          style={{ display: 'flex', alignItems: 'center', gap: 3, fontSize: 10, color: '#e5e7eb', fontFamily: 'var(--font-mono, monospace)' }}
        >
          <span>Fth</span>
          <input
            type="number"
            min={0}
            max={24}
            value={featherPx}
            onChange={(e) => onFeatherChange(Math.max(0, Number(e.target.value) || 0))}
            style={{ width: 36, padding: '1px 4px', borderRadius: 3, border: '1px solid rgba(255,255,255,0.2)', background: '#18181b', color: '#fff', fontSize: 10 }}
          />
        </label>
        <button type="button" onClick={handleInvert} style={btnStyle(false)} title="Invert masked vs locked pixels">Invert</button>
        <button type="button" onClick={handleClear} disabled={!hasStrokes} style={{ ...btnStyle(false), opacity: hasStrokes ? 1 : 0.45 }}>Clear</button>
        {onClose && (
          <button type="button" onClick={onClose} style={btnStyle(false)} title="Hide mask overlay">Done</button>
        )}
      </div>
    </div>
  )
}
