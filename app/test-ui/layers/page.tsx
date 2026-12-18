'use client'

/**
 * /test-ui/layers?session=<id>&file=<layered picture>&theme=onyx|polar — the IMAGE tab's Layers subtab (G, 17 Dec 2026)
 * on its own, like /test-ui/image-ops: Studio writes the active session for the MCP proxy whenever it loads one, so
 * testing in a scratch session there would move CD's tools. The same panels (image-mode/layers/), the same state hook
 * and routes, and the library tile with its layer count (AssetGrid), fed from the session's LINEAGE.json as Studio is.
 */
import { useCallback, useEffect, useState } from 'react'
import { AssetGrid } from '@/components/advanced/AssetGrid'
import { useLayers } from '@/components/image-mode/layers/useLayers'
import { CameraRawOverlay } from '@/components/image-mode/CameraRawTool'
import { LayerCanvas, LayerPrompt, LayerStack } from '@/components/image-mode/layers/LayersPanels'
import { originIn } from '@/lib/picture-origin'
import type { SourceImage } from '@/lib/types'

export default function LayersHarness() {
  const [session, setSession] = useState<string | null>(null)
  const [images, setImages] = useState<SourceImage[]>([])
  const [selected, setSelected] = useState<SourceImage | null>(null)
  const [raw, setRaw] = useState<{ i: number; file: string } | null>(null)
  const [prompt, setPrompt] = useState('')
  const [want, setWant] = useState<string | null>(null)

  const load = useCallback(async (sid: string) => {
    const { records = [] } = await (await fetch(`/api/sessions/${sid}/lineage`)).json()
    const latest = new Map<string, any>()
    for (const r of records) latest.set(r.resultImage, r)
    const layerFiles = new Set<string>()
    for (const r of records) for (const f of [...(r.nb3?.layers || []), ...(r.nb3?.layerState || []).map((l: { file: string }) => l.file)]) layerFiles.add(f)
    const list: SourceImage[] = [...latest.values()]
      .filter((r) => /^nb3-test|^cd-direct|layered-scene/.test(r.resultImage) && !layerFiles.has(r.resultImage) && /\.(png|jpe?g|webp)$/i.test(r.resultImage))
      .reverse()
      .map((r) => ({ id: r.resultImage, filename: r.resultImage, path: `/${sid}/${r.resultImage}`, uploadedAt: r.timestamp, isGenerated: true, nb3: r.nb3, origin: originIn(records, r.resultImage) }))
    setImages(list)
    return list
  }, [])

  useEffect(() => {
    const p = new URLSearchParams(window.location.search)
    document.documentElement.setAttribute('data-theme', p.get('theme') === 'polar' ? 'polar' : 'onyx')
    const sid = p.get('session') || 'canvas-e2e'
    setSession(sid)
    void load(sid).then((list) => setSelected(list.find((x) => x.filename === (p.get('file') || 'nb3-test-split.png')) || null))
  }, [load])

  useEffect(() => {
    if (!want) return
    const img = images.find((x) => x.filename === want)
    if (img) { setSelected(img); setWant(null) }
  }, [want, images])

  const api = useLayers(session, selected, useCallback(() => { if (session) void load(session) }, [session, load]))
  if (!session) return null
  return (
    <div style={{ height: '100vh', display: 'grid', gridTemplateColumns: '320px 1fr 1fr', gridTemplateRows: '3fr 2fr', gap: 10, padding: 10, background: 'var(--bg-app)', color: 'var(--text-main)', fontFamily: "'Inter', sans-serif", fontSize: 13 }}>
      <div className="bento-card" style={{ gridRow: '1 / 3', overflow: 'hidden', display: 'flex', minHeight: 0 }} data-testid="library">
        <AssetGrid sourceImages={images} selectedImageId={selected?.id ?? null} onSelect={setSelected} roleBadgeMap={{}} />
      </div>
      <div className="bento-card" style={{ gridColumn: '2 / 4', overflow: 'hidden', display: 'flex', minHeight: 0 }} data-testid="picture">
        {selected && !api.flat ? <LayerCanvas api={api} sessionId={session} /> : selected ? <img src={selected.path} alt={selected.filename} style={{ maxWidth: '100%', maxHeight: '100%', margin: 'auto' }} /> : null}
      </div>
      <div className="bento-card" style={{ overflow: 'hidden', display: 'flex', minHeight: 0 }} data-testid="stack">
        <LayerStack api={api} sessionId={session} thumb={selected?.path || null} onNameToPrompt={(n) => setPrompt((p) => (p.trim() ? `${p.trimEnd()} ${n}` : n))} onPictureMade={setWant} onLightAndColour={(i) => setRaw({ i, file: api.layers[i].file })} />
        {raw && <CameraRawOverlay sessionId={session} filename={raw.file} onClose={() => setRaw(null)} onSaved={(out) => { api.replaceFile(raw.i, out); setRaw(null) }} />}
      </div>
      <div className="bento-card" style={{ overflow: 'hidden', display: 'flex', minHeight: 0 }} data-testid="prompt">
        <LayerPrompt api={api} prompt={prompt} setPrompt={setPrompt} onMade={setWant} />
      </div>
    </div>
  )
}
