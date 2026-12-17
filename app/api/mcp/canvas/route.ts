// POST /api/mcp/canvas { sessionId, action, page?, ... } — the agents' canvas tools
// (mcp-server/tools-canvas.ts): design_changes, design_context, design_compare, design_audit,
// canvas_open, canvas_inspect_assets, canvas_edit, canvas_place_image, canvas_library_sync.
import { NextRequest, NextResponse } from 'next/server'
import {
  canvasEdit,
  canvasInspectAssets,
  canvasLibrarySync,
  canvasOpen,
  canvasPlaceImage,
  canvasPlaceLayers,
  designAudit,
  designChanges,
  designCompare,
  designContext,
} from '@/lib/canvas/agent'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  try {
    const b = (await req.json()) as {
      sessionId?: string
      action?: string
      page?: string
      selectors?: string[]
      ids?: number[]
      reload?: boolean
      commands?: Array<{ command: string; params?: Record<string, unknown> }>
      publish?: boolean
      description?: string
      imageFile?: string
      target?: number
      selector?: string
      mode?: string
      x?: number
      y?: number
      width?: number
      height?: number
      replace?: boolean
      layers?: boolean
      libraryAction?: 'publish' | 'link' | 'update'
      libraryFile?: string
    }
    if (!b.sessionId) return NextResponse.json({ ok: false, error: 'sessionId is required' }, { status: 400 })
    const page = (b.page || '').replace(/^\/+/, '')

    if (b.action === 'library_sync') {
      const sub = b.libraryAction || 'publish'
      return NextResponse.json({
        ok: true,
        result: await canvasLibrarySync(b.sessionId, {
          action: sub,
          page: page || undefined,
          libraryFile: b.libraryFile,
          description: b.description,
          reload: b.reload,
        }),
      })
    }

    if (!page) return NextResponse.json({ ok: false, error: 'page is required' }, { status: 400 })

    switch (b.action) {
      case 'changes': return NextResponse.json({ ok: true, result: await designChanges(b.sessionId, page) })
      case 'context': return NextResponse.json({ ok: true, result: await designContext(b.sessionId, page, b.selectors, b.ids) })
      case 'compare': return NextResponse.json({ ok: true, result: await designCompare(b.sessionId, page) })
      case 'audit': return NextResponse.json({ ok: true, result: await designAudit(b.sessionId, page) })
      case 'open': return NextResponse.json(canvasOpen(b.sessionId, page, !!b.reload))
      case 'inspect_assets': return NextResponse.json({ ok: true, result: await canvasInspectAssets(b.sessionId, page) })
      case 'edit':
        return NextResponse.json({
          ok: true,
          result: await canvasEdit(b.sessionId, page, b.commands || [], {
            reload: b.reload,
            publish: b.publish,
            description: b.description,
          }),
        })
      case 'place_image':
        // a layered picture as a group of its layers (G): `layers: true`
        if (b.layers) return NextResponse.json({ ok: true, result: await canvasPlaceLayers(b.sessionId, page, b.imageFile || '', { x: b.x, y: b.y, width: b.width, reload: b.reload }) })
        return NextResponse.json({
          ok: true,
          result: await canvasPlaceImage(b.sessionId, page, {
            imageFile: b.imageFile || '',
            target: b.target,
            selector: b.selector,
            mode: b.mode,
            x: b.x,
            y: b.y,
            width: b.width,
            height: b.height,
            replace: b.replace,
            reload: b.reload,
          }),
        })
      default: return NextResponse.json({ ok: false, error: `unknown action ${b.action}` }, { status: 400 })
    }
  } catch (error) {
    return NextResponse.json({ ok: false, error: String(error instanceof Error ? error.message : error) }, { status: 500 })
  }
}
