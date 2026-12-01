/**
 * lib/craft/camera-raw.ts — PhotoCraft's Camera Raw filter settings in TypeScript (work package CR).
 *
 * The settings are craft-develop's own JSON (`RawDevelopSettings`, craft-libs 0b06403
 * `crates/develop/src/camera_raw/types.rs`): camelCase, every field optional on the way in (the
 * module fills defaults), checked by the module's `validate()` on every call. This file mirrors the
 * type, its defaults and PhotoCraft's control column (`crates/imaging/src/ui/raw_develop/controls.rs`
 * and `mixer.rs`: the rows, their ranges, steps and track colours), so Oskar's sliders are PhotoCraft's.
 * `pub(super)` there, so copied by hand: re-read both files when the PhotoCraft pin moves.
 */

export interface GradeWheel {
  /** Degrees 0..360. */
  hue: number
  /** 0..100. */
  sat: number
  /** -100..100. */
  lum: number
}

export type VignetteStyle = 'highlightPriority' | 'colorPriority' | 'paintOverlay'

/** A point curve: empty (linear) or 2..16 points [input, output] in 0..255, inputs increasing. */
export type PointCurve = [number, number][]

export interface CameraRawSettings {
  temperature: number
  tint: number
  exposure: number
  contrast: number
  highlights: number
  shadows: number
  whites: number
  blacks: number
  texture: number
  clarity: number
  dehaze: number
  vibrance: number
  saturation: number
  curveHighlights: number
  curveLights: number
  curveDarks: number
  curveShadows: number
  curveSplits: [number, number, number]
  pointCurve: PointCurve
  pointCurveRed: PointCurve
  pointCurveGreen: PointCurve
  pointCurveBlue: PointCurve
  hslHue: number[]
  hslSat: number[]
  hslLum: number[]
  gradeShadows: GradeWheel
  gradeMidtones: GradeWheel
  gradeHighlights: GradeWheel
  gradeGlobal: GradeWheel
  gradeBlending: number
  gradeBalance: number
  sharpenAmount: number
  sharpenRadius: number
  sharpenDetail: number
  sharpenMasking: number
  noiseLuminance: number
  noiseLuminanceDetail: number
  noiseColor: number
  noiseColorDetail: number
  grainAmount: number
  grainSize: number
  grainRoughness: number
  vignetteAmount: number
  vignetteMidpoint: number
  vignetteRoundness: number
  vignetteFeather: number
  vignetteHighlights: number
  vignetteStyle: VignetteStyle
  shadowTint: number
  calibrationHue: [number, number, number]
  calibrationSat: [number, number, number]
}

const wheel = (): GradeWheel => ({ hue: 0, sat: 0, lum: 0 })

/** craft-develop's `RawDevelopSettings::default()`: every control at rest. */
export function defaultSettings(): CameraRawSettings {
  return {
    temperature: 0, tint: 0, exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0,
    texture: 0, clarity: 0, dehaze: 0, vibrance: 0, saturation: 0,
    curveHighlights: 0, curveLights: 0, curveDarks: 0, curveShadows: 0, curveSplits: [25, 50, 75],
    pointCurve: [], pointCurveRed: [], pointCurveGreen: [], pointCurveBlue: [],
    hslHue: [0, 0, 0, 0, 0, 0, 0, 0], hslSat: [0, 0, 0, 0, 0, 0, 0, 0], hslLum: [0, 0, 0, 0, 0, 0, 0, 0],
    gradeShadows: wheel(), gradeMidtones: wheel(), gradeHighlights: wheel(), gradeGlobal: wheel(),
    gradeBlending: 50, gradeBalance: 0,
    sharpenAmount: 0, sharpenRadius: 1, sharpenDetail: 25, sharpenMasking: 0,
    noiseLuminance: 0, noiseLuminanceDetail: 50, noiseColor: 0, noiseColorDetail: 50,
    grainAmount: 0, grainSize: 25, grainRoughness: 50,
    vignetteAmount: 0, vignetteMidpoint: 50, vignetteRoundness: 0, vignetteFeather: 50, vignetteHighlights: 0,
    vignetteStyle: 'highlightPriority',
    shadowTint: 0, calibrationHue: [0, 0, 0], calibrationSat: [0, 0, 0],
  }
}

/** Settings from stored JSON (a lineage record, CD's tool call): fields left out take their defaults. */
export function fromJson(v: unknown): CameraRawSettings {
  const d = defaultSettings()
  if (!v || typeof v !== 'object') return d
  const o = v as Record<string, unknown>
  const out: Record<string, unknown> = { ...d }
  for (const k of Object.keys(d)) if (o[k] !== undefined) out[k] = o[k]
  return out as unknown as CameraRawSettings
}

/** Only the fields that differ from their defaults: what the lineage record and CD read. */
export function nonDefaults(s: CameraRawSettings): Partial<CameraRawSettings> {
  const d = defaultSettings() as unknown as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(s)) if (JSON.stringify(v) !== JSON.stringify(d[k])) out[k] = v
  return out as Partial<CameraRawSettings>
}

/** Whether every control is at rest (craft-develop's `is_identity`, by its own fields). */
export function isIdentity(s: CameraRawSettings): boolean {
  return Object.keys(nonDefaults(s)).length === 0
}

// ── PhotoCraft's control column ──────────────────────────────────────────────

/** A plain slider row: the settings field, PhotoCraft's label, range, step, optional track colours (left → right). */
export interface SliderRow {
  key: keyof CameraRawSettings
  label: string
  min: number
  max: number
  step: number
  stops?: string[]
}

const row = (key: keyof CameraRawSettings, label: string, min: number, max: number, step = 1, stops?: string[]): SliderRow =>
  ({ key, label, min, max, step, stops })

/** controls.rs `temperature_stops` / `tint_stops`. */
export const TEMPERATURE_STOPS = ['#4682ff', '#e8e8e8', '#f5c230']
export const TINT_STOPS = ['#4caf50', '#e8e8e8', '#d040b0']

export const LIGHT: SliderRow[] = [
  row('exposure', 'Exposure', -5, 5, 0.05),
  row('contrast', 'Contrast', -100, 100),
  row('highlights', 'Highlights', -100, 100),
  row('shadows', 'Shadows', -100, 100),
  row('whites', 'Whites', -100, 100),
  row('blacks', 'Blacks', -100, 100),
]
export const COLOR: SliderRow[] = [
  row('temperature', 'Temperature', -100, 100, 1, TEMPERATURE_STOPS),
  row('tint', 'Tint', -100, 100, 1, TINT_STOPS),
  row('vibrance', 'Vibrance', -100, 100),
  row('saturation', 'Saturation', -100, 100),
]
export const EFFECTS: SliderRow[] = [row('texture', 'Texture', -100, 100), row('clarity', 'Clarity', -100, 100), row('dehaze', 'Dehaze', -100, 100)]
export const VIGNETTE: SliderRow[] = [
  row('vignetteAmount', 'Vignette', -100, 100),
  row('vignetteMidpoint', 'Midpoint', 0, 100),
  row('vignetteRoundness', 'Roundness', -100, 100),
  row('vignetteFeather', 'Feather', 0, 100),
  row('vignetteHighlights', 'Vignette Highlights', 0, 100),
]
export const GRAIN: SliderRow[] = [row('grainAmount', 'Grain', 0, 100), row('grainSize', 'Grain Size', 0, 100), row('grainRoughness', 'Grain Roughness', 0, 100)]
export const CURVE_REGIONS: SliderRow[] = [
  row('curveHighlights', 'Highlights', -100, 100),
  row('curveLights', 'Lights', -100, 100),
  row('curveDarks', 'Darks', -100, 100),
  row('curveShadows', 'Shadows', -100, 100),
]
/** The three region splits under the curve (controls.rs `splits`): 0..100 each. */
export const CURVE_SPLITS = ['Shadow Split', 'Midtone Split', 'Highlight Split']
export const DETAIL: SliderRow[] = [
  row('sharpenAmount', 'Sharpening', 0, 150),
  row('sharpenRadius', 'Radius', 0.5, 3, 0.1),
  row('sharpenDetail', 'Detail', 0, 100),
  row('sharpenMasking', 'Masking', 0, 100),
  row('noiseLuminance', 'Noise Reduction', 0, 100),
  row('noiseLuminanceDetail', 'Luminance Detail', 0, 100),
  row('noiseColor', 'Color Noise Reduction', 0, 100),
  row('noiseColorDetail', 'Color Detail', 0, 100),
]
export const GRADING_TAIL: SliderRow[] = [row('gradeBlending', 'Blending', 0, 100), row('gradeBalance', 'Balance', -100, 100)]
export const VIGNETTE_STYLES: { value: VignetteStyle; label: string }[] = [
  { value: 'highlightPriority', label: 'Highlight Priority' },
  { value: 'colorPriority', label: 'Color Priority' },
  { value: 'paintOverlay', label: 'Paint Overlay' },
]

/** mixer.rs `BANDS`: the eight bands and the hue (degrees) their track is drawn around. */
export const BANDS: { label: string; hue: number }[] = [
  { label: 'Reds', hue: 0 }, { label: 'Oranges', hue: 30 }, { label: 'Yellows', hue: 60 }, { label: 'Greens', hue: 120 },
  { label: 'Aquas', hue: 180 }, { label: 'Blues', hue: 240 }, { label: 'Purples', hue: 270 }, { label: 'Magentas', hue: 300 },
]
export type MixerTab = 'hue' | 'sat' | 'lum'

const hsv = (h: number, s: number, v: number): string => {
  const f = (n: number) => {
    const k = (n + ((h % 360) + 360) % 360 / 60) % 6
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1))
  }
  const c = (x: number) => Math.round(x * 255).toString(16).padStart(2, '0')
  return `#${c(f(5))}${c(f(3))}${c(f(1))}`
}
/** mixer.rs `band_stops`: the hue shifting around the band, the saturation rising, the luminance rising. */
export function bandStops(tab: MixerTab, hue: number): string[] {
  if (tab === 'hue') return [hsv(hue - 30, 0.9, 1), hsv(hue, 0.9, 1), hsv(hue + 30, 0.9, 1)]
  if (tab === 'sat') return [hsv(hue, 0.15, 0.9), hsv(hue, 1, 1)]
  return [hsv(hue, 0.9, 0.25), hsv(hue, 0.9, 0.7), hsv(hue, 0.3, 1)]
}

export const WHEELS: { key: 'gradeShadows' | 'gradeMidtones' | 'gradeHighlights' | 'gradeGlobal'; label: string }[] = [
  { key: 'gradeShadows', label: 'Shadows' },
  { key: 'gradeMidtones', label: 'Midtones' },
  { key: 'gradeHighlights', label: 'Highlights' },
  { key: 'gradeGlobal', label: 'Global' },
]
export const PRIMARIES = ['Red', 'Green', 'Blue']

/** The eight sections, in the column's order, and the fields each edits (for the edited mark and Reset). */
export const SECTIONS: { id: string; label: string; fields: (keyof CameraRawSettings)[] }[] = [
  { id: 'light', label: 'Light', fields: LIGHT.map((r) => r.key) },
  { id: 'color', label: 'Color', fields: COLOR.map((r) => r.key) },
  { id: 'effects', label: 'Effects', fields: [...EFFECTS, ...VIGNETTE, ...GRAIN].map((r) => r.key).concat('vignetteStyle') },
  { id: 'curve', label: 'Curve', fields: [...CURVE_REGIONS.map((r) => r.key), 'curveSplits', 'pointCurve', 'pointCurveRed', 'pointCurveGreen', 'pointCurveBlue'] },
  { id: 'mixer', label: 'Color Mixer', fields: ['hslHue', 'hslSat', 'hslLum'] },
  { id: 'grading', label: 'Color Grading', fields: [...WHEELS.map((w) => w.key), 'gradeBlending', 'gradeBalance'] },
  { id: 'detail', label: 'Detail', fields: DETAIL.map((r) => r.key) },
  { id: 'calibration', label: 'Calibration', fields: ['shadowTint', 'calibrationHue', 'calibrationSat'] },
]

/**
 * The fields of develop's stages 1 to 3b (`light_part` in craft/image/src/lib.rs). While one of these moves,
 * the preview worker develops its small draft; any other control reruns only the later stages at full size.
 */
export const LIGHT_STAGE_FIELDS: (keyof CameraRawSettings)[] = [
  'temperature', 'tint', 'exposure', 'calibrationHue', 'calibrationSat', 'shadowTint', 'dehaze',
  'highlights', 'shadows', 'contrast', 'texture', 'clarity', 'whites', 'blacks',
]

/** Whether section `id` has a control away from its default. */
export function sectionEdited(s: CameraRawSettings, id: string): boolean {
  const sec = SECTIONS.find((x) => x.id === id)
  if (!sec) return false
  const d = defaultSettings()
  return sec.fields.some((k) => JSON.stringify(s[k]) !== JSON.stringify(d[k]))
}

/** Section `id` back to its defaults. */
export function resetSection(s: CameraRawSettings, id: string): CameraRawSettings {
  const sec = SECTIONS.find((x) => x.id === id)
  if (!sec) return s
  const d = defaultSettings()
  const out = { ...s } as Record<string, unknown>
  for (const k of sec.fields) out[k] = structuredClone(d[k])
  return out as unknown as CameraRawSettings
}

/** Exposure in stops with two decimals, the rest whole (as Camera Raw shows them). */
export function formatValue(key: keyof CameraRawSettings | string, v: number): string {
  if (key === 'exposure') return (v > 0 ? '+' : '') + v.toFixed(2)
  if (key === 'sharpenRadius') return v.toFixed(1)
  const r = Math.round(v)
  return (r > 0 && !['sharpenAmount', 'sharpenDetail', 'sharpenMasking', 'noiseLuminance', 'noiseLuminanceDetail', 'noiseColor', 'noiseColorDetail', 'grainAmount', 'grainSize', 'grainRoughness', 'vignetteMidpoint', 'vignetteFeather', 'vignetteHighlights', 'gradeBlending'].includes(key as string) ? '+' : '') + r
}

/** The lineage record's Camera Raw part: what a re-edit reads back. */
export interface CameraRawLineage {
  /** The settings that differ from the defaults (craft-develop's JSON names). */
  settings: Partial<CameraRawSettings>
  /** The grain's seed. */
  seed: number
  /** The module that rendered it: `{crate, craftLibs}`. */
  module: { crate: string; craftLibs: string }
  /** Where it ran: `native` (the MacBook) or `wasm` (Node). */
  renderer: 'native' | 'wasm'
}
