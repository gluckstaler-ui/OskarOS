'use client'

/**
 * The picture open in the editor (18 Dec 2026): its layers and its history as the server keeps them (lib/layers.ts, the
 * image-op `layers`), what is in it to click, and every action. What the hand does (moving, fading, the eye, names,
 * order) shows at once and is saved a moment later; everything else comes back from the server as a new version.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { LayerState } from '@/lib/types'
import type { LayersAction, LayersResult } from '@/lib/layers'

export type Box = [number, number, number, number]
export interface Thing { label: string; box: Box; kind?: 'part' | 'area' }
export interface Work { label: string; since: number; tries: number; priority?: boolean }

const ROUTE = '/api/mcp/image-ops'
/** One action on the server. `long`: as a job there, asked for every two seconds (the model may take minutes). */
const call = async (sessionId: string, filename: string, params: LayersAction, long?: (refused: number, priority: boolean) => void): Promise<LayersResult> => {
  const r = await fetch(ROUTE, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId, filename, operation: 'layers', params, ...(long ? { job: true } : {}) }),
  })
  let j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || `The server answered ${r.status}`)
  for (let lost = 0; j.job || j.done === false; ) {
    const id: string = j.job || j.id
    await new Promise((ok) => setTimeout(ok, 2000))
    const a = await fetch(`${ROUTE}?job=${id}`, { cache: 'no-store' }).catch(() => null), b = a ? await a.json().catch(() => null) : null
    if (a?.status === 404) throw new Error(b?.error || 'The server lost this step.')
    if (!a?.ok || !b) { if (++lost > 30) throw new Error('The server does not answer.'); j = { job: id }; continue }
    lost = 0
    if (b.done) j = b
    else { long?.(b.refused || 0, !!b.priority); j = { job: id } }
  }
  if (!j.ok) throw new Error(j.error || 'Nothing came back')
  return j.layers
}
/** What only arranges what is there answers at once. */
const QUICK = new Set(['state', 'set', 'restore', 'duplicate', 'group', 'merge', 'image', 'open-psd'])

export function usePicture(sessionId: string, filename: string, onChanged: (picture: string) => void) {
  const [doc, setDoc] = useState<LayersResult | null>(null)
  const [layers, setLayers] = useState<LayerState[]>([])
  const [things, setThings] = useState<Thing[] | null>(null)
  const [looking, setLooking] = useState(false)
  const [blind, setBlind] = useState(false)
  const [work, setWork] = useState<Work | null>(null)
  const [error, setError] = useState<string | null>(null)
  const picture = useRef(filename), latest = useRef(layers), timer = useRef<{ t: ReturnType<typeof setTimeout>; note: string } | null>(null)
  latest.current = layers
  const queue = useRef<Promise<unknown>>(Promise.resolve())

  const take = useCallback((r: LayersResult) => {
    const made = r.picture !== picture.current
    picture.current = r.picture
    // a flat picture is one layer that is the file itself
    const ls: LayerState[] = r.layers.length ? r.layers : [{ id: '1', name: 'Background', file: r.picture, left: 0, top: 0, width: r.width, height: r.height }]
    setDoc(r); setLayers(ls); latest.current = ls
    return made
  }, [])

  useEffect(() => {
    let gone = false
    picture.current = filename
    setDoc(null); setLayers([]); setThings(null); setError(null)
    call(sessionId, filename, { action: /\.ps[db]$/i.test(filename) ? 'open-psd' : 'state' }).then((r) => { if (!gone) { take(r); if (r.notes?.length) setError(r.notes.join(' ')) } }).catch((e) => { if (!gone) setError(e.message) })
    return () => { gone = true }
  }, [sessionId, filename, take])

  /** One after the other: a save never overtakes the action before it. */
  const inTurn = useCallback(<T,>(job: () => Promise<T>): Promise<T> => {
    const p = queue.current.then(job, job)
    queue.current = p.catch(() => {})
    return p
  }, [])

  const flush = useCallback(() => {
    const t = timer.current
    if (!t) return
    clearTimeout(t.t); timer.current = null
    const wanted = latest.current
    void inTurn(async () => {
      try {
        const r = await call(sessionId, picture.current, { action: 'set', layers: wanted, note: t.note })
        // what the hand did meanwhile stays
        if (latest.current === wanted) take(r); else { picture.current = r.picture; setDoc(r) }
        onChanged(r.picture)
      } catch (e) { setError((e as Error).message) }
    })
  }, [sessionId, take, onChanged, inTurn])

  /** Shown now, saved a moment later. */
  const arrange = useCallback((next: LayerState[], note: string, wait = 500) => {
    setLayers(next); latest.current = next
    if (timer.current) clearTimeout(timer.current.t)
    timer.current = { note, t: setTimeout(flush, wait) }
  }, [flush])
  useEffect(() => flush, [flush])

  const run = useCallback(async (label: string, a: LayersAction): Promise<LayersResult | null> => {
    flush()
    setWork({ label, since: Date.now(), tries: 0 }); setError(null)
    try {
      const r = await inTurn(() => call(sessionId, picture.current, a, QUICK.has(a.action) ? undefined : (tries, priority) => setWork((w) => (w ? { ...w, tries, priority } : w))))
      take(r)
      onChanged(r.picture)
      return r
    } catch (e) {
      setError((e as Error).message)
      return null
    } finally { setWork(null) }
  }, [sessionId, take, flush, onChanged, inTurn])

  /** After something else saved the picture (Camera Raw). */
  const reopen = useCallback(async (f: string) => { picture.current = f; await run('Opening', { action: 'state' }) }, [run])

  /** What is in the picked layer (or in the picture), to click. */
  const asked = useRef('')
  const look = useCallback((layer: LayerState | null) => {
    const key = `${picture.current}|${layer?.file || ''}|${layer?.id || ''}`
    if (asked.current === key) return
    asked.current = key
    setLooking(true); setBlind(false)
    call(sessionId, picture.current, { action: 'objects', ...(layer && layer.file !== picture.current ? { layer: layer.id } : {}) })
      .then((r) => { if (asked.current === key) setThings(r.objects || []) })
      .catch(() => { if (asked.current === key) { setThings((t) => t || []); setBlind(true) } })
      .finally(() => { if (asked.current === key || !asked.current) setLooking(false) })
  }, [sessionId])

  return { doc, layers, things, looking, blind, lookAgain: (layer: LayerState | null) => { asked.current = ''; look(layer) }, work, error, setError, arrange, setLocal: (l: LayerState[]) => { setLayers(l); latest.current = l }, run, reopen, look, flush, picture: () => picture.current }
}

export type Picture = ReturnType<typeof usePicture>
