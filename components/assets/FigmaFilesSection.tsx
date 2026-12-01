'use client'
// ============================================================================
// components/assets/FigmaFilesSection.tsx — the session's Figma files in the
// Assets panel (Ralph 2026-12-01): one tile per `.figcraft` in figma/, plus one
// for the Design System. A production session shows exactly two: the site file
// (every production page in one document) and its design system.
// Data: GET /api/canvas/status (lib/canvas/status.ts) — no new store.
// ============================================================================
import { useCallback, useEffect, useState } from 'react'
import type { CanvasSessionStatus, FigmaFileEntry } from '@/lib/canvas/m3-types'
import { postMeasured } from '@/lib/canvas/measure-client'

const label: React.CSSProperties = {
  fontSize: '10px',
  fontWeight: 700,
  textTransform: 'uppercase',
  letterSpacing: '0.05em',
  color: 'var(--text-muted)',
  marginBottom: '12px',
  display: 'flex',
  alignItems: 'center',
  gap: '6px',
}

function Tile(props: { thumb: string; title: string; sub: string; badge: string; onOpen: () => void; busy?: boolean }) {
  const [broken, setBroken] = useState(false)
  return (
    <button
      type="button"
      onClick={props.onOpen}
      disabled={props.busy}
      title={`Open ${props.title} on the canvas`}
      style={{
        display: 'flex',
        flexDirection: 'column',
        textAlign: 'left',
        padding: 0,
        border: '1px solid var(--border-card)',
        borderRadius: '6px',
        overflow: 'hidden',
        background: 'var(--bg-card, var(--bg-app))',
        cursor: props.busy ? 'progress' : 'pointer',
        color: 'var(--text-main)',
      }}
    >
      <div style={{ aspectRatio: '16 / 9', width: '100%', background: 'var(--bg-app)', position: 'relative' }}>
        {!broken && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={props.thumb} alt="" onError={() => setBroken(true)} style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top', display: 'block' }} />
        )}
        <span
          style={{
            position: 'absolute',
            top: 6,
            left: 6,
            fontSize: '9px',
            fontWeight: 700,
            letterSpacing: '0.06em',
            padding: '2px 6px',
            borderRadius: 4,
            background: 'rgba(0,0,0,0.65)',
            color: '#fff',
          }}
        >
          {props.badge}
        </span>
      </div>
      <div style={{ padding: '8px 10px' }}>
        <div style={{ fontSize: '12px', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{props.title}</div>
        <div style={{ fontSize: '10px', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', marginTop: 2 }}>{props.sub}</div>
      </div>
    </button>
  )
}

export function FigmaFilesSection({ sessionId }: { sessionId: string }) {
  const [status, setStatus] = useState<CanvasSessionStatus | null>(null)
  const [generating, setGenerating] = useState(false)

  const load = useCallback(() => {
    if (!sessionId) return
    fetch(`/api/canvas/status?sessionId=${encodeURIComponent(sessionId)}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((s) => s && setStatus(s as CanvasSessionStatus))
      .catch(() => {})
  }, [sessionId])

  useEffect(() => {
    load()
    window.addEventListener('focus', load)
    return () => window.removeEventListener('focus', load)
  }, [load])

  if (!status) return null
  const prod = status.production
  const canvas = (page: string) => `/canvas/${encodeURIComponent(sessionId)}/${page.split('/').map(encodeURIComponent).join('/')}`
  const thumb = (id: string) => `/api/canvas/thumb?sessionId=${encodeURIComponent(sessionId)}&id=${encodeURIComponent(id)}&t=${Math.round((status.designSystem.mtimeMs || 0) / 1000)}`
  const files: FigmaFileEntry[] = (status.figmaFiles || []).filter((f) => !f.isDesignSystem)
  const ds = status.designSystem

  // a production session's site file opens on its first production page (the exit then stays per page)
  const openFile = (f: FigmaFileEntry) => {
    if (prod && f.filename.toLowerCase() === 'site.figcraft') {
      const first = prod.pages.find((p) => !p.startsWith('/'))
      location.assign(first ? canvas(first) : canvas('figma/site.figcraft'))
      return
    }
    location.assign(canvas(`figma/${f.filename}`))
  }

  const generateDs = async () => {
    setGenerating(true)
    try {
      // the production pages measure themselves in their own window first (lib/canvas/measure-client.ts)
      await postMeasured('/api/canvas/design-system', { sessionId })
      load()
    } finally {
      setGenerating(false)
    }
  }

  if (!files.length && !ds.exists && !prod) return null

  return (
    <div style={{ padding: '16px 16px 0 16px' }}>
      <div style={label}>
        <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="3" y="3" width="18" height="18" rx="2" />
          <path d="M3 9h18M9 21V9" />
        </svg>
        Figma
        {prod && (
          <span style={{ marginLeft: 'auto', fontFamily: 'var(--font-mono)', fontWeight: 500, textTransform: 'none', letterSpacing: 0, color: 'var(--text-dim)' }}>
            production · {prod.name} · {prod.pages.length} pages
          </span>
        )}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '8px', marginBottom: '12px' }}>
        {files.map((f) => (
          <Tile
            key={f.filename}
            thumb={thumb(`figma/${f.filename}`)}
            title={f.name}
            sub={`${f.filename} · ${(f.bytes / 1_048_576).toFixed(1)} MB`}
            badge={f.filename.toLowerCase() === 'site.figcraft' ? 'SITE' : f.isPublishedLibrary ? 'LIBRARY' : 'FIGMA'}
            onOpen={() => openFile(f)}
          />
        ))}
        {prod && !files.some((f) => f.filename.toLowerCase() === 'site.figcraft') && (
          <Tile
            thumb=""
            title={`${prod.name} — site`}
            sub="not made yet · opens & walks every page"
            badge="SITE"
            onOpen={() => {
              const first = prod.pages.find((p) => !p.startsWith('/'))
              location.assign(first ? canvas(first) : canvas('figma/site.figcraft'))
            }}
          />
        )}
        {ds.exists && ds.meta ? (
          <Tile
            thumb={thumb('design-system')}
            title={`Design System v${ds.meta.version}`}
            sub={`${(ds.meta.refColors || []).filter((r) => r.origin === 'defined').length || '—'} colors · ${ds.meta.counts.icons ?? 0} icons · ${ds.meta.counts.variables} tokens`}
            badge="DESIGN SYSTEM"
            onOpen={() => location.assign(canvas('design-system'))}
          />
        ) : (
          prod && (
            <Tile
              thumb=""
              title={generating ? 'Generating design system…' : 'Generate design system'}
              sub={`from ${prod.pages.length} production pages`}
              badge="DESIGN SYSTEM"
              busy={generating}
              onOpen={generateDs}
            />
          )
        )}
      </div>
    </div>
  )
}
