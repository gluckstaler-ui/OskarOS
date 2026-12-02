// GET /api/canvas/serve/<path under public/> — a page as Oskar's measuring window opens it: an HTML page with
// public/__canvas__/hook.js first in its <head> (before the page's own scripts: the capture then sees its
// event listeners and can run its timers, animation frames and sound on a virtual clock — WP-INTERACTIVE-
// PROTOTYPES), every other file as it is. The page's relative links resolve under this same prefix, so its
// scripts, pictures and sounds come through here too. A route, not a rewrite: on the hub LiteSpeed serves
// public/ itself and a rewrite would never see the page.
import { NextRequest, NextResponse } from 'next/server'
import { readFileSync, statSync } from 'node:fs'
import { extname, resolve, sep } from 'node:path'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.jsx': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const root = resolve(process.cwd(), 'public')
  const file = resolve(root, ...(await ctx.params).path.map(decodeURIComponent))
  if (file !== root && !file.startsWith(root + sep)) return new NextResponse('not found', { status: 404 })
  try {
    if (!statSync(file).isFile()) throw new Error('not a file')
  } catch {
    return new NextResponse('not found', { status: 404 })
  }
  const ext = extname(file).toLowerCase()
  const type = TYPES[ext] || 'application/octet-stream'
  if (ext === '.html' || ext === '.htm') {
    const html = readFileSync(file, 'utf8')
    const tag = '<script src="/__canvas__/hook.js"></script>'
    const at = html.search(/<head[^>]*>/i)
    const out = at >= 0 ? html.replace(/<head[^>]*>/i, (m) => m + tag) : tag + html
    return new NextResponse(out, { headers: { 'content-type': type, 'cache-control': 'no-store' } })
  }
  return new NextResponse(new Uint8Array(readFileSync(file)), { headers: { 'content-type': type, 'cache-control': 'no-store' } })
}
