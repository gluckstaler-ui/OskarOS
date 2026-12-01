// GET  /api/canvas/design-system?sessionId=… — Returns current Design System
//      file URL, fonts, and metadata.
// POST /api/canvas/design-system { sessionId, sourcePage } — Generates a full
//      Material Design 3 7-page FigCraft library (`figma/design-system.figcraft`),
//      `tokens.css`, and `DESIGN-SYSTEM.md` from the selected vibe, logs to
//      SESSION.md, and emits `design_system_ready` on the session SSE bus.
import { NextRequest, NextResponse } from 'next/server'
import { existsSync } from 'node:fs'
import { resolveSessionDir, resolveSessionFile } from '@/lib/session-paths'
import { designSystemPaths, readDesignSystemMeta } from '@/lib/canvas/status'
import { generateDesignSystem, productionPages, sessionFontUrls } from '@/lib/canvas/ds-runner'
import { publish } from '@/lib/event-bus'
import { logToChat } from '@/lib/chat-logger'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const sessionId = req.nextUrl.searchParams.get('sessionId')
  const dir = resolveSessionDir(sessionId)
  if (!sessionId || !dir || !existsSync(dir)) {
    return NextResponse.json({ error: 'Valid sessionId is required' }, { status: 400 })
  }
  const paths = designSystemPaths(dir)
  const exists = existsSync(paths.figcraft)
  const meta = readDesignSystemMeta(dir)
  return NextResponse.json({
    exists,
    file: exists ? `/${sessionId}/figma/design-system.figcraft` : null,
    meta,
    fonts: sessionFontUrls(sessionId, dir),
    hasTokensCss: existsSync(paths.tokensCss),
    hasDoc: existsSync(paths.doc),
  })
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { sessionId?: string; sourcePage?: string; jobId?: string }
    const sessionId = body.sessionId
    const sourcePage = body.sourcePage
    const dir = resolveSessionDir(sessionId)
    // A production session builds its ONE system from all its production pages — no source pick.
    const prod = sessionId && dir ? productionPages(sessionId) : null
    const file = prod ? null : resolveSessionFile(sessionId, sourcePage)
    if (!sessionId || !dir || (!prod && (!sourcePage || !file || !/\.html?$/i.test(file) || !existsSync(file)))) {
      return NextResponse.json(
        { error: 'sessionId and sourcePage (an existing .html vibe in the session) are required' },
        { status: 400 },
      )
    }

    // the public address first: behind LiteSpeed the request names itself https://0.0.0.0:3000
    const origin = process.env.NEXT_PUBLIC_BASE_URL || req.nextUrl.origin || 'http://localhost:3000'
    const res = await generateDesignSystem({
      sessionId,
      sessionDir: dir,
      sourcePage: sourcePage || undefined,
      baseUrl: origin,
      initiator: 'click', // a browser asks: it measures the pages in their own window first (202 { measure })
      jobId: body.jobId,
    })
    if ('measure' in res) return NextResponse.json(res, { status: 202 })

    // Broadcast live to Gallery & Studio clients
    publish(sessionId, {
      type: 'design_system_ready',
      version: res.meta.version,
      sourcePage: res.meta.sourcePage,
      sourceVibeName: res.meta.sourceVibeName,
      file: res.meta.fileUrl,
      tokensCssUrl: res.meta.tokensCssUrl,
      docUrl: res.meta.docUrl,
      counts: res.meta.counts,
      driftedPages: res.meta.driftedPages,
    })

    // Paper trail in SESSION.md so CD + WebDev immediately know the Design System exists
    try {
      await logToChat(sessionId, {
        kind: 'cd-reply',
        source: 'studio',
        content:
          `**Design System v${res.meta.version} generated from ${prod ? prod.pages.map((p) => `\`${p}\``).join(', ') : `\`${sourcePage}\``} (${res.meta.sourceVibeName})**\n` +
          `- **Figma Library:** \`figma/design-system.figcraft\` (${res.meta.counts.pages} Material 3 pages · ${res.meta.counts.variables} variables across ${res.meta.counts.collections} collections · ${res.meta.counts.textStyles} text styles · ${res.meta.counts.componentSets} component sets)\n` +
          `- **CSS Tokens:** \`tokens.css\` · **Agent Contract:** \`DESIGN-SYSTEM.md\`\n` +
          `- **Colors:** ${(res.meta.refColors || []).filter((r) => r.origin === 'defined').length} defined${(res.meta.refColors || []).some((r) => r.origin === 'added') ? ` + ${(res.meta.refColors || []).filter((r) => r.origin === 'added').map((r) => r.id).join(', ')} added` : ''} · Primary \`${res.meta.seedColors.primary.hex}\` (${res.meta.seedColors.primary.name}) · **Icons:** ${res.meta.counts.icons ?? 0} · **Type:** ${res.meta.fonts.display} / ${res.meta.fonts.body}`,
      })
    } catch {
      /* non-fatal */
    }

    return NextResponse.json({
      ok: true,
      file: res.meta.fileUrl,
      meta: res.meta,
      fonts: res.fonts,
      ms: res.ms,
      bytes: res.bytes,
    })
  } catch (err) {
    console.error('[canvas/design-system] generate error:', err)
    return NextResponse.json({ error: String(err instanceof Error ? err.message : err) }, { status: 500 })
  }
}
