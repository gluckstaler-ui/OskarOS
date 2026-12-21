'use client'

/**
 * The PICKED card in the desk's right column: what is picked, and all that can be done with it there. A layer: its place,
 * size, turn, order, opacity, edge and blend, at once (by hand); a thing still in the photo: whether it is to become a layer;
 * nothing: the whole picture. Under it DEVELOP: Camera Raw on the picked layer or the whole picture, at once, never the model.
 */
import { Feather } from '@/components/Feather'
import type { LayerState } from '@/lib/types'
import { Inspector, type LayerPanelProps } from './LayerPanel'

export interface PickedProps {
  panel: LayerPanelProps
  /** A thing that is still in the photo, or an area picked by hand. */
  thing: { label: string; own: boolean; width: number; height: number; marked: boolean; toggle: () => void; layerNow: () => void } | null
  whole: { file: string; width: number; height: number; layers: number; versions: number }
  develop: { name: string; go: () => void } | null
}

export function Picked({ panel: p, thing, whole, develop }: PickedProps) {
  const chosen = p.layers.filter((l) => p.picks.includes(l.id!)), one = chosen.length === 1 ? chosen[0] : null
  const set = (ids: string[], patch: Partial<LayerState>, note: string, wait?: number) => p.arrange((ls) => ls.map((l) => (ids.includes(l.id!) ? { ...l, ...patch } : l)), note, wait)
  const name = thing ? thing.label : one ? one.name : chosen.length ? `${chosen.length} layers` : 'The whole picture'
  return (
    <section className="pe-panel" aria-label="Picked">
      <header className="pe-cardhead"><span className="pe-cardtitle"><Feather name="mouse-pointer" size={14} />Picked</span><span className="pe-pickname" title={name}>{name}</span></header>
      <div className="pe-scroll">
        {thing && (
          <div className="pe-pickthing">
            <p className="pe-hint">{thing.own ? 'An area picked by hand.' : 'Found in the photo, not on a layer yet.'} Drag it in the picture to move it in the scene. A colour, Remove and your words go to Nano Banana: they wait in the bar under the picture until you press Apply.</p>
            {thing.own
              ? <button className="pe-btn photo" onClick={thing.layerNow}><Feather name="layers" size={14} />Make it a layer</button>
              : <button className={`pe-btn photo${thing.marked ? '' : ' hollow'}`} onClick={thing.toggle} aria-pressed={thing.marked}><Feather name={thing.marked ? 'check' : 'layers'} size={14} />{thing.marked ? 'It will become a layer' : 'Make it a layer'}</button>}
            {!thing.own && <p className="pe-hint">Several are made together: tick them in the list under “In the photo”, then press “Make layers” at the bottom of the list.</p>}
            <dl className="pe-facts"><dt>Size</dt><dd className="pe-mono">{Math.round(thing.width)} × {Math.round(thing.height)}</dd></dl>
          </div>
        )}
        {!thing && chosen.length > 0 && !p.flat && <Inspector key={chosen.map((l) => l.id).join()} {...p} chosen={chosen} one={one} set={set} />}
        {!thing && !chosen.length && (
          <dl className="pe-facts pe-wholefacts">
            <dt>File</dt><dd className="pe-mono" title={whole.file}>{whole.file}</dd>
            <dt>Size</dt><dd className="pe-mono">{whole.width} × {whole.height}</dd>
            <dt>Layers</dt><dd className="pe-mono">{whole.layers}</dd>
            <dt>Versions</dt><dd className="pe-mono">{whole.versions}</dd>
          </dl>
        )}
        {develop && (
          <div className="pe-develop">
            <div className="pe-sub"><Feather name="sliders" size={13} />Develop<span className="pe-grow" /><span className="pe-mono">{develop.name}</span></div>
            <p className="pe-hint">Camera Raw on {develop.name === 'whole picture' ? 'the whole picture' : `“${develop.name}” alone`}: light, colour, curves, detail. At once, on every pixel, never the model.{thing && !thing.own ? ' It becomes a layer first.' : ''}</p>
            <button className="pe-btn ink" onClick={develop.go}><Feather name="sliders" size={14} />Develop</button>
          </div>
        )}
      </div>
    </section>
  )
}
