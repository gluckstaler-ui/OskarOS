'use client'

/** The editor's left column: the layers, the top one first, with their groups, and what can be done with the picked ones. */
import { useState } from 'react'
import type { LayerState } from '@/lib/types'
import type { LayersAction, LayersResult } from '@/lib/layers'
import { Icon } from './icons'

const BLENDS = ['normal', 'multiply', 'screen', 'overlay', 'soft-light', 'hard-light', 'darken', 'lighten', 'color-dodge', 'color-burn', 'difference', 'exclusion']

/** A layer with everything in it, in order. */
function block(layers: LayerState[], id: string): LayerState[] {
  const ids = new Set([id])
  return layers.filter((l) => { const inside = ids.has(l.id!) || (!!l.parent && ids.has(l.parent)); if (inside) ids.add(l.id!); return inside })
}

/** The stack with `id` above, below or inside `over`. */
export function moved(layers: LayerState[], id: string, over: string, where: 'above' | 'below' | 'in'): LayerState[] | null {
  const mine = block(layers, id)
  if (id === over || mine.some((l) => l.id === over)) return null
  const rest = layers.filter((l) => !mine.includes(l)), target = rest.find((l) => l.id === over)!
  const parent = where === 'in' ? over : target.parent, theirs = block(rest, over)
  const at = where === 'below' ? rest.indexOf(target) : rest.indexOf(theirs[theirs.length - 1]) + 1
  const next = [...rest.slice(0, at), ...mine.map((l) => (l.id === id ? { ...l, parent } : l)), ...rest.slice(at)]
  return next.every((l, i) => l.id === layers[i].id && l.parent === layers[i].parent) ? null : next
}

export function LayerColumn({ layers, picks, setPicks, url, busy, flat, arrange, run, onRaw, onAddPicture }: {
  layers: LayerState[]
  picks: string[]
  setPicks: (ids: string[]) => void
  url: (file: string) => string
  busy: boolean
  /** No layers yet: the picture itself is the only one. */
  flat: boolean
  arrange: (next: LayerState[], note: string, wait?: number) => void
  run: (label: string, a: LayersAction) => Promise<LayersResult | null>
  onRaw: (l: LayerState) => void
  onAddPicture: () => void
}) {
  const [closed, setClosed] = useState<Set<string>>(new Set())
  const [name, setName] = useState<{ id: string; text: string } | null>(null)
  const [drag, setDrag] = useState<{ id: string; over?: string; where?: 'above' | 'below' | 'in' } | null>(null)
  const [ask, setAsk] = useState<string | null>(null)
  const picked = layers.filter((l) => picks.includes(l.id!)), one = picked.length === 1 ? picked[0] : null
  const set = (id: string, patch: Partial<LayerState>, note: string, wait?: number) => arrange(layers.map((l) => (l.id === id ? { ...l, ...patch } : l)), note, wait)
  const after = (r: LayersResult | null) => { if (r?.touched?.length) setPicks(r.touched) }

  const rows: { l: LayerState; depth: number }[] = []
  const walk = (parent: string | undefined, depth: number) => {
    for (const l of layers.filter((x) => x.parent === parent).reverse()) { rows.push({ l, depth }); if (l.kind === 'group' && !closed.has(l.id!)) walk(l.id, depth + 1) }
  }
  walk(undefined, 0)
  const dimmed = (l: LayerState) => { for (let p: LayerState | undefined = l; p; p = p.parent ? layers.find((x) => x.id === p!.parent) : undefined) if (p.hidden) return true; return false }

  const split = async () => {
    const words = ask?.trim(); setAsk(null)
    if (!one) return
    after(await run(words ? `Splitting ${words}` : `Splitting ${one.name} into layers`, { action: 'split', layer: one.id!, ...(words ? { prompt: words } : {}) }))
  }
  const remove = () => {
    const gone = new Set(picked.flatMap((l) => block(layers, l.id!)).map((l) => l.id)), next = layers.filter((l) => !gone.has(l.id))
    if (next.some((l) => l.kind !== 'group')) arrange(next, `Deleted: ${picked.map((l) => l.name).join(', ')}`, 0)
  }
  const pixels = one && one.kind !== 'group'

  return (
    <aside className="pe-layers" aria-label="Layers">
      <div className="pe-colhead">Layers<button className="pe-mini" onClick={onAddPicture} disabled={busy} title="A picture of this session as a new layer"><Icon name="plus" />Picture</button></div>
      <div className="pe-rows" onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrag((d) => (d ? { id: d.id } : d)) }}>
        {rows.map(({ l, depth }) => {
          const mark = drag?.over === l.id ? ` drop-${drag.where}` : ''
          return (
            <div
              key={l.id} className={`pe-layer${picks.includes(l.id!) ? ' on' : ''}${dimmed(l) ? ' off' : ''}${l.locked ? ' locked' : ''}${mark}`} style={{ paddingLeft: 8 + depth * 14 }} data-testid={`layer-${l.name}`}
              draggable={!busy && name?.id !== l.id && layers.length > 1}
              onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; setDrag({ id: l.id! }) }}
              onDragOver={(e) => {
                if (!drag) return
                e.preventDefault()
                const r = e.currentTarget.getBoundingClientRect(), y = (e.clientY - r.top) / r.height
                setDrag({ id: drag.id, over: l.id, where: l.kind === 'group' && y > 0.25 && y < 0.85 ? 'in' : y < 0.5 ? 'above' : 'below' })
              }}
              onDrop={(e) => { e.preventDefault(); if (drag?.over && drag.where) { const next = moved(layers, drag.id, drag.over, drag.where); if (next) arrange(next, `${layers.find((x) => x.id === drag.id)!.name} moved in the stack`, 0) } setDrag(null) }}
              onDragEnd={() => setDrag(null)}
              onClick={(e) => { if (e.metaKey || e.shiftKey || e.ctrlKey) setPicks(picks.includes(l.id!) && picks.length > 1 ? picks.filter((x) => x !== l.id) : [...new Set([...picks, l.id!])]); else setPicks([l.id!]) }}
            >
              <button className="pe-eye" onClick={(e) => { e.stopPropagation(); set(l.id!, { hidden: !l.hidden || undefined }, `${l.name} ${l.hidden ? 'on' : 'off'}`, 300) }} disabled={busy} title={l.hidden ? 'Show' : 'Hide'} aria-label={`${l.hidden ? 'Show' : 'Hide'} ${l.name}`}><Icon name={l.hidden ? 'eye-off' : 'eye'} /></button>
              {l.kind === 'group'
                ? <button className={`pe-fold${closed.has(l.id!) ? '' : ' open'}`} onClick={(e) => { e.stopPropagation(); setClosed((s) => { const n = new Set(s); if (n.has(l.id!)) n.delete(l.id!); else n.add(l.id!); return n }) }} aria-label="Open or close the group"><Icon name="folder" size={18} /></button>
                : <span className="pe-th"><img src={url(l.file)} alt="" draggable={false} loading="lazy" /></span>}
              {name?.id === l.id
                ? <input autoFocus value={name!.text} onChange={(e) => setName({ id: l.id!, text: e.target.value })} onClick={(e) => e.stopPropagation()}
                  onBlur={() => { const t = name!.text.trim().slice(0, 60); if (t && t !== l.name) set(l.id!, { name: t }, `${l.name} is now ${t}`, 0); setName(null) }}
                  onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { e.stopPropagation(); setName(null) } }} />
                : <span className="pe-ln" onDoubleClick={() => { if (!busy) setName({ id: l.id!, text: l.name }) }} title={`${l.name}: double-click to rename`}>{l.name}</span>}
              {l.kind === 'vector' && <span className="pe-vec" title="A vector layer: shapes, sharp at any size"><Icon name="vector" size={15} /></span>}
              <button className={`pe-lock${l.locked ? ' on' : ''}`} onClick={(e) => { e.stopPropagation(); set(l.id!, { locked: !l.locked || undefined }, `${l.name} ${l.locked ? 'unlocked' : 'locked'}`, 300) }} disabled={busy} title={l.locked ? 'Unlock' : 'Lock'} aria-label={`${l.locked ? 'Unlock' : 'Lock'} ${l.name}`}><Icon name={l.locked ? 'lock' : 'unlock'} /></button>
            </div>
          )
        })}
      </div>

      <div className="pe-with">
        <div className="pe-lab">{picked.length > 1 ? `${picked.length} layers` : one?.name || ''}</div>
        {one && !flat && (
          <div className="pe-op">
            <input type="range" min={0} max={100} value={Math.round((one.opacity ?? 1) * 100)} disabled={busy} aria-label="Opacity"
              onChange={(e) => { const v = Number(e.target.value) / 100; set(one.id!, { opacity: v === 1 ? undefined : v }, `${one.name}: ${Math.round(v * 100)} %`, 700) }} />
            <em>{Math.round((one.opacity ?? 1) * 100)} %</em>
            {one.kind !== 'group' && <select value={one.blend || 'normal'} disabled={busy} aria-label="Blend mode" onChange={(e) => set(one.id!, { blend: e.target.value === 'normal' ? undefined : e.target.value }, `${one.name}: ${e.target.value.replace('-', ' ')}`, 0)}>{BLENDS.map((b) => <option key={b} value={b}>{b.replace('-', ' ').replace(/^./, (c) => c.toUpperCase())}</option>)}</select>}
          </div>
        )}
        {ask !== null ? (
          <form className="pe-ask" onSubmit={(e) => { e.preventDefault(); void split() }}>
            <input autoFocus value={ask} onChange={(e) => setAsk(e.target.value)} placeholder="the man, the camel, the logo" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setAsk(null) } }} data-testid="split-words" />
            <p className="pe-hint">What should get its own layer? Left empty, Oskar takes the people, animals, main objects and logos.</p>
            <div><button type="button" className="pe-btn" onClick={() => setAsk(null)}>Cancel</button><button className="pe-btn pe-go">Split</button></div>
          </form>
        ) : (
          <div className="pe-acts">
            {pixels && <button onClick={() => setAsk('')} disabled={busy || one!.kind === 'vector'} title="Into sublayers, one per thing"><Icon name="split" />Split</button>}
            {pixels && <button onClick={() => void run(`Tracing ${one!.name}`, { action: 'vector', layer: one!.id! })} disabled={busy || one!.kind === 'vector'} title="Turns this layer into shapes; the others stay pixels"><Icon name="vector" />To vector</button>}
            {pixels && <button onClick={() => onRaw(one!)} disabled={busy} title="Camera Raw on this layer only"><Icon name="sliders" />Camera Raw</button>}
            {one && !flat && <button onClick={() => void run(`Duplicating ${one.name}`, { action: 'duplicate', layer: one.id! }).then(after)} disabled={busy}><Icon name="duplicate" />Duplicate</button>}
            {!flat && picked.length > 1 && <button onClick={() => void run('Grouping', { action: 'group', layers: picks }).then(after)} disabled={busy}><Icon name="folder" />Group</button>}
            {!flat && (picked.length > 1 || one?.kind === 'group') && <button onClick={() => void run('Merging', { action: 'merge', layers: picks }).then(after)} disabled={busy}><Icon name="merge" />Merge</button>}
            {!flat && picked.length > 0 && <button onClick={() => void run('Saving as a picture', { action: 'extract', layers: picks })} disabled={busy} title="A picture of its own in the library, on a clear ground"><Icon name="image" />To library</button>}
            {!flat && picked.length > 0 && picked.length < layers.length && <button onClick={remove} disabled={busy}><Icon name="trash" />Delete</button>}
          </div>
        )}
      </div>
    </aside>
  )
}
