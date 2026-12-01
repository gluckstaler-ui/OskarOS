'use client'

/**
 * ImageChatPanel — the chat + vibe preview column for IMAGE (Advanced) mode.
 *
 * Unified on Brief's <ConversationPanel /> (2026-11-29):
 *   - In 'chat' mode, renders Brief's exact <ConversationPanel /> so Image mode
 *     gets full tool cards (BuildJobCard, DiscoveryQuestionsCard, ConfirmUnderstandingCard,
 *     DesignDirectionsCard, DesignSystemCard, DescentSelectionCard, CritiqueCard, etc.),
 *     clipboard image/PDF paste, Paste-as-file dialog, Active Model badge, and
 *     identical typography/bubble styling.
 *   - Header hosts the two Image-mode controls:
 *       1. CHAT ↔ PREVIEW (headerLeft)
 *       2. NARROW ↔ WIDE  (headerRight)
 *   - In 'vibe' mode, renders <VibePreviewBody /> with Director Mode ('Edit HTML' + 'Revert').
 */

import { useRef, useState } from 'react'
import type { ConversationMessage, SourceImage } from '@/lib/types'
import { ConversationPanel } from '@/components/ConversationPanel'
import {
  LivePreviewWithDirector,
  type LivePreviewWithDirectorHandle,
} from '@/components/studio/LivePreviewWithDirector'

export type ImageChatContent = 'chat' | 'vibe'

interface VibeOption {
  label: string
  htmlPath: string
}

export interface ImageChatPanelProps {
  sessionId: string
  /** Shared conversation with Briefing — same underlying bridge turns. */
  messages: ConversationMessage[]
  /** User's message + optional pasted images/PDFs. Parent calls /api/ask-cd. */
  onAskCD: (userMessage: string, images?: File[]) => Promise<void> | void
  /** True while an Ask CD turn is in flight. */
  isLoading?: boolean

  /** Expand/collapse state — controlled by parent layout. */
  expanded: boolean
  onToggleExpand: () => void

  /** Only used when expanded — picks Chat vs Vibe Preview. */
  contentMode: ImageChatContent
  onContentModeChange: (mode: ImageChatContent) => void

  /** Vibe HTML files the user can preview (only when expanded + vibe mode). */
  vibeOptions?: VibeOption[]
  /** Currently-selected vibe path for preview — null = first option or none. */
  selectedVibePath?: string | null
  onSelectVibePath?: (htmlPath: string) => void
  /** The image currently selected in Zone 1 (asset grid). Director Mode
   *  in the preview uses this as the primary-click swap source. */
  zone1SelectedImage?: { filename: string; sessionId: string } | null
  /** Forwarded to the embedded preview so AI-edits surface in AssetsPanel. */
  onImageGenerated?: (image: SourceImage) => void
  /** Show the Chat / Preview toggle in headerLeft. */
  previewToggle?: boolean
  /** Optional empty-state hint & composer placeholder. */
  emptyHint?: string
  placeholder?: string
  /** Optional live context badge rendered above the composer. */
  canvasContextBadge?: string | null
  /** Active CD model shown in the composer toolbar. */
  currentModel?: string | null
  /** Optional handler when user selects a vibe in DesignSystemCard. */
  onDesignSystemSelected?: (vibeSlug: string) => void
}

export function ImageChatPanel({
  sessionId,
  messages,
  onAskCD,
  isLoading = false,
  expanded,
  onToggleExpand,
  contentMode,
  onContentModeChange,
  vibeOptions = [],
  selectedVibePath,
  onSelectVibePath,
  zone1SelectedImage = null,
  onImageGenerated,
  previewToggle = true,
  emptyHint = 'Ask CD about your current image — evaluate, refine prompts, or get a second opinion.',
  placeholder = 'Ask CD — evaluate, suggest a prompt, or paste an image/PDF',
  canvasContextBadge = null,
  currentModel = null,
  onDesignSystemSelected,
}: ImageChatPanelProps) {
  const [directorMode, setDirectorMode] = useState(false)
  const previewRef = useRef<LivePreviewWithDirectorHandle>(null)

  const widthToggle = (
    <ToggleGroup
      value={expanded ? 'wide' : 'narrow'}
      onChange={(v) => {
        if ((v === 'wide') !== expanded) onToggleExpand()
      }}
      options={[
        { value: 'narrow', label: 'Narrow' },
        { value: 'wide', label: 'Wide' },
      ]}
      activeColor="var(--text-muted, #6B7280)"
    />
  )

  const modeToggle = previewToggle ? (
    <ToggleGroup
      value={contentMode}
      onChange={(v) => onContentModeChange(v as ImageChatContent)}
      options={[
        { value: 'chat', label: 'Chat' },
        { value: 'vibe', label: 'Preview' },
      ]}
      activeColor="var(--accent, #3B82F6)"
    />
  ) : undefined

  if (contentMode === 'chat') {
    return (
      <ConversationPanel
        messages={messages}
        onSendMessage={(text, images) => {
          void onAskCD(text, images)
        }}
        isLoading={isLoading}
        layoutMode="2-panel"
        sessionId={sessionId}
        currentModel={currentModel}
        headerLeft={modeToggle}
        headerRight={widthToggle}
        contextBadge={canvasContextBadge}
        emptyHint={emptyHint}
        placeholder={placeholder}
        compact={!expanded}
        onDesignSystemSelected={onDesignSystemSelected}
      />
    )
  }

  return (
    <div
      style={{
        flex: 1,
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
        minWidth: 0,
        overflow: 'hidden',
      }}
    >
      {/* PREVIEW HEADER — CHAT/PREVIEW on left, Revert + Edit HTML on right */}
      <div
        style={{
          height: 56,
          minHeight: 56,
          borderBottom: '1px solid var(--border-card)',
          display: 'flex',
          alignItems: 'center',
          padding: '0 12px',
          gap: 8,
          flexShrink: 0,
        }}
      >
        {modeToggle}
        <div style={{ flex: 1, minWidth: 4 }} />

        {directorMode && (
          <button
            onClick={() => previewRef.current?.revertAll()}
            title="Undo every edit since Edit HTML turned on"
            style={{
              padding: '5px 10px',
              borderRadius: 6,
              border: '1px solid rgba(239,68,68,0.55)',
              background: 'rgba(239,68,68,0.16)',
              color: 'rgba(239,68,68,1)',
              fontSize: 9,
              fontWeight: 700,
              letterSpacing: '0.06em',
              textTransform: 'uppercase',
              cursor: 'pointer',
              fontFamily: 'inherit',
              whiteSpace: 'nowrap',
            }}
          >
            Revert
          </button>
        )}

        <button
          onClick={() => setDirectorMode((m) => !m)}
          title={
            directorMode
              ? 'Editing HTML — click any image or text in the preview to edit'
              : 'Click to edit HTML directly in the preview'
          }
          style={{
            padding: '5px 11px',
            borderRadius: 6,
            border: directorMode ? '1px solid #cbd5e1' : '1px solid var(--success)',
            background: directorMode ? '#ffffff' : 'var(--success)',
            color: directorMode ? '#0f172a' : '#ffffff',
            fontSize: 9,
            fontWeight: 700,
            letterSpacing: '0.06em',
            textTransform: 'uppercase',
            cursor: 'pointer',
            fontFamily: 'inherit',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            whiteSpace: 'nowrap',
            transition: 'all 0.15s',
          }}
        >
          <svg
            width="10"
            height="10"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 20h9" />
            <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
          </svg>
          Edit HTML
        </button>
      </div>

      <VibePreviewBody
        sessionId={sessionId}
        options={vibeOptions}
        selected={selectedVibePath}
        onSelect={(p) => onSelectVibePath?.(p)}
        directorMode={directorMode}
        onDirectorModeChange={setDirectorMode}
        zone1SelectedImage={zone1SelectedImage}
        previewRef={previewRef}
        onImageGenerated={onImageGenerated}
      />
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Toggle group — two-state pill used for CHAT/PREVIEW and NARROW/WIDE
// ─────────────────────────────────────────────────────────────────────────────

export function ChatToggleGroup({
  value,
  onChange,
  options,
  activeColor,
}: {
  value: string
  onChange: (v: string) => void
  options: { value: string; label: string }[]
  activeColor: string
}) {
  return (
    <div
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 2,
        padding: 2,
        background: 'var(--pill-bg)',
        borderRadius: 6,
        border: '1px solid var(--pill-border)',
        flexShrink: 0,
      }}
    >
      {options.map((o) => {
        const active = value === o.value
        return (
          <button
            key={o.value}
            type="button"
            onClick={() => onChange(o.value)}
            style={{
              padding: '3px 6px',
              borderRadius: 4,
              border: 'none',
              background: active ? activeColor : 'transparent',
              color: active ? '#fff' : 'var(--text-muted)',
              fontSize: 8.5,
              fontWeight: 700,
              letterSpacing: '0.04em',
              textTransform: 'uppercase',
              cursor: 'pointer',
              fontFamily: 'inherit',
              whiteSpace: 'nowrap',
            }}
          >
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

const ToggleGroup = ChatToggleGroup

// ─────────────────────────────────────────────────────────────────────────────
// Vibe Preview body — only rendered when expanded + contentMode === 'vibe'
// ─────────────────────────────────────────────────────────────────────────────

function VibePreviewBody({
  sessionId,
  options,
  selected,
  onSelect,
  directorMode,
  onDirectorModeChange,
  zone1SelectedImage,
  previewRef,
  onImageGenerated,
}: {
  sessionId: string
  options: VibeOption[]
  selected: string | null | undefined
  onSelect: (htmlPath: string) => void
  directorMode: boolean
  onDirectorModeChange: (next: boolean) => void
  zone1SelectedImage: { filename: string; sessionId: string } | null
  previewRef: React.RefObject<LivePreviewWithDirectorHandle | null>
  onImageGenerated?: (image: SourceImage) => void
}) {
  const current = selected || options[0]?.htmlPath || null

  return (
    <div
      style={{
        flex: 1,
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
        overflow: 'hidden',
      }}
    >
      {/* Picker */}
      <div
        style={{
          padding: '8px 12px',
          borderBottom: '1px solid var(--border-card)',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          flexShrink: 0,
        }}
      >
        <span
          style={{
            fontSize: 9,
            fontWeight: 700,
            letterSpacing: '0.08em',
            textTransform: 'uppercase',
            color: 'var(--text-dim)',
          }}
        >
          Vibe
        </span>
        <select
          value={current || ''}
          onChange={(e) => onSelect(e.target.value)}
          style={{
            flex: 1,
            background: 'var(--bg-app)',
            border: '1px solid var(--border-card)',
            borderRadius: 4,
            color: 'var(--text-main)',
            fontSize: 11,
            padding: '4px 8px',
            fontFamily: 'inherit',
          }}
        >
          {options.length === 0 ? (
            <option value="">No vibes built yet</option>
          ) : (
            options.map((o) => (
              <option key={o.htmlPath} value={o.htmlPath}>
                {o.label}
              </option>
            ))
          )}
        </select>
      </div>

      {current ? (
        <LivePreviewWithDirector
          ref={previewRef}
          key={current}
          htmlPath={current}
          title={options.find((o) => o.htmlPath === current)?.label}
          emptyMessage="No vibe selected"
          showOpenInNewTab={false}
          directorMode={directorMode}
          onDirectorModeChange={onDirectorModeChange}
          hideBuiltInDirectorButton={true}
          hideAskCDOverlay={true}
          surface="image"
          zone1SelectedImage={zone1SelectedImage}
          onImageGenerated={onImageGenerated}
        />
      ) : (
        <div
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
            textAlign: 'center',
            color: 'var(--text-dim)',
            fontSize: 13,
            lineHeight: 1.6,
          }}
        >
          No vibes to preview.
          <br />
          <span style={{ fontSize: 11, marginTop: 4 }}>
            Build a vibe in Studio first — then return here to see it with the current image.
          </span>
        </div>
      )}
    </div>
  )
}
