'use client'

/**
 * /test-ui/editor?session=<id>&file=<picture>&theme=onyx|polar — IMAGE › EDIT on its own, in the Studio's cards: Studio
 * writes the active session for the MCP proxy whenever it loads one, so testing in a scratch session there would move
 * CD's tools. The same editor, routes and files.
 */
import { useCallback, useEffect, useState } from 'react'
import { PictureEditor } from '@/components/image-mode/editor/PictureEditor'

export default function EditorHarness() {
  const [at, setAt] = useState<{ session: string; file: string } | null>(null)
  const [pictures, setPictures] = useState<string[]>([])
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const [wide, setWide] = useState(false), [roomy, setRoomy] = useState(false)
  useEffect(() => { const q = window.matchMedia('(min-width: 2300px)'), on = () => setRoomy(q.matches); on(); q.addEventListener('change', on); return () => q.removeEventListener('change', on) }, [])
  useEffect(() => {
    const p = new URLSearchParams(window.location.search)
    document.documentElement.setAttribute('data-theme', p.get('theme') === 'polar' ? 'polar' : 'onyx')
    const session = p.get('session') || 'layers-e2e'
    setAt({ session, file: p.get('file') || 'falcamel.jpg' })
    setPictures((p.get('pictures') || 'falcamel.jpg,logo.png').split(','))
  }, [])
  // as the Studio: the editor follows the file a step wrote (a flat picture becomes its -edit.png with the first step)
  const changed = useCallback((now: string) => setAt((a) => (a && a.file !== now ? { ...a, file: now } : a)), [])
  if (!at) return null
  return (
    <div style={{ position: 'fixed', inset: 0, padding: 'var(--padding-app)', display: 'grid', gridTemplateColumns: 'repeat(12, 1fr)', gridTemplateRows: 'minmax(0, 1fr)', gap: 'var(--gap-app)', background: 'var(--bg-app)' }}>
      <div className="bento-card" style={{ gridColumn: `span ${roomy ? 2 : 3}`, display: 'flex' }}><div ref={setSlot} style={{ flex: 1, display: 'flex', minWidth: 0, minHeight: 0 }} /></div>
      <div className="bento-card" style={{ gridColumn: `span ${(wide ? 9 : 7) + (roomy ? 1 : 0)}`, position: 'relative' }}>
        <PictureEditor sessionId={at.session} filename={at.file} pictures={pictures} panel={slot} onChanged={changed} onAssets={() => {}} wide={wide} onWide={() => setWide((v) => !v)} />
      </div>
      {!wide && <div className="bento-card" style={{ gridColumn: 'span 2' }} />}
    </div>
  )
}
