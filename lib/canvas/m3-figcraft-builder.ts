// ============================================================================
// lib/canvas/m3-figcraft-builder.ts — Builds a publication-grade Material
// Design 3 (M3) Design System as Figma REST JSON for `craft_design.import_page`.
//
// Produces a 7-page FigCraft library (`design-system.figcraft`) with:
//   • 5 Variable Collections (ref Tonal Palettes, sys Color Roles w/ Light & Dark
//     modes, sys Typography w/ 1440/768/390 modes, sys Shape & Space, comp tokens)
//   • 15 FigCraft Text Styles (M3 5×3 Type Scale) + 5 Elevation Effect Styles
//   • Real COMPONENT_SETs (Buttons, Cards, Chips, Inputs, Pull-Quote/Stats) +
//     COMPONENT (Nav Bar) + live INSTANCE ground checks
//   • Clean M3/Swiss editorial presentation chrome separating docs from specimens
// ============================================================================
import { contrastRatio, hexToRgba01, isLightHex } from './m3-color'
import { transformPath } from './svg-icons'
import type { M3ColorRolePair, M3DesignSystemSpec, M3Icon } from './m3-types'

type JsonObj = Record<string, unknown>

const COL_REF = 'VC:ref-palettes'
const COL_SYS_COLOR = 'VC:sys-color'
const COL_SYS_TYPE = 'VC:sys-type'
const COL_SYS_SHAPE_SPACE = 'VC:sys-shape-space'
const COL_COMP = 'VC:comp'

const MODE_REF = 'M:ref-default'
const MODE_LIGHT = 'M:color-light'
const MODE_DARK = 'M:color-dark'
const MODE_DESKTOP = 'M:type-1440'
const MODE_TABLET = 'M:type-768'
const MODE_MOBILE = 'M:type-390'
const MODE_SPACE = 'M:space-default'
const MODE_COMP = 'M:comp-default'

// Neutral Swiss / Material 3 editorial documentation chrome colors
const CHROME = {
  canvasBg: '#F1F2F6',
  sheetBg: '#FFFFFF',
  sheetBorder: '#E3E5EC',
  subtleBg: '#F7F8FB',
  divider: '#E8EAF0',
  ink: '#121318',
  inkSecondary: '#4B5060',
  inkMuted: '#7B8194',
  accentBar: '#121318',
  badgeGreenBg: '#DCFCE7',
  badgeGreenInk: '#166534',
  badgeAmberBg: '#FEF3C7',
  badgeAmberInk: '#92400E',
  redline: '#E11D48',
  redlineTint: '#FFF1F2',
}

const solid = (hex: string, opacity = 1, boundVarId?: string): JsonObj => {
  const f: JsonObj = { type: 'SOLID', color: hexToRgba01(hex, 1), opacity }
  if (boundVarId) f.boundVariables = { color: { type: 'VARIABLE_ALIAS', id: boundVarId } }
  return f
}

const varAlias = (id: string): JsonObj => ({ type: 'VARIABLE_ALIAS', id })

export interface BuiltDesignSystemFile {
  restJson: JsonObj
  counts: {
    pages: number
    variables: number
    collections: number
    textStyles: number
    effectStyles: number
    componentSets: number
    components: number
    icons?: number
  }
}

export function buildM3DesignSystemRestJson(
  spec: M3DesignSystemSpec,
  version = 1,
): BuiltDesignSystemFile {
  let seq = 1
  let iconComponentCount = 0
  const nextId = (pageIdx: number) => `${pageIdx}:${seq++}`

  const stylesMeta: Record<string, JsonObj> = {}
  const componentsMeta: Record<string, JsonObj> = {}
  const componentSetsMeta: Record<string, JsonObj> = {}

  // ── 1. Build 5 FigCraft Variable Collections (3-tier Material 3) ──────────
  const variableCollections: Record<string, JsonObj> = {}
  const variables: Record<string, JsonObj> = {}
  const collectionOrder: string[] = [COL_REF, COL_SYS_COLOR, COL_SYS_TYPE, COL_SYS_SHAPE_SPACE, COL_COMP]
  const variableOrder: string[] = []

  const addCollection = (id: string, name: string, modes: { modeId: string; name: string }[]) => {
    variableCollections[id] = {
      id,
      key: id,
      name,
      modes,
      defaultModeId: modes[0].modeId,
      remote: false,
      hiddenFromPublishing: false,
      variableIds: [] as string[],
    }
  }

  addCollection(COL_REF, '01 · Ref / Tonal Palettes', [{ modeId: MODE_REF, name: 'Default' }])
  addCollection(COL_SYS_COLOR, '02 · Sys / Color Roles', [
    { modeId: MODE_LIGHT, name: 'Light' },
    { modeId: MODE_DARK, name: 'Dark' },
  ])
  addCollection(COL_SYS_TYPE, '03 · Sys / Typography', [
    { modeId: MODE_DESKTOP, name: 'Desktop 1440' },
    { modeId: MODE_TABLET, name: 'Tablet 768' },
    { modeId: MODE_MOBILE, name: 'Mobile 390' },
  ])
  addCollection(COL_SYS_SHAPE_SPACE, '04 · Sys / Shape & Space', [{ modeId: MODE_SPACE, name: 'Default' }])
  addCollection(COL_COMP, '05 · Comp / Components', [{ modeId: MODE_COMP, name: 'Default' }])

  const addVar = (
    id: string,
    collectionId: string,
    name: string,
    resolvedType: 'COLOR' | 'FLOAT' | 'STRING' | 'BOOLEAN',
    valuesByMode: Record<string, unknown>,
    webCssVar: string,
    scopes: string[] = ['ALL_SCOPES'],
    description = '',
  ) => {
    variables[id] = {
      id,
      key: id,
      name,
      variableCollectionId: collectionId,
      resolvedType,
      valuesByMode,
      remote: false,
      description,
      hiddenFromPublishing: false,
      scopes,
      codeSyntax: { WEB: `var(${webCssVar})` },
    }
    ;(variableCollections[collectionId].variableIds as string[]).push(id)
    variableOrder.push(id)
  }

  // Tier 1: Reference colors (md.ref.palette.*) — ONLY the brand's defined colors.
  // Name = the brand's own name for it (`cream`, `gold-br`); description says where it is defined.
  const refVarId = (id: string) => `V:ref:${id}`
  for (const r of spec.refColors) {
    addVar(
      refVarId(r.id),
      COL_REF,
      `palette/${r.id}`,
      'COLOR',
      { [MODE_REF]: hexToRgba01(r.hex, r.alpha) },
      `--md-ref-palette-${r.id}`,
      ['ALL_FILLS', 'STROKE_COLOR'],
      r.origin === 'added' ? `ADDED — ${r.source}` : `Defined: ${r.source}`,
    )
  }

  // Tier 2a: System color roles (md.sys.color.*) — every value is an ALIAS onto a ref, per mode.
  const sysColorVarId = (role: string) => `V:sys:color:${role}`
  const roleByName = new Map<string, M3ColorRolePair>(spec.roles.map((r) => [r.role, r]))
  for (const r of spec.roles) {
    addVar(
      sysColorVarId(r.role),
      COL_SYS_COLOR,
      `color/${r.role}`,
      'COLOR',
      { [MODE_LIGHT]: varAlias(refVarId(r.lightToneRef)), [MODE_DARK]: varAlias(refVarId(r.darkToneRef)) },
      r.cssVar,
      ['ALL_FILLS', 'STROKE_COLOR', 'EFFECT_COLOR'],
      `${r.lightToneRef} (light) · ${r.darkToneRef} (dark)` +
        (r.onRole ? ` — text: ${r.onRole} (${r.lightContrast ?? '-'}:1 / ${r.darkContrast ?? '-'}:1)` : ''),
    )
  }

  // Tier 2b: Typography Variables (Desktop / Tablet / Mobile modes)
  addVar('V:ref:font:display', COL_SYS_TYPE, 'typeface/display', 'STRING', { [MODE_DESKTOP]: spec.fonts.display.family, [MODE_TABLET]: spec.fonts.display.family, [MODE_MOBILE]: spec.fonts.display.family }, '--md-ref-typeface-display', ['FONT_FAMILY'])
  addVar('V:ref:font:body', COL_SYS_TYPE, 'typeface/body', 'STRING', { [MODE_DESKTOP]: spec.fonts.body.family, [MODE_TABLET]: spec.fonts.body.family, [MODE_MOBILE]: spec.fonts.body.family }, '--md-ref-typeface-body', ['FONT_FAMILY'])
  addVar('V:ref:font:mono', COL_SYS_TYPE, 'typeface/mono', 'STRING', { [MODE_DESKTOP]: spec.fonts.mono.family, [MODE_TABLET]: spec.fonts.mono.family, [MODE_MOBILE]: spec.fonts.mono.family }, '--md-ref-typeface-mono', ['FONT_FAMILY'])
  for (const t of spec.typeScale) {
    addVar(
      `V:sys:type:${t.id}:size`,
      COL_SYS_TYPE,
      `typescale/${t.group.toLowerCase()}/${t.sizeLabel.toLowerCase()}/size`,
      'FLOAT',
      { [MODE_DESKTOP]: t.sizeDesktop, [MODE_TABLET]: t.sizeTablet, [MODE_MOBILE]: t.sizeMobile },
      `--md-sys-typescale-${t.cssPrefix}-size`,
      ['FONT_SIZE'],
      `Fluid CSS: ${t.clampCss}`,
    )
    addVar(
      `V:sys:type:${t.id}:lh`,
      COL_SYS_TYPE,
      `typescale/${t.group.toLowerCase()}/${t.sizeLabel.toLowerCase()}/line-height`,
      'FLOAT',
      { [MODE_DESKTOP]: t.lineHeightDesktop, [MODE_TABLET]: Math.round((t.lineHeightDesktop + t.lineHeightMobile) / 2), [MODE_MOBILE]: t.lineHeightMobile },
      `--md-sys-typescale-${t.cssPrefix}-line-height`,
      ['LINE_HEIGHT'],
    )
  }

  // Tier 2c: Shape & Space
  const shapeEntries: [string, string, number][] = [
    ['none', 'none', spec.shape.none],
    ['extra-small', 'extra-small', spec.shape.extraSmall],
    ['small', 'small', spec.shape.small],
    ['medium', 'medium', spec.shape.medium],
    ['large', 'large', spec.shape.large],
    ['extra-large', 'extra-large', spec.shape.extraLarge],
    ['full', 'full', spec.shape.full],
  ]
  for (const [k, label, px] of shapeEntries) {
    addVar(`V:sys:shape:${k}`, COL_SYS_SHAPE_SPACE, `shape/corner-${label}`, 'FLOAT', { [MODE_SPACE]: px }, `--md-sys-shape-corner-${k}`, ['CORNER_RADIUS'])
  }
  for (const s of spec.spacing.scale) {
    addVar(`V:sys:space:${s.token}`, COL_SYS_SHAPE_SPACE, `space/${s.token}`, 'FLOAT', { [MODE_SPACE]: s.px }, `--md-sys-space-${s.token}`, ['GAP', 'WIDTH_HEIGHT'])
  }
  addVar('V:sys:layout:container', COL_SYS_SHAPE_SPACE, 'layout/container-max', 'FLOAT', { [MODE_SPACE]: spec.spacing.containerMax }, '--md-sys-layout-container-max', ['WIDTH_HEIGHT'])

  // Tier 3: Component tokens (M3: they point at sys tokens; CSS drops the tier prefix,
  // e.g. `--md-filled-button-container-color`). Ids stay stable — component nodes bind to them.
  const btnShapeKey = spec.shape.dominantRadius >= 20 ? 'full' : spec.shape.dominantRadius <= 2 ? 'none' : 'small'
  const cardShapeKey = spec.shape.dominantRadius <= 2 ? 'extra-small' : 'medium'
  const comp = (id: string, name: string, type: 'COLOR' | 'FLOAT', target: string, scopes: string[]) =>
    addVar(id, COL_COMP, name, type, { [MODE_COMP]: varAlias(target) }, `--md-${name.replace(/\//g, '-')}`, scopes)
  const C = (role: string) => sysColorVarId(role)
  const S = (k: string) => `V:sys:shape:${k}`
  comp('V:comp:btn:filled-bg', 'filled-button/container-color', 'COLOR', C('primary'), ['ALL_FILLS'])
  comp('V:comp:btn:filled-fg', 'filled-button/label-text-color', 'COLOR', C('on-primary'), ['TEXT_FILL'])
  comp('V:comp:btn:radius', 'filled-button/container-shape', 'FLOAT', S(btnShapeKey), ['CORNER_RADIUS'])
  comp('V:comp:btn:tonal-bg', 'filled-tonal-button/container-color', 'COLOR', C('secondary-container'), ['ALL_FILLS'])
  comp('V:comp:btn:tonal-fg', 'filled-tonal-button/label-text-color', 'COLOR', C('on-secondary-container'), ['TEXT_FILL'])
  comp('V:comp:btn:outlined-outline', 'outlined-button/outline-color', 'COLOR', C('outline'), ['STROKE_COLOR'])
  comp('V:comp:btn:outlined-fg', 'outlined-button/label-text-color', 'COLOR', C('primary'), ['TEXT_FILL'])
  comp('V:comp:btn:text-fg', 'text-button/label-text-color', 'COLOR', C('primary'), ['TEXT_FILL'])
  comp('V:comp:card:bg', 'filled-card/container-color', 'COLOR', C('surface-container-low'), ['ALL_FILLS'])
  comp('V:comp:card:elevated-bg', 'elevated-card/container-color', 'COLOR', C('surface-container-lowest'), ['ALL_FILLS'])
  comp('V:comp:card:border', 'outlined-card/outline-color', 'COLOR', C('outline-variant'), ['STROKE_COLOR'])
  comp('V:comp:card:radius', 'card/container-shape', 'FLOAT', S(cardShapeKey), ['CORNER_RADIUS'])
  comp('V:comp:chip:outline', 'filter-chip/outline-color', 'COLOR', C('outline'), ['STROKE_COLOR'])
  comp('V:comp:chip:selected-bg', 'filter-chip/selected-container-color', 'COLOR', C('secondary-container'), ['ALL_FILLS'])
  comp('V:comp:field:outline', 'outlined-text-field/outline-color', 'COLOR', C('outline'), ['STROKE_COLOR'])
  comp('V:comp:field:focus-outline', 'outlined-text-field/focus-outline-color', 'COLOR', C('primary'), ['STROKE_COLOR'])
  comp('V:comp:field:error-outline', 'outlined-text-field/error-outline-color', 'COLOR', C('error'), ['STROKE_COLOR'])
  comp('V:comp:field:input', 'outlined-text-field/input-text-color', 'COLOR', C('on-surface'), ['TEXT_FILL'])
  comp('V:comp:field:radius', 'outlined-text-field/container-shape', 'FLOAT', S('extra-small'), ['CORNER_RADIUS'])
  comp('V:comp:nav:bg', 'navigation-bar/container-color', 'COLOR', C('surface-container'), ['ALL_FILLS'])
  comp('V:comp:nav:indicator', 'navigation-bar/active-indicator-color', 'COLOR', C('secondary-container'), ['ALL_FILLS'])
  comp('V:comp:nav:label', 'navigation-bar/label-text-color', 'COLOR', C('on-surface-variant'), ['TEXT_FILL'])
  comp('V:comp:icon:color', 'icon/color', 'COLOR', C('on-surface-variant'), ['STROKE_COLOR', 'ALL_FILLS'])
  // Icon sizes (M3 optical sizes 20 / 24 / 40 / 48) + stroke weight live in sys shape&space
  for (const [k, px] of [['small', 20], ['medium', 24], ['large', 40], ['extra-large', 48]] as const) {
    addVar(`V:sys:icon:size-${k}`, COL_SYS_SHAPE_SPACE, `icon/size-${k}`, 'FLOAT', { [MODE_SPACE]: px }, `--md-sys-icon-size-${k}`, ['WIDTH_HEIGHT'])
  }
  addVar('V:sys:icon:stroke', COL_SYS_SHAPE_SPACE, 'icon/stroke-weight', 'FLOAT', { [MODE_SPACE]: 1.75 }, '--md-sys-icon-stroke-weight', ['STROKE_FLOAT'])
  comp('V:comp:icon:size', 'icon/size', 'FLOAT', 'V:sys:icon:size-medium', ['WIDTH_HEIGHT'])

  // Register Text Styles & Effect Styles metadata
  for (const t of spec.typeScale) {
    stylesMeta[`S:text:${t.id}`] = {
      key: `S:text:${t.id}`,
      name: `M3/${t.group}/${t.sizeLabel}`,
      styleType: 'TEXT',
      description: `${t.fontFamily} ${t.fontWeight} · ${t.sizeDesktop}px/${t.lineHeightDesktop}px · ${t.clampCss}`,
    }
  }
  for (const e of spec.elevation) {
    if (e.level === 0) continue
    stylesMeta[`S:effect:elev-${e.level}`] = {
      key: `S:effect:elev-${e.level}`,
      name: `Elevation/Level ${e.level}`,
      styleType: 'EFFECT',
      description: `${e.cssVar}: 0 ${e.y}px ${e.blur}px rgba(0,0,0,${e.alpha})`,
    }
  }

  // Helper to fetch role hex quickly
  const roleHex = (name: string, mode: 'light' | 'dark' = 'light') => {
    const r = roleByName.get(name)
    return mode === 'dark' ? r?.darkHex || '#141418' : r?.lightHex || '#FFFFFF'
  }

  // ── Node builder primitives (absolute world coords relative to canvas) ────
  const frame = (
    pIdx: number,
    name: string,
    x: number,
    y: number,
    w: number,
    h: number,
    opts?: {
      fill?: string | null
      fillVar?: string
      fillOpacity?: number
      stroke?: string
      strokeVar?: string
      strokeWeight?: number
      radius?: number
      radiusVar?: string
      clipsContent?: boolean
      effects?: JsonObj[]
      effectStyleId?: string
      explicitModes?: Record<string, string>
      type?: 'FRAME' | 'COMPONENT' | 'COMPONENT_SET'
      children?: JsonObj[]
    },
  ): JsonObj => {
    const id = nextId(pIdx)
    const node: JsonObj = {
      id,
      name,
      type: opts?.type || 'FRAME',
      visible: true,
      absoluteBoundingBox: { x, y, width: w, height: h },
      clipsContent: opts?.clipsContent ?? false,
      fills: opts?.fill === null ? [] : [solid(opts?.fill || CHROME.sheetBg, opts?.fillOpacity ?? 1, opts?.fillVar)],
      strokes: opts?.stroke ? [solid(opts.stroke, 1, opts.strokeVar)] : [],
      strokeWeight: opts?.stroke ? (opts.strokeWeight ?? 1) : 0,
      cornerRadius: opts?.radius ?? 0,
      effects: opts?.effects || [],
      children: opts?.children || [],
    }
    if (opts?.radiusVar) {
      const a = varAlias(opts.radiusVar)
      node.boundVariables = { topLeftRadius: a, topRightRadius: a, bottomLeftRadius: a, bottomRightRadius: a }
    }
    if (opts?.effectStyleId) node.styles = { effect: opts.effectStyleId }
    if (opts?.explicitModes) node.explicitVariableModes = opts.explicitModes
    return node
  }

  const rect = (
    pIdx: number,
    name: string,
    x: number,
    y: number,
    w: number,
    h: number,
    opts: {
      fill?: string | null
      fillVar?: string
      fillOpacity?: number
      imageRef?: string
      stroke?: string
      strokeVar?: string
      strokeWeight?: number
      radius?: number
      radiusVar?: string
      effects?: JsonObj[]
      effectStyleId?: string
    },
  ): JsonObj => {
    const fills: JsonObj[] = []
    if (opts.imageRef) {
      fills.push({ type: 'IMAGE', scaleMode: 'FILL', imageRef: opts.imageRef, opacity: 1 })
    } else if (opts.fill !== null) {
      fills.push(solid(opts.fill || '#E5E7EB', opts.fillOpacity ?? 1, opts.fillVar))
    }
    const node: JsonObj = {
      id: nextId(pIdx),
      name,
      type: 'RECTANGLE',
      visible: true,
      absoluteBoundingBox: { x, y, width: w, height: h },
      fills,
      strokes: opts.stroke ? [solid(opts.stroke, 1, opts.strokeVar)] : [],
      strokeWeight: opts.stroke ? (opts.strokeWeight ?? 1) : 0,
      cornerRadius: opts.radius ?? 0,
      effects: opts.effects || [],
    }
    if (opts.radiusVar) {
      const a = varAlias(opts.radiusVar)
      node.boundVariables = { topLeftRadius: a, topRightRadius: a, bottomLeftRadius: a, bottomRightRadius: a }
    }
    if (opts.effectStyleId) node.styles = { effect: opts.effectStyleId }
    return node
  }

  const text = (
    pIdx: number,
    name: string,
    characters: string,
    x: number,
    y: number,
    w: number,
    h: number,
    opts?: {
      fontFamily?: string
      fontStyle?: string
      fontWeight?: number
      fontSize?: number
      lineHeightPx?: number
      letterSpacing?: number
      color?: string
      colorVar?: string
      opacity?: number
      align?: 'LEFT' | 'CENTER' | 'RIGHT'
      uppercase?: boolean
      textStyleId?: string
    },
  ): JsonObj => {
    const size = opts?.fontSize ?? 13
    const node: JsonObj = {
      id: nextId(pIdx),
      name,
      type: 'TEXT',
      visible: true,
      characters,
      absoluteBoundingBox: { x, y, width: w, height: h },
      fills: [solid(opts?.color || CHROME.ink, opts?.opacity ?? 1, opts?.colorVar)],
      strokes: [],
      style: {
        fontFamily: opts?.fontFamily || 'Inter',
        ...(opts?.fontStyle ? { fontStyle: opts.fontStyle } : {}),
        fontWeight: opts?.fontWeight ?? 400,
        fontSize: size,
        lineHeightPx: opts?.lineHeightPx ?? Math.round(size * 1.4),
        lineHeightUnit: 'PIXELS',
        letterSpacing: opts?.letterSpacing ?? 0,
        textAlignHorizontal: opts?.align || 'LEFT',
        textAlignVertical: 'TOP',
        ...(opts?.uppercase ? { textCase: 'UPPER' } : {}),
      },
    }
    if (opts?.textStyleId) node.styles = { text: opts.textStyleId }
    return node
  }

  /** Standard Material-3 editorial sheet header (consistent across every page 01..06). */
  const sheetHeader = (pIdx: number, x: number, y: number, w: number, code: string, title: string, subtitle: string): JsonObj[] => [
    rect(pIdx, 'Header Accent Pill', x, y + 3, 28, 6, { fill: roleHex('primary'), fillVar: sysColorVarId('primary'), radius: 3 }),
    text(pIdx, 'Eyebrow', `${spec.brandName.toUpperCase()}  ·  DESIGN SYSTEM v${version}  ·  ${code}`, x + 40, y, w - 240, 16, {
      fontFamily: 'Inter',
      fontWeight: 700,
      fontSize: 11,
      letterSpacing: 1.4,
      color: CHROME.inkMuted,
    }),
    text(pIdx, 'Source Tag', `SOURCE: ${spec.sourcePage.toUpperCase()}`, x + w - 260, y, 260, 16, {
      fontFamily: 'Inter',
      fontWeight: 600,
      fontSize: 10,
      letterSpacing: 1.0,
      color: CHROME.inkMuted,
      align: 'RIGHT',
    }),
    text(pIdx, 'Sheet Title', title, x, y + 26, w, 42, {
      fontFamily: 'Inter',
      fontWeight: 700,
      fontSize: 34,
      lineHeightPx: 40,
      letterSpacing: -0.6,
      color: CHROME.ink,
    }),
    text(pIdx, 'Sheet Subtitle', subtitle, x, y + 74, w - 120, 24, {
      fontFamily: 'Inter',
      fontWeight: 400,
      fontSize: 14,
      lineHeightPx: 22,
      color: CHROME.inkSecondary,
    }),
    rect(pIdx, 'Header Rule', x, y + 112, w, 1, { fill: CHROME.divider }),
  ]

  const sectionLabel = (pIdx: number, x: number, y: number, label: string, note?: string): JsonObj[] => {
    const out = [
      text(pIdx, `Section ${label}`, label.toUpperCase(), x, y, 540, 16, {
        fontFamily: 'Inter',
        fontWeight: 700,
        fontSize: 11,
        letterSpacing: 1.4,
        color: CHROME.inkMuted,
      }),
    ]
    if (note) {
      out.push(
        text(pIdx, `Note ${label}`, note, x, y + 20, 960, 20, {
          fontFamily: 'Inter',
          fontWeight: 400,
          fontSize: 13,
          color: CHROME.inkSecondary,
        }),
      )
    }
    return out
  }

  const elevEffect = (level: number): JsonObj[] => {
    const e = spec.elevation.find((x) => x.level === level)
    if (!e || e.level === 0) return []
    return [
      {
        type: 'DROP_SHADOW',
        visible: true,
        color: { r: 0, g: 0, b: 0, a: e.alpha },
        offset: { x: 0, y: e.y },
        radius: e.blur,
        spread: e.spread,
      },
    ]
  }

  // ============================================================================
  // PAGE 00 · COVER & OVERVIEW
  // ============================================================================
  const p0Kids: JsonObj[] = []
  {
    const pIdx = 1
    const W = 1600
    const H = 1170
    const pad = 64
    const innerW = W - pad * 2

    const coverKids: JsonObj[] = []
    // Brand Hero Banner (top 380px inside cover sheet — always anchored to signature Primary / On-Primary)
    const bannerBg = roleHex('primary', 'light')
    const bannerInk = roleHex('on-primary', 'light')
    coverKids.push(
      frame(pIdx, 'Brand Hero Banner', pad, pad, innerW, 380, {
        fill: bannerBg,
        fillVar: sysColorVarId('primary'),
        radius: 20,
        clipsContent: true,
        children: [
          ...(spec.heroImageKey
            ? [
                rect(pIdx, 'Hero Visual', pad + innerW - 560, pad, 560, 380, { imageRef: spec.heroImageKey }),
                rect(pIdx, 'Hero Scrim', pad + innerW - 560, pad, 560, 380, { fill: bannerBg, fillOpacity: 0.25 }),
              ]
            : []),
          rect(pIdx, 'M3 Pill', pad + 44, pad + 40, 210, 28, {
            fill: bannerInk,
            fillOpacity: 0.14,
            radius: 999,
          }),
          text(pIdx, 'M3 Pill Label', `DESIGN SYSTEM  ·  VERSION ${version}`, pad + 58, pad + 47, 190, 16, {
            fontFamily: 'Inter',
            fontWeight: 700,
            fontSize: 10,
            letterSpacing: 1.2,
            color: bannerInk,
          }),
          text(pIdx, 'Brand Display Title', spec.brandName, pad + 44, pad + 94, innerW - 620, 96, {
            fontFamily: spec.fonts.display.family,
            fontStyle: spec.fonts.display.style,
            fontWeight: 700,
            fontSize: 64,
            lineHeightPx: 72,
            letterSpacing: -1.2,
            color: bannerInk,
          }),
          text(pIdx, 'Vibe Subtitle', `${spec.sourceVibeName}  —  ${spec.oneLiner || spec.mood}`, pad + 44, pad + 188, innerW - 640, 52, {
            fontFamily: spec.fonts.body.family,
            fontStyle: spec.fonts.body.style,
            fontWeight: 400,
            fontSize: 18,
            lineHeightPx: 26,
            color: bannerInk,
            opacity: 0.88,
          }),
          text(
            pIdx,
            'Meta Footer',
            `Material 3 · 3-Tier Tokens (Ref → Sys → Comp)  ·  Promoted from ${spec.sourcePage}  ·  CSS: tokens.css`,
            pad + 44,
            pad + 324,
            innerW - 640,
            20,
            {
              fontFamily: 'Inter',
              fontWeight: 500,
              fontSize: 12,
              color: bannerInk,
              opacity: 0.72,
            },
          ),
        ],
      }),
    )

    // Middle row: Seed Palette Strip + Type Pairing Card + System Stats Card
    const midY = pad + 412
    // The brand's colors by the role they play — a role that collapsed onto another shows once
    const seedEntries: { label: string; hex: string; name: string }[] = []
    for (const [label, role] of [['Primary', 'primary'], ['Secondary', 'secondary'], ['Tertiary', 'tertiary'], ['Surface', 'surface'], ['Ink', 'on-surface']] as const) {
      const ref = spec.refColors.find((r) => r.id === roleByName.get(role)?.lightToneRef)
      if (!ref) continue
      const prev = seedEntries.find((e) => e.hex === ref.hex)
      if (prev) prev.label += ` · ${label}`
      else seedEntries.push({ label, hex: ref.hex, name: ref.name })
    }
    const swW = 104
    const swGap = 12
    coverKids.push(
      frame(pIdx, 'Seed Colors Card', pad, midY, 612, 184, {
        fill: CHROME.subtleBg,
        stroke: CHROME.sheetBorder,
        radius: 16,
        children: [
          text(pIdx, 'Label', `BRAND COLORS  ·  ${spec.refColors.filter((r) => r.origin === 'defined').length} DEFINED`, pad + 24, midY + 20, 300, 16, {
            fontWeight: 700,
            fontSize: 10,
            letterSpacing: 1.4,
            color: CHROME.inkMuted,
          }),
          ...seedEntries.flatMap((s, i) => {
            const sx = pad + 24 + i * (swW + swGap)
            const sy = midY + 48
            const ink = isLightHex(s.hex) ? '#121318' : '#FFFFFF'
            return [
              rect(pIdx, `Seed ${s.label}`, sx, sy, swW, 74, { fill: s.hex, radius: 10, stroke: CHROME.sheetBorder }),
              text(pIdx, `Seed Hex ${s.label}`, s.hex, sx + 10, sy + 50, swW - 16, 16, {
                fontWeight: 700,
                fontSize: 10,
                color: ink,
              }),
              text(pIdx, `Seed Role ${s.label}`, s.label.slice(0, 16), sx, sy + 82, swW, 16, {
                fontWeight: 600,
                fontSize: 11,
                color: CHROME.ink,
              }),
              text(pIdx, `Seed Name ${s.label}`, s.name.slice(0, 14), sx, sy + 98, swW, 14, {
                fontSize: 10,
                color: CHROME.inkMuted,
              }),
            ]
          }),
        ],
      }),
    )

    // Typography Pairing Card
    const typeCardX = pad + 636
    coverKids.push(
      frame(pIdx, 'Typography Pairing Card', typeCardX, midY, 444, 184, {
        fill: CHROME.subtleBg,
        stroke: CHROME.sheetBorder,
        radius: 16,
        children: [
          text(pIdx, 'Label', 'TYPOGRAPHY PAIRING', typeCardX + 24, midY + 20, 260, 16, {
            fontWeight: 700,
            fontSize: 10,
            letterSpacing: 1.4,
            color: CHROME.inkMuted,
          }),
          text(pIdx, 'Display Aa', 'Aa', typeCardX + 24, midY + 46, 84, 72, {
            fontFamily: spec.fonts.display.family,
            fontStyle: spec.fonts.display.style,
            fontWeight: 700,
            fontSize: 56,
            lineHeightPx: 62,
            color: roleHex('primary'),
            colorVar: sysColorVarId('primary'),
          }),
          text(pIdx, 'Display Name', spec.fonts.display.family, typeCardX + 118, midY + 54, 300, 26, {
            fontFamily: spec.fonts.display.family,
            fontStyle: spec.fonts.display.style,
            fontWeight: 700,
            fontSize: 20,
            color: CHROME.ink,
          }),
          text(pIdx, 'Display Role', 'Display & Headline · M3 Type Scale', typeCardX + 118, midY + 84, 300, 18, {
            fontSize: 11,
            color: CHROME.inkMuted,
          }),
          rect(pIdx, 'Divider', typeCardX + 24, midY + 122, 396, 1, { fill: CHROME.divider }),
          text(pIdx, 'Body Pair', `Body: ${spec.fonts.body.family}   ·   Mono: ${spec.fonts.mono.family}`, typeCardX + 24, midY + 138, 396, 20, {
            fontWeight: 500,
            fontSize: 12,
            color: CHROME.inkSecondary,
          }),
        ],
      }),
    )

    // System Inventory Card
    const invX = pad + 1104
    const invW = innerW - 1104
    coverKids.push(
      frame(pIdx, 'System Inventory Card', invX, midY, invW, 184, {
        fill: CHROME.subtleBg,
        stroke: CHROME.sheetBorder,
        radius: 16,
        children: [
          text(pIdx, 'Label', 'SYSTEM INVENTORY', invX + 24, midY + 20, 260, 16, {
            fontWeight: 700,
            fontSize: 10,
            letterSpacing: 1.4,
            color: CHROME.inkMuted,
          }),
          text(pIdx, 'Vars Count', `${Object.keys(variables).length}`, invX + 24, midY + 52, 120, 36, {
            fontWeight: 700,
            fontSize: 32,
            color: CHROME.ink,
          }),
          text(pIdx, 'Vars Label', 'Variables (5 collections)', invX + 24, midY + 90, 150, 16, {
            fontSize: 11,
            color: CHROME.inkMuted,
          }),
          text(pIdx, 'Styles Count', `${Object.keys(stylesMeta).length}`, invX + 196, midY + 52, 120, 36, {
            fontWeight: 700,
            fontSize: 32,
            color: CHROME.ink,
          }),
          text(pIdx, 'Styles Label', 'Text & Effect Styles', invX + 196, midY + 90, 160, 16, {
            fontSize: 11,
            color: CHROME.inkMuted,
          }),
          rect(pIdx, 'Divider', invX + 24, midY + 122, invW - 48, 1, { fill: CHROME.divider }),
          text(pIdx, 'Binding Note', 'Bound to tokens.css + DESIGN-SYSTEM.md', invX + 24, midY + 138, invW - 48, 20, {
            fontWeight: 600,
            fontSize: 11,
            color: roleHex('primary'),
            colorVar: sysColorVarId('primary'),
          }),
        ],
      }),
    )

    // Bottom row: 6-Page Directory (Material 3 Kit Table of Contents)
    const dirY = midY + 216
    coverKids.push(...sectionLabel(pIdx, pad, dirY, 'Library Pages — Material Design 3 Architecture'))
    const tocPages = [
      { num: '01', name: 'Color System', desc: 'The brand\'s defined colors (ref) and the M3 roles aliased onto them, Light & Dark, with live contrast.' },
      { num: '02', name: 'Typography', desc: 'Complete 5×3 M3 Type Scale bound to Text Styles & responsive modes.' },
      { num: '03', name: 'Shape, Space & Elevation', desc: 'Corner scale, 4px spacing ramp, 12/8/4 grids, levels 0–5, state layers.' },
      { num: '04', name: 'Brand & Imagery', desc: 'Wordmark on Light/Dark/Primary grounds + photography crops & scrims.' },
      { num: '05', name: 'Icons', desc: 'Icons the production pages draw + a functional base set, as components with icon tokens.' },
      { num: '06', name: 'Components', desc: 'Live Component Sets (Buttons, Cards, Chips, Inputs, Nav, Quote) × states.' },
      { num: '07', name: 'Sections & Patterns', desc: 'Full-width 1440px reusable page bands ready to compose new pages.' },
    ]
    const tocW = Math.floor((innerW - 20 * 2) / 3)
    tocPages.forEach((tp, idx) => {
      const col = idx % 3
      const row = Math.floor(idx / 3)
      const cx = pad + col * (tocW + 20)
      const cy = dirY + 34 + row * 124
      coverKids.push(
        frame(pIdx, `TOC ${tp.num} ${tp.name}`, cx, cy, tocW, 108, {
          fill: CHROME.sheetBg,
          stroke: CHROME.sheetBorder,
          radius: 14,
          children: [
            rect(pIdx, 'Num Badge', cx + 18, cy + 18, 34, 24, {
              fill: roleHex('primary-container'),
              fillVar: sysColorVarId('primary-container'),
              radius: 6,
            }),
            text(pIdx, 'Num', tp.num, cx + 18, cy + 23, 34, 16, {
              fontWeight: 700,
              fontSize: 11,
              color: roleHex('on-primary-container'),
              colorVar: sysColorVarId('on-primary-container'),
              align: 'CENTER',
            }),
            text(pIdx, 'Page Name', tp.name, cx + 62, cy + 20, tocW - 80, 22, {
              fontWeight: 700,
              fontSize: 15,
              color: CHROME.ink,
            }),
            text(pIdx, 'Page Desc', tp.desc, cx + 18, cy + 54, tocW - 36, 40, {
              fontSize: 12,
              lineHeightPx: 18,
              color: CHROME.inkSecondary,
            }),
          ],
        }),
      )
    })

    p0Kids.push(
      frame(pIdx, '00 · Design System Cover', 0, 0, W, H, {
        fill: CHROME.sheetBg,
        stroke: CHROME.sheetBorder,
        radius: 24,
        clipsContent: true,
        children: coverKids,
      }),
    )
  }

  // ============================================================================
  // PAGE 01 · COLOR SYSTEM (M3 Seeds + 13-Step Tonal Ramps + Light/Dark Role Matrix)
  // ============================================================================
  const p1Kids: JsonObj[] = []
  {
    const pIdx = 2
    const W = 1600
    const pad = 64
    const innerW = W - pad * 2
    const kids: JsonObj[] = [
      ...sheetHeader(
        pIdx,
        pad,
        pad,
        innerW,
        '01 · COLOR SYSTEM',
        'Color System',
        'Material 3 token tiers: the brand\'s defined colors (ref) → paired, contrast-checked roles (sys) that alias them in Light & Dark → component tokens (comp).',
      ),
    ]

    // Band 1: Reference colors — the brand's own palette, nothing generated
    let curY = pad + 140
    const defined = spec.refColors.filter((r) => r.origin === 'defined')
    const added = spec.refColors.filter((r) => r.origin === 'added')
    kids.push(
      ...sectionLabel(
        pIdx,
        pad,
        curY,
        `Tier 1 · Reference colors (ref/palette/*) — ${defined.length} defined${added.length ? ` + ${added.length} added` : ''}`,
        'Only the colors the brand defines and its pages use. Every system role below is an alias onto one of these — change a swatch and every role that points at it follows.',
      ),
    )
    curY += 56
    const cols = 6
    const gapX = 16
    const swW = Math.floor((innerW - gapX * (cols - 1)) / cols)
    const swH = 112
    const usedBy = (id: string) =>
      spec.roles.filter((r) => r.lightToneRef === id || r.darkToneRef === id).map((r) => r.role)
    spec.refColors.forEach((r, i) => {
      const col = i % cols
      const row = Math.floor(i / cols)
      const sx = pad + col * (swW + gapX)
      const sy = curY + row * (swH + 92)
      const onCol = isLightHex(r.hex) && r.alpha > 0.5 ? '#121318' : r.alpha <= 0.5 ? '#121318' : '#FFFFFF'
      const roleList = usedBy(r.id)
      kids.push(
        rect(pIdx, `palette/${r.id}`, sx, sy, swW, swH, {
          fill: r.hex,
          fillOpacity: r.alpha,
          fillVar: refVarId(r.id),
          radius: 12,
          stroke: CHROME.sheetBorder,
        }),
        text(pIdx, `Hex ${r.id}`, r.alpha < 0.99 ? `${r.hex} · ${Math.round(r.alpha * 100)}%` : r.hex, sx + 12, sy + swH - 28, swW - 24, 16, {
          fontWeight: 700,
          fontSize: 11,
          color: onCol,
        }),
        ...(r.origin === 'added'
          ? [
              rect(pIdx, `Added badge ${r.id}`, sx + 10, sy + 10, 58, 20, { fill: CHROME.badgeAmberBg, radius: 6 }),
              text(pIdx, `Added ${r.id}`, 'ADDED', sx + 10, sy + 14, 58, 14, { fontWeight: 700, fontSize: 9, letterSpacing: 1, color: CHROME.badgeAmberInk, align: 'CENTER' }),
            ]
          : []),
        text(pIdx, `Name ${r.id}`, r.name, sx, sy + swH + 8, swW, 18, { fontWeight: 700, fontSize: 13, color: CHROME.ink }),
        text(pIdx, `Token ${r.id}`, `--md-ref-palette-${r.id}`, sx, sy + swH + 28, swW, 14, { fontSize: 10, color: CHROME.inkSecondary }),
        text(pIdx, `Source ${r.id}`, r.source.slice(0, 44), sx, sy + swH + 44, swW, 14, { fontSize: 9.5, color: CHROME.inkMuted }),
        text(pIdx, `Roles ${r.id}`, roleList.length ? `→ ${roleList.slice(0, 3).join(', ')}${roleList.length > 3 ? ` +${roleList.length - 3}` : ''}` : '→ no role (reference only)', sx, sy + swH + 60, swW, 14, {
          fontSize: 9.5,
          color: roleList.length ? CHROME.inkSecondary : CHROME.inkMuted,
        }),
      )
    })
    curY += Math.ceil(spec.refColors.length / cols) * (swH + 92) - 10

    // Band 2: M3 Signature Paired Semantic Role Grid — Light Mode & Dark Mode side-by-side!
    curY += 36
    kids.push(
      ...sectionLabel(
        pIdx,
        pad,
        curY,
        'Tier 2 · Semantic Color Roles — Light & Dark Modes (sys/color/*)',
        'Both columns bind the exact same sys/color/* variables with explicit Light vs. Dark variable modes and live WCAG 2.1 contrast checks.',
      ),
    )
    curY += 56

    const renderModeBoard = (mode: 'light' | 'dark', bx: number, by: number, bw: number): JsonObj => {
      const isDark = mode === 'dark'
      const boardBg = roleHex('surface', mode)
      const boardInk = roleHex('on-surface', mode)
      const boardMuted = roleHex('on-surface-variant', mode)
      const mKids: JsonObj[] = []
      const mPad = 24
      const mW = bw - mPad * 2

      mKids.push(
        text(pIdx, `${mode} Header`, isDark ? 'DARK MODE  ·  [data-theme="dark"]' : 'LIGHT MODE  ·  :root (default)', bx + mPad, by + 20, mW, 18, {
          fontWeight: 700,
          fontSize: 11,
          letterSpacing: 1.4,
          color: boardMuted,
          colorVar: sysColorVarId('on-surface-variant'),
        }),
      )

      // 4-column Accent Pairs (Primary / Secondary / Tertiary / Error) — stacked M3 blocks
      const accentGroups: { bg: string; fg: string; cBg: string; cFg: string; label: string }[] = [
        { bg: 'primary', fg: 'on-primary', cBg: 'primary-container', cFg: 'on-primary-container', label: 'Primary' },
        { bg: 'secondary', fg: 'on-secondary', cBg: 'secondary-container', cFg: 'on-secondary-container', label: 'Secondary' },
        { bg: 'tertiary', fg: 'on-tertiary', cBg: 'tertiary-container', cFg: 'on-tertiary-container', label: 'Tertiary' },
        { bg: 'error', fg: 'on-error', cBg: 'error-container', cFg: 'on-error-container', label: 'Error' },
      ]
      const colW = Math.floor((mW - 12 * 3) / 4)
      let my = by + 52
      accentGroups.forEach((g, idx) => {
        const cx = bx + mPad + idx * (colW + 12)
        const rMain = roleByName.get(g.bg)!
        const rCont = roleByName.get(g.cBg)!
        const mainHex = isDark ? rMain.darkHex : rMain.lightHex
        const onMainHex = roleHex(g.fg, mode)
        const contHex = isDark ? rCont.darkHex : rCont.lightHex
        const onContHex = roleHex(g.cFg, mode)
        const mainRatio = isDark ? rMain.darkContrast : rMain.lightContrast
        const mainBadge = isDark ? rMain.darkBadge : rMain.lightBadge
        const contRatio = isDark ? rCont.darkContrast : rCont.lightContrast
        const contBadge = isDark ? rCont.darkBadge : rCont.lightBadge

        // Main role block (height 94) + On-role strip (height 44)
        mKids.push(
          rect(pIdx, `${mode}/${g.bg}`, cx, my, colW, 94, { fill: mainHex, fillVar: sysColorVarId(g.bg), radius: 10 }),
          text(pIdx, `T ${g.bg}`, g.label, cx + 12, my + 12, colW - 24, 18, { fontWeight: 700, fontSize: 12, color: onMainHex, colorVar: sysColorVarId(g.fg) }),
          text(pIdx, `H ${g.bg}`, mainHex, cx + 12, my + 32, colW - 24, 14, { fontWeight: 500, fontSize: 10, color: onMainHex, colorVar: sysColorVarId(g.fg), opacity: 0.8 }),
          text(pIdx, `C ${g.bg}`, `${mainRatio}:1 ${mainBadge}`, cx + 12, my + 70, colW - 24, 14, { fontWeight: 700, fontSize: 10, color: onMainHex, colorVar: sysColorVarId(g.fg) }),
          rect(pIdx, `${mode}/${g.fg}`, cx, my + 98, colW, 42, { fill: onMainHex, fillVar: sysColorVarId(g.fg), radius: 8, stroke: roleHex('outline-variant', mode) }),
          text(pIdx, `T ${g.fg}`, `On ${g.label}`, cx + 12, my + 112, colW - 24, 16, { fontWeight: 600, fontSize: 10, color: mainHex, colorVar: sysColorVarId(g.bg) }),
        )

        // Container role block + On-container strip
        const cy2 = my + 150
        mKids.push(
          rect(pIdx, `${mode}/${g.cBg}`, cx, cy2, colW, 84, { fill: contHex, fillVar: sysColorVarId(g.cBg), radius: 10 }),
          text(pIdx, `T ${g.cBg}`, `${g.label} Container`, cx + 12, cy2 + 10, colW - 24, 16, { fontWeight: 700, fontSize: 11, color: onContHex, colorVar: sysColorVarId(g.cFg) }),
          text(pIdx, `H ${g.cBg}`, contHex, cx + 12, cy2 + 28, colW - 24, 14, { fontSize: 10, color: onContHex, colorVar: sysColorVarId(g.cFg), opacity: 0.8 }),
          text(pIdx, `C ${g.cBg}`, `${contRatio}:1 ${contBadge}`, cx + 12, cy2 + 60, colW - 24, 14, { fontWeight: 700, fontSize: 10, color: onContHex, colorVar: sysColorVarId(g.cFg) }),
          rect(pIdx, `${mode}/${g.cFg}`, cx, cy2 + 88, colW, 40, { fill: onContHex, fillVar: sysColorVarId(g.cFg), radius: 8 }),
          text(pIdx, `T ${g.cFg}`, `On ${g.label} Cont.`, cx + 12, cy2 + 101, colW - 24, 16, { fontWeight: 600, fontSize: 10, color: contHex, colorVar: sysColorVarId(g.cBg) }),
        )
      })

      // 5-Step Surface Container Ladder
      my += 296
      mKids.push(
        text(pIdx, `${mode} Surface Ladder Title`, 'SURFACE CONTAINER LADDER (LOWEST → HIGHEST)', bx + mPad, my, mW, 16, {
          fontWeight: 700,
          fontSize: 10,
          letterSpacing: 1.2,
          color: boardMuted,
          colorVar: sysColorVarId('on-surface-variant'),
        }),
      )
      my += 24
      const ladder = [
        { role: 'surface-container-lowest', label: 'Lowest' },
        { role: 'surface-container-low', label: 'Low' },
        { role: 'surface-container', label: 'Default' },
        { role: 'surface-container-high', label: 'High' },
        { role: 'surface-container-highest', label: 'Highest' },
      ]
      const lW = Math.floor((mW - 8 * 4) / 5)
      ladder.forEach((item, idx) => {
        const lx = bx + mPad + idx * (lW + 8)
        const hx = roleHex(item.role, mode)
        mKids.push(
          rect(pIdx, `${mode}/${item.role}`, lx, my, lW, 74, {
            fill: hx,
            fillVar: sysColorVarId(item.role),
            stroke: roleHex('outline-variant', mode),
            strokeVar: sysColorVarId('outline-variant'),
            radius: 10,
          }),
          text(pIdx, `L ${item.label}`, item.label, lx + 10, my + 12, lW - 20, 16, { fontWeight: 700, fontSize: 11, color: boardInk, colorVar: sysColorVarId('on-surface') }),
          text(pIdx, `H ${item.label}`, hx, lx + 10, my + 48, lW - 20, 14, { fontSize: 9.5, color: boardMuted, colorVar: sysColorVarId('on-surface-variant') }),
        )
      })

      // Text, Outline & Inverse strip
      my += 92
      const bottomRoles = [
        { role: 'on-surface', label: 'On Surface', fg: 'surface' },
        { role: 'on-surface-variant', label: 'On Surf. Var', fg: 'surface' },
        { role: 'outline', label: 'Outline', fg: 'surface' },
        { role: 'outline-variant', label: 'Outline Var', fg: 'on-surface' },
        { role: 'inverse-surface', label: 'Inverse Surf', fg: 'inverse-on-surface' },
      ]
      bottomRoles.forEach((item, idx) => {
        const lx = bx + mPad + idx * (lW + 8)
        const hx = roleHex(item.role, mode)
        const fg = roleHex(item.fg, mode)
        mKids.push(
          rect(pIdx, `${mode}/${item.role}`, lx, my, lW, 56, { fill: hx, fillVar: sysColorVarId(item.role), radius: 8 }),
          text(pIdx, `L ${item.label}`, item.label, lx + 10, my + 10, lW - 20, 14, { fontWeight: 700, fontSize: 10, color: fg }),
          text(pIdx, `H ${item.label}`, hx, lx + 10, my + 32, lW - 20, 12, { fontSize: 9, color: fg, opacity: 0.8 }),
        )
      })

      return frame(pIdx, isDark ? 'Semantic Roles · Dark Mode' : 'Semantic Roles · Light Mode', bx, by, bw, 540, {
        fill: boardBg,
        fillVar: sysColorVarId('surface'),
        stroke: roleHex('outline-variant', mode),
        strokeVar: sysColorVarId('outline-variant'),
        radius: 18,
        explicitModes: { [COL_SYS_COLOR]: isDark ? MODE_DARK : MODE_LIGHT },
        children: mKids,
      })
    }

    const modeW = Math.floor((innerW - 24) / 2)
    kids.push(renderModeBoard('light', pad, curY, modeW))
    kids.push(renderModeBoard('dark', pad + modeW + 24, curY, modeW))

    const totalH = curY + 540 + pad
    p1Kids.push(
      frame(pIdx, '01 · Color System Sheet', 0, 0, W, totalH, {
        fill: CHROME.sheetBg,
        stroke: CHROME.sheetBorder,
        radius: 24,
        children: kids,
      }),
    )
  }

  // ============================================================================
  // PAGE 02 · TYPOGRAPHY (Font Specimens + M3 5 × 3 Type Scale bound to Text Styles)
  // ============================================================================
  const p2Kids: JsonObj[] = []
  {
    const pIdx = 3
    const W = 1600
    const pad = 64
    const innerW = W - pad * 2
    const kids: JsonObj[] = [
      ...sheetHeader(
        pIdx,
        pad,
        pad,
        innerW,
        '02 · TYPOGRAPHY',
        'Typography & Type Scale',
        'Material 3 five-group type scale (Display, Headline, Title, Body, Label × L/M/S). Each specimen is linked to a live FigCraft Text Style.',
      ),
    ]

    let curY = pad + 140
    const famCards = [
      { role: 'DISPLAY & HEADLINE', family: spec.fonts.display.family, style: spec.fonts.display.style, css: '--md-ref-typeface-display', glyph: 'Aa', note: 'Editorial authority, hero headlines, pull quotes' },
      { role: 'BODY & UI', family: spec.fonts.body.family, style: spec.fonts.body.style, css: '--md-ref-typeface-body', glyph: 'Aa', note: 'Long-form reading, navigation, descriptions, controls' },
      { role: 'MONO & TECHNICAL', family: spec.fonts.mono.family, style: spec.fonts.mono.style, css: '--md-ref-typeface-mono', glyph: '01', note: 'Eyebrows, token tables, specs, prices, badges' },
    ]
    const fW = Math.floor((innerW - 20 * 2) / 3)
    famCards.forEach((fc, idx) => {
      const fx = pad + idx * (fW + 20)
      kids.push(
        frame(pIdx, `Font Card ${fc.role}`, fx, curY, fW, 152, {
          fill: CHROME.subtleBg,
          stroke: CHROME.sheetBorder,
          radius: 16,
          children: [
            text(pIdx, 'Role', fc.role, fx + 22, curY + 18, fW - 44, 14, { fontWeight: 700, fontSize: 10, letterSpacing: 1.4, color: CHROME.inkMuted }),
            text(pIdx, 'Glyph', fc.glyph, fx + 22, curY + 42, 92, 68, {
              fontFamily: fc.family,
              fontStyle: fc.style,
              fontWeight: 700,
              fontSize: 52,
              lineHeightPx: 58,
              color: roleHex('primary'),
              colorVar: sysColorVarId('primary'),
            }),
            text(pIdx, 'Family', fc.family, fx + 120, curY + 48, fW - 140, 26, {
              fontFamily: fc.family,
              fontStyle: fc.style,
              fontWeight: 700,
              fontSize: 20,
              color: CHROME.ink,
            }),
            text(pIdx, 'Note', fc.note, fx + 120, curY + 78, fW - 140, 32, { fontSize: 11.5, lineHeightPx: 16, color: CHROME.inkSecondary }),
            text(pIdx, 'CSS Var', fc.css, fx + 22, curY + 122, fW - 44, 16, { fontWeight: 600, fontSize: 10.5, color: CHROME.inkMuted }),
          ],
        }),
      )
    })

    curY += 186
    kids.push(...sectionLabel(pIdx, pad, curY, 'M3 5 × 3 Type Scale (Desktop 1440 → Tablet 768 → Mobile 390)'))
    curY += 34

    // Table column header
    kids.push(
      rect(pIdx, 'Table Head Bg', pad, curY, innerW, 34, { fill: CHROME.subtleBg, radius: 8 }),
      text(pIdx, 'Col Role', 'ROLE / STYLE', pad + 16, curY + 10, 200, 14, { fontWeight: 700, fontSize: 10, letterSpacing: 1.2, color: CHROME.inkMuted }),
      text(pIdx, 'Col Spec', '1440 → 768 → 390  ·  WEIGHT / LH', pad + 240, curY + 10, 320, 14, { fontWeight: 700, fontSize: 10, letterSpacing: 1.2, color: CHROME.inkMuted }),
      text(pIdx, 'Col Live', 'LIVE SPECIMEN (BOUND TO TEXT STYLE)', pad + 580, curY + 10, 600, 14, { fontWeight: 700, fontSize: 10, letterSpacing: 1.2, color: CHROME.inkMuted }),
    )
    curY += 42

    const specColX = pad + 580
    const specColW = innerW - 596
    const fitOneLine = (s: string, maxChars: number) => {
      const clean = s.replace(/\s+/g, ' ').trim()
      if (clean.length <= maxChars) return clean
      const cut = clean.slice(0, Math.max(8, maxChars - 1))
      const lastSpace = cut.lastIndexOf(' ')
      return (lastSpace > maxChars * 0.55 ? cut.slice(0, lastSpace) : cut).trim() + '…'
    }

    for (const t of spec.typeScale) {
      // Conservative character width estimate (serif/sans + bold/uppercase safety margin)
      const charW = t.sizeDesktop * (t.uppercase ? 0.68 : t.fontWeight >= 700 ? 0.58 : 0.54)
      const charsPerLine = Math.max(12, Math.floor(specColW / Math.max(6, charW)))
      // Keep large Display specimens to one crisp line so the scale table stays scannable;
      // smaller roles may wrap cleanly with dynamically expanded row height.
      const displaySample = t.sizeDesktop >= 36 ? fitOneLine(t.sample, Math.max(16, charsPerLine - 2)) : t.sample
      const estLines = Math.max(1, Math.ceil(displaySample.length / Math.max(10, charsPerLine - 2)))
      const textBoxH = Math.round(estLines * t.lineHeightDesktop + 8)
      const rH = Math.max(66, textBoxH + 28)
      kids.push(
        rect(pIdx, `Row Divider ${t.id}`, pad, curY + rH - 1, innerW, 1, { fill: CHROME.divider }),
        text(pIdx, `Role ${t.id}`, t.name, pad + 16, curY + 14, 210, 18, { fontWeight: 700, fontSize: 13, color: CHROME.ink }),
        text(pIdx, `Token ${t.id}`, `--md-sys-typescale-${t.cssPrefix}`, pad + 16, curY + 34, 215, 14, { fontSize: 10, color: CHROME.inkMuted }),
        text(
          pIdx,
          `Metrics ${t.id}`,
          `${t.sizeDesktop} / ${t.sizeTablet} / ${t.sizeMobile} px  ·  w${t.fontWeight}  ·  lh ${t.lineHeightDesktop}px`,
          pad + 240,
          curY + 14,
          320,
          18,
          { fontWeight: 600, fontSize: 11.5, color: CHROME.inkSecondary },
        ),
        text(pIdx, `Clamp ${t.id}`, `${t.fontFamily}  ·  ${t.clampCss}`, pad + 240, curY + 34, 320, 14, { fontSize: 10, color: CHROME.inkMuted }),
        text(pIdx, `Specimen ${t.name}`, displaySample, specColX, curY + Math.max(12, Math.round((rH - textBoxH) / 2)), specColW, textBoxH, {
          fontFamily: t.fontFamily,
          fontStyle: t.fontStyle,
          fontWeight: t.fontWeight,
          fontSize: t.sizeDesktop,
          lineHeightPx: t.lineHeightDesktop,
          letterSpacing: t.letterSpacing,
          uppercase: t.uppercase,
          color: CHROME.ink,
          textStyleId: `S:text:${t.id}`,
        }),
      )
      curY += rH
    }

    p2Kids.push(
      frame(pIdx, '02 · Typography Sheet', 0, 0, W, curY + pad, {
        fill: CHROME.sheetBg,
        stroke: CHROME.sheetBorder,
        radius: 24,
        children: kids,
      }),
    )
  }

  // ============================================================================
  // PAGE 03 · SHAPE, SPACE, GRID, ELEVATION & MOTION
  // ============================================================================
  const p3Kids: JsonObj[] = []
  {
    const pIdx = 4
    const W = 1600
    const pad = 64
    const innerW = W - pad * 2
    const kids: JsonObj[] = [
      ...sheetHeader(
        pIdx,
        pad,
        pad,
        innerW,
        '03 · SHAPE, SPACE & ELEVATION',
        'Shape, Spacing, Grid & Elevation',
        'Structural geometry tokens: M3 corner radius scale, 4px spatial rhythm, responsive column grids, elevation levels 0–5, and state layers.',
      ),
    ]

    // Band 1: Shape Scale
    let curY = pad + 140
    kids.push(...sectionLabel(pIdx, pad, curY, 'Shape Scale (sys/shape/*)'))
    curY += 32
    const shapeW = Math.floor((innerW - 16 * 6) / 7)
    shapeEntries.forEach(([k, label, px], idx) => {
      const sx = pad + idx * (shapeW + 16)
      const isDom = Math.abs(px - spec.shape.dominantRadius) <= 3
      kids.push(
        frame(pIdx, `Shape ${label}`, sx, curY, shapeW, 134, {
          fill: CHROME.subtleBg,
          stroke: isDom ? roleHex('primary') : CHROME.sheetBorder,
          strokeWeight: isDom ? 2 : 1,
          radius: 14,
          children: [
            rect(pIdx, `Box ${label}`, sx + Math.round((shapeW - 64) / 2), curY + 18, 64, 56, {
              fill: roleHex('primary-container'),
              fillVar: sysColorVarId('primary-container'),
              stroke: roleHex('primary'),
              strokeVar: sysColorVarId('primary'),
              strokeWeight: 1.5,
              radius: Math.min(px, 28),
              radiusVar: `V:sys:shape:${k}`,
            }),
            text(pIdx, `Label ${label}`, label.replace('-', ' '), sx + 8, curY + 86, shapeW - 16, 16, { fontWeight: 700, fontSize: 11.5, color: CHROME.ink, align: 'CENTER' }),
            text(pIdx, `Px ${label}`, `${px} px${isDom ? ' · active' : ''}`, sx + 8, curY + 104, shapeW - 16, 14, { fontSize: 10.5, color: isDom ? roleHex('primary') : CHROME.inkMuted, align: 'CENTER' }),
          ],
        }),
      )
    })

    // Band 2: Spacing Scale (Left half) + Responsive Grids (Right half)
    curY += 172
    const halfW = Math.floor((innerW - 28) / 2)
    kids.push(...sectionLabel(pIdx, pad, curY, `Spacing Scale (${spec.spacing.unit}px Base Grid · sys/space/*)`))
    kids.push(...sectionLabel(pIdx, pad + halfW + 28, curY, 'Responsive Layout Grids (1440 / 768 / 390)'))
    curY += 32

    const spKids: JsonObj[] = []
    spec.spacing.scale.forEach((s, idx) => {
      const sy = curY + 20 + idx * 32
      spKids.push(
        text(pIdx, `Sp Name ${s.token}`, `${s.token}`, pad + 20, sy + 2, 56, 16, { fontWeight: 700, fontSize: 11.5, color: CHROME.ink }),
        text(pIdx, `Sp Px ${s.token}`, `${s.px}px`, pad + 80, sy + 2, 52, 16, { fontSize: 11, color: CHROME.inkMuted }),
        rect(pIdx, `Sp Bar ${s.token}`, pad + 144, sy + 3, Math.min(s.px * 4, halfW - 180), 16, {
          fill: roleHex('primary'),
          fillVar: sysColorVarId('primary'),
          fillOpacity: 0.85,
          radius: 4,
        }),
      )
    })
    kids.push(frame(pIdx, 'Spacing Card', pad, curY, halfW, 324, { fill: CHROME.subtleBg, stroke: CHROME.sheetBorder, radius: 16, children: spKids }))

    const gridX = pad + halfW + 28
    const bpSpecs = [
      { label: 'Desktop 1440 px', cols: 12, gutter: spec.spacing.gutterDesktop, margin: spec.spacing.marginDesktop, note: `Max ${spec.spacing.containerMax}px` },
      { label: 'Tablet 768 px', cols: 8, gutter: spec.spacing.gutterTablet, margin: spec.spacing.marginTablet, note: 'Fluid' },
      { label: 'Mobile 390 px', cols: 4, gutter: spec.spacing.gutterMobile, margin: spec.spacing.marginMobile, note: 'Single/2-col' },
    ]
    const gKids: JsonObj[] = []
    bpSpecs.forEach((bp, idx) => {
      const gy = curY + 20 + idx * 100
      const boxW = halfW - 40
      const colSpan = Math.floor((boxW - (bp.cols - 1) * 6) / bp.cols)
      gKids.push(
        text(pIdx, `BP ${bp.label}`, `${bp.label}  —  ${bp.cols} columns · ${bp.gutter}px gutter · ${bp.margin}px margin · ${bp.note}`, gridX + 20, gy, boxW, 16, {
          fontWeight: 600,
          fontSize: 11.5,
          color: CHROME.ink,
        }),
      )
      for (let c = 0; c < bp.cols; c++) {
        gKids.push(
          rect(pIdx, `Col ${bp.cols}-${c}`, gridX + 20 + c * (colSpan + 6), gy + 24, colSpan, 52, {
            fill: roleHex('primary'),
            fillVar: sysColorVarId('primary'),
            fillOpacity: 0.16,
            radius: 4,
          }),
        )
      }
    })
    kids.push(frame(pIdx, 'Grids Card', gridX, curY, halfW, 324, { fill: CHROME.subtleBg, stroke: CHROME.sheetBorder, radius: 16, children: gKids }))

    // Band 3: Elevation Levels 0–5 (linked to Effect Styles)
    curY += 360
    kids.push(...sectionLabel(pIdx, pad, curY, 'Elevation Levels 0 – 5 (Effect Styles + Tonal Surface Shift)'))
    curY += 34
    const elW = Math.floor((innerW - 20 * 5) / 6)
    spec.elevation.forEach((el, idx) => {
      const ex = pad + idx * (elW + 20)
      kids.push(
        frame(pIdx, `Elevation ${el.level}`, ex, curY, elW, 132, {
          fill: roleHex(idx <= 1 ? 'surface-container-lowest' : idx <= 3 ? 'surface-container-low' : 'surface-container'),
          stroke: el.level === 0 ? CHROME.sheetBorder : undefined,
          radius: 16,
          effects: elevEffect(el.level),
          effectStyleId: el.level > 0 ? `S:effect:elev-${el.level}` : undefined,
          children: [
            text(pIdx, `El Title ${el.level}`, `Level ${el.level}`, ex + 18, curY + 20, elW - 36, 20, { fontWeight: 700, fontSize: 14, color: CHROME.ink }),
            text(pIdx, `El Name ${el.level}`, el.name, ex + 18, curY + 42, elW - 36, 16, { fontSize: 11.5, color: CHROME.inkSecondary }),
            text(
              pIdx,
              `El Spec ${el.level}`,
              el.level === 0 ? 'Flat · no shadow' : `y:${el.y} blur:${el.blur} a:${el.alpha}`,
              ex + 18,
              curY + 94,
              elW - 36,
              16,
              { fontSize: 10, color: CHROME.inkMuted },
            ),
          ],
        }),
      )
    })

    // Band 4: State Layers & Motion Tokens
    curY += 172
    kids.push(...sectionLabel(pIdx, pad, curY, 'State Layers & Motion Posture'))
    curY += 32
    const states = [
      { name: 'Enabled', pct: '0%', op: 0 },
      { name: 'Hover', pct: '+8%', op: 0.08 },
      { name: 'Focus', pct: '+10%', op: 0.1 },
      { name: 'Pressed', pct: '+10%', op: 0.14 },
      { name: 'Disabled', pct: '38%', op: 0.38 },
    ]
    const stW = Math.floor((halfW - 12 * 4) / 5)
    states.forEach((st, idx) => {
      const sx = pad + idx * (stW + 12)
      kids.push(
        frame(pIdx, `State ${st.name}`, sx, curY, stW, 96, {
          fill: roleHex('surface-container-low'),
          stroke: CHROME.sheetBorder,
          radius: 12,
          children: [
            ...(st.op > 0
              ? [rect(pIdx, `Overlay ${st.name}`, sx, curY, stW, 96, { fill: roleHex('primary'), fillVar: sysColorVarId('primary'), fillOpacity: st.op, radius: 12 })]
              : []),
            text(pIdx, `St Name ${st.name}`, st.name, sx + 12, curY + 24, stW - 24, 18, { fontWeight: 700, fontSize: 12, color: CHROME.ink }),
            text(pIdx, `St Pct ${st.name}`, st.pct, sx + 12, curY + 48, stW - 24, 16, { fontSize: 11, color: CHROME.inkSecondary }),
          ],
        }),
      )
    })

    kids.push(
      frame(pIdx, 'Motion Card', gridX, curY, halfW, 96, {
        fill: CHROME.subtleBg,
        stroke: CHROME.sheetBorder,
        radius: 12,
        children: [
          text(pIdx, 'Motion Head', `MOTION POSTURE  ·  ${spec.motion.posture}`, gridX + 20, curY + 16, halfW - 40, 18, { fontWeight: 700, fontSize: 11, color: CHROME.ink }),
          text(
            pIdx,
            'Motion Easing',
            `Emphasized: ${spec.motion.easingEmphasized}  ·  Standard: ${spec.motion.easingStandard}`,
            gridX + 20,
            curY + 42,
            halfW - 40,
            16,
            { fontSize: 11, color: CHROME.inkSecondary },
          ),
          text(
            pIdx,
            'Motion Durations',
            `Short: ${spec.motion.durationShort}ms   ·   Medium: ${spec.motion.durationMedium}ms   ·   Long: ${spec.motion.durationLong}ms`,
            gridX + 20,
            curY + 64,
            halfW - 40,
            16,
            { fontWeight: 600, fontSize: 11, color: CHROME.inkMuted },
          ),
        ],
      }),
    )

    p3Kids.push(
      frame(pIdx, '03 · Shape Space Elevation Sheet', 0, 0, W, curY + 96 + pad, {
        fill: CHROME.sheetBg,
        stroke: CHROME.sheetBorder,
        radius: 24,
        children: kids,
      }),
    )
  }

  // ============================================================================
  // PAGE 04 · BRAND & IMAGERY
  // ============================================================================
  const p4Kids: JsonObj[] = []
  {
    const pIdx = 5
    const W = 1600
    const pad = 64
    const innerW = W - pad * 2
    const kids: JsonObj[] = [
      ...sheetHeader(
        pIdx,
        pad,
        pad,
        innerW,
        '04 · BRAND & IMAGERY',
        'Brand Lockups & Art Direction',
        'Wordmark contrast checks across Light, Dark, and Primary grounds, plus photography aspect-ratio and scrim rules.',
      ),
    ]

    let curY = pad + 140
    kids.push(...sectionLabel(pIdx, pad, curY, 'Brand Wordmark Across Grounds (Clear-Space & Contrast Check)'))
    curY += 34
    const groundCards = [
      { label: 'LIGHT SURFACE', bg: roleHex('surface', 'light'), fg: roleHex('on-surface', 'light'), sub: roleHex('primary', 'light'), bgVar: sysColorVarId('surface') },
      { label: 'DARK SURFACE', bg: roleHex('surface', 'dark'), fg: roleHex('on-surface', 'dark'), sub: roleHex('primary', 'dark'), bgVar: sysColorVarId('surface') },
      { label: 'PRIMARY BRAND', bg: roleHex('primary', 'light'), fg: roleHex('on-primary', 'light'), sub: roleHex('primary-container', 'light'), bgVar: sysColorVarId('primary') },
    ]
    const gcW = Math.floor((innerW - 20 * 2) / 3)
    groundCards.forEach((gc, idx) => {
      const gx = pad + idx * (gcW + 20)
      const ratio = contrastRatio(gc.bg, gc.fg)
      kids.push(
        frame(pIdx, `Ground ${gc.label}`, gx, curY, gcW, 200, {
          fill: gc.bg,
          stroke: CHROME.sheetBorder,
          radius: 16,
          children: [
            text(pIdx, 'Tag', `${gc.label}  ·  ${ratio}:1`, gx + 22, curY + 18, gcW - 44, 14, { fontWeight: 700, fontSize: 10, letterSpacing: 1.2, color: gc.fg, opacity: 0.7 }),
            rect(pIdx, 'Clear Space Guide', gx + 32, curY + 54, gcW - 64, 108, { fill: null, stroke: gc.fg, strokeWeight: 1, radius: 8 }),
            text(pIdx, 'Wordmark', spec.brandName, gx + 48, curY + 80, gcW - 96, 44, {
              fontFamily: spec.fonts.display.family,
              fontStyle: spec.fonts.display.style,
              fontWeight: 700,
              fontSize: 30,
              lineHeightPx: 36,
              color: gc.fg,
              align: 'CENTER',
            }),
            text(pIdx, 'Subline', spec.sourceVibeName.toUpperCase(), gx + 48, curY + 126, gcW - 96, 16, {
              fontWeight: 700,
              fontSize: 10,
              letterSpacing: 2,
              color: gc.sub,
              align: 'CENTER',
            }),
          ],
        }),
      )
    })

    // Band 2: Photography & Scrim Frames
    curY += 240
    kids.push(...sectionLabel(pIdx, pad, curY, 'Photography Aspect Ratios & Scrim Readability', spec.imagery.treatment))
    curY += 56
    const imgFrames = [
      { label: 'Hero · 16:9 + Bottom Scrim', w: 680, h: 382, img: spec.brandImageKeys[0]?.key || spec.heroImageKey, scrim: true },
      { label: 'Editorial Feature · 4:3', w: 410, h: 308, img: spec.brandImageKeys[1]?.key || spec.heroImageKey, scrim: false },
      { label: 'Card Thumbnail · 1:1', w: 308, h: 308, img: spec.brandImageKeys[2]?.key || spec.heroImageKey, scrim: false },
    ]
    let ix = pad
    for (const im of imgFrames) {
      kids.push(
        frame(pIdx, im.label, ix, curY, im.w, im.h, {
          fill: roleHex('surface-container'),
          stroke: CHROME.sheetBorder,
          radius: spec.shape.medium,
          clipsContent: true,
          children: [
            ...(im.img ? [rect(pIdx, 'Photo', ix, curY, im.w, im.h, { imageRef: im.img })] : []),
            ...(im.scrim
              ? [
                  rect(pIdx, 'Scrim', ix, curY + im.h - 150, im.w, 150, { fill: '#000000', fillOpacity: 0.62 }),
                  text(pIdx, 'Scrim Sample', spec.copySamples.heroHeadline.slice(0, 56), ix + 28, curY + im.h - 110, im.w - 56, 44, {
                    fontFamily: spec.fonts.display.family,
                    fontStyle: spec.fonts.display.style,
                    fontWeight: 700,
                    fontSize: 28,
                    lineHeightPx: 34,
                    color: '#FFFFFF',
                  }),
                  text(pIdx, 'Scrim Caption', `Scrim rule: ${spec.imagery.overlayScrim}`, ix + 28, curY + im.h - 46, im.w - 56, 18, {
                    fontSize: 11.5,
                    color: '#FFFFFF',
                    opacity: 0.85,
                  }),
                ]
              : []),
          ],
        }),
        text(pIdx, `Caption ${im.label}`, im.label, ix, curY + im.h + 12, im.w, 18, { fontWeight: 600, fontSize: 12, color: CHROME.inkSecondary }),
      )
      ix += im.w + 36
    }

    // Band 3: Session Photography & Local Brand Assets (4-col strip)
    let sheetBottom = curY + 440
    if (spec.brandImageKeys.length > 0) {
      let libY = curY + 436
      kids.push(...sectionLabel(pIdx, pad, libY, `Session Media Assets (${spec.brandImageKeys.length} embedded from session folder)`))
      libY += 36
      const cols = 4
      const gap = 20
      const thumbW = Math.floor((innerW - gap * (cols - 1)) / cols)
      const thumbH = 196
      spec.brandImageKeys.slice(0, 8).forEach((asset, idx) => {
        const col = idx % cols
        const row = Math.floor(idx / cols)
        const ax = pad + col * (thumbW + gap)
        const ay = libY + row * (thumbH + 46)
        kids.push(
          frame(pIdx, `Asset ${asset.label}`, ax, ay, thumbW, thumbH, {
            fill: roleHex('surface-container'),
            stroke: CHROME.sheetBorder,
            radius: spec.shape.small,
            clipsContent: true,
            children: [rect(pIdx, `Img ${asset.label}`, ax, ay, thumbW, thumbH, { imageRef: asset.key })],
          }),
          text(pIdx, `Label ${asset.label}`, asset.label.slice(0, 36), ax, ay + thumbH + 8, thumbW, 18, {
            fontWeight: 600,
            fontSize: 11.5,
            color: CHROME.inkSecondary,
          }),
        )
      })
      const rows = Math.ceil(Math.min(8, spec.brandImageKeys.length) / cols)
      sheetBottom = libY + rows * (thumbH + 46) + 12
    }

    p4Kids.push(
      frame(pIdx, '04 · Brand & Imagery Sheet', 0, 0, W, sheetBottom + pad, {
        fill: CHROME.sheetBg,
        stroke: CHROME.sheetBorder,
        radius: 24,
        children: kids,
      }),
    )
  }

  // ============================================================================
  // PAGE 05 · ICONS (page icons from the production site + functional base set)
  // Every icon is a COMPONENT of editable VECTORs whose stroke/fill binds icon/color.
  // ============================================================================
  const pIconsKids: JsonObj[] = []
  {
    const pIdx = 8
    const W = 1600
    const pad = 64
    const innerW = W - pad * 2
    const kids: JsonObj[] = [
      ...sheetHeader(
        pIdx,
        pad,
        pad,
        innerW,
        '05 · ICONS',
        'Icon Library',
        'The icons the production pages actually draw, then a functional base set. Every icon is a component; color = icon/color (→ on-surface-variant), size = icon/size (20 · 24 · 40 · 48).',
      ),
    ]
    const iconInk = roleHex('on-surface-variant')

    const iconVectors = (icon: M3Icon, x: number, y: number, size: number): JsonObj[] => {
      const scale = size / Math.max(icon.viewBox.w, icon.viewBox.h)
      const dx = -icon.viewBox.x * scale + (size - icon.viewBox.w * scale) / 2
      const dy = -icon.viewBox.y * scale + (size - icon.viewBox.h * scale) / 2
      return icon.paths.map((p, i) => {
        const node: JsonObj = {
          id: nextId(pIdx),
          name: `${icon.name} · ${p.mode} ${i + 1}`,
          type: 'VECTOR',
          visible: true,
          absoluteBoundingBox: { x, y, width: size, height: size },
          fillGeometry: [{ path: transformPath(p.d, scale, dx, dy), windingRule: 'NONZERO' }],
          fills: p.mode === 'fill' ? [solid(iconInk, 1, 'V:comp:icon:color')] : [],
          strokes: p.mode === 'stroke' ? [solid(iconInk, 1, 'V:comp:icon:color')] : [],
          strokeWeight: p.mode === 'stroke' ? Math.max(0.5, Math.round(p.strokeWidth * scale * 100) / 100) : 0,
          strokeCap: 'ROUND',
          strokeJoin: 'ROUND',
        }
        return node
      })
    }
    const iconComponent = (icon: M3Icon, x: number, y: number, size: number): JsonObj => {
      const node = frame(pIdx, `Icon / ${icon.set === 'page' ? 'Site' : 'Base'} / ${icon.name}`, x, y, size, size, {
        type: 'COMPONENT',
        fill: null,
        children: iconVectors(icon, x, y, size),
      })
      componentsMeta[node.id as string] = {
        key: node.id,
        name: `Icon / ${icon.set === 'page' ? 'Site' : 'Base'} / ${icon.name}`,
        description: icon.set === 'page' ? `Drawn on: ${(icon.foundOn || []).join(', ')}` : 'Functional base set (lucide, ISC)',
      }
      iconComponentCount++
      return node
    }

    // Band 1: icon tokens — one icon at every M3 size step
    let curY = pad + 140
    kids.push(...sectionLabel(pIdx, pad, curY, 'Icon tokens', 'icon/size-small 20 · size-medium 24 (default) · size-large 40 · size-extra-large 48 · icon/stroke-weight · icon/color → sys/color/on-surface-variant'))
    curY += 56
    const sample = spec.icons.find((i) => i.set === 'page') || spec.icons[0]
    if (sample) {
      let sx = pad
      for (const [label, px] of [['20', 20], ['24', 24], ['40', 40], ['48', 48]] as const) {
        kids.push(
          frame(pIdx, `Size ${label}`, sx, curY, 120, 104, {
            fill: CHROME.subtleBg,
            stroke: CHROME.sheetBorder,
            radius: 12,
            children: [
              ...iconVectors(sample, sx + 60 - px / 2, curY + 40 - px / 2, px),
              text(pIdx, `Size label ${label}`, `${label} px`, sx, curY + 78, 120, 14, { fontWeight: 600, fontSize: 11, color: CHROME.inkSecondary, align: 'CENTER' }),
            ],
          }),
        )
        sx += 136
      }
      curY += 136
    }

    // Bands 2 + 3: page icons, then base set — 10 per row, 24px components on a 48px cell
    const grid = (list: M3Icon[], title: string, note: string) => {
      if (!list.length) return
      kids.push(...sectionLabel(pIdx, pad, curY, title, note))
      curY += 56
      const cols = 10
      const cellW = Math.floor(innerW / cols)
      const cellH = 104
      list.forEach((icon, i) => {
        const cx = pad + (i % cols) * cellW
        const cy = curY + Math.floor(i / cols) * cellH
        kids.push(
          rect(pIdx, `Cell ${icon.name}`, cx, cy, cellW - 12, 72, { fill: CHROME.subtleBg, stroke: CHROME.sheetBorder, radius: 10 }),
          iconComponent(icon, cx + (cellW - 12) / 2 - 12, cy + 24, 24),
          text(pIdx, `Name ${icon.name}`, icon.name.slice(0, 22), cx, cy + 78, cellW - 12, 14, { fontSize: 10.5, color: CHROME.inkSecondary, align: 'CENTER' }),
        )
      })
      curY += Math.ceil(list.length / cols) * cellH + 24
    }
    const pageIcons = spec.icons.filter((i) => i.set === 'page')
    grid(
      pageIcons,
      `Drawn on the production pages (${pageIcons.length})`,
      pageIcons.length ? 'Found small (≤ 72 px) as inline <svg> or <img *.svg> on the pages this system was measured from.' : '',
    )
    if (!pageIcons.length) {
      kids.push(...sectionLabel(pIdx, pad, curY, 'Drawn on the production pages (0)', 'The pages draw no icons of their own — every icon below comes from the base set.'))
      curY += 64
    }
    grid(spec.icons.filter((i) => i.set === 'base'), `Functional base set (${spec.icons.filter((i) => i.set === 'base').length})`, 'Navigation, contact, booking and status jobs — lucide geometry (ISC), stroke 2 on a 24 grid.')

    pIconsKids.push(
      frame(pIdx, '05 · Icons Sheet', 0, 0, W, curY + pad, {
        fill: CHROME.sheetBg,
        stroke: CHROME.sheetBorder,
        radius: 24,
        children: kids,
      }),
    )
  }

  // ============================================================================
  // PAGE 06 · COMPONENTS (Real FigCraft COMPONENT_SETs × States + Anatomy + Instances)
  // ============================================================================
  const p5Kids: JsonObj[] = []
  let componentSetCount = 0
  let componentCount = 0
  {
    const pIdx = 6
    const W = 1600
    const pad = 64
    const innerW = W - pad * 2
    const kids: JsonObj[] = [
      ...sheetHeader(
        pIdx,
        pad,
        pad,
        innerW,
        '06 · COMPONENTS',
        'Component Library (Variant Matrices)',
        'Editable FigCraft Component Sets organized the Material 3 way: Variant rows × State columns, bound to semantic & component tokens.',
      ),
    ]

    const btnRadius = spec.shape.dominantRadius >= 20 ? spec.shape.full : spec.shape.dominantRadius <= 2 ? 0 : spec.shape.small
    const cardRadius = spec.shape.dominantRadius <= 2 ? spec.shape.extraSmall : spec.shape.medium

    // ── Component Set 1: Buttons (4 Styles × 5 States = 20 Variants!) ────────
    let curY = pad + 140
    kids.push(
      ...sectionLabel(
        pIdx,
        pad,
        curY,
        'Buttons  ·  Component Set (Style × State)',
        'Use Filled for the single primary CTA per section, Tonal for secondary emphasis, Outlined for medium emphasis, Text for inline actions.',
      ),
    )
    curY += 54

    const btnStyles = ['Filled', 'Tonal', 'Outlined', 'Text'] as const
    const btnStates = ['Enabled', 'Hover', 'Focused', 'Pressed', 'Disabled'] as const
    const btnSetX = pad
    const btnSetY = curY
    const btnSetW = 1040
    const btnSetH = 316
    const btnVariants: JsonObj[] = []
    const btnSetId = nextId(pIdx)
    componentSetCount++
    componentSetsMeta[btnSetId] = { key: btnSetId, name: 'Button', description: 'M3 Button component set (Style × State)' }
    let primaryFilledComponentId = ''

    btnStyles.forEach((st, rIdx) => {
      btnStates.forEach((state, cIdx) => {
        const bx = btnSetX + 24 + cIdx * 198
        const by = btnSetY + 24 + rIdx * 68
        const bw = 176
        const bh = 46
        const isDis = state === 'Disabled'
        const isFocus = state === 'Focused'
        const isHover = state === 'Hover'
        const isPress = state === 'Pressed'

        let fill: string | null = roleHex('primary')
        let fillVar: string | undefined = 'V:comp:btn:filled-bg'
        let fg = roleHex('on-primary')
        let fgVar: string | undefined = 'V:comp:btn:filled-fg'
        let stroke: string | undefined
        let strokeVar: string | undefined

        if (st === 'Tonal') {
          fill = roleHex('secondary-container')
          fillVar = 'V:comp:btn:tonal-bg'
          fg = roleHex('on-secondary-container')
          fgVar = 'V:comp:btn:tonal-fg'
        } else if (st === 'Outlined') {
          fill = null
          fillVar = undefined
          fg = roleHex('primary')
          fgVar = sysColorVarId('primary')
          stroke = roleHex('outline')
          strokeVar = sysColorVarId('outline')
        } else if (st === 'Text') {
          fill = null
          fillVar = undefined
          fg = roleHex('primary')
          fgVar = sysColorVarId('primary')
        }

        const comp = frame(pIdx, `Style=${st}, State=${state}`, bx, by, bw, bh, {
          type: 'COMPONENT',
          fill,
          fillVar,
          fillOpacity: isDis ? 0.32 : isHover ? 0.92 : isPress ? 0.84 : 1,
          stroke: isFocus ? roleHex('primary') : stroke,
          strokeVar: isFocus ? sysColorVarId('primary') : strokeVar,
          strokeWeight: isFocus ? 2 : stroke ? 1.25 : 0,
          radius: btnRadius,
          radiusVar: 'V:comp:btn:radius',
          effects: st === 'Filled' && isHover ? elevEffect(1) : [],
          children: [
            text(pIdx, 'Label', rIdx === 0 && cIdx === 0 ? spec.copySamples.primaryCta.slice(0, 18) : `${st} · ${state}`, bx + 12, by + 15, bw - 24, 18, {
              fontFamily: spec.fonts.body.family,
              fontWeight: 600,
              fontSize: 13,
              lineHeightPx: 18,
              color: fg,
              colorVar: fgVar,
              opacity: isDis ? 0.45 : 1,
              align: 'CENTER',
            }),
          ],
        })
        const cid = comp.id as string
        if (st === 'Filled' && state === 'Enabled') primaryFilledComponentId = cid
        componentCount++
        componentsMeta[cid] = { key: cid, name: `Style=${st}, State=${state}`, componentSetId: btnSetId, description: '' }
        btnVariants.push(comp)
      })
    })

    kids.push({
      id: btnSetId,
      name: 'Button',
      type: 'COMPONENT_SET',
      visible: true,
      absoluteBoundingBox: { x: btnSetX, y: btnSetY, width: btnSetW, height: btnSetH },
      clipsContent: false,
      fills: [solid(CHROME.subtleBg)],
      strokes: [solid('#9747FF', 0.45)],
      strokeWeight: 1,
      cornerRadius: 16,
      effects: [],
      children: btnVariants,
    })

    // Redline Anatomy Callout beside Buttons
    const anatX = pad + btnSetW + 24
    const anatW = innerW - btnSetW - 24
    kids.push(
      frame(pIdx, 'Button Redline Anatomy', anatX, btnSetY, anatW, btnSetH, {
        fill: CHROME.subtleBg,
        stroke: CHROME.sheetBorder,
        radius: 16,
        children: [
          text(pIdx, 'Anat Head', 'ANATOMY & TOKENS', anatX + 24, btnSetY + 22, anatW - 48, 16, { fontWeight: 700, fontSize: 10, letterSpacing: 1.4, color: CHROME.inkMuted }),
          // Annotated button diagram
          rect(pIdx, 'Pad Left', anatX + 48, btnSetY + 74, 24, 46, { fill: CHROME.redline, fillOpacity: 0.18 }),
          rect(pIdx, 'Pad Right', anatX + 236, btnSetY + 74, 24, 46, { fill: CHROME.redline, fillOpacity: 0.18 }),
          rect(pIdx, 'Demo Btn', anatX + 48, btnSetY + 74, 212, 46, {
            fill: roleHex('primary'),
            fillVar: sysColorVarId('primary'),
            fillOpacity: 0.9,
            radius: btnRadius,
          }),
          text(pIdx, 'Demo Label', spec.copySamples.primaryCta.slice(0, 18), anatX + 72, btnSetY + 89, 164, 18, {
            fontWeight: 600,
            fontSize: 13,
            color: roleHex('on-primary'),
            align: 'CENTER',
          }),
          text(pIdx, 'Spec 1', `Height: 46px (min touch 44px)`, anatX + 24, btnSetY + 148, anatW - 48, 18, { fontWeight: 600, fontSize: 12, color: CHROME.ink }),
          text(pIdx, 'Spec 2', `Padding X: 24px (--md-sys-space-lg)`, anatX + 24, btnSetY + 174, anatW - 48, 18, { fontSize: 12, color: CHROME.inkSecondary }),
          text(pIdx, 'Spec 3', `Radius: ${btnRadius}px (--md-comp-button-shape)`, anatX + 24, btnSetY + 200, anatW - 48, 18, { fontSize: 12, color: CHROME.inkSecondary }),
          text(pIdx, 'Spec 4', `Type: Label Large · 14px / 600`, anatX + 24, btnSetY + 226, anatW - 48, 18, { fontSize: 12, color: CHROME.inkSecondary }),
          text(pIdx, 'Spec 5', `Fill: --md-comp-button-filled-container-color`, anatX + 24, btnSetY + 252, anatW - 48, 18, { fontSize: 11.5, color: CHROME.redline }),
        ],
      }),
    )

    // ── Component Set 2: Cards (Elevated / Filled / Outlined) ───────────────
    curY += btnSetH + 44
    kids.push(...sectionLabel(pIdx, pad, curY, 'Cards  ·  Component Set (Elevated / Filled / Outlined)'))
    curY += 34

    const cardSetId = nextId(pIdx)
    componentSetCount++
    componentSetsMeta[cardSetId] = { key: cardSetId, name: 'Card', description: 'M3 Card surfaces' }
    const cardW = 450
    const cardH = 220
    const cardSpecs = [
      { variant: 'Elevated', fill: roleHex('surface-container-low'), stroke: undefined, elev: 2 },
      { variant: 'Filled', fill: roleHex('surface-container-high'), stroke: undefined, elev: 0 },
      { variant: 'Outlined', fill: roleHex('surface'), stroke: roleHex('outline-variant'), elev: 0 },
    ]
    const cardVariants: JsonObj[] = cardSpecs.map((cs, idx) => {
      const cx = pad + 24 + idx * (cardW + 24)
      const cy = curY + 24
      const comp = frame(pIdx, `Variant=${cs.variant}`, cx, cy, cardW, cardH, {
        type: 'COMPONENT',
        fill: cs.fill,
        stroke: cs.stroke,
        radius: cardRadius,
        radiusVar: 'V:comp:card:radius',
        effects: cs.elev ? elevEffect(cs.elev) : [],
        effectStyleId: cs.elev ? `S:effect:elev-${cs.elev}` : undefined,
        children: [
          text(pIdx, 'Eyebrow', `${cs.variant.toUpperCase()}  ·  ${spec.copySamples.cardEyebrow.toUpperCase()}`, cx + 24, cy + 22, cardW - 48, 14, {
            fontFamily: spec.fonts.mono.family,
            fontWeight: 700,
            fontSize: 10.5,
            letterSpacing: 1.4,
            color: roleHex('primary'),
            colorVar: sysColorVarId('primary'),
          }),
          text(pIdx, 'Card Title', spec.copySamples.cardTitle, cx + 24, cy + 46, cardW - 48, 30, {
            fontFamily: spec.fonts.display.family,
            fontStyle: spec.fonts.display.style,
            fontWeight: 700,
            fontSize: 22,
            lineHeightPx: 28,
            color: roleHex('on-surface'),
            colorVar: sysColorVarId('on-surface'),
          }),
          text(pIdx, 'Card Body', spec.copySamples.cardBody.slice(0, 128), cx + 24, cy + 86, cardW - 48, 66, {
            fontFamily: spec.fonts.body.family,
            fontStyle: spec.fonts.body.style,
            fontSize: 14,
            lineHeightPx: 21,
            color: roleHex('on-surface-variant'),
            colorVar: sysColorVarId('on-surface-variant'),
          }),
          text(pIdx, 'Card Meta', spec.copySamples.cardMeta, cx + 24, cy + 174, cardW - 48, 22, {
            fontFamily: spec.fonts.mono.family,
            fontWeight: 700,
            fontSize: 13,
            color: roleHex('primary'),
            colorVar: sysColorVarId('primary'),
          }),
        ],
      })
      const cid = comp.id as string
      componentCount++
      componentsMeta[cid] = { key: cid, name: `Variant=${cs.variant}`, componentSetId: cardSetId, description: '' }
      return comp
    })

    kids.push({
      id: cardSetId,
      name: 'Card',
      type: 'COMPONENT_SET',
      visible: true,
      absoluteBoundingBox: { x: pad, y: curY, width: innerW, height: cardH + 48 },
      clipsContent: false,
      fills: [solid(CHROME.subtleBg)],
      strokes: [solid('#9747FF', 0.45)],
      strokeWeight: 1,
      cornerRadius: 16,
      effects: [],
      children: cardVariants,
    })

    // ── Component Set 3 (Inputs) & Component Set 4 (Chips) side-by-side ─────
    curY += cardH + 92
    const leftSetW = 860
    const rightSetX = pad + leftSetW + 24
    const rightSetW = innerW - leftSetW - 24
    kids.push(...sectionLabel(pIdx, pad, curY, 'Form Inputs  ·  Component Set (Default / Focused / Error / Disabled)'))
    kids.push(...sectionLabel(pIdx, rightSetX, curY, 'Chips & Badges  ·  Component Set'))
    curY += 34

    const inputSetId = nextId(pIdx)
    componentSetCount++
    componentSetsMeta[inputSetId] = { key: inputSetId, name: 'Text Input', description: 'M3 Outlined Text Field' }
    const inputStates = [
      { state: 'Default', border: roleHex('outline'), labelColor: roleHex('on-surface-variant'), value: 'guest@domain.com', helper: 'Supporting text' },
      { state: 'Focused', border: roleHex('primary'), labelColor: roleHex('primary'), value: 'hello@brand.com|', helper: 'Active focus ring (2px)' },
      { state: 'Error', border: roleHex('error'), labelColor: roleHex('error'), value: 'invalid@', helper: 'Enter a valid email address' },
      { state: 'Disabled', border: roleHex('outline-variant'), labelColor: roleHex('on-surface-variant'), value: 'Disabled value', helper: 'Read-only field' },
    ]
    const inputVariants: JsonObj[] = inputStates.map((st, idx) => {
      const ix = pad + 20 + idx * 206
      const iy = curY + 24
      const comp = frame(pIdx, `State=${st.state}`, ix, iy, 192, 92, {
        type: 'COMPONENT',
        fill: null,
        children: [
          text(pIdx, 'Label', `Label · ${st.state}`, ix, iy, 192, 16, { fontWeight: 600, fontSize: 11, color: st.labelColor, opacity: st.state === 'Disabled' ? 0.5 : 1 }),
          rect(pIdx, 'Field Box', ix, iy + 20, 192, 44, {
            fill: roleHex('surface'),
            stroke: st.border,
            strokeWeight: st.state === 'Focused' || st.state === 'Error' ? 2 : 1,
            radius: spec.shape.extraSmall,
          }),
          text(pIdx, 'Value', st.value, ix + 12, iy + 34, 168, 18, { fontSize: 13, color: roleHex('on-surface'), opacity: st.state === 'Disabled' ? 0.45 : 1 }),
          text(pIdx, 'Helper', st.helper, ix, iy + 70, 192, 14, { fontSize: 10.5, color: st.labelColor }),
        ],
      })
      const cid = comp.id as string
      componentCount++
      componentsMeta[cid] = { key: cid, name: `State=${st.state}`, componentSetId: inputSetId, description: '' }
      return comp
    })
    kids.push({
      id: inputSetId,
      name: 'Text Input',
      type: 'COMPONENT_SET',
      visible: true,
      absoluteBoundingBox: { x: pad, y: curY, width: leftSetW, height: 140 },
      clipsContent: false,
      fills: [solid(CHROME.subtleBg)],
      strokes: [solid('#9747FF', 0.45)],
      strokeWeight: 1,
      cornerRadius: 16,
      effects: [],
      children: inputVariants,
    })

    // Chips Set
    const chipSetId = nextId(pIdx)
    componentSetCount++
    componentSetsMeta[chipSetId] = { key: chipSetId, name: 'Chip', description: 'M3 Filter / Assist Chips' }
    const chipSpecs = [
      { variant: 'Primary', bg: roleHex('primary'), fg: roleHex('on-primary'), stroke: undefined },
      { variant: 'Tonal', bg: roleHex('secondary-container'), fg: roleHex('on-secondary-container'), stroke: undefined },
      { variant: 'Tertiary', bg: roleHex('tertiary-container'), fg: roleHex('on-tertiary-container'), stroke: undefined },
      { variant: 'Outlined', bg: roleHex('surface'), fg: roleHex('on-surface'), stroke: roleHex('outline') },
    ]
    const chipVariants: JsonObj[] = chipSpecs.map((cs, idx) => {
      const col = idx % 2
      const row = Math.floor(idx / 2)
      const cx = rightSetX + 24 + col * 260
      const cy = curY + 26 + row * 50
      const comp = frame(pIdx, `Variant=${cs.variant}`, cx, cy, 236, 36, {
        type: 'COMPONENT',
        fill: cs.bg,
        stroke: cs.stroke,
        radius: 999,
        children: [
          text(pIdx, 'Chip Label', `${cs.variant} Badge`, cx + 14, cy + 10, 208, 16, { fontWeight: 600, fontSize: 12, color: cs.fg, align: 'CENTER' }),
        ],
      })
      const cid = comp.id as string
      componentCount++
      componentsMeta[cid] = { key: cid, name: `Variant=${cs.variant}`, componentSetId: chipSetId, description: '' }
      return comp
    })
    kids.push({
      id: chipSetId,
      name: 'Chip',
      type: 'COMPONENT_SET',
      visible: true,
      absoluteBoundingBox: { x: rightSetX, y: curY, width: rightSetW, height: 140 },
      clipsContent: false,
      fills: [solid(CHROME.subtleBg)],
      strokes: [solid('#9747FF', 0.45)],
      strokeWeight: 1,
      cornerRadius: 16,
      effects: [],
      children: chipVariants,
    })

    // ── Component 5: Navigation Bar + Live Ground Check with Real Instances ─
    curY += 184
    kids.push(...sectionLabel(pIdx, pad, curY, 'Navigation Bar (Component)  &  Live Instance Ground Check'))
    curY += 34

    const navComp = frame(pIdx, 'Navigation Bar', pad, curY, innerW, 76, {
      type: 'COMPONENT',
      fill: roleHex('surface'),
      fillVar: sysColorVarId('surface'),
      stroke: roleHex('outline-variant'),
      strokeVar: sysColorVarId('outline-variant'),
      radius: 12,
      children: [
        text(pIdx, 'Brand', spec.brandName, pad + 32, curY + 24, 300, 28, {
          fontFamily: spec.fonts.display.family,
          fontStyle: spec.fonts.display.style,
          fontWeight: 700,
          fontSize: 22,
          color: roleHex('on-surface'),
          colorVar: sysColorVarId('on-surface'),
        }),
        ...spec.copySamples.navItems.slice(0, 5).map((item, idx) =>
          text(pIdx, `Nav ${item}`, item, pad + 420 + idx * 140, curY + 29, 130, 18, {
            fontFamily: spec.fonts.body.family,
            fontWeight: 500,
            fontSize: 14,
            color: roleHex('on-surface-variant'),
            colorVar: sysColorVarId('on-surface-variant'),
          }),
        ),
        {
          id: nextId(pIdx),
          name: 'Nav CTA Instance',
          type: 'INSTANCE',
          componentId: primaryFilledComponentId,
          visible: true,
          absoluteBoundingBox: { x: pad + innerW - 204, y: curY + 15, width: 176, height: 46 },
          fills: [solid(roleHex('primary'), 1, 'V:comp:btn:filled-bg')],
          strokes: [],
          cornerRadius: btnRadius,
          children: [
            text(pIdx, 'Label', spec.copySamples.primaryCta.slice(0, 18), pad + innerW - 192, curY + 30, 152, 18, {
              fontFamily: spec.fonts.body.family,
              fontWeight: 600,
              fontSize: 13,
              color: roleHex('on-primary'),
              colorVar: 'V:comp:btn:filled-fg',
              align: 'CENTER',
            }),
          ],
        },
      ],
    })
    componentCount++
    componentsMeta[navComp.id as string] = { key: navComp.id, name: 'Navigation Bar', description: 'Top site navigation bar' }
    kids.push(navComp)

    p5Kids.push(
      frame(pIdx, '06 · Components Sheet', 0, 0, W, curY + 110 + pad, {
        fill: CHROME.sheetBg,
        stroke: CHROME.sheetBorder,
        radius: 24,
        children: kids,
      }),
    )
  }

  // ============================================================================
  // PAGE 07 · SECTIONS & PATTERNS (Full-width 1440px composed reusable bands)
  // ============================================================================
  const p6Kids: JsonObj[] = []
  {
    const pIdx = 7
    const W = 1440
    let y = 0

    // Section 1: Hero Band (1440 × 540)
    const heroMode: 'light' | 'dark' = spec.isDarkFirst ? 'dark' : 'light'
    const heroBg = roleHex('surface', heroMode)
    const heroInk = roleHex('on-surface', heroMode)
    const heroMuted = roleHex('on-surface-variant', heroMode)
    const heroPrimary = roleHex('primary', heroMode)
    const heroOnPrimary = roleHex('on-primary', heroMode)
    const heroOutline = roleHex('outline', heroMode)
    p6Kids.push(
      frame(pIdx, 'Pattern / 01 · Hero Band', 0, y, W, 540, {
        fill: heroBg,
        fillVar: sysColorVarId('surface'),
        stroke: CHROME.sheetBorder,
        clipsContent: true,
        explicitModes: spec.isDarkFirst ? { [COL_SYS_COLOR]: MODE_DARK } : undefined,
        children: [
          ...(spec.heroImageKey
            ? [
                rect(pIdx, 'Hero Photo', 760, y, 680, 540, { imageRef: spec.heroImageKey }),
                rect(pIdx, 'Hero Photo Scrim', 760, y, 680, 540, { fill: '#000000', fillOpacity: 0.14 }),
              ]
            : [rect(pIdx, 'Hero Visual Slot', 760, y + 48, 616, 444, { fill: roleHex('primary-container', heroMode), fillVar: sysColorVarId('primary-container'), radius: 20 })]),
          text(pIdx, 'Hero Eyebrow', spec.copySamples.heroEyebrow.toUpperCase(), 80, y + 84, 620, 18, {
            fontFamily: spec.fonts.mono.family,
            fontWeight: 700,
            fontSize: 12,
            letterSpacing: 2,
            color: heroPrimary,
            colorVar: sysColorVarId('primary'),
          }),
          text(pIdx, 'Hero H1', spec.copySamples.heroHeadline, 80, y + 120, 620, 150, {
            fontFamily: spec.fonts.display.family,
            fontStyle: spec.fonts.display.style,
            fontWeight: 700,
            fontSize: 56,
            lineHeightPx: 64,
            letterSpacing: -1,
            color: heroInk,
            colorVar: sysColorVarId('on-surface'),
            textStyleId: 'S:text:display-large',
          }),
          text(pIdx, 'Hero Body', spec.copySamples.heroSubhead, 80, y + 292, 580, 84, {
            fontFamily: spec.fonts.body.family,
            fontStyle: spec.fonts.body.style,
            fontSize: 18,
            lineHeightPx: 28,
            color: heroMuted,
            colorVar: sysColorVarId('on-surface-variant'),
            textStyleId: 'S:text:body-large',
          }),
          rect(pIdx, 'Primary CTA', 80, y + 408, 200, 50, { fill: heroPrimary, fillVar: sysColorVarId('primary'), radius: spec.shape.dominantRadius >= 20 ? 999 : spec.shape.small }),
          text(pIdx, 'Primary CTA Label', spec.copySamples.primaryCta, 80, y + 424, 200, 18, {
            fontFamily: spec.fonts.body.family,
            fontWeight: 600,
            fontSize: 14,
            color: heroOnPrimary,
            colorVar: sysColorVarId('on-primary'),
            align: 'CENTER',
          }),
          rect(pIdx, 'Secondary CTA', 296, y + 408, 190, 50, { fill: null, stroke: heroOutline, strokeVar: sysColorVarId('outline'), strokeWeight: 1.5, radius: spec.shape.dominantRadius >= 20 ? 999 : spec.shape.small }),
          text(pIdx, 'Secondary CTA Label', spec.copySamples.secondaryCta, 296, y + 424, 190, 18, {
            fontFamily: spec.fonts.body.family,
            fontWeight: 600,
            fontSize: 14,
            color: heroInk,
            colorVar: sysColorVarId('on-surface'),
            align: 'CENTER',
          }),
        ],
      }),
    )

    // Section 2: Brand Quote + Stats Band (1440 × 320)
    y += 600
    p6Kids.push(
      frame(pIdx, 'Pattern / 02 · Pull-Quote & Stats Band', 0, y, W, 320, {
        fill: roleHex('primary'),
        fillVar: sysColorVarId('primary'),
        children: [
          text(pIdx, 'Quote Eyebrow', 'BRAND VOICE', 80, y + 48, 300, 16, {
            fontFamily: spec.fonts.mono.family,
            fontWeight: 700,
            fontSize: 11,
            letterSpacing: 2,
            color: roleHex('on-primary'),
            opacity: 0.72,
          }),
          text(pIdx, 'Pull Quote', `"${spec.copySamples.pullQuote.slice(0, 180)}"`, 80, y + 80, 780, 140, {
            fontFamily: spec.fonts.display.family,
            fontStyle: spec.fonts.display.style,
            fontWeight: 700,
            fontSize: 28,
            lineHeightPx: 40,
            color: roleHex('on-primary'),
            colorVar: sysColorVarId('on-primary'),
          }),
          text(pIdx, 'Quote Author', `— ${spec.copySamples.quoteAuthor}`, 80, y + 244, 500, 20, {
            fontFamily: spec.fonts.mono.family,
            fontSize: 13,
            color: roleHex('on-primary'),
            opacity: 0.8,
          }),
          ...spec.copySamples.stats.slice(0, 3).flatMap((st, idx) => {
            const sx = 920 + idx * 156
            return [
              text(pIdx, `Stat Val ${idx}`, st.value, sx, y + 104, 144, 48, {
                fontFamily: spec.fonts.display.family,
                fontWeight: 700,
                fontSize: 38,
                color: roleHex('on-primary'),
              }),
              text(pIdx, `Stat Label ${idx}`, st.label.toUpperCase(), sx, y + 160, 144, 32, {
                fontFamily: spec.fonts.mono.family,
                fontSize: 11,
                letterSpacing: 1,
                color: roleHex('on-primary'),
                opacity: 0.75,
              }),
            ]
          }),
        ],
      }),
    )

    // Section 3: Footer Band (1440 × 180)
    y += 380
    p6Kids.push(
      frame(pIdx, 'Pattern / 03 · Footer Band', 0, y, W, 180, {
        fill: roleHex('surface', 'dark'),
        children: [
          text(pIdx, 'Footer Brand', spec.brandName, 80, y + 48, 400, 32, {
            fontFamily: spec.fonts.display.family,
            fontWeight: 700,
            fontSize: 24,
            color: roleHex('on-surface', 'dark'),
          }),
          text(pIdx, 'Footer Note', spec.copySamples.footerNote, 80, y + 96, 840, 22, {
            fontFamily: spec.fonts.body.family,
            fontSize: 14,
            color: roleHex('on-surface-variant', 'dark'),
          }),
          text(pIdx, 'Footer System', `tokens.css  ·  M3 Design System v${version}`, 1080, y + 96, 280, 20, {
            fontFamily: spec.fonts.mono.family,
            fontSize: 11,
            color: roleHex('on-surface-variant', 'dark'),
            align: 'RIGHT',
          }),
        ],
      }),
    )
  }

  const canvasBg = hexToRgba01(CHROME.canvasBg)
  const pages: JsonObj[] = [
    { id: '0:1', name: '00 · Cover & Overview', type: 'CANVAS', backgroundColor: canvasBg, children: p0Kids },
    { id: '0:2', name: '01 · Color System', type: 'CANVAS', backgroundColor: canvasBg, children: p1Kids },
    { id: '0:3', name: '02 · Typography', type: 'CANVAS', backgroundColor: canvasBg, children: p2Kids },
    { id: '0:4', name: '03 · Shape, Space & Elevation', type: 'CANVAS', backgroundColor: canvasBg, children: p3Kids },
    { id: '0:5', name: '04 · Brand & Imagery', type: 'CANVAS', backgroundColor: canvasBg, children: p4Kids },
    { id: '0:8', name: '05 · Icons', type: 'CANVAS', backgroundColor: canvasBg, children: pIconsKids },
    { id: '0:6', name: '06 · Components', type: 'CANVAS', backgroundColor: canvasBg, children: p5Kids },
    { id: '0:7', name: '07 · Sections & Patterns', type: 'CANVAS', backgroundColor: canvasBg, children: p6Kids },
  ]

  const restJson: JsonObj = {
    name: `${spec.brandName} · Design System v${version}`,
    document: {
      id: '0:0',
      name: 'Document',
      type: 'DOCUMENT',
      children: pages,
    },
    components: componentsMeta,
    componentSets: componentSetsMeta,
    styles: stylesMeta,
    meta: {
      variableCollections,
      variables,
      collectionOrder,
      variableOrder,
    },
    schemaVersion: 0,
  }

  return {
    restJson,
    counts: {
      pages: pages.length,
      variables: Object.keys(variables).length,
      collections: Object.keys(variableCollections).length,
      textStyles: Object.values(stylesMeta).filter((s) => s.styleType === 'TEXT').length,
      effectStyles: Object.values(stylesMeta).filter((s) => s.styleType === 'EFFECT').length,
      componentSets: componentSetCount,
      components: componentCount + iconComponentCount,
      icons: iconComponentCount,
    },
  }
}
