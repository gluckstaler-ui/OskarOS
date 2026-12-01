// F2.8: a working copy from the canvas worker, checked.
//   1. three frames, named and sized by their width;
//   2. the anchors read back (design.anchors): every text carries its selector and font, the loaded
//      ones their file; every selector finds exactly one element in the live page, with the tag recorded;
//   3. each frame drawn by FigCraft (fonts loaded from the files the anchors name) and laid over the
//      browser's picture (craft/spike/cmp.py, the F0.3 measure).
// usage: node craft/design/test/f2-check.cjs <working.figcraft> <shots-dir> <page-url>
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const [file, shots, url] = process.argv.slice(2);
const root = path.resolve(__dirname, '../../..');
const d = require(path.join(root, 'scripts/craft/craft_design.js'));
const puppeteer = require(path.join(root, 'node_modules/puppeteer'));

(async () => {
  const h = d.open(new Uint8Array(fs.readFileSync(file)));
  const frames = JSON.parse(d.frames(h));
  console.log('frames:', frames.map(f => `${f.name} ${Math.round(f.width)}×${Math.round(f.height)}`).join(' · '));

  const anchors = JSON.parse(d.anchors(h));
  const byType = {};
  for (const a of anchors) byType[a.type] = (byType[a.type] || 0) + 1;
  const texts = anchors.filter(a => a.type === 'Text' || a.type === 'TEXT');
  const viewports = anchors.filter(a => a.oskar.viewport).map(a => a.oskar.viewport);
  console.log('anchors:', anchors.length, JSON.stringify(byType), '· viewports', viewports.join(','));
  const fails = [];
  const withFile = texts.filter(t => t.oskar.fontFile).length, withSel = texts.filter(t => t.oskar.selector && t.oskar.font).length;
  console.log('texts with selector+font:', withSel, '/', texts.length, '· with fontFile:', withFile);
  if (withFile < texts.length) fails.push(`${texts.length - withFile} texts without a font file (FigCraft draws them with nothing)`);
  if (withSel < texts.length) fails.push(`${texts.length - withSel} texts without selector or font`);
  if (frames.length !== 3) fails.push(`${frames.length} frames, not 3`);

  // fonts from the files the anchors name, so FigCraft draws with the faces the browser used
  const files = [...new Set(texts.map(t => t.oskar.fontFile).filter(Boolean))];
  for (const f of files) {
    const bytes = f.startsWith('http') ? Buffer.from(await (await fetch(f)).arrayBuffer()) : fs.readFileSync(f.startsWith('local:') ? f.slice(6) : path.join(root, 'public', f));
    d.load_font(new Uint8Array(bytes));
  }
  console.log('font files loaded from anchors:', files.length);
  // …and the rest of figma/fonts/, the canvas's font list (the editor and the agents' reads load the
  // whole folder): the faces of runs set in another face, and the families' other cuts.
  const fontDir = path.join(path.dirname(file), 'fonts');
  const rest = fs.existsSync(fontDir) ? fs.readdirSync(fontDir).filter(f => /\.(ttf|otf|ttc|otc)$/i.test(f)) : [];
  for (const f of rest) d.load_font(new Uint8Array(fs.readFileSync(path.join(fontDir, f))));
  console.log('font files in figma/fonts:', rest.length);

  // every selector against the live page
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  await page.goto(url, { waitUntil: 'networkidle2', timeout: 60000 });
  // settle as the worker does: pages that build their content by script (Silke's #dc-root) need it
  await page.evaluate(async () => {
    const h = document.documentElement.scrollHeight;
    for (let y = 0; y < h; y += 500) { window.scrollTo(0, y); await new Promise(r => setTimeout(r, 120)); }
    window.scrollTo(0, 0); await document.fonts.ready; await new Promise(r => setTimeout(r, 1500));
  });
  const sels = [...new Set(anchors.filter(a => a.oskar.selector).map(a => a.oskar.selector + '\u0000' + (a.oskar.tag || '')))];
  const res = await page.evaluate(list => {
    let one = 0, none = 0, many = 0, tagOk = 0, tagged = 0; const bad = [];
    for (const s of list) {
      const [sel, tag] = s.split('\u0000');
      const n = document.querySelectorAll(sel);
      if (n.length === 1) one++; else { (n.length ? many++ : none++); if (bad.length < 5) bad.push(sel + ' → ' + n.length); }
      if (tag && n.length === 1) { tagged++; if (n[0].tagName.toLowerCase() === tag.toLowerCase()) tagOk++; }
    }
    return { one, none, many, tagOk, tagged, bad };
  }, sels);
  await browser.close();
  console.log(`selectors: ${res.one}/${sels.length} find exactly one element · tag matches ${res.tagOk}/${res.tagged}`, res.bad.length ? res.bad : '');
  if (res.one < sels.length) fails.push(`${sels.length - res.one} selectors don't find exactly one element`);
  if (res.tagOk < res.tagged) fails.push(`${res.tagged - res.tagOk} anchors with the wrong tag`);

  // FigCraft's drawing over the browser's, per width
  for (const f of frames) {
    const w = Math.round(f.width), dir = path.join(shots, `cmp-w${w}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(path.join(shots, `w${w}.png`), path.join(dir, 'browser.png'));
    const t = Date.now();
    fs.writeFileSync(path.join(dir, 'figcraft-0.png'), d.render(h, BigInt(f.id), 1.0));
    const out = execFileSync('python3', ['-I', path.join(root, 'craft/spike/cmp.py'), dir], { encoding: 'utf8' }).split('\n')[0];
    console.log(`${f.name}: ${out} (render ${Date.now() - t} ms)`);
  }
  d.close(h);
  console.log(fails.length ? 'FAIL: ' + fails.join(' · ') : 'PASS');
  if (fails.length) process.exitCode = 1;
})().catch(e => { console.error(e); process.exit(1); });
