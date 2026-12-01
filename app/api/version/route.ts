// GET /api/version — the build this server runs, as the deploy stamped it (.next/DEPLOY_VERSION:
// release, version = git commit, build time). Open tabs compare it with the build they loaded
// (components/VersionWatch.tsx) and update themselves after a deploy. Outside /api/admin, so the hub's
// login gate doesn't block it; never cached. On a dev server there is no stamp: { version: null } — the
// tabs leave themselves alone there (hot reload does that job).
import { NextResponse } from 'next/server'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  let v: { release?: string; version?: string; builtAt?: string } = {}
  try { v = JSON.parse(readFileSync(join(process.cwd(), '.next', 'DEPLOY_VERSION'), 'utf8')) } catch { /* a dev server: no stamp */ }
  return NextResponse.json(
    { release: v.release ?? null, version: v.version ?? null, builtAt: v.builtAt ?? null },
    { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' } },
  )
}
