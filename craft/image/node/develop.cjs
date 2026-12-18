// The Camera Raw develop + PhotoCraft PSD/Matting CLI in Node, for saves where the native program
// isn't (the hub): exact same command line as craft/image's `craft-image` (copied to scripts/craft-image/).
const fs = require('fs')
const m = require('./craft_image.js')
const args = process.argv.slice(2)
const cmd = args[0]

if (cmd === 'version') {
  console.log(m.version())
} else if (cmd === 'develop' && args[5]) {
  const [, input, w, h, settings, output, seed = '1'] = args
  fs.writeFileSync(output, m.develop(fs.readFileSync(input), Number(w), Number(h), fs.readFileSync(settings, 'utf8'), 1, Number(seed)))
  console.log(m.version())
} else if (cmd === 'pack-psd' && args.length >= 4) {
  const spec = fs.readFileSync(args[1], 'utf8')
  const outPath = args[2]
  const bufs = args.slice(3).map((p) => fs.readFileSync(p))
  const concat = Buffer.concat(bufs)
  fs.writeFileSync(outPath, m.pack_psd(spec, concat))
  console.log(m.version())
} else if (cmd === 'read-psd' && args[2]) {
  fs.writeFileSync(args[2], m.read_psd(fs.readFileSync(args[1])))
  console.log(m.version())
} else if (cmd === 'trace' && args[5]) {
  fs.writeFileSync(args[5], m.trace_svg(fs.readFileSync(args[1]), Number(args[2]), Number(args[3]), args[4]))
  console.log(m.version())
} else if (cmd === 'defringe' && args.length >= 8) {
  const [, input, w, h, mode, radius, amount, output] = args
  const rgba = fs.readFileSync(input)
  const res =
    mode === 'white'
      ? m.remove_matte(rgba, Number(w), Number(h), true)
      : mode === 'black'
        ? m.remove_matte(rgba, Number(w), Number(h), false)
        : m.decontaminate(rgba, Number(w), Number(h), Number(radius) || 4, Number(amount) || 0.85)
  fs.writeFileSync(output, res)
  console.log(m.version())
} else if (cmd === 'refine-mask' && args.length >= 7) {
  const [, input, w, h, expand, feather, output] = args
  fs.writeFileSync(output, m.refine_mask(fs.readFileSync(input), Number(w), Number(h), Number(expand) || 0, Number(feather) || 0))
  console.log(m.version())
} else {
  console.error('usage: develop.cjs version | develop ... | pack-psd <spec.json> <out.psd> <layer0.rgba>... | read-psd <in.psd> <out.bin> | trace <in.rgba> <w> <h> <preset> <out.svg> | defringe ... | refine-mask ...')
  process.exit(2)
}
