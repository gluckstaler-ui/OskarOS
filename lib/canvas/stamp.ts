// ============================================================================
// lib/canvas/stamp.ts — what a working copy was made from (F3.5).
//
// The stamp is one hash over the page's HTML and every local file it references (stylesheets — tokens.css
// and the session's system stylesheet among them — images, fonts, and what the stylesheets reference in
// turn). The walk writes it on the copy (oskar.stamp); on open, a different stamp means the page changed
// underneath the copy (WebDev rewrote it after an exit, someone edited it): a copy with edits is kept under
// its own name and the page is walked again. FigCraft's version is NOT part of it (until 3 Dec 2026 it was):
// a new FigCraft opens the files the old one saved, and machines update theirs every night — a copy is
// rebuilt when its page or Oskar's own converter (PROTO_VERSION) changed, never because of an update.
// ============================================================================
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const REF = /(?:\bsrc|\bhref|\bposter)\s*=\s*["']([^"'#?]+)[^"']*["']|url\(\s*["']?([^"')#?]+)[^"')]*["']?\s*\)/gi

/** Local files a page or stylesheet references, resolved on disk (inside public/ only). */
function references(text: string, fromDir: string, publicRoot: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(REF)) {
    const ref = (m[1] || m[2] || '').trim()
    if (!ref || /^(https?:|data:|mailto:|tel:|javascript:|\/\/)/i.test(ref) || /\.html?$/i.test(ref)) continue
    let path: string
    try { path = ref.startsWith('/') ? join(publicRoot, decodeURIComponent(ref)) : resolve(fromDir, decodeURIComponent(ref)) } catch { continue }
    if (path.startsWith(publicRoot + '/') && existsSync(path) && statSync(path).isFile()) out.push(path)
  }
  return out
}

export function pageStamp(pageFile: string, publicRoot: string): string {
  const h = createHash('sha256')
  const seen = new Set<string>()
  const add = (path: string, depth: number) => {
    if (seen.has(path)) return
    seen.add(path)
    const bytes = readFileSync(path)
    h.update(path.slice(publicRoot.length)).update('\0').update(bytes)
    if (depth < 2 && /\.(html?|css)$/i.test(path)) for (const r of references(bytes.toString('utf8'), dirname(path), publicRoot)) add(r, depth + 1)
  }
  add(pageFile, 0)
  return h.digest('hex').slice(0, 16)
}
