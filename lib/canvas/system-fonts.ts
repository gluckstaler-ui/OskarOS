// The fonts installed on the machine Oskar runs on, read from its font folders: every face's family,
// style, full name and PostScript name (a variable font's named instances included), and its file.
// The canvas takes an installed font's files from here — the browser only says which family it draws.
// Ralph, 1 Dec 2026: what Oskar needs it takes; nobody is asked.

import { closeSync, openSync, readSync, readdirSync, statSync } from 'node:fs'
import { homedir, platform } from 'node:os'
import { join } from 'node:path'

export interface SystemFace {
  family: string // the typographic family (name 16, else 1)
  names: string[] // every family name CSS may use for it (16 and 1)
  style: string
  fullName: string
  postscript: string
  file: string
}

/** The font folders of this machine (searched with their subfolders). */
export function fontFolders(): string[] {
  const h = homedir()
  return platform() === 'darwin'
    ? ['/System/Library/Fonts', '/Library/Fonts', join(h, 'Library', 'Fonts')]
    : ['/usr/share/fonts', '/usr/local/share/fonts', join(h, '.fonts'), join(h, '.local', 'share', 'fonts')]
}

const FONT_FILE = /\.(ttf|otf|ttc|otc)$/i
const parsed = new Map<string, { mtimeMs: number; faces: SystemFace[] }>() // a file is read again only when it changed

/** Every face in these folders (default: this machine's font folders). */
export function installedFaces(folders: string[] = fontFolders()): SystemFace[] {
  const out: SystemFace[] = []
  const walk = (dir: string, depth: number) => {
    let entries: import('node:fs').Dirent[]
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      const p = join(dir, e.name)
      if (e.isDirectory()) { if (depth < 4) walk(p, depth + 1); continue }
      if (!FONT_FILE.test(e.name)) continue
      let mtimeMs: number
      try { mtimeMs = statSync(p).mtimeMs } catch { continue }
      let hit = parsed.get(p)
      if (!hit || hit.mtimeMs !== mtimeMs) {
        let faces: SystemFace[] = []
        try { faces = facesOfFile(p) } catch { /* not a font this reader understands: not a candidate */ }
        hit = { mtimeMs, faces }
        parsed.set(p, hit)
      }
      out.push(...hit.faces)
    }
  }
  for (const f of folders) walk(f, 0)
  return out
}

/** The faces of one family (any of its CSS names, case ignored). */
export function familyFaces(family: string, faces: SystemFace[]): SystemFace[] {
  const want = family.toLowerCase()
  return faces.filter((f) => f.names.some((n) => n.toLowerCase() === want))
}

// ── an OpenType reader for the name and fvar tables only ─────────────────────────────────────────────

function readAt(fd: number, pos: number, len: number): Buffer {
  const b = Buffer.alloc(len)
  return b.subarray(0, readSync(fd, b, 0, len, pos))
}

export function facesOfFile(file: string): SystemFace[] {
  const fd = openSync(file, 'r')
  try {
    const head = readAt(fd, 0, 12)
    if (head.length < 12) return []
    let offsets = [0]
    if (head.toString('latin1', 0, 4) === 'ttcf') {
      const n = head.readUInt32BE(8)
      const b = readAt(fd, 12, 4 * n)
      offsets = Array.from({ length: n }, (_, i) => b.readUInt32BE(4 * i))
    }
    return offsets.flatMap((off) => facesAt(fd, off, file))
  } finally {
    closeSync(fd)
  }
}

function facesAt(fd: number, off: number, file: string): SystemFace[] {
  const h = readAt(fd, off, 12)
  if (h.length < 12 || ![0x00010000, 0x4f54544f, 0x74727565].includes(h.readUInt32BE(0))) return [] // TrueType, 'OTTO', 'true'
  const n = h.readUInt16BE(4)
  const dir = readAt(fd, off + 12, 16 * n)
  const tables = new Map<string, { o: number; l: number }>()
  for (let i = 0; i < n; i++) tables.set(dir.toString('latin1', 16 * i, 16 * i + 4), { o: dir.readUInt32BE(16 * i + 8), l: dir.readUInt32BE(16 * i + 12) })
  const nt = tables.get('name')
  if (!nt) return []
  const names = nameTable(readAt(fd, nt.o, nt.l))
  const family = names.get(16) || names.get(1)
  if (!family) return []
  const familyNames = [...new Set([names.get(16), names.get(1)].filter((x): x is string => !!x))]
  const base = { family, names: familyNames, file }
  const fv = tables.get('fvar')
  if (fv) {
    // a variable font: each named instance is a face (Inter Bold, Inter Light Italic, …)
    const b = readAt(fd, fv.o, fv.l)
    const axesOff = b.readUInt16BE(4), axisCount = b.readUInt16BE(8), axisSize = b.readUInt16BE(10)
    const instCount = b.readUInt16BE(12), instSize = b.readUInt16BE(14)
    const faces: SystemFace[] = []
    for (let i = 0; i < instCount; i++) {
      const p = axesOff + axisCount * axisSize + i * instSize
      if (p + instSize > b.length) break
      const style = names.get(b.readUInt16BE(p))
      if (!style) continue
      const psId = instSize >= 6 + 4 * axisCount ? b.readUInt16BE(p + 4 + 4 * axisCount) : 0xffff
      faces.push({ ...base, style, fullName: `${family} ${style}`, postscript: names.get(psId) || `${family}-${style}`.replace(/\s+/g, '') })
    }
    if (faces.length) return faces
  }
  const style = names.get(17) || names.get(2) || 'Regular'
  return [{ ...base, style, fullName: names.get(4) || `${family} ${style}`, postscript: names.get(6) || '' }]
}

/** name ID → string, English (Windows 0x409, then Unicode, then Mac Roman) preferred. */
function nameTable(b: Buffer): Map<number, string> {
  const count = b.readUInt16BE(2), strOff = b.readUInt16BE(4)
  const best = new Map<number, { score: number; s: string }>()
  for (let i = 0; i < count; i++) {
    const r = 6 + 12 * i
    if (r + 12 > b.length) break
    const pid = b.readUInt16BE(r), eid = b.readUInt16BE(r + 2), lid = b.readUInt16BE(r + 4)
    const nid = b.readUInt16BE(r + 6), len = b.readUInt16BE(r + 8), o = b.readUInt16BE(r + 10)
    const raw = b.subarray(strOff + o, strOff + o + len)
    let s: string, score: number
    if (pid === 3 && (eid === 1 || eid === 10)) { s = utf16be(raw); score = lid === 0x409 ? 4 : 1 }
    else if (pid === 0) { s = utf16be(raw); score = 3 }
    else if (pid === 1 && eid === 0) { s = raw.toString('latin1'); score = lid === 0 ? 2 : 0 }
    else continue
    const cur = best.get(nid)
    if (s && (!cur || score > cur.score)) best.set(nid, { score, s })
  }
  return new Map([...best].map(([k, v]) => [k, v.s.trim()]))
}

function utf16be(raw: Buffer): string {
  const c = Buffer.from(raw.subarray(0, raw.length - (raw.length % 2)))
  return c.swap16().toString('utf16le')
}
