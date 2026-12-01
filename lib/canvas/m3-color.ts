// ============================================================================
// lib/canvas/m3-color.ts — Color math + the Material 3 system-role mapper.
//
// Contrast (WCAG 2.1), OKLCH conversion, and buildRolesFromDefinedColors():
// M3's three tiers applied to a brand that already HAS a palette — the ref
// tier is the brand's defined colors, the sys roles alias onto them. Nothing
// here generates tonal ramps or invents hues (Ralph, 2026-12-01: "only the
// defined colors").
// ============================================================================
import type { M3ColorRolePair, M3RefColor } from './m3-types'



export interface RGB {
  r: number // 0..255
  g: number // 0..255
  b: number // 0..255
}

export interface RGBA01 {
  r: number // 0..1
  g: number // 0..1
  b: number // 0..1
  a: number // 0..1
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

export function parseCssColor(input: string | null | undefined): RGB | null {
  if (!input || typeof input !== 'string') return null
  const s = input.trim()
  if (!s || s === 'transparent' || s === 'none' || s === 'inherit') return null

  const hex = s.match(/^#([0-9a-f]{3,8})$/i)
  if (hex) {
    const h = hex[1]
    if (h.length === 3 || h.length === 4) {
      return {
        r: parseInt(h[0] + h[0], 16),
        g: parseInt(h[1] + h[1], 16),
        b: parseInt(h[2] + h[2], 16),
      }
    }
    if (h.length === 6 || h.length === 8) {
      return {
        r: parseInt(h.slice(0, 2), 16),
        g: parseInt(h.slice(2, 4), 16),
        b: parseInt(h.slice(4, 6), 16),
      }
    }
  }

  const rgb = s.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i)
  if (rgb) {
    const aRaw = rgb[4]
    if (aRaw !== undefined) {
      const a = aRaw.endsWith('%') ? parseFloat(aRaw) / 100 : parseFloat(aRaw)
      if (a < 0.08) return null
    }
    return {
      r: clamp(Math.round(parseFloat(rgb[1])), 0, 255),
      g: clamp(Math.round(parseFloat(rgb[2])), 0, 255),
      b: clamp(Math.round(parseFloat(rgb[3])), 0, 255),
    }
  }
  return null
}

export function rgbToHex({ r, g, b }: RGB): string {
  const to2 = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0')
  return `#${to2(r)}${to2(g)}${to2(b)}`.toUpperCase()
}

export function hexToRgba01(hex: string, a = 1): RGBA01 {
  const rgb = parseCssColor(hex) || { r: 0, g: 0, b: 0 }
  return { r: rgb.r / 255, g: rgb.g / 255, b: rgb.b / 255, a }
}

// ── sRGB ↔ Linear ↔ OKLab / OKLCH (perceptually uniform lightness for M3 tones) ──
function srgbToLinear(c: number): number {
  const v = c / 255
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
}

function linearToSrgb(v: number): number {
  const c = clamp(v, 0, 1)
  const s = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055
  return Math.round(clamp(s * 255, 0, 255))
}

export function rgbToOklch(rgb: RGB): { L: number; C: number; h: number } {
  const r = srgbToLinear(rgb.r)
  const g = srgbToLinear(rgb.g)
  const b = srgbToLinear(rgb.b)

  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)

  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const bv = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s

  const C = Math.sqrt(a * a + bv * bv)
  const h = (Math.atan2(bv, a) * 180) / Math.PI
  return { L, C, h: h < 0 ? h + 360 : h }
}

function oklchToLinearRgb(L: number, C: number, hDeg: number): [number, number, number] {
  const hr = (hDeg * Math.PI) / 180
  const a = C * Math.cos(hr)
  const b = C * Math.sin(hr)

  const l_ = L + 0.3963377774 * a + 0.2158037573 * b
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b
  const s_ = L - 0.0894841775 * a - 1.291485548 * b

  const l = l_ * l_ * l_
  const m = m_ * m_ * m_
  const s = s_ * s_ * s_

  return [
    +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
}

function inGamut(r: number, g: number, b: number): boolean {
  return r >= -0.0005 && r <= 1.0005 && g >= -0.0005 && g <= 1.0005 && b >= -0.0005 && b <= 1.0005
}

/** Converts OKLCH to sRGB hex with binary-search chroma gamut clipping (keeps hue + lightness exact). */
export function oklchToHex(L: number, C: number, hDeg: number): string {
  const clampedL = clamp(L, 0, 1)
  if (clampedL <= 0.001) return '#000000'
  if (clampedL >= 0.999) return '#FFFFFF'

  let [r, g, b] = oklchToLinearRgb(clampedL, C, hDeg)
  if (!inGamut(r, g, b)) {
    let lo = 0
    let hi = C
    for (let i = 0; i < 18; i++) {
      const mid = (lo + hi) / 2
      const [mr, mg, mb] = oklchToLinearRgb(clampedL, mid, hDeg)
      if (inGamut(mr, mg, mb)) {
        lo = mid
        r = mr
        g = mg
        b = mb
      } else {
        hi = mid
      }
    }
  }
  return rgbToHex({ r: linearToSrgb(r), g: linearToSrgb(g), b: linearToSrgb(b) })
}

export function relativeLuminance(hex: string): number {
  const rgb = parseCssColor(hex) || { r: 0, g: 0, b: 0 }
  return 0.2126 * srgbToLinear(rgb.r) + 0.7152 * srgbToLinear(rgb.g) + 0.0722 * srgbToLinear(rgb.b)
}

export function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA)
  const l2 = relativeLuminance(hexB)
  const hi = Math.max(l1, l2)
  const lo = Math.min(l1, l2)
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100
}

export function contrastBadge(ratio: number): 'AAA' | 'AA' | 'AA-L' | 'LOW' {
  if (ratio >= 7) return 'AAA'
  if (ratio >= 4.5) return 'AA'
  if (ratio >= 3) return 'AA-L'
  return 'LOW'
}

export function isLightHex(hex: string): boolean {
  return relativeLuminance(hex) > 0.36
}


// ============================================================================
// System roles from DEFINED colors only (no generated ramps, no invented hues).
//
// The reference tier is the brand's own palette — the `:root` colors its pages
// use (+ colors named in the vibe .md). Every M3 system role is an ALIAS onto
// one of those refs, chosen per mode by measured usage (body ground, body ink,
// button fills, borders, dark section grounds) and checked for contrast.
// A role with no fitting defined color COLLAPSES onto the nearest role that has
// one (secondary → primary, tertiary → secondary) instead of being invented.
// The only additions the system may make are marked `origin: 'added'`:
// white / black as an on-color when no defined color reaches 4.5:1, and an
// error red when the brand defines none.
// ============================================================================

const chromaOf = (hex: string) => rgbToOklch(parseCssColor(hex) || { r: 0, g: 0, b: 0 }).C
const hueOf = (hex: string) => rgbToOklch(parseCssColor(hex) || { r: 0, g: 0, b: 0 }).h
const hueDist = (a: string, b: string) => {
  const d = Math.abs(hueOf(a) - hueOf(b))
  return Math.min(d, 360 - d)
}
const isChromatic = (hex: string) => chromaOf(hex) >= 0.045
const isRed = (hex: string) => {
  const h = hueOf(hex)
  return chromaOf(hex) >= 0.08 && (h < 40 || h >= 345)
}

export interface DefinedRoleHints {
  /** measured page ground + ink at 1440 */
  bodyBg: string
  bodyColor: string
  /** colors measured on buttons / CTAs / headings, strongest first */
  accentRanked: string[]
  /** large-area section grounds, strongest first */
  groundRanked: string[]
  /** measured border colors, most frequent first */
  borderRanked: string[]
}

export function slugColorName(raw: string): string {
  return (
    raw
      .toLowerCase()
      .replace(/^--/, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'color'
  )
}

/**
 * Map the M3 system color roles onto the brand's defined ref colors.
 * Mutates `refs` only to append marked `added` colors (white/black/error).
 */
export function buildRolesFromDefinedColors(refs: M3RefColor[], hints: DefinedRoleHints): M3ColorRolePair[] {
  const solid = () => refs.filter((r) => r.alpha >= 0.99)
  const byHex = (hex: string | undefined): M3RefColor | undefined => {
    if (!hex) return undefined
    const want = hex.toUpperCase()
    return solid().find((r) => r.hex.toUpperCase() === want)
  }
  const add = (id: string, name: string, hex: string, why: string): M3RefColor => {
    const existing = refs.find((r) => r.hex.toUpperCase() === hex.toUpperCase() && r.alpha >= 0.99)
    if (existing) return existing
    let uid = id
    for (let n = 2; refs.some((r) => r.id === uid); n++) uid = `${id}-added${n > 2 ? `-${n}` : ''}`
    const r: M3RefColor = { id: uid, name, hex, alpha: 1, source: why, origin: 'added' }
    refs.push(r)
    return r
  }
  const lum = (r: M3RefColor) => relativeLuminance(r.hex)

  /** best on-color for a ground: defined colors first, white/black only if nothing defined reaches 4.5:1 */
  const onFor = (ground: M3RefColor, prefer?: M3RefColor): M3RefColor => {
    if (prefer && contrastRatio(ground.hex, prefer.hex) >= 4.5) return prefer
    const ranked = solid()
      .filter((r) => r.id !== ground.id)
      .map((r) => ({ r, c: contrastRatio(ground.hex, r.hex) }))
      .sort((a, b) => b.c - a.c)
    if (ranked[0] && ranked[0].c >= 4.5) {
      // among passing candidates prefer a neutral (ink), then the highest contrast
      const neutral = ranked.find((x) => x.c >= 4.5 && !isChromatic(x.r.hex))
      return (neutral || ranked[0]).r
    }
    return isLightHex(ground.hex)
      ? add('black', 'Black', '#000000', 'added: on-color — no defined color reaches 4.5:1')
      : add('white', 'White', '#FFFFFF', 'added: on-color — no defined color reaches 4.5:1')
  }

  const lights = () => solid().filter((r) => isLightHex(r.hex)).sort((a, b) => lum(b) - lum(a))
  const darks = () => solid().filter((r) => !isLightHex(r.hex)).sort((a, b) => lum(a) - lum(b))

  // ── Light mode grounds ────────────────────────────────────────────────────
  const surfaceL =
    (isLightHex(hints.bodyBg) && byHex(hints.bodyBg)) ||
    hints.groundRanked.map(byHex).find((r) => r && isLightHex(r.hex) && !isChromatic(r.hex)) ||
    lights().find((r) => !isChromatic(r.hex)) ||
    lights()[0] ||
    add('white', 'White', '#FFFFFF', 'added: light ground — brand defines none')
  const onSurfaceL = onFor(surfaceL, byHex(hints.bodyColor))

  // ── Dark mode grounds (the brand's own dark section ground, else its ink) ─
  const surfaceD =
    hints.groundRanked.map(byHex).find((r) => r && !isLightHex(r.hex)) ||
    (!isLightHex(hints.bodyBg) && byHex(hints.bodyBg)) ||
    darks()[0] ||
    onSurfaceL
  const onSurfaceD = onFor(surfaceD, lights().find((r) => !isChromatic(r.hex)))

  // ── Accents: primary / secondary / tertiary from defined chromatic colors ─
  const chromatic = solid().filter((r) => isChromatic(r.hex) && !isRed(r.hex))
  const rankedAccents: M3RefColor[] = []
  for (const hx of hints.accentRanked) {
    const r = byHex(hx)
    if (r && isChromatic(r.hex) && !rankedAccents.includes(r)) rankedAccents.push(r)
  }
  for (const r of chromatic) if (!rankedAccents.includes(r)) rankedAccents.push(r)
  // a red accent that is the brand's MAIN color (Barbazza red buttons) stays eligible
  for (const r of solid().filter((r) => isRed(r.hex))) if (!rankedAccents.includes(r) && hints.accentRanked.some((h) => h.toUpperCase() === r.hex.toUpperCase())) rankedAccents.push(r)

  const pickAccent = (ground: M3RefColor, exclude: M3RefColor[], minHueGap: number, sameHueAs?: M3RefColor): M3RefColor | undefined => {
    const pool = rankedAccents.filter((r) => !exclude.some((e) => e.id === r.id || (minHueGap > 0 && hueDist(e.hex, r.hex) < minHueGap)))
    const legible = pool.filter((r) => contrastRatio(ground.hex, r.hex) >= 3)
    if (sameHueAs) {
      const sameHue = legible.filter((r) => hueDist(r.hex, sameHueAs.hex) < 30).sort((a, b) => contrastRatio(ground.hex, b.hex) - contrastRatio(ground.hex, a.hex))
      if (sameHue[0]) return sameHue[0]
    }
    // light-mode primary may fall back to the strongest defined accent; every other role COLLAPSES
    // onto the role above it rather than sit illegibly on its ground
    return legible[0] || (exclude.length === 0 && !sameHueAs ? pool[0] : undefined)
  }

  const primaryL = pickAccent(surfaceL, [], 0) || onSurfaceL
  const secondaryL = pickAccent(surfaceL, [primaryL], 22) || primaryL
  const tertiaryL = pickAccent(surfaceL, [primaryL, secondaryL], 28) || secondaryL
  const primaryD = pickAccent(surfaceD, [], 0, primaryL) || onSurfaceD
  const secondaryD = pickAccent(surfaceD, [primaryD], 22, secondaryL) || primaryD
  const tertiaryD = pickAccent(surfaceD, [primaryD, secondaryD], 28, tertiaryL) || secondaryD

  // ── Surface ladder: the brand's light (light mode) / dark (dark mode) grounds ─
  const ladder = (pool: M3RefColor[], base: M3RefColor): M3RefColor[] => {
    const neutrals = pool.filter((r) => !isChromatic(r.hex) || r.id === base.id)
    const src = neutrals.length ? neutrals : [base]
    // 5 rungs lowest → highest; spread the available defined grounds, repeating when fewer
    return [0, 1, 2, 3, 4].map((i) => src[Math.min(src.length - 1, Math.round((i * (src.length - 1)) / 4))])
  }
  const ladderL = ladder(lights(), surfaceL) // lightest first = lowest
  const ladderD = ladder(darks(), surfaceD) // darkest first = lowest

  // ── Containers: a defined ground the accent reads on, else the next ladder rung ─
  const containerFor = (accent: M3RefColor, mode: 'light' | 'dark'): M3RefColor => {
    const pool = mode === 'light' ? lights() : darks()
    const ground = mode === 'light' ? surfaceL : surfaceD
    const tinted = pool.filter((r) => r.id !== ground.id && isChromatic(r.hex) && hueDist(r.hex, accent.hex) < 35)
    if (tinted[0]) return tinted[0]
    return (mode === 'light' ? ladderL : ladderD)[3]
  }
  const onContainerFor = (container: M3RefColor, accent: M3RefColor, mode: 'light' | 'dark') =>
    contrastRatio(container.hex, accent.hex) >= 4.5 ? accent : onFor(container, mode === 'light' ? onSurfaceL : onSurfaceD)

  // ── Error: a defined red, else the M3 error red (marked as added) ──────────
  const definedRed = solid().find((r) => isRed(r.hex) && contrastRatio(surfaceL.hex, r.hex) >= 3)
  const errorL = definedRed || add('error', 'Error', '#B3261E', 'added: functional error color — brand defines no red')
  const errorD = solid().find((r) => isRed(r.hex) && contrastRatio(surfaceD.hex, r.hex) >= 3) || errorL

  // ── Outline: the brand's rule / border color (translucent allowed) ─────────
  // a measured border matches the brand's translucent rule token first (computed colors lose alpha)
  const borderRef = hints.borderRanked
    .map((hx) => refs.filter((r) => r.hex.toUpperCase() === hx.toUpperCase()).sort((a, b) => a.alpha - b.alpha)[0])
    .find(Boolean)
  const ruleLight = refs.find((r) => r.alpha < 0.99 && !isLightHex(r.hex))
  const ruleDark = refs.find((r) => r.alpha < 0.99 && isLightHex(r.hex))
  const outlineL = borderRef && !isLightHex(borderRef.hex) ? borderRef : ruleLight || darks()[darks().length - 1] || onSurfaceL
  const outlineD = ruleDark || lights()[lights().length - 1] || onSurfaceD
  const outlineVarL = ladderL[4]
  const outlineVarD = ladderD[4]
  // the variant ink is the SOFTEST defined neutral that still reads (lowest passing contrast)
  const softest = (pool: M3RefColor[], ground: M3RefColor, not: M3RefColor) =>
    pool
      .filter((r) => !isChromatic(r.hex) && r.id !== not.id && contrastRatio(ground.hex, r.hex) >= 4.5)
      .sort((a, b) => contrastRatio(ground.hex, a.hex) - contrastRatio(ground.hex, b.hex))[0]
  const onSurfVarL = softest(darks(), surfaceL, onSurfaceL) || onSurfaceL
  const onSurfVarD = softest(lights(), surfaceD, onSurfaceD) || onSurfaceD

  const pairs: [string, M3ColorRolePair['group'], M3RefColor, M3RefColor, string?][] = []
  const accentRoles = (name: 'primary' | 'secondary' | 'tertiary' | 'error', l: M3RefColor, d: M3RefColor) => {
    const cL = name === 'error' ? ladderL[3] : containerFor(l, 'light')
    const cD = name === 'error' ? ladderD[3] : containerFor(d, 'dark')
    pairs.push([name, name, l, d, `on-${name}`])
    pairs.push([`on-${name}`, name, onFor(l), onFor(d)])
    pairs.push([`${name}-container`, name, cL, cD, `on-${name}-container`])
    pairs.push([`on-${name}-container`, name, onContainerFor(cL, l, 'light'), onContainerFor(cD, d, 'dark')])
  }
  accentRoles('primary', primaryL, primaryD)
  accentRoles('secondary', secondaryL, secondaryD)
  accentRoles('tertiary', tertiaryL, tertiaryD)
  accentRoles('error', errorL, errorD)

  pairs.push(['surface', 'surface', surfaceL, surfaceD, 'on-surface'])
  pairs.push(['surface-dim', 'surface', ladderL[4], ladderD[0], 'on-surface'])
  pairs.push(['surface-bright', 'surface', ladderL[0], ladderD[4], 'on-surface'])
  const rungs = ['surface-container-lowest', 'surface-container-low', 'surface-container', 'surface-container-high', 'surface-container-highest']
  rungs.forEach((role, i) => pairs.push([role, 'surface', ladderL[i], ladderD[i], 'on-surface']))
  pairs.push(['on-surface', 'surface', onSurfaceL, onSurfaceD])
  pairs.push(['on-surface-variant', 'surface', onSurfVarL, onSurfVarD])
  pairs.push(['outline', 'outline', outlineL, outlineD])
  pairs.push(['outline-variant', 'outline', outlineVarL, outlineVarD])
  pairs.push(['inverse-surface', 'inverse', onSurfaceL, onSurfaceD, 'inverse-on-surface'])
  pairs.push(['inverse-on-surface', 'inverse', surfaceL, surfaceD])
  pairs.push(['inverse-primary', 'inverse', primaryD, primaryL])

  const roles: M3ColorRolePair[] = pairs.map(([role, group, l, d, onRole]) => ({
    role,
    cssVar: `--md-sys-color-${role}`,
    lightHex: l.hex,
    darkHex: d.hex,
    lightToneRef: l.id,
    darkToneRef: d.id,
    onRole,
    group,
  }))

  const byRole = new Map(roles.map((r) => [r.role, r]))
  for (const r of roles) {
    if (!r.onRole) continue
    const mate = byRole.get(r.onRole)
    if (!mate) continue
    r.lightContrast = contrastRatio(r.lightHex, mate.lightHex)
    r.darkContrast = contrastRatio(r.darkHex, mate.darkHex)
    r.lightBadge = contrastBadge(r.lightContrast)
    r.darkBadge = contrastBadge(r.darkContrast)
  }
  return roles
}
