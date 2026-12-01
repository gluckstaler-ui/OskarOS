// ============================================================================
// lib/canvas/status.ts — Fast Node status inspector for Session ↔ Figma interplay.
//
// Reads session vibes, working copies (figma/*.figcraft), stamps, and the
// Design System (figma/design-system.figcraft + meta + tokens.css + DESIGN-SYSTEM.md)
// in a few milliseconds without booting the WASM design module.
// ============================================================================
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import { frameMark, readCopy, readLibraryManifest } from './copy'
import { pageStamp } from './stamp'
import { productionOf, workingCopyPath } from './open'
import type { CanvasDocEntry, CanvasSessionStatus, DesignSystemMeta, FigmaFileEntry, VibeCanvasState } from './m3-types'
import { matchField } from '@/lib/markdown-fields'

const VIBE_RE = /^vibe-(\d+)(?:-(.+?))?(?:-v(\d+))?\.html?$/i

function titleCase(s: string): string {
  return s
    .split(/[-_/]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

function readSidecarName(baseDir: string, htmlName: string): string | null {
  const stem = basename(htmlName, extname(htmlName))
  const candidates = [join(baseDir, `${stem}.md`)]
  const vm = htmlName.match(VIBE_RE)
  if (vm) candidates.push(join(baseDir, `VIBE-${vm[1]}.md`), join(baseDir, `vibe-${vm[1]}.md`))
  for (const p of candidates) {
    if (!existsSync(p)) continue
    try {
      const text = readFileSync(p, 'utf8')
      const name = matchField(text, 'Name')?.trim()
      if (name) return name
      const h1 = text.match(/^#\s*VIBE[\s\-_]*\d+\s*[:·\-—]\s*(.+)$/im)?.[1]?.trim()
      if (h1) return h1.replace(/^["']|["']$/g, '')
    } catch {
      /* ignore */
    }
  }
  return null
}

function readBrandName(sessionDir: string, sessionId: string): string {
  const briefPath = join(sessionDir, 'CREATIVE-BRIEF.md')
  if (existsSync(briefPath)) {
    try {
      const text = readFileSync(briefPath, 'utf8')
      const h1 = text.match(/^#\s+(?:Creative Brief\s*[:·\-—]\s*)?(.+)$/im)?.[1]?.trim()
      if (h1 && !/^creative brief$/i.test(h1)) return h1.replace(/\*+/g, '').trim()
      const client = matchField(text, 'Client') || matchField(text, 'Business') || matchField(text, 'Brand')
      if (client) return client.trim()
    } catch {
      /* ignore */
    }
  }
  return titleCase(sessionId.replace(/^\d{4}-\d{2}-\d{2}-/, ''))
}

export function designSystemPaths(sessionDir: string) {
  return {
    figcraft: join(sessionDir, 'figma', 'design-system.figcraft'),
    meta: join(sessionDir, 'figma', 'design-system.meta.json'),
    tokensCss: join(sessionDir, 'tokens.css'),
    doc: join(sessionDir, 'DESIGN-SYSTEM.md'),
  }
}

export function readDesignSystemMeta(sessionDir: string): DesignSystemMeta | null {
  const p = designSystemPaths(sessionDir).meta
  if (!existsSync(p)) return null
  try {
    return JSON.parse(readFileSync(p, 'utf8')) as DesignSystemMeta
  } catch {
    return null
  }
}

export function getCanvasSessionStatus(sessionId: string, sessionDir: string, publicRoot = join(process.cwd(), 'public')): CanvasSessionStatus {
  const dsPaths = designSystemPaths(sessionDir)
  const dsExists = existsSync(dsPaths.figcraft)
  const dsMeta = readDesignSystemMeta(sessionDir)
  const dsMtime = dsExists ? statSync(dsPaths.figcraft).mtimeMs : null
  const hasTokensCss = existsSync(dsPaths.tokensCss)
  const hasDoc = existsSync(dsPaths.doc)

  const SKIP_DIRS = new Set(['figma', 'logs', 'screenshots', 'thumbnails', '_orphans', 'node_modules', '.git'])

  function inspectHtmlEntry(relPage: string, folder: string): CanvasDocEntry {
    const filename = basename(relPage)
    const fullHtml = join(sessionDir, relPage)
    const htmlStat = statSync(fullHtml)
    const htmlMtimeMs = htmlStat.mtimeMs
    const copyPath = workingCopyPath(sessionDir, fullHtml)
    const copyExists = existsSync(copyPath)
    const workingCopyMtimeMs = copyExists ? statSync(copyPath).mtimeMs : null

    let status: VibeCanvasState = 'not-walked'
    if (copyExists) {
      try {
        const doc = readCopy(copyPath)
        // in a production site file, read THIS page's frames (marked oskar.page)
        const sitePage = basename(copyPath).toLowerCase() === 'site.figcraft' ? relPage : undefined
        const recordedStamp = frameMark(doc, 'stamp', sitePage)
        const liveStamp = pageStamp(fullHtml, publicRoot)
        if (recordedStamp && recordedStamp !== liveStamp) {
          status = 'html-updated'
        } else if (workingCopyMtimeMs && workingCopyMtimeMs > htmlMtimeMs + 2500) {
          const syncedAt = frameMark(doc, 'syncedAt', sitePage)
          const syncTs = syncedAt ? Date.parse(syncedAt) : 0
          status = syncTs && workingCopyMtimeMs - syncTs < 2000 ? 'synced' : 'canvas-edited'
        } else {
          status = 'synced'
        }
      } catch {
        status = 'synced'
      }
    }

    let linksTokensCss = false
    try {
      const html = readFileSync(fullHtml, 'utf8')
      linksTokensCss = /tokens\.css/i.test(html)
    } catch {
      /* ignore */
    }

    const vm = filename.match(VIBE_RE)
    const vibeIndex = vm ? Number(vm[1]) : null
    const stem = basename(filename, extname(filename))
    const sidecarDir = dirname(fullHtml)
    const name =
      readSidecarName(sidecarDir, filename) ||
      readSidecarName(sessionDir, filename) ||
      (vm?.[2] ? titleCase(vm[2]) : titleCase(stem))

    return {
      page: relPage,
      filename,
      folder,
      name,
      vibeIndex,
      workingCopyUrl: copyExists ? `/${sessionId}/figma/${basename(copyPath)}` : null,
      status,
      isDesignSystemSource: !!dsMeta && (dsMeta.sourcePage === relPage || dsMeta.sourcePage === filename || basename(dsMeta.sourcePage) === filename),
      linksTokensCss,
      htmlMtimeMs,
      workingCopyMtimeMs,
    }
  }

  const sortDocs = (list: CanvasDocEntry[]) =>
    list.sort((a, b) => {
      const af = a.folder ? 1 : 0
      const bf = b.folder ? 1 : 0
      if (af !== bf) return af - bf
      if (a.vibeIndex != null && b.vibeIndex == null) return -1
      if (a.vibeIndex == null && b.vibeIndex != null) return 1
      if (a.vibeIndex != null && b.vibeIndex != null && a.vibeIndex !== b.vibeIndex) return a.vibeIndex - b.vibeIndex
      return b.htmlMtimeMs - a.htmlMtimeMs
    })

  const rootHtmlFiles = existsSync(sessionDir)
    ? readdirSync(sessionDir).filter((f) => /\.html?$/i.test(f) && !f.startsWith('.'))
    : []
  const vibes: CanvasDocEntry[] = sortDocs(rootHtmlFiles.map((filename) => inspectHtmlEntry(filename, '')))

  // Also scan direct subdirectories (e.g. OldVibes/) for allPages shown in FigCraft's Assets panel
  const subPages: CanvasDocEntry[] = []
  if (existsSync(sessionDir)) {
    for (const entry of readdirSync(sessionDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue
      const subDir = join(sessionDir, entry.name)
      try {
        for (const f of readdirSync(subDir)) {
          if (/\.html?$/i.test(f) && !f.startsWith('.')) {
            subPages.push(inspectHtmlEntry(`${entry.name}/${f}`, entry.name))
          }
        }
      } catch {
        /* ignore unreadable subdir */
      }
    }
  }
  const allPages = sortDocs([...vibes, ...subPages])

  // Scan <session>/figma/*.figcraft so saved copies & custom published libraries appear in FigCraft's Assets panel
  const workingCopyNames = new Set(allPages.map((p) => basename(workingCopyPath(sessionDir, join(sessionDir, p.page))).toLowerCase()))
  const figmaDir = join(sessionDir, 'figma')
  const figmaFiles: FigmaFileEntry[] = []
  const production = productionOf(sessionDir)
  if (existsSync(figmaDir)) {
    for (const f of readdirSync(figmaDir)) {
      if (!/\.figcraft$/i.test(f) || f.startsWith('.') || /\.prev\.figcraft$/i.test(f)) continue
      const full = join(figmaDir, f)
      try {
        const st = statSync(full)
        if (!st.isFile()) continue
        const manifest = readLibraryManifest(full)
        const isDs = f.toLowerCase() === 'design-system.figcraft'
        const isSite = f.toLowerCase() === 'site.figcraft'
        figmaFiles.push({
          filename: f,
          name: isSite && production ? `${production.name} — site (${production.pages.length} pages)` : manifest?.name || titleCase(basename(f, extname(f))),
          url: `/${sessionId}/figma/${encodeURIComponent(f)}`,
          mtimeMs: st.mtimeMs,
          bytes: st.size,
          isDesignSystem: isDs,
          isWorkingCopy: !isDs && (isSite || workingCopyNames.has(f.toLowerCase())),
          isPublishedLibrary: !!manifest,
          libraryName: manifest?.name,
          libraryVersion: manifest?.version,
          components: manifest?.components,
          styles: manifest?.styles,
          variables: manifest?.variables,
        })
      } catch {
        /* ignore */
      }
    }
    figmaFiles.sort((a, b) => {
      if (a.isDesignSystem !== b.isDesignSystem) return a.isDesignSystem ? -1 : 1
      if (a.isPublishedLibrary !== b.isPublishedLibrary) return a.isPublishedLibrary ? -1 : 1
      return b.mtimeMs - a.mtimeMs
    })
  }

  return {
    sessionId,
    production,
    brandName: dsMeta?.brandName || readBrandName(sessionDir, sessionId),
    vibes,
    allPages,
    figmaFiles,
    designSystem: {
      exists: dsExists,
      meta: dsMeta,
      hasTokensCss,
      hasDoc,
      mtimeMs: dsMtime,
    },
  }
}
