// «Restart Server» in Lotse · Overview, end to end in headless Chrome against the running server:
// the rail button → the Order 66 cinematic with «Execute Oskar Server Restart» → the server's process changes →
// the page comes back by itself. usage: node craft/design/test/restart-e2e.cjs [--base=http://localhost:3000]
const path = require('path'), { execSync } = require('child_process')
const ROOT = path.resolve(__dirname, '../../..')
const puppeteer = require(path.join(ROOT, 'node_modules/puppeteer'))
const BASE = (process.argv.find(a => a.startsWith('--base=')) || '--base=http://localhost:3000').slice(7)
const pid = () => { try { return execSync('lsof -t -nP -iTCP:3000 -sTCP:LISTEN').toString().trim().split('\n')[0] } catch { return null } }
const sleep = ms => new Promise(r => setTimeout(r, ms))
const results = []
const check = (ok, what, detail) => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${detail !== undefined ? '  · ' + JSON.stringify(detail).slice(0, 220) : ''}`) }

;(async () => {
  const b = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] })
  const p = await b.newPage()
  await p.setViewport({ width: 1600, height: 1000 })
  await p.evaluateOnNewDocument(() => { try { localStorage.setItem('crm-view', 'overview') } catch {} })
  const t0 = Date.now()
  await p.goto(`${BASE}/crm`, { waitUntil: 'domcontentloaded', timeout: 120000 })
  const btn = await p.waitForSelector('#fp-restart-server', { timeout: 120000 }).catch(() => null)
  check(!!btn, 'Lotse · Overview shows «Restart Server» in the rail', btn && (await p.$eval('#fp-restart-server', e => e.innerText.replace(/\s+/g, ' '))))
  const before = pid()
  await btn.click()
  const headline = await p.waitForFunction(() => /Execute Oskar Server Restart/i.test(document.body.innerText), { timeout: 30000 }).then(() => true).catch(() => false)
  check(headline, 'the cinematic shows «Execute Oskar Server Restart»')
  let after = null
  for (let i = 0; i < 90 && !(after && after !== before); i++) { await sleep(2000); after = pid() }
  check(!!after && after !== before, 'the server restarts (a new process listens)', { before, after })
  const back = await p.waitForFunction(() => !/Execute Oskar Server Restart/i.test(document.body.innerText) && !!document.querySelector('#fp-restart-server'), { timeout: 400000, polling: 2000 }).then(() => true).catch(() => false)
  check(back, 'the page comes back by itself, Lotse · Overview again', { secs: Math.round((Date.now() - t0) / 1000) })
  await b.close()
  const failed = results.filter(r => !r).length
  console.log(`\n${results.length - failed}/${results.length} passed`)
  process.exit(failed ? 1 : 0)
})().catch(e => { console.error(e); process.exit(2) })
