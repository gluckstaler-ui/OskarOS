'use client'

/**
 * The LAYERS card, in the place of ASSETS while a picture is edited: blend and opacity on top, the stack with its groups,
 * the actions at the foot. One selection with the picture: what is picked or pointed at here is picked or pointed at
 * there. Dragging moves one layer or all picked ones, between others or into a group.
 */
import { useEffect, useRef, useState } from 'react'
import { Feather, type FeatherName } from '@/components/Feather'
import type { LayerState } from '@/lib/types'
import { blockOf, isIn, movedTo, roots, rowsOf, seen } from './geometry'
import type { MenuItem } from './Menu'
import type { Look, Thing } from './usePicture'

const BLENDS = ['normal', 'multiply', 'screen', 'overlay', 'soft-light', 'hard-light', 'darken', 'lighten', 'color-dodge', 'color-burn', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity']
const said = (b: string) => b.replace('-', ' ').replace(/^./, (c) => c.toUpperCase())

export interface LayerPanelProps {
  layers: LayerState[]
  flat: boolean
  picks: string[]
  pick: (ids: string[]) => void
  hover: string | null
  setHover: (id: string | null) => void
  url: (file: string) => string
  arrange: (fn: (ls: LayerState[]) => LayerState[], note: string, wait?: number) => void
  /** The list of what is in a layer, to split it by: open for this layer. */
  splitting: string | null
  setSplitting: (id: string | null) => void
  look: Look
  onThing: (t: Thing | null) => void
  onSplit: (l: LayerState, things: Thing[]) => void
  onVector: (l: LayerState) => void
  onRaw: (l: LayerState) => void
  onAdd: (e: React.MouseEvent) => void
  onGroup: () => void
  onDuplicate: () => void
  onDelete: () => void
  menu: (e: React.MouseEvent, items: MenuItem[]) => void
  itemsFor: (id: string) => MenuItem[]
  renaming: string | null
  setRenaming: (id: string | null) => void
  onAssets?: () => void
}

export function LayerPanel(p: LayerPanelProps) {
  const { layers, picks, pick, arrange, url } = p
  const [closed, setClosed] = useState<Set<string>>(new Set())
  const [drag, setDrag] = useState<{ ids: string[]; y: number; over?: string; where?: 'above' | 'below' | 'in' } | null>(null)
  const [wanted, setWanted] = useState<Set<string>>(new Set())
  const list = useRef<HTMLDivElement | null>(null), anchor = useRef<string | null>(null), press = useRef<{ id: string; x: number; y: number; was: boolean } | null>(null), eyes = useRef<boolean | null>(null)
  const rows = rowsOf(layers, closed), chosen = layers.filter((l) => picks.includes(l.id!)), one = chosen.length === 1 ? chosen[0] : null
  const pixels = one && one.kind !== 'group' ? one : null
  const set = (ids: string[], patch: Partial<LayerState>, note: string, wait?: number) => arrange((ls) => ls.map((l) => (ids.includes(l.id!) ? { ...l, ...patch } : l)), note, wait)
  useEffect(() => { setWanted(new Set()) }, [p.splitting])
  // picked in the picture: its row comes into view, its groups open
  useEffect(() => {
    if (!picks.length) return
    setClosed((c) => { const up = new Set<string>(); for (const id of picks) for (let g = layers.find((l) => l.id === id)?.parent; g; g = layers.find((l) => l.id === g)?.parent) if (c.has(g)) up.add(g); return up.size ? new Set([...c].filter((x) => !up.has(x))) : c })
    list.current?.querySelector(`[data-id="${picks[0]}"]`)?.scrollIntoView({ block: 'nearest' })
    // only when the pick changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picks])

  const click = (id: string, e: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }) => {
    if (e.shiftKey && anchor.current) {
      const ids = rows.map((r) => r.l.id!), a = ids.indexOf(anchor.current), b = ids.indexOf(id)
      if (a >= 0 && b >= 0) { pick(ids.slice(Math.min(a, b), Math.max(a, b) + 1)); return }
    }
    anchor.current = id
    if (e.metaKey || e.ctrlKey) pick(picks.includes(id) ? picks.filter((x) => x !== id) : [...picks, id])
    else pick([id])
  }
  const onDown = (e: React.PointerEvent, id: string) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button, input')) return
    press.current = { id, x: e.clientX, y: e.clientY, was: picks.includes(id) }
    // a click picks on the way down, as everywhere; on one of several picked ones it waits for the way up
    if (!picks.includes(id) || e.shiftKey || e.metaKey || e.ctrlKey) { click(id, e); press.current.was = false }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }
  const onMove = (e: React.PointerEvent) => {
    const g = press.current
    if (!g || (!drag && Math.hypot(e.clientX - g.x, e.clientY - g.y) < 5) || p.flat) return
    const ids = picks.includes(g.id) ? roots(layers, picks) : [g.id], box = list.current!.getBoundingClientRect()
    if (e.clientY < box.top + 24) list.current!.scrollTop -= 8
    if (e.clientY > box.bottom - 24) list.current!.scrollTop += 8
    const el = [...list.current!.querySelectorAll<HTMLElement>('[data-id]')].map((x) => ({ x, r: x.getBoundingClientRect() }))
    let hit = el.find(({ r }) => e.clientY >= r.top && e.clientY < r.bottom)
    let where: 'above' | 'below' | 'in' = 'above'
    if (!hit) { hit = e.clientY < (el[0]?.r.top ?? 0) ? el[0] : el[el.length - 1]; where = hit === el[0] ? 'above' : 'below' }
    else { const l = layers.find((x) => x.id === hit!.x.dataset.id)!, y = (e.clientY - hit.r.top) / hit.r.height; where = l.kind === 'group' && y > 0.28 && (y < 0.72 || !closed.has(l.id!)) ? 'in' : y < 0.5 ? 'above' : 'below' }
    const over = hit?.x.dataset.id
    setDrag({ ids, y: e.clientY - box.top + list.current!.scrollTop, ...(over && movedTo(layers, ids, over, where) ? { over, where } : {}) })
  }
  const onUp = (e: React.PointerEvent) => {
    const g = press.current
    press.current = null
    if (drag?.over && drag.where) { const { ids, over, where } = drag; arrange((ls) => movedTo(ls, ids, over, where) || ls, `${ids.length > 1 ? `${ids.length} layers` : layers.find((l) => l.id === ids[0])?.name} moved in the stack`, 0) }
    else if (g?.was && !drag) click(g.id, e)
    setDrag(null)
  }
  const eye = (l: LayerState, e: React.PointerEvent) => {
    e.stopPropagation()
    if (e.altKey) {
      // only this one; again: all as before
      const alone = layers.every((x) => x.kind === 'group' || x.id === l.id || isIn(layers, x, l.id!) || x.hidden)
      arrange((ls) => ls.map((x) => (x.kind === 'group' ? { ...x, hidden: undefined } : { ...x, hidden: alone || x.id === l.id || isIn(ls, x, l.id!) ? undefined : true })), alone ? 'All layers on' : `Only ${l.name}`, 200)
      return
    }
    eyes.current = !l.hidden
    set([l.id!], { hidden: eyes.current || undefined }, `${l.name} ${l.hidden ? 'on' : 'off'}`, 300)
    const end = () => { eyes.current = null; window.removeEventListener('pointerup', end) }
    window.addEventListener('pointerup', end)
  }

  const opacity = chosen.length ? Math.round((chosen[0].opacity ?? 1) * 100) : 100, ids = chosen.map((l) => l.id!)
  const setOpacity = (v: number) => { const o = Math.max(0, Math.min(100, Math.round(v))) / 100; set(ids, { opacity: o === 1 ? undefined : o }, `${one?.name || `${ids.length} layers`}: ${Math.round(o * 100)} %`, 600) }
  const things = p.look.things.filter((t) => t.kind !== 'area')
  const foot = (icon: FeatherName, title: string, f: (e: React.MouseEvent) => void, off?: boolean) => <button className="pe-ic" onClick={f} disabled={off} title={title} aria-label={title}><Feather name={icon} size={14} /></button>

  return (
    <section className="pe-panel" aria-label="Layers">
      <header className="pe-cardhead">
        <span className="pe-cardtitle"><Feather name="layers" size={14} />Layers</span>
        <span className="pe-headright">
          <span className="pe-count">{layers.filter((l) => l.kind !== 'group').length} {layers.length === 1 ? 'layer' : 'layers'}</span>
          {p.onAssets && <button className="pe-pillbtn" onClick={p.onAssets} title="The library, to open another picture">Assets</button>}
        </span>
      </header>

      <div className="pe-props">
        <select value={chosen[0]?.blend || 'normal'} disabled={!pixels || p.flat} aria-label="Blend mode" onChange={(e) => { const v = e.target.value; set(ids, { blend: v === 'normal' ? undefined : v }, `${one!.name}: ${said(v).toLowerCase()}`, 0) }}>{BLENDS.map((b) => <option key={b} value={b}>{said(b)}</option>)}</select>
        <input type="range" min={0} max={100} value={opacity} disabled={!chosen.length || p.flat} aria-label="Opacity" onChange={(e) => setOpacity(Number(e.target.value))} />
        <Num value={opacity} unit="%" disabled={!chosen.length || p.flat} label="Opacity in percent" onSet={setOpacity} />
      </div>

      <div className="pe-rows" ref={list} role="tree" aria-multiselectable tabIndex={0} data-testid="pe-rows"
        onPointerLeave={() => p.setHover(null)}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown' || e.metaKey || e.ctrlKey) return
          e.preventDefault(); e.stopPropagation()
          const at = rows.findIndex((r) => r.l.id === picks[picks.length - 1]), to = rows[Math.max(0, Math.min(rows.length - 1, at + (e.key === 'ArrowUp' ? -1 : 1)))]
          if (to) click(to.l.id!, { shiftKey: e.shiftKey, metaKey: false, ctrlKey: false })
        }}>
        {rows.map(({ l, depth }) => {
          const on = picks.includes(l.id!), s = seen(layers, l), mark = drag?.over === l.id ? ` drop-${drag.where}` : ''
          const inside = !on && picks.some((id) => isIn(layers, l, id)), open = p.splitting === l.id
          return (
            <div key={l.id}>
              <div data-id={l.id} data-testid={`layer-${l.name}`} role="treeitem" aria-selected={on} aria-level={depth + 1}
                className={`pe-row${on ? ' on' : ''}${inside ? ' inside' : ''}${s.on ? '' : ' off'}${p.hover === l.id ? ' hover' : ''}${drag?.ids.includes(l.id!) ? ' dragged' : ''}${mark}`} style={{ '--d': depth } as React.CSSProperties}
                onPointerDown={(e) => onDown(e, l.id!)} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { press.current = null; setDrag(null) }}
                onPointerEnter={() => p.setHover(l.id!)}
                onDoubleClick={(e) => { if (!(e.target as HTMLElement).closest('button') && !p.flat) p.setRenaming(l.id!) }}
                onContextMenu={(e) => { e.preventDefault(); if (!on) pick([l.id!]); p.menu(e, p.itemsFor(l.id!)) }}>
                <button className="pe-eye" title={`${l.hidden ? 'Show' : 'Hide'} (⌥: only this one)`} aria-label={`${l.hidden ? 'Show' : 'Hide'} ${l.name}`} disabled={p.flat}
                  onPointerDown={(e) => eye(l, e)} onPointerEnter={() => { if (eyes.current !== null && !!l.hidden !== eyes.current) set([l.id!], { hidden: eyes.current || undefined }, 'Layers on and off', 300) }}><Feather name={l.hidden ? 'eye-off' : 'eye'} size={13} /></button>
                <span className="pe-indent" />
                {l.kind === 'group'
                  ? <button className={`pe-fold${closed.has(l.id!) ? '' : ' open'}`} onClick={() => setClosed((c) => { const n = new Set(c); if (n.has(l.id!)) n.delete(l.id!); else n.add(l.id!); return n })} aria-label={closed.has(l.id!) ? 'Open the group' : 'Close the group'}><Feather name="chevron-right" size={13} /></button>
                  : <span className="pe-nofold" />}
                <span className={`pe-thumb${l.kind === 'group' ? ' group' : ''}`}>{l.kind === 'group' ? <Feather name="folder" size={15} /> : <img src={url(l.file)} alt="" draggable={false} style={l.mask ? { maskImage: `url(${url(l.mask)})`, maskSize: '100% 100%' } : undefined} />}</span>
                {p.renaming === l.id
                  ? <Rename name={l.name} onDone={(t) => { p.setRenaming(null); if (t && t !== l.name) set([l.id!], { name: t }, `${l.name} is now ${t}`, 0) }} />
                  : <span className="pe-name" title={l.name}>{l.name}</span>}
                {l.kind === 'vector' && <span className="pe-tag" title="Shapes: sharp at any size">SVG</span>}
                <button className={`pe-lock${l.locked ? ' on' : ''}`} disabled={p.flat} title={l.locked ? 'Unlock' : 'Lock'} aria-label={`${l.locked ? 'Unlock' : 'Lock'} ${l.name}`} onClick={() => set([l.id!], { locked: !l.locked || undefined }, `${l.name} ${l.locked ? 'unlocked' : 'locked'}`, 300)}><Feather name={l.locked ? 'lock' : 'unlock'} size={12} /></button>
              </div>
              {open && (
                <div className="pe-split" onPointerLeave={() => p.onThing(null)}>
                  <div className="pe-label">What gets its own layer?</div>
                  {things.map((t) => (
                    <label key={t.name} className={t.kind === 'part' ? 'part' : ''} onPointerEnter={() => p.onThing(t)}>
                      <input type="checkbox" checked={wanted.has(t.name)} onChange={() => setWanted((w) => { const n = new Set(w); if (n.has(t.name)) n.delete(t.name); else n.add(t.name); return n })} /><span>{t.label}</span>
                    </label>
                  ))}
                  {!things.length && <p className="pe-hint">{p.look.looking ? 'Looking at what is in it…' : 'Nothing was found. SPLIT takes what Oskar would.'}</p>}
                  <div className="pe-splitfoot">
                    <button className="pe-btn" onClick={() => p.setSplitting(null)}>Cancel</button>
                    <button className="pe-btn go" onClick={() => p.onSplit(l, things.filter((t) => wanted.has(t.name)))} title={wanted.size ? '' : 'People, animals, the main objects, logos'}>{wanted.size ? `Split off ${wanted.size}` : 'Split main things'}</button>
                  </div>
                </div>
              )}
            </div>
          )
        })}
        {drag && <div className="pe-dragged" style={{ top: drag.y }}>{drag.ids.length > 1 ? `${blockOf(layers, drag.ids).filter((l) => l.kind !== 'group').length} layers` : layers.find((l) => l.id === drag.ids[0])?.name}</div>}
      </div>

      <footer className="pe-foot">
        <button className="pe-pillbtn" disabled={!pixels || pixels.kind === 'vector'} onClick={() => p.setSplitting(p.splitting === one!.id ? null : one!.id!)} title="Take things out of this layer, each onto its own">Split</button>
        <button className="pe-pillbtn" disabled={!pixels || pixels.kind === 'vector'} onClick={() => p.onVector(pixels!)} title="This layer into shapes; the others stay pixels">Vector</button>
        <span className="pe-grow" />
        {foot('plus', 'Add a layer', p.onAdd)}
        {foot('folder-plus', 'Group (⌘G)', p.onGroup, !chosen.length || p.flat)}
        {foot('copy', 'Duplicate (⌘J)', p.onDuplicate, !chosen.length || p.flat)}
        {foot('trash-2', 'Delete (⌫)', p.onDelete, !chosen.length || p.flat)}
      </footer>
    </section>
  )
}

function Rename({ name, onDone }: { name: string; onDone: (t: string | null) => void }) {
  const [t, setT] = useState(name), gone = useRef(false)
  const done = (v: string | null) => { if (!gone.current) { gone.current = true; onDone(v) } }
  return <input className="pe-rename" autoFocus value={t} onFocus={(e) => e.target.select()} onChange={(e) => setT(e.target.value)} onBlur={() => done(t.trim().slice(0, 60))} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') done(t.trim().slice(0, 60)); if (e.key === 'Escape') done(null) }} />
}

/** A number that is typed, stepped with the arrows, or dragged sideways on its unit. */
export function Num({ value, unit, label, onSet, disabled, first }: { value: number; unit: string; label: string; onSet: (v: number) => void; disabled?: boolean; /** The unit is a name and stands before the number. */ first?: boolean }) {
  const [t, setT] = useState<string | null>(null), from = useRef<{ x: number; v: number } | null>(null)
  const send = () => { if (t !== null && t.trim() !== '' && Number.isFinite(Number(t))) onSet(Number(t)); setT(null) }
  return (
    <span className={`pe-num${disabled ? ' off' : ''}${first ? ' first' : ''}`}>
      <input value={t ?? String(value)} disabled={disabled} aria-label={label} inputMode="decimal" onFocus={(e) => { setT(String(value)); requestAnimationFrame(() => e.target.select()) }} onChange={(e) => setT(e.target.value)} onBlur={send}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { setT(null); requestAnimationFrame(() => (e.target as HTMLInputElement).blur()) } if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); const v = Number(t ?? value) + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1); onSet(v); setT(String(v)) } }} />
      <i onPointerDown={(e) => { if (disabled) return; from.current = { x: e.clientX, v: value }; (e.target as HTMLElement).setPointerCapture(e.pointerId) }} onPointerMove={(e) => { if (from.current) onSet(Math.round(from.current.v + (e.clientX - from.current.x) * (e.shiftKey ? 5 : 1))) }} onPointerUp={() => { from.current = null }} title={`${label}: drag`}>{unit}</i>
    </span>
  )
}
