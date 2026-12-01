// ============================================================================
// lib/canvas/m3-types.ts — Shared types for Session ↔ Figma interplay &
// Material Design 3 (M3) Design System generation / publishing / HTML sync.
// ============================================================================

export type VibeCanvasState = 'not-walked' | 'synced' | 'canvas-edited' | 'html-updated'

export interface CanvasDocEntry {
  /** Session-relative path (`vibe-2-majlis-landing.html` or `OldVibes/vibe-1-qahwa-landing.html`) */
  page: string
  /** Basename (`vibe-2-majlis-landing.html`) */
  filename: string
  /** Subfolder relative to session root (e.g. `""` or `"OldVibes"`) */
  folder?: string
  /** Display name from sidecar or title-cased slug */
  name: string
  /** Numeric vibe index if vibe-N, else null */
  vibeIndex: number | null
  /** URL path for working copy if it exists (`/<session>/figma/<stem>.figcraft`) */
  workingCopyUrl: string | null
  /** Current sync relationship between HTML and working copy */
  status: VibeCanvasState
  /** True when this vibe was used to generate the current Design System */
  isDesignSystemSource: boolean
  /** True when HTML links tokens.css */
  linksTokensCss: boolean
  /** Last modified timestamps (epoch ms) */
  htmlMtimeMs: number
  workingCopyMtimeMs: number | null
}

export interface FigmaFileEntry {
  filename: string
  name: string
  url: string
  mtimeMs: number
  bytes: number
  isDesignSystem: boolean
  isWorkingCopy: boolean
  isPublishedLibrary: boolean
  libraryName?: string
  libraryVersion?: number
  components?: number
  styles?: number
  variables?: number
}

export interface DesignSystemMeta {
  version: number
  brandName: string
  sourcePage: string
  /** Production session: every page the system was built from (index first). Empty for a vibe-sourced system. */
  sourcePages?: string[]
  sourceVibeName: string
  generatedAt: string
  publishedAt: string | null
  fileUrl: string
  tokensCssUrl: string
  docUrl: string
  seedColors: {
    primary: { hex: string; name: string }
    secondary: { hex: string; name: string }
    tertiary: { hex: string; name: string }
    neutral: { hex: string; name: string }
    error: { hex: string; name: string }
  }
  fonts: {
    display: string
    body: string
    mono: string
  }
  /** The reference tier: the brand's defined colors (plus any functional addition, marked). */
  refColors?: M3RefColor[]
  counts: {
    pages: number
    icons?: number
    variables: number
    collections: number
    textStyles: number
    effectStyles: number
    componentSets: number
    components: number
  }
  driftedPages: string[]
}

export interface CanvasSessionStatus {
  sessionId: string
  /** set when the session is live: ONE figma file (figma/site.figcraft) + ONE design system */
  production?: { name: string; pages: string[] } | null
  brandName: string
  vibes: CanvasDocEntry[]
  /** All HTML pages in the session (root + subfolders such as OldVibes/), for FigCraft's Assets panel */
  allPages?: CanvasDocEntry[]
  /** All `.figcraft` files in `<session>/figma/` (Design System, saved copies, custom libraries) */
  figmaFiles?: FigmaFileEntry[]
  designSystem: {
    exists: boolean
    meta: DesignSystemMeta | null
    hasTokensCss: boolean
    hasDoc: boolean
    mtimeMs: number | null
  }
}

export interface CanvasSelectedNodeSummary {
  id: number
  name: string
  type: string
  selector?: string
  width?: number
  height?: number
  text?: string
  fillHex?: string
}

export interface CanvasCommentSummary {
  id: string
  author?: string
  message: string
  layerName?: string
  resolved?: boolean
}

export interface CanvasLiveContext {
  activeDoc: 'vibe' | 'design-system'
  file: string
  page?: string
  activeCanvasPage?: string
  dirty: boolean
  /** Concise live dev.compare summary of unsaved canvas edits when dirty on a vibe page. */
  dirtyDiffSummary?: string[]
  selectedNodes: CanvasSelectedNodeSummary[]
  openComments: CanvasCommentSummary[]
  designSystem?: {
    exists: boolean
    version?: number
    sourcePage?: string
  }
}

export interface M3ToneStep {
  tone: number
  hex: string
}

/**
 * One reference token (md.ref.palette.*): a color the brand DEFINED — a `:root`
 * custom property its pages actually use, or a color named in the vibe's .md.
 * `origin: 'added'` marks the only colors the system may add on its own:
 * white/black as text-on colors and an error red when the brand has none.
 */
export interface M3RefColor {
  /** kebab id, e.g. `cream`, `gold-br` → `--md-ref-palette-gold-br` */
  id: string
  /** human label, e.g. `Gold Br` */
  name: string
  hex: string
  /** 0..1 — translucent definitions (rules, hairlines) keep their alpha */
  alpha: number
  /** where it was defined: `--gold-br (winery-system.css)`, `VIBE-8.md`, … */
  source: string
  origin: 'defined' | 'added'
}

/** One icon in the library page: an SVG drawn as an editable stroke/fill vector. */
export interface M3Icon {
  name: string
  /** `page` = found on a production page, `base` = functional base set (Lucide, ISC) */
  set: 'page' | 'base'
  /** SVG viewBox the paths live in */
  viewBox: { x: number; y: number; w: number; h: number }
  /** each element: path data + whether it is drawn as stroke or fill */
  paths: { d: string; mode: 'stroke' | 'fill'; strokeWidth: number }[]
  /** which page(s) it was found on (page icons only) */
  foundOn?: string[]
}

export interface M3ColorRolePair {
  role: string
  cssVar: string
  lightHex: string
  darkHex: string
  /** ref color id this role aliases in light / dark mode */
  lightToneRef: string
  darkToneRef: string
  onRole?: string
  lightContrast?: number
  darkContrast?: number
  lightBadge?: 'AAA' | 'AA' | 'AA-L' | 'LOW'
  darkBadge?: 'AAA' | 'AA' | 'AA-L' | 'LOW'
  group: 'primary' | 'secondary' | 'tertiary' | 'error' | 'surface' | 'outline' | 'inverse'
}

export interface M3TypeRole {
  id: string
  group: 'Display' | 'Headline' | 'Title' | 'Body' | 'Label'
  sizeLabel: 'Large' | 'Medium' | 'Small'
  name: string
  cssPrefix: string
  fontSlot: 'display' | 'body' | 'mono'
  fontFamily: string
  fontStyle: string
  fontWeight: number
  sizeDesktop: number
  sizeTablet: number
  sizeMobile: number
  lineHeightDesktop: number
  lineHeightMobile: number
  letterSpacing: number
  uppercase?: boolean
  clampCss: string
  sample: string
}

export interface M3DesignSystemSpec {
  brandName: string
  sourcePage: string
  sourceVibeName: string
  mood: string
  audience: string
  oneLiner: string
  heroImageKey: string | null
  heroImageUrl: string | null
  brandImageKeys: { key: string; label: string; url: string }[]
  isDarkFirst: boolean
  seeds: {
    primary: { hex: string; name: string }
    secondary: { hex: string; name: string }
    tertiary: { hex: string; name: string }
    neutral: { hex: string; name: string }
    neutralVariant: { hex: string; name: string }
    error: { hex: string; name: string }
  }
  /** Reference tier: ONLY the brand's defined colors (+ marked functional additions). No generated ramps. */
  refColors: M3RefColor[]
  /** System tier: every role aliases one ref color per mode (lightToneRef / darkToneRef = ref id). */
  roles: M3ColorRolePair[]
  /** Production pages the system was measured from (empty for a single vibe). */
  sourcePages: string[]
  icons: M3Icon[]
  fonts: {
    display: { family: string; style: string; fallback: string }
    body: { family: string; style: string; fallback: string }
    mono: { family: string; style: string; fallback: string }
  }
  typeScale: M3TypeRole[]
  shape: {
    none: number
    extraSmall: number
    small: number
    medium: number
    large: number
    extraLarge: number
    full: number
    dominantRadius: number
  }
  spacing: {
    unit: number
    scale: { token: string; name: string; px: number }[]
    containerMax: number
    gutterDesktop: number
    gutterTablet: number
    gutterMobile: number
    marginDesktop: number
    marginTablet: number
    marginMobile: number
  }
  elevation: {
    level: number
    name: string
    cssVar: string
    y: number
    blur: number
    spread: number
    alpha: number
    surfaceMixPct: number
  }[]
  motion: {
    easingEmphasized: string
    easingStandard: string
    easingDecelerate: string
    durationShort: number
    durationMedium: number
    durationLong: number
    posture: string
  }
  imagery: {
    treatment: string
    heroAspect: string
    cardAspect: string
    overlayScrim: string
  }
  copySamples: {
    heroEyebrow: string
    heroHeadline: string
    heroSubhead: string
    primaryCta: string
    secondaryCta: string
    navItems: string[]
    pullQuote: string
    quoteAuthor: string
    cardEyebrow: string
    cardTitle: string
    cardBody: string
    cardMeta: string
    stats: { label: string; value: string }[]
    footerNote: string
  }
}

export interface CanvasSyncChange {
  viewport: string
  nodeId: number
  name: string
  type: string
  selector: string | null
  tag: string | null
  kind: string
  details: Record<string, unknown>
}

export interface CanvasSyncDiff {
  sessionId: string
  page: string
  workingCopy: string
  generatedAt: string
  changeCount: number
  changes: CanvasSyncChange[]
  comments: CanvasCommentSummary[]
  frameSummaries: { name: string; viewport: string; changeCount: number }[]
}
