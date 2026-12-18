/**
 * /api/mcp/screenshot — the agents' screenshot tool (Phase 2 Tier S).
 *
 * Resolves a target slug ("vibe-3") OR filename ("vibe-3-foo.html") to an
 * HTML file in the session folder, opens it in Chrome (puppeteer, in the
 * capture worker — lib/capture-spawn.ts shootOwnPage), captures a
 * full-page PNG. Until 1 Dec 2026 it used Playwright, a dev-only package the
 * server never installs: the tool only worked on the MacBook. Saves to `public/{session}/screenshots/` and returns the
 * saved path. Order 66 wipes this directory — screenshots are session-
 * scoped evidence, not durable state.
 *
 * Frame:
 *   mobile  — 390x844  (iPhone 14)
 *   tablet  — 820x1180 (iPad Air)
 *   desktop — 1280x800 (default)
 *
 * No TTL, no cache. Each call writes a fresh file with an ISO timestamp
 * so the agent can compare before/after iterations.
 */

import { NextRequest, NextResponse } from 'next/server'
import { readdir, mkdir, readFile } from 'fs/promises'
import { existsSync } from 'fs'
import path from 'path'
import { publish } from '@/lib/event-bus'
import { internalHeaders } from '@/lib/auth'
import { shootOwnPage } from '@/lib/capture-spawn'
import { ownUrl } from '@/lib/own-url'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 120

const FRAME_DIMS: Record<string, { width: number; height: number }> = {
  mobile: { width: 390, height: 844 },
  tablet: { width: 820, height: 1180 },
  desktop: { width: 1280, height: 800 },
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as
    | { sessionId?: string; target?: string; frame?: string; scroll?: number[]; pointer?: { x?: number; y?: number; press?: boolean } }
    | null
  if (!body?.sessionId) {
    return NextResponse.json({ error: 'sessionId required' }, { status: 400 })
  }
  if (!body.target || typeof body.target !== 'string') {
    return NextResponse.json({ error: 'target required' }, { status: 400 })
  }

  const frame = body.frame && FRAME_DIMS[body.frame] ? body.frame : 'desktop'
  const dims = FRAME_DIMS[frame]
  const sessionDir = path.join(process.cwd(), 'public', body.sessionId)
  const baseUrl = ownUrl()

  // Ralph 2026-05-25 · target resolution has TWO modes:
  //
  //  1. Root-relative path ("/admin.html", "/whatever.html") — for global
  //     pages that live outside any session folder. This is what CD needs
  //     to audit the CRM (admin.html). Previously the only way for CD to
  //     screenshot admin.html was to bail out to a raw Playwright script —
  //     the MCP tool flat-out refused. Now we treat any target starting
  //     with `/` as public-root-relative.
  //
  //  2. Vibe slug / filename — for session artifacts ("vibe-3" or
  //     "vibe-3-the-deployment.html"). Resolved inside `public/{session}/`
  //     as before.
  //
  // The session screenshots dir is still used for output in both modes —
  // sessionId is the audit-scope, regardless of what was screenshotted.
  let htmlFilename: string | null = null
  let targetUrl: string
  let outputSlug: string

  if (body.target.startsWith('/')) {
    // Root-relative target. Works for BOTH a static file in public/ ("/admin.html")
    // AND a Next.js route with no file on disk ("/crm"). Ralph 2026-05-30 — the old
    // `existsSync(public/<target>)` gate 404'd every Next route (the live CRM is at
    // /crm, server-rendered, no public/crm.* file), which is why the Consular's
    // screenshot tool "only reached static public/* files." We navigate the real
    // URL instead; a genuinely-missing target is caught by the HTTP status check
    // after page.goto below.
    htmlFilename = body.target
    targetUrl = `${baseUrl}${body.target}`
    // "/admin.html" → "admin"; "/crm" → "crm"; "/foo/bar.html" → "foo-bar"
    outputSlug = body.target.replace(/^\//, '').replace(/\//g, '-').replace(/\.html?$/, '') || 'root'
  } else {
    // Session-scoped resolution: if already .html, use as-is; otherwise
    // treat as slug and scan the folder for `{slug}*.html` matches.
    if (body.target.endsWith('.html')) {
      if (existsSync(path.join(sessionDir, body.target))) {
        htmlFilename = body.target
      }
    } else {
      try {
        const files = await readdir(sessionDir)
        const candidate =
          files.find((f) => f === `${body.target}.html`) ||
          files.find((f) => f.startsWith(`${body.target}-`) && f.endsWith('.html'))
        htmlFilename = candidate || null
      } catch {
        // sessionDir missing — fall through to error below
      }
    }
    if (!htmlFilename) {
      return NextResponse.json(
        { error: `Target not found: no HTML file matched "${body.target}" in session folder. For global pages outside the session (e.g. admin.html), use a leading slash: "/admin.html".` },
        { status: 404 },
      )
    }
    targetUrl = `${baseUrl}/${body.sessionId}/${htmlFilename}`
    outputSlug = htmlFilename.replace(/\.html$/, '')
  }

  const screenshotsDir = path.join(sessionDir, 'screenshots')
  await mkdir(screenshotsDir, { recursive: true })

  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const outputName = `${outputSlug}-${frame}-${ts}.png`
  const outputPath = path.join(screenshotsDir, outputName)
  const publicSavedPath = `/${body.sessionId}/screenshots/${outputName}`

  // Chrome runs in the capture worker (the Next server can't load puppeteer), one at a time on the machine
  // (lib/chrome-lock.ts), with Scout's launcher (lib/screenshot.ts spawnBrowser). Own pages (e.g. /crm) sit
  // behind the login gate (Step 2.4) when it is on: internalHeaders() lets the worker's Chrome past it.
  const t0 = Date.now()
  try {
    // a scroll page has no single state: positions 0…1, a picture of the window at each (at most 12)
    const scroll = Array.isArray(body.scroll) ? body.scroll.filter((f) => typeof f === 'number' && Number.isFinite(f)).slice(0, 12) : undefined
    const pointer = body.pointer && Number.isFinite(body.pointer.x) && Number.isFinite(body.pointer.y) ? { x: body.pointer.x!, y: body.pointer.y!, press: body.pointer.press === true } : undefined
    const { status, shots, wider, widest } = await shootOwnPage(targetUrl, outputPath, dims, internalHeaders(), scroll?.length ? scroll : pointer ? [0] : undefined, pointer)
    // a genuinely-missing target (typo'd file, dead route) by its real HTTP status — static files and Next routes alike
    if (status >= 400) {
      return NextResponse.json({ error: `Target "${body.target}" returned HTTP ${status} (${targetUrl})` }, { status: 404 })
    }
    if (shots?.length) {
      const savedPaths = shots.map((p) => `/${body.sessionId}/screenshots/${path.basename(p)}`)
      console.log(`[/api/mcp/screenshot] target=${htmlFilename} ${frame} at ${(scroll || [0]).join(', ')} ${Date.now() - t0}ms`)
      try { publish(body.sessionId, { type: 'screenshot_taken', savedPath: savedPaths[0], target: htmlFilename, frame, dims }) } catch {}
      return NextResponse.json({ savedPath: savedPaths[0], savedPaths, frame, dims, target: htmlFilename, ...(wider ? { wider, widest } : {}) })
    }
    const buffer = await readFile(outputPath)
    console.log(`[/api/mcp/screenshot] target=${htmlFilename} ${frame} ${Date.now() - t0}ms`)

    // WP-22 Phase 1 (Ralph 2026-05-06): publish so the chat surface can
    // render a ScreenshotCard. base64 stays out of the event payload —
    // savedPath is enough; the <img> renders from disk via /public.
    try {
      publish(body.sessionId, {
        type: 'screenshot_taken',
        savedPath: publicSavedPath,
        target: htmlFilename,
        frame,
        dims,
      })
    } catch {}

    return NextResponse.json({
      savedPath: publicSavedPath,
      base64: buffer.toString('base64'),
      frame,
      dims,
      target: htmlFilename,
      ...(wider ? { wider, widest } : {}),
    })
  } catch (err) {
    console.error(`[/api/mcp/screenshot] failed for ${targetUrl}:`, err)
    return NextResponse.json({ error: `Screenshot failed: ${err instanceof Error ? err.message : String(err)}`, targetUrl }, { status: 500 })
  }
}
