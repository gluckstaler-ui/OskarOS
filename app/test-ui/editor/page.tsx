'use client'

/**
 * /test-ui/editor?session=<id>&file=<picture>&theme=onyx|polar — the picture editor (image-mode/editor/) on its own:
 * Studio writes the active session for the MCP proxy whenever it loads one, so testing in a scratch session there would
 * move CD's tools. The same editor, routes and files.
 */
import { useCallback, useEffect, useState } from 'react'
import { PictureEditor } from '@/components/image-mode/editor/PictureEditor'

export default function EditorHarness() {
  const [at, setAt] = useState<{ session: string; file: string } | null>(null)
  const [pictures, setPictures] = useState<string[]>([])
  const [closed, setClosed] = useState<string | null>(null)
  useEffect(() => {
    const p = new URLSearchParams(window.location.search)
    document.documentElement.setAttribute('data-theme', p.get('theme') === 'polar' ? 'polar' : 'onyx')
    const session = p.get('session') || 'layers-e2e'
    setAt({ session, file: p.get('file') || 'falcamel.jpg' })
    setPictures((p.get('pictures') || 'falcamel.jpg').split(','))
  }, [])
  const changed = useCallback(() => {}, [])
  if (!at) return null
  return closed ? <p style={{ padding: 40 }} data-testid="closed">Closed on {closed}</p> : <PictureEditor sessionId={at.session} filename={at.file} pictures={pictures} onChanged={changed} onClose={setClosed} />
}
