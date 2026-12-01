// GET /api/canvas/status?sessionId=… — Returns all session vibes with working
// copy sync state + Design System metadata (existence, version, source vibe,
// drifted pages) for both the Gallery cards and the Canvas TopBar switcher.
import { NextRequest, NextResponse } from 'next/server'
import { existsSync } from 'node:fs'
import { resolveSessionDir } from '@/lib/session-paths'
import { getCanvasSessionStatus } from '@/lib/canvas/status'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  try {
    const sessionId = req.nextUrl.searchParams.get('sessionId')
    const dir = resolveSessionDir(sessionId)
    if (!sessionId || !dir || !existsSync(dir)) {
      return NextResponse.json({ error: 'Valid sessionId is required' }, { status: 400 })
    }
    return NextResponse.json(getCanvasSessionStatus(sessionId, dir))
  } catch (err) {
    console.error('[canvas/status] error:', err)
    return NextResponse.json({ error: String(err instanceof Error ? err.message : err) }, { status: 500 })
  }
}
