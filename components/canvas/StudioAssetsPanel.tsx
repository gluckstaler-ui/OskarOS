'use client'

// ============================================================================
// components/canvas/StudioAssetsPanel.tsx — Local session assets browser for
// Studio (/canvas). Lists every picture, SVG, video, and PDF in the session
// folder (root + /images/), lets the user upload new files, and places or
// fills images directly onto the live FigCraft canvas via `image.place` /
// `image.replace`.
// ============================================================================
import { useMemo, useRef, useState } from 'react'

export interface StudioAssetItem {
  filename: string
  path: string
  size?: string
  kind: 'image' | 'pdf' | 'video'
  description?: string
}

interface Props {
  sessionId: string
  assets: StudioAssetItem[]
  headerLeft: React.ReactNode
  headerRight: React.ReactNode
  compact?: boolean
  hasCanvasSelection: boolean
  selectedLabel?: string | null
  busyAsset?: string | null
  onPlaceOnCanvas: (asset: StudioAssetItem) => void
  onFillSelected: (asset: StudioAssetItem) => void
  onUploadFiles: (files: FileList) => Promise<void>
  onAskCDAboutAsset?: (asset: StudioAssetItem) => void
}

export function StudioAssetsPanel({
  assets,
  headerLeft,
  headerRight,
  compact = false,
  hasCanvasSelection,
  selectedLabel,
  busyAsset,
  onPlaceOnCanvas,
  onFillSelected,
  onUploadFiles,
  onAskCDAboutAsset,
}: Props) {
  const [filter, setFilter] = useState('')
  const [uploading, setUploading] = useState(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase()
    if (!q) return assets
    return assets.filter(
      (a) =>
        a.filename.toLowerCase().includes(q) ||
        (a.description || '').toLowerCase().includes(q),
    )
  }, [assets, filter])

  const handleUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    setUploading(true)
    try {
      await onUploadFiles(files)
    } finally {
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  return (
    <div
      style={{
        flex: 1,
        width: '100%',
        height: '100%',
        minWidth: 0,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: 'var(--bg-card)',
        overflow: 'hidden',
      }}
    >
      {/* Shared 56px header matching ConversationPanel */}
      <div
        style={{
          height: '56px',
          minHeight: '56px',
          borderBottom: '1px solid var(--border-card)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
          padding: compact ? '0 12px' : '0 16px',
          flexShrink: 0,
          minWidth: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
          {headerLeft}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
          {headerRight}
        </div>
      </div>

      {/* Filter + Upload bar */}
      <div
        style={{
          padding: '10px 12px',
          borderBottom: '1px solid var(--border-card)',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          flexShrink: 0,
        }}
      >
        <input
          type="text"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter session assets…"
          style={{
            flex: 1,
            minWidth: 0,
            background: 'var(--bg-app)',
            border: '1px solid var(--border-card)',
            borderRadius: 6,
            padding: '6px 9px',
            fontSize: 12,
            color: 'var(--text-main)',
            outline: 'none',
            fontFamily: 'inherit',
          }}
        />
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*,.svg,.pdf,.psd,.psb,video/*"
          style={{ display: 'none' }}
          onChange={(e) => void handleUpload(e.target.files)}
        />
        <button
          type="button"
          disabled={uploading}
          onClick={() => fileInputRef.current?.click()}
          title="Upload images or files into this session folder"
          style={{
            padding: '6px 10px',
            borderRadius: 6,
            border: '1px solid color-mix(in srgb, var(--brand-green-bright, #15B981) 45%, var(--border-card))',
            background: 'color-mix(in srgb, var(--brand-green-bright, #15B981) 12%, transparent)',
            color: 'var(--brand-green-bright, #15B981)',
            fontSize: 10,
            fontWeight: 700,
            letterSpacing: '0.05em',
            textTransform: 'uppercase',
            cursor: uploading ? 'wait' : 'pointer',
            whiteSpace: 'nowrap',
            flexShrink: 0,
            fontFamily: 'inherit',
          }}
        >
          {uploading ? 'Uploading…' : '+ Upload'}
        </button>
      </div>

      {/* Context tip */}
      <div
        style={{
          padding: '6px 12px',
          borderBottom: '1px solid var(--border-card)',
          fontSize: 10.5,
          color: 'var(--text-muted)',
          background: 'var(--bg-app)',
          flexShrink: 0,
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
        title={
          hasCanvasSelection && selectedLabel
            ? `Target layer selected: ${selectedLabel}`
            : 'Click Place to add an image to the canvas, or select a frame first to swap its fill.'
        }
      >
        {hasCanvasSelection && selectedLabel ? (
          <>
            <span style={{ color: 'var(--brand-green-bright, #15B981)' }}>●</span> Target:{' '}
            <strong style={{ color: 'var(--text-main)' }}>{selectedLabel}</strong>
          </>
        ) : (
          'Click Place to drop onto canvas, or select a layer to swap its fill.'
        )}
      </div>

      {/* Asset Grid */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          overflowX: 'hidden',
          padding: 12,
        }}
      >
        {filtered.length === 0 ? (
          <div
            style={{
              textAlign: 'center',
              color: 'var(--text-muted)',
              fontSize: 12.5,
              padding: '32px 12px',
              lineHeight: 1.6,
            }}
          >
            {assets.length === 0
              ? 'No local assets found in this session folder yet. Click + Upload to add pictures.'
              : `No assets matching "${filter}".`}
          </div>
        ) : (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: compact ? 'repeat(2, minmax(0, 1fr))' : 'repeat(3, minmax(0, 1fr))',
              gap: 10,
            }}
          >
            {filtered.map((asset) => {
              const isBusy = busyAsset === asset.filename
              const isImage = asset.kind === 'image'
              return (
                <div
                  key={asset.path}
                  style={{
                    background: 'var(--bg-app)',
                    border: '1px solid var(--border-card)',
                    borderRadius: 10,
                    overflow: 'hidden',
                    display: 'flex',
                    flexDirection: 'column',
                    minWidth: 0,
                  }}
                >
                  {/* Thumbnail */}
                  <div
                    onClick={() => {
                      if (isImage && !isBusy) onPlaceOnCanvas(asset)
                    }}
                    title={
                      isImage
                        ? `Click to place ${asset.filename} on canvas${asset.description ? `\n\n${asset.description}` : ''}`
                        : asset.filename
                    }
                    style={{
                      position: 'relative',
                      width: '100%',
                      aspectRatio: '4 / 3',
                      background: 'var(--bg-card)',
                      overflow: 'hidden',
                      cursor: isImage ? 'pointer' : 'default',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {isImage ? (
                      <img
                        src={asset.path}
                        alt={asset.filename}
                        loading="lazy"
                        style={{
                          width: '100%',
                          height: '100%',
                          objectFit: 'cover',
                          display: 'block',
                        }}
                      />
                    ) : asset.kind === 'video' ? (
                      <video
                        src={asset.path}
                        muted
                        playsInline
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                      />
                    ) : (
                      <div
                        style={{
                          fontFamily: 'var(--font-mono)',
                          fontSize: 11,
                          fontWeight: 700,
                          color: 'var(--text-muted)',
                          textTransform: 'uppercase',
                        }}
                      >
                        PDF
                      </div>
                    )}
                    {asset.size && (
                      <span
                        style={{
                          position: 'absolute',
                          right: 6,
                          bottom: 6,
                          fontSize: 9,
                          fontFamily: 'var(--font-mono)',
                          padding: '2px 5px',
                          borderRadius: 4,
                          background: 'rgba(0,0,0,0.68)',
                          color: '#fff',
                        }}
                      >
                        {asset.size}
                      </span>
                    )}
                  </div>

                  {/* Metadata + Actions */}
                  <div style={{ padding: '7px 8px', display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
                    <div
                      title={asset.filename}
                      style={{
                        fontSize: 11,
                        fontWeight: 600,
                        color: 'var(--text-main)',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {asset.filename}
                    </div>
                    {isImage ? (
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onPlaceOnCanvas(asset)}
                          style={{
                            flex: 1,
                            padding: '4px 6px',
                            borderRadius: 5,
                            border: '1px solid var(--border-card)',
                            background: 'var(--bg-card)',
                            color: 'var(--text-main)',
                            fontSize: 9.5,
                            fontWeight: 700,
                            letterSpacing: '0.04em',
                            textTransform: 'uppercase',
                            cursor: isBusy ? 'wait' : 'pointer',
                            whiteSpace: 'nowrap',
                            fontFamily: 'inherit',
                          }}
                        >
                          {isBusy ? '…' : '+ Place'}
                        </button>
                        {hasCanvasSelection && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => onFillSelected(asset)}
                            title="Replace / apply this photo as fill on the currently selected canvas layer"
                            style={{
                              flex: 1,
                              padding: '4px 6px',
                              borderRadius: 5,
                              border: 'none',
                              background: 'var(--brand-green-bright, #15B981)',
                              color: 'var(--text-on-brand, #04130d)',
                              fontSize: 9.5,
                              fontWeight: 700,
                              letterSpacing: '0.04em',
                              textTransform: 'uppercase',
                              cursor: isBusy ? 'wait' : 'pointer',
                              whiteSpace: 'nowrap',
                              fontFamily: 'inherit',
                            }}
                          >
                            Fill
                          </button>
                        )}
                      </div>
                    ) : (
                      <a
                        href={asset.path}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{
                          fontSize: 10,
                          fontWeight: 600,
                          color: 'var(--accent, #3B82F6)',
                          textDecoration: 'none',
                        }}
                      >
                        Open file ↗
                      </a>
                    )}
                    {onAskCDAboutAsset && (
                      <button
                        type="button"
                        onClick={() => onAskCDAboutAsset(asset)}
                        style={{
                          padding: '3px 6px',
                          borderRadius: 5,
                          border: '1px dashed var(--border-card)',
                          background: 'transparent',
                          color: 'var(--text-muted)',
                          fontSize: 9.5,
                          fontWeight: 600,
                          cursor: 'pointer',
                          textAlign: 'center',
                          fontFamily: 'inherit',
                        }}
                      >
                        Discuss with CD
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
