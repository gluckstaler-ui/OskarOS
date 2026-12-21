'use client'

/**
 * The LAYERS card, in the place of ASSETS while a picture is edited (after Ralph's picture desk prototype, 18 Dec 2026):
 *   LAYERS         every layer, the front at the top: eye, picture, name, lock; groups; dragged into order
 *   the picked one right under the list: what can be done with it, its order, place, size, opacity, edge, blend
 *   IN THE PHOTO   what Oskar found in it that is not on a layer yet, large. "Make a layer" only ticks one; nothing happens until
 *                  the button at the foot of the panel is pressed, then all that are ticked become layers in one go (Ralph, 18 and
 *                  21 Dec 2026: that button stands where Export was). What can
 *                  be done without a layer (a colour, gone) is on the picture too.
 * One selection with the picture: what is picked or pointed at here is picked or pointed at there.
 */
import { useEffect, useRef, useState } from 'react'
import { Feather, type FeatherName } from '@/components/Feather'
import type { LayerState } from '@/lib/types'
import { blockOf, isIn, leaves, movedTo, roots, rowsOf, seen, around } from './geometry'
import type { MenuItem } from './Menu'
import type { Look, Thing } from './usePicture'

const BLENDS = ['normal', 'multiply', 'screen', 'overlay', 'soft-light', 'hard-light', 'darken', 'lighten', 'color-dodge', 'color-burn', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity']
const said = (b: string) => b.replace('-', ' ').replace(/^./, (c) => c.toUpperCase())
export type Align = 'left' | 'middle' | 'right' | 'top' | 'centre' | 'bottom'

export interface LayerPanelProps {
  layers: LayerState[]
  /** No layers yet: the picture itself is the only one. */
  flat: boolean
  W: number
  H: number
  picks: string[]
  pick: (ids: string[]) => void
  hover: string | null
  setHover: (id: string | null) => void
  url: (file: string) => string
  arrange: (fn: (ls: LayerState[]) => LayerState[], note: string, wait?: number) => void
  /** What is in a layer and not on one of its own yet: the picture's ground, or a layer that was opened. */
  photo: { of: LayerState; look: Look; ground: boolean } | null
  heldThing: string | null
  hoverThing: string | null
  onThing: (t: Thing | null) => void
  pickThing: (t: Thing, l: LayerState) => void
  /** Is it to become a layer? */
  marked: (t: Thing) => boolean
  mark: (t: Thing[], on: boolean) => void
  /** All that are marked, in one go. */
  makeLayers: (l: LayerState) => void
  colourThing: (t: Thing, l: LayerState) => void
  removeThing: (t: Thing, l: LayerState) => void
  thingMenu: (t: Thing, l: LayerState) => MenuItem[]
  lookAgain: () => void
  /** What is behind a lifted layer: being painted, or it could not be. */
  behind: (l: LayerState) => 'painting' | 'failed' | null
  paintBehind: (l: LayerState) => void
  /** Out of the opened layer again. */
  leave: () => void
  /** The step that is at work on it, if one is. */
  busy: (name: string) => string | null
  /** How many pixels a layer's file has, when it is known: its scale says whether it was made larger than it is. */
  natural: (l: LayerState) => { w: number; h: number } | undefined
  doing: { seat: () => void; open: () => void; vector: () => void; raw: () => void; erase: () => void; replace: () => void; upscale: () => void; order: (to: 'up' | 'down' | 'top' | 'bottom') => void; align: (to: Align) => void; flip: (k: 'flipX' | 'flipY') => void; merge: () => void; ungroup: () => void; group: () => void; duplicate: () => void; remove: () => void; add: (e: React.MouseEvent) => void; download: (e: React.MouseEvent) => void }
  menu: (e: React.MouseEvent, items: MenuItem[]) => void
  itemsFor: (id: string) => MenuItem[]
  renaming: string | null
  setRenaming: (id: string | null) => void
  onAssets?: () => void
}

const Ic = ({ icon, title, onClick, off, on, size = 14, turn }: { icon: FeatherName; title: string; onClick: (e: React.MouseEvent) => void; off?: boolean; on?: boolean; size?: number; turn?: number }) => <button className={`pe-ic${on ? ' on' : ''}`} onClick={onClick} disabled={off} title={title} aria-label={title}><span style={turn ? { display: 'inline-flex', transform: `rotate(${turn}deg)` } : { display: 'inline-flex' }}><Feather name={icon} size={size} /></span></button>

export function LayerPanel(p: LayerPanelProps) {
  const { layers, picks, pick, arrange, url, doing } = p
  const [closed, setClosed] = useState<Set<string>>(new Set())
  const [drag, setDrag] = useState<{ ids: string[]; y: number; over?: string; where?: 'above' | 'below' | 'in' } | null>(null)
  const list = useRef<HTMLDivElement | null>(null), anchor = useRef<string | null>(null), press = useRef<{ id: string; x: number; y: number; was: boolean } | null>(null), eyes = useRef<boolean | null>(null)
  const rows = rowsOf(layers, closed), chosen = layers.filter((l) => picks.includes(l.id!)), one = chosen.length === 1 ? chosen[0] : null
  const set = (ids: string[], patch: Partial<LayerState>, note: string, wait?: number) => arrange((ls) => ls.map((l) => (ids.includes(l.id!) ? { ...l, ...patch } : l)), note, wait)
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

  const photo = p.photo, few = (photo?.look.things.filter((t) => !t.kind).length || 0) <= 4,
    // the ground itself is a layer already; parts only where there is little else, or in a layer that was opened
    found = photo?.look.things.filter((t) => (t.kind !== 'part' || !photo.ground || few) && !(t.kind === 'area' && t.label.toLowerCase() === photo.of.name.toLowerCase())) || [], things = [...found.filter((t) => t.kind !== 'area'), ...found.filter((t) => t.kind === 'area')], free = things.filter((t) => !p.busy(t.name)), wanted = free.filter((t) => p.marked(t))
  const n = layers.filter((l) => l.kind !== 'group').length
  useEffect(() => { if (p.heldThing) list.current?.querySelector(`[data-thing="${CSS.escape(p.heldThing)}"]`)?.scrollIntoView({ block: 'nearest' }) }, [p.heldThing])
  const card = (t: Thing, of: LayerState) => {
    const at = p.busy(t.name), on = p.heldThing === t.name, small = (f: () => void) => (e: React.MouseEvent) => { e.stopPropagation(); f() }
    return (
      <div key={t.name} data-thing={t.name} data-testid={`thing-${t.label}`} className={`pe-card${on ? ' on' : ''}${p.hoverThing === t.name ? ' hover' : ''}${p.marked(t) && !at ? ' marked' : ''}${at ? ' busy' : ''}`}
        onPointerEnter={() => p.onThing(t)} onClick={() => p.pickThing(t, of)} onContextMenu={(e) => { e.preventDefault(); p.pickThing(t, of); p.menu(e, p.thingMenu(t, of)) }}>
        <span className="pe-thumb">{t.thumb && <img src={t.thumb} alt="" draggable={false} />}</span>
        <span className="pe-cardacts">
          <button title={`A new colour for the ${t.label.toLowerCase()}`} aria-label={`Colour ${t.label}`} onClick={small(() => p.colourThing(t, of))}><Feather name="droplet" size={13} /></button>
          <button title={`Remove the ${t.label.toLowerCase()}`} aria-label={`Remove ${t.label}`} onClick={small(() => p.removeThing(t, of))}><Feather name="trash-2" size={13} /></button>
          <button title="More" aria-label={`More for ${t.label}`} onClick={(e) => { e.stopPropagation(); p.menu(e, p.thingMenu(t, of)) }}><Feather name="more-horizontal" size={13} /></button>
        </span>
        <span className="pe-cardfoot"><b title={t.label}>{t.label}</b>{(t.kind === 'area' || t.kind === 'part') && <em>{t.kind}</em>}</span>
        <button className="pe-lift" disabled={!!at} aria-pressed={p.marked(t)} title={p.marked(t) ? 'Not this one after all' : 'Tick it: MAKE LAYERS below makes all that are ticked, in one go'} onClick={small(() => p.mark([t], !p.marked(t)))}>{at ? <><span className="pe-spin" /><span>{at}</span></> : <><span className="pe-box">{p.marked(t) && <Feather name="check" size={11} strokeWidth={3.5} />}</span><span>{p.marked(t) ? 'Will be a layer' : 'Make a layer'}</span></>}</button>
      </div>
    )
  }

  return (
    <section className="pe-panel" aria-label="Layers">
      <header className="pe-cardhead">
        <div className="pe-tabs"><button className="on">Layers</button>{p.onAssets && <button onClick={p.onAssets} title="The library, to open another picture">Assets</button>}</div>
        <span className="pe-count">{n} {n === 1 ? 'layer' : 'layers'}</span>
      </header>
      <div className="pe-bar" role="toolbar" aria-label="Layers">
        <Ic icon="plus" title="Add a layer" onClick={doing.add} />
        <i />
        <Ic icon="folder-plus" title="Group (⌘G)" off={!chosen.length || p.flat} onClick={doing.group} />
        <Ic icon="git-merge" title="Merge (⌘E)" off={!chosen.length || p.flat} onClick={doing.merge} />
        <Ic icon="copy" title="Duplicate (⌘J)" off={!chosen.length || p.flat} onClick={doing.duplicate} />
        <Ic icon="trash-2" title="Remove (⌫)" off={!chosen.length || p.flat} onClick={doing.remove} />
      </div>

      <div className="pe-scroll" ref={list}>
        <div className="pe-stack" role="tree" aria-multiselectable tabIndex={0} data-testid="pe-rows" onPointerLeave={() => p.setHover(null)}
          onKeyDown={(e) => {
            if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.metaKey || e.ctrlKey) return
            e.preventDefault(); e.stopPropagation()
            const at = rows.findIndex((r) => r.l.id === picks[picks.length - 1]), to = rows[Math.max(0, Math.min(rows.length - 1, at + (e.key === 'ArrowUp' ? -1 : 1)))]
            if (to) click(to.l.id!, { shiftKey: e.shiftKey, metaKey: false, ctrlKey: false })
          }}>
          {rows.map(({ l, depth }) => {
            const on = picks.includes(l.id!), s = seen(layers, l), mark = drag?.over === l.id ? ` drop-${drag.where}` : '', inside = !on && picks.some((id) => isIn(layers, l, id)), mine = l.kind === 'group' ? leaves(layers, [l.id!]) : []
            return (
              <div key={l.id} data-id={l.id} data-testid={`layer-${l.name}`} role="treeitem" aria-selected={on} aria-level={depth + 1}
                className={`pe-row${on ? ' on' : ''}${inside ? ' inside' : ''}${s.on ? '' : ' off'}${p.hover === l.id ? ' hover' : ''}${drag?.ids.includes(l.id!) ? ' dragged' : ''}${mark}`} style={{ '--d': depth } as React.CSSProperties}
                onPointerDown={(e) => onDown(e, l.id!)} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { press.current = null; setDrag(null) }} onPointerEnter={() => p.setHover(l.id!)}
                onDoubleClick={(e) => { if (!(e.target as HTMLElement).closest('button') && !p.flat) p.setRenaming(l.id!) }}
                onContextMenu={(e) => { e.preventDefault(); if (!on) pick([l.id!]); p.menu(e, p.itemsFor(l.id!)) }}>
                {!p.flat && <button className={`pe-eye${l.hidden ? ' on' : ''}`} title={`${l.hidden ? 'Show' : 'Hide'} (⌥: only this one)`} aria-label={`${l.hidden ? 'Show' : 'Hide'} ${l.name}`} onPointerDown={(e) => eye(l, e)} onPointerEnter={() => { if (eyes.current !== null && !!l.hidden !== eyes.current) set([l.id!], { hidden: eyes.current || undefined }, 'Layers on and off', 300) }}><Feather name={l.hidden ? 'eye-off' : 'eye'} size={14} /></button>}
                {depth > 0 && <span className="pe-branch" />}
                {l.kind === 'group' && <button className={`pe-fold${closed.has(l.id!) ? '' : ' open'}`} onClick={() => setClosed((c) => { const k = new Set(c); if (k.has(l.id!)) k.delete(l.id!); else k.add(l.id!); return k })} aria-label={closed.has(l.id!) ? 'Open the group' : 'Close the group'}><Feather name="chevron-right" size={13} /></button>}
                <span className={`pe-thumb${l.kind === 'group' ? ' group' : ''}`}>{l.kind === 'group' ? <Pile layers={mine} url={url} /> : <img src={url(l.file)} alt="" draggable={false} style={{ ...(l.mask ? { maskImage: `url(${url(l.mask)})`, maskSize: '100% 100%' } : {}), transform: l.flipX || l.flipY ? `scale(${l.flipX ? -1 : 1}, ${l.flipY ? -1 : 1})` : undefined }} />}</span>
                <span className="pe-what">
                  {p.renaming === l.id
                    ? <Rename name={l.name} onDone={(t) => { p.setRenaming(null); if (t && t !== l.name) set([l.id!], { name: t }, `${l.name} is now ${t}`, 0) }} />
                    : <b title={l.name}>{l.name}</b>}
                  <small>{l.kind === 'group' ? `${mine.length} ${mine.length === 1 ? 'layer' : 'layers'}` : p.behind(l) === 'painting' ? <span className="pe-behind"><span className="pe-spin" />painting behind it</span> : `${l.width} × ${l.height}`}{l.kind === 'vector' && <em>SVG</em>}{l.blend && <em>{said(l.blend)}</em>}{l.opacity != null && l.opacity < 1 && <em>{Math.round(l.opacity * 100)} %</em>}{l.mask && <em>Mask</em>}{p.behind(l) === 'failed' && <button className="pe-link" onClick={() => p.paintBehind(l)} title="What is behind it is still the photo">paint behind it</button>}</small>
                </span>
                {!p.flat && <span className="pe-acts">
                  <button className="pe-dots" title="More" aria-label={`More for ${l.name}`} onClick={(e) => { if (!on) pick([l.id!]); p.menu(e, p.itemsFor(l.id!)) }}><Feather name="more-horizontal" size={14} /></button>
                  <button className={`pe-lock${l.locked ? ' on' : ''}`} title={l.locked ? 'Unlock' : 'Lock'} aria-label={`${l.locked ? 'Unlock' : 'Lock'} ${l.name}`} onClick={() => set([l.id!], { locked: !l.locked || undefined }, `${l.name} ${l.locked ? 'unlocked' : 'locked'}`, 300)}><Feather name={l.locked ? 'lock' : 'unlock'} size={13} /></button>
                </span>}
              </div>
            )
          })}
          {drag && <div className="pe-dragged" style={{ top: drag.y }}>{drag.ids.length > 1 ? `${blockOf(layers, drag.ids).filter((l) => l.kind !== 'group').length} layers` : layers.find((l) => l.id === drag.ids[0])?.name}</div>}
        </div>

        {chosen.length > 0 && !p.flat && <Inspector key={chosen.map((l) => l.id).join()} {...p} chosen={chosen} one={one} set={set} />}

        {photo && (
          <section className="pe-photo" onPointerLeave={() => p.onThing(null)} aria-label="In the photo">
            <header><span>{photo.ground ? 'In the photo' : `In ${photo.of.name}`} <i>· not on a layer yet</i></span>{photo.look.looking && <span className="pe-spin" />}{!photo.ground && <button className="pe-link" onClick={p.leave}>Close</button>}</header>
            {things.length > 0 && <div className="pe-cards">{things.map((t) => card(t, photo.of))}</div>}
            {!things.length && photo.look.looking && <div className="pe-cards">{[0, 1, 2, 3].map((i) => <div key={i} className="pe-card wait"><span className="pe-thumb" /></div>)}</div>}
            {!things.length && !photo.look.looking && <p className="pe-hint">{photo.look.blind ? <>What is in it could not be read just now. <button className="pe-link" onClick={p.lookAgain}>Try again</button></> : 'Everything in it is on a layer.'}</p>}
          </section>
        )}
      </div>
      <footer className="pe-foot pe-make">
        <button className="pe-btn photo" disabled={!photo || !wanted.length} data-testid="pe-make" onClick={() => { if (photo) p.makeLayers(photo.of) }} title={wanted.length ? 'All that are ticked, in one request to Nano Banana: each on a layer of its own, what was behind painted' : 'Tick what should become a layer above, then make them all here in one go'}><Feather name="layers" size={14} />{wanted.length ? `Make ${wanted.length} ${wanted.length === 1 ? 'layer' : 'layers'}` : 'Make layers'}</button>
        <button className="pe-btn" disabled={!free.length} onClick={() => p.mark(free, wanted.length < free.length)}>{wanted.length && wanted.length === free.length ? 'None' : 'All'}</button>
      </footer>
    </section>
  )
}

/** What can be done with the picked layer. */
function Tiles({ doing, vector, ground, graphic }: { doing: LayerPanelProps['doing']; vector: boolean; ground: boolean; graphic: boolean }) {
  const all: [FeatherName, string, () => void, boolean, string][] = [
    ['copy', 'Duplicate', doing.duplicate, false, 'Once more, above it (⌘J)'], ['scissors', 'Split', doing.open, vector || ground, 'Find what is in it, to make layers of its parts'], ['target', 'Fit in', doing.seat, vector || ground || graphic, 'Contact, shadow and light for where it stands now'], ['feather', 'Erase', doing.erase, vector, 'Erase parts by hand, or paint them back (E)'],
    ['sliders', 'Raw', doing.raw, false, 'Camera Raw on this layer alone'], ['pen-tool', 'Vector', doing.vector, vector, 'Into shapes (SVG); the others stay pixels'], ['zoom-in', 'Finer', doing.upscale, vector, 'More pixels in the same place'], ['image', 'Replace', doing.replace, false, 'Another picture in its place'],
  ]
  return <div className="pe-tiles">{all.map(([icon, label, f, off, tip]) => <button key={label} onClick={f} disabled={off} title={tip}><Feather name={icon} size={17} /><span>{label}</span></button>)}</div>
}
/** The picked layer, or what several have in common. */
function Inspector({ chosen, one, set, W, H, layers, natural, doing, arrange }: LayerPanelProps & { chosen: LayerState[]; one: LayerState | null; set: (ids: string[], patch: Partial<LayerState>, note: string, wait?: number) => void }) {
  const ids = chosen.map((l) => l.id!), pixels = one && one.kind !== 'group' ? one : null, name = one?.name || `${ids.length} layers`, locked = chosen.some((l) => seen(layers, l).locked)
  const opacity = Math.round((chosen[0].opacity ?? 1) * 100), own = pixels ? natural(pixels) : undefined, scale = pixels && own ? Math.round((pixels.width! / own.w) * 100) : null
  const group = !one ? null : one.kind === 'group' ? leaves(layers, [one.id!]) : null, size = pixels ? `${pixels.width} × ${pixels.height}` : group?.length ? (() => { const r = around(group.map((l) => ({ left: l.left!, top: l.top!, width: l.width!, height: l.height!, angle: l.angle }))); return `${Math.round(r.width)} × ${Math.round(r.height)}` })() : ''
  const ground = !!pixels && pixels.width! >= W * 0.98 && pixels.height! >= H * 0.98
  const to = (k: 'left' | 'top' | 'width' | 'height', v: number) => { if (!pixels || ((k === 'width' || k === 'height') && v < 1)) return; const q = v / pixels[k]!; arrange((ls) => ls.map((l) => (l.id !== pixels.id ? l : k === 'left' || k === 'top' ? { ...l, [k]: Math.round(v) } : { ...l, width: Math.max(1, Math.round(l.width! * q)), height: Math.max(1, Math.round(l.height! * q)) })), `${name} ${k === 'left' || k === 'top' ? 'moved' : 'resized'}`, 700) }
  const scaleTo = (v: number) => { if (!pixels || !own) return; const w = Math.max(1, Math.round((own.w * v) / 100)), h = Math.max(1, Math.round((w * pixels.height!) / pixels.width!)); arrange((ls) => ls.map((l) => (l.id === pixels.id ? { ...l, left: Math.round(l.left! + (l.width! - w) / 2), top: Math.round(l.top! + (l.height! - h) / 2), width: w, height: h } : l)), `${name}: ${Math.round(v)} %`, 700) }
  return (
    <div className="pe-inspector" data-testid="pe-inspector">
      <div className="pe-insphead"><b>{name}</b><span className="pe-mono">{size}</span></div>
      {pixels && <Tiles doing={doing} vector={pixels.kind === 'vector'} ground={ground} graphic={!!pixels.graphic} />}
      {one?.kind === 'group' && <div className="pe-pair"><button className="pe-btn" onClick={doing.ungroup}>Ungroup</button><button className="pe-btn" onClick={doing.merge}>Merge</button></div>}
      {!one && <div className="pe-pair"><button className="pe-btn" onClick={doing.group}>Group</button><button className="pe-btn" onClick={doing.merge}>Merge</button></div>}
      <div className="pe-line">
        <span className="pe-icons">{one && <><Ic icon="chevrons-up" title="To the front (⇧⌘])" onClick={() => doing.order('top')} /><Ic icon="chevron-up" title="Forward (⌘])" onClick={() => doing.order('up')} /><Ic icon="chevron-down" title="Backward (⌘[)" onClick={() => doing.order('down')} /><Ic icon="chevrons-down" title="To the back (⇧⌘[)" onClick={() => doing.order('bottom')} /></>}</span>
        <span className="pe-icons">{([['align-left', 'left', 0, 'To the left edge'], ['align-center', 'middle', 0, 'In the middle, across'], ['align-right', 'right', 0, 'To the right edge'], ['align-left', 'top', 90, 'To the top'], ['align-center', 'centre', 90, 'In the middle, down'], ['align-right', 'bottom', 90, 'To the bottom']] as [FeatherName, Align, number, string][]).map(([icon, a, turn, tip]) => <Ic key={a} icon={icon} size={13} turn={turn} title={tip} off={locked || ground} onClick={() => doing.align(a)} />)}</span>
      </div>
      {pixels && !ground && (
        <div className="pe-numbers">
          {([['X', 'left'], ['Y', 'top'], ['W', 'width'], ['H', 'height']] as const).map(([u, k]) => <Num key={k} first value={Math.round(pixels[k]!)} unit={u} label={k} disabled={locked} onSet={(v) => to(k, v)} />)}
          <Num value={pixels.angle || 0} unit="°" label="Turned" disabled={locked} onSet={(v) => set([pixels.id!], { angle: ((((v + 180) % 360) + 360) % 360) - 180 || undefined }, `${name} turned`, 700)} />
          <span className="pe-icons"><Ic icon="repeat" size={13} title="Mirror left to right" off={locked} onClick={() => doing.flip('flipX')} /><Ic icon="repeat" size={13} turn={90} title="Mirror top to bottom" off={locked} onClick={() => doing.flip('flipY')} /></span>
        </div>
      )}
      {scale !== null && !ground && <Slide label="Scale" value={scale} min={5} max={400} unit="%" warn={scale > 115 ? 'Larger than its own pixels: UPSCALE draws it finer' : undefined} disabled={locked} onSet={scaleTo} />}
      <div className="pe-slide two"><span>Opacity</span><input type="range" min={0} max={100} value={opacity} aria-label="Opacity" onChange={(e) => { const v = Number(e.target.value) / 100; set(ids, { opacity: v === 1 ? undefined : v }, `${name}: ${Math.round(v * 100)} %`, 600) }} /><Num value={opacity} unit="%" label="Opacity in percent" onSet={(v) => { const o = Math.max(0, Math.min(100, Math.round(v))) / 100; set(ids, { opacity: o === 1 ? undefined : o }, `${name}: ${Math.round(o * 100)} %`, 300) }} /></div>
      {pixels && <Slide label="Feather" value={pixels.feather || 0} min={0} max={200} unit="px" disabled={locked} onSet={(v) => set(ids, { feather: v > 0 ? Math.round(v) : undefined }, `${name}: edge ${Math.round(v)} px`, 600)} />}
      {pixels && !ground && pixels.kind !== 'vector' && <button className={`pe-switch${pixels.graphic ? ' on' : ''}`} role="switch" aria-checked={!!pixels.graphic} title="On: it lies flat on the picture, like a logo. Another camera, light or style leaves it as it is." onClick={() => set(ids, { graphic: pixels.graphic ? undefined : true }, `${name} ${pixels.graphic ? 'in the scene' : 'flat on the picture'}`, 0)}><span>Flat on the picture, like a logo</span><i /></button>}
      {pixels && <div className="pe-slide"><span>Blend</span><select value={pixels.blend || 'normal'} aria-label="Blend mode" onChange={(e) => { const v = e.target.value; set(ids, { blend: v === 'normal' ? undefined : v }, `${name}: ${said(v).toLowerCase()}`, 0) }}>{BLENDS.map((b) => <option key={b} value={b}>{said(b)}</option>)}</select></div>}
    </div>
  )
}

function Slide({ label, value, min, max, unit, onSet, disabled, warn }: { label: string; value: number; min: number; max: number; unit: string; onSet: (v: number) => void; disabled?: boolean; warn?: string }) {
  return <div className="pe-slide two" title={warn}><span>{label}</span><input type="range" min={min} max={max} value={Math.min(max, value)} disabled={disabled} aria-label={label} onChange={(e) => onSet(Number(e.target.value))} /><Num value={value} unit={unit} label={label} disabled={disabled} onSet={(v) => onSet(Math.max(min, v))} warn={!!warn} /></div>
}
/** What a group holds, as it lies. */
function Pile({ layers, url }: { layers: LayerState[]; url: (f: string) => string }) {
  if (!layers.length) return <Feather name="folder" size={16} />
  const r = around(layers.map((l) => ({ left: l.left!, top: l.top!, width: l.width!, height: l.height!, angle: l.angle }))), wide = r.width / r.height
  return <span className="pe-pile" style={{ aspectRatio: String(wide), ...(wide > 52 / 44 ? { width: '100%' } : { height: '100%' }) }}>{layers.filter((l) => !l.hidden).map((l) => <img key={l.id} src={url(l.file)} alt="" draggable={false} style={{ left: `${((l.left! - r.left) / r.width) * 100}%`, top: `${((l.top! - r.top) / r.height) * 100}%`, width: `${(l.width! / r.width) * 100}%`, height: `${(l.height! / r.height) * 100}%` }} />)}</span>
}
function Rename({ name, onDone }: { name: string; onDone: (t: string | null) => void }) {
  const [t, setT] = useState(name), gone = useRef(false)
  const done = (v: string | null) => { if (!gone.current) { gone.current = true; onDone(v) } }
  return <input className="pe-rename" autoFocus value={t} onFocus={(e) => e.target.select()} onChange={(e) => setT(e.target.value)} onBlur={() => done(t.trim().slice(0, 60))} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') done(t.trim().slice(0, 60)); if (e.key === 'Escape') done(null) }} />
}

/** A number that is typed, stepped with the arrows, or dragged sideways on its unit. */
export function Num({ value, unit, label, onSet, disabled, first, warn, late }: { /** Only when it is done: each change is a step of the model. */ late?: boolean; value: number; unit: string; label: string; onSet: (v: number) => void; disabled?: boolean; /** The unit is a name and stands before the number. */ first?: boolean; warn?: boolean }) {
  const [t, setT] = useState<string | null>(null), from = useRef<{ x: number; v: number } | null>(null)
  const send = () => { if (t !== null && t.trim() !== '' && Number.isFinite(Number(t)) && !(late && Number(t) === value)) onSet(Number(t)); setT(null) }
  return (
    <span className={`pe-num${disabled ? ' off' : ''}${first ? ' first' : ''}${warn ? ' warn' : ''}`}>
      <input value={t ?? String(value)} disabled={disabled} aria-label={label} inputMode="decimal" onFocus={(e) => { setT(String(value)); requestAnimationFrame(() => e.target.select()) }} onChange={(e) => setT(e.target.value)} onBlur={send}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { setT(null); requestAnimationFrame(() => (e.target as HTMLInputElement).blur()) } if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); const v = Number(t ?? value) + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1); if (!late) onSet(v); setT(String(v)) } }} />
      <i onPointerDown={(e) => { if (disabled) return; from.current = { x: e.clientX, v: value }; (e.target as HTMLElement).setPointerCapture(e.pointerId) }} onPointerMove={(e) => { if (!from.current) return; const v = Math.round(from.current.v + (e.clientX - from.current.x) * (e.shiftKey ? 5 : 1)); if (late) setT(String(v)); else onSet(v) }} onPointerUp={() => { from.current = null; if (late) send() }} title={`${label}: drag`}>{unit}</i>
    </span>
  )
}
