'use client'

/**
 * /test-ui/camera-raw?session=<id>&file=<photo>&theme=onyx|polar — the Camera Raw overlay on its own
 * (work package CR). Studio's page writes the active session for the MCP proxy whenever it loads one,
 * so testing in a scratch session there would move CD's tools; this page opens the overlay without that.
 * Saves go through the same route as IMAGE's (/api/mcp/image-ops `camera-raw`).
 */

import { useEffect, useState } from 'react'
import { CameraRawOverlay } from '@/components/image-mode/CameraRawTool'

export default function CameraRawHarness() {
  const [q, setQ] = useState<{ session: string; file: string } | null>(null)
  const [open, setOpen] = useState(true)
  const [saved, setSaved] = useState<string[]>([])
  useEffect(() => {
    const p = new URLSearchParams(window.location.search)
    document.documentElement.setAttribute('data-theme', p.get('theme') === 'polar' ? 'polar' : 'onyx')
    setQ({ session: p.get('session') || 'cr-e2e', file: p.get('file') || 'phone.jpg' })
  }, [])
  if (!q) return null
  return (
    <div style={{ padding: 24, fontFamily: 'var(--font-sans)', color: 'var(--text-main)', background: 'var(--bg-app)', minHeight: '100vh', fontSize: 12 }}>
      <p>Camera Raw harness · session <b>{q.session}</b> · photo <b>{q.file}</b></p>
      <button onClick={() => setOpen(true)} data-testid="open">Open Camera Raw</button>
      <ul data-testid="saved">{saved.map((f) => <li key={f}><a href={`/${q.session}/${f}`}>{f}</a></li>)}</ul>
      {open && (
        <CameraRawOverlay sessionId={q.session} filename={q.file} onClose={() => setOpen(false)}
          onSaved={(f) => { setSaved((s) => [...s, f]); setOpen(false) }} />
      )}
    </div>
  )
}
