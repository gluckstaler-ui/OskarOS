// /canvas/<session>/<page>?control — the canvas page (the Studio tab, repurposed; D9).
// Supports BOTH:
//   • a vibe HTML file inside the session folder (`vibe-2-majlis-landing.html`, `Old_Vibes/vibe-11.html`)
//   • `design-system` (the session's Material 3 Design System library `figma/design-system.figcraft`,
//     optionally with `&from=<vibe>` to auto-generate and open it live).
// Without a page segment, opens the session's most recently changed HTML page (or design-system if present).
import { existsSync, readdirSync, statSync } from 'fs'
import { join } from 'path'
import { notFound, redirect } from 'next/navigation'
import { resolveSessionDir, resolveSessionFile } from '@/lib/session-paths'
import { CanvasHost } from '@/components/canvas/CanvasHost'

export const dynamic = 'force-dynamic'

const decode = (s: string) => {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

const canvasUrl = (id: string, page: string, extra?: string) =>
  `/canvas/${encodeURIComponent(id)}/${page.split('/').map(encodeURIComponent).join('/')}?control${extra ? `&${extra}` : ''}`

function latestPage(dir: string): string | null {
  const pages = readdirSync(dir)
    .filter((f) => /\.html?$/i.test(f))
    .map((f) => ({ f, t: statSync(join(dir, f)).mtimeMs }))
  return pages.sort((a, b) => b.t - a.t)[0]?.f ?? null
}

export default async function CanvasPage({
  params,
  searchParams,
}: {
  params: Promise<{ sessionId: string; vibe?: string[] }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { sessionId, vibe } = await params
  const query = await searchParams
  const id = decode(sessionId)
  const dir = resolveSessionDir(id)
  if (!dir || !existsSync(dir)) notFound()

  const page = (vibe || []).map(decode).join('/')
  const fromParam = typeof query.from === 'string' ? decode(query.from) : undefined

  if (!page) {
    const latest = latestPage(dir)
    if (latest) redirect(canvasUrl(id, latest))
    if (existsSync(join(dir, 'figma', 'design-system.figcraft'))) redirect(canvasUrl(id, 'design-system'))
    notFound()
  }

  if (page === 'design-system') {
    if (!('control' in query)) {
      redirect(canvasUrl(id, 'design-system', fromParam ? `from=${encodeURIComponent(fromParam)}` : undefined))
    }
    return <CanvasHost sessionId={id} page="design-system" initialDoc="design-system" generateFrom={fromParam} />
  }

  const file = resolveSessionFile(id, page)
  if (file && /^figma\/[^/]+\.figcraft$/i.test(page) && existsSync(file)) {
    if (!('control' in query)) redirect(canvasUrl(id, page))
    return <CanvasHost sessionId={id} page={page} initialDoc="vibe" />
  }
  if (!file || !/\.html?$/i.test(file) || !existsSync(file)) notFound()
  if (!('control' in query)) redirect(canvasUrl(id, page))
  return <CanvasHost sessionId={id} page={page} initialDoc="vibe" />
}
