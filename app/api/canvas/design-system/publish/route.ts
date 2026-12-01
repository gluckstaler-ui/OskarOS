// POST /api/canvas/design-system/publish { sessionId } — Exports edited
// variables & styles from `figma/design-system.figcraft`, regenerates
// `tokens.css` & `DESIGN-SYSTEM.md`, scans drifted session pages, logs to
// SESSION.md, and emits `design_system_published` over SSE.
import { NextRequest, NextResponse } from 'next/server'
import { existsSync } from 'node:fs'
import { resolveSessionDir } from '@/lib/session-paths'
import { publishDesignSystem } from '@/lib/canvas/ds-runner'
import { publish } from '@/lib/event-bus'
import { logToChat } from '@/lib/chat-logger'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { sessionId?: string }
    const sessionId = body.sessionId
    const dir = resolveSessionDir(sessionId)
    if (!sessionId || !dir || !existsSync(dir)) {
      return NextResponse.json({ error: 'Valid sessionId is required' }, { status: 400 })
    }

    const res = await publishDesignSystem({ sessionId, sessionDir: dir })

    publish(sessionId, {
      type: 'design_system_published',
      version: res.version,
      variableCount: res.variableCount,
      driftedPages: res.driftedPages,
      tokensCssUrl: `/${sessionId}/tokens.css`,
      docUrl: `/${sessionId}/DESIGN-SYSTEM.md`,
    })

    try {
      await logToChat(sessionId, {
        kind: 'cd-reply',
        source: 'studio',
        content:
          `**Published Design System v${res.version}**\n` +
          `- Exported **${res.variableCount} variables** from \`figma/design-system.figcraft\` → \`tokens.css\` & \`DESIGN-SYSTEM.md\`.\n` +
          (res.driftedPages.length
            ? `- **${res.driftedPages.length} page(s) not yet bound to \`tokens.css\`:** ${res.driftedPages.map((p) => `\`${p}\``).join(', ')}`
            : `- All session HTML pages are linked to \`tokens.css\`.`),
      })
    } catch {
      /* non-fatal */
    }

    return NextResponse.json(res)
  } catch (err) {
    console.error('[canvas/design-system/publish] error:', err)
    return NextResponse.json({ error: String(err instanceof Error ? err.message : err) }, { status: 500 })
  }
}
