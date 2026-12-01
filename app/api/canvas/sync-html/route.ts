// POST /api/canvas/sync-html { sessionId, page, comments?, note?, force? }
//
// Closes the Vibe Canvas → HTML loop:
//   1. Runs ds-worker.cjs (`diff`) on `<session>/figma/<page>.figcraft` to extract
//      structured canvas edits (`dev.compare`) mapped to real DOM selectors (`oskar.selector`).
//   2. Merges any open canvas comments & optional user note, persists
//      `figma/<stem>.sync-diff.json`, and writes a concise handoff summary to SESSION.md.
//   3. Enqueues a surgical HTML update via Oskar's real `enqueueBuild` + `runWebDev`
//      pipeline (reading the diff file + DESIGN-SYSTEM.md / tokens.css if present),
//      emitting live `build_started` → `build_progress` → `canvas_synced` / `vibe_built` SSE events!
import { NextRequest, NextResponse } from 'next/server'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { resolveSessionDir, resolveSessionFile } from '@/lib/session-paths'
import { workingCopyPath } from '@/lib/canvas/open'
import { diffCanvasWorkingCopy } from '@/lib/canvas/ds-runner'
import type { CanvasCommentSummary } from '@/lib/canvas/m3-types'
import { publish } from '@/lib/event-bus'
import { enqueueBuild } from '@/lib/build-escrow'
import { runWebDev } from '@/lib/run-webdev'
import { resolveWebDevExecution } from '@/lib/session-config'
import { logToChat } from '@/lib/chat-logger'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      sessionId?: string
      page?: string
      comments?: CanvasCommentSummary[]
      note?: string
      force?: boolean
    }
    const { sessionId, page, comments = [], note = '', force = false } = body
    const dir = resolveSessionDir(sessionId)
    const htmlFile = resolveSessionFile(sessionId, page)
    if (!sessionId || !page || !dir || !htmlFile || !/\.html?$/i.test(htmlFile) || !existsSync(htmlFile)) {
      return NextResponse.json({ error: 'sessionId and page (an .html file in the session) are required' }, { status: 400 })
    }

    const copyPath = workingCopyPath(dir, htmlFile)
    if (!existsSync(copyPath)) {
      return NextResponse.json({ error: 'No canvas working copy exists for this page yet.' }, { status: 404 })
    }

    const diff = await diffCanvasWorkingCopy({
      sessionId,
      sessionDir: dir,
      page,
      workingCopyPath: copyPath,
    })
    diff.comments = comments

    const stem = basename(page, extname(page))
    const diffFilePath = join(dir, 'figma', `${stem}.sync-diff.json`)
    const hasEdits = diff.changeCount > 0 || comments.length > 0 || !!note.trim() || force

    // Persist enriched diff + handoff instructions so WebDev sees exact selectors & comments
    const handoffPayload = {
      ...diff,
      note: note.trim() || undefined,
      htmlFile: page,
      hasDesignSystem: existsSync(join(dir, 'tokens.css')),
    }
    writeFileSync(diffFilePath, JSON.stringify(handoffPayload, null, 2))

    if (!hasEdits) {
      return NextResponse.json({
        ok: true,
        dispatched: false,
        changeCount: 0,
        diff,
        message: 'No canvas edits or comments detected since baseline. Make an edit on the canvas (or save with ⌘S) before syncing to HTML.',
      })
    }

    // Build concise bullet summary of what changed on the canvas
    const changeLines = diff.changes.slice(0, 25).map((c) => {
      const sel = c.selector ? `\`${c.selector}\`` : `layer "${c.name}"`
      return `- [${c.viewport}] ${c.kind} ${sel} (${c.type})`
    })
    const commentLines = comments.slice(0, 12).map((c) => `- [Comment${c.layerName ? ` on ${c.layerName}` : ''}] ${c.message}`)
    const summaryBlock = [
      `**Syncing Canvas Edits → \`${page}\`**`,
      `Diff file: \`figma/${stem}.sync-diff.json\` (${diff.changeCount} tracked layer change(s), ${comments.length} canvas comment(s))`,
      ...(note.trim() ? [`User note: ${note.trim()}`] : []),
      ...changeLines,
      ...commentLines,
    ].join('\n')

    try {
      await logToChat(sessionId, { kind: 'user', source: 'studio', content: summaryBlock })
    } catch {
      /* non-fatal */
    }

    const { mode, model } = resolveWebDevExecution({}, sessionId)
    const targetSlug = stem

    publish(sessionId, {
      type: 'build_started',
      mode: 'vibes',
      vibeCount: 1,
      rows: [{ id: targetSlug, label: `BUILD HTML · ${page}`, twoStep: true }],
    })

    const enqueued = enqueueBuild({
      sessionId,
      kind: 'build_vibe',
      target: targetSlug,
      runner: async ({ signal }) => {
        publish(sessionId, { type: 'build_progress', target: targetSlug, stage: 'html', milestone: 'Applying canvas diff to HTML' })
        try {
          const targetInstruction =
            `SURGICAL CANVAS-TO-HTML SYNC for "${page}". ` +
            `Read \`figma/${stem}.sync-diff.json\` (and \`DESIGN-SYSTEM.md\` / \`tokens.css\` if present) in the session folder. ` +
            `Apply ONLY the requested canvas edits, comments, and layout/text/style updates cleanly to \`${page}\` while preserving the rest of the page's responsive CSS and structure. ` +
            `Work as your agent file's "Canvas Mode" says: after writing, run design_compare("${page}") and fix what it lists until it answers clean: true. ` +
            (note.trim() ? `Extra instruction from Ralph: ${note.trim()}` : '')

          const result = await runWebDev({
            mode,
            model,
            sessionId,
            sessionPath: dir,
            target: targetInstruction,
            abortSignal: signal,
            hasCritique: false,
            onToolCall: (toolName, input) => {
              if (toolName === 'build_progress') {
                const stage = typeof input?.stage === 'string' ? input.stage : undefined
                const milestone = typeof input?.milestone === 'string' ? input.milestone : undefined
                publish(sessionId, { type: 'build_progress', target: targetSlug, stage, milestone })
              }
            },
          })

          if (result.status === 'complete') {
            publish(sessionId, {
              type: 'canvas_synced',
              page,
              target: targetSlug,
              changeCount: diff.changeCount,
              htmlPath: `/${sessionId}/${page}`,
            })
            publish(sessionId, {
              type: 'vibe_built',
              target: targetSlug,
              filename: page,
              htmlPath: `/${sessionId}/${page}`,
            })
            try {
              const buildMd = join(dir, 'BUILD.md')
              const prev = existsSync(buildMd) ? readFileSync(buildMd, 'utf8') : '# Build Log\n'
              writeFileSync(
                buildMd,
                prev + `\n## [${new Date().toISOString()}] CANVAS SYNC → ${page}\n**Status:** COMPLETE (${diff.changeCount} changes)\n`,
              )
            } catch {
              /* non-fatal */
            }
            return { ok: true }
          } else {
            const errMsg = result.error || 'Canvas sync build failed'
            publish(sessionId, {
              type: 'vibe_failed',
              target: targetSlug,
              error: errMsg,
            })
            return { ok: false, error: errMsg }
          }
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err)
          publish(sessionId, {
            type: 'vibe_failed',
            target: targetSlug,
            error: errMsg,
          })
          return { ok: false, error: errMsg }
        }
      },
    })

    return NextResponse.json({
      ok: true,
      dispatched: true,
      jobId: enqueued.job.jobId,
      deduped: enqueued.deduped,
      changeCount: diff.changeCount,
      commentsCount: comments.length,
      diff,
    })
  } catch (err) {
    console.error('[canvas/sync-html] error:', err)
    return NextResponse.json({ error: String(err instanceof Error ? err.message : err) }, { status: 500 })
  }
}
