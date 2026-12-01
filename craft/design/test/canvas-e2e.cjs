// The canvas loop end to end, as Ralph clicks it, in headless Chrome against the running server.
// Session public/canvas-e2e (two FalCaMel vibes, copied; throwaway). Every step checks the disk.
//   node craft/design/test/canvas-e2e.cjs [--steps=1,2,3,4,5,6,7] [--base=http://localhost:3000]
// Steps: 1 Gallery → Edit on Canvas · 2 edit + ⌘S → diff · 3 switcher → other vibe in place, saves land
// right · 4 Generate Design System · 5 Publish System · 6 BUILD HTML → WebDev → page and canvas follow
// (runs a real WebDev job) · 7 chat from the canvas carries the canvas context → CD answers (real CD turn).
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process')
const ROOT = path.resolve(__dirname, '../../..')
const puppeteer = require(path.join(ROOT, 'node_modules/puppeteer'))
const arg = k => (process.argv.find(a => a.startsWith(`--${k}=`)) || '').split('=')[1]
const BASE = arg('base') || 'http://localhost:3000'
const STEPS = (arg('steps') || '1,2,3,4,5').split(',').map(Number)
const S = 'canvas-e2e', DIR = path.join(ROOT, 'public', S), FIG = path.join(DIR, 'figma')
const P1 = 'vibe-1-qahwa-landing.html', P3 = 'vibe-3-haboob-landing.html'
const copyOf = p => path.join(FIG, p.replace(/\.html$/, '.figcraft'))
const mtime = f => (fs.existsSync(f) ? fs.statSync(f).mtimeMs : 0)
const sleep = ms => new Promise(r => setTimeout(r, ms))
const results = []
const check = (step, ok, what, detail) => { results.push({ step, ok, what, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${step}  ${what}${detail ? '  · ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 300) : ''}`) }
const status = async () => (await (await fetch(`${BASE}/api/canvas/status?sessionId=${S}`)).json())
const vibeStatus = async p => (await status()).vibes.find(v => v.page === p)?.status
function diff(page) {
  const out = path.join(require('os').tmpdir(), `e2e-diff-${process.pid}.json`)
  execFileSync(process.execPath, [path.join(ROOT, 'scripts/ds-worker.cjs'), JSON.stringify({ action: 'diff', sessionId: S, sessionDir: DIR, page, workingCopyPath: copyOf(page), resultPath: out })], { cwd: ROOT })
  return JSON.parse(fs.readFileSync(out, 'utf8'))
}
async function waitFor(fn, ms, every = 500) { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await sleep(every) } return null }
async function canvasReady(page, ms = 180000) {
  return waitFor(async () => page.evaluate(() => {
    const gate = [...document.querySelectorAll('[role=dialog] button')].find(b => /OPEN WITHOUT/.test(b.innerText))
    if (gate) gate.click() // headless can't grant the Mac's fonts: open without them, as the gate offers
    return !!window.figcraft && !document.getElementById('canvas-status') && !document.querySelector('[role=dialog]')
  }).catch(() => false), ms, 1000)
}
const inspect = page => page.evaluate(() => window.figcraft.request('document.inspect'))
async function clickText(page, re, scope = 'button') {
  return page.evaluate((src, scope) => { const r = new RegExp(src, 'i'); const b = [...document.querySelectorAll(scope)].find(x => r.test(x.innerText || x.title || '')); if (b) { b.click(); return b.innerText.trim().slice(0, 60) } return null }, re.source, scope)
}
async function saveCanvas(page) {
  // ⌘S as Ralph saves: focus on the canvas, then the shortcut
  const box = await page.$eval('#figcraft_canvas', c => { const r = c.getBoundingClientRect(); return { x: r.x + r.width * 0.6, y: r.y + r.height * 0.85 } })
  await page.mouse.click(box.x, box.y)
  await page.keyboard.down('Meta'); await page.keyboard.press('s'); await page.keyboard.up('Meta')
}
const openSwitcher = page => page.evaluate(() => { const b = document.querySelector('button[title^="Switch between Design System"]'); if (b) b.click(); return !!b })
const menuClick = (page, re) => page.evaluate(src => { const r = new RegExp(src, 'i'); const b = [...document.querySelectorAll('[role=menu] button')].find(x => r.test(x.innerText)); if (b) { b.click(); return b.innerText.trim().replace(/\s+/g, ' ').slice(0, 60) } return null }, re.source)
async function findText(page, re) {
  return page.evaluate(async src => { const r = new RegExp(src, 'i'); const d = await window.figcraft.request('document.inspect'); let hit = null; const walk = n => { if (!hit && n.characters && r.test(n.characters)) hit = { id: n.id, characters: n.characters }; (n.children || []).forEach(walk) }; walk(d.pages[0].children[0]); return hit }, re.source)
}

;(async () => {
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-webgl'] })
  const page = await browser.newPage()
  await page.setViewport({ width: 1600, height: 1000 })
  const errors = []
  page.on('pageerror', e => errors.push(String(e).slice(0, 200)))
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)) })
  const t0 = Date.now()
  let edited = null
  if (process.argv.includes('--fresh')) {
    // a clean session: no working copies, no design system, the two original pages back
    fs.rmSync(FIG, { recursive: true, force: true })
    for (const f of ['tokens.css', 'DESIGN-SYSTEM.md']) fs.rmSync(path.join(DIR, f), { force: true })
    for (const f of fs.readdirSync(DIR)) if (/\.(changes|context)\.json$/.test(f)) fs.rmSync(path.join(DIR, f))
    for (const p of [P1, P3]) fs.copyFileSync(path.join(ROOT, 'public/2026-01-26-falcamel-cafe', p), path.join(DIR, p))
    console.log('fresh session')
  }

  if (STEPS.includes(1)) {
    await page.evaluateOnNewDocument(s => { localStorage.setItem('oskar-layout-mode', 'gallery'); localStorage.setItem('oskar-session-id', s) }, S)
    await page.goto(`${BASE}/?session=${S}`, { waitUntil: 'domcontentloaded' })
    const cards = await waitFor(() => page.evaluate(() => document.querySelectorAll('.vibe-card-wrapper').length || 0), 60000)
    check(1, cards === 2, 'Gallery shows the two vibes', { cards })
    const clicked = await page.evaluate(() => { const c = [...document.querySelectorAll('.vibe-card-wrapper')].find(w => /QAHWA/i.test(w.innerText)); const b = c && [...c.querySelectorAll('button')].find(x => /Edit on Canvas/i.test(x.innerText)); if (b) { b.click(); return true } return false })
    check(1, clicked, 'Edit on Canvas on the QAHWA card')
    await page.waitForFunction(() => location.pathname.startsWith('/canvas/'), { timeout: 30000 }).catch(() => {})
    const ready = await canvasReady(page)
    const d = ready && (await inspect(page))
    check(1, page.url().includes(P1) && /Qahwa/i.test(d?.name || '') && d?.pages?.[0]?.children?.length === 3, 'canvas opens QAHWA with three widths', { url: page.url().replace(BASE, ''), doc: d?.name, frames: d?.pages?.[0]?.children?.map(c => c.name) })
    check(1, fs.existsSync(copyOf(P1)) && (await vibeStatus(P1)) === 'synced', 'working copy on disk, status Synced', await vibeStatus(P1))
  }

  if (STEPS.includes(2)) {
    if (!page.url().includes('/canvas/')) { await page.goto(`${BASE}/canvas/${S}/${P1}?control&webgl`); await canvasReady(page) }
    await sleep(3000) // a person's pace: the status pill counts a save within 2 s of the walk as the walk's own write
    const hit = await findText(page, /ready to go home|neither are we|pouring/)
    const before = mtime(copyOf(P1))
    if (hit) {
      edited = { page: P1, text: 'Canvas e2e: the edited line' }
      await page.evaluate((id, t) => window.figcraft.execute('node.set', { ids: [id], props: { characters: t } }), hit.id, edited.text)
      // and the hero block's gap +24 at Desktop: a layout change WebDev has to put in that width's rule
      edited.gap = await page.evaluate(async id => {
        const n = await window.figcraft.request('node.get', { id }).catch(() => null)
        const parent = n && (n.parent ?? n.parentId)
        if (parent == null) return null
        const p = await window.figcraft.request('node.get', { id: parent })
        const gap = (p.layout && (p.layout.gap ?? p.layout.itemSpacing)) ?? null
        if (gap == null) return null
        await window.figcraft.execute('node.set', { ids: [parent], props: { gap: gap + 24 } })
        return { parent, before: gap, after: gap + 24 }
      }, hit.id)
      await saveCanvas(page)
    }
    const saved = await waitFor(() => mtime(copyOf(P1)) > before, 15000)
    check(2, !!hit && !!saved, '⌘S writes the working copy', hit && { layer: hit.characters.slice(0, 40), gap: edited && edited.gap })
    const dd = diff(P1)
    const textChange = dd.changes.find(c => (c.details?.properties || []).some(p => p.property === 'text' && String(p.after).includes('Canvas e2e')))
    check(2, !!textChange && !!textChange.selector, 'the diff lists the text edit with its page selector', { changeCount: dd.changeCount, selector: textChange?.selector, frames: dd.frameSummaries?.map(f => `${f.name}:${f.changeCount}`) })
    // nothing outside the edited section: a layer re-measured elsewhere is a change nobody made
    const section = (textChange?.selector || '').split(' > ').slice(0, 2).join(' > ')
    const phantom = dd.changes.filter(c => c.selector && !c.selector.startsWith(section))
    check(2, phantom.length === 0, 'no changes outside the edited section', phantom.slice(0, 4).map(c => `${c.selector} ${(c.details?.properties || []).map(p => p.property).join(',')}`))
    check(2, (await vibeStatus(P1)) === 'canvas-edited', 'status Canvas edited', await vibeStatus(P1))
  }

  if (STEPS.includes(3)) {
    const v1Before = mtime(copyOf(P1))
    await openSwitcher(page)
    await sleep(500)
    await menuClick(page, /HABOOB/)
    const switched = await waitFor(async () => {
      await page.evaluate(() => { const g = [...document.querySelectorAll('[role=dialog] button')].find(b => /OPEN WITHOUT/.test(b.innerText)); if (g) g.click() })
      const d = await inspect(page).catch(() => null)
      return d && /Haboob/i.test(d.name) && !(await page.$('#canvas-status')) ? d : null
    }, 180000, 1000)
    await canvasReady(page, 30000)
    const tabs = await page.evaluate(() => window.figcraft.execute('doc.list', {})).catch(() => null)
    check(3, !!switched && page.url().includes(P3), 'switcher opens HABOOB in place (no reload)', { url: page.url().replace(BASE, ''), tabs: (tabs?.result || tabs)?.length })
    const hit = await findText(page, /\w{4,}/)
    const before3 = mtime(copyOf(P3))
    if (hit) { await page.evaluate(id => window.figcraft.execute('node.set', { ids: [id], props: { characters: 'Canvas e2e: haboob edit' } }), hit.id); await saveCanvas(page) }
    const saved3 = await waitFor(() => mtime(copyOf(P3)) > before3, 15000)
    check(3, !!saved3 && mtime(copyOf(P1)) === v1Before, "HABOOB's save lands in HABOOB's copy, QAHWA's untouched")
  }

  if (STEPS.includes(4)) {
    const dsFile = path.join(FIG, 'design-system.figcraft'), before = mtime(dsFile)
    await openSwitcher(page)
    await sleep(500)
    const clicked = await menuClick(page, /Generate Design System|Regenerate Design System/)
    const made = await waitFor(() => mtime(dsFile) > before, 600000, 2000)
    const opened = made && (await waitFor(async () => { const d = await inspect(page).catch(() => null); return d && /design|system/i.test(d.name) ? d : null }, 120000, 1000))
    const meta = fs.existsSync(path.join(FIG, 'design-system.meta.json')) ? JSON.parse(fs.readFileSync(path.join(FIG, 'design-system.meta.json'), 'utf8')) : null
    check(4, !!clicked && !!made, 'Generate Design System writes figma/design-system.figcraft', { clicked, secs: Math.round((Date.now() - t0) / 1000) })
    check(4, fs.existsSync(path.join(DIR, 'tokens.css')) && fs.existsSync(path.join(DIR, 'DESIGN-SYSTEM.md')), 'tokens.css and DESIGN-SYSTEM.md at the session root')
    check(4, !!opened, 'the design system opens on the canvas', { doc: opened?.name, pages: opened?.pages?.map(p => p.name), counts: meta?.counts })
  }

  if (STEPS.includes(5)) {
    const tokens = path.join(DIR, 'tokens.css'), before = mtime(tokens)
    const clicked = await clickText(page, /Publish System|Publish/)
    const done = await waitFor(() => mtime(tokens) > before, 180000, 1000)
    const notice = await page.evaluate(() => document.querySelector('[role=status]')?.innerText || '')
    check(5, !!clicked && !!done, 'Publish System rewrites tokens.css', { clicked, notice: notice.slice(0, 200) })
  }

  if (STEPS.includes(6)) {
    // BUILD HTML: a real WebDev job on the throwaway session's QAHWA page
    await page.goto(`${BASE}/canvas/${S}/${P1}?control&webgl`); await canvasReady(page)
    const html = path.join(DIR, P1), before = mtime(html)
    // Oskar's main page open beside it, in BRIEF: the build card shows there
    const main = await browser.newPage()
    await main.setViewport({ width: 1600, height: 1000 })
    await main.evaluateOnNewDocument(s => { localStorage.setItem('oskar-layout-mode', '2-panel'); localStorage.setItem('oskar-session-id', s) }, S)
    await main.goto(`${BASE}/?session=${S}`, { waitUntil: 'domcontentloaded' })
    await sleep(6000)
    await page.bringToFront()
    const clicked = await clickText(page, /BUILD HTML/)
    const dispatched = await waitFor(() => page.evaluate(() => document.querySelector('[role=status]')?.innerText || '').then(t => /WebDev|Building|dispatch/i.test(t) ? t : null), 60000)
    check(6, !!clicked && !!dispatched, 'BUILD HTML hands the edits to WebDev', dispatched && dispatched.slice(0, 160))
    const rewritten = await waitFor(() => mtime(html) > before, 900000, 5000)
    const hasText = rewritten && fs.readFileSync(html, 'utf8').includes('Canvas e2e: the edited line')
    check(6, !!rewritten && hasText, 'WebDev rewrote the page with the canvas edit', { secs: Math.round((Date.now() - t0) / 1000) })
    const cmp = await (await fetch(`${BASE}/api/mcp/canvas`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: S, action: 'compare', page: P1 }) })).json()
    const r = cmp.result || {}
    check(6, r.clean === true, 'the rewritten page matches the edited canvas (design_compare clean)', { frames: (r.frames || []).map(f => `${f.name}: ${f.newDifferences.length} new, ${f.textMismatches.length} text`), first: (r.frames || []).flatMap(f => f.newDifferences.map(d => d.selector)).slice(0, 3) })
    const log = fs.existsSync(path.join(DIR, 'BUILD.md')) ? fs.readFileSync(path.join(DIR, 'BUILD.md'), 'utf8').slice(-1500) : ''
    check(6, /design_compare|clean/i.test(log), "WebDev ran design_compare and logged it", log.split('\n').filter(l => /compare|clean/i.test(l)).slice(-2).join(' / '))
    // Done in the chat, then the canvas offers the new page; Ralph reloads it
    const done = await waitFor(() => page.evaluate(() => /Synced canvas edits|Built/i.test(document.body.innerText)), 120000, 2000)
    const working = await page.evaluate(() => /WebDev is working on/i.test(document.body.innerText))
    check(6, !!done && working, 'the canvas chat shows Working, then Done')
    const cardText = () => main.evaluate(() => { const c = [...document.querySelectorAll('[class*=build], .tool-card')].find(x => /BUILD HTML/i.test(x.innerText)); return c ? c.innerText.toLowerCase().replace(/\s+/g, ' ') : null })
    const card = await cardText()
    const ladder = card && card.split('milestones')[0]
    check(6, !!ladder && /working/.test(ladder) && /done/.test(ladder) && !/verify|queued/.test(ladder), 'the build card on the main page: Working → Done only', ladder && ladder.slice(0, 160))
    const finished = await waitFor(async () => { const c = await cardText(); return c && !/cancel/.test(c) ? c : null }, 60000, 2000)
    check(6, !!finished, 'the main page card reaches Done (no Cancel left)', (finished || (await cardText()) || '').slice(0, 160))
    await main.close()
    const offered = await waitFor(() => page.evaluate(() => { const b = [...document.querySelectorAll('[role=status] button, button')].find(x => /Reload updated page/i.test(x.innerText)); if (b) { b.click(); return true } return false }), 120000, 2000)
    await sleep(2000)
    await canvasReady(page)
    const prev = fs.existsSync(copyOf(P1).replace(/\.figcraft$/, '.prev.figcraft'))
    const hit = await findText(page, /Canvas e2e: the edited line/).catch(() => null)
    check(6, !!offered && !!hit && prev && (await vibeStatus(P1)) === 'synced', 'Reload updated page: a fresh copy of the new page, the edited one kept as .prev, status Synced', { offered, prev, status: await vibeStatus(P1) })
  }

  if (STEPS.includes(7)) {
    if (!page.url().includes('/canvas/')) { await page.goto(`${BASE}/canvas/${S}/${P1}?control&webgl`); await canvasReady(page) }
    let body = null
    page.on('request', r => { if (r.url().includes('/api/ask-cd') && r.method() === 'POST') body = r.postData() })
    // select the hero headline on the canvas, as a click on it would
    const h1 = await findText(page, /ready to go home|edited line/)
    if (h1) await page.evaluate(id => window.figcraft.execute('select.set', { ids: [id] }), h1.id)
    await sleep(1500)
    const sessionMd = path.join(DIR, 'SESSION.md'), lenBefore = fs.readFileSync(sessionMd, 'utf8').length
    await page.focus('textarea')
    await page.keyboard.type('Canvas e2e: which layer do I have selected? Quote its text.')
    await page.keyboard.press('Enter')
    await waitFor(() => body, 15000)
    const ctx = body && JSON.parse(body).canvasContext
    check(7, !!ctx && ctx.selectedNodes?.some(n => n.id === h1?.id), 'the chat message carries the canvas context with the selected layer', ctx && { activeDoc: ctx.activeDoc, file: ctx.file, selected: ctx.selectedNodes?.map(n => n.name || n.id) })
    const reply = await waitFor(() => { const tail = fs.readFileSync(sessionMd, 'utf8').slice(lenBefore); const m = tail.split(/#### |### /).find(x => /cd-reply|CD \|/.test(x)); return m || null }, 240000, 3000)
    const names = reply && h1 && reply.includes(h1.characters.slice(0, 12))
    check(7, !!names, 'CD answers naming the selected layer', reply && reply.replace(/\s+/g, ' ').slice(0, 220))
  }

  check('-', errors.length === 0, 'no page errors', errors.slice(0, 5))
  await browser.close()
  const failed = results.filter(r => !r.ok).length
  console.log(`\n${results.length - failed}/${results.length} passed in ${Math.round((Date.now() - t0) / 1000)} s`)
  process.exit(failed ? 1 : 0)
})().catch(e => { console.error(e); process.exit(2) })
