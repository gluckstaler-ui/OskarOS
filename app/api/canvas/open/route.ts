// POST /api/canvas/open { sessionId, page } → the page's working copy, walked if it has none yet.
// `page` is the vibe file inside the session folder (`vibe-2-sursee.html`, `Old_Vibes/vibe-11.html`).
// Answers { file: '/<session>/figma/<page>.figcraft', created, walk? } — walk carries the widths, the
// images and the fonts found (a font without a file is listed with why).
// A production session (session config `production`) has ONE file: `page: "site"` (or any production page)
// opens `figma/site.figcraft`, every production page a canvas page of it — app routes (`/crm`) included.
import { NextRequest, NextResponse } from 'next/server'
import { existsSync } from 'fs'
import { resolveSessionDir, resolveSessionFile } from '@/lib/session-paths'
import { openSiteCopy, openWorkingCopy, productionOf } from '@/lib/canvas/open'

export const runtime = 'nodejs'

export async function POST(req: NextRequest) {
  try {
    const { sessionId, page } = await req.json()
    const dir = resolveSessionDir(sessionId)
    if (dir && page === 'site') {
      if (!productionOf(dir)) return NextResponse.json({ error: 'This session is not in production — open a page instead' }, { status: 400 })
      return NextResponse.json(await openSiteCopy(sessionId, dir))
    }
    const file = resolveSessionFile(sessionId, page)
    if (!dir || !file || !/\.html?$/i.test(file)) return NextResponse.json({ error: 'sessionId and page (an .html file in the session) are required' }, { status: 400 })
    if (!existsSync(file)) return NextResponse.json({ error: 'Page not found' }, { status: 404 })
    return NextResponse.json(await openWorkingCopy(sessionId, dir, file))
  } catch (error) {
    console.error('canvas open error:', error)
    return NextResponse.json({ error: String(error instanceof Error ? error.message : error) }, { status: 500 })
  }
}
