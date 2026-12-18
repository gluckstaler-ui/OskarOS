/**
 * /api/mcp/image-ops — Phase 2 Tier B (2026-04-30).
 *
 * Thin route → lib/image-ops.ts. The lib does the Sharp work + appends
 * IMAGES.md entry.
 */

import { imageBusy } from '@/lib/gemini'
import { NextResponse } from 'next/server'
import { resolveSessionDir, resolveSessionFile } from '@/lib/session-paths'
import { join } from 'path'
import { existsSync } from 'fs'
import { stat } from 'fs/promises'
import sharp from 'sharp'
import { runImageOp, type ImageOp } from '@/lib/image-ops'
import { stepNow } from '@/lib/layers'
import { inspectImage } from '@/lib/craft/camera-raw-render'
import { readLineage } from '@/lib/lineage-store'

interface OutputInfo {
  filename: string
  dimensions: string // "WxH"
  sizeKB: number
}

async function describe(sessionDir: string, filename: string): Promise<OutputInfo> {
  const abs = join(sessionDir, filename)
  let dimensions = ''
  let sizeKB = 0
  try {
    const st = await stat(abs)
    sizeKB = Math.round(st.size / 1024)
  } catch {}
  try {
    const m = await sharp(abs).metadata()
    if (m.width && m.height) dimensions = `${m.width}x${m.height}`
  } catch {}
  return { filename, dimensions, sizeKB }
}

/**
 * Steps with the image model can take minutes when Google is full, longer than a connection is kept open (a browser's,
 * LiteSpeed's on the hub). A request with `job: true` is answered at once with the job's id; GET ?job=<id> says how it
 * goes and, once it is done, gives what the request would have. Kept for ten minutes after the end. GET ?of=<session>/<file>
 * lists the steps a picture is in, so an editor that is opened again takes them up.
 */
interface Job { at: number; of?: string; /** What was asked, to know it again. */ same?: string; /** Never mind it: it saves nothing any more (lib/layers.ts, `stepNow`). */ stopped?: boolean; label?: string; done?: { status: number; body: unknown } }
const jobs: Map<string, Job> = ((globalThis as any).__oskarImageJobs ??= new Map())

export async function GET(request: Request) {
  const q = new URL(request.url).searchParams, id = q.get('job'), of = q.get('of')
  if (of) return NextResponse.json({ jobs: [...jobs].filter(([, j]) => !j.done && !j.stopped && j.of === of).map(([job, j]) => ({ job, label: j.label || 'Working', at: j.at, asked: j.same ? JSON.parse(j.same).params : undefined })) })
  if (!id) return NextResponse.json(imageBusy())
  const job = jobs.get(id)
  if (!job) return NextResponse.json({ error: 'This step is gone: the server was restarted. The picture is as it was before it.' }, { status: 404 })
  return job.done ? NextResponse.json({ done: true, ...(job.done.body as object) }, { status: 200 }) : NextResponse.json({ done: false, ...imageBusy() })
}

export async function POST(request: Request) {
  // a save of Camera Raw's stage comes as a form: the request in `body`, the developed RGBA pixels in `pixels`
  let body: any = {}
  if ((request.headers.get('content-type') || '').startsWith('multipart/form-data')) {
    const form = await request.formData()
    body = JSON.parse(String(form.get('body') || '{}'))
    const px = form.get('pixels')
    if (px instanceof Blob && body.params?.pixels) body.params.pixels.rgba = Buffer.from(await px.arrayBuffer())
  } else body = await request.json().catch(() => ({}))
  if (body.operation === 'stop') { const job = jobs.get(String(body.job || '')); if (job) job.stopped = true; return NextResponse.json({ ok: !!job && !job.done }) }
  const sessionId = String(body.sessionId || '').trim()
  const filename = String(body.filename || '').trim()
  const operation = String(body.operation || '').trim()
  const params = body.params
  if (!sessionId || !filename || !operation) {
    return NextResponse.json(
      { error: 'sessionId + filename + operation required' },
      { status: 400 },
    )
  }

  const sessionDir = resolveSessionDir(sessionId)
  if (!sessionDir || !resolveSessionFile(sessionId, filename)) {
    return NextResponse.json({ error: 'filename must be a file inside the session folder' }, { status: 400 })
  }
  if (!existsSync(sessionDir)) {
    return NextResponse.json({ error: `session not found: ${sessionId}` }, { status: 404 })
  }

  // `inspect` (work package CR, CD's image_inspect): reads the photo, writes nothing. Folded into this
  // route rather than a new one (new routes have been dropped by the hub's deploys before).
  if (operation === 'inspect') {
    const path = resolveSessionFile(sessionId, filename)!
    if (!existsSync(path)) return NextResponse.json({ error: `not found: ${filename}` }, { status: 404 })
    try {
      const inspect = await inspectImage(path)
      const made = (await readLineage(sessionId)).filter((r) => r.mode === 'camera-raw' && r.resultImage === filename).pop()
      return NextResponse.json({ ok: true, inspect, cameraRaw: made ? { parentImage: made.parentImage, ...made.cameraRaw } : null })
    } catch (e) {
      return NextResponse.json({ error: (e as Error).message }, { status: 400 })
    }
  }

  // WP-IMG-7 (2026-05-06): tag-chip threading. Workshop sends `tag` at the
  // top level (orthogonal to op params). Defaults to B-ROLL for parity with
  // pre-WP-7 behavior; the route doesn't validate the value because the
  // IMAGES.md tag enum is owned by `lib/types.ts` (and the parser tolerates
  // unknown statuses by falling through to undefined).
  const tag = String(body.tag || 'B-ROLL').trim() || 'B-ROLL'

  const op = { operation, params } as ImageOp
  if (body.job === true) {
    for (const [k, j] of jobs) if (j.done && Date.now() - j.at > 600_000) jobs.delete(k)
    // the same step asked for again while it runs is that step (Ralph pressed "Out" three times, 18 Dec 2026: three runs, each over the last)
    const of = `${sessionId}/${filename}`, same = JSON.stringify(op, (k, v) => (k === 'pixels' ? undefined : v)), twin = [...jobs].find(([, j]) => !j.done && !j.stopped && j.of === of && j.same === same)
    if (twin) return NextResponse.json({ job: twin[0] })
    const id = crypto.randomUUID(), job: Job = { at: Date.now(), of, same, label: String(body.label || '').slice(0, 80) }
    jobs.set(id, job)
    void stepNow.run(job, () => runImageOp(sessionDir, filename, op, tag))
      .then((r) => { job.done = r.ok ? { status: 200, body: { ok: true, layers: r.layers, outputs: r.outputs.map((f) => ({ filename: f })) } } : { status: 400, body: { ok: false, error: r.error } } })
      .catch((e) => { job.done = { status: 500, body: { ok: false, error: e instanceof Error ? e.message : String(e) } } })
      .finally(() => { job.at = Date.now() })
    return NextResponse.json({ job: id })
  }
  const result = await runImageOp(sessionDir, filename, op, tag)
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 })
  }
  // 2026-04-30 (Ralph bug C): include dimensions + sizeKB per output so
  // the agent can verify the op landed as specified — not just that some
  // file got written. e.g. resize to w=400 → dimensions reads "400x600".
  const outputs: OutputInfo[] = await Promise.all(
    result.outputs.map((f) => describe(sessionDir, f)),
  )
  return NextResponse.json({ ok: true, outputs, ...(result.layers ? { layers: result.layers } : {}) })
}
