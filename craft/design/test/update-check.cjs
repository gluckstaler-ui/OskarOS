// The check an upstream update must pass before craft/update.sh keeps it (decision D6):
//  1. the new design module opens every working copy of the test session (files the old engine saved);
//  2. the new editor starts on the canvas page and shows the vibe as frames;
//  3. two small pages (present-board.html, present-deck.html) are converted on the new engine and played: the
//     same real clicks, typing, drags and keys on the page and in Present, the pictures compared after each;
//  4. the way back (BUILD HTML): a headline changed in a working copy is found by the canvas-to-HTML diff
//     (scripts/ds-worker.cjs, what app/api/canvas/sync-html hands WebDev), with the page element it belongs to.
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
  const puppeteer = require(path.join(ROOT, 'node_modules/puppeteer')), sharp = require(path.join(ROOT, 'node_modules/sharp'))
  // CHROMIUM_BIN: the browser lib/cli-paths.ts names first (the mini has no puppeteer download) — practice 7dd0768
  // the same lookup as lib/cli-paths.ts (findBinary('chromium')), then puppeteer's own download
  const executablePath = [process.env.CHROMIUM_BIN, '/Applications/Chromium.app/Contents/MacOS/Chromium', '/opt/homebrew/bin/chromium', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/snap/bin/chromium']
    .find((p) => p && require('fs').existsSync(p))
  // no emulated viewport: a page without a copy measures itself in a window of its own, and that window resizes itself
  const b = await puppeteer.launch({ headless: true, executablePath, defaultViewport: null, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-webgl', '--enable-unsafe-webgpu', '--window-size=2100,1200', '--screen-info={2560x1440}'] })
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), errors = []
  /** The page on the canvas, measured and converted first when it has no copy. */
  const canvas = async (page) => {
    const p = await b.newPage()
    p.on('pageerror', (e) => errors.push(`${page}: ${String(e).slice(0, 200)}`))
    await p.goto(`${BASE}/canvas/${S}/${page}?control&webgl`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    let ready = false, said = ''
    for (let i = 0; i < 300 && !ready && !/Couldn't/.test(said); i++) {
      ready = await p.evaluate(() => !!window.figcraft && !document.getElementById('canvas-status')).catch(() => false)
      said = await p.evaluate(() => document.getElementById('canvas-status')?.innerText || '').catch(() => '')
      if (!ready) await sleep(1000)
    }
    return { p, ready, said: ready ? '' : said.replace(/\s+/g, ' ').slice(0, 160) }
  }
  try {
    const t0 = Date.now(), { p, ready, said } = await canvas(PAGE)
    check(ready, 'the editor starts on the canvas page and opens the vibe', { secs: Math.round((Date.now() - t0) / 1000), ...(said && { said }) })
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
    await p.close()

    // 3 · converted on the new engine, then played in Present beside the page itself
    const W = 1440, H = 900, BAR = 40 // the editor's tab bar over the player
    const convert = async (page) => {
      const copy = path.join(FIG, page.replace('.html', '.figcraft'))
      fs.copyFileSync(path.join(__dirname, page), path.join(ROOT, 'public', S, page))
      fs.rmSync(copy, { force: true })
      const c = await canvas(page)
      await c.p.close()
      check(c.ready && fs.existsSync(copy), `${page} is converted on the new engine`, c.said || { MB: fs.existsSync(copy) ? +(fs.statSync(copy).size / 1e6).toFixed(2) : 0 })
      return fs.existsSync(copy) ? copy : null
    }
    const present = async (copy, scale) => {
      const fc = await b.newPage()
      fc.on('pageerror', (e) => errors.push(`Present: ${String(e).slice(0, 200)}`))
      await fc.setViewport({ width: W, height: H + BAR })
      await fc.goto(`${BASE}/__figcraft__/index.html?control&webgl`, { waitUntil: 'domcontentloaded' })
      for (let i = 0; i < 120 && !(await fc.evaluate(() => !!window.figcraft?.openFile)); i++) await sleep(500)
      for (const f of fs.readdirSync(path.join(FIG, 'fonts')).filter((x) => /^Inter.*\.(ttf|otf)$/i.test(x))) await fc.evaluate((d) => window.figcraft.execute('text.loadFont', { data: d }).catch(() => 0), fs.readFileSync(path.join(FIG, 'fonts', f)).toString('base64'))
      await fc.evaluate(async (d) => { await window.figcraft.openFile('check.figcraft', Uint8Array.from(atob(d), (c) => c.charCodeAt(0))) }, fs.readFileSync(copy).toString('base64'))
      await fc.evaluate((scale) => window.figcraft.execute('proto.presentOptions', { scale, deviceFrame: false, hideUi: true, hotspotHints: false }), scale)
      await fc.evaluate(() => window.figcraft.execute('proto.present', {}))
      await sleep(4000)
      return fc
    }
    const raw = (png, top) => sharp(Buffer.from(png)).extract({ left: 0, top, width: W, height: H }).removeAlpha().raw().toBuffer()
    const differ = (x, y) => { let d = 0; for (let i = 0; i < x.length; i += 3) if (Math.abs(x[i] - y[i]) + Math.abs(x[i + 1] - y[i + 1]) + Math.abs(x[i + 2] - y[i + 2]) > 90) d++; return +(300 * d / x.length).toFixed(2) }

    const board = await convert('present-board.html')
    if (board) {
      const html = await b.newPage()
      await html.setViewport({ width: W, height: H })
      await html.goto(`${BASE}/${S}/present-board.html`, { waitUntil: 'networkidle2' })
      const fc = await present(board, 'actual')
      const both = async (act) => { for (const [pg, dy] of [[html, 0], [fc, BAR]]) { await pg.bringToFront(); await act(pg, dy); await sleep(900) } }
      const at = (sel) => html.evaluate((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } }, sel)
      let last = null
      const step = async (what, act) => {
        await act()
        const x = await raw(await html.screenshot(), 0), y = await raw(await fc.screenshot(), BAR)
        const off = differ(x, y), moved = last ? Math.min(differ(x, last[0]), differ(y, last[1])) : 100
        check(off < 1 && moved > 0.15, `Present: ${what}`, { differs: off + '%', changed: moved + '%' }) // it looks like the page, and the step did something on both
        if (off >= 1 || moved <= 0.15) await sharp({ create: { width: W * 2, height: H, channels: 3, background: '#f0f' } }).composite([{ input: x, raw: { width: W, height: H, channels: 3 }, left: 0, top: 0 }, { input: y, raw: { width: W, height: H, channels: 3 }, left: W, top: 0 }]).png().toFile(path.join(FIG, `present-check-${results.length}.png`))
        last = [x, y]
      }
      const click = async (sel) => { const p = await at(sel); await both((pg, dy) => pg.mouse.click(p.x, p.y + dy)) }
      const away = () => both((pg) => pg.mouse.move(W - 4, H - 4))
      await step('the first screen', away)
      const hot = await at('.hot')
      await step('a hover changes the tile', () => both((pg, dy) => pg.mouse.move(hot.x, hot.y + dy)))
      await step('and back', away)
      await step('a click opens the dialog', async () => { await click('#open'); await away() })
      await step('its button closes it', async () => { await click('#close'); await away() })
      await step('typing filters the lists, the counts follow', async () => { await click('input'); await both((pg) => pg.keyboard.type('bern', { delay: 50 })); await html.evaluate(() => document.activeElement.blur()); await away() })
      await step('clearing it brings the cards back', async () => { const p = await at('input'); await html.bringToFront(); await html.mouse.click(p.x, p.y); await both(async (pg) => { for (let i = 0; i < 4; i++) { await pg.keyboard.press('Backspace'); await sleep(120) } }); await html.evaluate(() => document.activeElement.blur()); await away() })
      const from = await at('[data-list=new] article'), to = await at('[data-list=won]')
      await step('a card dragged to the other list stays there', async () => {
        await html.evaluate(async (a, z) => { // Chrome's own drag needs a real mouse: the page gets the events it listens to
          const el = document.elementFromPoint(a.x, a.y).closest('[draggable=true]'), list = document.querySelector('[data-list=won]'), dataTransfer = new DataTransfer()
          const ev = (t, e) => e.dispatchEvent(new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer, clientX: z.x, clientY: z.y }))
          ev('dragstart', el); await new Promise((r) => setTimeout(r, 80)); ev('dragover', list); ev('drop', list); ev('dragend', el)
        }, from, to)
        await fc.bringToFront(); await fc.mouse.move(from.x, from.y + BAR); await fc.mouse.down(); await sleep(80)
        for (let k = 1; k <= 12; k++) { await fc.mouse.move(from.x + (to.x - from.x) * k / 12, from.y + (to.y + 120 - from.y) * k / 12 + BAR); await sleep(30) }
        await sleep(200); await fc.mouse.up(); await sleep(900); await away()
      })
      await html.close(); await fc.close()
    }

    const deck = await convert('present-deck.html')
    if (deck) {
      const fc = await present(deck, 'fit')
      const SLIDES = { 1: [31, 75, 209], 2: [209, 67, 31], 3: [31, 143, 75] } // the slides' colours in present-deck.html
      const on = async () => { const d = await sharp(Buffer.from(await fc.screenshot())).extract({ left: W / 2, top: 200, width: 1, height: 1 }).removeAlpha().raw().toBuffer(); return Number(Object.keys(SLIDES).find((k) => SLIDES[k].every((v, i) => Math.abs(v - d[i]) < 24)) || 0) }
      const went = [await on()]
      for (const key of ['ArrowRight', 'Space', 'ArrowRight', 'ArrowLeft', 'Home', 'End']) { await fc.keyboard.press(key); await sleep(900); went.push(await on()) }
      check(went.join() === '1,2,3,3,2,1,3', 'Present: the deck\'s keys go from slide to slide (→ Space → ← Home End)', went)
      await fc.close()
    }
    check(errors.length === 0, 'no page errors', errors.slice(0, 3))
  } finally { await b.close() }

  // 4 · the way back: an edit on the canvas reaches the HTML side
  try {
    const src = path.join(FIG, PAGE.replace('.html', '.figcraft')), tmp = path.join(require('os').tmpdir(), `update-check-${process.pid}.figcraft`)
    const h = d.open(new Uint8Array(fs.readFileSync(src)))
    // a text the walk anchored to a page element: the first one with a selector and some words
    const anchors = JSON.parse(d.anchors(h)).filter(a => a.oskar && a.oskar.selector && /text/i.test(a.type))
    const target = anchors[0]
    if (!target) throw new Error('no anchored text in ' + PAGE)
    d.edit_batch(h, JSON.stringify([{ command: 'text.set', params: { id: target.id, characters: 'Changed by the update check' } }]))
    fs.writeFileSync(tmp, Buffer.from(d.save(h)))
    d.close(h)
    const out = tmp + '.json'
    require('child_process').execFileSync(process.execPath, [path.join(ROOT, 'scripts/ds-worker.cjs'), JSON.stringify({ action: 'diff', sessionId: S, sessionDir: path.join(ROOT, 'public', S), page: PAGE, workingCopyPath: tmp, resultPath: out })], { cwd: ROOT, timeout: 180000, stdio: 'pipe' })
    const diff = JSON.parse(fs.readFileSync(out, 'utf8')), found = (diff.changes || []).find(c => c.nodeId === target.id)
    check(!!found && found.selector === target.oskar.selector, 'the way back: a headline changed on the canvas is found, with its page element', found ? { selector: found.selector, kind: found.kind, changes: diff.changeCount } : { changes: diff.changeCount, wanted: target.oskar.selector })
    fs.rmSync(tmp, { force: true }); fs.rmSync(out, { force: true })
  } catch (e) { check(false, 'the way back: a headline changed on the canvas is found, with its page element', String(e).slice(0, 300)) }

  const failed = results.filter(r => !r).length
  console.log(`\n${results.length - failed}/${results.length} passed`)
  process.exit(failed ? 1 : 0)
})().catch(e => { console.error(e); process.exit(2) })
