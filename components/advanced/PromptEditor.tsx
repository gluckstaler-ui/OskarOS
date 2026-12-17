'use client'

/**
 * PromptEditor — Zone 4 of Advanced Mode
 *
 * Prompt textarea + aspect ratio pills + resolution pills + Generate button.
 *
 * WP-1A: basic textarea + pills, Generate button logs payload (no API call).
 * WP-2B: wires preset pills → prompt content.
 * WP-2C: wires Generate button → /api/edit-image.
 *
 * Exposes a ref-based insertAtCursor method so Zone 2's copy button can
 * insert the description at the current cursor position (non-destructive).
 */

import { memo, forwardRef, useImperativeHandle, useRef } from 'react'
import { AspectRatio, ImageBackground, ImageSize, ImageTask, ThinkingLevel } from '@/lib/types'
import { FilenameInput } from '@/components/image-mode/ResizeTool'

export interface PromptEditorProps {
  activeTab: 'view' | 'generate' | 'edit' | 'compose' | 'layout' | 'brand'
  prompt: string
  onPromptChange: (value: string) => void
  aspectRatio: AspectRatio
  onAspectRatioChange: (ar: AspectRatio) => void
  resolution: ImageSize
  onResolutionChange: (res: ImageSize) => void
  onGenerate: () => void
  isGenerating?: boolean
  /** Error message from last failed generation (cleared on next attempt). */
  generationError?: string | null
  /** Retry the last failed generation with the same payload. */
  onRetry?: () => void
  /** WP-1D: Where the current prompt came from (shown as indicator next to the label). */
  promptSource?: 'manifest' | 'reprompt' | 'sourcePrompt' | 'none' | 'modified'
  /** WP-13A: Reset handler — restores the last-loaded prompt (waterfall/preset/CD) */
  onReset?: () => void
  /** WP-13A: True if the current prompt differs from the loaded baseline */
  canReset?: boolean
  /** Ralph 2026-04-23: Send the current prompt to CD for refinement.
   *  CD's refined `## IMAGE PROMPT` replaces Zone 4 on return (handled
   *  by the parent's handleAskCD). Button sits between Reset and Generate. */
  onReviewAI?: () => void
  /** True while a Review-AI round-trip is in flight. */
  isReviewingAI?: boolean
  /** Ralph 2026-05-20: filename for the output image, pre-filled with a
   *  suggestion that the user can change before clicking Generate. Renders
   *  between the "Image Prompt" header row and the prompt textarea on the
   *  four generation tabs (generate/edit/compose/layout). The current
   *  filename-building logic frequently produces garbage names; this field
   *  surfaces the proposal so the user can correct it BEFORE the file lands. */
  filename: string
  /** Setter for the filename field. */
  onFilenameChange: (value: string) => void
  // ── Nano Banana 3 controls ──
  background?: ImageBackground
  onBackgroundChange?: (bg: ImageBackground) => void
  task?: ImageTask
  onTaskChange?: (task: ImageTask) => void
  thinkingLevel?: ThinkingLevel
  onThinkingLevelChange?: (level: ThinkingLevel) => void
  defringe?: boolean
  onDefringeChange?: (v: boolean) => void
  /** Edit tab hard binary mask painter toggle. */
  maskActive?: boolean
  hasMask?: boolean
  onToggleMask?: () => void
}

// WP-1D: Labels + colors for the prompt source indicator
const PROMPT_SOURCE_META: Record<
  NonNullable<PromptEditorProps['promptSource']>,
  { label: string; color: string }
> = {
  manifest: { label: 'From IMAGES.md', color: '#10B981' },
  reprompt: { label: 'Reprompt', color: '#8B5CF6' },
  sourcePrompt: { label: 'From generation', color: '#3B82F6' },
  modified: { label: 'Modified', color: '#F59E0B' },
  none: { label: 'New', color: 'var(--text-dim)' },
}

export interface PromptEditorHandle {
  /** Insert text at the current cursor position (non-destructive). */
  insertAtCursor: (text: string) => void
  /** Get the underlying textarea element (for direct cursor-position queries). */
  getTextarea: () => HTMLTextAreaElement | null
}

const ASPECT_RATIOS: AspectRatio[] = ['1:1', '16:9', '9:16', '3:4', '4:3']
const RESOLUTIONS: ImageSize[] = ['1K', '2K', '4K', '8K']

const TASK_OPTIONS_ALL: ReadonlyArray<{ value: ImageTask; label: string; title: string }> = [
  { value: 'generate', label: 'Raster', title: 'Standard raster image output' },
  { value: 'layer-decomposition', label: 'PSD', title: 'Decompose into aligned RGBA layers + auto PhotoCraft .psd' },
  { value: 'svg-layering', label: 'SVG', title: 'Editable layered vector SVG (<text> + <g> layers) + PNG preview' },
]

const TASK_OPTIONS_EDIT: ReadonlyArray<{ value: ImageTask; label: string; title: string }> = [
  ...TASK_OPTIONS_ALL,
  { value: 'upscale', label: 'Upscale', title: 'Pure image-only NB3 upscale (2K/4K/8K, preserves alpha, 0 thinking tokens)' },
]

const BG_OPTIONS: ReadonlyArray<{ value: ImageBackground; label: string; title: string }> = [
  { value: 'auto', label: 'Auto', title: 'Let Nano Banana 3 decide background' },
  { value: 'opaque', label: 'Opaque', title: 'Force opaque background' },
  { value: 'transparent', label: 'Alpha', title: 'True RGBA transparent PNG output' },
]

const THINK_OPTIONS: ReadonlyArray<{ value: ThinkingLevel; label: string; title: string }> = [
  { value: 'MINIMAL', label: 'Fast', title: 'Minimal thinking (lowest latency)' },
  { value: 'MEDIUM', label: 'Std', title: 'Medium thinking (balanced quality & speed)' },
  { value: 'HIGH', label: 'Deep', title: 'High thinking (complex layouts, text, decomposition)' },
]

const MODE_COLORS = {
  view: 'var(--text-dim)',
  generate: '#F59E0B',
  edit: '#3B82F6',
  compose: '#8B5CF6',
  layout: '#10B981',
  brand: '#EC4899',
} as const

const PLACEHOLDERS = {
  view: '',
  generate: 'Describe the image you want in detail — subject, style, lighting, mood, composition, colors…',
  edit: 'Select an image and a preset above, or write your own editing instruction here…',
  compose: 'Choose a preset and select images — the prompt builds automatically as you click. Edit freely to refine.',
  layout: 'Choose a grid preset and assign images to slots — the prompt builds automatically. Add style notes here.',
  brand: 'Pick a Brand preset — the prompt loads with placeholder tokens. Fill them in, or leave blanks for Nano to invent.',
} as const

function PromptEditorImpl(
  {
    activeTab,
    prompt,
    onPromptChange,
    aspectRatio,
    onAspectRatioChange,
    resolution,
    onResolutionChange,
    onGenerate,
    isGenerating,
    generationError,
    onRetry,
    promptSource,
    onReset,
    canReset,
    onReviewAI,
    isReviewingAI,
    filename,
    onFilenameChange,
    background = 'auto',
    onBackgroundChange,
    task = 'generate',
    onTaskChange,
    thinkingLevel = 'MEDIUM',
    onThinkingLevelChange,
    defringe = false,
    onDefringeChange,
    maskActive = false,
    hasMask = false,
    onToggleMask,
  }: PromptEditorProps,
  ref: React.Ref<PromptEditorHandle>
) {
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  useImperativeHandle(ref, () => ({
    getTextarea: () => textareaRef.current,
    insertAtCursor: (text: string) => {
      const ta = textareaRef.current
      if (!ta) {
        onPromptChange(prompt ? `${prompt}\n\n${text}` : text)
        return
      }
      const start = ta.selectionStart ?? prompt.length
      const end = ta.selectionEnd ?? prompt.length
      const before = prompt.slice(0, start)
      const after = prompt.slice(end)
      const separator = before && !before.endsWith('\n') ? '\n\n' : ''
      const trailer = after && !after.startsWith('\n') ? '\n\n' : ''
      const inserted = separator + text + trailer
      const newValue = before + inserted + after
      onPromptChange(newValue)
      requestAnimationFrame(() => {
        const ta2 = textareaRef.current
        if (!ta2) return
        const newCursor = start + inserted.length
        ta2.focus()
        ta2.setSelectionRange(newCursor, newCursor)
      })
    },
  }), [prompt, onPromptChange])

  const btnColor = MODE_COLORS[activeTab] ?? MODE_COLORS.generate
  const placeholder =
    task === 'upscale'
      ? 'Pure Upscale mode sends your selected image without text (0 thinking tokens) and preserves alpha.'
      : task === 'layer-decomposition'
        ? 'Optional layer instructions (leave blank to auto-decompose back-to-front into RGBA layers + Photoshop .psd)…'
        : PLACEHOLDERS[activeTab] ?? ''
  const canGenerateNow = !isGenerating && (Boolean(prompt.trim()) || task === 'upscale' || task === 'layer-decomposition')
  const proposedExt =
    task === 'svg-layering'
      ? '.svg + .png'
      : task === 'layer-decomposition'
        ? '.psd + layers'
        : background === 'transparent'
          ? '.png (RGBA)'
          : '.jpg'
  const generateBtnLabel = isGenerating
    ? 'Generating…'
    : task === 'upscale'
      ? `Upscale ${resolution}`
      : task === 'layer-decomposition'
        ? 'Decompose → PSD'
        : task === 'svg-layering'
          ? 'Generate SVG'
          : 'Generate'

  // In View mode, Zone 4 is hidden entirely (handled by parent)
  return (
    <div
      style={{
        // Fill parent bento-card; no self-positioning
        flex: 1,
        width: '100%',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        minHeight: 0,
      }}
    >
      {/* Top bar: label + ratio + res. min-height: 48 to baseline-align
          with the Presets header in PresetsStaging (Ralph 2026-05-06:
          "presets and image prompts on the same line"). Padding moved
          off the row and onto each side so the row vertically centers
          its content via the min-height alone. */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '0 16px',
          minHeight: 48,
          flexShrink: 0,
          flexWrap: 'wrap',
        }}
      >
        <div
          style={{
            // Bento header doctrine 2026-05-06 — 12px JetBrains Mono UPPERCASE
            // 0.16em tracking, with a Feather icon prefix to match Briefing /
            // Presets / Vibes / Image Prompts. Same register on every panel.
            fontFamily: 'var(--font-mono, "JetBrains Mono", monospace)',
            fontSize: 12,
            fontWeight: 700,
            textTransform: 'uppercase',
            letterSpacing: '0.16em',
            color: 'var(--text-main)',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          {/* Feather edit-3 (pencil-on-page) — same icon as Image Prompts
              in AssetsPanel for visual continuity between the two surfaces. */}
          <svg xmlns="http://www.w3.org/2000/svg" width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="var(--accent, #3B82F6)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 20h9"/>
            <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>
          </svg>
          Image Prompt
        </div>
        {/* WP-1D: Prompt source indicator */}
        {promptSource && (
          <div
            style={{
              fontSize: 9,
              fontWeight: 700,
              letterSpacing: '0.05em',
              textTransform: 'uppercase',
              color: PROMPT_SOURCE_META[promptSource].color,
              padding: '3px 8px',
              borderRadius: 4,
              border: `1px solid ${PROMPT_SOURCE_META[promptSource].color}`,
              background: `${PROMPT_SOURCE_META[promptSource].color}14`,
            }}
            title={`Prompt source: ${PROMPT_SOURCE_META[promptSource].label}`}
          >
            {PROMPT_SOURCE_META[promptSource].label}
          </div>
        )}
        <div style={{ flex: 1 }} />

        {/* Aspect ratio pills */}
        <PillGroup
          label="Ratio"
          options={ASPECT_RATIOS}
          value={aspectRatio}
          onChange={(v) => onAspectRatioChange(v as AspectRatio)}
        />

        {/* Resolution pills */}
        <PillGroup
          label="Res"
          options={RESOLUTIONS}
          value={resolution}
          onChange={(v) => onResolutionChange(v as ImageSize)}
        />
      </div>

      {/* Nano Banana 3 output / alpha / thinking / mask controls */}
      {(onTaskChange || onBackgroundChange || onThinkingLevelChange || onToggleMask) && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            padding: '0 16px 8px',
            flexShrink: 0,
            flexWrap: 'wrap',
          }}
        >
          {onTaskChange && (
            <LabeledPillGroup
              label="Out"
              options={activeTab === 'edit' ? TASK_OPTIONS_EDIT : TASK_OPTIONS_ALL}
              value={task}
              accent="#0EA5E9"
              onChange={(v) => onTaskChange(v as ImageTask)}
            />
          )}
          {onBackgroundChange && task !== 'upscale' && (
            <LabeledPillGroup
              label="BG"
              options={BG_OPTIONS}
              value={background}
              accent="#10B981"
              onChange={(v) => onBackgroundChange(v as ImageBackground)}
            />
          )}
          {onThinkingLevelChange && task !== 'upscale' && (
            <LabeledPillGroup
              label="Think"
              options={THINK_OPTIONS}
              value={thinkingLevel}
              accent="#8B5CF6"
              onChange={(v) => onThinkingLevelChange(v as ThinkingLevel)}
            />
          )}
          {onDefringeChange && (background === 'transparent' || task === 'layer-decomposition') && (
            <button
              type="button"
              onClick={() => onDefringeChange(!defringe)}
              title="Run PhotoCraft matting color-decontamination on RGBA edges"
              style={{
                height: 24,
                padding: '0 8px',
                borderRadius: 6,
                border: `1px solid ${defringe ? '#10B981' : 'var(--pill-border)'}`,
                background: defringe ? 'rgba(16,185,129,0.14)' : 'var(--pill-bg)',
                color: defringe ? '#10B981' : 'var(--text-muted)',
                fontSize: 10,
                fontWeight: 700,
                fontFamily: 'inherit',
                cursor: 'pointer',
                letterSpacing: '0.04em',
              }}
            >
              {defringe ? '✓ Defringe' : 'Defringe'}
            </button>
          )}
          {activeTab === 'edit' && onToggleMask && (
            <button
              type="button"
              onClick={onToggleMask}
              title="Paint a 1:1 hard binary mask (white = edit, black = strictly locked pixels)"
              style={{
                height: 24,
                padding: '0 9px',
                borderRadius: 6,
                border: `1px solid ${maskActive || hasMask ? '#EC4899' : 'var(--pill-border)'}`,
                background: maskActive
                  ? '#EC4899'
                  : hasMask
                    ? 'rgba(236,72,153,0.16)'
                    : 'var(--pill-bg)',
                color: maskActive ? '#fff' : hasMask ? '#EC4899' : 'var(--text-muted)',
                fontSize: 10,
                fontWeight: 700,
                fontFamily: 'inherit',
                cursor: 'pointer',
                letterSpacing: '0.04em',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
              }}
            >
              <span>Mask</span>
              {hasMask && <span style={{ fontSize: 8 }}>●</span>}
            </button>
          )}
        </div>
      )}

      {/* Filename input — Ralph 2026-05-20: surface the proposed output
          filename BEFORE Generate, so the user can correct the slugifier's
          frequent garbage names (e.g. `vibe-11-build-zuviel-vibe-14-...`)
          before the file lands on disk. Pre-filled via useAutoFill in the
          parent; user edits are preserved across source-image changes.
          Rendered only on the four generation tabs (not view/brand). */}
      {(activeTab === 'generate' || activeTab === 'edit' ||
        activeTab === 'compose' || activeTab === 'layout') && (
        <div style={{ margin: '0 16px 8px' }}>
          <FilenameInput
            value={filename}
            onChange={onFilenameChange}
            proposed={filename ? `→ ${filename}${proposedExt}` : undefined}
          />
        </div>
      )}

      {/* Textarea */}
      <div
        style={{
          flex: 1,
          margin: '0 16px 8px',
          background: 'var(--bg-card-hover)',
          border: '1px solid var(--border-active)',
          borderRadius: 10,
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          minHeight: 0,
        }}
      >
        <textarea
          ref={textareaRef}
          value={prompt}
          onChange={(e) => onPromptChange(e.target.value)}
          onKeyDown={(e) => {
            // WP-9: Cmd+Enter (Mac) / Ctrl+Enter (Win) triggers Generate
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && canGenerateNow) {
              e.preventDefault()
              onGenerate()
            }
            // WP-9: Escape blurs focus (closes any pickers, returns focus to parent)
            if (e.key === 'Escape') {
              e.preventDefault()
              ;(e.target as HTMLElement).blur()
            }
          }}
          placeholder={placeholder}
          style={{
            flex: 1,
            background: 'transparent',
            border: 'none',
            color: 'var(--text-main)',
            fontFamily: 'inherit',
            fontSize: 14,
            lineHeight: 1.7,
            padding: '14px 18px',
            resize: 'none',
            outline: 'none',
            minHeight: 0,
          }}
        />
      </div>

      {/* Error banner */}
      {generationError && (
        <div
          style={{
            margin: '0 16px 8px',
            padding: '8px 12px',
            borderRadius: 8,
            background: 'rgba(239,68,68,0.08)',
            border: '1px solid rgba(239,68,68,0.25)',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 11,
            color: '#f87171',
            lineHeight: 1.4,
          }}
        >
          <span style={{ flex: 1 }}>{generationError}</span>
          {onRetry && (
            <button
              onClick={onRetry}
              style={{
                padding: '4px 10px',
                borderRadius: 6,
                border: '1px solid rgba(239,68,68,0.3)',
                background: 'rgba(239,68,68,0.1)',
                color: '#f87171',
                fontSize: 10,
                fontWeight: 700,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
                fontFamily: 'inherit',
              }}
            >
              Retry
            </button>
          )}
        </div>
      )}

      {/* Reset + Generate buttons (WP-13A: Reset left, Generate flex:1 right) */}
      <div
        style={{
          flexShrink: 0,
          padding: '0 16px 16px',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
        }}
      >
        {/* WP-13A: Reset button — restores the last-loaded prompt (waterfall / preset / CD output).
            Disabled when current prompt already matches the loaded baseline. */}
        {onReset && (
          <button
            onClick={onReset}
            disabled={!canReset || isGenerating}
            title={
              canReset
                ? 'Reset prompt to the last-loaded value'
                : 'Nothing to reset — prompt matches loaded state'
            }
            style={{
              height: 34,
              padding: '0 14px',
              borderRadius: 8,
              border: '1px solid var(--border-card)',
              background: 'var(--bg-card-hover)',
              color: canReset ? 'var(--text-main)' : 'var(--text-dim)',
              fontSize: 11,
              fontWeight: 700,
              letterSpacing: '0.05em',
              textTransform: 'uppercase',
              cursor: canReset && !isGenerating ? 'pointer' : 'not-allowed',
              opacity: canReset && !isGenerating ? 1 : 0.5,
              fontFamily: 'inherit',
              transition: 'all 0.12s',
              whiteSpace: 'nowrap',
            }}
            onMouseEnter={(e) => {
              if (canReset && !isGenerating) {
                ;(e.currentTarget as HTMLElement).style.borderColor = 'var(--border-active)'
              }
            }}
            onMouseLeave={(e) => {
              ;(e.currentTarget as HTMLElement).style.borderColor = 'var(--border-card)'
            }}
          >
            Reset
          </button>
        )}

        {/* Review by AI — Ralph 2026-04-23. Hands the current prompt to CD
            via /api/ask-cd; CD returns a refined `## IMAGE PROMPT` that
            replaces Zone 4 (routed by the parent's handleAskCD, same tier-1/2
            path the chat panel already uses). Sits between Reset and
            Generate so the user can: tweak → review → generate. */}
        {onReviewAI && (
          <button
            onClick={onReviewAI}
            disabled={isReviewingAI || isGenerating || !prompt.trim()}
            title={
              prompt.trim()
                ? 'Ask CD to review + refine this prompt'
                : 'Write something first, then CD can review it'
            }
            style={{
              height: 34,
              padding: '0 14px',
              borderRadius: 8,
              border: '1px solid #F59E0B',
              background: 'transparent',
              color: '#F59E0B',
              fontSize: 11,
              fontWeight: 700,
              letterSpacing: '0.05em',
              textTransform: 'uppercase',
              cursor:
                isReviewingAI || isGenerating || !prompt.trim()
                  ? 'not-allowed'
                  : 'pointer',
              opacity: isReviewingAI || isGenerating || !prompt.trim() ? 0.5 : 1,
              fontFamily: 'inherit',
              transition: 'all 0.12s',
              whiteSpace: 'nowrap',
            }}
            onMouseEnter={(e) => {
              if (!isReviewingAI && !isGenerating && prompt.trim()) {
                ;(e.currentTarget as HTMLElement).style.background =
                  'rgba(245, 158, 11, 0.12)'
              }
            }}
            onMouseLeave={(e) => {
              ;(e.currentTarget as HTMLElement).style.background = 'transparent'
            }}
          >
            {isReviewingAI ? 'Reviewing…' : 'Review by AI'}
          </button>
        )}

        <button
          onClick={onGenerate}
          disabled={!canGenerateNow}
          style={{
            flex: 1,
            height: 34,
            borderRadius: 8,
            border: 'none',
            background: btnColor,
            color: '#fff',
            fontSize: 11,
            fontWeight: 700,
            cursor: !canGenerateNow ? 'not-allowed' : 'pointer',
            transition: 'all 0.12s',
            letterSpacing: '0.05em',
            textTransform: 'uppercase',
            opacity: !canGenerateNow ? 0.5 : 1,
            fontFamily: 'inherit',
          }}
          onMouseEnter={(e) => {
            if (canGenerateNow) {
              ;(e.currentTarget as HTMLElement).style.filter = 'brightness(1.15)'
            }
          }}
          onMouseLeave={(e) => {
            ;(e.currentTarget as HTMLElement).style.filter = 'none'
          }}
        >
          {generateBtnLabel}
        </button>
        {!isGenerating && (
          <span style={{ fontSize: 9, color: 'var(--text-dim)', marginLeft: 4, whiteSpace: 'nowrap' }}>
            ⌘↵
          </span>
        )}
      </div>
    </div>
  )
}

export const PromptEditor = memo(forwardRef(PromptEditorImpl))

// ============================================================================
// Helper: Pill group for ratio/res selection
// ============================================================================
interface PillGroupProps {
  label: string
  options: readonly string[]
  value: string
  onChange: (v: string) => void
}

function PillGroup({ label, options, value, onChange }: PillGroupProps) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 2,
        padding: 3,
        background: 'var(--pill-bg)',
        borderRadius: 6,
        border: '1px solid var(--pill-border)',
      }}
    >
      <span
        style={{
          fontSize: 9,
          fontWeight: 700,
          letterSpacing: '0.05em',
          textTransform: 'uppercase',
          color: 'var(--text-dim)',
          marginRight: 2,
          padding: '0 4px',
        }}
      >
        {label}
      </span>
      {options.map((opt) => {
        const active = opt === value
        return (
          <button
            key={opt}
            onClick={() => onChange(opt)}
            style={{
              padding: '4px 8px',
              borderRadius: 4,
              border: active ? '1px solid #10B981' : '1px solid transparent',
              background: active ? '#10B98120' : 'transparent',
              color: active ? '#10B981' : 'var(--text-muted)',
              fontSize: 10,
              fontWeight: 700,
              letterSpacing: '0.05em',
              cursor: 'pointer',
              transition: 'all 0.15s',
              boxShadow: active ? '0 1px 3px rgba(16,185,129,0.3)' : 'none',
              fontFamily: 'inherit',
            }}
            onMouseEnter={(e) => {
              if (!active) {
                ;(e.currentTarget as HTMLElement).style.color = 'var(--text-main)'
                ;(e.currentTarget as HTMLElement).style.background = 'var(--hover-overlay)'
              }
            }}
            onMouseLeave={(e) => {
              if (!active) {
                ;(e.currentTarget as HTMLElement).style.color = 'var(--text-muted)'
                ;(e.currentTarget as HTMLElement).style.background = 'transparent'
              }
            }}
          >
            {opt}
          </button>
        )
      })}
    </div>
  )
}

function LabeledPillGroup({
  label,
  options,
  value,
  accent,
  onChange,
}: {
  label: string
  options: ReadonlyArray<{ value: string; label: string; title?: string }>
  value: string
  accent: string
  onChange: (v: string) => void
}) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 2,
        padding: 2,
        background: 'var(--pill-bg)',
        borderRadius: 6,
        border: '1px solid var(--pill-border)',
      }}
    >
      <span
        style={{
          fontSize: 9,
          fontWeight: 700,
          letterSpacing: '0.05em',
          textTransform: 'uppercase',
          color: 'var(--text-dim)',
          padding: '0 4px',
        }}
      >
        {label}
      </span>
      {options.map((opt) => {
        const active = opt.value === value
        return (
          <button
            key={opt.value}
            type="button"
            title={opt.title}
            onClick={() => onChange(opt.value)}
            style={{
              padding: '3px 7px',
              borderRadius: 4,
              border: active ? `1px solid ${accent}` : '1px solid transparent',
              background: active ? `${accent}22` : 'transparent',
              color: active ? accent : 'var(--text-muted)',
              fontSize: 10,
              fontWeight: 700,
              letterSpacing: '0.03em',
              cursor: 'pointer',
              transition: 'all 0.15s',
              fontFamily: 'inherit',
            }}
          >
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}
