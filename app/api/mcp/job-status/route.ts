/**
 * /api/mcp/job-status — poll a single job by jobId, OR list all jobs
 * for a session. Phase 2.5 (Ralph 2026-04-30).
 *
 * Returns server-derived `status` — including "stuck" when a running
 * job has been alive longer than the threshold. CD never does timestamp
 * math; the verdict is in the payload.
 */

import { NextResponse } from 'next/server'
import { getJob, listJobs, gc } from '@/lib/build-escrow'

function handleRequest(sessionId: string, jobId: string | null) {
  if (!sessionId) {
    return NextResponse.json({ error: 'sessionId required' }, { status: 400 })
  }

  gc()

  if (jobId) {
    const job = getJob(jobId)
    if (!job) {
      return NextResponse.json({ error: 'unknown jobId — process may have restarted' }, { status: 404 })
    }
    if (job.sessionId !== sessionId) {
      return NextResponse.json({ error: 'jobId does not belong to this session' }, { status: 403 })
    }
    return NextResponse.json({ job })
  }

  return NextResponse.json({ jobs: listJobs(sessionId) })
}

/** Holds the answer until a job that runs now has ended (the one asked for, or any of the session's), at most
 *  `seconds` — so an agent that has nothing else to do waits in one call and stays in its turn (18 Dec 2026). */
async function waitForOne(sessionId: string, jobId: string | null, seconds: number) {
  const running = () => listJobs(sessionId).filter((j) => (j.status === 'running' || j.status === 'stuck') && (!jobId || j.jobId === jobId)).map((j) => j.jobId)
  const before = running()
  if (!before.length) return
  for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
    await new Promise((r) => setTimeout(r, 1000))
    const now = new Set(running())
    if (before.some((id) => !now.has(id))) return
  }
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}))
  const wait = Math.min(100, Math.max(0, Number(body.wait) || 0))
  if (wait && body.sessionId) await waitForOne(String(body.sessionId).trim(), body.jobId ? String(body.jobId).trim() : null, wait)
  return handleRequest(
    String(body.sessionId || '').trim(),
    body.jobId ? String(body.jobId).trim() : null,
  )
}

export async function GET(request: Request) {
  const url = new URL(request.url)
  return handleRequest(
    url.searchParams.get('sessionId')?.trim() || '',
    url.searchParams.get('jobId')?.trim() || null,
  )
}
