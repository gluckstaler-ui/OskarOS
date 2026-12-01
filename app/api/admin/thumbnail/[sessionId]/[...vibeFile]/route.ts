// ==========================================
// Admin API: a vibe's thumbnail
// GET /api/admin/thumbnail/[sessionId]/[...vibeFile]
//
// Reads the file the canvas build left (`<session>/figma/<page>.thumb.png`, drawn by FigCraft) or an older
// one (public/thumbnails/…). Nothing is rendered here: until 1 Dec 2026 this route started a headless
// Chrome inside the server (lib/thumbnail-generator.ts) and failed 850 times on awesome-ux.ch with
// "Failed to load external module puppeteer … open EEXIST". A page without a thumbnail yet answers a card
// in its main colour with its name (lib/thumbnail-generator.ts placeholderSvg).
// ==========================================

import { NextRequest, NextResponse } from 'next/server'
import { readFileSync, existsSync } from 'fs'
import { join } from 'path'
import { resolveSessionDir } from '@/lib/session-paths'
import { placeholderSvg, thumbnailFile } from '@/lib/thumbnail-generator'

interface RouteParams {
  params: Promise<{
    sessionId: string
    /** Catch-all segment — array of path components (e.g. ["VIBE-1", "foo.html"]). */
    vibeFile: string[]
  }>
}

function htmlOf(vibeFile: string[]): string {
  const p = vibeFile.join('/')
  return p.endsWith('.png') ? p.replace(/\.png$/, '.html') : p.endsWith('.html') ? p : `${p}.html`
}

export async function GET(_req: NextRequest, { params }: RouteParams) {
  const { sessionId, vibeFile } = await params
  const dir = resolveSessionDir(sessionId)
  if (!dir || !vibeFile?.length) return NextResponse.json({ error: 'Missing sessionId or vibeFile' }, { status: 400 })
  const htmlFile = htmlOf(vibeFile)
  if (!existsSync(join(dir, htmlFile))) return NextResponse.json({ error: `HTML file not found: ${htmlFile}` }, { status: 404 })
  const file = thumbnailFile(dir, join(process.cwd(), 'public'), sessionId, htmlFile)
  if (file) {
    return new NextResponse(new Uint8Array(readFileSync(file)), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'no-cache' } })
  }
  return new NextResponse(placeholderSvg(dir, htmlFile), { headers: { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-cache' } })
}

// Whether a real thumbnail exists (the card in the main colour doesn't count)
export async function HEAD(_req: NextRequest, { params }: RouteParams) {
  const { sessionId, vibeFile } = await params
  const dir = resolveSessionDir(sessionId)
  const exists = !!dir && !!vibeFile?.length && !!thumbnailFile(dir, join(process.cwd(), 'public'), sessionId, htmlOf(vibeFile))
  return new NextResponse(null, { status: exists ? 200 : 404, headers: { 'X-Thumbnail-Exists': exists ? 'true' : 'false' } })
}
