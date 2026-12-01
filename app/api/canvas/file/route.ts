// GET /api/canvas/file?sessionId=…&name=… — a file of `<session>/figma/` (a working copy, a library),
// read from disk on every request.
//
// 2026-12-01, awesome-ux.ch: a page walked a second earlier wrote figma/index.figcraft, but its static
// URL answered 404 — LiteSpeed handed the request to Next, and Next serves only the public/ files that
// existed when it started. The editor then opened the 404 page as the file and stayed on Home. Read
// through this route, a file the server has just written is always there.
import { NextRequest, NextResponse } from 'next/server'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { resolveInside, resolveSessionDir } from '@/lib/session-paths'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const dir = resolveSessionDir(req.nextUrl.searchParams.get('sessionId'))
  const name = (req.nextUrl.searchParams.get('name') || '').replace(/^figma\//, '')
  const file = dir ? resolveInside(join(dir, 'figma'), name) : null
  if (!file || !existsSync(file) || !statSync(file).isFile()) {
    return NextResponse.json({ error: `no figma/${name} in this session` }, { status: 404 })
  }
  return new NextResponse(new Uint8Array(readFileSync(file)), {
    headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' },
  })
}
