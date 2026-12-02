// ============================================================================
// lib/canvas/oblique-font.ts — the italic a browser makes itself. A page that asks for italic text in a family it has
// no italic of gets the upright letters slanted (Chrome: x += y / 4). FigCraft only draws faces it has, so that face is
// made here as a font of its own: the page's file, a variable one at the weight asked for, its outlines slanted.
// TrueType outlines (glyf, gvar); null for a font that has none. Used by the canvas worker (Node).
// ============================================================================
const SLANT = 0.25

interface Glyph { contours: number; ends: number[]; flags: number[]; xs: number[]; ys: number[]; parts?: Part[]; xMin: number }
interface Part { flags: number; glyph: number; dx: number; dy: number; m: [number, number, number, number] }

const f2 = (v: number) => Math.max(-32768, Math.min(32767, Math.round(v * 16384)))

export function obliqueFont(src: Buffer, weight: number, style: string): Buffer | null {
  const tables = new Map<string, Buffer>()
  for (let i = 0, n = src.readUInt16BE(4); i < n; i++) { const o = 12 + i * 16, off = src.readUInt32BE(o + 8); tables.set(src.toString('latin1', o, o + 4), src.subarray(off, off + src.readUInt32BE(o + 12))) }
  const T = (n: string) => tables.get(n)
  const glyf = T('glyf'), loca = T('loca'), head = T('head'), hhea = T('hhea'), hmtx = T('hmtx'), maxp = T('maxp'), os2 = T('OS/2'), cmap = T('cmap'), name = T('name')
  if (!glyf || !loca || !head || !hhea || !hmtx || !maxp || !os2 || !cmap || !name) return null
  const count = maxp.readUInt16BE(4), long = head.readInt16BE(50) === 1, metrics = hhea.readUInt16BE(34)
  const at = (g: number) => (long ? loca.readUInt32BE(g * 4) : loca.readUInt16BE(g * 2) * 2)

  // ── the weight, as a place on the font's own axes
  const fvar = T('fvar'), gvar = T('gvar')
  const coords: number[] = []
  if (fvar && gvar) {
    const a0 = fvar.readUInt16BE(4), n = fvar.readUInt16BE(8), size = fvar.readUInt16BE(10)
    for (let i = 0; i < n; i++) {
      const o = a0 + i * size, tag = fvar.toString('latin1', o, o + 4), [lo, def, hi] = [4, 8, 12].map((k) => fvar.readInt32BE(o + k) / 65536)
      const v = tag === 'wght' ? Math.max(lo, Math.min(hi, weight)) : def
      coords.push(v < def ? (v - def) / (def - lo || 1) : v > def ? (v - def) / (hi - def || 1) : 0)
    }
    const avar = T('avar')
    if (avar) {
      let o = 8
      for (let i = 0; i < Math.min(n, avar.readUInt16BE(6)); i++) {
        const m = avar.readUInt16BE(o), pairs: [number, number][] = []; o += 2
        for (let k = 0; k < m; k++, o += 4) pairs.push([avar.readInt16BE(o) / 16384, avar.readInt16BE(o + 2) / 16384])
        for (let k = 1; k < pairs.length; k++) if (coords[i] >= pairs[k - 1][0] && coords[i] <= pairs[k][0]) { const [a, b] = [pairs[k - 1], pairs[k]]; coords[i] = b[0] === a[0] ? b[1] : a[1] + (b[1] - a[1]) * (coords[i] - a[0]) / (b[0] - a[0]); break }
      }
    }
  }

  // ── outlines in
  const readGlyph = (g: number): Glyph | null => {
    const s = at(g), e = at(g + 1)
    if (e <= s) return null
    const contours = glyf.readInt16BE(s), out: Glyph = { contours, ends: [], flags: [], xs: [], ys: [], xMin: glyf.readInt16BE(s + 2) }
    let o = s + 10
    if (contours < 0) {
      out.parts = []
      for (let more = true; more;) {
        const flags = glyf.readUInt16BE(o), glyph = glyf.readUInt16BE(o + 2); o += 4
        let dx: number, dy: number
        if (flags & 1) { dx = glyf.readInt16BE(o); dy = glyf.readInt16BE(o + 2); o += 4 } else { dx = glyf.readInt8(o); dy = glyf.readInt8(o + 1); o += 2 }
        const m: Part['m'] = [1, 0, 0, 1], q = () => { const v = glyf.readInt16BE(o) / 16384; o += 2; return v }
        if (flags & 8) m[0] = m[3] = q(); else if (flags & 0x40) { m[0] = q(); m[3] = q() } else if (flags & 0x80) { m[0] = q(); m[1] = q(); m[2] = q(); m[3] = q() }
        out.parts.push({ flags, glyph, dx, dy, m })
        more = !!(flags & 0x20)
      }
      return out
    }
    for (let i = 0; i < contours; i++, o += 2) out.ends.push(glyf.readUInt16BE(o))
    o += 2 + glyf.readUInt16BE(o)
    const n = contours ? out.ends[contours - 1] + 1 : 0
    while (out.flags.length < n) { const f = glyf[o++]; out.flags.push(f); if (f & 8) for (let r = glyf[o++]; r > 0; r--) out.flags.push(f) }
    const axis = (short: number, same: number) => { let v = 0; return out.flags.map((f) => { if (f & short) v += f & same ? glyf[o++] : -glyf[o++]; else if (!(f & same)) { v += glyf.readInt16BE(o); o += 2 } return v }) }
    out.xs = axis(2, 16); out.ys = axis(4, 32)
    return out
  }

  // ── a variable font's outline at these coordinates (gvar, with the points between interpolated)
  const advanceOf = (g: number) => hmtx.readUInt16BE(Math.min(g, metrics - 1) * 4)
  const lsbOf = (g: number) => (g < metrics ? hmtx.readInt16BE(g * 4 + 2) : hmtx.readInt16BE(metrics * 4 + (g - metrics) * 2))
  const vary = (g: number, G: Glyph | null): { left: number; right: number } => {
    const still = { left: 0, right: 0 }
    if (!gvar || !coords.length || coords.every((c) => !c)) return still
    const axes = gvar.readUInt16BE(4), sharedAt = gvar.readUInt32BE(8), wide = gvar.readUInt16BE(14) & 1, data = gvar.readUInt32BE(16)
    const off = (k: number) => data + (wide ? gvar.readUInt32BE(20 + k * 4) : gvar.readUInt16BE(20 + k * 2) * 2)
    const s = off(g)
    if (off(g + 1) <= s) return still
    const n = G ? (G.parts ? G.parts.length : G.xs.length) : 0
    const ox = [...(G ? (G.parts ? G.parts.map((p) => p.dx) : G.xs) : []), 0, 0, 0, 0], oy = [...(G ? (G.parts ? G.parts.map((p) => p.dy) : G.ys) : []), 0, 0, 0, 0]
    const sumX = ox.map(() => 0), sumY = oy.map(() => 0)
    const tuples = gvar.readUInt16BE(s)
    let h = s + 4, d = s + gvar.readUInt16BE(s + 2)
    const points = (): number[] | null => {
      let c = gvar[d++]
      if (!c) return null
      if (c & 0x80) c = ((c & 0x7f) << 8) | gvar[d++]
      const out: number[] = []; let v = 0
      while (out.length < c) { const run = gvar[d++], k = (run & 0x7f) + 1; for (let i = 0; i < k; i++) { v += run & 0x80 ? gvar.readUInt16BE(d) : gvar[d]; d += run & 0x80 ? 2 : 1; out.push(v) } }
      return out
    }
    const deltas = (c: number) => { const out: number[] = []; while (out.length < c) { const run = gvar[d++], k = (run & 0x3f) + 1; for (let i = 0; i < k; i++) { if (run & 0x80) out.push(0); else if (run & 0x40) { out.push(gvar.readInt16BE(d)); d += 2 } else out.push(gvar.readInt8(d++)) } } return out }
    const common = tuples & 0x8000 ? points() : null
    for (let t = 0; t < (tuples & 0xfff); t++) {
      const size = gvar.readUInt16BE(h), idx = gvar.readUInt16BE(h + 2); h += 4
      const read = (o: number) => Array.from({ length: axes }, (_, i) => gvar.readInt16BE(o + i * 2) / 16384)
      let peak: number[], lo: number[] | null = null, hi: number[] | null = null
      if (idx & 0x8000) { peak = read(h); h += axes * 2 } else peak = read(sharedAt + (idx & 0xfff) * axes * 2)
      if (idx & 0x4000) { lo = read(h); hi = read(h + axes * 2); h += axes * 4 }
      let k = 1
      for (let i = 0; i < axes && k; i++) {
        const p = peak[i], c = coords[i] || 0
        if (!p || c === p) continue
        if (lo && hi) { if (c <= lo[i] || c >= hi[i]) k = 0; else k *= c < p ? (c - lo[i]) / (p - lo[i]) : (hi[i] - c) / (hi[i] - p) }
        else if (!c || c < Math.min(0, p) || c > Math.max(0, p)) k = 0
        else k *= c / p
      }
      const next = d + size
      if (k) {
        const pts = idx & 0x2000 ? points() : common
        const c = pts ? pts.length : n + 4, dx = deltas(c), dy = deltas(c)
        if (!pts) for (let i = 0; i < n + 4; i++) { sumX[i] += k * dx[i]; sumY[i] += k * dy[i] }
        else {
          const tx: (number | undefined)[] = Array(n + 4), ty: (number | undefined)[] = Array(n + 4)
          pts.forEach((p, i) => { if (p < n + 4) { tx[p] = dx[i]; ty[p] = dy[i] } })
          if (G && !G.parts) {
            let from = 0
            for (const end of G.ends) {
              const on: number[] = []; for (let i = from; i <= end; i++) if (tx[i] !== undefined) on.push(i)
              if (on.length) for (let i = from; i <= end; i++) {
                if (tx[i] !== undefined) continue
                const b = on.find((j) => j > i) ?? on[0]
                const a = [...on].reverse().find((j) => j < i) ?? on[on.length - 1]
                const mid = (o: number[], ds: (number | undefined)[]) => {
                  const [x1, x2, d1, d2] = [o[a], o[b], ds[a]!, ds[b]!]
                  if (x1 === x2) return d1 === d2 ? d1 : 0
                  const x = o[i]
                  if (x <= Math.min(x1, x2)) return x1 < x2 ? d1 : d2
                  if (x >= Math.max(x1, x2)) return x1 > x2 ? d1 : d2
                  return d1 + (d2 - d1) * (x - x1) / (x2 - x1)
                }
                const gx = mid(ox, tx), gy = mid(oy, ty)
                sumX[i] += k * gx; sumY[i] += k * gy
              }
              from = end + 1
            }
          }
          for (let i = 0; i < n + 4; i++) { if (tx[i] !== undefined) { sumX[i] += k * tx[i]!; sumY[i] += k * ty[i]! } }
        }
      }
      d = next
    }
    if (G?.parts) G.parts.forEach((p, i) => { p.dx += sumX[i]; p.dy += sumY[i] })
    else if (G) { G.xs = G.xs.map((x, i) => x + sumX[i]); G.ys = G.ys.map((y, i) => y + sumY[i]) }
    return { left: sumX[n], right: sumX[n + 1] }
  }

  // ── outlines out, slanted
  const glyphs: (Glyph | null)[] = [], advance: number[] = [], left: number[] = []
  for (let g = 0; g < count; g++) {
    const G = readGlyph(g), origin = G ? G.xMin - lsbOf(g) : 0 // where the glyph's zero is
    const v = vary(g, G)
    advance.push(Math.max(0, Math.round(advanceOf(g) + v.right - v.left)))
    left.push(origin + v.left)
    if (G && !G.parts) { G.xs = G.xs.map((x, i) => Math.round(x + SLANT * G.ys[i])); G.ys = G.ys.map(Math.round) }
    if (G?.parts) for (const p of G.parts) {
      if (p.flags & 2) { p.dx = Math.round(p.dx + SLANT * p.dy); p.dy = Math.round(p.dy) }
      // slanting the whole = each part slanted, its own matrix seen from the slanted side: S·M·S⁻¹ (x' = a·x + c·y, y' = b·x + d·y)
      const [a, b, c, e] = p.m
      p.m = [a + SLANT * b, b, c + SLANT * e - SLANT * (a + SLANT * b), e - SLANT * b]
    }
    glyphs.push(G)
  }
  const boxes = new Map<number, [number, number, number, number]>()
  const box = (g: number, depth = 0): [number, number, number, number] => {
    if (boxes.has(g)) return boxes.get(g)!
    const G = glyphs[g]
    let b: [number, number, number, number] = [0, 0, 0, 0]
    if (G && !G.parts && G.xs.length) b = [Math.min(...G.xs), Math.min(...G.ys), Math.max(...G.xs), Math.max(...G.ys)]
    else if (G?.parts && depth < 6) {
      const xs: number[] = [], ys: number[] = []
      for (const p of G.parts) { const [x0, y0, x1, y1] = box(p.glyph, depth + 1); for (const x of [x0, x1]) for (const y of [y0, y1]) { xs.push(p.m[0] * x + p.m[2] * y + p.dx); ys.push(p.m[1] * x + p.m[3] * y + p.dy) } }
      b = [Math.floor(Math.min(...xs)), Math.floor(Math.min(...ys)), Math.ceil(Math.max(...xs)), Math.ceil(Math.max(...ys))]
    }
    boxes.set(g, b)
    return b
  }
  const chunks: Buffer[] = [], newLoca = Buffer.alloc((count + 1) * 4), newHmtx = Buffer.alloc(count * 4)
  let size = 0
  glyphs.forEach((G, g) => {
    newLoca.writeUInt32BE(size, g * 4)
    const b = box(g)
    newHmtx.writeUInt16BE(Math.min(65535, advance[g]), g * 4)
    newHmtx.writeInt16BE(Math.max(-32768, Math.min(32767, Math.round(G ? b[0] - left[g] : 0))), g * 4 + 2)
    if (!G || (!G.parts && !G.xs.length)) return
    const headB = Buffer.alloc(10); headB.writeInt16BE(G.parts ? -1 : G.contours, 0); b.forEach((v, i) => headB.writeInt16BE(Math.max(-32768, Math.min(32767, v)), 2 + i * 2))
    const body: number[] = [], w16 = (v: number) => body.push((v >> 8) & 255, v & 255)
    if (G.parts) G.parts.forEach((p, i) => {
      const plain = p.m.every((v, k) => Math.abs(v - [1, 0, 0, 1][k]) < 1e-5)
      w16((p.flags & ~(1 | 8 | 0x20 | 0x40 | 0x80 | 0x100)) | 1 | (plain ? 0 : 0x80) | (i < G.parts!.length - 1 ? 0x20 : 0)); w16(p.glyph); w16(p.dx); w16(p.dy)
      if (!plain) p.m.forEach((v) => w16(f2(v)))
    })
    else {
      G.ends.forEach(w16); w16(0)
      const fl: number[] = [], xb: number[] = [], yb: number[] = []
      let px = 0, py = 0
      G.xs.forEach((x, i) => {
        const dx = x - px, dy = G.ys[i] - py; px = x; py = G.ys[i]
        let f = G.flags[i] & (i ? 1 : 0x41)
        if (!dx) f |= 16; else if (Math.abs(dx) < 256) { f |= 2 | (dx > 0 ? 16 : 0); xb.push(Math.abs(dx)) } else xb.push((dx >> 8) & 255, dx & 255)
        if (!dy) f |= 32; else if (Math.abs(dy) < 256) { f |= 4 | (dy > 0 ? 32 : 0); yb.push(Math.abs(dy)) } else yb.push((dy >> 8) & 255, dy & 255)
        fl.push(f)
      })
      body.push(...fl, ...xb, ...yb)
    }
    while ((10 + body.length) % 4) body.push(0)
    const out = Buffer.concat([headB, Buffer.from(body)])
    chunks.push(out); size += out.length
  })
  newLoca.writeUInt32BE(size, count * 4)

  // ── names and flags: the same family, this style, italic
  const text = (id: number): string => {
    const n = name.readUInt16BE(2), base = name.readUInt16BE(4)
    let best = ''
    for (let i = 0; i < n; i++) {
      const o = 6 + i * 12
      if (name.readUInt16BE(o + 6) !== id) continue
      const raw = name.subarray(base + name.readUInt16BE(o + 10), base + name.readUInt16BE(o + 10) + name.readUInt16BE(o + 8))
      if (name.readUInt16BE(o) === 3) return Buffer.from(raw).swap16().toString('utf16le')
      best = raw.toString('latin1')
    }
    return best
  }
  const family = text(16) || text(1), legacy = style.replace(/\s*Italic$/, '')
  const names: [number, string][] = [[1, legacy && legacy !== 'Bold' ? `${family} ${legacy}` : family], [2, legacy === 'Bold' ? 'Bold Italic' : 'Italic'], [3, `${family}-${style}-slanted`], [4, `${family} ${style}`], [5, 'Version 1.000'], [6, `${family}-${style}`.replace(/\s+/g, '')], [16, family], [17, style]]
  const strs = names.map(([, s]) => Buffer.from(s, 'utf16le').swap16()), nameT = Buffer.alloc(6 + names.length * 12)
  nameT.writeUInt16BE(names.length, 2); nameT.writeUInt16BE(nameT.length, 4)
  let so = 0
  names.forEach(([id], i) => { [3, 1, 0x409, id, strs[i].length, so].forEach((v, k) => nameT.writeUInt16BE(v, 6 + i * 12 + k * 2)); so += strs[i].length })
  const hd = Buffer.from(head); hd.writeUInt32BE(0, 8); hd.writeInt16BE(1, 50); hd.writeUInt16BE((hd.readUInt16BE(44) & ~1) | 2 | (weight >= 650 ? 1 : 0), 44)
  const hh = Buffer.from(hhea); hh.writeUInt16BE(count, 34)
  const os = Buffer.from(os2); os.writeUInt16BE(weight, 4); os.writeUInt16BE((os.readUInt16BE(62) & ~(64 | 32)) | 1 | (weight >= 650 ? 32 : 0), 62)
  const post = Buffer.alloc(32); (T('post') || post).copy(post, 0, 0, 32); post.writeUInt32BE(0x00030000, 0); post.writeInt32BE(Math.round(-Math.atan(SLANT) * 180 / Math.PI * 65536), 4)
  const keep = new Map<string, Buffer>([['OS/2', os], ['cmap', cmap], ['glyf', Buffer.concat(chunks)], ['head', hd], ['hhea', hh], ['hmtx', newHmtx], ['loca', newLoca], ['maxp', maxp], ['name', Buffer.concat([nameT, ...strs])], ['post', post]])
  for (const t of ['GPOS', 'GSUB', 'GDEF', 'kern']) if (T(t)) keep.set(t, T(t)!)
  return sfnt([...keep].sort((a, b) => (a[0] < b[0] ? -1 : 1)))
}

function sfnt(tables: [string, Buffer][]): Buffer {
  const sum = (b: Buffer) => { let s = 0; for (let i = 0; i < b.length; i += 4) s = (s + (((b[i] << 24) | ((b[i + 1] || 0) << 16) | ((b[i + 2] || 0) << 8) | (b[i + 3] || 0)) >>> 0)) >>> 0; return s }
  const dir = Buffer.alloc(12 + tables.length * 16), p2 = 2 ** Math.floor(Math.log2(tables.length))
  dir.writeUInt32BE(0x00010000, 0); dir.writeUInt16BE(tables.length, 4); dir.writeUInt16BE(p2 * 16, 6); dir.writeUInt16BE(Math.log2(p2), 8); dir.writeUInt16BE((tables.length - p2) * 16, 10)
  const body: Buffer[] = []
  let off = dir.length
  tables.forEach(([tag, b], i) => {
    const pad = Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]), o = 12 + i * 16
    dir.write(tag, o, 'latin1'); dir.writeUInt32BE(sum(pad), o + 4); dir.writeUInt32BE(off, o + 8); dir.writeUInt32BE(b.length, o + 12)
    body.push(pad); off += pad.length
  })
  return Buffer.concat([dir, ...body])
}
