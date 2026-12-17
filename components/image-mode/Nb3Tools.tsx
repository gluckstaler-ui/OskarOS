'use client'

/**
 * Nb3Tools — the CUT OUT and UPSCALE tabs of the image-ops Workshop (C, 17 Dec 2026; lib/nb3-actions.ts).
 *
 * CUT OUT: Nano Banana 3 finds the outline of what is named (default: the main subject); the picture keeps its own
 *   pixels at full size, so a client's photo is cut out, never redrawn. ~20 s.
 * UPSCALE: a generated picture is upscaled by Nano Banana 3 (2K / 4K / 8K); a client's picture is enlarged plainly —
 *   the model invents detail (it changed a real portrait's eye colour). Which way is the picture's record's origin,
 *   shown here before the click and enforced by the server.
 */

import { useEffect, useState } from 'react'
import type { SourceImage } from '@/lib/types'
import type { ImageOpsState } from './types'
import { computeProposedFilename } from './proposed-filename'

interface BodyProps {
  state: ImageOpsState
  patch: (p: Partial<ImageOpsState>) => void
  natural: { naturalW: number; naturalH: number }
  sourceFilename: string
  image: SourceImage
}

export const CUTOUT_ACCENT = '#14B8A6' // teal
export const UPSCALE_ACCENT = '#3B82F6' // blue

export function CutoutBody({ state, patch, natural, sourceFilename }: BodyProps) {
  const preview = computeProposedFilename(sourceFilename, state)
  return (
    <>
      <div style={leftCol}>
        <label style={labelStyle} htmlFor="cutout-subject">What to keep</label>
        <input
          id="cutout-subject"
          value={state.cutoutSubject}
          onChange={(e) => patch({ cutoutSubject: e.target.value })}
          placeholder="the main subject"
          style={inputStyle}
        />
        <div style={noteStyle}>
          Name it as you see it: “the bottle”, “the woman and her dog”. Everything else becomes clear.
        </div>
        <div style={readoutStyle}>
          <span style={{ color: 'var(--text-muted)' }}>keeps its own pixels</span>{' '}
          <strong>{natural.naturalW}×{natural.naturalH}</strong>
        </div>
      </div>
      <div style={rightCol}>
        <div style={noteStyle}>
          Nano Banana 3 only finds the outline (about 20 s). The picture stays the original, at full size: safe on a
          client’s photo. The edge is cleaned of the old background.
        </div>
        {preview && <div style={fileStyle} title={preview.summary}>{preview.summary}</div>}
      </div>
    </>
  )
}

const SIZES: { id: ImageOpsState['upscaleSize']; long: number }[] = [
  { id: '2K', long: 2048 },
  { id: '4K', long: 4096 },
  { id: '8K', long: 8192 },
]

export function UpscaleBody({ state, patch, natural, sourceFilename, image }: BodyProps) {
  const preview = computeProposedFilename(sourceFilename, state)
  const generated = image.origin === 'generated'
  const long = Math.max(natural.naturalW, natural.naturalH)
  const target = SIZES.find((s) => s.id === state.upscaleSize)!.long
  const scale = target / Math.max(1, long)
  return (
    <>
      <div style={leftCol}>
        <label style={labelStyle}>Size (long side)</label>
        <div style={{ display: 'flex', gap: 6 }}>
          {SIZES.map((s) => {
            const active = s.id === state.upscaleSize
            const tooSmall = s.long <= long
            return (
              <button
                key={s.id}
                onClick={() => patch({ upscaleSize: s.id })}
                disabled={tooSmall}
                aria-pressed={active}
                title={tooSmall ? `already ${long} px` : `${s.long} px`}
                style={{
                  padding: '7px 13px', borderRadius: 6, fontSize: 10, fontWeight: 700, letterSpacing: '0.05em', fontFamily: 'inherit',
                  border: `1px solid ${active ? 'rgba(59,130,246,0.55)' : 'var(--border-card)'}`,
                  background: active ? 'rgba(59,130,246,0.18)' : 'transparent',
                  color: tooSmall ? 'var(--text-dim)' : active ? UPSCALE_ACCENT : 'var(--text-muted)',
                  cursor: tooSmall ? 'not-allowed' : 'pointer',
                }}
              >
                {s.id}
              </button>
            )
          })}
        </div>
        <div style={readoutStyle}>
          <span style={{ color: 'var(--text-muted)' }}>source</span> <strong>{natural.naturalW}×{natural.naturalH}</strong>{' '}
          <span style={{ color: 'var(--text-dim)' }}>→</span>{' '}
          <strong>{Math.round(natural.naturalW * scale)}×{Math.round(natural.naturalH * scale)}</strong>
        </div>
      </div>
      <div style={rightCol}>
        <div style={{ ...noteStyle, color: generated ? 'var(--text-main)' : '#fbbf24' }}>
          {generated
            ? 'A generated picture: Nano Banana 3 upscales it and adds real detail.'
            : 'A client’s picture: enlarged plainly. The model would invent detail that is not in the photo.'}
        </div>
        {preview && <div style={fileStyle} title={preview.summary}>{preview.summary}</div>}
      </div>
    </>
  )
}

const leftCol: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }
const rightCol: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }
const labelStyle: React.CSSProperties = {
  fontSize: 9, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--text-muted)', marginBottom: 4, display: 'inline-block',
}
const inputStyle: React.CSSProperties = {
  background: 'var(--bg-input, transparent)', border: '1px solid var(--border-card)', borderRadius: 6, padding: '7px 9px',
  color: 'var(--text-main)', fontSize: 11, fontFamily: 'inherit', minWidth: 0,
}
const noteStyle: React.CSSProperties = { fontSize: 9, color: 'var(--text-dim)', lineHeight: 1.5 }
const readoutStyle: React.CSSProperties = { fontSize: 11, color: 'var(--text-main)', fontFamily: 'JetBrains Mono, var(--font-mono), monospace', marginTop: 'auto' }
const fileStyle: React.CSSProperties = {
  fontSize: 9, color: 'var(--text-muted)', fontFamily: 'JetBrains Mono, var(--font-mono), monospace', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
}

export const MATCH_ACCENT = '#64748B' // slate, Camera Raw's: a colour correction, no model

/** MATCH (H, 17 Dec 2026): this photo takes the colour of another (a page's hero) — lib/craft/match-color.ts. */
export function MatchBody({ state, patch, natural, sourceFilename, image, sessionId }: BodyProps & { sessionId: string }) {
  const preview = computeProposedFilename(sourceFilename, state)
  const [pictures, setPictures] = useState<string[]>([])
  useEffect(() => {
    let gone = false
    fetch(`/api/sessions/${encodeURIComponent(sessionId)}/images`).then((r) => r.json()).then((j) => {
      if (!gone) setPictures((j.images || []).map((i: { filename: string }) => i.filename).filter((f: string) => f !== image.filename && !/\.svg$/i.test(f)))
    }).catch(() => {})
    return () => { gone = true }
  }, [sessionId, image.filename])
  return (
    <>
      <div style={leftCol}>
        <label style={labelStyle} htmlFor="match-reference">Take the colour of</label>
        <select id="match-reference" value={state.matchReference} onChange={(e) => patch({ matchReference: e.target.value })} style={inputStyle}>
          <option value="">— the hero photo —</option>
          {pictures.map((f) => <option key={f} value={f}>{f}</option>)}
        </select>
        <label style={{ ...labelStyle, marginTop: 10, display: 'flex', alignItems: 'center', gap: 8 }}>
          Strength
          <input type="range" min={10} max={100} value={state.matchStrength} onChange={(e) => patch({ matchStrength: Number(e.target.value) })} style={{ flex: 1, accentColor: MATCH_ACCENT }} aria-label="Strength" />
          <span style={{ width: 34, textAlign: 'right' }}>{state.matchStrength} %</span>
        </label>
        <div style={readoutStyle}>
          <span style={{ color: 'var(--text-muted)' }}>keeps its own pixels</span>{' '}
          <strong>{natural.naturalW}×{natural.naturalH}</strong>
        </div>
      </div>
      <div style={rightCol}>
        <div style={noteStyle}>
          One look for a page: this photo takes the colour of the hero photo — its light and colour balance, measured
          and put on this one. Local and instant, no model: the photo stays itself, only its colour moves.
        </div>
        {state.matchReference && (
          <img src={`/${sessionId}/${state.matchReference}`} alt={state.matchReference} style={{ width: 96, height: 64, objectFit: 'cover', borderRadius: 4, marginTop: 8 }} />
        )}
        {preview && <div style={fileStyle} title={preview.summary}>{preview.summary}</div>}
      </div>
    </>
  )
}
