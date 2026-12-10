// GET /api/canvas/thumb?sessionId=…&id=… — Fast 480×270 JPEG preview for FigCraft's
// root-level Home project cards (converted pages, unconverted HTML pages, and Design Systems).
import { NextRequest, NextResponse } from 'next/server'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import sharp from 'sharp'
import { resolveInside, resolveSessionDir } from '@/lib/session-paths'
import { zipFileEntry } from '@/lib/canvas/copy'
import { copyStem, runWorker } from '@/lib/canvas/open'
import { placeholderSvg } from '@/lib/thumbnail-generator'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function figcraftEmbeddedThumb(figPath: string): Buffer | null {
  if (!existsSync(figPath)) return null
  try {
    return zipFileEntry(figPath, 'thumbnail.png')?.data ?? null
  } catch {
    return null
  }
}

/** A copy's cover (<name>.thumb.png beside it): FigCraft draws it from the copy when it has none yet
 *  (copies made before the walk drew covers, 1 Dec 2026). */
async function copyCover(copy: string): Promise<Buffer | null> {
  const cover = copy.replace(/\.figcraft$/i, '.thumb.png')
  if (!existsSync(cover)) await runWorker({ mode: 'cover', copy }, 60_000).catch(() => null)
  return existsSync(cover) ? readFileSync(cover) : null
}

function findSessionPreview(dir: string, stem: string): Buffer | null {
  const thumbDir = join(dir, 'thumbnails')
  if (existsSync(thumbDir)) {
    for (const ext of ['.png', '.jpg', '.jpeg', '.webp']) {
      const p = join(thumbDir, `${stem}${ext}`)
      if (existsSync(p)) return readFileSync(p)
    }
  }
  const shotDir = join(dir, 'screenshots')
  if (existsSync(shotDir)) {
    try {
      const needle = stem.toLowerCase()
      const matches = readdirSync(shotDir)
        .filter((f) => /\.(png|jpe?g|webp)$/i.test(f) && f.toLowerCase().includes(needle))
        .map((f) => {
          const full = join(shotDir, f)
          const desktopBoost = /desktop/i.test(f) ? 1 : 0
          return { full, desktopBoost, mtime: statSync(full).mtimeMs }
        })
        .sort((a, b) => b.desktopBoost - a.desktopBoost || b.mtime - a.mtime)
      if (matches[0]) return readFileSync(matches[0].full)
    } catch {
      /* ignore */
    }
  }
  return null
}

export async function GET(req: NextRequest) {
  try {
    const sessionId = req.nextUrl.searchParams.get('sessionId')
    const id = (req.nextUrl.searchParams.get('id') || '').trim().replace(/^\/+/, '')
    const dir = resolveSessionDir(sessionId)
    if (!dir || !existsSync(dir) || !id) {
      return new NextResponse(null, { status: 400 })
    }

    let raw: Buffer | null = null
    if (id === 'design-system' || id === 'figma/design-system.figcraft') {
      raw = figcraftEmbeddedThumb(join(dir, 'figma', 'design-system.figcraft'))
      if (!raw) {
        const coverThumb = join(dir, 'figma', 'design-system.thumb.png')
        if (existsSync(coverThumb)) raw = readFileSync(coverThumb)
      }
    } else if (/\.figcraft$/i.test(id)) {
      const p = resolveInside(join(dir, 'figma'), basename(id))
      if (p) raw = figcraftEmbeddedThumb(p)
      if (!raw && p && existsSync(p)) raw = await copyCover(p)
    } else {
      const stem = basename(id, extname(id))
      const copyPath = resolveInside(join(dir, 'figma'), `${copyStem(dir, join(dir, id))}.figcraft`)
      if (copyPath) raw = figcraftEmbeddedThumb(copyPath)
      if (!raw && copyPath && existsSync(copyPath)) raw = await copyCover(copyPath)
      if (!raw) raw = findSessionPreview(dir, stem)
      // not on the canvas yet: the page's title and main colour (its cover comes with its first open)
      if (!raw) raw = Buffer.from(placeholderSvg(dir, basename(id)))
    }

    if (!raw) {
      return new NextResponse(null, { status: 204 })
    }

    const jpeg = await sharp(raw)
      .resize({ width: 480, height: 270, fit: 'cover', position: 'top' })
      .jpeg({ quality: 80, mozjpeg: true })
      .toBuffer()

    return new NextResponse(new Uint8Array(jpeg), {
      status: 200,
      headers: {
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'private, max-age=30',
      },
    })
  } catch {
    return new NextResponse(null, { status: 204 })
  }
}
