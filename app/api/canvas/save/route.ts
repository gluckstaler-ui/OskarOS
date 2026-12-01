// POST /api/canvas/save?sessionId=…&page=…[&file=…] — the editor's Save, the .figcraft bytes as the body.
// Writes the page's working copy (`<session>/figma/<page>.figcraft`), or with `file` another document
// the person opened in the editor (a .fig, Sketch or Penpot file through File › Open, F1.9) as
// `<session>/figma/<file>.figcraft` beside it. A temporary name, then a rename, so a reader never sees
// half a file. Answers { ok, bytes, file }; the canvas page then sends figcraft:saved.
import { NextRequest, NextResponse } from 'next/server'
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'fs'
import { basename, dirname, join } from 'path'
import { resolveInside, resolveSessionDir, resolveSessionFile } from '@/lib/session-paths'
import { workingCopyPath } from '@/lib/canvas/open'

export const runtime = 'nodejs'

export async function POST(req: NextRequest) {
  try {
    const sessionId = req.nextUrl.searchParams.get('sessionId')
    const page = req.nextUrl.searchParams.get('page')
    const dir = resolveSessionDir(sessionId)
    if (!dir || !existsSync(dir)) return NextResponse.json({ error: 'Valid sessionId is required' }, { status: 400 })
    const bytes = Buffer.from(await req.arrayBuffer())
    // A .figcraft is a zip: anything else is not the document
    if (bytes.length < 4 || bytes.readUInt32LE(0) !== 0x04034b50) return NextResponse.json({ error: 'Not a .figcraft file' }, { status: 400 })
    const other = req.nextUrl.searchParams.get('file')
    let out: string | null = null
    if (page === 'design-system' && !other) {
      out = resolveInside(join(dir, 'figma'), 'design-system.figcraft')
    } else if (other) {
      out = resolveInside(join(dir, 'figma'), basename(other).replace(/\.[^.]*$/, '') + '.figcraft')
    } else if (page && /^figma\/[^/]+\.figcraft$/i.test(page)) {
      out = resolveInside(join(dir, 'figma'), basename(page))
    } else {
      const file = resolveSessionFile(sessionId, page)
      if (!file || !/\.html?$/i.test(file)) return NextResponse.json({ error: 'sessionId and page (an .html file or design-system) are required' }, { status: 400 })
      if (!existsSync(file)) return NextResponse.json({ error: 'Page not found' }, { status: 404 })
      out = workingCopyPath(dir, file)
    }
    if (!out) return NextResponse.json({ error: 'Not a file name for the session\'s figma folder' }, { status: 400 })
    mkdirSync(dirname(out), { recursive: true })
    const tmp = `${out}.tmp-${process.pid}-${Date.now()}`
    writeFileSync(tmp, bytes)
    renameSync(tmp, out)
    return NextResponse.json({ ok: true, bytes: bytes.length, file: `/${sessionId}/figma/${basename(out)}` })
  } catch (error) {
    console.error('canvas save error:', error)
    return NextResponse.json({ error: String(error instanceof Error ? error.message : error) }, { status: 500 })
  }
}
