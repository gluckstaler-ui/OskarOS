import puppeteer from 'puppeteer';
import fs from 'fs';
import path from 'path';

const LOG = '/Users/ralphlengler/OskarOS/oskar-prototype/logs/site-eval';

const b = await puppeteer.launch({ headless: 'new' });

async function sweep(p, dir, prefix, { step = 880, settle = 900 } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  await new Promise(r => setTimeout(r, settle));
  // kill smooth scrolling so crops are position-exact
  await p.evaluate(() => {
    const s = document.createElement('style');
    s.textContent = '*, html, body { scroll-behavior: auto !important; }';
    document.head.appendChild(s);
  });
  // scroll-through to trigger reveals / lazyload
  const H0 = await p.evaluate(() => document.body.scrollHeight);
  for (let y = 0; y < H0; y += 700) {
    await p.evaluate(_y => window.scrollTo({ top: _y, behavior: 'instant' }), y);
    await new Promise(r => setTimeout(r, 60));
  }
  await p.evaluate(() => document.querySelectorAll('.reveal').forEach(e => e.classList.add('in')));
  await new Promise(r => setTimeout(r, 400));
  const H = await p.evaluate(() => document.body.scrollHeight);
  const vh = p.viewport().height;
  let i = 0;
  for (let y = 0; y < H; y += step) {
    await p.evaluate(_y => window.scrollTo({ top: _y, behavior: 'instant' }), y);
    await new Promise(r => setTimeout(r, 380));
    await p.screenshot({ path: path.join(dir, `${prefix}-${String(i).padStart(2, '0')}.png`) });
    i++;
    if (y + vh >= H && y > 0) break;
  }
  // page text for quote-grounding
  const text = await p.evaluate(() => document.body.innerText);
  fs.writeFileSync(path.join(dir, `${prefix}.txt`), text);
  console.log(`${prefix}: height=${H} crops=${i}`);
}

async function desktopPage(url, dir, prefix, opts = {}) {
  const p = await b.newPage();
  await p.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
  await p.goto(url, { waitUntil: 'networkidle2', timeout: 60000 });
  if (opts.click) {
    await p.evaluate(txt => {
      const el = [...document.querySelectorAll('span,a,button')].find(e => e.textContent.trim() === txt);
      if (el) el.click();
    }, opts.click);
    await new Promise(r => setTimeout(r, 800));
  }
  await sweep(p, dir, prefix, opts);
  await p.close();
}

async function mobilePage(url, dir, prefix) {
  const p = await b.newPage();
  await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await p.goto(url, { waitUntil: 'networkidle2', timeout: 60000 });
  await sweep(p, dir, prefix, { step: 800 });
  await p.close();
}

const which = process.argv[2] || 'all';

// ---- BARBAZZA ----
if (which === 'all' || which === 'barbazza') {
  const D = `${LOG}/barbazza`;
  for (const lang of ['en', 'de', 'hr', 'it']) {
    await desktopPage(`https://barbazza.wine/index.html?lang=${lang}`, D, `index-${lang}`);
    await desktopPage(`https://barbazza.wine/cellar.html?lang=${lang}`, D, `cellar-${lang}`);
    await desktopPage(`https://barbazza.wine/history.html?lang=${lang}`, D, `history-${lang}`);
  }
  await mobilePage('https://barbazza.wine/index.html?lang=en', D, 'mobile-index-en');
}

// ---- SILKE ----
if (which === 'all' || which === 'silke') {
  const D = `${LOG}/silke`;
  await desktopPage('https://silke-lengler.ch', D, 'index-de');
  await desktopPage('https://silke-lengler.ch', D, 'index-en', { click: 'EN' });
  await mobilePage('https://silke-lengler.ch', D, 'mobile-index-de');
}

// ---- SSUCCESS ----
if (which === 'all' || which === 'ssuccess') {
  const D = `${LOG}/ssuccess`;
  await desktopPage('https://www.ssuccess.ch/', D, 'home');
  for (const slug of ['sursee', 'brunnen', 'bottmingen', 'stuttgart-kita', 'kino-eldorado', 'basel-loggia', 'sanierung-wohnueberbauung-duebendorf', 'prj_2013_umbau-wohnhaus']) {
    await desktopPage(`https://www.ssuccess.ch/${slug}/`, D, `p-${slug}`);
  }
  // sample the actual images on /sursee/
  const p = await b.newPage();
  await p.setViewport({ width: 1440, height: 900 });
  await p.goto('https://www.ssuccess.ch/sursee/', { waitUntil: 'networkidle2', timeout: 60000 });
  const imgs = await p.evaluate(() => [...document.images].map(im => ({ src: im.currentSrc || im.src, w: im.naturalWidth, h: im.naturalHeight, alt: im.alt })).filter(x => x.w > 300));
  fs.mkdirSync(`${D}/sursee-images`, { recursive: true });
  fs.writeFileSync(`${D}/sursee-images/manifest.json`, JSON.stringify(imgs, null, 1));
  let n = 0;
  for (const im of imgs.slice(0, 12)) {
    try {
      const buf = await p.evaluate(async src => {
        const r = await fetch(src); const b = await r.arrayBuffer();
        return Array.from(new Uint8Array(b));
      }, im.src);
      const ext = im.src.split('.').pop().split('?')[0].slice(0, 4);
      fs.writeFileSync(`${D}/sursee-images/img-${String(n).padStart(2, '0')}.${ext}`, Buffer.from(buf));
      n++;
    } catch (e) { console.log('img fail', im.src, e.message); }
  }
  console.log(`sursee images saved: ${n}/${imgs.length}`);
  await p.close();
}

await b.close();
console.log('DONE');
