// ============================================================================
// POST /api/admin/sync/apply?target=crm
//
// Applies the CRM log lines that arrived since the last apply — a sync just
// brought the other machine's events-<node>.jsonl (Step 2.3, 2026-11-23).
// Runs inside the server: no restart, no kill. scripts/sync-crm.sh calls it on
// the hub and on this machine after the files are exchanged. Lines already
// applied are skipped by their line cursor; a second call applies nothing.
// ============================================================================
import { NextRequest, NextResponse } from 'next/server'
import { getDb } from '@/lib/crm-boot'
import { incrementalReplay } from '@/lib/crm-replay'
import { getNodeId } from '@/lib/event-log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const NO_CACHE = { 'Cache-Control': 'no-store' }

export function POST(req: NextRequest) {
  if (new URL(req.url).searchParams.get('target') !== 'crm') {
    return NextResponse.json({ ok: false, error: 'target must be crm' }, { status: 400, headers: NO_CACHE })
  }
  try {
    const r = incrementalReplay(getDb())
    return NextResponse.json({
      ok: true, node: getNodeId(), applied: r.appliedEventCount,
      olderSkipped: r.olderSkipped ?? 0, refusedSkipped: r.refusedSkipped ?? 0, malformed: r.malformedLineCount ?? 0,
    }, { headers: NO_CACHE })
  } catch (err) {
    console.error('[sync/apply] CRM apply failed:', err)
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, { status: 500, headers: NO_CACHE })
  }
}
