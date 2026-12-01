// POST /api/canvas/measure — a page's own measurement, sent by public/__canvas__/measure.js from the
//   page's window: { jobId, index, title, widths, desktop, signals, loadedFonts } → kept for the job and,
//   stamped, for the page (lib/canvas/measure-jobs.ts).
// POST /api/canvas/measure { claim: jobId } — the tab that drives a server job's measuring; the first wins.
//
// Under /api/canvas like the other canvas routes, not /api/admin: on awesome-ux.ch the edge gate answers
// 403 to /api/admin/* without an Authorization header, and Studio isn't behind the login.
import { NextRequest, NextResponse } from 'next/server'
import { claimJob, fontsMissing, saveFonts, saveMeasurement } from '@/lib/canvas/measure-jobs'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    if (typeof body.claim === 'string') return NextResponse.json({ claimed: claimJob(body.claim) })
    // the fonts installed on the computer, handed over by the tab that measured (Local Font Access)
    if (typeof body.fontsHave === 'string') return NextResponse.json({ missing: fontsMissing(body.fontsHave, Array.isArray(body.shas) ? body.shas : []) })
    if (typeof body.fontsFor === 'string') {
      saveFonts(body.fontsFor, { installed: body.installed || {}, faces: body.faces || {}, files: Array.isArray(body.files) ? body.files : [] })
      return NextResponse.json({ ok: true })
    }
    if (typeof body.jobId !== 'string' || typeof body.index !== 'number' || !Array.isArray(body.widths) || !body.widths.length) {
      return NextResponse.json({ error: 'jobId, index and at least one measured width are required' }, { status: 400 })
    }
    const m = saveMeasurement(body.jobId, body.index, {
      href: typeof body.href === 'string' ? body.href : undefined,
      title: String(body.title || ''),
      widths: body.widths,
      desktop: body.desktop,
      signals: body.signals,
      loadedFonts: Array.isArray(body.loadedFonts) ? body.loadedFonts : [],
      installedStacks: Array.isArray(body.installedStacks) ? body.installedStacks : [],
    })
    return NextResponse.json({ ok: true, page: m.page, widths: m.widths.map((w) => w.innerWidth) })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 })
  }
}
