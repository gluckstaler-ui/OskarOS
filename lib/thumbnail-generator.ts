// ==========================================
// Vibe thumbnails — files, never screenshots.
//
// WP "Remove headless Chrome from the hub" (Ralph, 1 Dec 2026): no browser runs on any server. A page's
// thumbnail is the cover FigCraft draws when the page's canvas copy is built (scripts/canvas-worker-entry.ts
// → `<session>/figma/<page>.thumb.png`). Older thumbnails made before that (public/thumbnails/<session>/)
// are still read. A page with neither gets a card in its main colour with its name — the first colour of
// the vibe's own card (`Colors:` in <page>.md / VIBE-N.md, written by the agents), no renderer.
// ==========================================

import { existsSync, readFileSync } from 'fs'
import { basename, extname, join } from 'path'
import { matchField } from './markdown-fields'
import { copyStem } from './canvas/open'

/** The thumbnail file for a page of a session, or null when there is none yet. */
export function thumbnailFile(sessionDir: string, publicRoot: string, sessionId: string, vibeFile: string): string | null {
  for (const p of [
    join(sessionDir, 'figma', `${copyStem(sessionDir, join(sessionDir, vibeFile))}.thumb.png`), // the canvas copy's cover (FigCraft)
    join(publicRoot, 'thumbnails', sessionId, vibeFile.replace(/\.html?$/i, '.png')), // made before 1 Dec 2026
  ]) {
    if (existsSync(p)) return p
  }
  return null
}

/** The vibe's name and main colour, from its card (<page>.md or VIBE-N.md). */
function card(sessionDir: string, vibeFile: string): { name: string; color: string | null } {
  const stem = basename(vibeFile, extname(vibeFile))
  const n = stem.match(/^vibe-(\d+)/i)?.[1]
  for (const p of [join(sessionDir, `${stem}.md`), ...(n ? [join(sessionDir, `VIBE-${n}.md`), join(sessionDir, `vibe-${n}.md`)] : [])]) {
    if (!existsSync(p)) continue
    const text = readFileSync(p, 'utf8')
    return { name: matchField(text, 'Name')?.trim() || stem, color: (matchField(text, 'Colors') || '').match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/)?.[0] || null }
  }
  // no card: the page's own <title>
  try {
    const title = readFileSync(join(sessionDir, vibeFile), 'utf8').match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim()
    if (title) return { name: title, color: null }
  } catch { /* no page file */ }
  return { name: stem, color: null }
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** A 16:9 card: the page's main colour with its name on it. */
export function placeholderSvg(sessionDir: string, vibeFile: string): string {
  const { name, color } = card(sessionDir, vibeFile)
  const bg = color || '#E8E8E8'
  const hex = bg.length === 4 ? bg.replace(/^#(.)(.)(.)$/, '#$1$1$2$2$3$3') : bg
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  const ink = 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#111111' : '#FFFFFF'
  return `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270" viewBox="0 0 480 270"><rect width="480" height="270" fill="${bg}"/><text x="24" y="246" font-family="Inter, Helvetica, Arial, sans-serif" font-size="22" font-weight="600" fill="${ink}">${esc(name.slice(0, 40))}</text></svg>`
}
