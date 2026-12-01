// CR.1 gate in Node: the image module's develop on a real photo, proxy and full size, time and memory.
//   node craft/image/test/gate.cjs <photo> [mode]   mode: proxy | full | full24 (default proxy)
// Run each mode in its own process so its peak memory is its own (/usr/bin/time -l).
const path = require('path')
const sharp = require(path.join(process.cwd(), 'node_modules/sharp'))
const m = require(path.join(__dirname, '../target/node/craft_image.js'))
const ALL = {
  temperature: 12, tint: 4, exposure: 0.35, contrast: 18, highlights: -45, shadows: 35, whites: 12, blacks: -14,
  texture: 22, clarity: 28, dehaze: 15, vibrance: 24, saturation: 6,
  curveHighlights: -10, curveLights: 8, curveDarks: -6, curveShadows: 5,
  pointCurve: [[0, 8], [64, 58], [192, 200], [255, 250]],
  hslHue: [0, 10, 0, -15, 0, 8, 0, 0], hslSat: [5, 15, -10, 0, 10, 20, 0, 0], hslLum: [0, 5, 0, -10, 0, -12, 0, 0],
  gradeShadows: { hue: 210, sat: 12, lum: 0 }, gradeHighlights: { hue: 40, sat: 10, lum: 0 }, gradeBalance: 10,
  sharpenAmount: 40, noiseLuminance: 20, noiseColor: 25, grainAmount: 18, vignetteAmount: -22,
  calibrationHue: [5, 0, -5], calibrationSat: [10, 0, 5], shadowTint: 4,
}
const LIGHT = { exposure: 0.35, contrast: 18, highlights: -45, shadows: 35 }
async function main() {
  const [file, mode = 'proxy'] = process.argv.slice(2)
  console.log('module', m.version())
  let img = sharp(file).rotate()
  if (mode === 'proxy') img = img.resize(1600, 1600, { fit: 'inside' })
  if (mode === 'full24') img = img.resize(6000, 4000, { fit: 'fill' })
  const { data, info } = await img.ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const { width: w, height: h } = info
  const rss0 = process.memoryUsage().rss
  console.log(`${mode}: ${w} × ${h} = ${(w * h / 1e6).toFixed(1)} MP, input ${(data.length / 1e6).toFixed(0)} MB, rss before ${(rss0 / 1e6).toFixed(0)} MB`)
  let peak = rss0
  const tick = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss) }, 20)
  const runs = mode === 'proxy' ? [['light', LIGHT], ['all', ALL], ['all', ALL]] : [['all', ALL]]
  for (const [name, s] of runs) {
    const t = performance.now()
    const out = m.develop(data, w, h, JSON.stringify(s), mode === 'proxy' ? 1600 / Math.max(w, h) * 0 + 1 : 1, 1)
    const ms = performance.now() - t
    peak = Math.max(peak, process.memoryUsage().rss)
    console.log(`  develop ${name}: ${ms.toFixed(0)} ms, out ${out.length === data.length ? 'ok' : 'WRONG SIZE'}`)
  }
  const t = performance.now(); const st = JSON.parse(m.stats(data, w, h)); console.log(`  stats: ${(performance.now() - t).toFixed(0)} ms, clip ${JSON.stringify(st.clip)}`)
  const t2 = performance.now(); const a = JSON.parse(m.auto_tone(data, w, h, '{}')); console.log(`  auto: ${(performance.now() - t2).toFixed(0)} ms → exposure ${a.exposure} contrast ${a.contrast} highlights ${a.highlights} shadows ${a.shadows} whites ${a.whites} blacks ${a.blacks}`)
  clearInterval(tick)
  console.log(`  peak rss (sampled) ${(peak / 1e6).toFixed(0)} MB; wasm memory ${(m.__wasm?.memory?.buffer?.byteLength / 1e6 || 0).toFixed(0)} MB`)
}
main().catch((e) => { console.error(e); process.exit(1) })
