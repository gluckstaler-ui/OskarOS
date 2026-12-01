import puppeteer from 'puppeteer';
const b = await puppeteer.launch({ headless: 'new' });
const p = await b.newPage();
await p.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });

async function recon(url) {
  await p.goto(url, { waitUntil: 'networkidle2', timeout: 45000 });
  await new Promise(r => setTimeout(r, 1200));
  const info = await p.evaluate(() => {
    const langs = [...document.querySelectorAll('.langsw a[data-lang], [data-lang]')].map(a => ({ code: a.getAttribute('data-lang'), label: (a.textContent || '').trim() }));
    const navLinks = [...document.querySelectorAll('a[href]')].map(a => a.getAttribute('href')).filter(h => h && !h.startsWith('#') && !h.startsWith('mailto') && !h.startsWith('tel') && !h.includes('fonts.') && !h.includes('wp-json') && !h.includes('xmlrpc'));
    return {
      title: document.title,
      lang: document.documentElement.lang,
      scrollHeight: document.body.scrollHeight,
      langs,
      navLinks: [...new Set(navLinks)].slice(0, 25),
      sections: [...document.querySelectorAll('section, [data-screen-label]')].map(s => s.getAttribute('data-screen-label') || s.id || s.className.split(' ')[0]).slice(0, 30),
    };
  });
  console.log('=== ' + url + ' ===');
  console.log(JSON.stringify(info, null, 1));
}

for (const u of process.argv.slice(2)) await recon(u);
await b.close();
