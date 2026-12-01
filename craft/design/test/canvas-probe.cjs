// Can the canvas page run in headless Chrome? usage: node canvas-probe.cjs <url>
const path = require('path')
const puppeteer = require(path.resolve(__dirname, '../../../node_modules/puppeteer'))
;(async () => {
  const b = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--enable-unsafe-webgpu', '--use-angle=swiftshader', '--enable-webgl'] })
  const p = await b.newPage()
  await p.setViewport({ width: 1440, height: 900 })
  const logs = []
  p.on('console', m => { const t = m.text(); if (/figcraft|error|panic|wgpu|failed/i.test(t)) logs.push(t.slice(0, 200)) })
  p.on('pageerror', e => logs.push('pageerror ' + String(e).slice(0, 200)))
  const t0 = Date.now()
  await p.goto(process.argv[2], { waitUntil: 'domcontentloaded', timeout: 60000 })
  const ok = await p.waitForFunction(() => window.figcraft && !document.getElementById('canvas-status'), { timeout: 120000, polling: 500 }).then(() => true).catch(() => false)
  const info = await p.evaluate(async () => {
    const d = window.figcraft ? await window.figcraft.request('document.inspect').catch(e => ({ err: String(e) })) : null
    return { status: document.getElementById('canvas-status')?.textContent, doc: d && d.name, frames: d && d.pages && d.pages[0] && d.pages[0].children.map(c => c.name), notice: document.querySelector('[role=status]')?.innerText?.slice(0, 160), dialog: document.querySelector('[role=dialog]')?.innerText?.slice(0, 120) }
  })
  console.log(JSON.stringify({ ok, secs: Math.round((Date.now() - t0) / 1000), ...info, logs: logs.slice(0, 8) }, null, 1))
  await b.close()
})().catch(e => { console.error(e); process.exit(1) })
