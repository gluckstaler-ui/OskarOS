// CR tests through the real route on a running Oskar (default :3000), in a scratch session folder.
//   node craft/image/test/save-check.cjs [base] [session]
// Every section saves; two saves at once keep both names and both lineage records; a PNG keeps its alpha;
// the preview (module on the ≤1200 px proxy the overlay uses) matches the saved file, ΔE (CIE76) sampled.
const path = require('path'), fs = require('fs')
const sharp = require(path.join(process.cwd(), 'node_modules/sharp'))
const m = require(path.join(process.cwd(), 'scripts/craft-image/craft_image.js'))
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
function lab(r, g, b) {
  const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
  const [R, G, B] = [lin(r), lin(g), lin(b)]
  const x = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047, y = 0.2126 * R + 0.7152 * G + 0.0722 * B, z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116)
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))]
}
async function deltaE(src, saved, settings) {
  const meta = await sharp(path.join(DIR, src)).rotate().metadata()
  const turned = (meta.orientation ?? 1) >= 5, W = turned ? meta.height : meta.width, H = turned ? meta.width : meta.height
  const k = Math.min(1, 1200 / Math.max(W, H)), w = Math.round(W * k), h = Math.round(H * k)
  const proxy = await sharp(path.join(DIR, src)).rotate().resize(w, h, { fit: 'fill' }).ensureAlpha().raw().toBuffer()
  const prev = m.develop(proxy, w, h, JSON.stringify(settings), w / W, 1)
  const file = await sharp(path.join(DIR, saved)).resize(w, h, { fit: 'fill' }).ensureAlpha().raw().toBuffer()
  const d = []
  for (let i = 0; i < prev.length; i += 4 * 7) {
    const a = lab(prev[i], prev[i + 1], prev[i + 2]), b = lab(file[i], file[i + 1], file[i + 2])
    d.push(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]))
  }
  d.sort((x, y) => x - y)
  return { mean: d.reduce((s, v) => s + v, 0) / d.length, p95: d[Math.floor(d.length * 0.95)] }
}
;(async () => {
  for (const [name, s] of Object.entries(SETS)) {
    const t = Date.now(), r = await save('majlis.jpeg', s)
    const out = r.body.outputs?.[0]?.filename
    const rec = lineage().find((x) => x.resultImage === out)
    const same = rec && Object.keys(s).length === Object.keys(rec.cameraRaw.settings).length && Object.entries(s).every(([k, v]) => JSON.stringify(rec.cameraRaw.settings[k]) === JSON.stringify(v))
    check(r.status === 200 && same, `section ${name.padEnd(12)} → ${out} (${Date.now() - t} ms), settings recorded`)
    if (out) {
      const e = await deltaE('majlis.jpeg', out, s)
      check(e.mean < 1, `  preview = saved: ΔE mean ${e.mean.toFixed(2)}, p95 ${e.p95.toFixed(2)}`)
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
  process.exit(fail ? 1 : 0)
})()
