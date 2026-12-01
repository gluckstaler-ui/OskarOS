'use client'

// ============================================================================
// CanvasDocSwitcher — TopBar document switcher for Studio (/canvas/…).
//
// Replaces the static "falcamel-cafe · vibe-2" text with an interactive
// dropdown showing:
//   1. The session's Material 3 Design System (open in-place, regenerate, or
//      generate from the current vibe if not yet created)
//   2. Every session vibe with live status pills (Unsaved / Canvas edited /
//      Synced / HTML updated / Not walked) and DS Source badge
//
// Switching documents runs in-place via `figcraft:open` (zero WASM reload).
// ============================================================================
import { useEffect, useRef, useState } from 'react'
import type { CanvasDocEntry, CanvasSessionStatus, VibeCanvasState } from '@/lib/canvas/m3-types'

interface Props {
  sessionId: string
  brandName: string
  activeDoc: 'vibe' | 'design-system'
  activePage: string
  dirty: boolean
  status: CanvasSessionStatus | null
  busyAction: string | null
  onSelectVibe: (page: string) => void
  onSelectDesignSystem: () => void
  onGenerateDesignSystem: (sourcePage: string) => void
}

function statusMeta(state: VibeCanvasState, isActiveDirty: boolean): { label: string; color: string; bg: string } {
  if (isActiveDirty) return { label: 'Unsaved', color: '#f59e0b', bg: 'rgba(245,158,11,0.14)' }
  switch (state) {
    case 'canvas-edited':
      return { label: 'Canvas edited', color: '#f59e0b', bg: 'rgba(245,158,11,0.14)' }
    case 'html-updated':
      return { label: 'HTML updated', color: '#38bdf8', bg: 'rgba(56,189,248,0.14)' }
    case 'synced':
      return { label: 'Synced', color: '#10b981', bg: 'rgba(16,185,129,0.14)' }
    default:
      return { label: 'Not walked', color: 'var(--text-muted)', bg: 'rgba(148,163,184,0.12)' }
  }
}

function shortVibeLabel(page: string, vibes: CanvasDocEntry[]): string {
  const match = vibes.find((v) => v.page === page || v.filename === page)
  if (match) {
    const short = match.name.split(/[—–-]/)[0].trim()
    return match.vibeIndex != null ? `vibe-${match.vibeIndex} · ${short}` : short
  }
  const stem = page.replace(/^.*\//, '').replace(/\.html?$/i, '')
  return stem.match(/^vibe-\d+/i)?.[0] || stem
}

export function CanvasDocSwitcher({
  sessionId,
  brandName,
  activeDoc,
  activePage,
  dirty,
  status,
  busyAction,
  onSelectVibe,
  onSelectDesignSystem,
  onGenerateDesignSystem,
}: Props) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const vibes = status?.vibes || []
  const allPages = status?.allPages || vibes
  const ds = status?.designSystem
  const dsVersion = ds?.meta?.version || 1
  const currentLabel =
    activeDoc === 'design-system'
      ? `Design System v${dsVersion}`
      : shortVibeLabel(activePage, allPages)

  // Source vibe candidate when generating DS from dropdown
  const defaultSourcePage =
    activeDoc === 'vibe' && activePage
      ? activePage
      : ds?.meta?.sourcePage || vibes[0]?.page || ''

  return (
    <div ref={wrapRef} style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
      {/* Document Switcher Pill */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={!!busyAction}
        title="Switch between Design System and Session Vibes (zero-reload)"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 7,
          padding: '5px 10px',
          borderRadius: 7,
          border: activeDoc === 'design-system'
            ? '1px solid color-mix(in srgb, var(--brand-green-bright, #15B981) 55%, var(--border-card))'
            : '1px solid var(--border-card)',
          background: activeDoc === 'design-system'
            ? 'color-mix(in srgb, var(--brand-green-bright, #15B981) 12%, var(--bg-app))'
            : 'var(--bg-app)',
          color: 'var(--text-main)',
          fontSize: 11.5,
          fontWeight: 600,
          cursor: busyAction ? 'wait' : 'pointer',
          maxWidth: 260,
          whiteSpace: 'nowrap',
          fontFamily: 'inherit',
        }}
      >
        <span
          style={{
            fontSize: 11,
            color: activeDoc === 'design-system' ? 'var(--brand-green-bright, #15B981)' : dirty ? '#f59e0b' : 'var(--text-muted)',
            flexShrink: 0,
          }}
        >
          {activeDoc === 'design-system' ? '✦' : '●'}
        </span>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {busyAction ? busyAction : currentLabel}
        </span>
        {dirty && (
          <span
            style={{
              width: 6,
              height: 6,
              borderRadius: '50%',
              background: '#f59e0b',
              flexShrink: 0,
            }}
            title="Unsaved changes"
          />
        )}
        <svg width="10" height="6" viewBox="0 0 10 6" fill="none" style={{ flexShrink: 0, opacity: 0.7, transform: open ? 'rotate(180deg)' : undefined }}>
          <path d="M1 1l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {/* Dropdown Popover */}
      {open && (
        <div
          role="menu"
          style={{
            position: 'absolute',
            top: 'calc(100% + 8px)',
            left: 0,
            width: 340,
            maxHeight: '72vh',
            overflowY: 'auto',
            background: 'var(--bg-card)',
            border: '1px solid var(--border-card)',
            borderRadius: 12,
            boxShadow: '0 18px 42px rgba(0, 0, 0, 0.42)',
            padding: 10,
            zIndex: 9999,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          {/* Section 1: Material 3 Design System */}
          <div
            style={{
              fontFamily: 'var(--font-mono, monospace)',
              fontSize: 9.5,
              fontWeight: 700,
              letterSpacing: '0.12em',
              color: 'var(--text-muted)',
              padding: '2px 6px',
              textTransform: 'uppercase',
            }}
          >
            Design System (Material 3)
          </div>

          {ds?.exists ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <button
                type="button"
                onClick={() => {
                  setOpen(false)
                  onSelectDesignSystem()
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  width: '100%',
                  textAlign: 'left',
                  padding: '9px 10px',
                  borderRadius: 8,
                  border: activeDoc === 'design-system'
                    ? '1px solid var(--brand-green-bright, #15B981)'
                    : '1px solid var(--border-card)',
                  background: activeDoc === 'design-system'
                    ? 'color-mix(in srgb, var(--brand-green-bright, #15B981) 14%, transparent)'
                    : 'var(--bg-app)',
                  color: 'var(--text-main)',
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ color: 'var(--brand-green-bright, #15B981)' }}>✦</span>
                    <span>Design System v{dsVersion}</span>
                  </div>
                  <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    From {ds.meta?.sourceVibeName || ds.meta?.sourcePage || 'session vibe'} · {ds.meta?.counts?.variables || 0} tokens · {ds.meta?.counts?.pages || 7} pages
                  </div>
                </div>
                <span
                  style={{
                    fontSize: 9.5,
                    fontWeight: 700,
                    padding: '3px 7px',
                    borderRadius: 999,
                    background: 'rgba(16,185,129,0.15)',
                    color: '#10b981',
                    flexShrink: 0,
                  }}
                >
                  {activeDoc === 'design-system' ? (dirty ? 'Unsaved' : 'Active') : 'Open'}
                </span>
              </button>

              {activeDoc === 'vibe' && defaultSourcePage && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false)
                    onGenerateDesignSystem(defaultSourcePage)
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                    width: '100%',
                    padding: '6px 10px',
                    borderRadius: 7,
                    border: '1px dashed var(--border-card)',
                    background: 'transparent',
                    color: 'var(--text-muted)',
                    fontSize: 11,
                    fontWeight: 600,
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                  }}
                >
                  <span>↻</span>
                  <span>Regenerate Design System from {shortVibeLabel(defaultSourcePage, vibes)}</span>
                </button>
              )}
            </div>
          ) : (
            <button
              type="button"
              disabled={!defaultSourcePage}
              onClick={() => {
                if (!defaultSourcePage) return
                setOpen(false)
                onGenerateDesignSystem(defaultSourcePage)
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                width: '100%',
                textAlign: 'left',
                padding: '10px 12px',
                borderRadius: 8,
                border: '1px solid var(--brand-green-bright, #15B981)',
                background: 'color-mix(in srgb, var(--brand-green-bright, #15B981) 14%, transparent)',
                color: 'var(--text-main)',
                cursor: defaultSourcePage ? 'pointer' : 'not-allowed',
                fontFamily: 'inherit',
              }}
            >
              <div>
                <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--brand-green-bright, #15B981)' }}>
                  ✦ + Generate Design System
                </div>
                <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 2 }}>
                  Build 7-page Material 3 library + tokens.css from {defaultSourcePage ? shortVibeLabel(defaultSourcePage, vibes) : 'vibe'}
                </div>
              </div>
            </button>
          )}

          {/* Divider */}
          <div style={{ height: 1, background: 'var(--border-card)', margin: '2px 0' }} />

          {/* Section 2: Session Vibes */}
          <div
            style={{
              fontFamily: 'var(--font-mono, monospace)',
              fontSize: 9.5,
              fontWeight: 700,
              letterSpacing: '0.12em',
              color: 'var(--text-muted)',
              padding: '2px 6px',
              textTransform: 'uppercase',
              display: 'flex',
              justifyContent: 'space-between',
            }}
          >
            <span>Session Vibes</span>
            <span>{vibes.length}</span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {vibes.map((v) => {
              const isCurrent = activeDoc === 'vibe' && (activePage === v.page || activePage === v.filename)
              const pill = statusMeta(v.status, isCurrent && dirty)
              return (
                <div
                  key={v.page}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 4,
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false)
                      onSelectVibe(v.page)
                    }}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      textAlign: 'left',
                      padding: '8px 10px',
                      borderRadius: 8,
                      border: isCurrent ? '1px solid var(--brand-green-bright, #15B981)' : '1px solid transparent',
                      background: isCurrent ? 'var(--bg-app)' : 'transparent',
                      color: 'var(--text-main)',
                      cursor: 'pointer',
                      fontFamily: 'inherit',
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 12, fontWeight: isCurrent ? 700 : 500, display: 'flex', alignItems: 'center', gap: 6, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{v.name}</span>
                        {v.isDesignSystemSource && (
                          <span
                            style={{
                              fontSize: 8.5,
                              fontWeight: 700,
                              letterSpacing: '0.06em',
                              padding: '1px 5px',
                              borderRadius: 4,
                              background: 'rgba(16,185,129,0.16)',
                              color: '#10b981',
                              flexShrink: 0,
                            }}
                          >
                            DS
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {v.filename}
                      </div>
                    </div>
                    <span
                      style={{
                        fontSize: 9.5,
                        fontWeight: 600,
                        padding: '2px 7px',
                        borderRadius: 999,
                        background: pill.bg,
                        color: pill.color,
                        flexShrink: 0,
                      }}
                    >
                      {pill.label}
                    </span>
                  </button>
                  <button
                    type="button"
                    title={`Generate Material 3 Design System from ${v.name}`}
                    onClick={() => {
                      setOpen(false)
                      onGenerateDesignSystem(v.page)
                    }}
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: 7,
                      border: '1px solid var(--border-card)',
                      background: 'transparent',
                      color: 'var(--brand-green-bright, #15B981)',
                      cursor: 'pointer',
                      fontSize: 12,
                      flexShrink: 0,
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    ✦
                  </button>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
