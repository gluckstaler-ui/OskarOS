/**
 * /api/mcp/generate-image — Tier S `generate_image` tool backend.
 *
 * The agent calls `generate_image({ prompt, ratio?, refs?, slot? })`. We:
 *   1. Resolve `refs` (filenames in session folder) to base64 data URLs
 *      so the existing image-gen pipeline can hand them to Nano.
 *   2. Delegate to the existing /api/generate-image POST endpoint —
 *      same pipeline the frontend uses. That endpoint already publishes
 *      `image_ready` to the event-bus on success (Phase 1), so snackbar /
 *      Assets-panel refresh fires automatically.
 *   3. Return {filename, savedPath, geminiText} to the MCP tool, which
 *      forwards to the agent.
 *
 * Refs not found on disk → tool errors before the API call (no partial state).
 * Refs are NOT silently dropped.
 */

import { NextRequest, NextResponse } from 'next/server'
import { readFile } from 'fs/promises'
import { existsSync } from 'fs'
import path from 'path'
import { createHash } from 'crypto'
import sharp from 'sharp'
import { enqueueBuild } from '@/lib/build-escrow'
import { findPreset, getFlatPresetsForMode } from '@/lib/image-presets'
import { lookByName } from '@/lib/craft/looks'
import { internalHeaders } from '@/lib/auth'
import { ownUrl } from '@/lib/own-url'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 120

interface GenerateImageBody {
  sessionId?: string
  prompt?: string
  ratio?: string
  refs?: string[]
  slot?: string
  imageSize?: '1K' | '2K' | '4K' | '8K'
  background?: 'auto' | 'opaque' | 'transparent'
  task?: 'generate' | 'upscale' | 'layer-decomposition' | 'svg-layering'
  thinkingLevel?: 'MINIMAL' | 'MEDIUM' | 'HIGH'
  /** a black-and-white PNG in the session folder: white may change (refs[0] is the picture edited) */
  mask?: string
  /** The result is a STATE of refs[0]: its frame and size, one thing changed (18 Dec 2026) */
  state?: boolean
  /** A preset by its label (L): Generate's without refs, Edit's with refs (lib/image-presets.ts) */
  preset?: string
  packPsd?: boolean
  defringe?: boolean
}

const VALID_RATIOS = new Set(['1:1', '16:9', '9:16', '3:4', '4:3', '2:3', '3:2', '4:5', '5:4', '21:9'])
const VALID_SIZES = new Set(['1K', '2K', '4K', '8K'])

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as GenerateImageBody | null
  if (!body?.sessionId) {
    return NextResponse.json({ error: 'sessionId required' }, { status: 400 })
  }
  // A preset by name (L, 17 Dec 2026), as Studio's pills do: Generate's presets without refs, Edit's with refs — the
  // preset's text with the agent's specifics in it, its Nano Banana 3 settings unless the call sets its own
  if (body.preset) {
    const mode = body.refs?.length ? 'edit' : 'generate'
    const p = findPreset(mode, body.preset)
    const look = lookByName(body.preset)
    if (!p && look?.name.toLowerCase() === body.preset.trim().toLowerCase()) {
      return NextResponse.json({ error: `"${look.name}" is a Camera Raw look now (the photo's own pixels, no model): image_camera_raw with look "${look.name}"` }, { status: 400 })
    }
    if (!p || (p.kind !== 'generate' && p.kind !== 'edit')) {
      return NextResponse.json({ error: `no ${mode} preset "${body.preset}" — ${mode}'s presets: ${getFlatPresetsForMode(mode).map((x) => x.label).join(', ')}` }, { status: 400 })
    }
    const own = typeof body.prompt === 'string' ? body.prompt.trim() : ''
    body.prompt = p.kind === 'generate' ? `${p.prompt}${own ? `\n\n${own}` : ''}` : p.editFn(own)
    body.task ??= p.nb3?.task
    body.background ??= p.nb3?.background as GenerateImageBody['background']
    body.thinkingLevel ??= p.nb3?.thinkingLevel as GenerateImageBody['thinkingLevel']
    body.imageSize ??= p.nb3?.defaultSize as GenerateImageBody['imageSize']
  }
  if (!body.prompt || typeof body.prompt !== 'string') {
    return NextResponse.json({ error: 'prompt required' }, { status: 400 })
  }

  if (body.state && !body.refs?.length) return NextResponse.json({ error: 'state: the picture it is a state of goes in refs[0]' }, { status: 400 })
  let ratio = body.ratio && VALID_RATIOS.has(body.ratio) ? body.ratio : '16:9'
  const imageSize = body.imageSize && VALID_SIZES.has(body.imageSize) ? body.imageSize : '2K'
  const slot = (body.slot || 'b-roll').trim()

  // Load refs (if any) from the session folder. Missing files = error.
  const sessionDir = path.join(process.cwd(), 'public', body.sessionId)
  const referenceImages: string[] = []
  if (Array.isArray(body.refs) && body.refs.length > 0) {
    for (const ref of body.refs) {
      if (typeof ref !== 'string') continue
      const filePath = path.join(sessionDir, ref)
      if (!existsSync(filePath)) {
        return NextResponse.json(
          { error: `Reference image not found: ${ref}` },
          { status: 400 },
        )
      }
      try {
        const buffer = await readFile(filePath)
        const ext = path.extname(ref).slice(1).toLowerCase() || 'jpeg'
        const mime =
          ext === 'jpg' ? 'image/jpeg' :
          ext === 'jpeg' ? 'image/jpeg' :
          ext === 'png' ? 'image/png' :
          ext === 'webp' ? 'image/webp' :
          'image/jpeg'
        referenceImages.push(`data:${mime};base64,${buffer.toString('base64')}`)
      } catch (err) {
        return NextResponse.json(
          { error: `Failed to load reference ${ref}: ${err instanceof Error ? err.message : String(err)}` },
          { status: 500 },
        )
      }
    }
  }

  // A state keeps the frame of the picture it belongs to: the nearest ratio to ask for, the exact size on arrival
  if (body.state && existsSync(path.join(sessionDir, body.refs![0]))) {
    const m = await sharp(path.join(sessionDir, body.refs![0])).metadata()
    const own = (m.width || 16) / (m.height || 9)
    const off = (r: string) => { const [w, h] = r.split(':').map(Number); return Math.abs(Math.log(w / h / own)) }
    ratio = [...VALID_RATIOS].sort((a, b) => off(a) - off(b))[0]
  }

  // Edit inside a mask: the mask is a file of the session like the refs; the picture it belongs to is refs[0]
  let maskImage: string | undefined
  if (body.mask) {
    if (!referenceImages.length) return NextResponse.json({ error: 'mask needs the picture it belongs to as refs[0]' }, { status: 400 })
    const maskPath = path.join(sessionDir, body.mask)
    if (!existsSync(maskPath)) return NextResponse.json({ error: `Mask not found: ${body.mask}` }, { status: 400 })
    maskImage = `data:image/png;base64,${(await readFile(maskPath)).toString('base64')}`
  }

  // Phase 2.5 (Ralph 2026-04-30): escrowed. Nano takes ~2 min — too long
  // to keep CD's tool call open. Enqueue + return jobId; CD polls via
  // job_status. The downstream /api/generate-image still runs synchronously
  // because the FRONTEND uses it directly (with its own progress UI) —
  // the escrow lives at the MCP wrapper layer only.
  // Dedup target = slot + short prompt hash + ref-set hash. Slot alone
  // collapsed every parallel "hero" generation onto the first one
  // (Ralph 2026-06-28: Iron Man + Batman fired together, Batman silently
  // deduped against Iron Man's job). The prompt hash separates genuinely
  // different work; identical re-fires (same prompt, same slot, same refs)
  // still dedup correctly.
  const promptHash = createHash('sha1').update(body.prompt).digest('hex').slice(0, 10)
  const refsHash = referenceImages.length
    ? createHash('sha1').update(referenceImages.join('|')).digest('hex').slice(0, 6)
    : 'noref'
  const dedupTarget = `${(body.slot || 'b-roll').slice(0, 24)}:${promptHash}:${refsHash}${body.mask ? `:${body.mask}` : ''}${body.state ? ':state' : ''}`

  const enqueued = enqueueBuild({
    sessionId: body.sessionId,
    kind: 'generate_image',
    target: dedupTarget,
    runner: async ({ signal }) => {
      const baseUrl = ownUrl()
      // Google's model is at times busy for minutes (HTTP 429, nothing made or charged). A job has time: it tries again
      // for up to ten minutes before it gives up (18 Dec 2026).
      type Made = { success?: boolean; filename?: string; path?: string; geminiText?: string | null; nb3?: Record<string, unknown>; createdFiles?: string[]; error?: string }
      let data: Made = {}
      for (const start = Date.now(); ;) {
        let upstream: Response
        try {
          upstream = await fetch(`${baseUrl}/api/generate-image`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...internalHeaders() },
            body: JSON.stringify({
              sessionId: body.sessionId,
              vibe: 'cd-direct',
              purpose: slot,
              prompt: body.prompt,
              aspectRatio: ratio,
              imageSize,
              referenceImages,
              background: body.background,
              task: body.task,
              thinkingLevel: body.thinkingLevel,
              maskImage,
              sourceFilenames: Array.isArray(body.refs) ? body.refs : [],
              packPsd: body.packPsd,
              defringe: body.defringe,
              stateOf: body.state ? body.refs![0] : undefined,
            }),
            signal, // cancel_job propagates here
          })
        } catch (err) {
          return {
            ok: false as const,
            error: `Internal call to /api/generate-image failed: ${err instanceof Error ? err.message : String(err)}`,
          }
        }
        data = (await upstream.json().catch(() => ({}))) as Made
        if (upstream.ok && data.success) break
        if (/stayed busy|HTTP 429/.test(data.error || '') && Date.now() - start < 600_000 && !signal.aborted) {
          await new Promise((r) => setTimeout(r, 20_000 + Math.random() * 20_000))
          continue
        }
        return { ok: false as const, error: data.error || `HTTP ${upstream.status}` }
      }
      return {
        ok: true as const,
        result: {
          filename: data.filename,
          savedPath: data.path,
          geminiText: data.geminiText ?? null,
          nb3: data.nb3 ?? null,
          createdFiles: data.createdFiles ?? null,
        },
      }
    },
  })

  return NextResponse.json({
    status: enqueued.job.status,
    jobId: enqueued.job.jobId,
    deduped: enqueued.deduped,
    originalStartedAt: enqueued.originalStartedAt,
  })
}
