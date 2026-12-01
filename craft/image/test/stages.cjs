// Time per control: which stages of the Camera Raw develop cost what, on a proxy.
//   node craft/image/test/stages.cjs <photo> [longSide=1600]
const path = require('path')
const sharp = require(path.join(process.cwd(), 'node_modules/sharp'))
const m = require(path.join(__dirname, '../target/node/craft_image.js'))
const ONE = {
  exposure: { exposure: 0.5 }, temperature: { temperature: 20 }, contrast: { contrast: 30 }, highlights: { highlights: -50 }, shadows: { shadows: 50 },
  whites: { whites: 20 }, blacks: { blacks: -20 }, texture: { texture: 30 }, clarity: { clarity: 30 }, dehaze: { dehaze: 30 },
  vibrance: { vibrance: 30 }, curve: { curveLights: 20 }, pointCurve: { pointCurve: [[0, 0], [128, 150], [255, 255]] },
  hsl: { hslSat: [0, 20, 0, 0, 0, 0, 0, 0] }, grade: { gradeShadows: { hue: 200, sat: 20, lum: 0 } },
  sharpen: { sharpenAmount: 50 }, noiseLum: { noiseLuminance: 30 }, noiseColor: { noiseColor: 30 }, vignette: { vignetteAmount: -30 },
  grain: { grainAmount: 30 }, calibration: { calibrationSat: [10, 0, 0] },
}
;(async () => {
  const [file, side = '1600'] = process.argv.slice(2)
  const { data, info } = await sharp(file).rotate().resize(+side, +side, { fit: 'inside' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  console.log(`${info.width} × ${info.height}`)
  for (const [k, s] of Object.entries(ONE)) {
    const t = performance.now()
    m.develop(data, info.width, info.height, JSON.stringify(s), 1, 1)
    console.log(`${k.padEnd(12)} ${(performance.now() - t).toFixed(0).padStart(6)} ms`)
  }
})()
