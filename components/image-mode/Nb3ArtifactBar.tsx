'use client'

/**
 * Nb3ArtifactBar — Compact floating PhotoCraft + Nano Banana 3 action bar inside CanvasPreview.
 *
 * Surfaces:
 *   • Checkerboard alpha toggle (for RGBA PNG cutouts & layered SVGs)
 *   • Decomposed Layer Solo Preview pills (Composite / L1 / L2 / …)
 *   • Save to PSD / Download .psd (PhotoCraft craft-psd)
 *   • Defringe Alpha (PhotoCraft matting color decontamination)
 *   • Edit SVG Text (live zero-cost <text>/<textPath> editor for SVG_LAYERING assets) + Download .svg
 */
import { useState, useCallback, useEffect } from 'react'
import type { SourceImage } from '@/lib/types'

export interface Nb3ArtifactBarProps {
  sessionId?: string
  selectedImage: SourceImage
  checkerboard: boolean
  onToggleCheckerboard: () => void
  /** Active solo layer path override (`null` = show main/composite image). */
  activeLayerPath: string | null
  onSelectLayerPath: (path: string | null) => void
  /** Called after an op creates/updates a file so parent refreshes assets/preview. */
  onArtifactUpdated?: (createdFiles?: string[]) => void
}

interface SvgTextNode {
  index: number
  original: string
  value: string
}

function parseSvgTexts(xml: string): SvgTextNode[] {
  const out: SvgTextNode[] = []
  const re = /(<(?:textPath|tspan|text)\b[^>]*>)([^<>]+)(<\/(?:textPath|tspan|text)>)/gi
  let m: RegExpExecArray | null
  let idx = 0
  while ((m = re.exec(xml)) !== null) {
    const raw = m[2]
    if (!raw.trim()) continue
    const decoded = raw
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
    out.push({ index: idx++, original: decoded, value: decoded })
  }
  return out
}

export function Nb3ArtifactBar({
  sessionId,
  selectedImage,
  checkerboard,
  onToggleCheckerboard,
  activeLayerPath,
  onSelectLayerPath,
  onArtifactUpdated,
}: Nb3ArtifactBarProps) {
  const [busy, setBusy] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [svgModalOpen, setSvgModalOpen] = useState(false)
  const [svgNodes, setSvgNodes] = useState<SvgTextNode[]>([])
  const [localPsd, setLocalPsd] = useState<string | null>(null)

  useEffect(() => {
    setLocalPsd(null)
  }, [selectedImage.filename])

  const nb3 = selectedImage.nb3
  const isSvgFile = /\.svg($|\?)/i.test(selectedImage.filename)
  const svgRelFile = nb3?.svgFile || (isSvgFile ? selectedImage.filename : null)
  const psdRelFile = localPsd || nb3?.psdFile || null
  const layers = nb3?.layers || []
  const isPng = /\.png($|\?)/i.test(selectedImage.filename)
  const isVideo = /\.(mp4|webm|mov)($|\?)/i.test(selectedImage.filename)

  const flash = useCallback((msg: string) => {
    setToast(msg)
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3600)
  }, [])

  const handlePackPsd = useCallback(async () => {
    if (!sessionId || busy) return
    setBusy('Packing PSD…')
    try {
      const r = await fetch('/api/mcp/image-ops', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          filename: selectedImage.filename,
          operation: 'pack-psd',
          params: layers.length
            ? {
                layers: layers.map((file, i) => ({
                  file,
                  name: i === 0 ? 'Layer 1 · Background Plate' : `Layer ${i + 1}`,
                })),
              }
            : {},
        }),
      })
      const data = await r.json()
      if (!r.ok || !data.ok) throw new Error(data.error || `HTTP ${r.status}`)
      const psdName: string | undefined = data.outputs?.[0]?.filename || data.outputs?.[0]
      if (psdName) {
        setLocalPsd(psdName)
        flash(`Saved ${psdName}`)
        // Trigger immediate download for convenience
        const a = document.createElement('a')
        a.href = `/${encodeURIComponent(sessionId)}/${psdName.split('/').map(encodeURIComponent).join('/')}`
        a.download = psdName.split('/').pop() || 'export.psd'
        a.click()
        onArtifactUpdated?.([psdName])
      }
    } catch (e) {
      flash(`PSD failed: ${e instanceof Error ? e.message : e}`)
    } finally {
      setBusy(null)
    }
  }, [sessionId, busy, selectedImage.filename, layers, flash, onArtifactUpdated])

  const handleDefringe = useCallback(async () => {
    if (!sessionId || busy) return
    setBusy('Defringing…')
    try {
      const target = activeLayerPath
        ? activeLayerPath.replace(new RegExp(`^/${sessionId}/`), '')
        : selectedImage.filename
      const r = await fetch('/api/mcp/image-ops', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          filename: target,
          operation: 'defringe',
          params: { mode: 'decontaminate', radius: 4, amount: 0.85 },
        }),
      })
      const data = await r.json()
      if (!r.ok || !data.ok) throw new Error(data.error || `HTTP ${r.status}`)
      const outName: string | undefined = data.outputs?.[0]?.filename || data.outputs?.[0]
      flash(outName ? `Defringed → ${outName}` : 'Defringed')
      onArtifactUpdated?.(outName ? [outName] : undefined)
    } catch (e) {
      flash(`Defringe failed: ${e instanceof Error ? e.message : e}`)
    } finally {
      setBusy(null)
    }
  }, [sessionId, busy, activeLayerPath, selectedImage.filename, flash, onArtifactUpdated])

  const openSvgTextEditor = useCallback(async () => {
    if (!sessionId || !svgRelFile) return
    setBusy('Loading SVG…')
    try {
      const url = `/${encodeURIComponent(sessionId)}/${svgRelFile.split('/').map(encodeURIComponent).join('/')}?t=${Date.now()}`
      const xml = await (await fetch(url)).text()
      const nodes = parseSvgTexts(xml)
      if (!nodes.length) {
        flash('No editable <text> nodes found in SVG')
        return
      }
      setSvgNodes(nodes)
      setSvgModalOpen(true)
    } catch (e) {
      flash(`Could not read SVG: ${e instanceof Error ? e.message : e}`)
    } finally {
      setBusy(null)
    }
  }, [sessionId, svgRelFile, flash])

  const saveSvgTextEdits = useCallback(async () => {
    if (!sessionId || !svgRelFile) return
    const changed = svgNodes.filter((n) => n.value !== n.original).map((n) => ({ index: n.index, text: n.value }))
    if (!changed.length) {
      setSvgModalOpen(false)
      return
    }
    setBusy('Saving SVG…')
    try {
      const r = await fetch('/api/mcp/image-ops', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          filename: svgRelFile,
          operation: 'svg-edit-text',
          params: {
            replacements: changed,
            previewFilename: isSvgFile ? undefined : selectedImage.filename,
          },
        }),
      })
      const data = await r.json()
      if (!r.ok || !data.ok) throw new Error(data.error || `HTTP ${r.status}`)
      setSvgModalOpen(false)
      flash(`Updated ${changed.length} text node(s) in ${svgRelFile}`)
      onArtifactUpdated?.([svgRelFile, selectedImage.filename])
    } catch (e) {
      flash(`SVG save failed: ${e instanceof Error ? e.message : e}`)
    } finally {
      setBusy(null)
    }
  }, [sessionId, svgRelFile, svgNodes, isSvgFile, selectedImage.filename, flash, onArtifactUpdated])

  if (isVideo) return null

  const pill: React.CSSProperties = {
    padding: '3px 8px',
    borderRadius: 5,
    border: '1px solid var(--pill-border, var(--border-card))',
    background: 'var(--pill-bg, var(--bg-card-hover))',
    color: 'var(--text-main)',
    fontSize: 10,
    fontWeight: 600,
    fontFamily: 'var(--font-mono, "JetBrains Mono", monospace)',
    cursor: 'pointer',
    textDecoration: 'none',
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    lineHeight: 1.2,
    whiteSpace: 'nowrap',
  }

  return (
    <>
      <div
        style={{
          flexShrink: 0,
          borderTop: '1px solid var(--border-card)',
          background: 'var(--bg-card)',
          padding: '6px 12px',
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 6,
        }}
      >
        {/* Checkerboard Alpha background toggle */}
        <button
          type="button"
          onClick={onToggleCheckerboard}
          title="Toggle transparency checkerboard behind preview"
          style={{
            ...pill,
            borderColor: checkerboard ? '#10B981' : 'var(--pill-border, var(--border-card))',
            background: checkerboard ? 'rgba(16, 185, 129, 0.16)' : pill.background,
            color: checkerboard ? '#10B981' : 'var(--text-main)',
          }}
        >
          ▦ Alpha
        </button>

        {/* PhotoCraft PSD Save / Download */}
        {sessionId && (
          psdRelFile ? (
            <a
              href={`/${encodeURIComponent(sessionId)}/${psdRelFile.split('/').map(encodeURIComponent).join('/')}`}
              download={psdRelFile.split('/').pop() || 'export.psd'}
              title={`Download Photoshop PSD (${psdRelFile})`}
              style={{
                ...pill,
                borderColor: '#0EA5E9',
                background: 'rgba(14, 165, 233, 0.14)',
                color: '#0EA5E9',
              }}
            >
              ↓ PSD{layers.length ? ` (${layers.length}L)` : ''}
            </a>
          ) : (
            <button
              type="button"
              onClick={handlePackPsd}
              disabled={Boolean(busy)}
              title="Pack into a real Photoshop .psd file via PhotoCraft craft-psd"
              style={pill}
            >
              {busy === 'Packing PSD…' ? 'Packing…' : 'Save PSD'}
            </button>
          )
        )}

        {/* PhotoCraft Alpha Defringe on PNGs */}
        {sessionId && (isPng || Boolean(activeLayerPath)) && (
          <button
            type="button"
            onClick={handleDefringe}
            disabled={Boolean(busy)}
            title="Remove alpha color-spill fringe via PhotoCraft matting decontamination"
            style={pill}
          >
            {busy === 'Defringing…' ? 'Defringing…' : 'Defringe'}
          </button>
        )}

        {/* Editable Layered SVG controls */}
        {sessionId && svgRelFile && (
          <>
            <button
              type="button"
              onClick={openSvgTextEditor}
              disabled={Boolean(busy)}
              title="Edit live <text> strings inside this Nano Banana 3 layered SVG (zero API cost)"
              style={{
                ...pill,
                borderColor: '#8B5CF6',
                background: 'rgba(139, 92, 246, 0.16)',
                color: '#8B5CF6',
              }}
            >
              ✎ Edit SVG Text
            </button>
            <a
              href={`/${encodeURIComponent(sessionId)}/${svgRelFile.split('/').map(encodeURIComponent).join('/')}`}
              download={svgRelFile.split('/').pop() || 'vector.svg'}
              title={`Download ${svgRelFile}`}
              style={pill}
            >
              ↓ SVG
            </a>
          </>
        )}

        {/* Layer Solo Preview Pills when decomposed */}
        {sessionId && layers.length > 0 && (
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 2,
              padding: '2px 3px',
              borderRadius: 5,
              background: 'var(--pill-bg, var(--bg-card-hover))',
              border: '1px solid var(--pill-border, var(--border-card))',
            }}
          >
            <button
              type="button"
              onClick={() => onSelectLayerPath(null)}
              style={{
                ...pill,
                padding: '2px 6px',
                border: 'none',
                background: !activeLayerPath ? '#3B82F6' : 'transparent',
                color: !activeLayerPath ? '#fff' : 'var(--text-muted)',
              }}
            >
              All
            </button>
            {layers.map((lf, idx) => {
              const lPath = `/${sessionId}/${lf}`
              const isActive = activeLayerPath === lPath
              return (
                <button
                  key={lf}
                  type="button"
                  onClick={() => onSelectLayerPath(isActive ? null : lPath)}
                  title={idx === 0 ? `Layer 1 · Background Plate (${lf})` : `Layer ${idx + 1} (${lf})`}
                  style={{
                    ...pill,
                    padding: '2px 6px',
                    border: 'none',
                    background: isActive ? '#3B82F6' : 'transparent',
                    color: isActive ? '#fff' : 'var(--text-muted)',
                  }}
                >
                  L{idx + 1}
                </button>
              )
            })}
          </div>
        )}

        {toast && (
          <span
            style={{
              padding: '3px 8px',
              borderRadius: 4,
              background: 'rgba(16, 185, 129, 0.9)',
              color: '#fff',
              fontSize: 10,
              fontWeight: 700,
              fontFamily: 'var(--font-mono, monospace)',
            }}
          >
            {toast}
          </span>
        )}

        {/* Right-aligned NB3 capability indicator */}
        {nb3 && (
          <span
            style={{
              marginLeft: 'auto',
              fontSize: 9,
              fontWeight: 700,
              fontFamily: 'var(--font-mono, monospace)',
              letterSpacing: '0.06em',
              textTransform: 'uppercase',
              color: 'var(--text-dim)',
              whiteSpace: 'nowrap',
            }}
          >
            NB3
            {nb3.background === 'transparent' ? ' · RGBA' : ''}
            {nb3.svgFile ? ' · SVG' : ''}
            {nb3.layers?.length ? ` · ${nb3.layers.length}L` : ''}
            {nb3.thinkingLevel ? ` · ${nb3.thinkingLevel}` : ''}
          </span>
        )}
      </div>

      {/* Live SVG Text Editor Modal */}
      {svgModalOpen && (
        <div
          onClick={() => setSvgModalOpen(false)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.62)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
            padding: 20,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: 460,
              background: 'var(--bg-card, #141418)',
              border: '1px solid var(--border-subtle, #2e2e36)',
              borderRadius: 12,
              padding: 18,
              boxShadow: '0 20px 50px rgba(0,0,0,0.5)',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontFamily: 'var(--font-mono, monospace)', fontSize: 12, fontWeight: 700, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--text-main)' }}>
                Edit SVG Text · {svgRelFile}
              </span>
              <button
                type="button"
                onClick={() => setSvgModalOpen(false)}
                style={{ background: 'transparent', border: 'none', color: 'var(--text-dim)', cursor: 'pointer', fontSize: 16 }}
              >
                ×
              </button>
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
              Updates live <code>&lt;text&gt;</code> nodes directly in the Nano Banana 3 vector SVG and refreshes its PNG preview — zero API cost.
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 320, overflowY: 'auto' }}>
              {svgNodes.map((n, i) => (
                <label key={n.index} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                  <span style={{ fontSize: 10, fontFamily: 'var(--font-mono, monospace)', color: 'var(--text-dim)' }}>
                    Text #{i + 1}
                  </span>
                  <input
                    type="text"
                    value={n.value}
                    onChange={(e) => {
                      const v = e.target.value
                      setSvgNodes((prev) => prev.map((x) => (x.index === n.index ? { ...x, value: v } : x)))
                    }}
                    style={{
                      padding: '7px 10px',
                      borderRadius: 6,
                      border: '1px solid var(--border-subtle, #333)',
                      background: 'var(--bg-surface, #0d0d11)',
                      color: 'var(--text-main)',
                      fontSize: 13,
                    }}
                  />
                </label>
              ))}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
              <button
                type="button"
                onClick={() => setSvgModalOpen(false)}
                style={{ padding: '6px 12px', borderRadius: 6, border: '1px solid var(--border-subtle)', background: 'transparent', color: 'var(--text-main)', fontSize: 12, cursor: 'pointer' }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={saveSvgTextEdits}
                disabled={Boolean(busy)}
                style={{ padding: '6px 14px', borderRadius: 6, border: 'none', background: '#7C3AED', color: '#fff', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}
              >
                {busy ? busy : 'Save SVG'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
