// POST /api/canvas/measure — a page's own measurement, sent by public/__canvas__/measure.js from the
//   page's window: { jobId, index, title, widths, desktop, signals, loadedFonts } → kept for the job and,
//   stamped, for the page (lib/canvas/measure-jobs.ts).
// POST /api/canvas/measure { claim: jobId } — the tab that drives a server job's measuring; the first wins.
//
// Under /api/canvas like the other canvas routes, not /api/admin: on awesome-ux.ch the edge gate answers
// 403 to /api/admin/* without an Authorization header, and Studio isn't behind the login.
import { NextRequest, NextResponse } from 'next/server'
import { gunzipSync } from 'node:zlib'
import { claimJob, fontFamilies, saveFonts, saveMeasurement } from '@/lib/canvas/measure-jobs'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  try {
    // the measuring window sends its measurement gzipped (X-Oskar-Encoding: the edge may strip Content-Encoding)
    const body = req.headers.get('x-oskar-encoding') === 'gzip'
      ? JSON.parse(gunzipSync(Buffer.from(await req.arrayBuffer())).toString('utf8'))
      : await req.json()
    if (typeof body.claim === 'string') return NextResponse.json({ claimed: claimJob(body.claim) })
    // fonts installed on the computer: the families this machine has, then the tab's stack → family map
    // (the files come from this machine's font folders, lib/canvas/system-fonts.ts)
    if (typeof body.fontsList === 'string') return NextResponse.json({ families: fontFamilies(body.fontsList) })
    if (typeof body.fontsFor === 'string') {
      saveFonts(body.fontsFor, body.installed && typeof body.installed === 'object' ? body.installed : {})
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
