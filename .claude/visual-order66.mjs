import puppeteer from 'puppeteer'
const browser = await puppeteer.launch({ headless: 'new', args: ['--autoplay-policy=user-gesture-required'] })
const sleep = (ms) => new Promise(r => setTimeout(r, ms))
try {
  const page = await browser.newPage()
  const warns = []
  page.on('console', (m) => { if (/order66|NotAllowed/i.test(m.text())) warns.push(m.text().slice(0, 120)) })
  await page.setViewport({ width: 1400, height: 900 })
  await page.goto('http://localhost:3000/compaction-overlay.html', { waitUntil: 'networkidle2', timeout: 30000 })

  // 1) REAL click on neutral spot → transient activation (like the TopBar click)
  await page.mouse.click(5, 5)
  // 2) prime inside that activation window (what primeOrder66Audio does)
  await page.evaluate(async () => {
    const a = new Audio('/Order66.mp3')
    window.__order66Audio = a
    try { await a.play(); a.pause(); a.currentTime = 0; window.__primeOk = true }
    catch (e) { window.__primeOk = String(e && e.name) }
  })
  // 3) SYNTHETIC gate click — zero activation, exactly like the React injector
  await page.evaluate(() => document.getElementById('startGate').click())
  // 4) force the old yoda-eating fast-path: both agents complete immediately
  await page.evaluate(() => {
    for (const agent of ['lumberjack', 'sage']) {
      window.postMessage({ type: 'compaction-event', agent, phase: 'completed' }, '*')
    }
  })

  // watch for 24s: audio state at t≈4s, yoda/resurrection activation over time
  await sleep(4000)
  const audio = await page.evaluate(() => {
    const a = window.__order66Audio
    return { primeOk: window.__primeOk, paused: a.paused, t: a.currentTime }
  })
  let yodaSeen = false, resSeen = false
  for (let i = 0; i < 40 && !(yodaSeen && resSeen); i++) {
    const s = await page.evaluate(() => ({
      yoda: document.getElementById('phase-yoda')?.classList.contains('active'),
      res: document.getElementById('phase-resurrection')?.classList.contains('active'),
    }))
    yodaSeen = yodaSeen || !!s.yoda
    resSeen = resSeen || !!s.res
    await sleep(500)
  }
  console.log(JSON.stringify({ audio, yodaSeen, resSeen, warns }))
} finally { await browser.close() }
