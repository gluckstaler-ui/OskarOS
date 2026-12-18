'use client'

/** The editor's small menus: a right click on a layer (in the list or in the picture), and the + of the list. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Feather, type FeatherName } from '@/components/Feather'

export type MenuItem = { label: string; icon?: FeatherName; keys?: string; off?: boolean; danger?: boolean; do: () => void } | null
export interface MenuAt { x: number; y: number; items: MenuItem[] }

export function Menu({ at, onClose }: { at: MenuAt; onClose: () => void }) {
  const ref = useRef<HTMLDivElement | null>(null), [pos, setPos] = useState({ left: at.x, top: at.y })
  useLayoutEffect(() => {
    const r = ref.current!.getBoundingClientRect()
    setPos({ left: Math.max(8, Math.min(at.x, window.innerWidth - r.width - 8)), top: Math.max(8, Math.min(at.y, window.innerHeight - r.height - 8)) })
    ref.current!.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
  }, [at])
  useEffect(() => {
    const out = (e: Event) => { if (!ref.current?.contains(e.target as Node)) onClose() }
    window.addEventListener('pointerdown', out, true); window.addEventListener('blur', onClose); window.addEventListener('wheel', out, true)
    return () => { window.removeEventListener('pointerdown', out, true); window.removeEventListener('blur', onClose); window.removeEventListener('wheel', out, true) }
  }, [onClose])
  return (
    <div ref={ref} className="pe-menu" role="menu" style={pos} onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape') { onClose(); return }
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
        e.preventDefault()
        const all = [...ref.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')], i = all.indexOf(document.activeElement as HTMLButtonElement)
        all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus()
      }}>
      {at.items.map((it, i) => (it
        ? <button key={i} role="menuitem" disabled={it.off} className={it.danger ? 'danger' : ''} onClick={() => { onClose(); it.do() }}>{it.icon ? <Feather name={it.icon} size={13} /> : <i />}<span>{it.label}</span>{it.keys && <kbd>{it.keys}</kbd>}</button>
        : <hr key={i} />))}
    </div>
  )
}
