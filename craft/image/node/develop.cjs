// The Camera Raw develop in Node, for saves where the native program isn't (the hub): the same command
// line as craft/image's `craft-image` (craft/build.sh image copies this to scripts/craft-image/).
//   node scripts/craft-image/develop.cjs develop <in.rgba> <w> <h> <settings.json> <out.rgba> [seed]
// One thread, the whole photo in memory: a 24 MP photo takes about a minute and 2.2 GB.
const fs = require('fs')
const m = require('./craft_image.js')
const [cmd, input, w, h, settings, output, seed = '1'] = process.argv.slice(2)
if (cmd === 'version') {
  console.log(m.version())
} else if (cmd === 'develop' && output) {
  fs.writeFileSync(output, m.develop(fs.readFileSync(input), Number(w), Number(h), fs.readFileSync(settings, 'utf8'), 1, Number(seed)))
  console.log(m.version())
} else {
  console.error('usage: develop.cjs version | develop <in.rgba> <w> <h> <settings.json> <out.rgba> [seed]')
  process.exit(2)
}
