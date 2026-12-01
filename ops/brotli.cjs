#!/usr/bin/env node
// ops/brotli.cjs <file>… — <file>.br next to each file, Brotli quality 11 (what `brotli -q 11 -k` wrote).
// Node's own encoder, so craft/build.sh builds the same on the MacBook, the hub and the mini — the hub has
// no brotli command (1 Dec 2026). Large window (lgwin 24, the CLI's default) for the multi-MB wasm files.
const zlib = require('node:zlib')
const fs = require('node:fs')
for (const f of process.argv.slice(2)) {
  const src = fs.readFileSync(f)
  const out = zlib.brotliCompressSync(src, {
    params: {
      [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
      [zlib.constants.BROTLI_PARAM_LGWIN]: 24,
      [zlib.constants.BROTLI_PARAM_SIZE_HINT]: src.length,
    },
  })
  fs.writeFileSync(f + '.br', out)
}
