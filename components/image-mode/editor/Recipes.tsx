'use client'

/**
 * The RECIPES card of the picture desk: the looks and the scene changes Oskar knows, as cards. One click puts one with the
 * changes that wait for APPLY: for the picked thing or layer, or for the whole picture.
 */
import { Feather } from '@/components/Feather'
import { EDITOR_STYLES } from '@/lib/image-presets'

const gist = (prompt: string) => { const s = prompt.replace(/\s+/g, ' ').trim(), i = s.search(/[.!?](\s|$)/); return (i > 0 ? s.slice(0, i + 1) : s).slice(0, 140) }

export function Recipes({ target, use }: { target: string; use: (name: string, prompt: string) => void }) {
  return (
    <section className="pe-panel" aria-label="Recipes">
      <header className="pe-cardhead"><span className="pe-cardtitle"><Feather name="droplet" size={14} />Recipes</span><span className="pe-count" title="One click puts it with the changes">for {target}</span></header>
      <div className="pe-scroll">
        <div className="pe-recipes">
          {EDITOR_STYLES.map((r) => <button key={r.label} onClick={() => use(r.label, r.prompt)} title={r.prompt}><b>{r.label}</b><small>{gist(r.prompt)}</small></button>)}
        </div>
      </div>
    </section>
  )
}
