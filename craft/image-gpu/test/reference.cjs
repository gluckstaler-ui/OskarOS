// The CPU renders against-cpu.js compares with: node craft/image-gpu/test/reference.cjs <photo> [session]
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process')
const sharp = require(path.join(process.cwd(), 'node_modules/sharp'))
const D = path.join('public', process.argv[3] || 'canvas-e2e', '.cr-check')
const sets = {
  basic: { temperature: 12, tint: -4, exposure: 0.35, contrast: 22, whites: 25, blacks: -18, vibrance: 20, saturation: 5 },
  spatial: { highlights: -45, shadows: 38, clarity: 30, texture: 25, dehaze: 18, whites: 15, blacks: -10 },
  all: { temperature: 8, exposure: 0.2, contrast: 15, highlights: -30, shadows: 25, whites: 12, blacks: -8, texture: 15, clarity: 18, dehaze: 10, vibrance: 15, hslSat: [0, 30, 0, 0, -40, 0, 0, 0], gradeShadows: { hue: 220, sat: 25, lum: 0 }, sharpenAmount: 40, noiseLuminance: 15, vignetteAmount: -25, grainAmount: 20 },
  calibration: { exposure: 0.3, calibrationHue: [10, 0, -20], calibrationSat: [20, 0, -10], shadowTint: 15, contrast: 12, clarity: 15 },
}
;(async () => {
  fs.mkdirSync(D, { recursive: true })
  const { data, info } = await sharp(process.argv[2]).ensureAlpha().raw().toBuffer({ resolveWithObject: true }), cpu = {}
  fs.writeFileSync(`${D}/mid.rgba`, data)
  for (const [k, s] of Object.entries(sets)) {
    fs.writeFileSync(`${D}/${k}.json`, JSON.stringify(s))
    const t = Date.now()
    execFileSync('craft/image/target/release/craft-image', ['develop', `${D}/mid.rgba`, `${info.width}`, `${info.height}`, `${D}/${k}.json`, `${D}/mid-${k}.rgba`, '1'])
    cpu[k] = Date.now() - t
  }
  fs.writeFileSync(`${D}/plan.json`, JSON.stringify({ out: { mid: { w: info.width, h: info.height, cpu } }, sets }))
  for (const f of ['against-cpu.js', 'timing.js']) fs.copyFileSync(path.join(__dirname, f), `${D}/${f}`)
  console.log(`${D}: ${Object.keys(sets).length} renders of ${info.width} × ${info.height}`)
})()
