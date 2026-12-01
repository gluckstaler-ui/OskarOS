import puppeteer from 'puppeteer';

const BASE = 'http://localhost:3000/2026-05-31-weingut-barbazza/LOCOMOTIVExSAGMEISTER';
const b = await puppeteer.launch({ headless: 'new' });

async function grab(page, url, probes) {
  const p = await b.newPage();
  await p.setViewport({ width: 1440, height: 1000 });
  await p.goto(url, { waitUntil: 'domcontentloaded' });
  await new Promise(r => setTimeout(r, 900));
  // force any scroll-reveal into view so elements are painted
  await p.evaluate(() => document.querySelectorAll('.reveal').forEach(e => e.classList.add('in')));
  const out = await p.evaluate((probes) => {
    const r = {};
    for (const [name, sel, props] of probes) {
      const el = document.querySelector(sel);
      if (!el) { r[name] = 'MISSING(' + sel + ')'; continue; }
      const cs = getComputedStyle(el);
      r[name] = props.map(pr => pr + '=' + cs[pr]).join('  ');
    }
    return r;
  }, probes);
  await p.close();
  return out;
}

console.log('== INDEX ==');
console.log(await grab(BASE + '/index.html', BASE + '/index.html', [
  ['claims logo', '#claims .claim-logo .cklogo', ['objectFit', 'objectPosition']],
  ['craft-lead',  '.craft-lead', ['fontSize', 'maxWidth']],
  ['family-grid', '.family-grid', ['display', 'gridTemplateColumns']],
  ['summons sect','.summons', ['backgroundColor', 'color']],
  ['summons pnum','.summons .process .pnum', ['backgroundColor']],
  ['visit-cta',   '.visit-cta', ['display', 'flexWrap']],
]));

console.log('== THE CELLAR (only needs shared summons ground) ==');
console.log(await grab(BASE + '/The Cellar.html', BASE + '/The%20Cellar.html', [
  ['summons sect', '.summons', ['backgroundColor', 'color']],
  ['summons h2 em','.summons h2 em', ['color']],
]));

await b.close();
