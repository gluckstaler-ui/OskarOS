'use client'

/**
 * The Layers subtab's state (G, Nano Banana 3 plan, 17 Dec 2026): the selected picture's layers as the server keeps
 * them (lib/layers.ts, the image-op `layers`), the pick, and every action. Moving, fading, the eye, names and order
 * change here at once and are saved a moment later (the server rewrites the flat picture); merge, duplicate, extract,
 * flatten, the Photoshop file, the web export, the names and the model's edits go to the server and come back.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { LayerState, SourceImage } from '@/lib/types'

export type OthersView = 'all' | 'dim' | 'solo'

export interface LayersApi {
  /** The picture these layers belong to (its flat file), or null. */
  picture: string | null
  /** True when the picture has no layers yet. */
  flat: boolean
  layers: LayerState[]
  size: { width: number; height: number } | null
  picks: Set<number>
  view: OthersView
  /** Bumped whenever files change on disk, for cache-busting. */
  version: number
  busy: string | null
  error: string | null
  setView: (v: OthersView) => void
  pick: (i: number, add: boolean) => void
  clearPicks: () => void
  toggleEye: (i: number) => void
  moveBy: (dx: number, dy: number, save?: boolean) => void
  setOpacity: (o: number) => void
  rename: (i: number, name: string) => void
  reorder: (i: number, dir: 1 | -1) => void
  putBack: () => void
  remove: () => void
  merge: () => Promise<void>
  duplicate: () => Promise<void>
  extract: () => Promise<string | null>
  flatten: () => Promise<string | null>
  psd: () => Promise<string | null>
  web: () => Promise<string[]>
  edit: (prompt: string, size: '1K' | '2K') => Promise<void>
  add: (prompt: string, size: '1K' | '2K') => Promise<void>
  /** One picked layer into several. */
  splitLayer: (prompt: string, size: '1K' | '2K') => Promise<void>
  /** One thing out of the picked layer (or the background) as its own layer, the hole filled in. */
  cut: (subject: string) => Promise<void>
  /** The picked layer's file replaced by a version of it (Camera Raw). */
  replaceFile: (i: number, file: string) => void
  split: (prompt: string, size: '1K' | '2K') => Promise<string | null>
  generate: (prompt: string, size: '1K' | '2K', ratio: string) => Promise<string | null>
}

export function useLayers(sessionId: string | null | undefined, image: SourceImage | null, onFilesChanged: () => void): LayersApi {
  const picture = image?.filename || null
  const [layers, setLayers] = useState<LayerState[]>([])
  const [flat, setFlat] = useState(true)
  const [size, setSize] = useState<{ width: number; height: number } | null>(null)
  const [picks, setPicks] = useState<Set<number>>(new Set())
  const [view, setView] = useState<OthersView>('dim')
  const [version, setVersion] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const latest = useRef<LayerState[]>([])
  latest.current = layers

  const op = useCallback(async (params: Record<string, unknown>, file = picture) => {
    const r = await fetch('/api/mcp/image-ops', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, filename: file, operation: 'layers', params }),
    })
    const j = await r.json().catch(() => ({}))
    if (!r.ok || !j.ok) throw new Error(j.error || `HTTP ${r.status}`)
    return j as { outputs: Array<{ filename: string } | string>; layers: { layers: LayerState[]; files: string[]; width: number; height: number } }
  }, [sessionId, picture])

  // load the picture's layers when it changes
  useEffect(() => {
    setPicks(new Set())
    setError(null)
    if (!sessionId || !picture) { setLayers([]); setFlat(true); setSize(null); return }
    let gone = false
    op({ action: 'state' })
      .then((j) => { if (gone) return; setLayers(j.layers.layers); setSize({ width: j.layers.width, height: j.layers.height }); setFlat(!j.layers.layers.length) })
      .catch(() => { if (!gone) { setLayers([]); setFlat(true); setSize(null) } })
    return () => { gone = true }
  }, [sessionId, picture, op])

  /** A server action that hands back the new layers; files changed on disk. */
  const run = useCallback(async (label: string, params: Record<string, unknown>) => {
    if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; await op({ action: 'set', layers: latest.current }).catch(() => {}) }
    setBusy(label); setError(null)
    try {
      const j = await op(params)
      setLayers(j.layers.layers)
      setVersion((v) => v + 1)
      onFilesChanged()
      return j.layers.files
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      return null
    } finally {
      setBusy(null)
    }
  }, [op, onFilesChanged])

  /** A local change: shown at once, saved (flat picture rewritten) a moment later. */
  const change = useCallback((next: LayerState[], delay = 600) => {
    setLayers(next)
    latest.current = next // the save below may run before React has rendered (after an await it did: the old layers were saved)
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => {
      saveTimer.current = null
      op({ action: 'set', layers: latest.current })
        .then(() => { setVersion((v) => v + 1); onFilesChanged() })
        .catch((e) => setError(e instanceof Error ? e.message : String(e)))
    }, delay)
  }, [op, onFilesChanged])

  const pickList = () => [...picks].sort((a, b) => a - b)

  return {
    picture, flat, layers, size, picks, view, version, busy, error, setView,
    pick: (i, add) => setPicks((p) => {
      if (!add && p.size === 1 && p.has(i)) return new Set() // a second click lets it go
      const n = new Set(add ? p : [])
      if (add && p.has(i)) n.delete(i); else n.add(i)
      return n
    }),
    clearPicks: () => setPicks(new Set()),
    toggleEye: (i) => change(layers.map((l, k) => (k === i ? { ...l, hidden: !l.hidden } : l)), 0),
    moveBy: (dx, dy, save = true) => {
      const next = layers.map((l, k) => (picks.has(k) ? { ...l, dx: Math.round((l.dx || 0) + dx), dy: Math.round((l.dy || 0) + dy) } : l))
      if (save) change(next); else setLayers(next)
    },
    setOpacity: (o) => change(layers.map((l, k) => (picks.has(k) ? { ...l, opacity: o } : l))),
    rename: (i, name) => change(layers.map((l, k) => (k === i ? { ...l, name: name.trim().slice(0, 40) || l.name } : l)), 0),
    reorder: (i, dir) => {
      const j = i + dir
      if (j < 0 || j >= layers.length) return
      const next = [...layers]; [next[i], next[j]] = [next[j], next[i]]
      setPicks((p) => new Set([...p].map((k) => (k === i ? j : k === j ? i : k))))
      change(next, 0)
    },
    putBack: () => change(layers.map((l, k) => (picks.has(k) ? { ...l, dx: 0, dy: 0, opacity: undefined } : l)), 0),
    remove: () => {
      const next = layers.filter((_, k) => !picks.has(k))
      if (!next.length) return
      setPicks(new Set())
      change(next, 0)
    },
    merge: async () => { const f = await run('Merging…', { action: 'merge', indices: pickList() }); if (f) setPicks(new Set()) },
    duplicate: async () => { await run('Duplicating…', { action: 'duplicate', index: pickList()[0] }) },
    extract: async () => (await run('Saving as picture…', { action: 'extract', indices: pickList() }))?.[0] || null,
    flatten: async () => (await run('Flattening…', { action: 'flatten' }))?.[0] || null,
    psd: async () => (await run('Writing the Photoshop file…', { action: 'psd' }))?.[0] || null,
    web: async () => (await run('Writing the web layers…', { action: 'web' })) || [],
    edit: async (prompt, sz) => { await run(`Nano Banana 3 is changing ${picks.size} layer${picks.size > 1 ? 's' : ''}…`, { action: 'edit', indices: pickList(), prompt, size: sz }) },
    add: async (prompt, sz) => { await run('Nano Banana 3 is adding a layer…', { action: 'add', prompt, size: sz }) },
    splitLayer: async (prompt, sz) => { const i = pickList()[0]; if (await run(`Splitting ${layers[i]?.name || 'the layer'}… about a minute`, { action: 'split', index: i, prompt, size: sz })) setPicks(new Set()) },
    cut: async (subject) => { const i = pickList()[0] ?? 0; if (await run(`Cutting out ${subject}… about a minute`, { action: 'cut', index: i, subject })) setPicks(new Set([i + 1])) },
    replaceFile: (i, file) => change(layers.map((l, k) => (k === i ? { ...l, file, web: undefined } : l)), 0),
    split: async (prompt, sz) => {
      if (!picture || !image) return null
      setBusy('Splitting into layers… about two minutes'); setError(null)
      try {
        const r = await fetch('/api/edit-image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sourceImagePaths: [image.path.split('?')[0]], instruction: prompt, filename: `${picture.replace(/\.[^.]+$/, '')}-layers`,
            imageSize: sz, operation: 'edit', task: 'layer-decomposition', background: 'transparent', thinkingLevel: 'HIGH',
            sessionId, mode: 'edit', preset: 'Decompose Scene',
          }),
        })
        const j = await r.json().catch(() => ({}))
        if (!r.ok || !j.filename) throw new Error(j.error || `HTTP ${r.status}`)
        onFilesChanged()
        return j.filename as string
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
        return null
      } finally {
        setBusy(null)
      }
    },
    generate: async (prompt, sz, ratio) => {
      setBusy('Generating a layered scene… about two minutes'); setError(null)
      try {
        const r = await fetch('/api/edit-image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sourceImagePaths: [], instruction: prompt, filename: 'layered-scene', imageSize: sz, aspectRatio: ratio,
            operation: 'generate', task: 'layer-decomposition', background: 'transparent', thinkingLevel: 'HIGH',
            sessionId, mode: 'generate', preset: 'Generate Layers',
          }),
        })
        const j = await r.json().catch(() => ({}))
        if (!r.ok || !j.filename) throw new Error(j.error || `HTTP ${r.status}`)
        onFilesChanged()
        return j.filename as string
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
        return null
      } finally {
        setBusy(null)
      }
    },
  }
}
