// CR tests through the real route on a running Oskar (default :3000), in a scratch session folder.
//   node craft/image/test/save-check.cjs [base] [session]
// Every section saves; two saves at once keep both names and both lineage records; a PNG keeps its alpha;
// a save keeps the photo's full size. (The stage against a save: craft/image-gpu/test.)
// The folder is left as it was found: the run's saves go, LINEAGE.json and IMAGES.md are put back.
const path = require('path'), fs = require('fs')
const sharp = require(path.join(process.cwd(), 'node_modules/sharp'))
const BASE = process.argv[2] || 'http://localhost:3000', SESSION = process.argv[3] || 'cr-e2e'
const DIR = path.join(process.cwd(), 'public', SESSION)
const SETS = {
  light: { exposure: 0.4, contrast: 20, highlights: -40, shadows: 30, whites: 15, blacks: -10 },
  color: { temperature: 15, tint: -8, vibrance: 25, saturation: -10 },
  effects: { texture: 30, clarity: 25, dehaze: 20, vignetteAmount: -30, grainAmount: 25 },
  curve: { curveHighlights: -15, curveDarks: 10, pointCurve: [[0, 10], [128, 140], [255, 245]] },
  mixer: { hslHue: [10, -10, 5, 0, 0, 20, 0, 0], hslSat: [0, 20, 0, -30, 0, 0, 0, 10], hslLum: [0, 0, 10, 0, -20, 0, 0, 0] },
  grading: { gradeShadows: { hue: 220, sat: 30, lum: -10 }, gradeHighlights: { hue: 50, sat: 20, lum: 5 }, gradeBalance: -20 },
  detail: { sharpenAmount: 60, noiseLuminance: 30, noiseColor: 40 },
  calibration: { shadowTint: 10, calibrationHue: [10, -5, 0], calibrationSat: [0, 15, -10] },
}
let fail = 0
const check = (ok, msg) => { if (!ok) fail++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`) }
const save = (filename, settings, replace) => fetch(`${BASE}/api/mcp/image-ops`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ sessionId: SESSION, filename, operation: 'camera-raw', params: { settings, replace } }),
}).then(async (r) => ({ status: r.status, body: await r.json() }))
const lineage = () => JSON.parse(fs.readFileSync(path.join(DIR, 'LINEAGE.json'), 'utf8')).records
const REGISTERS = ['LINEAGE.json', 'IMAGES.md']
const found = { files: new Set(fs.readdirSync(DIR)), registers: REGISTERS.map((f) => fs.readFileSync(path.join(DIR, f))) }
const leaveAsFound = () => {
  for (const f of fs.readdirSync(DIR)) if (!found.files.has(f)) fs.rmSync(path.join(DIR, f), { recursive: true })
  REGISTERS.forEach((f, i) => fs.writeFileSync(path.join(DIR, f), found.registers[i]))
}
;(async () => {
  for (const [name, s] of Object.entries(SETS)) {
    const t = Date.now(), r = await save('majlis.jpeg', s)
    const out = r.body.outputs?.[0]?.filename
    const rec = lineage().find((x) => x.resultImage === out)
    const same = rec && Object.keys(s).length === Object.keys(rec.cameraRaw.settings).length && Object.entries(s).every(([k, v]) => JSON.stringify(rec.cameraRaw.settings[k]) === JSON.stringify(v))
    check(r.status === 200 && same, `section ${name.padEnd(12)} → ${out} (${Date.now() - t} ms), settings recorded`)
    if (out) {
      const [a, b] = await Promise.all(['majlis.jpeg', out].map((f) => sharp(path.join(DIR, f)).rotate().toBuffer({ resolveWithObject: true })))
      check(a.info.width === b.info.width && a.info.height === b.info.height, `  full size: ${b.info.width} × ${b.info.height}`)
    }
  }
  const [a, b] = await Promise.all([save('majlis.jpeg', { exposure: 0.2 }), save('majlis.jpeg', { exposure: -0.2 })])
  const na = a.body.outputs?.[0]?.filename, nb = b.body.outputs?.[0]?.filename, recs = lineage()
  check(na && nb && na !== nb && recs.some((x) => x.resultImage === na) && recs.some((x) => x.resultImage === nb), `two saves at once: ${na} and ${nb}, both in LINEAGE.json`)
  const re = await save('majlis.jpeg', { exposure: 0.5 }, na)
  const reRec = lineage().filter((x) => x.resultImage === na)
  check(re.body.outputs?.[0]?.filename === na && reRec.length === 1 && reRec[0].cameraRaw.settings.exposure === 0.5, `re-edit keeps ${na} and its one record, with the new settings`)
  const bad = await save('majlis.jpeg', { exposure: 0.1 }, 'majlis.jpeg')
  check(bad.status === 400, `replace refuses the original: ${bad.body.error}`)
  const png = await save('alpha.png', { exposure: 0.5, saturation: 20 })
  const pm = await sharp(path.join(DIR, png.body.outputs[0].filename)).metadata()
  const alpha = (await sharp(path.join(DIR, png.body.outputs[0].filename)).stats()).channels[3] // stats() reads the file, channel 3 = alpha
  check(pm.hasAlpha && Math.abs(alpha.mean - 128) <= 1, `PNG keeps its alpha: ${png.body.outputs[0].filename}, alpha mean ${alpha.mean.toFixed(1)}`)
  check(!fs.readdirSync(DIR).some((f) => f.startsWith('.camera-raw-')), 'no temporary files left')
  leaveAsFound()
  process.exit(fail ? 1 : 0)
})().catch((e) => { leaveAsFound(); console.error(e); process.exit(1) })
