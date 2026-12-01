// The preview's cost by proxy size: light-only and all-sections develop, wasm, one thread.
const path = require('path')
const sharp = require(path.join(process.cwd(), 'node_modules/sharp'))
const m = require(path.join(__dirname, '../target/node/craft_image.js'))
const all = JSON.parse(require('fs').readFileSync(process.argv[3], 'utf8'))
;(async () => {
  for (const side of [480, 640, 900, 1200, 1600]) {
    const { data, info } = await sharp(process.argv[2]).rotate().resize(side, side, { fit: 'inside' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const row = [`${side}px ${info.width}×${info.height}`.padEnd(20)]
    for (const k of ['light', 'all']) {
      const t = performance.now(); m.develop(data, info.width, info.height, JSON.stringify(all[k]), side / 6016, 1); row.push(`${k} ${(performance.now() - t).toFixed(0)} ms`)
    }
    console.log(row.join('  '))
  }
})()
