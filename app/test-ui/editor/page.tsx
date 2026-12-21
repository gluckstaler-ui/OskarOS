'use client'

/**
 * /test-ui/editor?session=<id>&file=<picture>&theme=onyx|polar — IMAGE › EDIT, the picture desk, on its own: the same
 * cards as in the Studio (picture; band of library, layers, history, recipes, or a column with tabs in a low window; the
 * right column with what is picked). Studio writes the active session for the MCP proxy whenever it loads one, so testing
 * in a scratch session there would move CD's tools. The same editor, routes and files.
 */
import { useCallback, useEffect, useState } from 'react'
import { PictureEditor } from '@/components/image-mode/editor/PictureEditor'

export default function EditorHarness() {
  const [at, setAt] = useState<{ session: string; file: string } | null>(null)
  const [pictures, setPictures] = useState<string[]>([])
  const [layers, setLayers] = useState<HTMLElement | null>(null), [history, setHistory] = useState<HTMLElement | null>(null), [recipes, setRecipes] = useState<HTMLElement | null>(null), [picked, setPicked] = useState<HTMLElement | null>(null)
  const [wide, setWide] = useState(false), [roomy, setRoomy] = useState(false), [tab, setTab] = useState<'layers' | 'history' | 'recipes'>('layers')
  useEffect(() => { const q = window.matchMedia('(min-height: 1040px) and (min-width: 1500px)'), on = () => setRoomy(q.matches); on(); q.addEventListener('change', on); return () => q.removeEventListener('change', on) }, [])
  useEffect(() => {
    const p = new URLSearchParams(window.location.search)
    document.documentElement.setAttribute('data-theme', p.get('theme') === 'polar' ? 'polar' : 'onyx')
    const session = p.get('session') || 'layers-e2e'
    setAt({ session, file: p.get('file') || 'falcamel.jpg' })
    setPictures((p.get('pictures') || 'falcamel.jpg,logo.png').split(','))
  }, [])
  // as the Studio: the desk follows the file a step wrote (a flat picture becomes its -edit.png with the first step)
  const changed = useCallback((now: string) => setAt((a) => (a && a.file !== now ? { ...a, file: now } : a)), [])
  if (!at) return null
  const card = { minWidth: 0, minHeight: 0, overflow: 'hidden', display: 'flex' } as const
  return (
    <div style={{ position: 'fixed', inset: 0, padding: 'var(--padding-app)', display: 'grid', gridTemplateColumns: 'repeat(12, 1fr)', gridTemplateRows: roomy && !wide ? 'minmax(0, 1.75fr) minmax(0, 1fr)' : 'minmax(0, 1fr)', gap: 'var(--gap-app)', background: 'var(--bg-app)' }}>
      {!wide && (roomy ? (
        <div style={{ gridColumn: '1 / span 9', gridRow: 2, display: 'flex', gap: 'var(--gap-app)', minHeight: 0 }}>
          <div className="bento-card" style={{ ...card, flex: '3 1 0', padding: 16, fontSize: 12, color: 'var(--text-muted)' }}>The library (Studio)</div>
          <div className="bento-card" ref={setLayers} style={{ ...card, flex: '3 1 0' }} />
          <div className="bento-card" ref={setHistory} style={{ ...card, flex: '1.7 1 0' }} />
          <div className="bento-card" ref={setRecipes} style={{ ...card, flex: '2.6 1 0' }} />
        </div>
      ) : (
        <div className="bento-card" style={{ gridColumn: '1 / span 3', gridRow: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <div className="desk-tabs">{(['layers', 'history', 'recipes'] as const).map((k) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{k}</button>)}</div>
          <div ref={setLayers} style={{ flex: 1, minHeight: 0, display: tab === 'layers' ? 'flex' : 'none' }} />
          <div ref={setHistory} style={{ flex: 1, minHeight: 0, display: tab === 'history' ? 'flex' : 'none' }} />
          <div ref={setRecipes} style={{ flex: 1, minHeight: 0, display: tab === 'recipes' ? 'flex' : 'none' }} />
        </div>
      ))}
      <div className="bento-card" style={{ gridColumn: wide ? '1 / span 12' : roomy ? '1 / span 9' : '4 / span 6', gridRow: 1, position: 'relative', minHeight: 0 }}>
        <PictureEditor sessionId={at.session} filename={at.file} pictures={pictures} slots={{ layers, history, recipes, picked }} onChanged={changed} wide={wide} onWide={() => setWide((v) => !v)} />
      </div>
      {!wide && <div className="bento-card" style={{ gridColumn: '10 / span 3', gridRow: roomy ? '1 / 3' : 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <div className="desk-tabs"><button className="on">Picked and develop</button><button>CD</button></div>
        <div ref={setPicked} style={{ flex: 1, minHeight: 0, display: 'flex' }} />
      </div>}
    </div>
  )
}
