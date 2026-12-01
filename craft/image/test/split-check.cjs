// The preview's split develop (stages 1–3b kept, the rest rerun) must equal one whole develop, byte for
// byte; and the native program (the MacBook's saves) must equal the module.
//   node craft/image/test/split-check.cjs <photo>
const path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process')
const sharp = require(path.join(process.cwd(), 'node_modules/sharp'))
const m = require(path.join(process.cwd(), 'scripts/craft-image/craft_image.js'))
const NATIVE = path.join(__dirname, '../target/release/craft-image')
const SETS = {
  light: { exposure: 0.4, contrast: 20, highlights: -40, shadows: 30, whites: 15, blacks: -10 },
  color: { temperature: 15, tint: -8, vibrance: 25, saturation: -10 },
  effects: { texture: 30, clarity: 25, dehaze: 20, vignetteAmount: -30, vignetteStyle: 'paintOverlay', grainAmount: 25, grainSize: 40 },
  curve: { curveHighlights: -15, curveDarks: 10, curveSplits: [20, 55, 80], pointCurve: [[0, 10], [128, 140], [255, 245]], pointCurveBlue: [[0, 0], [128, 120], [255, 255]] },
  mixer: { hslHue: [10, -10, 5, 0, 0, 20, 0, 0], hslSat: [0, 20, 0, -30, 0, 0, 0, 10], hslLum: [0, 0, 10, 0, -20, 0, 0, 0] },
  grading: { gradeShadows: { hue: 220, sat: 30, lum: -10 }, gradeMidtones: { hue: 30, sat: 10, lum: 0 }, gradeHighlights: { hue: 50, sat: 20, lum: 5 }, gradeGlobal: { hue: 0, sat: 5, lum: 0 }, gradeBlending: 70, gradeBalance: -20 },
  detail: { sharpenAmount: 60, sharpenRadius: 1.4, sharpenMasking: 30, noiseLuminance: 30, noiseColor: 40 },
  calibration: { shadowTint: 10, calibrationHue: [10, -5, 0], calibrationSat: [0, 15, -10] },
}
SETS.all = Object.assign({}, ...Object.values(SETS))
const diff = (a, b) => { let n = 0, max = 0; for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - b[i]); if (d) { n++; if (d > max) max = d } } return { n, max } }
;(async () => {
  const { data, info } = await sharp(process.argv[2]).rotate().resize(1200, 1200, { fit: 'inside' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const { width: w, height: h } = info, scale = 0.25
  let fail = 0
  const held = new m.Preview(data, w, h, scale, 1)
  for (const [name, s] of Object.entries(SETS)) {
    const json = JSON.stringify(s)
    const whole = m.develop(data, w, h, json, scale, 1)
    const split = held.develop(json)
    // the cached path: the same light settings, a later control moved
    const moved = { ...s, vibrance: (s.vibrance ?? 0) + 7 }
    const cached = held.develop(JSON.stringify(moved))
    const wholeMoved = m.develop(data, w, h, JSON.stringify(moved), scale, 1)
    const d1 = diff(whole, split), d2 = diff(wholeMoved, cached)
    const ok = d1.n === 0 && d2.n === 0
    if (!ok) fail++
    console.log(`${ok ? 'ok  ' : 'FAIL'} split = whole: ${name.padEnd(12)} (${d1.n} bytes differ, max ${d1.max}; cached path ${d2.n}, max ${d2.max})`)
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cr-'))
  fs.writeFileSync(path.join(tmp, 'in.rgba'), data)
  fs.writeFileSync(path.join(tmp, 's.json'), JSON.stringify(SETS.all))
  execFileSync(NATIVE, ['develop', path.join(tmp, 'in.rgba'), String(w), String(h), path.join(tmp, 's.json'), path.join(tmp, 'out.rgba')])
  const nat = fs.readFileSync(path.join(tmp, 'out.rgba'))
  const wasm = m.develop(data, w, h, JSON.stringify(SETS.all), 1, 1)
  const d = diff(nat, wasm)
  console.log(`${d.max <= 1 ? 'ok  ' : 'FAIL'} native = module (all, scale 1): ${d.n} of ${nat.length} bytes differ, max ${d.max}`)
  if (d.max > 1) fail++
  fs.rmSync(tmp, { recursive: true })
  process.exit(fail ? 1 : 0)
})()
