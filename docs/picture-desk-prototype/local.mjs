import { createRequire } from 'module'
import fs from 'fs'
const require = createRequire('/Users/ralphlengler/OskarOS/oskar-prototype/')
const puppeteer = require('puppeteer')
const S = '/private/tmp/claude-501/s/930044413436/scratchpad/'
const RT = S + 'claude-0/a/00000000-0000-0000-0000-000000000000/scratchpad/artifact-files/ea83a6f3-7916-4efe-9e6f-476dcfdf249b/artifact-type/dc-runtime.js'
const urls = JSON.parse(fs.readFileSync(S + 'urls3.json', 'utf8'))
const fileOf = { bg: 'bg.jpg', orig: 'orig.jpg', bgNoDallah: 'bg-nodallah.jpg', bBg: 'b-bg.jpg', back: 'back.jpg', blackcat: 'blackcat.webp', falcon: 'falcon.webp', camel: 'camel.webp', sofa: 'sofa.webp', cat: 'cat.webp', man: 'man.webp', logo: 'logo.webp', camelBlue: 'camel-blue.webp', wings: 'wings.webp', manFit: 'man-fitted.webp', dallahCut: 'dallah.webp', bBlackcat: 'b-blackcat.webp', bFalcon: 'b-falcon.webp', bCamel: 'b-camel.webp', bSofa: 'b-sofa.webp', bCat: 'b-cat.webp', bMan: 'b-man.webp', bLogo: 'b-logo.webp', room0: 'room-0.jpg', room1: 'room-1.jpg', room2: 'room-2.jpg', room3: 'room-3.jpg', stage: 'stage.jpg', dallahFit: 'dallah-fitted.webp', night: 'b-bg.jpg', dallah: 'stage.jpg', sultan: 'falcon.webp', haboob: 'camel.webp', shams: 'cat.webp', qamar: 'blackcat.webp', productThumb: 'stage.jpg' }
const byId = {}; for (const k in urls) byId[urls[k]] = fileOf[k]
const [,, name, w = '1920', h = '1200', script = ''] = process.argv
const browser = await puppeteer.launch({ headless: 'new', executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' })
try {
  const page = await browser.newPage()
  await page.setViewport({ width: +w, height: +h, deviceScaleFactor: +w > 2600 ? 0.5 : 1 })
  await page.setRequestInterception(true)
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log('console', m.type(), m.text().slice(0, 300)) })
  page.on('pageerror', (e) => console.log('pageerror', String(e).slice(0, 400)))
  page.on('request', (r) => {
    const u = new URL(r.url())
    if (u.hostname !== 'local.test') return u.hostname.includes('fonts.g') ? r.continue() : r.abort()
    if (u.pathname === '/Main.dc.html') return r.respond({ status: 200, contentType: 'text/html', body: fs.readFileSync(S + 'canvas/project/Main.dc.html') })
    if (u.pathname === '/support.js') return r.respond({ status: 200, contentType: 'text/javascript', body: fs.readFileSync(RT) })
    const m = u.pathname.match(/^\/_blob\/(\w+)/)
    if (m && byId[m[1]]) { const f = byId[m[1]]; return r.respond({ status: 200, contentType: f.endsWith('jpg') ? 'image/jpeg' : 'image/webp', body: fs.readFileSync(S + 'assets3/' + f) }) }
    r.respond({ status: 404, body: '' })
  })
  await page.goto('http://local.test/Main.dc.html', { waitUntil: 'networkidle2', timeout: 60000 }).catch((e) => console.log('goto', e.message))
  await new Promise((r) => setTimeout(r, 1500))
  const info = await page.evaluate(() => ({ btns: document.querySelectorAll('button').length, inputs: document.querySelectorAll('input,select,textarea').length, imgs: document.querySelectorAll('img').length, text: document.body.innerText.replace(/\s+/g, ' ').slice(0, 200) }))
  console.log(JSON.stringify(info))
  await page.screenshot({ path: S + 'shots/' + name + '-0.png' })
  if (script) {
    const steps = JSON.parse(fs.readFileSync(script, 'utf8')); let i = 0
    for (const st of steps) {
      i++
      if (st.click) { const ok = await page.evaluate((txt) => { const el = Array.from(document.querySelectorAll('button')).find((e) => (e.innerText || '').replace(/\s+/g, ' ').trim().toLowerCase().startsWith(txt.toLowerCase()) || (e.getAttribute('aria-label') || '').toLowerCase() === txt.toLowerCase()); if (el) { el.click(); return true } return false }, st.click); console.log(i, 'click', st.click, ok) }
      if (st.key) { await page.keyboard.press(st.key); console.log(i, 'key', st.key) }
      if (st.at) { await page.mouse.click(st.at[0], st.at[1]); console.log(i, 'at', st.at) }
      if (st.move) { await page.mouse.move(st.move[0], st.move[1]); console.log(i, 'move', st.move) }
      if (st.drag) { await page.mouse.move(st.drag[0], st.drag[1]); await page.mouse.down(); await page.mouse.move((st.drag[0] + st.drag[2]) / 2, (st.drag[1] + st.drag[3]) / 2, { steps: 6 }); await page.mouse.move(st.drag[2], st.drag[3], { steps: 6 }); await page.mouse.up(); console.log(i, 'drag', st.drag) }
      if (st.type) { await page.keyboard.type(st.type); console.log(i, 'type') }
      if (st.size) { await page.setViewport({ width: st.size[0], height: st.size[1], deviceScaleFactor: st.size[0] > 2600 ? 0.5 : 1 }); console.log(i, 'size', st.size) }
      await new Promise((r) => setTimeout(r, st.wait || 500))
      if (st.shot) await page.screenshot({ path: S + 'shots/' + name + '-' + st.shot + '.png' })
    }
  }
} finally { await browser.close() }
