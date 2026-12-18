/**
 * /api/mcp/generate-video — the `generate_video` tool (18 Dec 2026): CD films what a page scrolls through.
 *
 * The VIDEO tab's own generation (/api/generate-video: Gemini Omni Flash, recorded in LINEAGE.json), as a job like
 * generate_image: the call returns a jobId, job_status has the result. Longer than 10 s = parts, each extending the one
 * before (as the tab does). The finished film is also written for scrubbing — a keyframe every few frames, no sound,
 * skills/scroll-craft/scripts/encode.sh's settings — with its first frame as the poster. Where ffmpeg is missing (the
 * hub) the film stays as it came, and the answer says so.
 */
import { NextRequest, NextResponse } from 'next/server'
import { existsSync } from 'fs'
import path from 'path'
import { createHash } from 'crypto'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { enqueueBuild } from '@/lib/build-escrow'
import { internalHeaders } from '@/lib/auth'
import { ownUrl } from '@/lib/own-url'
import { resolveSessionDir, resolveSessionFile } from '@/lib/session-paths'
import { MAX_SECONDS, MAX_TOTAL_SECONDS, MIN_SECONDS } from '@/lib/omni-tasks'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const run = promisify(execFile)
const FFMPEG = ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/usr/bin/ffmpeg'].find((p) => existsSync(p))

/** 23 s → 10, 10, 3; 21 s → 10, 8, 3: every part is one Omni takes. */
function partsOf(total: number): number[] {
  const parts: number[] = []
  for (let left = total; left > 0;) {
    let s = Math.min(MAX_SECONDS, left)
    if (left - s > 0 && left - s < MIN_SECONDS) s = left - MIN_SECONDS
    parts.push(s); left -= s
  }
  return parts
}

/** The film for the page: every scroll position is a picture near a keyframe. */
async function forScroll(dir: string, film: string, tall: boolean): Promise<{ scrub: string; poster: string }> {
  const stem = film.replace(/\.mp4$/i, ''), scrub = `${stem}-scrub.mp4`, poster = `${stem}-poster.webp`
  const gop = tall ? 4 : 8, scale = tall ? 'scale=720:-2' : 'scale=-2:1080'
  await run(FFMPEG!, ['-y', '-hide_banner', '-loglevel', 'error', '-i', path.join(dir, film), '-an', '-vf', `${scale}:flags=lanczos,format=yuv420p`,
    '-c:v', 'libx264', '-profile:v', 'high', '-preset', 'medium', '-crf', tall ? '24' : '21', '-g', String(gop), '-keyint_min', String(gop), '-sc_threshold', '0', '-movflags', '+faststart', path.join(dir, scrub)], { timeout: 300_000 })
  const frame = path.join(dir, `.${stem}-poster.png`)
  await run(FFMPEG!, ['-y', '-hide_banner', '-loglevel', 'error', '-i', path.join(dir, scrub), '-frames:v', '1', frame], { timeout: 60_000 })
  const sharp = (await import('sharp')).default, fs = await import('fs/promises')
  await sharp(frame).webp({ quality: 84 }).toFile(path.join(dir, poster))
  await fs.unlink(frame)
  return { scrub, poster }
}

export async function POST(req: NextRequest) {
  const b = (await req.json().catch(() => ({}))) as {
    sessionId?: string; prompt?: string; first?: string; last?: string; refs?: string[]; ratio?: '16:9' | '9:16'
    seconds?: number; resolution?: '720p' | '1080p'; name?: string
  }
  const bad = (error: string) => NextResponse.json({ error }, { status: 400 })
  const sessionId = String(b.sessionId || ''), prompt = String(b.prompt || '').trim(), dir = resolveSessionDir(sessionId)
  if (!dir || !existsSync(dir)) return bad('sessionId must be a session folder name')
  if (!prompt) return bad('prompt required')
  const refs = Array.isArray(b.refs) ? b.refs : []
  for (const f of [b.first, b.last, ...refs]) if (f) { const p = resolveSessionFile(sessionId, f); if (!p || !existsSync(p)) return bad(`not found in the session: ${f}`) }
  if ((b.first || b.last) && refs.length) return bad('frames (first, last) or refs, not both: Omni takes one or the other')
  const ratio = b.ratio === '9:16' ? '9:16' : '16:9'
  const seconds = Math.round(Math.min(MAX_TOTAL_SECONDS, Math.max(MIN_SECONDS, Number(b.seconds) || 8)))
  const parts = partsOf(seconds)
  if (parts.length > 1 && b.last) return bad(`a film of ${seconds} s is made in parts and cannot end on a given last frame: ${MAX_SECONDS} s or less, or no last frame`)
  const url = (f?: string) => (f ? `/${sessionId}/${f}` : undefined)

  const job = enqueueBuild({
    sessionId,
    kind: 'generate_video',
    target: `${(b.name || 'film').slice(0, 24)}:${createHash('sha1').update(JSON.stringify([prompt, b.first, b.last, refs, ratio, seconds])).digest('hex').slice(0, 10)}`,
    runner: async ({ signal }) => {
      let chain: string[] = [], made: { filename: string; interactionId: string; chain: string[]; estUsd: number; error?: string } | undefined, usd = 0
      for (let i = 0; i < parts.length; i++) {
        const r = await fetch(`${ownUrl()}/api/generate-video`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', ...internalHeaders() }, signal,
          body: JSON.stringify({
            sessionId, prompt, kind: 'video', tab: 'video', resolution: b.resolution === '1080p' ? '1080p' : '720p', duration: parts[i], filename: b.name || undefined,
            ...(i ? { continueFrom: made!.interactionId, chain } : { aspectRatio: ratio, first: url(b.first), last: url(b.last), ingredients: refs.map(url) }),
            ...(parts.length > 1 ? { part: { index: i + 1, total: parts.length } } : {}),
            recipe: { prompt, by: 'generate_video' },
          }),
        })
        const d = await r.json().catch(() => ({}))
        if (!r.ok || !d.filename) return { ok: false as const, error: d.error || `HTTP ${r.status}` }
        made = d; chain = d.chain; usd += d.estUsd || 0
      }
      const film = made!.filename
      const scroll = FFMPEG ? await forScroll(dir, film, ratio === '9:16').catch((e) => ({ error: String((e as Error).message).slice(0, 300) })) : { error: 'no ffmpeg on this machine: the film is not cut for scrubbing' }
      return { ok: true as const, result: { filename: film, seconds, ratio, usd: +usd.toFixed(2), ...scroll } }
    },
  })
  return NextResponse.json({ status: job.job.status, jobId: job.job.jobId, deduped: job.deduped, originalStartedAt: job.originalStartedAt })
}
