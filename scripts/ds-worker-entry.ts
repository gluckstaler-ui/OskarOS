// ============================================================================
// scripts/ds-worker-entry.ts — Isolated Node worker for Design System
// generation (Material Design 3), Design System publish (→ tokens.css +
// DESIGN-SYSTEM.md), and Canvas-to-HTML diffing (dev.compare + anchors).
//
// Runs in a fresh Node process (like canvas-worker.cjs) so craft_design's
// WebAssembly heap returns to the OS on exit. No browser: the pages measured
// themselves in Ralph's browser (public/__canvas__/measure.js, the reads in
// lib/canvas/ds-signals.ts) and `generate` gets those measurements as files
// (WP "Remove headless Chrome from the hub", 1 Dec 2026).
// Bundled via `npm run build:ds-worker` → `scripts/ds-worker.cjs`.
// ============================================================================
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import { createRequire } from 'node:module'
import type { ExtractedDomData, PageSignals } from '../lib/canvas/ds-signals'
import type { InstalledFace, PageMeasure } from '../lib/canvas/measure-types'
import { faceFile, matchFace, parseFontFaces, type FontFace } from '../lib/canvas/font-match'
import {
  buildRolesFromDefinedColors,
  isLightHex,
  parseCssColor,
  rgbToHex,
  rgbToOklch,
  slugColorName,
} from '../lib/canvas/m3-color'
import { baseIconSet, svgToIcon } from '../lib/canvas/svg-icons'
import { buildM3DesignSystemRestJson } from '../lib/canvas/m3-figcraft-builder'
import {
  emitDesignSystemMarkdown,
  emitDesignSystemMarkdownFromFigCraftExport,
  emitTokensCss,
  emitTokensCssFromFigCraftExport,
  findDriftedPages,
} from '../lib/canvas/m3-emitters'
import type {
  CanvasSyncChange,
  CanvasSyncDiff,
  DesignSystemMeta,
  M3DesignSystemSpec,
  M3Icon,
  M3RefColor,
  M3TypeRole,
} from '../lib/canvas/m3-types'
import { matchField } from '../lib/markdown-fields'
import { parseCopy, sitePages } from '../lib/canvas/copy'

export type DsWorkerJob =
  | {
      action: 'generate'
      sessionId: string
      sessionDir: string
      publicRoot: string
      sourcePage: string
      /** each page's measurement from the browser (lib/canvas/measure-jobs.ts), the source page first */
      measures: string[]
      /** Production session: every production page (index first). The system is measured across all of them. */
      pages?: string[]
      /** production label, e.g. `barbazza.wine` — names the system instead of a vibe */
      productionName?: string
      resultPath: string
    }
  | {
      action: 'publish'
      sessionId: string
      sessionDir: string
      resultPath: string
    }
  | {
      action: 'diff'
      sessionId: string
      sessionDir: string
      page: string
      workingCopyPath: string
      resultPath: string
    }

function atomicWrite(target: string, data: string | Buffer | Uint8Array) {
  mkdirSync(dirname(target), { recursive: true })
  const tmp = `${target}.tmp-${process.pid}-${Date.now()}`
  writeFileSync(tmp, data)
  renameSync(tmp, target)
}

async function fetchBytes(url: string): Promise<Buffer> {
  if (url.startsWith('data:')) {
    return Buffer.from(url.slice(url.indexOf(',') + 1), url.includes(';base64') ? 'base64' : 'utf8')
  }
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url)
      if (!r.ok) throw new Error(`${r.status} ${url}`)
      return Buffer.from(await r.arrayBuffer())
    } catch (e) {
      if (i === 2) throw e
      await new Promise((res) => setTimeout(res, 600 * (i + 1)))
    }
  }
}

function readSidecar(sessionDir: string, sourcePage: string) {
  const stem = basename(sourcePage, extname(sourcePage))
  const vm = sourcePage.match(/^vibe-(\d+)/i)
  const candidates = [
    join(sessionDir, `${stem}.md`),
    ...(vm ? [join(sessionDir, `VIBE-${vm[1]}.md`), join(sessionDir, `vibe-${vm[1]}.md`)] : []),
  ]
  for (const p of candidates) {
    if (!existsSync(p)) continue
    const text = readFileSync(p, 'utf8')
    const name = matchField(text, 'Name')?.trim() || text.match(/^#\s*VIBE[\s\-_]*\d+\s*[:·\-—]\s*(.+)$/im)?.[1]?.trim() || ''
    const oneLiner = matchField(text, 'One-liner')?.trim() || ''
    const audience = matchField(text, 'Audience')?.trim() || ''
    const mood = matchField(text, 'Mood')?.trim() || ''
    const colorsRaw = matchField(text, 'Colors')?.trim() || ''
    const fontsRaw = matchField(text, 'Fonts')?.trim() || ''
    const heroRaw = matchField(text, 'Hero')?.trim() || ''

    const namedColors: { hex: string; name: string }[] = []
    for (const m of colorsRaw.matchAll(/(#[0-9a-fA-F]{3,6})\s*(?:\(([^)]+)\))?/g)) {
      const parsed = parseCssColor(m[1])
      if (parsed) namedColors.push({ hex: rgbToHex(parsed), name: (m[2] || '').trim() })
    }
    return { name, oneLiner, audience, mood, namedColors, fontsRaw, heroRaw }
  }
  return { name: '', oneLiner: '', audience: '', mood: '', namedColors: [], fontsRaw: '', heroRaw: '' }
}

function readBrandName(sessionDir: string, sessionId: string, pageTitle: string): string {
  const briefPath = join(sessionDir, 'CREATIVE-BRIEF.md')
  if (existsSync(briefPath)) {
    try {
      const text = readFileSync(briefPath, 'utf8')
      const sane = (v: string | null | undefined) => {
        const t = (v || '').replace(/\*+/g, '').trim()
        return t && t.length <= 40 && !/["“”]/.test(t) ? t : ''
      }
      const client = sane(matchField(text, 'Client')) || sane(matchField(text, 'Business')) || sane(matchField(text, 'Brand'))
      if (client) return client
      const h1 = text.match(/^#\s+(?:Creative Brief\s*[:·\-—]\s*)?(.+)$/im)?.[1]?.trim()
      if (h1 && !/^creative brief$/i.test(h1) && h1.length <= 60) return h1.replace(/\*+/g, '').replace(/\s*\([^)]*\)\s*$/, '').split(/\s+[—–]\s+/)[0].trim()
    } catch {
      /* ignore */
    }
  }
  if (pageTitle && pageTitle.length < 48) return pageTitle.split(/[—|·]/)[0].trim()
  return sessionId
    .replace(/^\d{4}-\d{2}-\d{2}-/, '')
    .split(/[-_]+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

function clampCss(minPx: number, maxPx: number): string {
  if (Math.abs(maxPx - minPx) < 1) return `${(maxPx / 16).toFixed(3)}rem`
  const minRem = (minPx / 16).toFixed(3)
  const maxRem = (maxPx / 16).toFixed(3)
  const slope = (((maxPx - minPx) / (1440 - 390)) * 100).toFixed(2)
  const intercept = ((minPx - ((maxPx - minPx) / (1440 - 390)) * 390) / 16).toFixed(3)
  return `clamp(${minRem}rem, ${intercept}rem + ${slope}vw, ${maxRem}rem)`
}

function friendlyHueName(hex: string): string {
  const rgb = parseCssColor(hex)
  if (!rgb) return 'Brand Tone'
  const { L, C, h } = rgbToOklch(rgb)
  if (C < 0.025) {
    if (L > 0.92) return 'Warm Ivory'
    if (L > 0.72) return 'Soft Stone'
    if (L < 0.25) return 'Deep Charcoal'
    return 'Neutral Slate'
  }
  const light = L > 0.72 ? 'Soft ' : L < 0.38 ? 'Deep ' : ''
  if (h < 25 || h >= 345) return `${light}Crimson`
  if (h < 55) return `${light}Terracotta`
  if (h < 95) return `${light}Amber Gold`
  if (h < 155) return `${light}Forest Green`
  if (h < 210) return `${light}Teal`
  if (h < 265) return `${light}Cobalt`
  if (h < 310) return `${light}Indigo`
  return `${light}Burgundy`
}

/** Parse a CSS color literal into hex + alpha (keeps translucent rules/hairlines). */
function parseColorWithAlpha(v: string): { hex: string; alpha: number } | null {
  const s = v.trim()
  const h8 = s.match(/^#([0-9a-f]{8})$/i)
  if (h8) return { hex: rgbToHex(parseCssColor('#' + h8[1].slice(0, 6))!), alpha: parseInt(h8[1].slice(6), 16) / 255 }
  const rgba = s.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)\s*(?:[,/]\s*([\d.]+%?))?\s*\)$/i)
  if (rgba) {
    const a = rgba[4] === undefined ? 1 : rgba[4].endsWith('%') ? parseFloat(rgba[4]) / 100 : parseFloat(rgba[4])
    return { hex: rgbToHex({ r: +rgba[1], g: +rgba[2], b: +rgba[3] }), alpha: Math.max(0, Math.min(1, a)) }
  }
  const rgb = parseCssColor(s)
  return rgb ? { hex: rgbToHex(rgb), alpha: 1 } : null
}

async function runGenerate(job: Extract<DsWorkerJob, { action: 'generate' }>) {
  const t0 = Date.now()
  const design = createRequire(join(process.cwd(), 'package.json'))('./scripts/craft/craft_design.js')
  const sidecar = readSidecar(job.sessionDir, job.sourcePage)

  // ── 1. The pages as Ralph's browser measured them (the source page first) ─────
  const measures = job.measures.map((p) => JSON.parse(readFileSync(p, 'utf8')) as PageMeasure)
  const source = measures[0]
  if (!source) throw new Error('no measurement of the source page')
  const domDesktop: ExtractedDomData = source.desktop
  const signals: PageSignals[] = measures.map((m) => ({ page: m.page, ...m.signals }))
  // type sizes at the tablet and mobile widths the window reached (a width it didn't reach keeps the defaults)
  const tab = source.widths.filter((m) => Math.abs(m.innerWidth - 768) <= 200).sort((x, y) => Math.abs(x.innerWidth - 768) - Math.abs(y.innerWidth - 768))[0]?.type
  const mob = source.widths.find((m) => m.innerWidth < 600)?.type
  const tabletH1 = tab?.h1 ?? 44
  const tabletH2 = tab?.h2 ?? 30
  const tabletBody = tab?.body ?? 16
  const mobileH1 = mob?.h1 ?? 36
  const mobileH2 = mob?.h2 ?? 26
  const mobileBody = mob?.body ?? 15

  // ── 2. Reference tier = the brand's DEFINED colors; system roles alias onto them ─
  // No tonal ramps, no invented hues (Ralph 2026-12-01). Source of truth, in order:
  //   a) `:root` color custom properties the production pages actually USE (var(--x) somewhere)
  //   b) colors named in the vibe's .md (Gallery Card `Colors:` field)
  //   c) only when a page defines no palette at all: the measured ground / ink / button colors
  const brandName = readBrandName(job.sessionDir, job.sessionId, domDesktop.title)
  const sourceVibeName = job.productionName
    ? `${job.productionName} · ${(job.pages || []).length} production pages`
    : sidecar.name || basename(job.sourcePage, extname(job.sourcePage))
  const isDarkFirst = !isLightHex(domDesktop.bodyBg)

  const refColors: M3RefColor[] = []
  const usedVars = new Set(signals.flatMap((sg) => sg.usedVars))
  const addRef = (rawName: string, value: string, source: string) => {
    const c = parseColorWithAlpha(value)
    if (!c) return
    const dup = refColors.find((r) => r.hex === c.hex && Math.abs(r.alpha - c.alpha) < 0.02)
    if (dup) {
      if (!dup.source.includes(source)) dup.source += ` · ${source}`
      return
    }
    let id = slugColorName(rawName)
    while (refColors.some((r) => r.id === id)) id += '-2'
    const name = id.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
    refColors.push({ id, name, hex: c.hex, alpha: Math.round(c.alpha * 100) / 100, source, origin: 'defined' })
  }
  for (const sg of signals) {
    for (const rc of sg.rootColors) {
      if (!usedVars.has(rc.name)) continue // defined but never used = not part of the system
      addRef(rc.theme ? `${rc.name}-${rc.theme}` : rc.name, rc.value, `${rc.name}${rc.theme ? ` [data-theme=${rc.theme}]` : ''} (${rc.sheet})`)
    }
  }
  for (const nc of sidecar.namedColors) addRef(nc.name || nc.hex, nc.hex, `${basename(job.sourcePage, extname(job.sourcePage))}.md`)
  if (refColors.length === 0) {
    addRef('ground', domDesktop.bodyBg, `measured: page ground (${job.sourcePage})`)
    addRef('ink', domDesktop.bodyColor, `measured: body text (${job.sourcePage})`)
    for (const a of signals.flatMap((sg) => sg.accents).slice(0, 3)) addRef(`accent-${refColors.length - 1}`, a.hex, 'measured: buttons / headings')
  }

  const mergeRanked = (pick: (sg: PageSignals) => { hex: string; score: number }[]) => {
    const m = new Map<string, number>()
    for (const sg of signals) for (const x of pick(sg)) m.set(x.hex, (m.get(x.hex) || 0) + x.score)
    return Array.from(m.entries()).sort((a, b) => b[1] - a[1]).map(([hex]) => hex)
  }
  const roles = buildRolesFromDefinedColors(refColors, {
    bodyBg: domDesktop.bodyBg,
    bodyColor: domDesktop.bodyColor,
    accentRanked: mergeRanked((sg) => sg.accents),
    groundRanked: mergeRanked((sg) => sg.grounds),
    borderRanked: mergeRanked((sg) => sg.borders),
  })

  const roleRef = (role: string) => {
    const r = roles.find((x) => x.role === role)!
    const ref = refColors.find((x) => x.id === r.lightToneRef)!
    return { hex: ref.hex, name: ref.name }
  }
  const seeds = {
    primary: roleRef('primary'),
    secondary: roleRef('secondary'),
    tertiary: roleRef('tertiary'),
    neutral: roleRef('surface'),
    neutralVariant: roleRef('on-surface-variant'),
    error: roleRef('error'),
  }

  // ── 2b. Icons: what the production pages actually draw, then the functional base set ─
  const icons: M3Icon[] = []
  const seenIcon = new Map<string, M3Icon>()
  const keepIcon = (icon: M3Icon | null, page: string) => {
    if (!icon) return
    const sig = icon.paths.map((p) => p.d).join('|')
    const prev = seenIcon.get(sig)
    if (prev) {
      if (!prev.foundOn?.includes(page)) prev.foundOn = [...(prev.foundOn || []), page]
      return
    }
    seenIcon.set(sig, icon)
    icons.push(icon)
  }
  for (const sg of signals) {
    for (const ic of sg.inlineIcons) keepIcon(svgToIcon(ic.svg, ic.name, 'page', [sg.page]), sg.page)
    for (const iu of sg.iconUrls) {
      try {
        keepIcon(svgToIcon((await fetchBytes(iu.url)).toString('utf8'), iu.name, 'page', [sg.page]), sg.page)
      } catch {
        /* unreachable svg: skip */
      }
    }
  }
  for (const ic of baseIconSet(process.cwd())) keepIcon(ic, '')

  // ── 3. Load actual fonts into craft_design + cache in figma/fonts/ ────────
  const fontsDir = join(job.sessionDir, 'figma', 'fonts')
  const faces: FontFace[] = [...domDesktop.fontFaces]
  for (const href of domDesktop.crossOriginSheets) {
    try {
      const css = await (await fetch(href, { headers: { 'user-agent': 'node' } })).text()
      faces.push(...parseFontFaces(css, href))
    } catch {
      /* ignore unreachable sheet */
    }
  }

  // fonts installed on the computer (no @font-face): the measuring tab resolved each stack to the family the
  // browser draws it with and handed that family's files over (figma/fonts/, Local Font Access)
  const installedOf = new Map<string, string>()
  const facesOf = new Map<string, InstalledFace[]>()
  for (const m of measures) {
    if ((m.installedStacks || []).length && !m.fontsResolved) throw new Error(`${m.page} draws with fonts installed on the computer and the browser hasn't handed them over yet`)
    for (const [st, fam] of Object.entries(m.installed || {})) installedOf.set(st, fam)
    for (const [fam, fs] of Object.entries(m.installedFaces || {})) facesOf.set(fam, fs)
  }
  const ensureFontLoaded = async (stack: string, family: string, weight: number): Promise<string> => {
    const clean = family.replace(/['"]/g, '').trim()
    const installedFamily = installedOf.get(stack)
    if (installedFamily) {
      // every face of the family into the module; the family's name as FigCraft reads it from the files
      let names: string[] = []
      for (const face of facesOf.get(installedFamily) || []) {
        const f = readdirSync(fontsDir).find((n) => n.includes(`-${face.sha.slice(0, 12)}.`))
        if (f) names = JSON.parse(design.load_font(new Uint8Array(readFileSync(join(fontsDir, f))))) as string[]
      }
      if (!names.length) throw new Error(`"${stack}" is drawn with ${installedFamily}, installed on the computer, but its files aren't in figma/fonts — the browser didn't hand them over`)
      return names.includes(installedFamily) ? installedFamily : names[0]
    }
    // 1. Check @font-face rules
    const { face } = matchFace({ family: clean, weight: String(weight), style: 'normal', stretch: 'normal' }, faces)
    const fUrl = face && faceFile(face)
    if (fUrl) {
      try {
        const u = new URL(fUrl)
        const ext = extname(u.pathname).toLowerCase()
        if (ext === '.ttf' || ext === '.otf') {
          const bytes = await fetchBytes(fUrl)
          const fname = `${clean.replace(/[^A-Za-z0-9]+/g, '-')}-${weight}${ext}`
          const dest = join(fontsDir, fname)
          if (!existsSync(dest)) atomicWrite(dest, bytes)
          const loaded = JSON.parse(design.load_font(new Uint8Array(bytes))) as string[]
          if (loaded.length) return loaded[0]
        }
      } catch {
        /* fallback to system font */
      }
    }
    // 2. No @font-face file: a font installed on the computer — no font folder of any machine is read;
    //    the editor asks the browser for the family (Local Font Access)
    return clean
  }

  const displayFam = await ensureFontLoaded(domDesktop.headingStack, domDesktop.headingFont, domDesktop.headingWeight || 700)
  const bodyFam = await ensureFontLoaded(domDesktop.bodyStack, domDesktop.bodyFont, 400)
  const monoFam = domDesktop.monoFont && /mono|code|courier/i.test(domDesktop.monoFont)
    ? await ensureFontLoaded(domDesktop.monoStack || domDesktop.monoFont, domDesktop.monoFont, 500)
    : 'Inter'

  const isSerifDisplay = /palatino|georgia|caslon|playfair|garamond|baskerville|serif|cormorant|merriweather/i.test(displayFam)
  const isSerifBody = /palatino|georgia|caslon|serif|merriweather/i.test(bodyFam)

  // ── 4. Build M3 5 × 3 Type Scale anchored to measured 1440 / 768 / 390 sizes ─
  const dL = Math.max(44, Math.min(72, domDesktop.h1Size || 57))
  const dLMob = Math.max(32, Math.min(dL - 8, mobileH1 || Math.round(dL * 0.65)))
  const dLTab = Math.max(dLMob, Math.min(dL, tabletH1 || Math.round((dL + dLMob) / 2)))
  const hL = Math.max(28, Math.min(44, domDesktop.h2Size || 36))
  const hLMob = Math.max(24, Math.min(hL - 4, mobileH2 || Math.round(hL * 0.78)))
  const hLTab = Math.max(hLMob, Math.min(hL, tabletH2 || Math.round((hL + hLMob) / 2)))
  const bL = Math.max(15, Math.min(19, domDesktop.bodySize || 16))
  const bLMob = Math.max(14, Math.min(bL, mobileBody || 15))
  const bLTab = Math.max(bLMob, Math.min(bL, tabletBody || bL))

  const makeTypeRole = (
    id: string,
    group: M3TypeRole['group'],
    sizeLabel: M3TypeRole['sizeLabel'],
    fontSlot: M3TypeRole['fontSlot'],
    weight: number,
    dSize: number,
    tSize: number,
    mSize: number,
    lhMult: number,
    tracking: number,
    sample: string,
    uppercase = false,
  ): M3TypeRole => {
    const fam = fontSlot === 'display' ? displayFam : fontSlot === 'mono' ? monoFam : bodyFam
    return {
      id,
      group,
      sizeLabel,
      name: `${group} ${sizeLabel}`,
      cssPrefix: id,
      fontSlot,
      fontFamily: fam,
      fontStyle: weight >= 700 ? 'Bold' : weight >= 600 ? 'SemiBold' : weight >= 500 ? 'Medium' : 'Regular',
      fontWeight: weight,
      sizeDesktop: dSize,
      sizeTablet: Math.round(tSize),
      sizeMobile: mSize,
      lineHeightDesktop: Math.round(dSize * lhMult),
      lineHeightMobile: Math.round(mSize * lhMult),
      letterSpacing: tracking,
      uppercase,
      clampCss: clampCss(mSize, dSize),
      sample,
    }
  }

  const typeScale: M3TypeRole[] = [
    makeTypeRole('display-large', 'Display', 'Large', 'display', 700, dL, dLTab, dLMob, 1.12, -0.8, domDesktop.copy.heroHeadline.slice(0, 38)),
    makeTypeRole('display-medium', 'Display', 'Medium', 'display', 700, Math.round(dL * 0.79), Math.round(dLTab * 0.82), Math.round(dLMob * 0.85), 1.15, -0.4, `${brandName} — Editorial Display`),
    makeTypeRole('display-small', 'Display', 'Small', 'display', 600, Math.round(dL * 0.64), Math.round(dLTab * 0.7), Math.round(dLMob * 0.76), 1.2, 0, sourceVibeName),
    makeTypeRole('headline-large', 'Headline', 'Large', 'display', 700, hL, hLTab, hLMob, 1.22, -0.2, 'Section Headline & Story Arc'),
    makeTypeRole('headline-medium', 'Headline', 'Medium', 'display', 600, Math.round(hL * 0.82), Math.round(hLTab * 0.85), Math.round(hLMob * 0.88), 1.26, 0, 'Feature Subheading & Highlights'),
    makeTypeRole('headline-small', 'Headline', 'Small', 'display', 600, Math.max(20, Math.round(hL * 0.68)), Math.max(20, Math.round(hLTab * 0.72)), 20, 1.3, 0, domDesktop.copy.cardTitle.slice(0, 44)),
    makeTypeRole('title-large', 'Title', 'Large', 'body', 600, 22, 21, 20, 1.32, 0, 'Card Title & Prominent UI Header'),
    makeTypeRole('title-medium', 'Title', 'Medium', 'body', 600, 16, 16, 15, 1.45, 0.15, 'Navigation Item · Dialog Header · Sub-label'),
    makeTypeRole('title-small', 'Title', 'Small', 'body', 600, 14, 14, 14, 1.42, 0.1, 'Compact List Title · Metadata Key'),
    makeTypeRole('body-large', 'Body', 'Large', 'body', 400, bL, bLTab, bLMob, 1.6, 0.1, domDesktop.copy.heroSubhead.slice(0, 96)),
    makeTypeRole('body-medium', 'Body', 'Medium', 'body', 400, Math.max(14, bL - 2), Math.max(14, bLTab - 2), 14, 1.55, 0.15, domDesktop.copy.cardBody.slice(0, 96)),
    makeTypeRole('body-small', 'Body', 'Small', 'body', 400, 12, 12, 12, 1.45, 0.25, 'Captions, footnotes, timestamps, and supporting helper copy.'),
    makeTypeRole('label-large', 'Label', 'Large', 'body', 600, 14, 14, 14, 1.35, 0.2, `${domDesktop.copy.primaryCta}  ·  ${domDesktop.copy.secondaryCta}`),
    makeTypeRole('label-medium', 'Label', 'Medium', 'mono', 700, 12, 12, 12, 1.35, 1.2, domDesktop.copy.heroEyebrow.toUpperCase(), true),
    makeTypeRole('label-small', 'Label', 'Small', 'mono', 700, 11, 11, 11, 1.3, 1.4, 'EYEBROW · BADGE · TOKEN METADATA', true),
  ]

  // Dominant corner radius measured from vibe
  const sortedRadii = [...domDesktop.radii].sort((a, b) => a - b)
  const dominantRadius = sortedRadii.length ? sortedRadii[Math.floor(sortedRadii.length / 2)] : 8

  // ── 5. Fetch hero + local session folder images for embedding on Page 04 ───
  const imagesMap: Record<string, Uint8Array> = {}
  const brandImageKeys: { key: string; label: string; url: string }[] = []
  const imgCandidates: { src: string; localPath?: string; label: string }[] = []
  const seenNames = new Set<string>()
  const pushUrlCand = (src: string, label: string) => {
    const abs = new URL(src, source.url).href
    const fname = basename(new URL(abs).pathname).toLowerCase()
    if (imgCandidates.some((c) => c.src === abs) || (fname && seenNames.has(fname))) return
    if (fname) seenNames.add(fname)
    imgCandidates.push({ src: abs, label })
  }
  if (sidecar.heroRaw) pushUrlCand(sidecar.heroRaw, 'Hero')
  for (const im of domDesktop.images) {
    pushUrlCand(im.src, im.alt || basename(new URL(im.src, source.url).pathname) || 'Brand Visual')
  }
  // Also include local raster images from the session folder (+ /images) so Page 04 shows real session assets
  for (const dirRel of ['', 'images']) {
    const dirAbs = dirRel ? join(job.sessionDir, dirRel) : job.sessionDir
    if (!existsSync(dirAbs)) continue
    try {
      for (const f of readdirSync(dirAbs).sort()) {
        if (!/\.(jpg|jpeg|png|webp)$/i.test(f)) continue
        const low = f.toLowerCase()
        if (seenNames.has(low)) continue
        seenNames.add(low)
        const relUrl = dirRel ? `/${job.sessionId}/${dirRel}/${f}` : `/${job.sessionId}/${f}`
        imgCandidates.push({ src: new URL(relUrl, source.url).href, localPath: join(dirAbs, f), label: f })
      }
    } catch {
      /* ignore unreadable dir */
    }
  }
  for (const [idx, cand] of imgCandidates.slice(0, 8).entries()) {
    try {
      const bytes = cand.localPath && existsSync(cand.localPath) ? readFileSync(cand.localPath) : await fetchBytes(cand.src)
      const key = `ds-img-${idx}`
      imagesMap[key] = new Uint8Array(bytes)
      brandImageKeys.push({ key, label: cand.label, url: cand.src })
    } catch {
      /* skip broken image */
    }
  }

  // Read prior version if regenerating
  const metaPath = join(job.sessionDir, 'figma', 'design-system.meta.json')
  let nextVersion = 1
  if (existsSync(metaPath)) {
    try {
      const prev = JSON.parse(readFileSync(metaPath, 'utf8')) as DesignSystemMeta
      nextVersion = (prev.version || 0) + 1
    } catch {
      /* ignore */
    }
  }

  const spec: M3DesignSystemSpec = {
    brandName,
    sourcePage: job.sourcePage,
    sourceVibeName,
    mood: sidecar.mood || 'Editorial, deliberate, high-craft',
    audience: sidecar.audience || 'Core brand audience',
    oneLiner: sidecar.oneLiner || '',
    heroImageKey: brandImageKeys[0]?.key || null,
    heroImageUrl: brandImageKeys[0]?.url || null,
    brandImageKeys,
    isDarkFirst,
    seeds,
    refColors,
    roles,
    sourcePages: job.pages || [],
    icons,
    fonts: {
      display: { family: displayFam, style: 'Bold', fallback: isSerifDisplay ? 'Georgia, serif' : 'system-ui, sans-serif' },
      body: { family: bodyFam, style: 'Regular', fallback: isSerifBody ? 'Georgia, serif' : 'system-ui, sans-serif' },
      mono: { family: monoFam, style: 'Regular', fallback: 'ui-monospace, Menlo, monospace' },
    },
    typeScale,
    shape: {
      none: 0,
      extraSmall: 4,
      small: 8,
      medium: 12,
      large: 16,
      extraLarge: 28,
      full: 9999,
      dominantRadius,
    },
    spacing: {
      unit: 4,
      scale: [
        { token: '2xs', name: '2XS', px: 4 },
        { token: 'xs', name: 'XS', px: 8 },
        { token: 'sm', name: 'SM', px: 12 },
        { token: 'md', name: 'MD', px: 16 },
        { token: 'lg', name: 'LG', px: 24 },
        { token: 'xl', name: 'XL', px: 32 },
        { token: '2xl', name: '2XL', px: 48 },
        { token: '3xl', name: '3XL', px: 64 },
        { token: '4xl', name: '4XL', px: 96 },
      ],
      containerMax: 1280,
      gutterDesktop: 24,
      gutterTablet: 20,
      gutterMobile: 16,
      marginDesktop: 80,
      marginTablet: 32,
      marginMobile: 20,
    },
    elevation: [
      { level: 0, name: 'Flat', cssVar: '--md-sys-elevation-0', y: 0, blur: 0, spread: 0, alpha: 0, surfaceMixPct: 0 },
      { level: 1, name: 'Raised', cssVar: '--md-sys-elevation-1', y: 1, blur: 3, spread: 1, alpha: 0.12, surfaceMixPct: 5 },
      { level: 2, name: 'Card', cssVar: '--md-sys-elevation-2', y: 3, blur: 8, spread: 2, alpha: 0.14, surfaceMixPct: 8 },
      { level: 3, name: 'Dropdown', cssVar: '--md-sys-elevation-3', y: 6, blur: 16, spread: 3, alpha: 0.16, surfaceMixPct: 11 },
      { level: 4, name: 'Drawer', cssVar: '--md-sys-elevation-4', y: 10, blur: 24, spread: 4, alpha: 0.18, surfaceMixPct: 12 },
      { level: 5, name: 'Modal', cssVar: '--md-sys-elevation-5', y: 14, blur: 32, spread: 6, alpha: 0.22, surfaceMixPct: 14 },
    ],
    motion: {
      easingEmphasized: 'cubic-bezier(0.2, 0, 0, 1)',
      easingStandard: 'cubic-bezier(0.2, 0, 0, 1)',
      easingDecelerate: 'cubic-bezier(0, 0, 0, 1)',
      durationShort: 150,
      durationMedium: 300,
      durationLong: 500,
      posture: 'Crisp, purposeful transitions · respects prefers-reduced-motion',
    },
    imagery: {
      treatment: 'Full-bleed editorial photography with bottom scrim contrast guard; cards use crisp aspect crops.',
      heroAspect: '16:9',
      cardAspect: '4:3',
      overlayScrim: 'linear-gradient(to top, rgba(0,0,0,0.68), transparent 60%)',
    },
    copySamples: domDesktop.copy,
  }

  // ── 6. Compile to .figcraft + publish as FigCraft Library + emit tokens.css + DESIGN-SYSTEM.md + meta ───
  const built = buildM3DesignSystemRestJson(spec, nextVersion)
  let figBytes: Uint8Array = design.import_page(JSON.stringify(built.restJson), imagesMap)

  // Publish components, styles & variable collections as a real FigCraft Library inside the archive
  // so every vibe page in FigCraft can mount design-system.figcraft in its Assets & Variables panels.
  if (typeof design.publish_library === 'function') {
    const pubHandle = design.open(figBytes)
    try {
      design.publish_library(pubHandle, `${brandName} Material 3 Design System v${nextVersion} (from ${sourceVibeName})`)
      figBytes = design.save(pubHandle)
      try {
        const coverFrames = JSON.parse(design.frames(pubHandle)) as Array<{ id: number }>
        if (coverFrames[0]?.id) {
          const thumbPng: Uint8Array = design.render(pubHandle, BigInt(coverFrames[0].id), 0.35)
          atomicWrite(join(job.sessionDir, 'figma', 'design-system.thumb.png'), thumbPng)
        }
      } catch {
        /* cover thumbnail optional */
      }
    } catch (e) {
      process.stderr.write(`ds-worker: library.publish warning: ${e instanceof Error ? e.message : String(e)}\n`)
    } finally {
      design.close(pubHandle)
    }
  }

  const figPath = join(job.sessionDir, 'figma', 'design-system.figcraft')
  const tokensPath = join(job.sessionDir, 'tokens.css')
  const docPath = join(job.sessionDir, 'DESIGN-SYSTEM.md')
  const nowIso = new Date().toISOString()

  const driftedPages = findDriftedPages(job.sessionDir)
  const meta: DesignSystemMeta = {
    version: nextVersion,
    brandName,
    sourcePage: job.sourcePage,
    sourcePages: spec.sourcePages,
    sourceVibeName,
    generatedAt: nowIso,
    publishedAt: nowIso,
    fileUrl: `/${job.sessionId}/figma/design-system.figcraft`,
    tokensCssUrl: `/${job.sessionId}/tokens.css`,
    docUrl: `/${job.sessionId}/DESIGN-SYSTEM.md`,
    seedColors: {
      primary: seeds.primary,
      secondary: seeds.secondary,
      tertiary: seeds.tertiary,
      neutral: seeds.neutral,
      error: seeds.error,
    },
    fonts: {
      display: spec.fonts.display.family,
      body: spec.fonts.body.family,
      mono: spec.fonts.mono.family,
    },
    refColors,
    counts: built.counts,
    driftedPages,
  }

  atomicWrite(figPath, figBytes)
  atomicWrite(tokensPath, emitTokensCss(spec, nextVersion))
  atomicWrite(docPath, emitDesignSystemMarkdown(spec, meta))
  atomicWrite(metaPath, JSON.stringify(meta, null, 2))

  atomicWrite(
    job.resultPath,
    JSON.stringify({
      ok: true,
      ms: Date.now() - t0,
      bytes: figBytes.length,
      meta,
    }),
  )
}

async function runPublish(job: Extract<DsWorkerJob, { action: 'publish' }>) {
  const t0 = Date.now()
  const design = createRequire(join(process.cwd(), 'package.json'))('./scripts/craft/craft_design.js')
  const figPath = join(job.sessionDir, 'figma', 'design-system.figcraft')
  const metaPath = join(job.sessionDir, 'figma', 'design-system.meta.json')
  if (!existsSync(figPath)) throw new Error('figma/design-system.figcraft does not exist yet')

  const prevMeta: DesignSystemMeta = existsSync(metaPath)
    ? JSON.parse(readFileSync(metaPath, 'utf8'))
    : {
        version: 1,
        brandName: job.sessionId,
        sourcePage: '',
        sourceVibeName: '',
        generatedAt: new Date().toISOString(),
        publishedAt: null,
        fileUrl: `/${job.sessionId}/figma/design-system.figcraft`,
        tokensCssUrl: `/${job.sessionId}/tokens.css`,
        docUrl: `/${job.sessionId}/DESIGN-SYSTEM.md`,
        seedColors: {
          primary: { hex: '#6750A4', name: 'Primary' },
          secondary: { hex: '#625B71', name: 'Secondary' },
          tertiary: { hex: '#7D5260', name: 'Tertiary' },
          neutral: { hex: '#F5F5F5', name: 'Neutral' },
          error: { hex: '#BA1A1A', name: 'Error' },
        },
        fonts: { display: 'Inter', body: 'Inter', mono: 'Inter' },
        counts: { pages: 7, variables: 0, collections: 0, textStyles: 0, effectStyles: 0, componentSets: 0, components: 0 },
        driftedPages: [],
      }

  const nextVersion = (prevMeta.version || 0) + 1
  const bytes = readFileSync(figPath)
  const handle = design.open(new Uint8Array(bytes))
  let varsJson = '{}'
  let libraryPublishInfo: Record<string, unknown> | null = null
  try {
    varsJson = design.tokens(handle)
    if (typeof design.publish_library === 'function') {
      try {
        libraryPublishInfo = JSON.parse(
          design.publish_library(handle, `${prevMeta.brandName} Design System v${nextVersion}`),
        ) as Record<string, unknown>
        const updatedBytes: Uint8Array = design.save(handle)
        atomicWrite(figPath, updatedBytes)
        try {
          const coverFrames = JSON.parse(design.frames(handle)) as Array<{ id: number }>
          if (coverFrames[0]?.id) {
            const thumbPng: Uint8Array = design.render(handle, BigInt(coverFrames[0].id), 0.35)
            atomicWrite(join(job.sessionDir, 'figma', 'design-system.thumb.png'), thumbPng)
          }
        } catch {
          /* cover thumbnail optional */
        }
      } catch (e) {
        process.stderr.write(`ds-worker publish: library.publish warning: ${e instanceof Error ? e.message : String(e)}\n`)
      }
    }
  } finally {
    design.close(handle)
  }

  const { css, variableCount } = emitTokensCssFromFigCraftExport(varsJson, {
    brandName: prevMeta.brandName,
    sourcePage: prevMeta.sourcePage,
    version: nextVersion,
  })

  const tokensPath = join(job.sessionDir, 'tokens.css')
  atomicWrite(tokensPath, css)

  const driftedPages = findDriftedPages(job.sessionDir)
  const nowIso = new Date().toISOString()
  const updatedMeta: DesignSystemMeta = {
    ...prevMeta,
    version: nextVersion,
    publishedAt: nowIso,
    counts: { ...prevMeta.counts, variables: variableCount || prevMeta.counts.variables },
    driftedPages,
  }
  atomicWrite(metaPath, JSON.stringify(updatedMeta, null, 2))

  // Regenerate DESIGN-SYSTEM.md tables directly from the live FigCraft variable export
  // so every color edit, recalculated WCAG contrast ratio, type scale, and spacing token
  // stays 100% synced with tokens.css & figma/design-system.figcraft.
  const docPath = join(job.sessionDir, 'DESIGN-SYSTEM.md')
  const prevMd = existsSync(docPath) ? readFileSync(docPath, 'utf8') : undefined
  const { markdown, livePrimaryHex } = emitDesignSystemMarkdownFromFigCraftExport(varsJson, updatedMeta, prevMd)
  if (livePrimaryHex && livePrimaryHex !== updatedMeta.seedColors.primary.hex) {
    updatedMeta.seedColors = {
      ...updatedMeta.seedColors,
      primary: { ...updatedMeta.seedColors.primary, hex: livePrimaryHex },
    }
    atomicWrite(metaPath, JSON.stringify(updatedMeta, null, 2))
  }
  atomicWrite(docPath, markdown)

  atomicWrite(
    job.resultPath,
    JSON.stringify({
      ok: true,
      ms: Date.now() - t0,
      version: nextVersion,
      variableCount,
      driftedPages,
      meta: updatedMeta,
    }),
  )
}

async function runDiff(job: Extract<DsWorkerJob, { action: 'diff' }>) {
  const design = createRequire(join(process.cwd(), 'package.json'))('./scripts/craft/craft_design.js')
  if (!existsSync(job.workingCopyPath)) throw new Error(`Working copy not found: ${job.workingCopyPath}`)

  const bytes = readFileSync(job.workingCopyPath)
  const handle = design.open(new Uint8Array(bytes))
  const changes: CanvasSyncChange[] = []
  const frameSummaries: { name: string; viewport: string; changeCount: number }[] = []

  try {
    // A production site file holds every page: compare only the frames of the page being handed over
    // (frames marked oskar.page). A single page's working copy: its one canvas page, as before.
    let frames = JSON.parse(design.frames(handle)) as { id: number; name: string; width?: number; height?: number }[]
    const doc = parseCopy(bytes)
    const own = sitePages(doc).find((sp) => sp.page === job.page)
    if (own) frames = own.frames.map((f) => ({ id: f.id, name: `${job.page} · ${f.name}` }))
    const anchorsRaw = JSON.parse(design.anchors(handle)) as { id: number; name: string; type: string; oskar: Record<string, string> }[]
    const anchorById = new Map(anchorsRaw.map((a) => [a.id, a]))

    for (const f of frames) {
      let frameChanges = 0
      try {
        // dev.compare's answer (measured 29 Nov): `changes` holds one entry per changed layer
        // ({id, name, type, change: "added" | "changed" | "removed", properties: [{property, before,
        // after, text}]}); `added`, `modified`, `removed` are COUNTS, not lists. Treating them as
        // lists threw on every frame with an edit and reported it as unchanged.
        const cmp = JSON.parse(design.changes(handle, BigInt(f.id))) as {
          changes?: Array<{ id?: number; nodeId?: number; name?: string; change?: string; kind?: string; type?: string; [k: string]: unknown }>
        }
        const list: Array<Record<string, unknown>> = (cmp.changes || []).map((c) => ({ ...c, kind: c.kind || (c.change === 'changed' ? 'modified' : c.change) || 'modified' }))

        for (const ch of list) {
          const nid = Number(ch.id ?? ch.nodeId ?? 0)
          const anc = anchorById.get(nid)
          changes.push({
            viewport: f.name,
            nodeId: nid,
            name: String(ch.name || anc?.name || `Layer #${nid}`),
            type: String(ch.type || anc?.type || 'LAYER'),
            selector: anc?.oskar?.selector || null,
            tag: anc?.oskar?.tag || null,
            kind: String(ch.kind || 'modified'),
            details: ch,
          })
          frameChanges++
        }
      } catch {
        // Frame wasn't marked readyForDev when originally walked — mark it ready now so next save captures diffs
        try {
          design.ready(handle, BigInt(f.id))
        } catch {
          /* ignore */
        }
      }
      frameSummaries.push({ name: f.name, viewport: f.name, changeCount: frameChanges })
    }

    // If we had to mark frames ready, persist that mark cleanly
    if (changes.length === 0) {
      // Still extract changed-candidate summary from top-level frame contexts so WebDev has context if user asks
    }
  } finally {
    design.close(handle)
  }

  const diff: CanvasSyncDiff = {
    sessionId: job.sessionId,
    page: job.page,
    workingCopy: `/${job.sessionId}/figma/${basename(job.workingCopyPath)}`,
    generatedAt: new Date().toISOString(),
    changeCount: changes.length,
    changes,
    comments: [],
    frameSummaries,
  }

  const diffOutPath = join(job.sessionDir, 'figma', `${basename(job.page, extname(job.page))}.sync-diff.json`)
  atomicWrite(diffOutPath, JSON.stringify(diff, null, 2))
  atomicWrite(job.resultPath, JSON.stringify(diff))
}

async function main() {
  const arg = process.argv[2]
  if (!arg) {
    process.stderr.write('ds-worker: missing payload arg\n')
    process.exit(2)
  }
  const job = JSON.parse(arg) as DsWorkerJob
  if (job.action === 'generate') await runGenerate(job)
  else if (job.action === 'publish') await runPublish(job)
  else if (job.action === 'diff') await runDiff(job)
  else throw new Error(`Unknown ds-worker action`)
}

main().catch((e) => {
  process.stderr.write('ds-worker fatal: ' + (e && e.stack ? e.stack : String(e)) + '\n')
  process.exit(1)
})
