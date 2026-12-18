'use client'

/**
 * The Layers subtab (G, Nano Banana 3 plan, 17 Dec 2026), laid out as Ralph's study prototype of 10 Dec
 * (public/proposals/nano-banana-3/prototype.html › Layers):
 *   LayerStack   lower left, where Compose keeps its slots: the named layers, top first; click picks, ⌘/Shift-click
 *                adds; the eye switches one off; with the pick: merge, duplicate, delete, put back, save as picture,
 *                flatten; opacity for one.
 *   LayerCanvas  the picture: the layers stacked as they are; the others dimmed, hidden or shown; drag the pick,
 *                arrow keys nudge; Download › Picture · Photoshop · Layers.
 *   LayerPrompt  lower right: Decompose Scene / Generate Layers, then with the pick Recolour, Change material,
 *                Replace, Edit; Add a thing; what is sent and what comes back, before Generate.
 * The state and every action: useLayers.ts.
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { zipSync } from 'fflate'
import type { LayersApi } from './useLayers'

export const LAYERS_ACCENT = '#F97316'

const header: CSSProperties = {
  fontFamily: 'var(--font-mono, "JetBrains Mono", monospace)', fontSize: 12, fontWeight: 700, textTransform: 'uppercase',
  letterSpacing: '0.16em', color: 'var(--text-main)', padding: '0 16px', flexShrink: 0, minHeight: 48,
  display: 'flex', alignItems: 'center', gap: 8,
}
const sub: CSSProperties = { fontSize: 9, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--text-dim)' }
const NewTag = () => <span style={{ fontSize: 9, fontWeight: 700, letterSpacing: '0.06em', padding: '1px 5px', borderRadius: 3, background: `${LAYERS_ACCENT}26`, color: LAYERS_ACCENT }}>NEW</span>
const checker: CSSProperties = {
  backgroundColor: '#e5e7eb',
  backgroundImage: 'linear-gradient(45deg, rgba(15,23,42,0.14) 25%, transparent 25%),linear-gradient(-45deg, rgba(15,23,42,0.14) 25%, transparent 25%),linear-gradient(45deg, transparent 75%, rgba(15,23,42,0.14) 75%),linear-gradient(-45deg, transparent 75%, rgba(15,23,42,0.14) 75%)',
  backgroundSize: '8px 8px', backgroundPosition: '0 0, 0 4px, 4px -4px, -4px 0px',
}

function Act({ label, on, title, onClick }: { label: string; on: boolean; title?: string; onClick: () => void }) {
  return (
    <button type="button" disabled={!on} title={title} onClick={onClick}
      style={{ height: 22, padding: '0 9px', borderRadius: 11, border: '1px solid var(--border-card)', background: 'transparent', color: on ? 'var(--text-main)' : 'var(--text-dim)', opacity: on ? 1 : 0.45, fontSize: 11, fontWeight: 500, cursor: on ? 'pointer' : 'not-allowed', fontFamily: 'inherit', whiteSpace: 'nowrap' }}>
      {label}
    </button>
  )
}

const EyeIcon = ({ open }: { open: boolean }) => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    {open ? (<><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>)
      : (<><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-6.5 0-10-8-10-8a18.45 18.45 0 0 1 5.06-5.94" /><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c6.5 0 10 8 10 8a18.5 18.5 0 0 1-2.16 3.19" /><line x1="1" y1="1" x2="23" y2="23" /></>)}
  </svg>
)

const fileUrl = (sessionId: string, file: string, v: number) => `/${sessionId}/${file.split('/').map(encodeURIComponent).join('/')}?v=${v}`

/* ─────────────────────────────── the stack, lower left ─────────────────────────────── */

export function LayerStack({ api, sessionId, thumb, onNameToPrompt, onPictureMade, onLightAndColour }: {
  api: LayersApi
  sessionId: string
  /** The selected picture's own path, for the not-yet-split row. */
  thumb: string | null
  onNameToPrompt: (name: string) => void
  onPictureMade: (file: string) => void
  /** Opens Camera Raw on the picked layer (its place in the list). */
  onLightAndColour: (i: number) => void
}) {
  const [renaming, setRenaming] = useState<number | null>(null)
  const n = api.picks.size, one = n === 1, some = n > 0
  const onlyBackground = some && [...api.picks].every((i) => i === 0)
  const opv = one ? Math.round(100 * (api.layers[[...api.picks][0]]?.opacity ?? 1)) : 100

  if (!api.picture) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', width: '100%', minHeight: 0 }}>
        <div style={header}>Layers <NewTag /></div>
        <p style={{ padding: '0 16px', fontSize: 11, color: 'var(--text-dim)', lineHeight: 1.5 }}>Select a picture in the library to split it, or generate a new layered scene from text with Generate Layers on the right.</p>
      </div>
    )
  }
  if (api.flat) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', width: '100%', minHeight: 0 }}>
        <div style={header}>Layers <NewTag /></div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '4px 16px' }}>
          {thumb && <img src={thumb} alt="" style={{ width: 40, height: 40, objectFit: 'cover', borderRadius: 4 }} />}
          <span style={{ fontSize: 12, color: 'var(--text-main)' }}>{api.picture}<br /><small style={{ color: 'var(--text-dim)' }}>one flat picture · not split yet</small></span>
        </div>
        <p style={{ padding: '6px 16px', fontSize: 11, color: 'var(--text-dim)', lineHeight: 1.5 }}><b>Decompose Scene</b> (on the right) splits it. Name the things you want on their own layers; what you do not name stays in the background. Expect one background and three to five layers, about two minutes, billed as one picture per layer.</p>
      </div>
    )
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', minHeight: 0, overflowY: 'auto', overflowX: 'hidden' }}>
      <div style={{ ...header, minHeight: 40, whiteSpace: 'nowrap' }}>Layers <NewTag /><small style={{ ...sub, letterSpacing: '0.04em' }}>{api.layers.length}{n ? ` · ${n} picked` : ''}</small></div>
      {/* never squeezed away: on a narrow window the buttons below once took all the room and the list was gone */}
      <div style={{ flex: '1 0 auto', padding: '0 10px' }}>
        {[...api.layers.keys()].reverse().map((i) => {
          const l = api.layers[i], picked = api.picks.has(i)
          const what = i === 0 ? 'background, filled in' : `${l.dx || l.dy ? 'moved · ' : ''}${l.opacity != null && l.opacity < 1 ? Math.round(l.opacity * 100) + ' % · ' : ''}clear`
          return (
            <div key={`${l.file}-${i}`} data-layer={i} title="Click picks this layer, a second click lets it go · ⌘ or Shift-click adds one"
              onClick={(e) => api.pick(i, e.metaKey || e.ctrlKey || e.shiftKey)}
              style={{ display: 'grid', gridTemplateColumns: '18px 36px minmax(0, 1fr) auto', alignItems: 'center', gap: 8, padding: '4px 6px', borderRadius: 6, cursor: 'pointer', marginBottom: 2, background: picked ? `${LAYERS_ACCENT}1f` : 'transparent', outline: picked ? `1px solid ${LAYERS_ACCENT}` : 'none', opacity: l.hidden ? 0.5 : 1 }}>
              <button type="button" aria-label={l.hidden ? `Switch ${l.name} on` : `Switch ${l.name} off`} title={l.hidden ? 'Switch on' : 'Switch off'}
                onClick={(e) => { e.stopPropagation(); api.toggleEye(i) }}
                style={{ background: 'none', border: 'none', color: l.hidden ? 'var(--text-dim)' : 'var(--text-main)', cursor: 'pointer', padding: 0, display: 'flex' }}>
                <EyeIcon open={!l.hidden} />
              </button>
              <span style={{ width: 36, height: 28, borderRadius: 3, overflow: 'hidden', ...(i === 0 ? {} : checker) }}>
                <img src={fileUrl(sessionId, l.file, api.version)} alt="" style={{ width: '100%', height: '100%', objectFit: i === 0 ? 'cover' : 'contain', display: 'block' }} />
              </span>
              {renaming === i ? (
                <input autoFocus defaultValue={l.name} aria-label="Layer name"
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => { if (e.key === 'Enter') { api.rename(i, e.currentTarget.value); setRenaming(null) } if (e.key === 'Escape') setRenaming(null) }}
                  onBlur={(e) => { api.rename(i, e.currentTarget.value); setRenaming(null) }}
                  style={{ fontSize: 12, padding: '2px 4px', background: 'var(--bg-input, #18181b)', color: 'var(--text-main)', border: `1px solid ${LAYERS_ACCENT}`, borderRadius: 3, minWidth: 0 }} />
              ) : (
                <span style={{ fontSize: 12, color: 'var(--text-main)', minWidth: 0, lineHeight: 1.25, overflow: 'hidden' }}>
                  <span title={`${l.name} — click writes the name into the prompt · double-click renames`} style={{ cursor: 'text', display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
                    onClick={(e) => { e.stopPropagation(); onNameToPrompt(l.name) }}
                    onDoubleClick={(e) => { e.stopPropagation(); setRenaming(i) }}>{l.name}</span>
                  <small style={{ display: 'block', fontSize: 10, color: 'var(--text-dim)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{what}</small>
                </span>
              )}
              {/* the order of the picked one: on every row the arrows took the names' room */}
              <span style={{ display: picked ? 'flex' : 'none', gap: 2 }}>
                <button type="button" title="Bring forward" aria-label={`Bring ${l.name} forward`} disabled={i === api.layers.length - 1} onClick={(e) => { e.stopPropagation(); api.reorder(i, 1) }} style={arrowBtn(i === api.layers.length - 1)}>↑</button>
                <button type="button" title="Send back" aria-label={`Send ${l.name} back`} disabled={i === 0} onClick={(e) => { e.stopPropagation(); api.reorder(i, -1) }} style={arrowBtn(i === 0)}>↓</button>
              </span>
            </div>
          )
        })}
      </div>
      <div style={{ padding: '6px 16px 10px', flexShrink: 0 }}>
        <div style={{ ...sub, marginBottom: 6 }}>With the pick · free, instant</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
          <Act label="Merge" on={n > 1 && !api.busy} title="Make one layer of the picked ones" onClick={() => void api.merge()} />
          <Act label="Duplicate" on={one && !api.busy} onClick={() => void api.duplicate()} />
          <Act label="Light & colour" on={one && !api.busy} title="Camera Raw on this layer only: exposure, colour, curves. The other layers stay as they are" onClick={() => onLightAndColour([...api.picks][0])} />
          <Act label="Delete" on={some && !onlyBackground && api.picks.size < api.layers.length && !api.busy} title="Takes the pick out of the picture (its file stays)" onClick={api.remove} />
          <Act label="Put back" on={some && !api.busy} title="Undo moving and fading" onClick={api.putBack} />
          <Act label="Save as picture" on={some && !api.busy} title="The pick becomes its own picture in the library" onClick={async () => { const f = await api.extract(); if (f) onPictureMade(f) }} />
          <Act label="Flatten" on={!api.busy} title="One flat picture of everything that is on, as a new picture" onClick={async () => { const f = await api.flatten(); if (f) onPictureMade(f) }} />
        </div>
        {one && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, fontSize: 11, color: 'var(--text-muted)' }}>
            Opacity
            <input type="range" min={10} max={100} value={opv} onChange={(e) => api.setOpacity(Number(e.target.value) / 100)} style={{ flex: 1, accentColor: LAYERS_ACCENT }} aria-label="Opacity of the picked layer" />
            <span style={{ width: 34, textAlign: 'right' }}>{opv} %</span>
          </label>
        )}
        <p style={{ margin: '8px 0 0', fontSize: 11, color: api.error ? '#f87171' : 'var(--text-dim)', lineHeight: 1.4 }}>
          {api.error || api.busy || (some ? 'Drag the pick in the picture to move it. Arrow keys nudge (Shift: 10 px).' : 'Click a layer to pick it. ⌘ or Shift-click picks several. The eye switches a layer off.')}
        </p>
      </div>
    </div>
  )
}
const arrowBtn = (off: boolean): CSSProperties => ({ width: 18, height: 18, padding: 0, fontSize: 11, lineHeight: '16px', borderRadius: 3, border: '1px solid var(--border-card)', background: 'transparent', color: off ? 'var(--text-dim)' : 'var(--text-muted)', opacity: off ? 0.35 : 1, cursor: off ? 'default' : 'pointer' })

/* ─────────────────────────────── the picture ─────────────────────────────── */

export function LayerCanvas({ api, sessionId }: { api: LayersApi; sessionId: string }) {
  const boxRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number; scale: number } | null>(null)
  const [menu, setMenu] = useState(false)
  const W = api.size?.width || 1, H = api.size?.height || 1
  const off = api.layers.filter((l) => l.hidden).length

  // arrow keys nudge the pick
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!api.picks.size || !e.key.startsWith('Arrow')) return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      e.preventDefault()
      const step = e.shiftKey ? 10 : 1
      api.moveBy(e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0, e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [api])

  const download = (href: string, name: string) => { const a = document.createElement('a'); a.href = href; a.download = name; document.body.appendChild(a); a.click(); a.remove() }
  const stem = (api.picture || 'picture').replace(/\.[^.]+$/, '').split('/').pop()!

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 10px', fontSize: 11, color: 'var(--text-muted)', flexShrink: 0 }}>
        <span><b style={{ color: 'var(--text-main)' }}>{api.layers.length} layers</b>{off ? ` · ${off} off` : ''} · {W} × {H}</span>
        {api.picks.size > 0 && (
          <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            Others
            {(['all', 'dim', 'solo'] as const).map((v) => (
              <button key={v} type="button" onClick={() => api.setView(v)} style={{ height: 20, padding: '0 8px', borderRadius: 10, fontSize: 10, cursor: 'pointer', fontFamily: 'inherit', border: `1px solid ${api.view === v ? LAYERS_ACCENT : 'var(--border-card)'}`, background: api.view === v ? `${LAYERS_ACCENT}20` : 'transparent', color: api.view === v ? LAYERS_ACCENT : 'var(--text-muted)' }}>
                {{ all: 'Shown', dim: 'Dimmed', solo: 'Hidden' }[v]}
              </button>
            ))}
          </span>
        )}
        <span style={{ marginLeft: 'auto', position: 'relative' }}>
          <button type="button" onClick={() => setMenu((m) => !m)} disabled={!!api.busy} style={{ height: 22, padding: '0 10px', borderRadius: 11, fontSize: 11, cursor: 'pointer', fontFamily: 'inherit', border: '1px solid var(--border-card)', background: 'transparent', color: 'var(--text-main)' }}>Download ▾</button>
          {menu && (
            <div role="menu" style={{ position: 'absolute', right: 0, top: 26, zIndex: 30, background: 'var(--bg-card, #18181b)', border: '1px solid var(--border-card)', borderRadius: 8, padding: 4, minWidth: 220, boxShadow: '0 8px 24px rgba(0,0,0,0.35)' }}>
              <MenuItem label="Picture" note="the flat picture, as you see it" onClick={() => { setMenu(false); download(fileUrl(sessionId, api.picture!, api.version), `${stem}.png`) }} />
              <MenuItem label="Photoshop file" note="written now, from the layers as they are" onClick={async () => { setMenu(false); const f = await api.psd(); if (f) download(fileUrl(sessionId, f, Date.now()), `${stem}.psd`) }} />
              <MenuItem label="Layers" note="one PNG per layer, full frame, in a ZIP" onClick={async () => {
                setMenu(false)
                const files: Record<string, Uint8Array> = {}
                for (const [i, l] of api.layers.entries()) {
                  const b = new Uint8Array(await (await fetch(fileUrl(sessionId, l.file, api.version))).arrayBuffer())
                  files[`${String(i + 1).padStart(2, '0')}-${l.name.replace(/[^\w-]+/g, '-')}.png`] = b
                }
                download(URL.createObjectURL(new Blob([zipSync(files, { level: 0 }) as BlobPart], { type: 'application/zip' })), `${stem}-layers.zip`)
              }} />
              <MenuItem label="Layers for the web" note="a WebP per layer, cut to what it holds, with its place (x, y) for a scroll page" onClick={async () => {
                setMenu(false)
                const made = await api.web()
                if (!made.length) return
                const files: Record<string, Uint8Array> = {}
                for (const f of made) files[f.split('/').pop()!] = new Uint8Array(await (await fetch(fileUrl(sessionId, f, Date.now()))).arrayBuffer())
                files['layers.json'] = new TextEncoder().encode(JSON.stringify({ width: W, height: H, layers: api.layers.map((l) => ({ name: l.name, hidden: !!l.hidden })) }, null, 2))
                download(URL.createObjectURL(new Blob([zipSync(files, { level: 0 }) as BlobPart], { type: 'application/zip' })), `${stem}-web.zip`)
              }} />
            </div>
          )}
        </span>
      </div>
      <div ref={boxRef} style={{ flex: 1, minHeight: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 8 }}>
        <div
          onPointerDown={(e) => {
            if (!api.picks.size) return
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
            drag.current = { x: e.clientX, y: e.clientY, scale: W / r.width }
            ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
          }}
          onPointerMove={(e) => {
            const d = drag.current
            if (!d) return
            const dx = (e.clientX - d.x) * d.scale, dy = (e.clientY - d.y) * d.scale
            if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return
            d.x = e.clientX; d.y = e.clientY
            api.moveBy(dx, dy, false)
          }}
          onPointerUp={() => { if (drag.current) { drag.current = null; api.moveBy(0, 0, true) } }}
          style={{ position: 'relative', aspectRatio: `${W} / ${H}`, maxWidth: '100%', maxHeight: '100%', height: '100%', overflow: 'hidden', cursor: api.picks.size ? 'move' : 'default', touchAction: 'none', ...checker }}>
          {api.layers.map((l, i) => {
            const picked = api.picks.has(i)
            const others = api.picks.size > 0 && !picked
            if (l.hidden || (others && api.view === 'solo')) return null
            const fade = (l.opacity ?? 1) * (others && api.view === 'dim' ? 0.25 : 1)
            return (
              <img key={`${l.file}-${i}`} src={fileUrl(sessionId, l.file, api.version)} alt={l.name} draggable={false}
                style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'fill', opacity: fade, transform: `translate(${((l.dx || 0) / W) * 100}%, ${((l.dy || 0) / H) * 100}%)`, pointerEvents: 'none', userSelect: 'none' }} />
            )
          })}
          {api.busy && <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,0.35)', color: '#fff', fontSize: 12 }}>{api.busy}</div>}
        </div>
      </div>
    </div>
  )
}

function MenuItem({ label, note, onClick }: { label: string; note: string; onClick: () => void }) {
  return (
    <button type="button" role="menuitem" onClick={onClick} style={{ display: 'block', width: '100%', textAlign: 'left', padding: '6px 8px', borderRadius: 5, border: 'none', background: 'transparent', color: 'var(--text-main)', cursor: 'pointer', fontFamily: 'inherit' }}
      onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--hover-overlay)' }} onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent' }}>
      <span style={{ fontSize: 12 }}>{label}</span>
      <small style={{ display: 'block', fontSize: 10, color: 'var(--text-dim)' }}>{note}</small>
    </button>
  )
}

/* ─────────────────────────────── the prompt, lower right ─────────────────────────────── */

type Mode = 'split' | 'generate' | 'edit' | 'add' | 'further' | 'cut'
/** Google's two ways to split a scene: the things in it, or how far away they are. */
const BY_DEPTH = 'Split by depth, not by object: each layer is one distance from the camera and holds everything at that distance. Back to front: the far background, the middle distance, the near ground with what stands on it, the very front.'
const PICK_PRESETS: Array<{ label: string; start: string; one?: boolean }> = [
  { label: 'Recolour', start: 'Recolour it to ' },
  { label: 'Change material', start: 'Make it out of ' },
  { label: 'Replace', start: 'Replace it with ', one: true },
  { label: 'Edit layer', start: '' },
]

export function LayerPrompt({ api, prompt, setPrompt, onMade }: {
  api: LayersApi
  prompt: string
  setPrompt: (p: string) => void
  onMade: (file: string) => void
}) {
  const [mode, setMode] = useState<Mode>('split')
  const [size, setSize] = useState<'1K' | '2K'>('2K')
  const [ratio, setRatio] = useState('16:9')
  const n = api.picks.size, layered = !api.flat && !!api.picture

  // the mode follows the picture and the pick, unless Generate Layers or Add a thing was chosen
  // a picture chosen (or split): its mode — none: Generate Layers, flat: Decompose Scene, layered: edit the pick
  useEffect(() => { setMode(!api.picture ? 'generate' : !layered ? 'split' : 'edit') }, [api.picture, layered])
  // a new pick keeps Generate Layers or Add a thing when they were chosen, otherwise it is an edit of the pick
  useEffect(() => { if (n) setMode((m) => (m === 'generate' || m === 'add' || m === 'cut' || (m === 'further' && n === 1) ? m : 'edit')) }, [n])

  const only = n === 1 ? api.layers[[...api.picks][0]] : null
  const from = mode === 'cut' ? (only?.name || api.layers[0]?.name || 'the background') : only?.name
  const sends = mode === 'generate' ? 'the text only' : mode === 'further' ? (only ? `the layer ${from}` : 'nothing yet') : mode === 'cut' ? `the layer ${from}` : mode === 'split' ? 'the picture' : mode === 'add' ? 'the whole picture' : n ? `${n} layer${n > 1 ? 's' : ''} + the whole picture as reference` : 'nothing yet'
  const back = mode === 'generate' || mode === 'split'
    ? 'one background + a layer for each thing you name · about 2 min · billed as one picture per layer'
    : mode === 'further' ? (only ? `${from} as several layers, in place · about a minute` : 'pick one layer first')
    : mode === 'cut' ? `one new layer with its own pixels · the place behind it in ${from} filled in`
    : mode === 'add' ? 'one new layer, in place, named by Oskar'
      : n ? `${n} layer${n > 1 ? 's' : ''}, in place · the other ${api.layers.length - n} files are not touched` : 'pick layers first, or use Add a thing'
  const can = !api.busy && !!prompt.trim() && (mode === 'generate' || (mode === 'split' && !!api.picture) || mode === 'add' || (mode === 'edit' && n > 0) || (mode === 'further' && !!only) || (mode === 'cut' && n <= 1))

  const go = async () => {
    if (!can) return
    if (mode === 'split') { const f = await api.split(prompt, size); if (f) { setPrompt(''); onMade(f) } }
    else if (mode === 'generate') { const f = await api.generate(prompt, size, ratio); if (f) { setPrompt(''); setMode('edit'); onMade(f) } }
    else if (mode === 'further') { await api.splitLayer(prompt, size); setPrompt(''); setMode('edit') }
    else if (mode === 'cut') { await api.cut(prompt); setPrompt(''); setMode('edit') }
    else if (mode === 'add') { await api.add(prompt, size); setPrompt(''); setMode('edit') }
    else { await api.edit(prompt, size); setPrompt('') }
  }

  const pill = (label: string, on: boolean, active: boolean, onClick: () => void, title?: string): ReactNode => (
    <button key={label} type="button" disabled={!on} title={title} onClick={onClick}
      style={{ height: 22, padding: '0 10px', borderRadius: 11, border: `1px solid ${active ? LAYERS_ACCENT : 'var(--border-card)'}`, background: active ? `${LAYERS_ACCENT}20` : 'transparent', color: active ? LAYERS_ACCENT : 'var(--text-muted)', fontWeight: active ? 700 : 500, fontSize: 11, cursor: on ? 'pointer' : 'not-allowed', opacity: on ? 1 : 0.35, whiteSpace: 'nowrap', fontFamily: 'inherit' }}>
      {label}
    </button>
  )
  const opt = (label: string, on: boolean, onClick: () => void) => (
    <button key={label} type="button" onClick={onClick} style={{ height: 22, padding: '0 8px', borderRadius: 4, fontSize: 11, cursor: 'pointer', fontFamily: 'inherit', border: `1px solid ${on ? LAYERS_ACCENT : 'var(--border-card)'}`, background: on ? `${LAYERS_ACCENT}20` : 'transparent', color: on ? LAYERS_ACCENT : 'var(--text-muted)' }}>{label}</button>
  )

  return (
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', minHeight: 0, overflowY: 'auto' }}>
      <div style={{ ...header, minHeight: 40 }}>Layer prompt</div>
      <div style={{ padding: '0 16px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 5, rowGap: 5 }}>
        {!(layered && n > 0) && pill('Decompose Scene', !!api.picture && !api.busy, mode === 'split', () => { setMode('split'); if (!prompt.trim()) setPrompt('Layers: ') }, 'Split the picture: name the things that should get their own layer')}
        {!(layered && n > 0) && pill('Generate Layers', !api.busy, mode === 'generate', () => setMode('generate'), 'A new layered scene from text, each thing on its own layer')}
        {/* only what can be done now: greyed-out pills pushed the text field out of a narrow window */}
        {layered && n > 0 && <span style={{ ...sub, paddingLeft: 8 }}>With the pick:</span>}
        {layered && n > 0 && PICK_PRESETS.filter((p) => !p.one || n === 1).map((p) => pill(p.label, !api.busy, false, () => { setMode('edit'); setPrompt(p.start) }))}
        {layered && n === 1 && pill('Split further', !api.busy, mode === 'further', () => { setMode('further'); setPrompt('') }, 'The picked layer into several: name the things that should get their own')}
        {layered && <span style={{ ...sub, paddingLeft: 8 }}>Picture:</span>}
        {layered && n <= 1 && pill('Cut one more out', !api.busy, mode === 'cut', () => { setMode('cut'); setPrompt('') }, 'One thing out of the background (or the picked layer) as its own layer; what was behind it is filled in')}
        {layered && pill('Add a thing', !api.busy, mode === 'add', () => { setMode('add'); setPrompt('') }, 'Something new, as its own layer, where it belongs')}
      </div>
      <div style={{ padding: '8px 16px 0', display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--text-dim)' }}>
        RES {opt('1K', size === '1K', () => setSize('1K'))}{opt('2K', size === '2K', () => setSize('2K'))}
        {mode === 'split' && (<><span style={{ paddingLeft: 8 }}>SPLIT</span>{opt('By object', prompt !== BY_DEPTH, () => setPrompt('Layers: '))}{opt('By depth', prompt === BY_DEPTH, () => setPrompt(BY_DEPTH))}</>)}
        {mode === 'generate' && (<><span style={{ paddingLeft: 8 }}>RATIO</span>{['16:9', '3:2', '1:1', '9:16'].map((r) => opt(r, ratio === r, () => setRatio(r)))}</>)}
      </div>
      <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} aria-label="Layer prompt"
        placeholder={mode === 'split' ? 'Name the things that should get their own layer…' : mode === 'generate' ? 'Describe the scene and name its layers, back to front…' : mode === 'add' ? 'What to add, and where…' : mode === 'further' ? 'Name the things that should get their own layer…' : mode === 'cut' ? 'The one thing to cut out, e.g. the bee on the left blossom…' : 'Pick layers, then say what should change. Click a layer\'s name to write it here.'}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void go() }}
        style={{ flex: '1 0 60px', minHeight: 60, margin: '8px 16px 0', padding: 10, borderRadius: 8, border: '1px solid var(--border-card)', background: 'var(--bg-input, transparent)', color: 'var(--text-main)', fontSize: 12, fontFamily: 'inherit', resize: 'none' }} />
      <div style={{ padding: '8px 16px 0', fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.5 }}>
        Sends: <b style={{ color: 'var(--text-main)' }}>{sends}</b><br />Comes back: <b style={{ color: 'var(--text-main)' }}>{back}</b>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 16px 12px', flexShrink: 0, position: 'sticky', bottom: 0, background: 'var(--bg-card)' }}>
        <span style={{ fontSize: 11, color: api.error ? '#f87171' : 'var(--text-dim)', flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={api.error || api.busy || ''}>{api.error || api.busy || ''}</span>
        <button type="button" onClick={() => void go()} disabled={!can}
          style={{ height: 32, padding: '0 18px', borderRadius: 8, border: 'none', background: can ? LAYERS_ACCENT : 'var(--border-card)', color: can ? '#fff' : 'var(--text-dim)', fontWeight: 700, fontSize: 12, letterSpacing: '0.04em', cursor: can ? 'pointer' : 'not-allowed', fontFamily: 'inherit' }}>
          {mode === 'split' || mode === 'further' ? 'SPLIT' : mode === 'cut' ? 'CUT OUT' : 'GENERATE'}
        </button>
      </div>
    </div>
  )
}
