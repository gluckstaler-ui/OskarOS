'use client'

/**
 * /test-ui/image-ops?session=<id>&file=<picture>&tool=<tool>&mask=1&theme=onyx|polar — the IMAGE tab's image-ops Workshop on
 * its own (C, 17 Dec 2026), like /test-ui/camera-raw: Studio writes the active session for the MCP proxy whenever it
 * loads one, so testing in a scratch session there would move CD's tools. The picture's origin (client / generated)
 * comes from the session's LINEAGE.json as Studio reads it (lib/picture-origin.ts). Runs go through the same route as
 * IMAGE's (/api/mcp/image-ops). `mask=1`: the Edit tab's mask painter over the picture instead, with its Pick (E).
 */

import { useEffect, useState } from 'react'
import { ImageOpsWorkshop } from '@/components/image-mode/ImageOpsWorkshop'
import { MaskOverlay } from '@/components/image-mode/MaskOverlay'
import { ScanCornersOverlay, StraightenOverlay, defaultScanCorners } from '@/components/image-mode/FinishTools'
import { makeInitialImageOpsState, type ImageOpsState, type ImageOpsTool } from '@/components/image-mode/types'
import { originIn } from '@/lib/picture-origin'
import type { SourceImage } from '@/lib/types'

export default function ImageOpsHarness() {
  const [q, setQ] = useState<{ session: string; file: string } | null>(null)
  const [image, setImage] = useState<SourceImage | null>(null)
  const [natural, setNatural] = useState<{ naturalW: number; naturalH: number } | null>(null)
  const [state, setState] = useState<ImageOpsState>(makeInitialImageOpsState())
  const [made, setMade] = useState<string[]>([])
  const [maskMode, setMaskMode] = useState(false)
  const [mask, setMask] = useState<string | null>(null)
  const [exp, setExp] = useState(0)
  const [fth, setFth] = useState(0)
  useEffect(() => {
    const p = new URLSearchParams(window.location.search)
    document.documentElement.setAttribute('data-theme', p.get('theme') === 'polar' ? 'polar' : 'onyx')
    const session = p.get('session') || 'canvas-e2e', file = p.get('file') || 'nb3-test-base.jpg'
    setQ({ session, file })
    if (p.get('tool')) setState((s) => ({ ...s, tool: p.get('tool') as ImageOpsTool }))
    setMaskMode(p.get('mask') === '1')
    fetch(`/api/sessions/${session}/lineage`).then((r) => r.json()).then(({ records = [] }) => {
      setImage({ id: file, filename: file, path: `/${session}/${file}`, uploadedAt: '', origin: originIn(records, file) })
    })
  }, [])
  if (!q || !image) return null
  return (
    <div style={{ padding: 24, fontFamily: 'var(--font-sans)', color: 'var(--text-main)', background: 'var(--bg-app)', minHeight: '100vh', fontSize: 12, display: 'grid', gap: 16, gridTemplateColumns: '1fr 760px', alignItems: 'start' }}>
      <div>
        <p data-testid="what">Image-ops harness · session <b>{q.session}</b> · <b>{q.file}</b> · origin <b data-testid="origin">{image.origin}</b></p>
        <div style={{ position: 'relative', display: 'inline-block', maxWidth: '100%' }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={image.path} alt={q.file} style={{ maxWidth: '100%', display: 'block' }} onLoad={(e) => setNatural({ naturalW: e.currentTarget.naturalWidth, naturalH: e.currentTarget.naturalHeight })} />
          {/* K: the Workshop's picture overlays, as the IMAGE tab mounts them */}
          {!maskMode && natural && state.tool === 'straighten' && <StraightenOverlay imageUrl={image.path} angle={state.straightenAngle} natural={natural} />}
          {!maskMode && natural && state.tool === 'scan' && <ScanCornersOverlay corners={state.scanCorners || defaultScanCorners(natural)} natural={natural} onChange={(c) => setState((s) => ({ ...s, scanCorners: c }))} />}
          {maskMode && natural && (
            <MaskOverlay natural={natural} onMaskChange={setMask} expandPx={exp} onExpandChange={setExp} featherPx={fth} onFeatherChange={setFth}
              onPick={async (subject) => {
                const r = await fetch('/api/mcp/image-ops', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: q.session, filename: q.file, operation: 'pick-mask', params: { subject } }) })
                const j = await r.json().catch(() => ({}))
                const out = j?.outputs?.[0], file = typeof out === 'string' ? out : out?.filename
                if (!r.ok || !file) throw new Error(j?.error || `HTTP ${r.status}`)
                return `/${q.session}/${file}?t=${Date.now()}`
              }} />
          )}
        </div>
        {maskMode && <p data-testid="mask">{mask ? `mask painted (${Math.round(mask.length / 1024)} KB)` : 'no mask yet'}</p>}
        <ul data-testid="made">{made.map((f) => <li key={f}><a href={`/${q.session}/${f}`}>{f}</a></li>)}</ul>
      </div>
      <div style={{ height: 320 }}>
        <ImageOpsWorkshop selectedImage={image} imageNaturalSize={natural} state={state} onStateChange={setState} sessionId={q.session}
          onOpComplete={(files) => setMade((m) => [...m, ...files])} />
      </div>
    </div>
  )
}
