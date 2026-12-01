// ============================================================================
// lib/canvas/font-match.ts — which font FILE a text uses, found the way the browser finds it.
//
// Never by family name alone: Oskar's own hosted-fonts.css registers up to 51 faces under one family
// ('Neue Helvetica') with no font-stretch, so a lookup by family and weight picks the wrong cut. This
// applies CSS Fonts' matching to the page's @font-face rules, in declaration order: the first family in
// the stack that has faces, then stretch, then style, then the nearest weight in the CSS order; of
// faces with identical descriptors the LAST declared wins, as in the browser. A family with no
// @font-face is a font installed on the computer: `local:<family>`.
// ============================================================================

export interface FontFace {
  family: string
  weight: string // "400", "bold", "100 900"
  style: string // "normal", "italic", "oblique 10deg"
  stretch: string // "normal", "75%", "condensed", "50% 200%"
  src: string // resolved URLs, space-separated
  sheet: string
}

const STRETCH: Record<string, number> = {
  'ultra-condensed': 50, 'extra-condensed': 62.5, condensed: 75, 'semi-condensed': 87.5, normal: 100,
  'semi-expanded': 112.5, expanded: 125, 'extra-expanded': 150, 'ultra-expanded': 200,
}
const num = (v: string, names: Record<string, number>, dflt: number): [number, number] => {
  const parts = v.trim().split(/\s+/).map(p => (p in names ? names[p] : parseFloat(p)))
  const a = Number.isFinite(parts[0]) ? parts[0] : dflt
  const b = Number.isFinite(parts[1]) ? parts[1] : a
  return [Math.min(a, b), Math.max(a, b)]
}
const weightRange = (w: string) => num(w || '400', { normal: 400, bold: 700 }, 400)
const stretchRange = (s: string) => num((s || 'normal').replace(/%/g, ''), STRETCH, 100)
const styleOf = (s: string) => (s || 'normal').split(/\s+/)[0] as 'normal' | 'italic' | 'oblique'
const clean = (f: string) => f.trim().replace(/^['"]|['"]$/g, '').toLowerCase()

/** The distance in CSS's weight order: 0 for a match, then the order CSS Fonts §5.2 tries. */
function weightRank(want: number, [lo, hi]: [number, number]): number {
  if (want >= lo && want <= hi) return 0
  const nearest = want < lo ? lo : hi
  const below = nearest < want
  if (want >= 400 && want <= 500) {
    // desired..500 ascending, then below descending, then above 500 ascending
    if (!below && nearest <= 500) return nearest - want
    if (below) return 1000 + (want - nearest)
    return 2000 + (nearest - want)
  }
  if (want < 400) return below ? want - nearest : 1000 + (nearest - want)
  return below ? 1000 + (want - nearest) : nearest - want
}

export interface FontRequest { family: string; weight: string; style: string; stretch: string }

/** The face the browser uses for this request, or null when no @font-face family matches. */
export function matchFace(req: FontRequest, faces: FontFace[]): { family: string; face: FontFace | null } {
  const families = req.family.split(',').map(clean).filter(Boolean)
  const want = parseFloat(req.weight) || 400
  const style = styleOf(req.style)
  const stretch = stretchRange(req.stretch.replace(/%/g, ''))[0]
  for (const fam of families) {
    const cands = faces.map((f, i) => ({ f, i })).filter(({ f }) => clean(f.family) === fam)
    if (!cands.length) continue
    // stretch: the nearest available (narrower first when the wish is normal or narrower)
    const sd = (f: FontFace) => { const [lo, hi] = stretchRange(f.stretch); return stretch >= lo && stretch <= hi ? 0 : Math.min(Math.abs(stretch - lo), Math.abs(stretch - hi)) }
    const best = Math.min(...cands.map(c => sd(c.f)))
    let pool = cands.filter(c => sd(c.f) === best)
    const order = style === 'italic' ? ['italic', 'oblique', 'normal'] : style === 'oblique' ? ['oblique', 'italic', 'normal'] : ['normal', 'oblique', 'italic']
    for (const s of order) { const p = pool.filter(c => styleOf(c.f.style) === s); if (p.length) { pool = p; break } }
    const rank = Math.min(...pool.map(c => weightRank(want, weightRange(c.f.weight))))
    pool = pool.filter(c => weightRank(want, weightRange(c.f.weight)) === rank)
    const last = pool[pool.length - 1] // identical descriptors: the last declared wins
    return { family: fam, face: last.f }
  }
  return { family: families[0] || '', face: null }
}

/** All candidate URLs a face declares, ordered so direct OTF/TTF/TTC files come before WOFF2/WOFF. */
export function faceFiles(face: FontFace): string[] {
  const urls = face.src.split(/\s+/).filter(Boolean)
  const score = (u: string): number => {
    if (/^data:(?:font\/(?:ttf|otf|sfnt)|application\/(?:x-font-ttf|font-sfnt))/i.test(u)) return 0
    const cleanUrl = u.split(/[?#]/)[0].toLowerCase()
    if (/\.(ttf|otf|ttc|otc)$/.test(cleanUrl)) return 0
    if (/\.woff2$/.test(cleanUrl)) return 1
    if (/\.woff$/.test(cleanUrl)) return 2
    return 3
  }
  return [...urls].sort((a, b) => score(a) - score(b))
}

/** The best URL a face loads (TTF/OTF preferred when declared alongside WOFF2/WOFF). */
export function faceFile(face: FontFace): string | null {
  return faceFiles(face)[0] || null
}

/** @import URLs declared inside a stylesheet's CSS text (resolved against `sheet`). */
export function parseCssImports(css: string, sheet: string): string[] {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const out: string[] = []
  for (const m of stripped.matchAll(/@import\s+(?:url\(\s*(['"]?)([^'")]+)\1\s*\)|(['"])([^'"]+)\3)/gi)) {
    const raw = (m[2] || m[4] || '').trim()
    if (!raw || raw.startsWith('data:')) continue
    try {
      const abs = new URL(raw, sheet).href
      if (!out.includes(abs)) out.push(abs)
    } catch { /* ignore malformed URL */ }
  }
  return out
}

/** @font-face rules from a stylesheet's text (stylesheets from another origin, fetched by the worker). */
export function parseFontFaces(css: string, sheet: string): FontFace[] {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const out: FontFace[] = []
  for (const m of stripped.matchAll(/@font-face\s*{([^}]*)}/gi)) {
    const body = m[1]
    const get = (k: string) => (body.match(new RegExp(`(?:^|[;\\s])${k}\\s*:\\s*([^;]+)`, 'i')) || [])[1]?.trim() || ''
    // `src` can contain `data:font/ttf;base64,...` which includes a semicolon — capture until the next property or end.
    const srcMatch = body.match(/(?:^|[;\s])src\s*:\s*([\s\S]*?)(?:;(?=\s*[a-z-]+\s*:)|;\s*$|$)/i)
    const srcVal = srcMatch ? srcMatch[1] : get('src')
    const src = [...srcVal.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi)].map(u => {
      const raw = u[2].trim()
      if (raw.startsWith('data:')) return raw
      try { return new URL(raw, sheet).href } catch { return raw }
    })
    out.push({
      family: get('font-family').replace(/^['"]|['"]$/g, ''),
      weight: get('font-weight') || '400',
      style: get('font-style') || 'normal',
      stretch: get('font-stretch') || 'normal',
      src: src.join(' '),
      sheet,
    })
  }
  return out
}
