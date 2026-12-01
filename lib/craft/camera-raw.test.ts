/**
 * The TypeScript settings against the module (scripts/craft-image, written by `craft/build.sh image`):
 * same defaults, same field names, and a round trip through craft-develop's own parser.
 */
import { createRequire } from 'module'
import path from 'path'
import { describe, expect, it } from 'vitest'
import { defaultSettings, fromJson, isIdentity, nonDefaults, SECTIONS, LIGHT_STAGE_FIELDS, type CameraRawSettings } from './camera-raw'

const m = createRequire(import.meta.url)(path.join(process.cwd(), 'scripts/craft-image/craft_image.js'))

const EDITED: CameraRawSettings = {
  ...defaultSettings(),
  exposure: 0.35, contrast: 12, temperature: -8, vibrance: 20, texture: 15, dehaze: 10,
  curveSplits: [20, 50, 80], pointCurve: [[0, 6], [128, 140], [255, 250]], pointCurveRed: [[0, 0], [255, 240]],
  hslHue: [5, 0, 0, -10, 0, 0, 0, 0], gradeShadows: { hue: 210, sat: 20, lum: -5 }, gradeBalance: 15,
  sharpenAmount: 40, sharpenRadius: 1.2, grainAmount: 10, vignetteAmount: -20, vignetteStyle: 'paintOverlay',
  shadowTint: 5, calibrationHue: [5, 0, -5], calibrationSat: [0, 10, 0],
}

describe('Camera Raw settings', () => {
  it('match craft-develop’s defaults field for field', () => {
    expect(JSON.parse(m.defaults())).toEqual(defaultSettings())
  })

  it('round-trip through the module unchanged', () => {
    const back = JSON.parse(m.normalize(JSON.stringify(EDITED)))
    expect(back).toEqual(EDITED)
    expect(fromJson(back)).toEqual(EDITED)
  })

  it('store only what differs, and read it back whole', () => {
    const stored = JSON.parse(JSON.stringify(nonDefaults(EDITED)))
    expect(Object.keys(stored)).not.toContain('sharpenDetail')
    expect(fromJson(stored)).toEqual(EDITED)
    expect(JSON.parse(m.normalize(JSON.stringify(stored)))).toEqual(EDITED)
  })

  it('agree with the module on identity', () => {
    expect(isIdentity(defaultSettings())).toBe(true)
    expect(m.is_identity(JSON.stringify(defaultSettings()))).toBe(true)
    expect(isIdentity(EDITED)).toBe(false)
    expect(m.is_identity(JSON.stringify(EDITED))).toBe(false)
  })

  it('cover every field in exactly one section', () => {
    const fields = SECTIONS.flatMap((s) => s.fields)
    expect(new Set(fields).size).toBe(fields.length)
    expect([...fields].sort()).toEqual(Object.keys(defaultSettings()).sort())
    for (const k of LIGHT_STAGE_FIELDS) expect(fields).toContain(k)
  })

  it('are refused by the module when a curve is malformed', () => {
    expect(() => m.normalize(JSON.stringify({ pointCurve: [[0, 0]] }))).toThrow(/pointCurve/)
  })
})
