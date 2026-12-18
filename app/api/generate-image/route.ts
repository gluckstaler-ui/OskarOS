import { NextRequest, NextResponse } from 'next/server'
import { mkdir } from 'fs/promises'
import path from 'path'
import crypto from 'crypto'
import sharp from 'sharp'
import { generateImage, AspectRatio, ImageSize, ImageBackground, ImageTask, ThinkingLevel } from '@/lib/gemini'
import { persistNb3Outputs } from '@/lib/nb3-artifacts'
import { publish } from '@/lib/event-bus'
import { upsertImageMetadata } from '@/lib/images-md-writer'
import { appendLineage, newGenerationId, originOfNew } from '@/lib/lineage-store'
import { resolveSessionFile } from '@/lib/session-paths'
import type { GenerationRecord } from '@/lib/types'

export const maxDuration = 300 // 5 minutes for NB3 SVG_LAYERING / multi-layer / 8K

export interface ImageGenerationPayload {
  sessionId: string
  vibe: string
  purpose: string // hero, menu-bg, portrait, etc.
  prompt: string
  aspectRatio?: AspectRatio
  imageSize?: ImageSize
  referenceImages?: string[] // base64 encoded
  background?: ImageBackground
  task?: ImageTask
  thinkingLevel?: ThinkingLevel
  /** Edit inside a mask: data URL of a black-and-white PNG (white = may change); referenceImages[0] is the picture. */
  maskImage?: string
  /** The referenceImages' file names in the session, in order (the agent's refs): recorded as the sources, and
   *  what decides whether the new picture counts as the client's (L). */
  sourceFilenames?: string[]
  packPsd?: boolean
  defringe?: boolean
  /** The result is a state of this picture of the session: its exact size, recorded as `variantOf`. */
  stateOf?: string
  /**
   * Optional parent prompt block id (e.g. `img-goofy-v1`). When set, the
   * generated `#### filename` IMAGES.md entry nests under that `### img-N`
   * block instead of orphan-appending to the section. Same semantics as
   * /api/edit-image's `promptId` field. Ralph 2026-05-04.
   */
  promptId?: string
}

/**
 * Bug 5 fix (Ralph 2026-04-30): bound + sanitize the slug components so
 * we don't get 110-char filenames when the caller passes prose into
 * `purpose`. A previous Mickey Mouse generation produced
 * `mcp-test-not-assigned-to-any-production-vibe-test-prompt-verifies-track-2-panel-rendering-v1.jpg`.
 *
 * Rule: each component is slugified, lowercased, and capped at SLUG_MAX
 * chars. If the cap truncates, append a 6-char hash of the full slug so
 * different sources don't collide.
 */
const SLUG_MAX = 24
function safeSlug(input: string): string {
  const slug = (input || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    || 'untitled'
  if (slug.length <= SLUG_MAX) return slug
  const head = slug.slice(0, SLUG_MAX).replace(/-+$/, '')
  const hash = crypto.createHash('sha1').update(slug).digest('hex').slice(0, 6)
  return `${head}-${hash}`
}

export async function POST(req: NextRequest) {
  const requestId = Date.now()
  console.log(`=== Image Generation API called [${requestId}] ===`)
  let failedIn: string | undefined // the session, for the failure notice (the body can be read once)

  try {
    const body = await req.json() as ImageGenerationPayload
    failedIn = body.sessionId
    const {
      sessionId,
      vibe,
      purpose,
      prompt,
      aspectRatio,
      imageSize,
      referenceImages,
      promptId,
      background,
      task,
      thinkingLevel,
      maskImage,
      sourceFilenames,
      packPsd,
      defringe,
      stateOf,
    } = body

    if (!sessionId || !vibe || !purpose || (!prompt && task !== 'upscale' && task !== 'layer-decomposition')) {
      return NextResponse.json(
        { error: 'Missing required fields: sessionId, vibe, purpose, prompt' },
        { status: 400 }
      )
    }

    console.log(`[${requestId}] Generating image for ${vibe}/${purpose} (task=${task || 'generate'}, bg=${background || 'auto'}, size=${imageSize || '2K'})`)
    if (prompt) console.log(`[${requestId}] Prompt: ${prompt.substring(0, 100)}...`)

    // Generate image via Nano Banana 3 (supports transparent RGBA, SVG_LAYERING, layer-decomposition, 8K upscale)
    const genResult = await generateImage({
      prompt: prompt || '',
      aspectRatio: aspectRatio || '16:9',
      imageSize: imageSize || '2K',
      referenceImages,
      background,
      task,
      thinkingLevel,
      maskImage,
    })

    // Determine version number by checking existing files
    const sessionDir = path.join(process.cwd(), 'public', sessionId)
    await mkdir(sessionDir, { recursive: true })

    // Bug 5: bound the components before assembling the filename.
    const safeVibe = safeSlug(vibe)
    const safePurpose = safeSlug(purpose)

    const fs = await import('fs')
    const existingFiles = fs.existsSync(sessionDir)
      ? fs.readdirSync(sessionDir).filter(f => f.startsWith(`${safeVibe}-${safePurpose}-v`))
      : []

    const version = existingFiles.reduce((max, f) => {
      const m = f.match(new RegExp(`^${safeVibe}-${safePurpose}-v(\\d+)`))
      return m ? Math.max(max, parseInt(m[1], 10)) : max
    }, 0) + 1

    const persisted = await persistNb3Outputs({
      outputDir: sessionDir,
      baseName: `${safeVibe}-${safePurpose}-v${version}`,
      outputs: genResult.outputs,
      task,
      background,
      thinkingLevel,
      packPsd,
      defringe,
      maskUsed: Boolean(maskImage),
      model: genResult.model,
    })
    let filename = persisted.filename
    // a state of another picture lies exactly on it: the same size to the pixel, and the same kind of file (the model
    // answers now JPEG, now PNG: one jar of four came as a 20 MB PNG, 18 Dec 2026)
    if (stateOf && resolveSessionFile(sessionId, stateOf)) {
      const base = await sharp(resolveSessionFile(sessionId, stateOf)!).metadata(), file = path.join(sessionDir, filename)
      const bytes = await fs.promises.readFile(file), made = await sharp(bytes).metadata()
      const asJpeg = base.format === 'jpeg' && made.format !== 'jpeg', resize = base.width && base.height && (made.width !== base.width || made.height !== base.height)
      if (asJpeg || resize) {
        const same = resize ? sharp(bytes).resize(base.width, base.height, { fit: 'fill' }) : sharp(bytes)
        filename = asJpeg ? filename.replace(/\.[^.]+$/, '.jpg') : filename
        await (base.format === 'jpeg' ? same.jpeg({ quality: 95, chromaSubsampling: '4:4:4' }) : same).toFile(path.join(sessionDir, filename))
        if (filename !== persisted.filename) await fs.promises.unlink(file)
      }
    }
    const publicPath = `/${sessionId}/${filename}`
    console.log(`[${requestId}] Image saved to: ${publicPath} (${persisted.createdFiles.length} file(s))`)

    // Bug 1 fix (Ralph 2026-04-30): ALWAYS write IMAGES.md entry for every
    // successful generation. Was previously only written for Tier-S MCP
    // calls with explicit slot:X, which left the user-initiated UI flow
    // and CD-direct b-roll generations missing from the catalog. The
    // Assets panel reads IMAGES.md — entries it can't find don't exist.
    //
    // Status: READY by default (eligible for hotswap). CD evaluates later
    // and either keeps or downgrades. The vibe field gets the literal
    // input vibe name (could be 'cd-direct' for tool-fired generations);
    // CD can patch via update_image_metadata.
    try {
      const evaluation = genResult.geminiText
        ? genResult.geminiText.replace(/\s+/g, ' ').trim().slice(0, 400)
        : undefined
      await upsertImageMetadata(sessionDir, filename, {
        status: 'READY',
        vibe: vibe || undefined,
        slot: purpose && purpose !== 'b-roll' ? purpose : undefined,
        prompt,
        evaluation,
        // Ralph 2026-05-04: nest under parent ### img-N when caller knows it.
        ...(promptId ? { parentPromptId: promptId } : {}),
      })
    } catch (err) {
      // Non-fatal — file is on disk, the agent can still see it via list_assets.
      console.warn(`[${requestId}] IMAGES.md write failed:`, err)
    }

    // The prompt stays attached (2026-10-23): a LINEAGE.json record like
    // /api/edit-image writes — the Assets panel hydrates "From generation"
    // from it on every reload. CD-direct generations had none before.
    try {
      const lineageMode =
        task === 'layer-decomposition' ? 'decompose' :
        task === 'svg-layering' ? 'svg' :
        task === 'upscale' ? 'upscale' : 'generate'
      const sources = Array.isArray(sourceFilenames) ? sourceFilenames.filter((f) => typeof f === 'string') : []
      const record: GenerationRecord = {
        id: newGenerationId(),
        ...(sources[0] ? { parentImage: sources[0] } : {}),
        sourceImages: sources,
        preset: '',
        userPrompt: prompt || '',
        actualPromptSent: prompt || '',
        resultImage: filename,
        aspectRatio: aspectRatio || '16:9',
        resolution: imageSize || '2K',
        timestamp: new Date().toISOString(),
        mode: lineageMode,
        description: genResult.geminiText?.replace(/\s+/g, ' ').trim() || undefined,
        nb3: persisted.nb3,
        // references without names can't be told apart: counted as the client's, the safe side
        origin: referenceImages?.length && sources.length < referenceImages.length ? 'client' : await originOfNew(sessionId, sources),
        ...(stateOf || (maskImage && sources[0]) ? { variantOf: stateOf || sources[0] } : {}),
      }
      await appendLineage(sessionId, record)
      // the answer's other pictures: each its own record (B)
      for (const extra of persisted.extraFiles) {
        await appendLineage(sessionId, { ...record, id: newGenerationId(), resultImage: extra, nb3: { ...persisted.nb3, psdFile: undefined } })
        await upsertImageMetadata(sessionDir, extra, { status: 'READY', vibe: vibe || undefined, prompt, evaluation: 'Another picture of the same answer' }).catch(() => {})
      }
    } catch (err) {
      console.warn(`[${requestId}] LINEAGE.json append failed:`, err)
    }

    // Phase 2: server-side publish so the event-bus is the single source of
    // truth for `image_ready` notifications. Both the frontend (via
    // /api/events SSE → sessionEvents) and the MCP server (→ CD as a
    // logging notification) consume from here. Replaces the per-route
    // client-side emitImageReady(...) calls in app/page.tsx, which fired a
    // duplicate event on every successful generation.
    publish(sessionId, {
      type: 'image_ready',
      filename,
      imageName: filename,
      slot: purpose,
      vibe,
      version,
      htmlPath: publicPath,
      geminiText: genResult.geminiText || null,
      nanoText: genResult.geminiText || null,
      nb3: persisted.nb3,
      ...(genResult.notice ? { notice: genResult.notice } : {}),
    })

    return NextResponse.json({
      success: true,
      filename,
      path: publicPath,
      vibe,
      purpose,
      version,
      aspectRatio: aspectRatio || '16:9',
      imageSize: imageSize || '2K',
      geminiText: genResult.geminiText || null,
      model: genResult.model,
      ...(genResult.notice ? { notice: genResult.notice } : {}),
      extraFiles: persisted.extraFiles,
      nb3: persisted.nb3,
      createdFiles: persisted.createdFiles.map((f) => (f === persisted.filename ? filename : f)),
    })

  } catch (error) {
    console.error(`[${requestId}] Image generation error:`, error)
    // (until 18 Dec 2026 this read the used-up body again, threw, and the agent got a bare "HTTP 500" for every error)
    if (failedIn) {
      publish(failedIn, {
        type: 'image_failed',
        error: String(error),
        level: 'error',
      })
    }
    return NextResponse.json(
      { error: `Failed to generate image: ${error}` },
      { status: 500 }
    )
  }
}
