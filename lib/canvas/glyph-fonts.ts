// ============================================================================
// lib/canvas/glyph-fonts.ts — the fonts a browser borrows single characters from (an arrow, a star, an emoji the
// text's own font doesn't have), for the canvas: which installed face has a character, and the colour emoji a page
// uses as a small font of their own (Apple Color Emoji is 190 MB; a page uses a handful).
// Used by the canvas worker (Node). Font files are read in place, table by table.
// ============================================================================
import { openSync, readSync, closeSync, fstatSync } from 'node:fs'

interface Tables { fd: number; at: Map<string, { off: number; len: number }> }
const read = (fd: number, off: number, len: number) => { const b = Buffer.alloc(len); readSync(fd, b, 0, len, off); return b }

/** The tables of a font file's face (a collection's `face`-th). */
function tablesOf(fd: number, face = 0): Map<string, { off: number; len: number }> {
  const head = read(fd, 0, 12)
  let start = 0
  if (head.toString('latin1', 0, 4) === 'ttcf') start = read(fd, 12 + face * 4, 4).readUInt32BE(0)
  const n = read(fd, start, 12).readUInt16BE(4), dir = read(fd, start + 12, n * 16)
  const out = new Map<string, { off: number; len: number }>()
  for (let i = 0; i < n; i++) out.set(dir.toString('latin1', i * 16, i * 16 + 4), { off: dir.readUInt32BE(i * 16 + 8), len: dir.readUInt32BE(i * 16 + 12) })
  return out
}
/** Character → glyph, from a cmap table (formats 4 and 12). */
function cmapOf(cmap: Buffer): (cp: number) => number {
  const n = cmap.readUInt16BE(2)
  const subs: { off: number; fmt: number }[] = []
  for (let i = 0; i < n; i++) {
    const plat = cmap.readUInt16BE(4 + i * 8), enc = cmap.readUInt16BE(6 + i * 8), off = cmap.readUInt32BE(8 + i * 8)
    const fmt = cmap.readUInt16BE(off)
    if ((fmt === 12 || fmt === 4) && (plat === 0 || (plat === 3 && (enc === 1 || enc === 10)))) subs.push({ off, fmt })
  }
  subs.sort((a, b) => b.fmt - a.fmt)
  return (cp) => {
    for (const { off, fmt } of subs) {
      if (fmt === 12) {
        let lo = 0, hi = cmap.readUInt32BE(off + 12) - 1
        while (lo <= hi) {
          const m = (lo + hi) >> 1, g = off + 16 + m * 12, s = cmap.readUInt32BE(g), e = cmap.readUInt32BE(g + 4)
          if (cp < s) hi = m - 1; else if (cp > e) lo = m + 1; else return cmap.readUInt32BE(g + 8) + cp - s
        }
      } else if (cp <= 0xffff) {
        const seg = cmap.readUInt16BE(off + 6) / 2
        for (let i = 0; i < seg; i++) {
          if (cp > cmap.readUInt16BE(off + 14 + i * 2)) continue
          const s = cmap.readUInt16BE(off + 16 + seg * 2 + i * 2)
          if (cp < s) break
          const delta = cmap.readUInt16BE(off + 16 + seg * 4 + i * 2), ro = off + 16 + seg * 6 + i * 2, r = cmap.readUInt16BE(ro)
          const g = r === 0 ? cp + delta : cmap.readUInt16BE(ro + r + (cp - s) * 2)
          const v = r === 0 ? g & 0xffff : g ? (g + delta) & 0xffff : 0
          if (v) return v
          break
        }
      }
    }
    return 0
  }
}

const cmaps = new Map<string, (cp: number) => number>()
/** Whether a font file's first face has a character. */
export function hasGlyph(file: string, cp: number): boolean {
  let f = cmaps.get(file)
  if (!f) {
    const fd = openSync(file, 'r')
    try { const t = tablesOf(fd).get('cmap'); f = t ? cmapOf(read(fd, t.off, t.len)) : () => 0 } catch { f = () => 0 } finally { closeSync(fd) }
    cmaps.set(file, f)
  }
  return f(cp) > 0
}

/** The colour emoji `cps` of an sbix font (Apple Color Emoji) as a font of the same name with only them. */
export function emojiFont(file: string, cps: number[], family = 'Apple Color Emoji'): Buffer | null {
  const fd = openSync(file, 'r')
  try {
    if (fstatSync(fd).size < 12) return null
    const t = tablesOf(fd), get = (n: string) => { const e = t.get(n); return e ? read(fd, e.off, e.len) : null }
    const cmap = get('cmap'), head = get('head'), hhea = get('hhea'), maxp = get('maxp'), os2 = get('OS/2'), hm = t.get('hmtx'), sb = t.get('sbix')
    if (!cmap || !head || !hhea || !maxp || !os2 || !hm || !sb) return null
    const glyph = cmapOf(cmap)
    const want = [...new Set(cps)].map((cp) => ({ cp, g: glyph(cp) })).filter((x) => x.g).sort((a, b) => a.cp - b.cp)
    if (!want.length) return null
    const gids = [0, ...want.map((x) => x.g)], n = gids.length
    const metrics = hhea.readUInt16BE(34)
    const hmtx = Buffer.alloc(n * 4)
    gids.forEach((g, i) => { const m = Math.min(g, metrics - 1); read(fd, hm.off + m * 4, 4).copy(hmtx, i * 4) })
    // the strike nearest 160 px: sharp at any text size, small enough to keep
    const sh = read(fd, sb.off, 8), strikes = sh.readUInt32BE(4), offs = read(fd, sb.off + 8, strikes * 4)
    let best = { off: 0, ppem: 0, ppi: 72 }
    for (let i = 0; i < strikes; i++) { const off = sb.off + offs.readUInt32BE(i * 4), h = read(fd, off, 4), ppem = h.readUInt16BE(0); if (!best.ppem || Math.abs(ppem - 160) < Math.abs(best.ppem - 160)) best = { off, ppem, ppi: h.readUInt16BE(2) } }
    const image = (g: number, depth = 0): Buffer => {
      const o = read(fd, best.off + 4 + g * 4, 8), a = o.readUInt32BE(0), b = o.readUInt32BE(4)
      if (b <= a) return Buffer.alloc(0)
      const d = read(fd, best.off + a, b - a)
      return d.toString('latin1', 4, 8) === 'dupe' && depth < 4 ? image(d.readUInt16BE(8), depth + 1) : d
    }
    const pics = gids.map((g, i) => (i ? image(g) : Buffer.alloc(0)))
    const strikeHead = Buffer.alloc(4 + (n + 1) * 4)
    strikeHead.writeUInt16BE(best.ppem, 0); strikeHead.writeUInt16BE(best.ppi, 2)
    let at = strikeHead.length
    pics.forEach((p, i) => { strikeHead.writeUInt32BE(at, 4 + i * 4); at += p.length })
    strikeHead.writeUInt32BE(at, 4 + n * 4)
    const sbixHead = Buffer.alloc(12)
    sbixHead.writeUInt16BE(1, 0); sbixHead.writeUInt16BE(1, 2); sbixHead.writeUInt32BE(1, 4); sbixHead.writeUInt32BE(12, 8)
    const sbix = Buffer.concat([sbixHead, strikeHead, ...pics])
    const groups = Buffer.alloc(want.length * 12)
    want.forEach((x, i) => { groups.writeUInt32BE(x.cp, i * 12); groups.writeUInt32BE(x.cp, i * 12 + 4); groups.writeUInt32BE(i + 1, i * 12 + 8) })
    const sub = Buffer.alloc(16)
    sub.writeUInt16BE(12, 0); sub.writeUInt32BE(16 + groups.length, 4); sub.writeUInt32BE(want.length, 12)
    const ch = Buffer.alloc(12)
    ch.writeUInt16BE(1, 2); ch.writeUInt16BE(3, 4); ch.writeUInt16BE(10, 6); ch.writeUInt32BE(12, 8)
    const names = [[1, family], [2, 'Regular'], [4, family], [6, family.replace(/\s+/g, '')]] as [number, string][]
    const strs = names.map(([, s]) => Buffer.from(s, 'utf16le').swap16())
    const nameT = Buffer.alloc(6 + names.length * 12)
    nameT.writeUInt16BE(names.length, 2); nameT.writeUInt16BE(nameT.length, 4)
    let so = 0
    names.forEach(([id], i) => { const o = 6 + i * 12; [3, 1, 0x409, id, strs[i].length, so].forEach((v, k) => nameT.writeUInt16BE(v, o + k * 2)); so += strs[i].length })
    const hh = Buffer.from(hhea); hh.writeUInt16BE(n, 34)
    const mp = Buffer.from(maxp); mp.writeUInt16BE(n, 4)
    const hd = Buffer.from(head); hd.writeUInt32BE(0, 8); hd.writeInt16BE(0, 50)
    const post = Buffer.alloc(32); post.writeUInt32BE(0x00030000, 0)
    const out: [string, Buffer][] = [['OS/2', os2], ['cmap', Buffer.concat([ch, sub, groups])], ['glyf', Buffer.alloc(4)], ['head', hd], ['hhea', hh], ['hmtx', hmtx], ['loca', Buffer.alloc((n + 1) * 2)], ['maxp', mp], ['name', Buffer.concat([nameT, ...strs])], ['post', post], ['sbix', sbix]]
    const sum = (b: Buffer) => { let s = 0; for (let i = 0; i < b.length; i += 4) s = (s + (((b[i] << 24) | ((b[i + 1] || 0) << 16) | ((b[i + 2] || 0) << 8) | (b[i + 3] || 0)) >>> 0)) >>> 0; return s }
    const dir = Buffer.alloc(12 + out.length * 16)
    dir.writeUInt32BE(0x00010000, 0); dir.writeUInt16BE(out.length, 4)
    const p2 = 2 ** Math.floor(Math.log2(out.length))
    dir.writeUInt16BE(p2 * 16, 6); dir.writeUInt16BE(Math.log2(p2), 8); dir.writeUInt16BE((out.length - p2) * 16, 10)
    let off = dir.length
    const body: Buffer[] = []
    out.forEach(([tag, b], i) => {
      const pad = Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]), o = 12 + i * 16
      dir.write(tag, o, 'latin1'); dir.writeUInt32BE(sum(pad), o + 4); dir.writeUInt32BE(off, o + 8); dir.writeUInt32BE(b.length, o + 12)
      body.push(pad); off += pad.length
    })
    return Buffer.concat([dir, ...body])
  } finally { closeSync(fd) }
}
