'use client'

/**
 * AssetGrid — Zone 1 of Advanced Mode
 *
 * Thumbnail grid of all session images with upload support and tag badges
 * (Ralph 2026-04-25 parity pass: brought to feature-parity with the BRIEF/STUDIO
 * AssetsPanel — uploads, tag-driven badges including HERO + USED, drag/drop.)
 *
 * - Click to select; selected image gets green border.
 * - Compose/Layout modes show role badges (Scene/Subject/etc).
 * - HERO badge top-left for tag === 'HERO'.
 * - USED pill bottom-right when image is referenced in any vibe HTML
 *   (image.usedIn.length > 0) OR tag === 'USED'.
 * - Upload tile + drop zone at the top.
 */

import { PSD_BLUE, PSD_INK, libraryName, pictureLayers } from '@/lib/psd-name'
import { Fragment, memo, useRef, useState, useMemo } from 'react'
import type { LayerState, SourceImage } from '@/lib/types'
import { PdfTilePreview } from '@/components/PdfTilePreview'

type CurationFilter = 'STAR' | 'B-ROLL' | 'TRASH' | 'HERO' | 'USED'

export interface AssetGridProps {
  sourceImages: SourceImage[]
  selectedImageId?: string | null
  onSelect: (image: SourceImage) => void
  /** Role badge map: image id → { label, color }. Empty outside compose/layout. */
  roleBadgeMap?: Record<string, { label: string; color: string }>
  /** WP-11A: Fired when user clicks delete on a tile. Parent handles guard + API. */
  onDelete?: (image: SourceImage) => void
  /** WP-11B: Fired when user clicks "Replace everywhere" on a tile. */
  onReplaceAll?: (image: SourceImage) => void
  /** Ralph 2026-04-25: Upload from inside Image mode — same affordance as
   *  the BRIEF/STUDIO AssetsPanel. Receives the chosen File; parent adds it
   *  to sourceImages + IMAGES.md the same way upload-from-Studio does. */
  onUpload?: (file: File) => void
  /** Beside the count: EDIT's way back to the layers. */
  headerRight?: React.ReactNode
}

function AssetGridImpl({ sourceImages, selectedImageId, onSelect, roleBadgeMap = {}, onDelete, onReplaceAll, onUpload, headerRight }: AssetGridProps) {
  const cleanName = (filename: string) => filename.replace(/^\d+-/, '')
  // a layered picture's flat file is rewritten in place when a layer changes: its tile asks again when the state changes
  const layerStamp = (ls: LayerState[]) => { let h = 5381; for (const c of JSON.stringify(ls)) h = ((h << 5) + h + c.charCodeAt(0)) >>> 0; return h.toString(36) }
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Curation-tag filter (Ralph 2026-05-05). Each chip is a toggle; multiple
  // chips ON = OR (show anything matching any active chip). All chips OFF
  // (default) = show everything EXCEPT TRASH (trashed assets hidden by
  // default — flip the TRASH chip on to see them).
  const [activeFilters, setActiveFilters] = useState<Set<CurationFilter>>(() => new Set())
  // G (17 Dec 2026): layered pictures whose layers are open under their tile
  const [openLayers, setOpenLayers] = useState<Set<string>>(() => new Set())

  const toggleFilter = (f: CurationFilter) => {
    setActiveFilters((prev) => {
      const next = new Set(prev)
      if (next.has(f)) next.delete(f)
      else next.add(f)
      return next
    })
  }

  const filteredImages = useMemo(() => {
    if (activeFilters.size === 0) {
      // Default: hide TRASH-tagged images.
      return sourceImages.filter((img) => img.tag !== 'TRASH')
    }
    // Filter chips OR semantics. Per-chip predicates:
    //   STAR / B-ROLL / TRASH → match img.tag exactly (user-curation)
    //   HERO  → img.tag === 'HERO' (auto-derived placement)
    //   USED  → referenced in any vibe HTML OR explicitly tag === 'USED'
    return sourceImages.filter((img) => {
      for (const f of activeFilters) {
        if (f === 'USED') {
          if ((img.usedIn && img.usedIn.length > 0) || img.tag === 'USED') return true
        } else if (img.tag === f) {
          return true
        }
      }
      return false
    })
  }, [sourceImages, activeFilters])

  const handleDrop = (e: React.DragEvent) => {
    if (!onUpload) return
    e.preventDefault()
    Array.from(e.dataTransfer.files).forEach((f) => {
      // Accept by mime OR extension — Finder/OS drops sometimes leave
      // file.type empty for SVGs, which would silently reject them
      // despite the picker showing image/*. Ralph 2026-05-30.
      // 2026-05-31: PDFs join the accept set — icon-tile render downstream.
      const isImage = f.type.startsWith('image/') || /\.(svg|psd|psb)$/i.test(f.name)
      const isPdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name)
      // 2026-10-23: videos (source clips for the VIDEO tab's edit/extend).
      const isVideo = f.type.startsWith('video/') || /\.(mp4|mov|webm)$/i.test(f.name)
      if (isImage || isPdf || isVideo) onUpload(f)
    })
  }

  return (
    <div
      style={{
        // Fill parent bento-card; no self-positioning (parent owns layout)
        flex: 1,
        width: '100%',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        minHeight: 0,
      }}
    >
      {/* Header — matches BRIEF AssetsPanel header */}
      <div
        style={{
          height: 56,
          minHeight: 56,
          borderBottom: '1px solid var(--border-card)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 20px',
          flexShrink: 0,
        }}
      >
        <span
          style={{
            fontSize: 12,
            fontWeight: 700,
            textTransform: 'uppercase',
            letterSpacing: '0.05em',
            color: 'var(--text-main)',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="var(--accent, #3B82F6)"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M20 7h-3a2 2 0 0 1-2-2V2"></path>
            <path d="M9 18a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h7l4 4v10a2 2 0 0 1-2 2Z"></path>
            <path d="M3 7.6v12.8A1.6 1.6 0 0 0 4.6 22h9.8"></path>
          </svg>
          Assets
        </span>
        <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span
          style={{
            fontSize: 10,
            fontFamily: 'var(--font-mono)',
            color: 'var(--text-muted)',
            padding: '4px 8px',
            borderRadius: 9999,
            backgroundColor: 'var(--bg-app)',
            border: '1px solid var(--border-card)',
          }}
        >
          {filteredImages.length}{filteredImages.length !== sourceImages.length ? ` / ${sourceImages.length}` : ''} items
        </span>
        {headerRight}
        </span>
      </div>

      {/* Curation-tag filter row (Ralph 2026-05-05). Three toggleable chips:
          STAR / B-ROLL / TRASH. Default (no chips active) hides TRASH. */}
      <div
        style={{
          padding: '8px 12px 0',
          display: 'flex',
          alignItems: 'center',
          gap: 6,
        }}
      >
        <span
          style={{
            fontSize: 9,
            fontWeight: 700,
            letterSpacing: '0.08em',
            textTransform: 'uppercase',
            color: 'var(--text-dim)',
            marginRight: 4,
          }}
        >
          Filter
        </span>
        <FilterChip
          label="STAR"
          isStar
          active={activeFilters.has('STAR')}
          color="#facc15"
          onClick={() => toggleFilter('STAR')}
        />
        <FilterChip
          label="B-ROLL"
          active={activeFilters.has('B-ROLL')}
          color="#6b7280"
          onClick={() => toggleFilter('B-ROLL')}
        />
        <FilterChip
          label="TRASH"
          active={activeFilters.has('TRASH')}
          color="#ef4444"
          onClick={() => toggleFilter('TRASH')}
        />
        {/* Auto-derived placement filters (Ralph 2026-05-06). HERO matches
            tag === 'HERO'; USED matches any image referenced in a vibe HTML
            OR explicitly tag === 'USED'. */}
        <FilterChip
          label="HERO"
          active={activeFilters.has('HERO')}
          color="#fbbf24"
          onClick={() => toggleFilter('HERO')}
        />
        <FilterChip
          label="USED"
          active={activeFilters.has('USED')}
          color="#34d399"
          onClick={() => toggleFilter('USED')}
        />
        {activeFilters.size > 0 && (
          <button
            onClick={() => setActiveFilters(new Set())}
            style={{
              marginLeft: 'auto',
              fontSize: 9,
              padding: '3px 7px',
              borderRadius: 3,
              border: '1px solid var(--border-card)',
              background: 'transparent',
              color: 'var(--text-muted)',
              fontFamily: 'inherit',
              cursor: 'pointer',
              textTransform: 'uppercase',
              letterSpacing: '0.06em',
            }}
            title="Clear filter (reverts to default — hide TRASH only)"
          >
            Clear
          </button>
        )}
      </div>

      <div
        style={{
          padding: '10px 10px 5px',
          fontSize: 9,
          fontWeight: 600,
          letterSpacing: '0.1em',
          textTransform: 'uppercase',
          color: 'var(--text-dim)',
        }}
      >
        Image Library ({filteredImages.length}{filteredImages.length !== sourceImages.length ? ` of ${sourceImages.length}` : ''})
      </div>

      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '12px 16px 16px',
          display: 'grid',
          // Responsive: match BRIEF AssetsPanel behavior
          gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))',
          gap: 12,
          alignContent: 'start',
        }}
        className="adv-asset-grid"
        onDrop={handleDrop}
        onDragOver={(e) => e.preventDefault()}
      >
        {/* Upload tile — same affordance as BRIEF/STUDIO AssetsPanel.
            Click to file-pick OR drag-drop anywhere on the grid container. */}
        {onUpload && (
          <div
            onClick={() => fileInputRef.current?.click()}
            style={{
              aspectRatio: '1',
              borderRadius: 12,
              border: '2px dashed var(--border-card)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 4,
              color: 'var(--text-muted)',
              cursor: 'pointer',
              backgroundColor: 'var(--bg-app)',
              transition: 'border-color 0.12s, color 0.12s',
            }}
            onMouseEnter={(e) => {
              ;(e.currentTarget as HTMLElement).style.borderColor = 'var(--border-active)'
              ;(e.currentTarget as HTMLElement).style.color = 'var(--text-main)'
            }}
            onMouseLeave={(e) => {
              ;(e.currentTarget as HTMLElement).style.borderColor = 'var(--border-card)'
              ;(e.currentTarget as HTMLElement).style.color = 'var(--text-muted)'
            }}
            title="Upload image (or drag-drop into the panel)"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
              <polyline points="17 8 12 3 7 8"/>
              <line x1="12" y1="3" x2="12" y2="15"/>
            </svg>
            <span style={{ fontSize: 9, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Add</span>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,image/svg+xml,.svg,application/pdf,.pdf,video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm,.psd,.psb"
              multiple
              onChange={(e) => {
                Array.from(e.target.files || []).forEach((f) => onUpload(f))
                e.target.value = ''
              }}
              style={{ display: 'none' }}
            />
          </div>
        )}

        {sourceImages.length === 0 && !onUpload && (
          <div
            style={{
              gridColumn: '1 / -1',
              padding: '24px 12px',
              fontSize: 11,
              color: 'var(--text-dim)',
              textAlign: 'center',
              lineHeight: 1.6,
            }}
          >
            No images yet.
          </div>
        )}

        {sourceImages.length > 0 && filteredImages.length === 0 && (
          <div
            style={{
              gridColumn: '1 / -1',
              padding: '24px 12px',
              fontSize: 11,
              color: 'var(--text-dim)',
              textAlign: 'center',
              lineHeight: 1.6,
            }}
          >
            No images match the active filter.
            <br />
            <button
              onClick={() => setActiveFilters(new Set())}
              style={{
                marginTop: 8,
                fontSize: 10,
                padding: '4px 10px',
                borderRadius: 4,
                border: '1px solid var(--border-card)',
                background: 'transparent',
                color: 'var(--text-muted)',
                fontFamily: 'inherit',
                cursor: 'pointer',
              }}
            >
              Clear filter
            </button>
          </div>
        )}

        {filteredImages.map((img) => {
          const isSelected = img.id === selectedImageId
          const badge = roleBadgeMap[img.id]
          const borderColor = badge ? badge.color : isSelected ? '#10B981' : 'transparent'
          const showBorder = isSelected || !!badge
          // Tag-system badges (Ralph 2026-04-25 parity with BRIEF/STUDIO):
          // HERO badge top-left, USED pill bottom-right. HERO + USED coexist.
          // The role badge (Scene/Subject) takes precedence over HERO in the
          // top-left slot during compose/layout — that's a workflow signal,
          // semantic hierarchy stays consistent.
          const isHero = !badge && img.tag === 'HERO'
          const isUsed =
            (img.usedIn && img.usedIn.length > 0) || img.tag === 'USED'
          const otherTag = img.tag && img.tag !== 'HERO' && img.tag !== 'USED'
            ? img.tag
            : null
          // SVG-aware tile chrome (Ralph 2026-05-31). cover-crop hides wide
          // logos, viewBox-only SVGs sometimes collapse to 0×0 in <img
          // width:100%/height:100%>, and monochrome vector logos disappear
          // against the card background. contain + checker backdrop fixes all
          // three. Matches the BRIEF/STUDIO BentoTile logic in AssetsPanel.
          const isSvg = /\.svg($|\?)/i.test(img.path || img.filename || '')
          const hasAlphaBg = isSvg || img.nb3?.background === 'transparent'
          const nb3Badges: Array<{ label: string; color: string }> = []
          // a layered picture is a Photoshop file: marked PSD with its count (a button, below), under its .psd name
          const tileLayers: LayerState[] = pictureLayers(img)
          const layersOpen = openLayers.has(img.id)
          if (img.nb3?.svgFile || isSvg) {
            nb3Badges.push({ label: 'SVG', color: '#8B5CF6' })
          }
          if (img.nb3?.background === 'transparent') {
            nb3Badges.push({ label: 'RGBA', color: '#10B981' })
          }
          // PDFs render via PdfTilePreview — browsers can't display PDFs in <img>.
          const isPdf = /\.pdf($|\?)/i.test(img.path || img.filename || '')
          // Videos (VIDEO tab, 2026-10-23): a muted <video> showing a frame at
          // 0.5 s (#t fragment) instead of <img>, plus a VIDEO badge.
          const isVideo = /\.(mp4|webm|mov)($|\?)/i.test(img.path || img.filename || '')

          return (
            <Fragment key={img.id}>
            <div
              onClick={() => onSelect(img)}
              style={{ cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: 2 }}
            >
              <div
                style={{
                  width: '100%',
                  aspectRatio: '1',
                  borderRadius: 12,
                  position: 'relative',
                  // WP-13C: 2px border to match BRIEF/STUDIO tile style.
                  // Role/selection state is still conveyed via border color + outer glow.
                  border: `2px solid ${borderColor || 'transparent'}`,
                  boxShadow: showBorder
                    ? `0 0 0 3px ${borderColor}40, 0 0 12px ${borderColor}66`
                    : 'none',
                  overflow: 'hidden',
                  transition: 'all 0.12s',
                  // SVG & transparent RGBA tiles get a checker backdrop so cutouts/vectors stay visible.
                  backgroundColor: hasAlphaBg ? '#f5f5f5' : 'var(--bg-card-hover)',
                  ...(hasAlphaBg ? {
                    backgroundImage:
                      'linear-gradient(45deg, rgba(0,0,0,0.06) 25%, transparent 25%),' +
                      'linear-gradient(-45deg, rgba(0,0,0,0.06) 25%, transparent 25%),' +
                      'linear-gradient(45deg, transparent 75%, rgba(0,0,0,0.06) 75%),' +
                      'linear-gradient(-45deg, transparent 75%, rgba(0,0,0,0.06) 75%)',
                    backgroundSize: '12px 12px',
                    backgroundPosition: '0 0, 0 6px, 6px -6px, -6px 0px',
                  } : null),
                }}
                onMouseEnter={(e) => {
                  if (!showBorder) (e.currentTarget as HTMLElement).style.borderColor = 'var(--border-active)'
                }}
                onMouseLeave={(e) => {
                  if (!showBorder) (e.currentTarget as HTMLElement).style.borderColor = 'transparent'
                }}
              >
                {/* WP-13C: <img> + object-fit: cover — matches AssetsPanel's
                    BRIEF/STUDIO tile rendering (was background-image before).
                    Ralph 2026-05-12: loading="lazy" + decoding="async" so the
                    full-res JPGs only fetch + decode when their tile is near
                    the viewport. AssetGrid commonly renders 30-100 tiles;
                    without these the browser kicks off N parallel fetches +
                    main-thread decodes on first paint, then again on every
                    scroll that brings new tiles into view. */}
                {isPdf && <PdfTilePreview filename={img.filename} src={img.path} size="large" />}
                {isVideo && (
                  <>
                    <video
                      src={`${img.path}#t=0.5`}
                      muted
                      playsInline
                      preload="metadata"
                      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                    />
                    <div
                      style={{
                        position: 'absolute',
                        bottom: 4,
                        left: 4,
                        padding: '2px 5px',
                        borderRadius: 3,
                        background: 'rgba(0,0,0,0.65)',
                        color: '#fff',
                        fontSize: 8,
                        fontWeight: 700,
                        letterSpacing: '0.05em',
                      }}
                    >
                      ▶ VIDEO
                    </div>
                  </>
                )}
                {!isPdf && !isVideo && <img
                  src={tileLayers.length ? `${img.path}${img.path.includes('?') ? '&' : '?'}v=${layerStamp(tileLayers)}` : img.path}
                  alt={img.filename}
                  loading="lazy"
                  decoding="async"
                  style={{
                    position: 'absolute',
                    inset: 0,
                    width: '100%',
                    height: '100%',
                    // SVGs: contain (no crop, preserves aspect). Raster: cover.
                    objectFit: isSvg ? 'contain' : 'cover',
                    padding: isSvg ? 8 : 0,
                    boxSizing: 'border-box',
                    display: 'block',
                  }}
                  draggable={false}
                />}
                {/* Role badge (compose/layout) — takes the top-left slot. */}
                {badge && (
                  <div
                    style={{
                      position: 'absolute',
                      top: 3,
                      left: 3,
                      height: 14,
                      padding: '0 4px',
                      borderRadius: 3,
                      fontSize: 7,
                      fontWeight: 700,
                      color: '#fff',
                      display: 'flex',
                      alignItems: 'center',
                      textTransform: 'uppercase',
                      background: badge.color,
                    }}
                  >
                    {badge.label}
                  </div>
                )}
                {/* HERO pill — top-left when no role badge is occupying the slot. */}
                {isHero && (
                  <div
                    style={{
                      position: 'absolute',
                      top: 3,
                      left: 3,
                      height: 14,
                      padding: '0 4px',
                      borderRadius: 3,
                      fontSize: 7,
                      fontWeight: 700,
                      color: '#fff',
                      backgroundColor: '#10B981',
                      display: 'flex',
                      alignItems: 'center',
                      textTransform: 'uppercase',
                      letterSpacing: '0.05em',
                    }}
                  >
                    HERO
                  </div>
                )}
                {/* USED pill — BOTTOM-RIGHT to match BRIEF/STUDIO. Coexists
                    with HERO (top-left) and the role badge (top-left during
                    compose/layout). */}
                {isUsed && (
                  <div
                    style={{
                      position: 'absolute',
                      bottom: 3,
                      right: 3,
                      height: 14,
                      padding: '0 4px',
                      borderRadius: 3,
                      fontSize: 7,
                      fontWeight: 700,
                      color: '#fff',
                      backgroundColor: '#10B981',
                      display: 'flex',
                      alignItems: 'center',
                      textTransform: 'uppercase',
                      letterSpacing: '0.05em',
                    }}
                  >
                    USED
                  </div>
                )}
                {/* Other non-HERO non-USED tags (STAR, B-ROLL, TRASH, READY, REDO).
                    Bottom-right, same slot as USED — they're mutually exclusive
                    with USED for a given image so there's no overlap.
                    STAR is rendered as a gold star glyph (no pill chrome) to
                    pop visually against pill-style chips. (Ralph 2026-05-05.) */}
                {!isUsed && otherTag === 'STAR' && (
                  <div
                    style={{
                      position: 'absolute',
                      bottom: 2,
                      right: 2,
                      width: 16,
                      height: 16,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.5))',
                    }}
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="#FACC15" stroke="#FACC15" strokeWidth="1.5" strokeLinejoin="round">
                      <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon>
                    </svg>
                  </div>
                )}
                {!isUsed && otherTag && otherTag !== 'STAR' && (
                  <div
                    style={{
                      position: 'absolute',
                      bottom: 3,
                      right: 3,
                      height: 14,
                      padding: '0 4px',
                      borderRadius: 3,
                      fontSize: 7,
                      fontWeight: 700,
                      color: '#fff',
                      backgroundColor:
                        otherTag === 'TRASH' || otherTag === 'REDO' ? '#EF4444' :
                        otherTag === 'READY' ? '#10B981' : '#6B7280',
                      display: 'flex',
                      alignItems: 'center',
                      textTransform: 'uppercase',
                      letterSpacing: '0.05em',
                    }}
                  >
                    {otherTag}
                  </div>
                )}
                {/* NB3 format badges (PSD / SVG / RGBA) — bottom-left, tucked neatly
                    opposite USED/STAR. Hidden when hover shows Replace button. */}
                {!isVideo && nb3Badges.length > 0 && (
                  <div
                    className="adv-asset-nb3-badges"
                    style={{
                      position: 'absolute',
                      bottom: 3,
                      left: 3,
                      display: 'flex',
                      gap: 3,
                      pointerEvents: 'none',
                    }}
                  >
                    {nb3Badges.slice(0, 2).map((b) => (
                      <span
                        key={b.label}
                        style={{
                          height: 14,
                          padding: '0 4px',
                          borderRadius: 3,
                          fontSize: 7,
                          fontWeight: 800,
                          fontFamily: 'var(--font-mono, monospace)',
                          color: '#fff',
                          backgroundColor: b.color,
                          display: 'inline-flex',
                          alignItems: 'center',
                          letterSpacing: '0.04em',
                          boxShadow: '0 1px 2px rgba(0,0,0,0.35)',
                        }}
                      >
                        {b.label}
                      </span>
                    ))}
                  </div>
                )}
                {/* G: the layer count — a click opens the named layers under the tile */}
                {tileLayers.length > 0 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      setOpenLayers((o) => { const n = new Set(o); if (n.has(img.id)) n.delete(img.id); else n.add(img.id); return n })
                    }}
                    title={layersOpen ? 'Close the layers' : `Photoshop file with ${tileLayers.length} layer${tileLayers.length > 1 ? 's' : ''}: open them here`}
                    aria-label={`${tileLayers.length} layers`}
                    style={{
                      position: 'absolute', top: 3, left: 3, height: 16, padding: '0 5px', borderRadius: 4,
                      border: 'none', background: PSD_BLUE, color: PSD_INK,
                      fontSize: 9, fontWeight: 800, fontFamily: 'var(--font-mono, monospace)', cursor: 'pointer',
                      display: 'inline-flex', alignItems: 'center', gap: 2, lineHeight: 1,
                    }}
                  >
                    PSD · {tileLayers.length} {layersOpen ? '▾' : '▸'}
                  </button>
                )}
                {/* WP-11A: Delete button — visible on hover via CSS class */}
                {onDelete && (
                  <button
                    className="adv-asset-delete-btn"
                    onClick={(e) => {
                      e.stopPropagation()
                      onDelete(img)
                    }}
                    title="Delete image"
                    style={{
                      position: 'absolute',
                      top: 3,
                      right: 3,
                      width: 18,
                      height: 18,
                      borderRadius: 4,
                      border: '1px solid rgba(239,68,68,0.3)',
                      background: 'rgba(0,0,0,0.6)',
                      color: '#f87171',
                      fontSize: 10,
                      fontWeight: 700,
                      cursor: 'pointer',
                      display: 'none', // shown on hover via CSS
                      alignItems: 'center',
                      justifyContent: 'center',
                      padding: 0,
                      lineHeight: 1,
                      fontFamily: 'inherit',
                    }}
                  >
                    ✕
                  </button>
                )}
                {/* WP-11B: Replace everywhere — visible on hover. Bottom-LEFT
                    so it doesn't collide with the bottom-right tag slot
                    (USED / B-ROLL / TRASH / READY / REDO). It's an action,
                    not a tag — the visual treatment differs (blue border,
                    "Replace" verb label). (Ralph 2026-04-25.) */}
                {onReplaceAll && (
                  <button
                    className="adv-asset-replace-btn"
                    onClick={(e) => {
                      e.stopPropagation()
                      onReplaceAll(img)
                    }}
                    title="Replace everywhere with another image"
                    style={{
                      position: 'absolute',
                      bottom: 3,
                      left: 3,
                      height: 16,
                      padding: '0 5px',
                      borderRadius: 3,
                      border: '1px solid rgba(59,130,246,0.3)',
                      background: 'rgba(0,0,0,0.6)',
                      color: '#60a5fa',
                      fontSize: 7,
                      fontWeight: 700,
                      cursor: 'pointer',
                      display: 'none', // shown on hover via CSS
                      alignItems: 'center',
                      justifyContent: 'center',
                      textTransform: 'uppercase',
                      letterSpacing: '0.05em',
                      fontFamily: 'inherit',
                    }}
                  >
                    Replace
                  </button>
                )}
              </div>
              <div
                style={{
                  fontSize: 8,
                  color: showBorder ? borderColor : 'var(--text-dim)',
                  textAlign: 'center',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
                title={libraryName(img)}
              >
                {cleanName(libraryName(img))}
              </div>
            </div>
            {layersOpen && (
              <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 6, overflowX: 'auto', overflowY: 'hidden', minHeight: 92, padding: '4px 2px 6px', borderLeft: `2px solid ${PSD_BLUE}`, paddingLeft: 8 }}>{/* a scrolling grid cell takes no height of its own: minHeight */}
                {[...tileLayers.keys()].reverse().map((i) => {
                  const l = tileLayers[i]
                  const base = img.path.slice(0, Math.max(0, img.path.indexOf(img.filename)))
                  const layerImg: SourceImage = {
                    id: `${img.id}::${l.file}`, filename: l.file, path: `${base}${l.file}`,
                    uploadedAt: img.uploadedAt, origin: img.origin, parentImage: img.filename, isGenerated: img.isGenerated,
                    nb3: { background: i === 0 ? undefined : 'transparent' },
                  }
                  const sel = layerImg.id === selectedImageId
                  return (
                    <div key={layerImg.id} onClick={() => onSelect(layerImg)} title={`${l.name} — a layer of ${img.filename}: click to use it like any picture`}
                      style={{ width: 64, flexShrink: 0, cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <div style={{ width: 64, height: 64, borderRadius: 8, overflow: 'hidden', border: `2px solid ${sel ? '#10B981' : 'transparent'}`, backgroundColor: '#e5e7eb', backgroundImage: 'linear-gradient(45deg, rgba(15,23,42,0.14) 25%, transparent 25%),linear-gradient(-45deg, rgba(15,23,42,0.14) 25%, transparent 25%),linear-gradient(45deg, transparent 75%, rgba(15,23,42,0.14) 75%),linear-gradient(-45deg, transparent 75%, rgba(15,23,42,0.14) 75%)', backgroundSize: '8px 8px', backgroundPosition: '0 0, 0 4px, 4px -4px, -4px 0px' }}>
                        <img src={layerImg.path} alt={l.name} loading="lazy" style={{ width: '100%', height: '100%', objectFit: i === 0 ? 'cover' : 'contain', display: 'block', opacity: l.hidden ? 0.4 : 1 }} />
                      </div>
                      <span style={{ fontSize: 8, color: sel ? '#10B981' : 'var(--text-dim)', textAlign: 'center', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{l.name}</span>
                    </div>
                  )
                })}
              </div>
            )}
            </Fragment>
          )
        })}
      </div>

      <style jsx>{`
        .adv-asset-grid::-webkit-scrollbar {
          width: 3px;
        }
        .adv-asset-grid::-webkit-scrollbar-thumb {
          background: var(--border-card);
          border-radius: 2px;
        }
        .adv-asset-grid > div:hover .adv-asset-delete-btn {
          display: flex !important;
        }
        .adv-asset-grid > div:hover .adv-asset-replace-btn {
          display: flex !important;
        }
        .adv-asset-grid > div:hover .adv-asset-nb3-badges {
          display: none !important;
        }
      `}</style>
    </div>
  )
}

// ── FilterChip ──────────────────────────────────────────────────────────────
// Toggle chip for the curation-tag filter row. Active state uses the chip's
// brand color; inactive state uses muted neutral. (Ralph 2026-05-05.)
// Feather-style star icon path (5-point, classic Feather Icons geometry).
// Used for the STAR filter chip + the View-tab assign button. Render with
// fill=color for "active/marked", or fill="none" for outline-only.
const FEATHER_STAR_POINTS = '12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2'

function FilterChip({
  label,
  isStar,
  active,
  color,
  onClick,
}: {
  label: string
  /** When true, render the Feather star icon instead of the label text. */
  isStar?: boolean
  active: boolean
  color: string
  onClick: () => void
}) {
  return (
    <button
      onClick={onClick}
      style={{
        fontFamily: 'JetBrains Mono, var(--font-mono), monospace',
        fontSize: 9,
        fontWeight: 700,
        padding: isStar ? '3px 6px' : '3px 7px',
        borderRadius: 3,
        border: `1px solid ${active ? color : 'var(--border-card)'}`,
        background: active ? `${color}26` : 'transparent',
        color: active ? color : 'var(--text-muted)',
        textTransform: 'uppercase',
        letterSpacing: '0.08em',
        cursor: 'pointer',
        transition: 'all 0.12s',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        height: 20,
      }}
      onMouseEnter={(e) => {
        if (!active) {
          ;(e.currentTarget as HTMLElement).style.color = 'var(--text-main)'
          ;(e.currentTarget as HTMLElement).style.borderColor = 'var(--text-muted)'
        }
      }}
      onMouseLeave={(e) => {
        if (!active) {
          ;(e.currentTarget as HTMLElement).style.color = 'var(--text-muted)'
          ;(e.currentTarget as HTMLElement).style.borderColor = 'var(--border-card)'
        }
      }}
      title={
        label === 'STAR' ? 'Show only starred (great pictures)'
        : label === 'B-ROLL' ? 'Show only B-roll (variants / secondary)'
        : label === 'TRASH' ? 'Show only TRASH (hidden by default)'
        : label === 'HERO' ? 'Show only HERO-placed images'
        : label === 'USED' ? 'Show only images referenced in a vibe'
        : `Filter by ${label}`
      }
    >
      {isStar ? (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="11"
          height="11"
          viewBox="0 0 24 24"
          fill={active ? color : 'none'}
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <polygon points={FEATHER_STAR_POINTS}></polygon>
        </svg>
      ) : (
        label
      )}
    </button>
  )
}

export const AssetGrid = memo(AssetGridImpl)
