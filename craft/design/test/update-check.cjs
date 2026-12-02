// The check an upstream update must pass before craft/update.sh keeps it (decision D6):
//  1. the new design module opens every working copy of the test session (files the old engine saved);
//  2. the new editor starts on the canvas page and shows the vibe as frames. The editor's VERSION is part
//     of a working copy's stamp, so this first open after a bump walks the page again: the walk, the
//     capture worker and import_page run on the new engine too.
// usage: node craft/design/test/update-check.cjs [--base=http://localhost:$PORT]    exit 0 = pass (PORT: the server's, 3000 when unset)
const fs = require('fs'), path = require('path')
const ROOT = path.resolve(__dirname, '../../..')
const BASE = (process.argv.find(a => a.startsWith('--base=')) || `--base=http://localhost:${process.env.PORT || '3000'}`).slice(7)
const S = 'canvas-e2e', PAGE = 'vibe-1-qahwa-landing.html', FIG = path.join(ROOT, 'public', S, 'figma')
const results = []
const check = (ok, what, detail) => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${detail !== undefined ? '  · ' + JSON.stringify(detail).slice(0, 240) : ''}`) }

;(async () => {
  // 1 · the design module, in Node, on files the old engine wrote
  const d = require(path.join(ROOT, 'scripts/craft/craft_design.js'))
  check(true, 'design module loads', d.version())
  const copies = fs.existsSync(FIG) ? fs.readdirSync(FIG).filter(f => f.endsWith('.figcraft') && !f.endsWith('.prev.figcraft')) : []
  check(copies.length > 0, `working copies to open in public/${S}/figma`, copies)
  for (const f of copies) {
    try {
      const h = d.open(new Uint8Array(fs.readFileSync(path.join(FIG, f))))
      const frames = JSON.parse(d.frames(h))
      d.close(h)
      check(frames.length > 0, `opens ${f}`, { frames: frames.length })
    } catch (e) { check(false, `opens ${f}`, String(e).slice(0, 200)) }
  }

  // 2 · the editor, on the canvas page (headless Chrome, WebGL through SwiftShader)
  const puppeteer = require(path.join(ROOT, 'node_modules/puppeteer'))
  // CHROMIUM_BIN: the browser lib/cli-paths.ts names first (the mini has no puppeteer download) — practice 7dd0768
  // the same lookup as lib/cli-paths.ts (findBinary('chromium')), then puppeteer's own download
  const executablePath = [process.env.CHROMIUM_BIN, '/Applications/Chromium.app/Contents/MacOS/Chromium', '/opt/homebrew/bin/chromium', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/snap/bin/chromium']
    .find((p) => p && require('fs').existsSync(p))
  const b = await puppeteer.launch({ headless: true, executablePath, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-webgl', '--enable-unsafe-webgpu'] })
  try {
    const p = await b.newPage()
    await p.setViewport({ width: 1440, height: 900 })
    const errors = []
    p.on('pageerror', e => errors.push(String(e).slice(0, 200)))
    const t0 = Date.now()
    await p.goto(`${BASE}/canvas/${S}/${PAGE}?control&webgl`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    let ready = false
    for (let i = 0; i < 240 && !ready; i++) {
      ready = await p.evaluate(() => !!window.figcraft && !document.getElementById('canvas-status')).catch(() => false)
      if (!ready) await new Promise(r => setTimeout(r, 1000))
    }
    check(ready, 'the editor starts on the canvas page and opens the vibe', { secs: Math.round((Date.now() - t0) / 1000) })
    if (ready) {
      const info = await p.evaluate(async () => {
        const doc = await window.figcraft.request('document.inspect', { allPages: true, depth: 2 })
        const served = await (await fetch('/__figcraft__/VERSION', { cache: 'no-store' })).text()
        // one canvas page per width (WP-INTERACTIVE-PROTOTYPES): the page's first frame is that width's screen
        return { frames: (doc.pages || []).map(pg => pg.children?.[0]?.name).filter(Boolean), served: served.trim() }
      })
      const built = fs.readFileSync(path.join(ROOT, 'public/__figcraft__/VERSION'), 'utf8').trim()
      check(info.served === built, 'the page serves the new editor', { served: info.served, built })
      check(info.frames.length >= 3, 'the vibe is on the canvas at its widths', info.frames)
    }
    check(errors.length === 0, 'no page errors', errors.slice(0, 3))
  } finally { await b.close() }

  const failed = results.filter(r => !r).length
  console.log(`\n${results.length - failed}/${results.length} passed`)
  process.exit(failed ? 1 : 0)
})().catch(e => { console.error(e); process.exit(2) })
