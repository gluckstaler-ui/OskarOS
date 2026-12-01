'use client'

// ============================================================================
// CanvasHost — the canvas page: the Studio tab, repurposed (Ralph, 29 Nov, D9).
//
// Full Session ↔ Figma interplay:
//   1. Document Switcher in TopBar: switch in-place between Material 3 Design
//      System (`figma/design-system.figcraft`) and every session vibe via
//      `figcraft:open` (zero WASM reload!).
//   2. One-click Vibe → Material 3 Design System generation (`POST /api/canvas/design-system`).
//   3. Live Chat ↔ Canvas awareness: SSE stream (`/api/events`), live selection /
//      page / comment capture (`window.figcraft.docInspect` + `node.get` +
//      `comment.list`) attached to `/api/ask-cd`, plus live `canvas_open` /
//      `canvas_reload` / `design_system_ready` / `canvas_synced` handling.
//   4. Two explicit exit/sync actions in TopBar:
//      • Vibe mode → `BUILD HTML` (Ralph's name, 29 Nov: auto-save → dev.compare → WebDev builds the page)
//      • Design System mode → `✦ PUBLISH SYSTEM` (auto-save → tokens.css +
//        DESIGN-SYSTEM.md + drifted-pages report)
// ============================================================================
import { useCallback, useEffect, useRef, useState } from 'react'
import { TopBar } from '@/components/TopBar'
import { StudioLogo } from '@/components/studio/StudioLogo'
import { StudioTabs } from '@/components/studio/StudioTabs'
import { ConversationPanel } from '@/components/ConversationPanel'
import { ChatToggleGroup } from '@/components/advanced/ImageChatPanel'
import { CanvasDocSwitcher } from '@/components/canvas/CanvasDocSwitcher'
import { StudioAssetsPanel, type StudioAssetItem } from '@/components/canvas/StudioAssetsPanel'
import { uploadChatImages } from '@/lib/chat-image-upload'
import { subscribeApiEvents } from '@/lib/api-events-bus'
import { postMeasured } from '@/lib/canvas/measure-client'
import { MeasureRequests } from '@/components/canvas/MeasureRequests'
import { parseConversationLog } from '@/lib/session-conversation'
import { bareModelId, DEFAULT_BRAIN, switchFromConfig, type ModelSwitch } from '@/lib/models'
import type { BuildCardRow, ConversationMessage, LayoutMode } from '@/lib/types'
import type {
  CanvasCommentSummary,
  CanvasLiveContext,
  CanvasSelectedNodeSummary,
  CanvasSessionStatus,
} from '@/lib/canvas/m3-types'

interface Props {
  sessionId: string
  /** Either a vibe page path (`vibe-2-majlis-landing.html`) or `'design-system'`. */
  page: string
  initialDoc?: 'vibe' | 'design-system'
  /** Optional vibe page to auto-generate the Material 3 Design System from on open. */
  generateFrom?: string
}

type Status = { kind: 'starting' | 'walking' | 'opening' | 'ready' | 'stopped' | 'failed'; text?: string }

interface NoticeBanner {
  text: string
  action?: { label: string; onClick: () => void }
}

const RECOVERY_KEY = 'figcraft.recovery'

declare global {
  interface Window {
    figcraft?: {
      execute: (cmd: string, params: unknown) => Promise<unknown>
      docInspect?: (params?: unknown) => Promise<unknown>
      uiInspect?: (params?: unknown) => Promise<unknown>
      askLocalFonts?: () => Promise<number>
      setHostCatalog?: (catalog: HostCatalogPayload) => void
    }
    showSaveFilePicker?: (opts?: {
      suggestedName?: string
      types?: Array<{ description?: string; accept: Record<string, string[]> }>
    }) => Promise<{ createWritable: () => Promise<{ write: (data: Blob | Uint8Array) => Promise<void>; close: () => Promise<void> }> }>
    __oskarCanvasStarted?: boolean
  }
}

interface HostCatalogPayload {
  session_name: string
  pages: Array<{
    id: string
    name: string
    folder: string
    status: string
    kind: string
    active: boolean
    updated_at: number
    thumb_b64: string
  }>
  libraries: Array<{
    id: string
    name: string
    path: string
    subtitle: string
    active: boolean
    published: boolean
    updated_at: number
    thumb_b64: string
  }>
}

interface SaveAsModalState {
  filename: string
  destination: 'session' | 'download'
  format: 'figcraft' | 'fig'
  publishAsLibrary: boolean
  saving: boolean
  error: string | null
}

/** A file of `<session>/figma/` through /api/canvas/file, read from disk each time (2026-12-01: on
 *  awesome-ux.ch the static URL of a working copy walked a second earlier answered 404 — Next serves only
 *  the public/ files that existed when it started — and the editor opened the 404 page as the file). */
const figmaFileUrl = (sessionId: string, name: string) =>
  `/api/canvas/file?sessionId=${encodeURIComponent(sessionId)}&name=${encodeURIComponent(name)}&t=${Date.now()}`

const b64 = (buf: ArrayBuffer) => {
  let s = ''
  const bytes = new Uint8Array(buf)
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

const b64ToBytes = (str: string): Uint8Array => {
  const bin = atob(str)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

const unwrapExec = (res: unknown): Record<string, unknown> => {
  if (!res || typeof res !== 'object') return {}
  const r = res as Record<string, unknown>
  if ('result' in r && r.result && typeof r.result === 'object') return r.result as Record<string, unknown>
  return r
}

export function CanvasHost({ sessionId, page: initialPage, initialDoc = 'vibe', generateFrom }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)

  const [activeDoc, setActiveDoc] = useState<'vibe' | 'design-system'>(initialDoc)
  const [activePage, setActivePage] = useState<string>(initialPage)
  const activeDocRef = useRef<'vibe' | 'design-system'>(initialDoc)
  const activePageRef = useRef<string>(initialPage)
  const workingNameRef = useRef<string>(
    initialDoc === 'design-system'
      ? 'design-system.figcraft'
      : initialPage.replace(/^.*\//, '').replace(/\.html?$/i, '') + '.figcraft',
  )
  const loadedFontsRef = useRef<Set<string>>(new Set())
  const thumbCacheRef = useRef<Map<string, string>>(new Map())
  const editorReadyRef = useRef(false)

  const [status, setStatus] = useState<Status>({ kind: 'starting' })
  // Dead air kills trust: a first open WALKS the page (media-heavy pages take
  // minutes, once — vibe-8 measured 2:09 for a 48 MB copy; the second open is
  // 0.3 s). The overlay carries a running clock + the once-only explanation,
  // so a long walk reads as work, not as a hang. (CD, 29 Nov)
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    if (status.kind === 'ready' || status.kind === 'failed' || status.kind === 'stopped') { setElapsed(0); return }
    const t0 = Date.now()
    const iv = setInterval(() => setElapsed(Math.floor((Date.now() - t0) / 1000)), 1000)
    return () => clearInterval(iv)
  }, [status.kind])
  const [notice, setNotice] = useState<NoticeBanner | null>(null)
  const [fontGate, setFontGate] = useState<{ families: string[]; done: () => void } | null>(null)
  const [dirty, setDirty] = useState(false)
  const dirtyRef = useRef(false)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [canvasStatus, setCanvasStatus] = useState<CanvasSessionStatus | null>(null)
  const canvasStatusRef = useRef<CanvasSessionStatus | null>(null)
  canvasStatusRef.current = canvasStatus
  const [contextBadge, setContextBadge] = useState<string | null>(null)
  const [saveAsModal, setSaveAsModal] = useState<SaveAsModalState | null>(null)

  // ── the shell the other Studio tabs have ──────────────────────────────────
  const [theme, setThemeState] = useState<'onyx' | 'polar'>('onyx')
  const [billingMode, setBillingMode] = useState<'cli' | 'api'>('cli')
  const [modelSwitch, setModelSwitch] = useState<ModelSwitch>(DEFAULT_BRAIN)
  const [currentModel, setCurrentModel] = useState<string | null>(null)
  const [businessName, setBusinessName] = useState<string | null>(null)
  const [messages, setMessages] = useState<ConversationMessage[]>([])
  const messagesRef = useRef<ConversationMessage[]>([])
  messagesRef.current = messages
  const [isCDLoading, setIsCDLoading] = useState(false)
  const isCDLoadingRef = useRef(false)
  isCDLoadingRef.current = isCDLoading
  const [queuedChat, setQueuedChat] = useState<{ text: string; images?: File[] }[]>([])
  const queuedChatRef = useRef<{ text: string; images?: File[] }[]>([])
  queuedChatRef.current = queuedChat
  const [chatExpanded, setChatExpanded] = useState(false)
  const [sidebarTab, setSidebarTab] = useState<'chat' | 'assets'>('chat')
  const [sessionAssets, setSessionAssets] = useState<StudioAssetItem[]>([])
  const [selectedNodeIds, setSelectedNodeIds] = useState<number[]>([])
  const [busyAsset, setBusyAsset] = useState<string | null>(null)

  const themeRef = useRef<'onyx' | 'polar'>('onyx')
  const editorTheme = (t: 'onyx' | 'polar') =>
    window.figcraft?.execute(t === 'onyx' ? 'view.themeDark' : 'view.themeLight', {}).catch(() => {})
  const setTheme = useCallback((next: 'onyx' | 'polar') => {
    document.documentElement.setAttribute('data-theme', next)
    try {
      localStorage.setItem('oskar-theme', next)
      localStorage.removeItem('oskar_theme')
    } catch {
      /* incognito */
    }
    themeRef.current = next
    setThemeState(next)
    editorTheme(next)
  }, [])

  // Refresh session vibes + Design System status
  const refreshStatus = useCallback(async () => {
    try {
      const r = await fetch(`/api/canvas/status?sessionId=${encodeURIComponent(sessionId)}`, { cache: 'no-store' })
      if (!r.ok) return null
      const data = (await r.json()) as CanvasSessionStatus
      setCanvasStatus(data)
      if (data.brandName) setBusinessName((prev) => prev || data.brandName)
      return data
    } catch {
      return null
    }
  }, [sessionId])

  const parseAssetsFromAdmin = useCallback(
    (data: { images?: Array<{ filename: string; path: string; size?: string }>; files?: Array<{ name: string; type?: string; size?: string }> }) => {
      const seen = new Set<string>()
      const list: StudioAssetItem[] = []
      const classify = (filename: string): 'image' | 'pdf' | 'video' => {
        const ext = filename.split('.').pop()?.toLowerCase() || ''
        if (ext === 'pdf') return 'pdf'
        if (['mp4', 'webm', 'mov'].includes(ext)) return 'video'
        return 'image'
      }
      for (const img of data.images || []) {
        const key = img.filename.toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        list.push({
          filename: img.filename,
          path: img.path,
          size: img.size,
          kind: classify(img.filename),
        })
      }
      for (const f of data.files || []) {
        if (f.type !== 'image' && f.type !== 'pdf' && f.type !== 'video') continue
        const key = f.name.toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        list.push({
          filename: f.name,
          path: `/${sessionId}/${f.name}`,
          size: f.size,
          kind: f.type,
        })
      }
      return list
    },
    [sessionId],
  )

  const refreshSessionAssets = useCallback(async () => {
    try {
      const r = await fetch(`/api/admin/sessions/${encodeURIComponent(sessionId)}`, { cache: 'no-store' })
      if (!r.ok) return
      const data = await r.json()
      setSessionAssets(parseAssetsFromAdmin(data))
    } catch {
      /* quiet */
    }
  }, [sessionId, parseAssetsFromAdmin])

  useEffect(() => {
    const t = localStorage.getItem('oskar-theme') || localStorage.getItem('oskar_theme')
    if (t === 'onyx' || t === 'polar') setTheme(t)
    const b = localStorage.getItem('oskar_billing_mode')
    if (b === 'cli' || b === 'api') setBillingMode(b)
    try {
      localStorage.setItem('oskar-session-id', sessionId)
    } catch {
      /* incognito */
    }
    fetch(`/api/sessions/${encodeURIComponent(sessionId)}/config`)
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg) => {
        if (!cfg) return
        if (cfg.billingMode === 'cli' || cfg.billingMode === 'api') setBillingMode(cfg.billingMode)
        if (cfg.cdModel) {
          setModelSwitch(switchFromConfig(cfg.cdModel, cfg.webDevModel))
          const bare = bareModelId(String(cfg.cdModel))
          if (bare && bare !== 'auto') setCurrentModel(bare)
        }
      })
      .catch(() => {})
    fetch(`/api/admin/sessions/${encodeURIComponent(sessionId)}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data) return
        setBusinessName(data.name || sessionId)
        if (data.rawFiles?.session) setMessages(parseConversationLog(data.rawFiles.session))
        setSessionAssets(parseAssetsFromAdmin(data))
      })
      .catch(() => {})
    refreshStatus()
  }, [sessionId, setTheme, refreshStatus, parseAssetsFromAdmin])

  const handleModelSwitch = useCallback(
    (m: ModelSwitch) => {
      if (m === modelSwitch) return
      setModelSwitch(m)
      fetch(`/api/sessions/${encodeURIComponent(sessionId)}/brain`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: m }),
      }).catch(() => {})
    },
    [sessionId, modelSwitch],
  )

  const handleBilling = useCallback(
    (mode: 'cli' | 'api') => {
      setBillingMode(mode)
      localStorage.setItem('oskar_billing_mode', mode)
      fetch(`/api/sessions/${encodeURIComponent(sessionId)}/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ billingMode: mode }),
      }).catch(() => {})
    },
    [sessionId],
  )

  const leaveTo = useCallback(
    (mode: LayoutMode) => {
      if (mode === '3-panel') return
      localStorage.setItem('oskar-layout-mode', mode)
      window.location.assign(`/?session=${encodeURIComponent(sessionId)}`)
    },
    [sessionId],
  )

  useEffect(() => {
    const guard = (e: BeforeUnloadEvent) => {
      if (dirtyRef.current) {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', guard)
    return () => window.removeEventListener('beforeunload', guard)
  }, [])

  // ── Helper: load session fonts into FigCraft once per URL ─────────────────
  const loadFonts = useCallback(async (urls: string[]) => {
    for (const url of urls) {
      if (loadedFontsRef.current.has(url)) continue
      try {
        const buf = await (await fetch(url)).arrayBuffer()
        await window.figcraft?.execute('text.loadFont', { data: b64(buf) })
        loadedFontsRef.current.add(url)
      } catch {
        /* ignore single font error */
      }
    }
  }, [])

  // ── Helper: flush unsaved edits programmatically before Switch / Sync / Publish ──
  const flushSaveIfDirty = useCallback(
    async (opts?: { force?: boolean }): Promise<boolean> => {
      if (!window.figcraft) return true
      if (!opts?.force && !dirtyRef.current) {
        // Also inspect FigCraft's live dirty flag in case a variable/style edit didn't emit figcraft:dirty
        const liveDirty = Boolean(
          window.figcraft.docInspect
            ? unwrapExec(await window.figcraft.docInspect({}).catch(() => ({}))).dirty
            : false,
        )
        if (!liveDirty) return true
      }
      try {
        const raw = await window.figcraft.execute('file.saveAs', { data: true })
        const res = unwrapExec(raw)
        const dataB64 = typeof res.data === 'string' ? res.data : null
        if (!dataB64) return false
        const bytes = b64ToBytes(dataB64)
        const targetPage = activeDocRef.current === 'design-system' ? 'design-system' : activePageRef.current
        const r = await fetch(
          `/api/canvas/save?sessionId=${encodeURIComponent(sessionId)}&page=${encodeURIComponent(targetPage)}`,
          { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes.buffer as ArrayBuffer },
        )
        if (!r.ok) return false
        await window.figcraft.execute('file.markSaved', {}).catch(() => {})
        dirtyRef.current = false
        setDirty(false)
        return true
      } catch {
        return false
      }
    },
    [sessionId],
  )

  // ── Helper: capture live selection + page + open comments + dirty diff ───
  const readLiveCanvasContext = useCallback(async (): Promise<CanvasLiveContext> => {
    const selectedNodes: CanvasSelectedNodeSummary[] = []
    const openComments: CanvasCommentSummary[] = []
    const dirtyDiffSummary: string[] = []
    let activeCanvasPage: string | undefined

    if (window.figcraft && editorReadyRef.current) {
      let curPageId: number | undefined
      try {
        const docInfo = unwrapExec(
          window.figcraft.docInspect
            ? await window.figcraft.docInspect({})
            : await window.figcraft.execute('page.list', {}),
        )
        const pages = Array.isArray(docInfo.pages) ? (docInfo.pages as { id?: number; name?: string; active?: boolean }[]) : []
        const activeId =
          typeof docInfo.currentPage === 'number'
            ? docInfo.currentPage
            : typeof docInfo.activePage === 'number'
              ? docInfo.activePage
              : undefined
        const activeP =
          pages.find((p) => p.active) ||
          (activeId != null ? pages.find((p) => p.id === activeId) : undefined) ||
          pages[0]
        if (activeP?.name) activeCanvasPage = activeP.name
        if (typeof activeP?.id === 'number') curPageId = activeP.id

        const selIds = Array.isArray(docInfo.selection) ? (docInfo.selection as number[]) : []
        for (const id of selIds.slice(0, 6)) {
          try {
            const node = unwrapExec(await window.figcraft.execute('node.get', { id }))
            const pd = (node.pluginData || node.plugin_data || {}) as Record<string, string>
            const summary: CanvasSelectedNodeSummary = {
              id,
              name: String(node.name || `Layer #${id}`),
              type: String(node.type || node.kind || 'LAYER'),
              selector: pd['oskar.selector'] || undefined,
              width: typeof node.width === 'number' ? node.width : undefined,
              height: typeof node.height === 'number' ? node.height : undefined,
              text: typeof node.text === 'string' ? node.text : typeof node.characters === 'string' ? node.characters : undefined,
            }
            selectedNodes.push(summary)
          } catch {
            selectedNodes.push({ id, name: `Layer #${id}`, type: 'LAYER' })
          }
        }
      } catch {
        /* ignore docInspect failures */
      }

      try {
        const cRaw = unwrapExec(await window.figcraft.execute('comment.list', { resolved: false }))
        const list = Array.isArray(cRaw.comments)
          ? (cRaw.comments as Record<string, unknown>[])
          : Array.isArray(cRaw)
            ? (cRaw as unknown as Record<string, unknown>[])
            : []
        for (const c of list.slice(0, 10)) {
          const msg = String(c.message || c.text || '').trim()
          if (!msg) continue
          openComments.push({
            id: String(c.id || ''),
            author: typeof c.author === 'string' ? c.author : undefined,
            message: msg,
            layerName: typeof c.nodeName === 'string' ? c.nodeName : typeof c.layer === 'string' ? c.layer : undefined,
            resolved: !!c.resolved,
          })
        }
      } catch {
        /* comment.list optional */
      }

      // Fast in-browser dev.compare on dirty vibe pages so CD sees unsaved edits live
      if (activeDocRef.current === 'vibe' && dirtyRef.current && curPageId != null) {
        try {
          const pageNode = unwrapExec(await window.figcraft.execute('node.get', { id: curPageId }))
          const childIds = Array.isArray(pageNode.children) ? (pageNode.children as number[]) : []
          for (const fid of childIds.slice(0, 4)) {
            try {
              const cmp = unwrapExec(await window.figcraft.execute('dev.compare', { id: fid }))
              const chList = Array.isArray(cmp.changes)
                ? (cmp.changes as Array<{ name?: string; change?: string; properties?: Array<{ property?: string; before?: unknown; after?: unknown }> }>)
                : []
              for (const ch of chList.slice(0, 6)) {
                if (dirtyDiffSummary.length >= 10) break
                const props = Array.isArray(ch.properties)
                  ? ch.properties
                      .slice(0, 3)
                      .map((p) => `${p.property}: ${JSON.stringify(p.before)} → ${JSON.stringify(p.after)}`)
                      .join(', ')
                  : ''
                dirtyDiffSummary.push(`${ch.change || 'changed'} "${ch.name || 'layer'}"${props ? ` (${props})` : ''}`)
              }
            } catch {
              /* frame may not be marked readyForDev */
            }
          }
        } catch {
          /* dev.compare optional */
        }
      }
    }

    return {
      activeDoc: activeDocRef.current,
      file: workingNameRef.current,
      page: activeDocRef.current === 'vibe' ? activePageRef.current : undefined,
      activeCanvasPage,
      dirty: dirtyRef.current,
      dirtyDiffSummary: dirtyDiffSummary.length ? dirtyDiffSummary : undefined,
      selectedNodes,
      openComments,
      designSystem: {
        exists: !!canvasStatus?.designSystem.exists,
        version: canvasStatus?.designSystem.meta?.version,
        sourcePage: canvasStatus?.designSystem.meta?.sourcePage,
      },
    }
  }, [canvasStatus])

  // Keep a lightweight live Selection / Page badge synced in the chat panel
  const refreshSelectionBadge = useCallback(async () => {
    if (!window.figcraft?.docInspect || !editorReadyRef.current) return
    try {
      const info = unwrapExec(await window.figcraft.docInspect({}))
      const sel = Array.isArray(info.selection) ? (info.selection as number[]) : []
      setSelectedNodeIds(sel)
      const pages = Array.isArray(info.pages) ? (info.pages as { id?: number; name?: string; active?: boolean }[]) : []
      const activeId =
        typeof info.currentPage === 'number'
          ? info.currentPage
          : typeof info.activePage === 'number'
            ? info.activePage
            : undefined
      const curPage =
        pages.find((p) => p.active || (activeId != null && p.id === activeId))?.name || pages[0]?.name
      if (sel.length === 1) {
        const n = unwrapExec(await window.figcraft.execute('node.get', { id: sel[0] }))
        const name = String(n.name || `Layer #${sel[0]}`)
        const type = String(n.type || n.kind || '').toUpperCase()
        setContextBadge(`Selected: ${name}${type ? ` (${type})` : ''}${curPage ? ` · ${curPage}` : ''}`)
      } else if (sel.length > 1) {
        setContextBadge(`Selected: ${sel.length} layers${curPage ? ` · ${curPage}` : ''}`)
      } else if (curPage) {
        setContextBadge(`Page: ${curPage}`)
      } else {
        setContextBadge(activeDocRef.current === 'design-system' ? 'Design System Library' : activePageRef.current)
      }
    } catch {
      /* quiet */
    }
  }, [])

  // ── Core in-place opener (zero WASM reload!) ──────────────────────────────
  const buildHostCatalog = useCallback(
    (st: CanvasSessionStatus): { payload: HostCatalogPayload; missingThumbs: Array<{ id: string; cacheKey: string }> } => {
      const curDoc = activeDocRef.current
      const curPage = activePageRef.current
      const figFiles = st.figmaFiles || []
      const libraries: HostCatalogPayload['libraries'] = []
      const missingThumbs: Array<{ id: string; cacheKey: string }> = []

      const thumbFor = (id: string, mtimeMs: number | null | undefined) => {
        const cacheKey = `${id}:${Math.floor((mtimeMs || 0) / 1000)}`
        const hit = thumbCacheRef.current.get(cacheKey)
        if (hit !== undefined) return hit
        missingThumbs.push({ id, cacheKey })
        return ''
      }

      if (st.designSystem.exists) {
        const m = st.designSystem.meta
        const dsFile = figFiles.find((f) => f.isDesignSystem)
        const v = dsFile?.libraryVersion || m?.version || 1
        const compCount = dsFile?.components ?? m?.counts?.components ?? 0
        const varCount = dsFile?.variables ?? m?.counts?.variables ?? 0
        const subParts = [`v${v}`]
        if (compCount > 0) subParts.push(`${compCount} components`)
        if (varCount > 0) subParts.push(`${varCount} tokens`)
        const mtimeMs = dsFile?.mtimeMs || st.designSystem.mtimeMs || 0
        libraries.push({
          id: 'design-system',
          name: `${st.brandName || m?.brandName || sessionId} · Design System`,
          path: 'session://design-system.figcraft',
          subtitle: subParts.join(' · '),
          active: curDoc === 'design-system',
          published: dsFile ? dsFile.isPublishedLibrary : true,
          updated_at: Math.floor(mtimeMs / 1000),
          thumb_b64: thumbFor('design-system', mtimeMs),
        })
      }

      for (const f of figFiles) {
        if (f.isDesignSystem || !f.isPublishedLibrary) continue
        const subParts = [`v${f.libraryVersion || 1}`]
        if (f.components) subParts.push(`${f.components} comp`)
        if (f.variables) subParts.push(`${f.variables} vars`)
        const id = `figma/${f.filename}`
        libraries.push({
          id,
          name: f.libraryName || f.name,
          path: `session://${f.filename}`,
          subtitle: subParts.join(' · '),
          active: curDoc === 'vibe' && curPage === id,
          published: true,
          updated_at: Math.floor((f.mtimeMs || 0) / 1000),
          thumb_b64: thumbFor(id, f.mtimeMs),
        })
      }

      const pages: HostCatalogPayload['pages'] = (st.allPages || st.vibes).map((p) => {
        const mtimeMs = p.workingCopyMtimeMs || p.htmlMtimeMs || 0
        return {
          id: p.page,
          name: p.name,
          folder: p.folder || '',
          status: p.status,
          kind: 'html',
          active: curDoc === 'vibe' && curPage === p.page,
          updated_at: Math.floor(mtimeMs / 1000),
          thumb_b64: thumbFor(p.page, mtimeMs),
        }
      })

      for (const f of figFiles) {
        if (f.isDesignSystem || f.isWorkingCopy || f.isPublishedLibrary) continue
        const id = `figma/${f.filename}`
        pages.push({
          id,
          name: f.name,
          folder: 'figma',
          status: 'figcraft',
          kind: 'figcraft',
          active: curDoc === 'vibe' && curPage === id,
          updated_at: Math.floor((f.mtimeMs || 0) / 1000),
          thumb_b64: thumbFor(id, f.mtimeMs),
        })
      }

      return {
        payload: {
          session_name: st.brandName || sessionId,
          pages,
          libraries,
        },
        missingThumbs,
      }
    },
    [sessionId],
  )

  const pushHostCatalog = useCallback(
    (st: CanvasSessionStatus | null) => {
      if (!editorReadyRef.current || !window.figcraft?.setHostCatalog || !st) return
      const { payload, missingThumbs } = buildHostCatalog(st)
      try {
        window.figcraft.setHostCatalog(payload)
      } catch {
        /* editor may still be initializing */
      }
      if (missingThumbs.length > 0) {
        void Promise.all(
          missingThumbs.map(async ({ id, cacheKey }) => {
            try {
              const r = await fetch(
                `/api/canvas/thumb?sessionId=${encodeURIComponent(sessionId)}&id=${encodeURIComponent(id)}`,
              )
              if (r.status === 200) {
                const buf = await r.arrayBuffer()
                thumbCacheRef.current.set(cacheKey, b64(buf))
              } else {
                thumbCacheRef.current.set(cacheKey, '')
              }
            } catch {
              thumbCacheRef.current.set(cacheKey, '')
            }
          }),
        ).then(() => {
          const latest = canvasStatusRef.current
          if (latest && editorReadyRef.current && window.figcraft?.setHostCatalog) {
            try {
              window.figcraft.setHostCatalog(buildHostCatalog(latest).payload)
            } catch {
              /* quiet */
            }
          }
        })
      }
    },
    [sessionId, buildHostCatalog],
  )

  useEffect(() => {
    pushHostCatalog(canvasStatus)
  }, [canvasStatus, activeDoc, activePage, pushHostCatalog])

  const hydrateSessionLibraries = useCallback(
    async (opts?: { autoEnableDesignSystem?: boolean; keepCleanIfUnchanged?: boolean }) => {
      if (!window.figcraft || !editorReadyRef.current) return
      // Wait briefly until PendingOpen finishes opening the new document
      for (let i = 0; i < 15; i++) {
        try {
          const info = unwrapExec(await window.figcraft.docInspect?.({}))
          if (info && (info.name || Array.isArray(info.pages))) break
        } catch {
          /* wait */
        }
        await new Promise((r) => setTimeout(r, 120))
      }

      const wasDirty = dirtyRef.current
      const st = canvasStatusRef.current
      const dsExists = st ? st.designSystem.exists : false
      let mutated = false

      // 1. Register bytes for any already-enabled `session://` libraries in the opened document
      let enabledPaths = new Set<string>()
      try {
        const listRes = unwrapExec(await window.figcraft.execute('library.list', {}))
        const libs = Array.isArray(listRes.libraries) ? (listRes.libraries as Array<{ path?: string }>) : []
        enabledPaths = new Set(libs.map((l) => String(l.path || '')).filter(Boolean))
        for (const p of enabledPaths) {
          if (!p.startsWith('session://')) continue
          const fname = p.slice('session://'.length)
          if (!fname || fname.includes('/') || fname.includes('..')) continue
          try {
            const resp = await fetch(figmaFileUrl(sessionId, fname))
            if (resp.ok) {
              const data = b64(await resp.arrayBuffer())
              await window.figcraft.execute('library.register', { path: p, data })
            }
          } catch {
            /* best effort */
          }
        }
      } catch {
        /* ignore */
      }

      // 2. On vibe pages, automatically enable session://design-system.figcraft as a live FigCraft Library
      if (opts?.autoEnableDesignSystem && dsExists && activeDocRef.current !== 'design-system') {
        const dsPath = 'session://design-system.figcraft'
        try {
          const resp = await fetch(figmaFileUrl(sessionId, 'design-system.figcraft'))
          if (resp.ok) {
            const data = b64(await resp.arrayBuffer())
            if (enabledPaths.has(dsPath)) {
              await window.figcraft.execute('library.register', { path: dsPath, data })
            } else {
              await window.figcraft.execute('library.add', { path: dsPath, data })
              mutated = true
            }
          }
        } catch {
          /* Design System may not be published as a library yet — user can publish or click + Lib */
        }
      }

      if (mutated && opts?.keepCleanIfUnchanged && !wasDirty) {
        await window.figcraft.execute('file.markSaved', {}).catch(() => {})
        dirtyRef.current = false
        setDirty(false)
      }
    },
    [sessionId],
  )

  const enableSessionLibrary = useCallback(
    async (id: string, virtualPath: string) => {
      if (!window.figcraft || !editorReadyRef.current) return
      const fname =
        id === 'design-system'
          ? 'design-system.figcraft'
          : virtualPath.startsWith('session://')
            ? virtualPath.slice('session://'.length)
            : id.replace(/^figma\//, '')
      setBusyAction('Enabling library…')
      try {
        const resp = await fetch(figmaFileUrl(sessionId, fname))
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
        const data = b64(await resp.arrayBuffer())
        const raw = await window.figcraft.execute('library.add', { path: virtualPath || `session://${fname}`, data })
        const res = unwrapExec(raw)
        const libName = String(res.name || fname)
        const comps = Array.isArray(res.components) ? res.components.length : 0
        const vars = Array.isArray(res.variables) ? res.variables.length : 0
        setNotice({
          text: `Enabled library "${libName}" (${comps} components · ${vars} variables) — drag components from Assets or bind tokens in Design/Variables.`,
        })
      } catch (e) {
        setNotice({ text: `Could not enable library ${fname}: ${e instanceof Error ? e.message : e}` })
      } finally {
        setBusyAction(null)
      }
    },
    [sessionId],
  )

  const openBytesInEditor = useCallback(
    async (fileUrl: string, displayName: string, closeCurrent: boolean) => {
      const canvas = canvasRef.current
      if (!canvas) return
      if (closeCurrent && window.figcraft) {
        await window.figcraft.execute('file.close', { force: true }).catch(() => {})
      }
      const m = fileUrl.match(/^\/([^/]+)\/figma\/(.+)$/)
      const resp = await fetch(m ? figmaFileUrl(decodeURIComponent(m[1]), decodeURIComponent(m[2])) : `${fileUrl}?t=${Date.now()}`)
      if (!resp.ok) throw new Error(`couldn't load ${displayName} (HTTP ${resp.status})`)
      const bytes = await resp.arrayBuffer()
      workingNameRef.current = displayName
      canvas.dispatchEvent(new CustomEvent('figcraft:open', { detail: { name: displayName, bytes } }))
      dirtyRef.current = false
      setDirty(false)
      setStatus({ kind: 'ready' })
      setTimeout(refreshSelectionBadge, 350)
    },
    [refreshSelectionBadge],
  )

  const openCustomFigcraftInPlace = useCallback(
    async (fileRef: string, opts?: { closeCurrent?: boolean; skipFlushDirty?: boolean }) => {
      const fname = fileRef.replace(/^figma\//, '').replace(/^\/+/, '')
      const shouldClose = opts?.closeCurrent ?? true
      if (shouldClose && !opts?.skipFlushDirty && dirtyRef.current) {
        setBusyAction('Saving…')
        await flushSaveIfDirty()
      }
      setBusyAction(`Opening ${fname}…`)
      setStatus({ kind: 'opening', text: `Opening ${fname}…` })
      try {
        activeDocRef.current = 'vibe'
        activePageRef.current = `figma/${fname}`
        setActiveDoc('vibe')
        setActivePage(`figma/${fname}`)
        const url = `/${encodeURIComponent(sessionId)}/figma/${encodeURIComponent(fname)}`
        await openBytesInEditor(url, fname, shouldClose)
        window.history.replaceState(
          null,
          '',
          `/canvas/${encodeURIComponent(sessionId)}/figma/${encodeURIComponent(fname)}?control`,
        )
        const st = await refreshStatus()
        pushHostCatalog(st)
        void hydrateSessionLibraries({ autoEnableDesignSystem: false, keepCleanIfUnchanged: true })
      } catch (e) {
        setStatus({ kind: 'failed', text: `Couldn't open ${fname}: ${e instanceof Error ? e.message : e}` })
      } finally {
        setBusyAction(null)
      }
    },
    [sessionId, flushSaveIfDirty, openBytesInEditor, refreshStatus, pushHostCatalog, hydrateSessionLibraries],
  )

  const openVibeInPlace = useCallback(
    async (targetPage: string, opts?: { closeCurrent?: boolean; skipFlushDirty?: boolean }) => {
      if (/\.figcraft$/i.test(targetPage)) {
        await openCustomFigcraftInPlace(targetPage, opts)
        return
      }
      const shouldClose = opts?.closeCurrent ?? true
      if (shouldClose && !opts?.skipFlushDirty && dirtyRef.current) {
        setBusyAction('Saving…')
        await flushSaveIfDirty()
      }
      setBusyAction(`Opening ${targetPage.replace(/\.html?$/i, '')}…`)
      setStatus({ kind: 'walking', text: `Opening ${targetPage} on the canvas…` })
      try {
        // a page with no current copy measures itself in its own window first (lib/canvas/measure-client.ts)
        const r = await postMeasured('/api/canvas/open', { sessionId, page: targetPage }, (text) => setStatus({ kind: 'walking', text }))
        const res = await r.json()
        if (!r.ok) throw new Error(res.error || `open ${r.status}`)
        if (res.note) setNotice({ text: res.note })
        const missing = (res.walk?.fonts || []).filter((f: { missing?: string }) => f.missing)
        if (missing.length) {
          // Deduplicate by primary family + reason so multiple weights of one family read cleanly
          const uniq = new Map<string, string>()
          for (const f of missing as Array<{ key: string; missing: string }>) {
            const primary = f.key.split('|')[0].split(',')[0].trim().replace(/^['"]|['"]$/g, '') || f.key.split('|')[0]
            if (!uniq.has(primary)) uniq.set(primary, f.missing)
          }
          setNotice({
            text: `${uniq.size} font${uniq.size > 1 ? 's' : ''} without a file: ${[...uniq.entries()]
              .map(([fam, why]) => `${fam} (${why})`)
              .join(', ')}`,
          })
        }
        setStatus({ kind: 'opening', text: 'Loading fonts…' })
        await loadFonts((res.fonts as string[]) || [])

        const installed = (res.installed as string[]) || []
        if (installed.length) {
          const fontState = () =>
            navigator.permissions
              ?.query({ name: 'local-fonts' as PermissionName })
              .then((p) => p.state)
              .catch(() => 'unsupported')
          const without = `FigCraft draws ${installed.join(', ')} in a built-in face: text next to what you edit is measured differently from the page, and BUILD HTML may list those measures too.`
          const state = await fontState()
          if (state === 'granted' && window.figcraft?.askLocalFonts) {
            await window.figcraft.askLocalFonts().catch(() => 0)
          } else if (state === 'denied') {
            // asked before and refused: the gate would only show a button that does nothing
            setNotice({ text: `This browser refused the fonts installed on this Mac. ${without}` })
          } else if ('queryLocalFonts' in window && window.figcraft?.askLocalFonts) {
            await new Promise<void>((done) => setFontGate({ families: installed, done }))
            if ((await fontState()) !== 'granted') setNotice({ text: `The fonts installed on this Mac didn't come through. ${without}` })
          } else {
            setNotice({
              text: `This page uses fonts installed on the Mac (${installed.join(', ')}). This browser can't hand them to the canvas, so it draws them in a built-in face.`,
            })
          }
        }

        activeDocRef.current = 'vibe'
        activePageRef.current = targetPage
        setActiveDoc('vibe')
        setActivePage(targetPage)
        const fileName = (res.file as string).split('/').pop() || `${targetPage.replace(/\.html?$/i, '')}.figcraft`
        await openBytesInEditor(res.file as string, fileName, shouldClose)
        window.history.replaceState(
          null,
          '',
          `/canvas/${encodeURIComponent(sessionId)}/${targetPage.split('/').map(encodeURIComponent).join('/')}?control`,
        )
        const st = await refreshStatus()
        pushHostCatalog(st)
        void hydrateSessionLibraries({ autoEnableDesignSystem: true, keepCleanIfUnchanged: true })
      } catch (e) {
        setStatus({ kind: 'failed', text: `Couldn't open ${targetPage}: ${e instanceof Error ? e.message : e}` })
      } finally {
        setBusyAction(null)
      }
    },
    [sessionId, flushSaveIfDirty, loadFonts, openBytesInEditor, openCustomFigcraftInPlace, refreshStatus, pushHostCatalog, hydrateSessionLibraries],
  )

  const openDesignSystemInPlace = useCallback(
    async (opts?: { closeCurrent?: boolean; skipFlushDirty?: boolean }) => {
      const shouldClose = opts?.closeCurrent ?? true
      if (shouldClose && !opts?.skipFlushDirty && dirtyRef.current) {
        setBusyAction('Saving…')
        await flushSaveIfDirty()
      }
      setBusyAction('Opening Design System…')
      setStatus({ kind: 'opening', text: 'Opening Material 3 Design System…' })
      try {
        const r = await fetch(`/api/canvas/design-system?sessionId=${encodeURIComponent(sessionId)}`, { cache: 'no-store' })
        const data = await r.json()
        if (!r.ok || !data.exists || !data.file) {
          throw new Error('No Design System exists yet for this session. Pick a vibe to generate one.')
        }
        await loadFonts((data.fonts as string[]) || [])
        activeDocRef.current = 'design-system'
        activePageRef.current = 'design-system'
        setActiveDoc('design-system')
        setActivePage('design-system')
        await openBytesInEditor(data.file as string, 'design-system.figcraft', shouldClose)
        window.history.replaceState(null, '', `/canvas/${encodeURIComponent(sessionId)}/design-system?control`)
        const st = await refreshStatus()
        pushHostCatalog(st)
      } catch (e) {
        setStatus({ kind: 'failed', text: e instanceof Error ? e.message : String(e) })
      } finally {
        setBusyAction(null)
      }
    },
    [sessionId, flushSaveIfDirty, loadFonts, openBytesInEditor, refreshStatus, pushHostCatalog],
  )

  const handleGenerateDesignSystem = useCallback(
    async (sourcePage: string, opts?: { closeCurrent?: boolean }) => {
      const shouldClose = opts?.closeCurrent ?? true
      if (shouldClose && dirtyRef.current) {
        await flushSaveIfDirty()
      }
      setBusyAction('Building M3 Design System…')
      setStatus({ kind: 'walking', text: `Extracting tokens & building 7-page Material 3 Design System from ${sourcePage}…` })
      try {
        const r = await postMeasured('/api/canvas/design-system', { sessionId, sourcePage }, (text) => setStatus({ kind: 'walking', text }))
        const data = await r.json()
        if (!r.ok) throw new Error(data.error || `generate ${r.status}`)
        await loadFonts((data.fonts as string[]) || [])
        activeDocRef.current = 'design-system'
        activePageRef.current = 'design-system'
        setActiveDoc('design-system')
        setActivePage('design-system')
        await openBytesInEditor(data.file as string, 'design-system.figcraft', shouldClose)
        window.history.replaceState(null, '', `/canvas/${encodeURIComponent(sessionId)}/design-system?control`)
        await refreshStatus()
        const m = data.meta
        setNotice({
          text: `Design System v${m.version} generated from ${m.sourceVibeName} (${m.counts.pages} Material 3 pages · ${m.counts.variables} tokens · tokens.css + DESIGN-SYSTEM.md ready).`,
        })
      } catch (e) {
        setStatus({ kind: 'ready' })
        setNotice({ text: `Design System generation failed: ${e instanceof Error ? e.message : e}` })
      } finally {
        setBusyAction(null)
      }
    },
    [sessionId, flushSaveIfDirty, loadFonts, openBytesInEditor, refreshStatus],
  )

  // ── Chat: Session conversation + Live Canvas Context + Image Paste ────────
  const dispatchAskCD = useCallback(
    async (text: string, images?: File[], opts?: { skipUserAppend?: boolean }) => {
      let imageUrls: string[] = []
      let agentRef = ''
      if (images && images.length > 0) {
        const up = await uploadChatImages(images, sessionId)
        imageUrls = up.urls
        agentRef = up.agentRef
      }
      const trimmed = text.trim()
      const visible = trimmed || (imageUrls.length ? '(attached image)' : '')
      if (!visible && !agentRef) return
      if (!opts?.skipUserAppend) {
        setMessages((prev) => [
          ...prev,
          {
            id: `canvas-user-${Date.now()}`,
            role: 'user',
            content: visible,
            images: imageUrls.length ? imageUrls : undefined,
            timestamp: new Date().toISOString(),
          },
        ])
      }
      setIsCDLoading(true)
      try {
        const canvasContext = await readLiveCanvasContext()
        const r = await fetch('/api/ask-cd', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            source: 'studio',
            sessionId,
            page: activeDocRef.current === 'design-system' ? 'figma/design-system.figcraft' : activePageRef.current,
            canvasContext,
            userMessage: `${trimmed}${agentRef}`.trim(),
          }),
        })
        const parsed = await r.json().catch(() => ({}))
        const reply = r.ok ? parsed.feedback || '(no reply)' : `CD couldn't answer: ${parsed.error || r.status}`
        setMessages((prev) => [
          ...prev,
          { id: `canvas-cd-${Date.now()}`, role: 'assistant', content: reply, timestamp: new Date().toISOString() },
        ])
      } finally {
        setIsCDLoading(false)
      }
    },
    [sessionId, readLiveCanvasContext],
  )

  const askCD = useCallback(
    (text: string, images?: File[]) => {
      const trimmed = text.trim()
      if (!trimmed && (!images || images.length === 0)) return
      if (isCDLoadingRef.current) {
        // Mirror Brief's queue UX: show the user bubble immediately and drain on turn end
        setMessages((prev) => [
          ...prev,
          {
            id: `canvas-user-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            role: 'user',
            content: trimmed || '(attached image)',
            timestamp: new Date().toISOString(),
          },
        ])
        setQueuedChat((q) => [...q, { text: trimmed, images }])
        return
      }
      void dispatchAskCD(trimmed, images)
    },
    [dispatchAskCD],
  )

  // Drain queued Studio messages as a single holistic turn when CD finishes
  useEffect(() => {
    if (isCDLoading || queuedChatRef.current.length === 0) return
    const batch = [...queuedChatRef.current]
    setQueuedChat([])
    const combined =
      batch.length === 1
        ? batch[0].text
        : `[${batch.length} messages sent while you were responding — please address them together]\n\n` +
          batch.map((m, i) => `${i + 1}. ${m.text}`).join('\n\n')
    const combinedImages = batch.flatMap((m) => m.images || [])
    queueMicrotask(() => {
      void dispatchAskCD(combined, combinedImages.length ? combinedImages : undefined, { skipUserAppend: true })
    })
  }, [isCDLoading, dispatchAskCD])

  // ── Mode A: Sync Vibe Canvas edits → HTML (WebDev) ───────────────────────
  const handleSyncToHtml = useCallback(async () => {
    if (activeDocRef.current !== 'vibe' || busyAction) return
    setBusyAction('Building HTML…')
    try {
      const savedOk = await flushSaveIfDirty({ force: true })
      if (!savedOk) {
        setNotice({ text: 'Save your canvas edits first (⌘S), then click BUILD HTML.' })
        return
      }
      const ctx = await readLiveCanvasContext()
      const r = await fetch('/api/canvas/sync-html', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          page: activePageRef.current,
          comments: ctx.openComments,
        }),
      })
      const data = await r.json()
      if (!r.ok) throw new Error(data.error || `sync ${r.status}`)
      if (!data.dispatched) {
        setNotice({
          text: data.message || 'No canvas changes detected since open.',
          action: {
            label: 'Force sync anyway',
            onClick: async () => {
              setNotice(null)
              const r2 = await fetch('/api/canvas/sync-html', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ sessionId, page: activePageRef.current, comments: ctx.openComments, force: true }),
              })
              if (r2.ok) setNotice({ text: `Dispatched WebDev HTML sync for ${activePageRef.current}…` })
            },
          },
        })
      } else {
        setNotice({
          text: `Syncing ${data.changeCount} canvas change(s) + ${data.commentsCount} comment(s) → ${activePageRef.current} via WebDev (job ${data.jobId})…`,
        })
      }
      await refreshStatus()
    } catch (e) {
      setNotice({ text: `BUILD HTML failed: ${e instanceof Error ? e.message : e}` })
    } finally {
      setBusyAction(null)
    }
  }, [sessionId, busyAction, flushSaveIfDirty, readLiveCanvasContext, refreshStatus])

  // ── Mode B: Publish Design System → tokens.css + DESIGN-SYSTEM.md ────────
  const handlePublishDesignSystem = useCallback(async () => {
    if (activeDocRef.current !== 'design-system' || busyAction) return
    setBusyAction('Publishing…')
    try {
      const savedOk = await flushSaveIfDirty({ force: true })
      if (!savedOk) {
        setNotice({ text: 'Could not flush unsaved Design System changes. Press ⌘S and click Publish again.' })
        return
      }
      const r = await fetch('/api/canvas/design-system/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId }),
      })
      const data = await r.json()
      if (!r.ok) throw new Error(data.error || `publish ${r.status}`)
      await refreshStatus()
      const drifted: string[] = Array.isArray(data.driftedPages) ? data.driftedPages : []
      setNotice({
        text:
          `Published Design System v${data.version} (${data.variableCount} variables → tokens.css & DESIGN-SYSTEM.md).` +
          (drifted.length ? ` ${drifted.length} page(s) not yet linked to tokens.css.` : ' All session pages linked.'),
        action: drifted.length
          ? {
              label: `Ask CD to bind ${drifted.length} page${drifted.length > 1 ? 's' : ''}`,
              onClick: () => {
                setNotice(null)
                askCD(
                  `I just published Design System v${data.version} to \`tokens.css\` and \`DESIGN-SYSTEM.md\`. Please bind these session pages to \`tokens.css\` and replace hardcoded colors/fonts with our M3 tokens: ${drifted.join(', ')}.`,
                )
              },
            }
          : undefined,
      })
    } catch (e) {
      setNotice({ text: `Publish failed: ${e instanceof Error ? e.message : e}` })
    } finally {
      setBusyAction(null)
    }
  }, [sessionId, busyAction, flushSaveIfDirty, refreshStatus, askCD])

  // ── Live SSE subscription: full Brief-parity cards + Canvas sync ─────────
  useEffect(() => {
    // the tab's one /api/events socket (lib/api-events-bus.ts), shared with MeasureRequests
    return subscribeApiEvents(sessionId, (ev) => {
      let payload: Record<string, unknown>
      try {
        payload = JSON.parse(ev.data)
      } catch {
        return
      }
      const type = String(payload.type || '')
      if (type === 'connected') return

      if (type === 'build_started') {
        const m = payload.mode
        const mode = m === 'wireframes' ? 'wireframes' : 'vibes'
        const wireframeMode = mode === 'wireframes'
        const target = typeof payload.target === 'string' ? payload.target : ''
        const enrichedRows = Array.isArray(payload.rows)
          ? (payload.rows as Array<{ id?: unknown; label?: string; thumb?: string; hasCritique?: boolean; twoStep?: boolean }>).filter(
              (r): r is { id: string; label?: string; thumb?: string; hasCritique?: boolean; twoStep?: boolean } =>
                typeof r?.id === 'string',
            )
          : null
        const rows: BuildCardRow[] =
          enrichedRows && enrichedRows.length > 0
            ? enrichedRows.map((r) => ({
                id: r.id,
                label: typeof r.label === 'string' ? r.label : '',
                thumb: typeof r.thumb === 'string' ? r.thumb : undefined,
                state: 'queued' as const,
                hasCritique: typeof r.hasCritique === 'boolean' ? r.hasCritique : wireframeMode,
                ...(r.twoStep ? { twoStep: true } : {}),
              }))
            : [{ id: target || 'vibe-1', label: '', state: 'queued' as const, hasCritique: wireframeMode }]
        const title =
          rows.length === 1
            ? `Building ${rows[0].label || rows[0].id}`
            : `Building ${rows.length} ${mode === 'wireframes' ? 'wireframe' : 'vibe'}s`
        setMessages((prev) => [
          ...prev,
          {
            id: `msg-${Date.now()}-build-${mode}`,
            role: 'assistant',
            content: '',
            timestamp: new Date().toISOString(),
            card: {
              kind: 'build',
              title,
              jobId: typeof payload.jobId === 'string' ? payload.jobId : undefined,
              rows,
            },
          },
        ])
      } else if (type === 'build_progress') {
        const target = typeof payload.target === 'string' ? payload.target : ''
        const stage =
          payload.stage === 'html' || payload.stage === 'verify' || payload.stage === 'critique'
            ? (payload.stage as 'html' | 'verify' | 'critique')
            : null
        const milestone = typeof payload.milestone === 'string' ? payload.milestone : null
        if (!target || (!stage && !milestone)) return
        setMessages((prev) => {
          const next = [...prev]
          for (let i = next.length - 1; i >= 0; i--) {
            const msg = next[i]
            if (msg.card?.kind !== 'build') continue
            const idx = msg.card.rows.findIndex((r) => r.id === target)
            if (idx === -1) continue
            const updated = [...msg.card.rows]
            const row = updated[idx]
            if (row.state === 'done' || row.state === 'failed') break
            updated[idx] = {
              ...row,
              ...(stage ? { state: stage } : {}),
              ...(milestone ? { milestones: [...(row.milestones ?? []), milestone] } : {}),
              ...(stage === 'html' && !row.startedAt ? { startedAt: new Date().toISOString() } : {}),
            }
            next[i] = { ...msg, card: { ...msg.card, rows: updated } }
            break
          }
          return next
        })
      } else if (type === 'vibe_built' || type === 'canvas_synced') {
        refreshStatus()
        const syncedPage = String(payload.page || payload.filename || '')
        const target = typeof payload.target === 'string' ? payload.target : syncedPage
        const htmlPath =
          typeof payload.htmlPath === 'string'
            ? payload.htmlPath
            : syncedPage
              ? `/${sessionId}/${syncedPage}`
              : undefined

        // Update matching BuildJobCard row → done (same logic as Brief)
        let updatedCard = false
        setMessages((prev) => {
          const next = [...prev]
          for (let i = next.length - 1; i >= 0; i--) {
            const msg = next[i]
            if (msg.card?.kind !== 'build') continue
            const idx = msg.card.rows.findIndex(
              (r) =>
                (target && r.id === target) ||
                (syncedPage && r.id === syncedPage) ||
                (typeof payload.vibeIndex === 'number' && r.id === `vibe-${payload.vibeIndex}`) ||
                (typeof payload.vibeName === 'string' && r.label === payload.vibeName),
            )
            if (idx === -1) continue
            const updatedRows = [...msg.card.rows]
            const finishedAt = new Date().toISOString()
            const startedAt = updatedRows[idx].startedAt ?? finishedAt
            const sec = Math.floor(Math.max(0, Date.parse(finishedAt) - Date.parse(startedAt)) / 1000)
            updatedRows[idx] = {
              ...updatedRows[idx],
              state: 'done',
              htmlPath: htmlPath || updatedRows[idx].htmlPath,
              eta: `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`,
            }
            next[i] = { ...msg, card: { ...msg.card, rows: updatedRows } }
            updatedCard = true
            break
          }
          if (!updatedCard && type === 'canvas_synced') {
            next.push({
              id: `sse-sync-${Date.now()}`,
              role: 'assistant',
              content: `✓ **Synced canvas edits → \`${syncedPage}\`** (HTML updated).`,
              timestamp: new Date().toISOString(),
            })
          }
          return next
        })

        if (syncedPage && activeDocRef.current === 'vibe' && syncedPage === activePageRef.current) {
          setNotice({
            text: `${syncedPage} was updated in HTML.`,
            action: {
              label: 'Reload updated page',
              onClick: () => {
                setNotice(null)
                openVibeInPlace(syncedPage)
              },
            },
          })
        }
      } else if (type === 'vibe_failed') {
        const errText = typeof payload.error === 'string' ? payload.error : 'Build failed'
        const target = typeof payload.target === 'string' ? payload.target : ''
        setNotice({ text: `WebDev build failed: ${errText}` })
        setMessages((prev) => {
          const next = [...prev]
          for (let i = next.length - 1; i >= 0; i--) {
            const msg = next[i]
            if (msg.card?.kind !== 'build') continue
            const idx = msg.card.rows.findIndex(
              (r) =>
                (target && r.id === target) ||
                (typeof payload.vibeIndex === 'number' && r.id === `vibe-${payload.vibeIndex}`),
            )
            if (idx === -1) continue
            const updatedRows = [...msg.card.rows]
            updatedRows[idx] = { ...updatedRows[idx], state: 'failed', error: errText }
            next[i] = { ...msg, card: { ...msg.card, rows: updatedRows } }
            break
          }
          return next
        })
      } else if (type === 'design_system_ready') {
        refreshStatus()
        const ver = payload.version ?? 1
        const src = String(payload.sourceVibeName || payload.sourcePage || 'vibe')
        setMessages((prev) => [
          ...prev,
          {
            id: `sse-ds-ready-${Date.now()}`,
            role: 'assistant',
            content: `✦ **Design System v${ver}** built from **${src}** (\`figma/design-system.figcraft\`, \`tokens.css\`, \`DESIGN-SYSTEM.md\`).`,
            timestamp: new Date().toISOString(),
          },
        ])
      } else if (type === 'design_system_published') {
        refreshStatus()
        const ver = payload.version ?? 1
        setMessages((prev) => [
          ...prev,
          {
            id: `sse-ds-pub-${Date.now()}`,
            role: 'assistant',
            content: `✦ **Published Design System v${ver}** → \`tokens.css\` & \`DESIGN-SYSTEM.md\` updated.`,
            timestamp: new Date().toISOString(),
          },
        ])
      } else if (type === 'canvas_open' || type === 'canvas_reload') {
        const target = String(payload.target || payload.page || '')
        const isReload = type === 'canvas_reload'
        if (!editorReadyRef.current) return
        if (target === 'design-system') {
          openDesignSystemInPlace({ skipFlushDirty: isReload })
        } else if (target) {
          openVibeInPlace(target, { skipFlushDirty: isReload })
        }
      } else if (type === 'discovery_questions' && Array.isArray(payload.questions) && payload.questions.length > 0) {
        setMessages((prev) => [
          ...prev,
          {
            id: `sse-dq-${Date.now()}`,
            role: 'assistant',
            content: '',
            timestamp: new Date().toISOString(),
            card: {
              kind: 'discovery_questions',
              questions: payload.questions as never,
              preamble: payload.preamble && typeof payload.preamble === 'object' ? (payload.preamble as never) : undefined,
              context: typeof payload.context === 'string' ? payload.context : undefined,
              title: typeof payload.title === 'string' ? payload.title : undefined,
            },
          },
        ])
      } else if (type === 'confirm_understanding' && payload.summary && typeof payload.summary === 'object') {
        setMessages((prev) => [
          ...prev,
          {
            id: `sse-cu-${Date.now()}`,
            role: 'assistant',
            content: '',
            timestamp: new Date().toISOString(),
            card: {
              kind: 'confirm_understanding',
              summary: payload.summary as never,
              readyToGenerate: payload.readyToGenerate === true,
              preamble: payload.preamble && typeof payload.preamble === 'object' ? (payload.preamble as never) : undefined,
            },
          },
        ])
      } else if (type === 'design_directions' && Array.isArray(payload.directions) && payload.directions.length > 0) {
        setMessages((prev) => [
          ...prev,
          {
            id: `sse-dd-${Date.now()}`,
            role: 'assistant',
            content: '',
            timestamp: new Date().toISOString(),
            card: {
              kind: 'design_directions',
              directions: payload.directions as never,
              preamble: payload.preamble && typeof payload.preamble === 'object' ? (payload.preamble as never) : undefined,
              prompt: typeof payload.prompt === 'string' ? payload.prompt : undefined,
            },
          },
        ])
      } else if (type === 'design_system' && Array.isArray(payload.vibes) && payload.vibes.length > 0) {
        setMessages((prev) => [
          ...prev,
          {
            id: `sse-ds-card-${Date.now()}`,
            role: 'assistant',
            content: '',
            timestamp: new Date().toISOString(),
            card: {
              kind: 'design_system',
              slug: typeof payload.slug === 'string' ? payload.slug : '',
              vibes: payload.vibes as never,
              prompt: typeof payload.prompt === 'string' ? payload.prompt : undefined,
            },
          },
        ])
      } else if (type === 'descent_selection' && Array.isArray(payload.vibes) && payload.vibes.length > 0) {
        setMessages((prev) => [
          ...prev,
          {
            id: `sse-dsc-${Date.now()}`,
            role: 'assistant',
            content: '',
            timestamp: new Date().toISOString(),
            card: {
              kind: 'descent_selection',
              slug: typeof payload.slug === 'string' ? payload.slug : '',
              cap: typeof payload.cap === 'number' ? payload.cap : 1,
              ctaLabel: typeof payload.ctaLabel === 'string' ? payload.ctaLabel : 'Pick this',
              contextLabel: typeof payload.contextLabel === 'string' ? payload.contextLabel : undefined,
              vibes: payload.vibes as never,
              preamble: payload.preamble && typeof payload.preamble === 'object' ? (payload.preamble as never) : undefined,
              prompt: typeof payload.prompt === 'string' ? payload.prompt : undefined,
            },
          },
        ])
      } else if (type === 'critique_submitted') {
        setMessages((prev) => [
          ...prev,
          {
            id: `sse-cq-${Date.now()}`,
            role: 'assistant',
            content: '',
            timestamp: new Date().toISOString(),
            card: {
              kind: 'critique',
              target: typeof payload.target === 'string' ? payload.target : '',
              scores: Array.isArray(payload.scores) ? (payload.scores as never) : [],
              summary: typeof payload.summary === 'string' ? payload.summary : '',
              recommendations: Array.isArray(payload.recommendations) ? (payload.recommendations as never) : [],
              agent: payload.agent === 'sentinel' ? 'sentinel' : 'webdev',
              phase: payload.phase === 'vibe' ? 'vibe' : 'wireframes',
            },
          },
        ])
      } else if (type === 'screenshot_taken' && typeof payload.savedPath === 'string') {
        const dims = (payload.dims || {}) as { width?: number; height?: number }
        setMessages((prev) => [
          ...prev,
          {
            id: `sse-shot-${Date.now()}`,
            role: 'assistant',
            content: '',
            timestamp: new Date().toISOString(),
            card: {
              kind: 'screenshot',
              savedPath: payload.savedPath as string,
              target: typeof payload.target === 'string' ? payload.target : '',
              frame: (payload.frame === 'tablet' || payload.frame === 'mobile' ? payload.frame : 'desktop') as 'desktop' | 'tablet' | 'mobile',
              dims: { width: dims.width ?? 1280, height: dims.height ?? 800 },
            },
          },
        ])
      } else if (type === 'apply_patch_complete' && typeof payload.filename === 'string' && typeof payload.diff === 'string') {
        setMessages((prev) => [
          ...prev,
          {
            id: `sse-patch-${Date.now()}`,
            role: 'assistant',
            content: '',
            timestamp: new Date().toISOString(),
            card: {
              kind: 'apply_patch',
              filename: payload.filename as string,
              editKind: typeof payload.editKind === 'string' ? payload.editKind : 'edit',
              anchor: typeof payload.anchor === 'string' ? payload.anchor : '(no-selector)',
              affected: typeof payload.affected === 'number' ? payload.affected : 0,
              diff: payload.diff as string,
            },
          },
        ])
      } else if (type === 'mcp_chat_echo') {
        const userText = typeof payload.userText === 'string' ? payload.userText : ''
        const assistantText = typeof payload.assistantText === 'string' ? payload.assistantText : ''
        const tail = messagesRef.current.slice(-4)
        const userIsNew = !!userText && !tail.some((m) => m.role === 'user' && m.content === userText)
        const assistantIsNew = !!assistantText && !tail.some((m) => m.role === 'assistant' && m.content === assistantText)
        if (userIsNew || assistantIsNew) {
          const ts = new Date().toISOString()
          setMessages((prev) => [
            ...prev,
            ...(userIsNew ? [{ id: `sse-echo-u-${Date.now()}`, role: 'user' as const, content: userText, timestamp: ts }] : []),
            ...(assistantIsNew ? [{ id: `sse-echo-a-${Date.now()}`, role: 'assistant' as const, content: assistantText, timestamp: ts }] : []),
          ])
        }
      } else if (type === 'assets_updated') {
        void refreshSessionAssets()
      } else if (type === 'cd_snackbar' && typeof payload.message === 'string') {
        setNotice({ text: payload.message })
      }
    })
  }, [sessionId, refreshStatus, refreshSessionAssets, openVibeInPlace, openDesignSystemInPlace])

  // ── Host action dispatcher (from FigCraft's Assets panel, Libraries view, and File ▸ Save As) ──
  const hostActionRef = useRef<(action: string, payload: Record<string, unknown>) => void>(() => {})
  hostActionRef.current = (action, payload) => {
    if (action === 'page.open') {
      const id = String(payload.id || '')
      if (id) void openVibeInPlace(id)
    } else if (action === 'library.open') {
      const id = String(payload.id || '')
      if (id === 'design-system') void openDesignSystemInPlace()
      else if (id) void openCustomFigcraftInPlace(id)
    } else if (action === 'library.enable') {
      const id = String(payload.id || '')
      const path = String(payload.path || '')
      if (id || path) void enableSessionLibrary(id, path)
    } else if (action === 'library.published') {
      // Sync tokens.css & DESIGN-SYSTEM.md if user published directly inside FigCraft's Libraries view
      setTimeout(async () => {
        if (activeDocRef.current === 'design-system') {
          await fetch('/api/canvas/design-system/publish', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sessionId }),
          }).catch(() => {})
        }
        const st = await refreshStatus()
        pushHostCatalog(st)
      }, 600)
    } else if (action === 'file.saveAs') {
      const suggestedRaw = String(payload.suggestedName || workingNameRef.current || 'Untitled')
      const cleanStem = suggestedRaw
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\.(figcraft|fig|json)$/i, '')
        .replace(/[^a-zA-Z0-9._\-\s]/g, ' ')
        .trim()
        .replace(/\s+/g, '-')
      const fallbackStem = workingNameRef.current.replace(/\.figcraft$/i, '') || 'untitled'
      setSaveAsModal({
        filename: cleanStem || fallbackStem,
        destination: 'session',
        format: 'figcraft',
        publishAsLibrary: activeDocRef.current === 'design-system',
        saving: false,
        error: null,
      })
    }
  }

  const handleConfirmSaveAs = useCallback(async () => {
    if (!saveAsModal || saveAsModal.saving || !window.figcraft) return
    const stem = saveAsModal.filename
      .trim()
      .replace(/\.(figcraft|fig|json)$/i, '')
      .replace(/[\/\\:*?"<>|]/g, '-')
      .trim()
    if (!stem) {
      setSaveAsModal((m) => (m ? { ...m, error: 'Please enter a file name.' } : m))
      return
    }
    const ext = saveAsModal.destination === 'download' ? saveAsModal.format : 'figcraft'
    const fullName = `${stem}.${ext}`
    setSaveAsModal((m) => (m ? { ...m, saving: true, error: null } : m))
    try {
      let bytes: Uint8Array
      if (ext === 'fig') {
        const exp = unwrapExec(await window.figcraft.execute('file.export', { format: 'fig' }))
        if (typeof exp.data !== 'string') throw new Error('Could not export .fig bytes')
        bytes = b64ToBytes(exp.data)
      } else {
        if (saveAsModal.destination === 'session' && saveAsModal.publishAsLibrary) {
          await window.figcraft.execute('library.publish', { description: `Saved as ${fullName}` }).catch(() => {})
        }
        const saved = unwrapExec(await window.figcraft.execute('file.saveAs', { data: true }))
        if (typeof saved.data !== 'string') throw new Error('Could not encode .figcraft bytes')
        bytes = b64ToBytes(saved.data)
      }

      if (saveAsModal.destination === 'session') {
        const targetPage = activeDocRef.current === 'design-system' ? 'design-system' : activePageRef.current
        const r = await fetch(
          `/api/canvas/save?sessionId=${encodeURIComponent(sessionId)}&page=${encodeURIComponent(targetPage)}&file=${encodeURIComponent(fullName)}`,
          { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes.buffer as ArrayBuffer },
        )
        const data = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(data.error || `Save failed (${r.status})`)
        await window.figcraft.execute('file.markSaved', {}).catch(() => {})
        dirtyRef.current = false
        setDirty(false)
        setSaveAsModal(null)
        const st = await refreshStatus()
        pushHostCatalog(st)
        setNotice({
          text: `Saved ${fullName} into ${sessionId}/figma/${saveAsModal.publishAsLibrary ? ' (published as Session Library)' : ''}.`,
        })
      } else {
        const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/octet-stream' })
        if (typeof window.showSaveFilePicker === 'function') {
          try {
            const handle = await window.showSaveFilePicker({
              suggestedName: fullName,
              types: [
                {
                  description: ext === 'fig' ? 'Figma File (.fig)' : 'FigCraft Document (.figcraft)',
                  accept: { 'application/octet-stream': [`.${ext}`] },
                },
              ],
            })
            const writable = await handle.createWritable()
            await writable.write(blob)
            await writable.close()
          } catch (pickerErr) {
            if ((pickerErr as { name?: string })?.name === 'AbortError') {
              setSaveAsModal((m) => (m ? { ...m, saving: false } : m))
              return
            }
            const a = document.createElement('a')
            a.href = URL.createObjectURL(blob)
            a.download = fullName
            a.click()
            setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
          }
        } else {
          const a = document.createElement('a')
          a.href = URL.createObjectURL(blob)
          a.download = fullName
          a.click()
          setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
        }
        setSaveAsModal(null)
        setNotice({ text: `Downloaded ${fullName}.` })
      }
    } catch (e) {
      setSaveAsModal((m) => (m ? { ...m, saving: false, error: e instanceof Error ? e.message : String(e) } : m))
    }
  }, [saveAsModal, sessionId, refreshStatus, pushHostCatalog])

  // ── Boot FigCraft WASM editor ONCE per mount ──────────────────────────────
  const openInitialRef = useRef<() => Promise<void>>(async () => {})
  openInitialRef.current = async () => {
    if (initialDoc === 'design-system') {
      if (generateFrom) {
        await handleGenerateDesignSystem(generateFrom, { closeCurrent: false })
        return
      }
      const r = await fetch(`/api/canvas/design-system?sessionId=${encodeURIComponent(sessionId)}`, { cache: 'no-store' })
      const data = await r.json().catch(() => ({}))
      if (r.ok && data.exists) {
        await openDesignSystemInPlace({ closeCurrent: false })
      } else {
        const st = await refreshStatus()
        const fallbackVibe = st?.vibes[0]?.page
        if (fallbackVibe) await handleGenerateDesignSystem(fallbackVibe, { closeCurrent: false })
        else setStatus({ kind: 'failed', text: 'No vibes exist yet in this session to generate a Design System from.' })
      }
    } else {
      await openVibeInPlace(initialPage, { closeCurrent: false })
    }
  }

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || window.__oskarCanvasStarted) return
    window.__oskarCanvasStarted = true
    const recovering = !!localStorage.getItem(RECOVERY_KEY)
    if (recovering) {
      setNotice({
        text: 'The canvas stopped last time. FigCraft reopened the unsaved changes it kept; save to keep them in the working copy.',
      })
    }

    canvas.addEventListener('figcraft:ready', () => {
      editorReadyRef.current = true
      editorTheme(themeRef.current)
      pushHostCatalog(canvasStatusRef.current)
      if (recovering) {
        setStatus({ kind: 'ready' })
        return
      }
      openInitialRef.current().catch((e) =>
        setStatus({ kind: 'failed', text: `The canvas couldn't open: ${e instanceof Error ? e.message : e}` }),
      )
    })

    canvas.addEventListener('figcraft:hostAction', (e: Event) => {
      const detail = (e as CustomEvent).detail as { action?: string; payload?: Record<string, unknown> } | undefined
      if (detail?.action) hostActionRef.current(detail.action, detail.payload || {})
    })

    canvas.addEventListener('figcraft:dirty', (e: Event) => {
      const d = !!(e as CustomEvent).detail?.dirty
      dirtyRef.current = d
      setDirty(d)
    })

    canvas.addEventListener('figcraft:failed', (e: Event) => {
      const d = (e as CustomEvent).detail
      if (d?.id) setNotice({ text: 'A save was not stored. Your changes are still on the canvas; save again.' })
      else setStatus({ kind: 'failed', text: `The canvas couldn't start: ${typeof d === 'string' ? d : JSON.stringify(d)}` })
    })

    canvas.addEventListener('figcraft:save', async (e: Event) => {
      const d = (e as CustomEvent).detail as { name: string; bytes: ArrayBuffer; saveAs: boolean; id?: string }
      if (!d.id) {
        const a = document.createElement('a')
        a.href = URL.createObjectURL(new Blob([d.bytes]))
        a.download = d.name
        a.click()
        setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
        return
      }
      const own = d.name.toLowerCase() === workingNameRef.current.toLowerCase()
      const targetPage = activeDocRef.current === 'design-system' ? 'design-system' : activePageRef.current
      const r = await fetch(
        `/api/canvas/save?sessionId=${encodeURIComponent(sessionId)}&page=${encodeURIComponent(targetPage)}${own ? '' : `&file=${encodeURIComponent(d.name)}`}`,
        { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: d.bytes },
      )
      if (r.ok && !own) setNotice({ text: `Saved ${d.name.replace(/\.[^.]*$/, '')}.figcraft into the session's figma folder.` })
      if (r.ok) {
        canvas.dispatchEvent(new CustomEvent('figcraft:saved', { detail: { id: d.id } }))
        refreshStatus().then((st) => pushHostCatalog(st))
      } else {
        setNotice({ text: `The working copy was not saved (${r.status}). Your changes are still on the canvas.` })
      }
    })

    const onCanvasPointerUp = () => {
      setTimeout(refreshSelectionBadge, 180)
    }
    canvas.addEventListener('pointerup', onCanvasPointerUp)

    const observer = new MutationObserver(() => {
      if (!document.getElementById('figcraft_stopped')) return
      observer.disconnect()
      dirtyRef.current = false
      setStatus({
        kind: 'stopped',
        text: 'The canvas stopped on an internal error. Your unsaved changes are kept; the page reopens in a moment.',
      })
      setTimeout(() => window.location.reload(), 2500)
    })
    observer.observe(document.body, { childList: true, subtree: true })

    ;(async () => {
      try {
        const v = (await (await fetch('/__figcraft__/VERSION', { cache: 'no-store' })).text()).trim()
        const load = new Function('u', 'return import(u)') as (u: string) => Promise<{ default: (o: unknown) => Promise<unknown> }>
        const mod = await load(`/__figcraft__/figcraft-web.js?v=${v}`)
        await mod.default({ module_or_path: `/__figcraft__/figcraft-web_bg.wasm?v=${v}` })
      } catch (e) {
        setStatus({ kind: 'failed', text: `The canvas couldn't start: ${e instanceof Error ? e.message : e}` })
      }
    })()

    return () => {
      canvas.removeEventListener('pointerup', onCanvasPointerUp)
    }
  }, [sessionId, refreshStatus, refreshSelectionBadge])

  // Gentle periodic selection badge refresh while ready
  useEffect(() => {
    const id = setInterval(() => {
      if (editorReadyRef.current && document.visibilityState === 'visible') refreshSelectionBadge()
    }, 3000)
    return () => clearInterval(id)
  }, [refreshSelectionBadge])

  // Handle DesignSystemCard submitted inside Canvas chat
  const handleDesignSystemSelected = useCallback(
    (vibeSlug: string) => {
      if (!vibeSlug) return
      const slug = vibeSlug.toLowerCase()
      const match = canvasStatus?.vibes.find(
        (v) => v.filename.toLowerCase().includes(slug) || v.name.toLowerCase().includes(slug),
      )
      if (match) void handleGenerateDesignSystem(match.page)
    },
    [canvasStatus, handleGenerateDesignSystem],
  )

  // ── Session Assets → FigCraft Canvas placement / fill / upload ──────────
  const handlePlaceAssetOnCanvas = useCallback(
    async (asset: StudioAssetItem) => {
      if (!window.figcraft || !editorReadyRef.current) return
      setBusyAsset(asset.filename)
      try {
        const res = await fetch(asset.path)
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const buf = await res.arrayBuffer()
        await window.figcraft.execute('image.place', {
          data: b64(buf),
          name: asset.filename,
          mode: 'fill',
        })
        setNotice({ text: `Placed ${asset.filename} onto the canvas.` })
        setTimeout(refreshSelectionBadge, 200)
      } catch (e) {
        setNotice({ text: `Could not place ${asset.filename}: ${e instanceof Error ? e.message : e}` })
      } finally {
        setBusyAsset(null)
      }
    },
    [refreshSelectionBadge],
  )

  const handleFillSelectedWithAsset = useCallback(
    async (asset: StudioAssetItem) => {
      if (!window.figcraft || !editorReadyRef.current || selectedNodeIds.length === 0) return
      const targetId = selectedNodeIds[0]
      setBusyAsset(asset.filename)
      try {
        const res = await fetch(asset.path)
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = b64(await res.arrayBuffer())
        // Try image.replace first (preserves crop/filters on existing image layers);
        // fall back to image.place({ target }) for shapes/frames without an image fill.
        try {
          await window.figcraft.execute('image.replace', { ids: [targetId], data })
        } catch {
          await window.figcraft.execute('image.place', { target: targetId, data, mode: 'fill' })
        }
        setNotice({ text: `Applied ${asset.filename} to selected layer.` })
        setTimeout(refreshSelectionBadge, 200)
      } catch (e) {
        setNotice({ text: `Could not fill layer with ${asset.filename}: ${e instanceof Error ? e.message : e}` })
      } finally {
        setBusyAsset(null)
      }
    },
    [selectedNodeIds, refreshSelectionBadge],
  )

  const handleUploadSessionAssets = useCallback(
    async (files: FileList) => {
      let uploaded = 0
      for (const file of Array.from(files)) {
        try {
          const fd = new FormData()
          fd.append('file', file)
          fd.append('sessionId', sessionId)
          const r = await fetch('/api/upload', { method: 'POST', body: fd })
          if (r.ok) uploaded++
        } catch {
          /* continue with remaining files */
        }
      }
      if (uploaded > 0) {
        await refreshSessionAssets()
        setNotice({ text: `Uploaded ${uploaded} asset${uploaded > 1 ? 's' : ''} into ${sessionId}.` })
      }
    },
    [sessionId, refreshSessionAssets],
  )

  const sidebarHeaderLeft = (
    <ChatToggleGroup
      value={sidebarTab}
      onChange={(v) => setSidebarTab(v as 'chat' | 'assets')}
      options={[
        { value: 'chat', label: 'Briefing' },
        { value: 'assets', label: `Assets (${sessionAssets.length})` },
      ]}
      activeColor="var(--accent, #3B82F6)"
    />
  )

  const sidebarHeaderRight = (
    <ChatToggleGroup
      value={chatExpanded ? 'wide' : 'narrow'}
      onChange={(v) => setChatExpanded(v === 'wide')}
      options={[
        { value: 'narrow', label: 'Narrow' },
        { value: 'wide', label: 'Wide' },
      ]}
      activeColor="var(--text-muted, #6B7280)"
    />
  )

  return (
    <div
      style={{
        width: '100vw',
        height: '100vh',
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: 'var(--bg-app)',
        padding: 'var(--padding-app)',
        gap: 'var(--gap-app)',
      }}
    >
      <div className="bento-card" style={{ height: '64px', flexShrink: 0 }}>
        <TopBar
          sessionId={sessionId}
          billingMode={billingMode}
          onBillingChange={handleBilling}
          modelSwitch={modelSwitch}
          onModelSwitch={handleModelSwitch}
          theme={theme}
          onThemeChange={setTheme}
          usageRefreshTrigger={messages.length}
          left={<StudioLogo sessionName={businessName || sessionId} />}
          tabs={<StudioTabs layoutMode="3-panel" onLayoutChange={leaveTo} theme={theme} />}
          right={
            <button
              type="button"
              onClick={() => leaveTo('gallery')}
              title={dirty ? 'Unsaved changes: the browser asks before leaving' : 'Back to the Gallery'}
              style={{
                fontSize: 10,
                fontWeight: 700,
                letterSpacing: '0.05em',
                color: 'var(--text-main)',
                background: 'transparent',
                border: '1px solid var(--border-card)',
                borderRadius: 6,
                padding: '6px 12px',
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              ← EXIT
            </button>
          }
        />
      </div>

      {notice && (
        <div
          role="status"
          className="bento-card"
          style={{
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            padding: '8px 16px',
            fontSize: 12,
            color: 'var(--text-main)',
          }}
        >
          <span style={{ flex: 1 }}>{notice.text}</span>
          {notice.action && (
            <button
              type="button"
              onClick={notice.action.onClick}
              style={{
                fontSize: 11,
                fontWeight: 700,
                padding: '4px 10px',
                borderRadius: 6,
                border: 'none',
                background: 'var(--brand-green-bright, #15B981)',
                color: 'var(--text-on-brand, #04130d)',
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              {notice.action.label}
            </button>
          )}
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss"
            style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', fontSize: 14 }}
          >
            ×
          </button>
        </div>
      )}

      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: 'grid',
          gridTemplateColumns: 'repeat(12, 1fr)',
          gridAutoRows: 'minmax(0, 1fr)',
          gap: 'var(--gap-app)',
        }}
      >
        <div
          className="bento-card"
          style={{
            gridColumn: chatExpanded ? '1 / span 6' : '1 / span 3',
            overflow: 'hidden',
            display: 'flex',
            minHeight: 0,
            minWidth: 0,
          }}
        >
          {sidebarTab === 'assets' ? (
            <StudioAssetsPanel
              sessionId={sessionId}
              assets={sessionAssets}
              headerLeft={sidebarHeaderLeft}
              headerRight={sidebarHeaderRight}
              compact={!chatExpanded}
              hasCanvasSelection={selectedNodeIds.length > 0}
              selectedLabel={selectedNodeIds.length > 0 ? contextBadge : null}
              busyAsset={busyAsset}
              onPlaceOnCanvas={handlePlaceAssetOnCanvas}
              onFillSelected={handleFillSelectedWithAsset}
              onUploadFiles={handleUploadSessionAssets}
              onAskCDAboutAsset={(asset) => {
                setSidebarTab('chat')
                askCD(`Let's look at \`${asset.filename}\` (at \`public${asset.path}\`) for this canvas — where should we use it or how should we treat it?`)
              }}
            />
          ) : (
            <ConversationPanel
              messages={messages}
              onSendMessage={askCD}
              isLoading={isCDLoading}
              layoutMode="2-panel"
              sessionId={sessionId}
              currentModel={currentModel}
              compact={!chatExpanded}
              contextBadge={contextBadge}
              queuedMessages={queuedChat.map((q) => q.text || '(attached image)')}
              onCancelQueued={(idx) => setQueuedChat((q) => q.filter((_, i) => i !== idx))}
              onTriggerBuildAll={() => askCD('Build all vibes — looks good.')}
              onDesignSystemSelected={handleDesignSystemSelected}
              headerLeft={sidebarHeaderLeft}
              headerRight={sidebarHeaderRight}
              emptyHint={
                activeDoc === 'design-system'
                  ? 'Ask CD about your Material 3 tokens, contrast, or components.'
                  : 'Ask CD about the selected layer or page on the canvas.'
              }
              placeholder={
                activeDoc === 'design-system'
                  ? 'Ask CD about this Design System (paste image/PDF)…'
                  : 'Ask CD about this page — live selection attached…'
              }
            />
          )}
        </div>

        <div
          className="bento-card"
          style={{
            gridColumn: chatExpanded ? '7 / span 6' : '4 / span 9',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            minHeight: 0,
          }}
        >
          {/* Dedicated Studio Canvas Toolbar — Document Switcher + Mode Info + Publish/Sync */}
          <div
            style={{
              height: 44,
              flexShrink: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              padding: '0 14px',
              borderBottom: '1px solid var(--border-card)',
              background: 'var(--bg-card)',
              position: 'relative',
              zIndex: 40,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
              <CanvasDocSwitcher
                sessionId={sessionId}
                brandName={businessName || sessionId}
                activeDoc={activeDoc}
                activePage={activePage}
                dirty={dirty}
                status={canvasStatus}
                busyAction={busyAction}
                onSelectVibe={(p) => openVibeInPlace(p)}
                onSelectDesignSystem={() => openDesignSystemInPlace()}
                onGenerateDesignSystem={(p) => handleGenerateDesignSystem(p)}
              />
              <span
                style={{
                  fontSize: 11,
                  color: 'var(--text-muted)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {activeDoc === 'design-system'
                  ? `Material 3 Library · ${canvasStatus?.designSystem.meta?.counts?.pages || 7} pages · ${canvasStatus?.designSystem.meta?.counts?.variables || 0} tokens · tokens.css`
                  : `Vibe Canvas · 1440 / 768 / 390`}
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
              {activeDoc === 'vibe' && (
                <button
                  type="button"
                  disabled={!!busyAction || status.kind !== 'ready'}
                  onClick={() =>
                    canvasStatus?.designSystem.exists
                      ? openDesignSystemInPlace()
                      : handleGenerateDesignSystem(activePage)
                  }
                  title={
                    canvasStatus?.designSystem.exists
                      ? 'Switch in-place to the session Material 3 Design System'
                      : 'Generate a 7-page Material 3 Design System + tokens.css from this vibe'
                  }
                  style={{
                    fontSize: 10.5,
                    fontWeight: 700,
                    letterSpacing: '0.04em',
                    color: 'var(--brand-green-bright, #15B981)',
                    background: 'color-mix(in srgb, var(--brand-green-bright, #15B981) 12%, transparent)',
                    border: '1px solid color-mix(in srgb, var(--brand-green-bright, #15B981) 42%, var(--border-card))',
                    borderRadius: 6,
                    padding: '5px 10px',
                    cursor: busyAction ? 'wait' : 'pointer',
                    whiteSpace: 'nowrap',
                    fontFamily: 'inherit',
                  }}
                >
                  {canvasStatus?.designSystem.exists
                    ? `✦ Design System v${canvasStatus.designSystem.meta?.version || 1}`
                    : '✦ Create Design System'}
                </button>
              )}

              {activeDoc === 'design-system' ? (
                <button
                  type="button"
                  disabled={!!busyAction || status.kind !== 'ready'}
                  onClick={handlePublishDesignSystem}
                  title="Export FigCraft variables & styles → regenerate tokens.css + DESIGN-SYSTEM.md and flag drifted pages"
                  style={{
                    fontSize: 10.5,
                    fontWeight: 700,
                    letterSpacing: '0.05em',
                    color: 'var(--text-on-brand, #04130d)',
                    background: 'var(--brand-green-bright, #15B981)',
                    border: 'none',
                    borderRadius: 6,
                    padding: '6px 12px',
                    cursor: busyAction ? 'wait' : 'pointer',
                    whiteSpace: 'nowrap',
                    fontFamily: 'inherit',
                  }}
                >
                  {busyAction ? busyAction.toUpperCase() : '✦ PUBLISH SYSTEM'}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!!busyAction || status.kind !== 'ready'}
                  onClick={handleSyncToHtml}
                  title="Save working copy, diff edits against baseline, and hand changes to WebDev to update the HTML"
                  style={{
                    fontSize: 10.5,
                    fontWeight: 700,
                    letterSpacing: '0.05em',
                    color: dirty ? 'var(--text-on-brand, #04130d)' : 'var(--text-main)',
                    background: dirty ? 'var(--brand-green-bright, #15B981)' : 'var(--bg-app)',
                    border: dirty ? '1px solid var(--brand-green-bright, #15B981)' : '1px solid var(--border-card)',
                    borderRadius: 6,
                    padding: '6px 12px',
                    cursor: busyAction ? 'wait' : 'pointer',
                    whiteSpace: 'nowrap',
                    fontFamily: 'inherit',
                  }}
                >
                  {busyAction ? busyAction.toUpperCase() : 'BUILD HTML'}
                </button>
              )}
            </div>
          </div>

          <div ref={stageRef} style={{ flex: 1, position: 'relative', overflow: 'hidden', minHeight: 0 }}>
          <canvas
            id="figcraft_canvas"
            ref={canvasRef}
            data-host="page"
            data-save="managed"
            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', touchAction: 'none' }}
          />
          {saveAsModal && (
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Save As"
              onKeyDown={(e) => {
                if (e.key === 'Escape' && !saveAsModal.saving) setSaveAsModal(null)
              }}
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 24,
                zIndex: 30,
                background: 'rgba(0, 0, 0, 0.48)',
                backdropFilter: 'blur(3px)',
              }}
            >
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  void handleConfirmSaveAs()
                }}
                style={{
                  width: '100%',
                  maxWidth: 420,
                  height: 'auto',
                  alignSelf: 'center',
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-card)',
                  borderRadius: 'var(--radius-card, 12px)',
                  padding: 22,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 14,
                  fontSize: 12.5,
                  color: 'var(--text-main)',
                  boxShadow: '0 20px 50px rgba(0, 0, 0, 0.35)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>Save As</div>
                  <button
                    type="button"
                    disabled={saveAsModal.saving}
                    onClick={() => setSaveAsModal(null)}
                    aria-label="Close Save As"
                    style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', fontSize: 16 }}
                  >
                    ×
                  </button>
                </div>

                <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)' }}>File name</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <input
                      autoFocus
                      type="text"
                      value={saveAsModal.filename}
                      disabled={saveAsModal.saving}
                      onChange={(e) => setSaveAsModal((m) => (m ? { ...m, filename: e.target.value, error: null } : m))}
                      placeholder="my-design"
                      style={{
                        flex: 1,
                        padding: '8px 10px',
                        borderRadius: 6,
                        border: '1px solid var(--border-card)',
                        background: 'var(--bg-app)',
                        color: 'var(--text-main)',
                        fontSize: 12.5,
                        fontFamily: 'inherit',
                      }}
                    />
                    <span style={{ fontSize: 11.5, color: 'var(--text-muted)', fontFamily: 'monospace' }}>
                      .{saveAsModal.destination === 'download' ? saveAsModal.format : 'figcraft'}
                    </span>
                  </div>
                </label>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)' }}>Destination</span>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    <button
                      type="button"
                      disabled={saveAsModal.saving}
                      onClick={() => setSaveAsModal((m) => (m ? { ...m, destination: 'session', format: 'figcraft' } : m))}
                      style={{
                        padding: '8px 10px',
                        borderRadius: 6,
                        border:
                          saveAsModal.destination === 'session'
                            ? '1px solid var(--brand-green-bright, #15B981)'
                            : '1px solid var(--border-card)',
                        background:
                          saveAsModal.destination === 'session'
                            ? 'color-mix(in srgb, var(--brand-green-bright, #15B981) 14%, transparent)'
                            : 'var(--bg-app)',
                        color: 'var(--text-main)',
                        fontSize: 11.5,
                        fontWeight: 600,
                        cursor: 'pointer',
                        fontFamily: 'inherit',
                        textAlign: 'left',
                      }}
                    >
                      Session figma/ folder
                    </button>
                    <button
                      type="button"
                      disabled={saveAsModal.saving}
                      onClick={() => setSaveAsModal((m) => (m ? { ...m, destination: 'download' } : m))}
                      style={{
                        padding: '8px 10px',
                        borderRadius: 6,
                        border:
                          saveAsModal.destination === 'download'
                            ? '1px solid var(--brand-green-bright, #15B981)'
                            : '1px solid var(--border-card)',
                        background:
                          saveAsModal.destination === 'download'
                            ? 'color-mix(in srgb, var(--brand-green-bright, #15B981) 14%, transparent)'
                            : 'var(--bg-app)',
                        color: 'var(--text-main)',
                        fontSize: 11.5,
                        fontWeight: 600,
                        cursor: 'pointer',
                        fontFamily: 'inherit',
                        textAlign: 'left',
                      }}
                    >
                      Download to computer
                    </button>
                  </div>
                </div>

                {saveAsModal.destination === 'session' ? (
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 12, color: 'var(--text-muted)' }}>
                    <input
                      type="checkbox"
                      checked={saveAsModal.publishAsLibrary}
                      disabled={saveAsModal.saving}
                      onChange={(e) => setSaveAsModal((m) => (m ? { ...m, publishAsLibrary: e.target.checked } : m))}
                    />
                    <span>Publish as Session Library (mountable from Assets &amp; Libraries)</span>
                  </label>
                ) : (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)' }}>Format</span>
                    {(['figcraft', 'fig'] as const).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        disabled={saveAsModal.saving}
                        onClick={() => setSaveAsModal((m) => (m ? { ...m, format: fmt } : m))}
                        style={{
                          padding: '5px 10px',
                          borderRadius: 5,
                          border:
                            saveAsModal.format === fmt
                              ? '1px solid var(--brand-green-bright, #15B981)'
                              : '1px solid var(--border-card)',
                          background:
                            saveAsModal.format === fmt
                              ? 'color-mix(in srgb, var(--brand-green-bright, #15B981) 14%, transparent)'
                              : 'transparent',
                          color: 'var(--text-main)',
                          fontSize: 11.5,
                          fontWeight: 600,
                          cursor: 'pointer',
                          fontFamily: 'inherit',
                        }}
                      >
                        .{fmt}
                      </button>
                    ))}
                  </div>
                )}

                {saveAsModal.error && (
                  <div style={{ fontSize: 11.5, color: '#ef4444' }}>{saveAsModal.error}</div>
                )}

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
                  <button
                    type="button"
                    disabled={saveAsModal.saving}
                    onClick={() => setSaveAsModal(null)}
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      letterSpacing: '0.04em',
                      padding: '7px 14px',
                      borderRadius: 6,
                      border: '1px solid var(--border-card)',
                      background: 'transparent',
                      color: 'var(--text-main)',
                      cursor: 'pointer',
                      fontFamily: 'inherit',
                    }}
                  >
                    CANCEL
                  </button>
                  <button
                    type="submit"
                    disabled={saveAsModal.saving}
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      letterSpacing: '0.05em',
                      padding: '7px 16px',
                      borderRadius: 6,
                      border: 'none',
                      background: 'var(--brand-green-bright, #15B981)',
                      color: 'var(--text-on-brand, #04130d)',
                      cursor: saveAsModal.saving ? 'wait' : 'pointer',
                      fontFamily: 'inherit',
                    }}
                  >
                    {saveAsModal.saving
                      ? 'SAVING…'
                      : saveAsModal.destination === 'session'
                        ? 'SAVE TO SESSION'
                        : 'DOWNLOAD FILE'}
                  </button>
                </div>
              </form>
            </div>
          )}
          {fontGate && (
            <div
              role="dialog"
              aria-label="Fonts installed on this computer"
              style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, zIndex: 2 }}
            >
              <div
                style={{
                  maxWidth: 420,
                  alignSelf: 'center',
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-card)',
                  borderRadius: 'var(--radius-card, 12px)',
                  boxShadow: '0 20px 50px rgba(0, 0, 0, 0.35)',
                  padding: 24,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 16,
                  fontSize: 13,
                  color: 'var(--text-main)',
                }}
              >
                <div style={{ fontWeight: 700 }}>This page uses fonts installed on this Mac</div>
                <div style={{ color: 'var(--text-muted)', lineHeight: 1.5 }}>
                  {fontGate.families.join(', ')}. The canvas needs them to measure the text as the page does; Chrome asks once and remembers.
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    autoFocus
                    onClick={async () => {
                      await window.figcraft?.askLocalFonts?.().catch(() => 0)
                      const g = fontGate
                      setFontGate(null)
                      g.done()
                    }}
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      letterSpacing: '0.05em',
                      padding: '8px 14px',
                      borderRadius: 6,
                      border: 'none',
                      cursor: 'pointer',
                      background: 'var(--brand-green-bright)',
                      color: 'var(--text-on-brand)',
                    }}
                  >
                    USE THIS MAC&apos;S FONTS
                  </button>
                  <button
                    onClick={() => {
                      const g = fontGate
                      setFontGate(null)
                      setNotice({
                        text: `Opened without ${g.families.join(', ')}: FigCraft draws that text in a built-in face, and its measures can differ from the page.`,
                      })
                      g.done()
                    }}
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      letterSpacing: '0.05em',
                      padding: '8px 14px',
                      borderRadius: 6,
                      border: '1px solid var(--border-card)',
                      cursor: 'pointer',
                      background: 'transparent',
                      color: 'var(--text-main)',
                    }}
                  >
                    OPEN WITHOUT
                  </button>
                </div>
              </div>
            </div>
          )}
          {status.kind !== 'ready' && !fontGate && (
            <div
              id="canvas-status"
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 24,
                textAlign: 'center',
                color: status.kind === 'failed' ? 'var(--text-main)' : 'var(--text-muted)',
                fontSize: 13,
                pointerEvents: 'none',
                background: 'color-mix(in srgb, var(--bg-card) 78%, transparent)',
              }}
            >
              <div>
                <div>{status.text || 'Starting the canvas…'}{elapsed > 2 ? ` · ${Math.floor(elapsed / 60) ? `${Math.floor(elapsed / 60)}m ` : ''}${elapsed % 60}s` : ''}</div>
                {status.kind === 'walking' && elapsed > 4 && (
                  <div style={{ marginTop: 10, fontSize: 11.5, opacity: 0.75, maxWidth: 420, lineHeight: 1.5, margin: '10px auto 0' }}>
                    First open: the page is being walked at 1440 · 768 · 390 and its pictures packed
                    into the working copy — a media-heavy page can take 2–3 minutes. This happens
                    once; the copy is kept, and the next open is instant.
                  </div>
                )}
              </div>
            </div>
          )}
          </div>
        </div>
      </div>
      <MeasureRequests sessionId={sessionId} />
    </div>
  )
}
