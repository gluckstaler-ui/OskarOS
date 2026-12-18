'use client'

/**
 * The picture open in the editor: its layers and history as the server keeps them (lib/layers.ts, the image-op
 * `layers`), what is in it to click, and every action.
 *
 * What the hand does is a function over the layers: it shows at once, is saved a moment later, and is laid again over
 * whatever the server brings back meanwhile. So nothing is locked while Nano Banana works, and going back in the
 * history shows at once too (every version comes with its layers).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { LayerState } from '@/lib/types'
import type { LayersAction, LayersResult } from '@/lib/layers'
import { around, type Rect } from './geometry'
import { Selector, type Lines } from './select'

export type Box = [number, number, number, number]
/** Something in a layer to point at. `lines`: its real outline, as soon as it is found. All 0–1 of the picture. */
export interface Thing { name: string; label: string; box: Box; kind?: 'part' | 'area'; lines?: Lines; /** A small picture of it, cut out once its outline is known. */ thumb?: string }
export interface Look { things: Thing[]; looking: boolean; blind: boolean }
/** A step the server is busy with, or will be. `at`: where in the picture it happens. */
export interface Job { id: number; label: string; since: number | null; tries: number; priority?: boolean; at?: Box }
type Change = (ls: LayerState[]) => LayerState[]
type Asked = (refused: number, priority: boolean) => void

const ROUTE = '/api/mcp/image-ops'
/** One action on the server. `long`: as a job there, asked for every second and a half (the model may take minutes). */
const call = async (sessionId: string, filename: string, params: LayersAction, o: { long?: Asked; label?: string; pixels?: Blob } = {}): Promise<LayersResult> => {
  const body = { sessionId, filename, operation: 'layers', params, ...(o.long ? { job: true, label: o.label } : {}) }
  let init: RequestInit
  if (o.pixels) { const f = new FormData(); f.set('body', JSON.stringify(body)); f.set('pixels', o.pixels); init = { method: 'POST', body: f } }
  else init = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
  const r = await fetch(ROUTE, init)
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || `The server answered ${r.status}`)
  if (j.job) return follow(j.job, o.long)
  if (!j.ok) throw new Error(j.error || 'Nothing came back')
  return j.layers
}
/** A step on the server, to its end. */
async function follow(id: string, long?: Asked): Promise<LayersResult> {
  let j: { ok?: boolean; error?: string; layers?: LayersResult } | null = null
  for (let lost = 0; !j; ) {
    await new Promise((ok) => setTimeout(ok, 1500))
    const a = await fetch(`${ROUTE}?job=${id}`, { cache: 'no-store' }).catch(() => null), b = a ? await a.json().catch(() => null) : null
    if (a?.status === 404) throw new Error(b?.error || 'The server lost this step.')
    if (!a?.ok || !b) { if (++lost > 40) throw new Error('The server does not answer.'); continue }
    lost = 0
    if (b.done) j = b
    else long?.(b.refused || 0, !!b.priority)
  }
  if (!j.ok || !j.layers) throw new Error(j.error || 'Nothing came back')
  return j.layers
}

const keyOf = (picture: string, l: LayerState | null) => (l ? [l.file, l.mask, l.angle, l.flipX, l.flipY].join('|') : picture)
const frameOf = (l: LayerState | null, W: number, H: number): Rect => { const r = l ? around([{ left: l.left!, top: l.top!, width: l.width!, height: l.height!, angle: l.angle }]) : { left: 0, top: 0, width: W, height: H }; return { left: r.left / W, top: r.top / H, width: r.width / W, height: r.height / H } }

export function usePicture(sessionId: string, filename: string, changed: (picture: string) => void) {
  // (by reference: a parent that draws itself anew must not open the picture again)
  const tell = useRef(changed)
  tell.current = changed
  const [doc, setDoc] = useState<LayersResult | null>(null)
  const [layers, setLayers] = useState<LayerState[]>([])
  const [jobs, setJobs] = useState<Job[]>([])
  const [error, setError] = useState<string | null>(null)
  const picture = useRef(filename), opened = useRef(0)
  const base = useRef<LayerState[]>([]), pending = useRef<{ fn: Change; note: string }[]>([]), dropped = useRef<{ fn: Change; note: string }[]>([])
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null), queue = useRef<Promise<unknown>>(Promise.resolve()), saving = useRef(false), jobId = useRef(0), steps = useRef(0)
  const docRef = useRef<LayersResult | null>(null)
  const now = useCallback(() => pending.current.reduce((ls, p) => p.fn(ls), base.current), [])
  const show = useCallback(() => setLayers(now()), [now])

  const take = useCallback((r: LayersResult) => {
    picture.current = r.picture
    // a flat picture is one layer that is the file itself
    base.current = r.layers.length ? r.layers : [{ id: '1', name: 'Background', file: r.picture, left: 0, top: 0, width: r.width, height: r.height }]
    docRef.current = r; setDoc(r); show()
  }, [show])

  /** One after the other: a save never overtakes the step before it. */
  const inTurn = useCallback(<T,>(job: () => Promise<T>): Promise<T> => { const p = queue.current.then(job, job); queue.current = p.catch(() => {}); return p }, [])

  useEffect(() => {
    const turn = ++opened.current
    picture.current = filename
    base.current = []; pending.current = []; dropped.current = []
    docRef.current = null; setDoc(null); setLayers([]); setError(null); setJobs([])
    call(sessionId, filename, { action: /\.ps[db]$/i.test(filename) ? 'open-psd' : 'state' }).then((r) => { if (turn === opened.current) { take(r); if (r.notes?.length) setError(r.notes.join(' ')) } }).catch((e) => { if (turn === opened.current) setError(e.message) })
    // steps that were begun before and still go on: taken up where they are
    void fetch(`${ROUTE}?of=${encodeURIComponent(`${sessionId}/${filename}`)}`, { cache: 'no-store' }).then((r) => r.json()).then((a: { jobs?: { job: string; label: string; at: number }[] }) => {
      for (const g of a.jobs || []) {
        if (turn !== opened.current) return
        const id = ++jobId.current
        setJobs((l) => [...l, { id, label: g.label, since: g.at, tries: 0 }])
        void inTurn(() => follow(g.job, (tries, priority) => setJobs((l) => l.map((j) => (j.id === id ? { ...j, tries, priority } : j)))).then((r) => { if (turn === opened.current) { take(r); tell.current(r.picture) } }).catch((e) => { if (turn === opened.current) setError((e as Error).message) }).finally(() => setJobs((l) => l.filter((j) => j.id !== id))))
      }
    }).catch(() => {})
  }, [sessionId, filename, take, inTurn])

  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    if (!pending.current.length) return
    const turn = opened.current
    void inTurn(async () => {
      const n = pending.current.length, step = steps.current
      if (!n || turn !== opened.current) return
      saving.current = true
      try {
        const r = await call(sessionId, picture.current, { action: 'set', layers: now(), note: pending.current[n - 1].note })
        // meanwhile gone back in the history: what is shown now stays, the step back is the next in the queue
        if (turn !== opened.current || step !== steps.current) return
        pending.current = pending.current.slice(n)
        take(r); tell.current(r.picture)
      } catch (e) { if (turn === opened.current) { pending.current = pending.current.slice(n); show(); setError((e as Error).message) } } finally { saving.current = false }
    })
  }, [sessionId, take, show, now, inTurn])

  /** A change by hand: shown now, saved a moment later. */
  const arrange = useCallback((fn: Change, note: string, wait = 450) => {
    pending.current = [...pending.current, { fn, note }]; dropped.current = []
    show()
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(flush, wait)
  }, [flush, show])
  useEffect(() => flush, [flush])

  /** A step on the server. The hand goes on meanwhile. */
  const run = useCallback((label: string, a: LayersAction, o: { at?: Box; quiet?: boolean; pixels?: Blob } = {}): Promise<LayersResult | null> => {
    flush()
    const id = ++jobId.current, turn = opened.current, step = steps.current
    if (!o.quiet) setJobs((l) => [...l, { id, label, since: null, tries: 0, at: o.at }])
    setError(null)
    return inTurn(async () => {
      if (turn !== opened.current) return null
      setJobs((l) => l.map((j) => (j.id === id ? { ...j, since: Date.now() } : j)))
      try {
        const r = await call(sessionId, picture.current, a, { pixels: o.pixels, ...(o.quiet ? {} : { label, long: (tries, priority) => setJobs((l) => l.map((j) => (j.id === id ? { ...j, tries, priority } : j))) }) })
        if (turn !== opened.current) return null
        // several steps back in a row: only the last one shows
        if (a.action !== 'restore' || step === steps.current) { take(r); tell.current(r.picture) }
        return r
      } catch (e) { if (turn === opened.current) setError((e as Error).message); return null } finally { setJobs((l) => l.filter((j) => j.id !== id)) }
    })
  }, [sessionId, take, flush, inTurn])

  // ── the history ──
  const versions = useMemo(() => doc?.versions || [], [doc]), current = versions.findIndex((v) => v.current)
  const goTo = useCallback((i: number) => {
    const d = docRef.current, v = d?.versions?.[i]
    if (!d || !v) return
    pending.current = []; dropped.current = []; steps.current++
    if (timer.current) { clearTimeout(timer.current); timer.current = null }
    if (v.layers) {
      base.current = v.layers
      const next = { ...d, ...(v.frame ? { width: v.frame[0], height: v.frame[1] } : {}), layers: v.layers, versions: d.versions!.map((x, n) => ({ ...x, current: n === i || undefined })) }
      docRef.current = next; setDoc(next); show()
    }
    void run('Going back', { action: 'restore', version: v.id }, { quiet: !!v.layers })
  }, [run, show])
  const undo = useCallback(() => {
    // not saved yet: simply taken back
    if (pending.current.length && !saving.current) { dropped.current = pending.current; pending.current = []; if (timer.current) clearTimeout(timer.current); timer.current = null; show(); return }
    const at = docRef.current?.versions?.findIndex((v) => v.current) ?? -1
    goTo(saving.current ? at : at - 1)
  }, [goTo, show])
  const redo = useCallback(() => {
    if (dropped.current.length) { const d = dropped.current; dropped.current = []; pending.current = d; show(); flush(); return }
    goTo((docRef.current?.versions?.findIndex((v) => v.current) ?? -2) + 1)
  }, [goTo, show, flush])

  // ── what is in it ──
  const selector = useRef<Selector | null>(null)
  useEffect(() => { const s = new Selector(); selector.current = s; return () => s.stop() }, [])
  /** Kept in the measure of the layer's own box: a moved layer takes its things along. */
  const [looks, setLooks] = useState<Record<string, Look>>({})
  const asked = useRef(new Set<string>())
  const look = useCallback((l: LayerState | null, again = false) => {
    const d = docRef.current
    if (!d || l?.kind === 'group') return
    const layer = d.layers.length ? l : null, pic = picture.current, key = keyOf(pic, layer)
    if (asked.current.has(key) && !again) return
    asked.current.add(key)
    const f = frameOf(layer, d.width, d.height), url = `/${sessionId}/${layer ? layer.file : pic}`, ref = layer ? { layer: layer.id } : {}
    const turned = !!layer && !!(layer.angle || layer.flipX || layer.flipY || layer.mask)
    const own = ([x, y]: [number, number]): [number, number] => [(x - f.left) / f.width, (y - f.top) / f.height]
    const ownBox = (b: Box): Box => [...own([b[0], b[1]]), ...own([b[2], b[3]])] as Box
    const put = (fn: (k: Look) => Look) => setLooks((all) => ({ ...all, [key]: fn(all[key] || { things: [], looking: true, blind: false }) }))
    put((k) => ({ ...k, looking: true, blind: false }))
    const edge = async (t: { label: string; box: Box; line?: [number, number][] }, i: number) => {
      if (!t.line || !selector.current) return
      // a turned or mirrored layer is found by its boxes only: its file lies otherwise than the picture
      if (turned) return
      const b = ownBox(t.box), s = await selector.current.object(url, `${key}#${i}`, b, t.line.map(own)).catch(() => null)
      if (!s) return
      // only what fills its box as the thing does: a half-found outline is worse than the box
      const over = Math.max(0, Math.min(b[2], s.x + s.w) - Math.max(b[0], s.x)) * Math.max(0, Math.min(b[3], s.y + s.h) - Math.max(b[1], s.y))
      const iou = over / ((b[2] - b[0]) * (b[3] - b[1]) + s.w * s.h - over)
      if (iou > 0.6) { put((k) => ({ ...k, things: k.things.map((x) => (x.name === `${key}#${i}` ? { ...x, lines: s.lines, box: [s.x, s.y, s.x + s.w, s.y + s.h] } : x)) })); void picture01(i, b, `${key}#${i}`) }
    }
    /** Its small picture for the list. */
    const picture01 = async (i: number, b: Box, name?: string) => { const t = await selector.current?.thumb(url, b, name).catch(() => null); if (t) put((k) => ({ ...k, things: k.things.map((x) => (x.name === `${key}#${i}` ? { ...x, thumb: t } : x)) })) }
    call(sessionId, pic, { action: 'objects', ...ref }).then(async (r) => {
      const list = r.objects || []
      put((k) => ({ ...k, things: list.map((o, i) => ({ name: `${key}#${i}`, label: o.label, kind: o.kind, box: ownBox(o.box) })) }))
      if (!turned) list.forEach((o, i) => { if (o.kind !== 'area') void picture01(i, ownBox(o.box)) })
      // the real outlines: the rough lines from the text model, three things at a time and five askings side by side,
      // whole things before their parts, the large ones first; the edges from the worker
      const open = list.map((o, i) => ({ o, i })).filter(({ o }) => o.kind !== 'area' && !o.line).sort((a, b) => Number(a.o.kind === 'part') - Number(b.o.kind === 'part'))
      await Promise.all([
        ...list.map((o, i) => edge(o, i)),
        ...[0, 1, 2, 3, 4].map(async () => {
          for (let mine = open.splice(0, 3); mine.length; mine = open.splice(0, 3)) {
            const some = mine, a = await call(sessionId, pic, { action: 'outlines', ...ref, things: some.map(({ o }) => ({ label: o.label, box: o.box })) }).catch(() => null)
            for (const t of a?.objects || []) { const m = some.find(({ o }) => o.label === t.label && o.box.every((v, n) => Math.abs(v - t.box[n]) < 0.003)); if (m) await edge(t, m.i) }
          }
        }),
      ])
      put((k) => ({ ...k, looking: false }))
    }).catch(() => { asked.current.delete(key); put((k) => ({ ...k, looking: false, blind: !k.things.length })) })
  }, [sessionId])

  const W = doc?.width || 0, H = doc?.height || 0, isLayered = !!doc?.layers.length
  const thingsOf = useCallback((l: LayerState | null): Look => {
    const layer = isLayered ? l : null, k = looks[keyOf(picture.current, layer)]
    if (!k || !W) return { things: [], looking: false, blind: false }
    const f = frameOf(layer, W, H), out = ([x, y]: [number, number]): [number, number] => [f.left + x * f.width, f.top + y * f.height]
    return { ...k, things: k.things.map((t) => ({ ...t, box: [...out([t.box[0], t.box[1]]), ...out([t.box[2], t.box[3]])] as Box, lines: t.lines?.map((ln) => ln.map(out)) })) }
  }, [looks, W, H, isLayered])

  /** After something else saved the picture (Camera Raw). */
  const reopen = useCallback((f: string) => { picture.current = f; return run('Opening', { action: 'state' }, { quiet: true }) }, [run])

  return { doc, layers, jobs, error, setError, arrange, run, flush, versions, current, goTo, undo, redo, canUndo: current > 0 || layers !== base.current, look, thingsOf, selector, reopen, picture: () => picture.current }
}
export type Picture = ReturnType<typeof usePicture>
