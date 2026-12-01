// Font features on the canvas: small caps, number styles, ligatures, kerning, stylistic sets.
// The fixture page (craft/spike/fixtures/features/index.html) sets one feature per line. It is
// walked by the canvas worker, drawn by FigCraft, and every line is laid over the browser's:
// the width of its ink and the share of inked pixels that differ.
//
// A line passes within 2 px of the browser's width and under 35 % differing pixels (an untouched
// line reads 15–17 %: Chrome draws letters a little heavier). KNOWN lists the lines that fail for
// a reason outside the walk; one of them passing is reported, so the list gets shorter.
//
// usage: node craft/design/test/features-check.cjs [worker.cjs]     (default scripts/canvas-worker.cjs)
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), { spawn } = require('child_process');
const root = path.resolve(__dirname, '../../..');
const worker = path.resolve(process.argv[2] || path.join(root, 'scripts/canvas-worker.cjs'));
const d = require(path.join(root, 'scripts/craft/craft_design.js'));
const puppeteer = require(path.join(root, 'node_modules/puppeteer'));
const sharp = require(path.join(root, 'node_modules/sharp'));

const FONTS = [
  'craft/.upstream/craft-fonts/fonts/source-serif-4/SourceSerif4-Regular.ttf',
  'craft/.upstream/craft-fonts/fonts/source-serif-4/SourceSerif4-It.ttf',
  'craft/.upstream/craft-fonts/fonts/inter/Inter-Regular.ttf',
  'public/2026-05-31-weingut-barbazza/fonts/FCaslonFortyTwoITC-RomanSC.otf',
  'public/2026-05-31-weingut-barbazza/fonts/FCaslonFortyTwoITC-Italic.otf',
];
const KNOWN = {
  'smcp-int': "FigCraft draws synthesised small caps at 0.72 of the size (crates/text/src/layout.rs SMALL_CAP_SCALE), Chrome at 0.70",
  'smcp-caslon-sc': 'the same 0.72 against 0.70',
  'liga-spaced-ffs': 'a ligature asked for by font-feature-settings in a letter-spaced text: Chrome spaces it once, as one glyph; FigCraft once per letter (2 px on four ligatures)',
};
const TYPES = { '.html': 'text/html; charset=utf-8', '.ttf': 'font/ttf', '.otf': 'font/otf' };

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oskar-features-'));
  fs.mkdirSync(path.join(dir, 'fonts'));
  fs.copyFileSync(path.join(root, 'craft/spike/fixtures/features/index.html'), path.join(dir, 'index.html'));
  for (const f of FONTS) fs.copyFileSync(path.join(root, f), path.join(dir, 'fonts', path.basename(f)));
  const server = http.createServer((req, res) => {
    const p = path.join(dir, decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html');
    if (!p.startsWith(dir) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream' });
    res.end(fs.readFileSync(p));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/index.html`;
  let failed = 0;
  try {
    const out = path.join(dir, 'out');
    fs.mkdirSync(path.join(out, 'shots'), { recursive: true });
    const file = path.join(out, 'figma', 'features.figcraft');
    const job = { url, widths: [1440], out: file, publicRoot: dir, resultPath: path.join(out, 'result.json'), shotsDir: path.join(out, 'shots'), pageFile: path.join(dir, 'index.html') };
    await new Promise((resolve, reject) => {
      const c = spawn(process.execPath, [worker, JSON.stringify(job)], { cwd: root, env: { ...process.env, NODE_PATH: path.join(root, 'node_modules') }, stdio: ['ignore', 'inherit', 'inherit'] });
      c.on('exit', code => code === 0 ? resolve() : reject(new Error('canvas worker exit ' + code)));
    });
    const result = JSON.parse(fs.readFileSync(job.resultPath, 'utf8'));
    console.log('texts', result.widths[0].stats.texts, '· with runs asking for different features', result.widths[0].stats.mixedFeatures);

    const h = d.open(new Uint8Array(fs.readFileSync(file)));
    // figma/fonts/ is the canvas's font list: the editor and the agents' reads load every file in it
    const fontDir = path.join(path.dirname(file), 'fonts');
    for (const f of fs.readdirSync(fontDir)) d.load_font(new Uint8Array(fs.readFileSync(path.join(fontDir, f))));
    console.log('families', JSON.stringify(result.families || 'not reported'), '· font files', fs.readdirSync(fontDir).length);
    const fig = Buffer.from(d.render(h, BigInt(JSON.parse(d.frames(h))[0].id), 1.0));
    d.close(h);

    const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 900 });
    await page.goto(url, { waitUntil: 'networkidle2' });
    await page.evaluate(async () => { await document.fonts.ready; });
    const rects = await page.evaluate(() => [...document.querySelectorAll('[data-t]')].map(el => { const r = el.getBoundingClientRect(); return { t: el.dataset.t, x: r.left + scrollX, y: r.top + scrollY, h: r.height }; }));
    await browser.close();

    const shot = path.join(out, 'shots', 'w1440.png');
    const grey = buf => sharp(buf).removeAlpha().greyscale().raw().toBuffer({ resolveWithObject: true });
    const inkWidth = ({ data, info }) => {
      let lo = -1, hi = -1;
      for (let x = 0; x < info.width; x++) { let dark = false; for (let y = 0; y < info.height; y++) if (data[y * info.width + x] < 128) { dark = true; break; } if (dark) { if (lo < 0) lo = x; hi = x; } }
      return lo < 0 ? 0 : hi + 1 - lo;
    };
    const tiles = []; // FEATURES_SHEET=<file.png>: every line, the browser's above FigCraft's
    for (const r of rects) {
      const box = { left: Math.floor(r.x - 8), top: Math.floor(r.y), width: 720, height: Math.ceil(r.h) };
      if (process.env.FEATURES_SHEET) for (const src of [shot, fig]) tiles.push({ input: await sharp(src).extract(box).png().toBuffer(), left: 0, top: tiles.length * box.height + Math.floor(tiles.length / 2) * 8 });
      const a = await grey(await sharp(shot).extract(box).png().toBuffer()), b = await grey(await sharp(fig).extract(box).png().toBuffer());
      let inked = 0, differ = 0;
      for (let i = 0; i < a.data.length; i++) if (a.data[i] < 160 || b.data[i] < 160) { inked++; if (Math.abs(a.data[i] - b.data[i]) > 96) differ++; }
      const wa = inkWidth(a), wb = inkWidth(b), pct = inked ? Math.round(differ / inked * 1000) / 10 : 0;
      const ok = Math.abs(wb - wa) <= 2 && pct < 35;
      const verdict = ok ? (KNOWN[r.t] ? 'PASS (listed as KNOWN: take it off the list)' : 'pass') : KNOWN[r.t] ? 'known: ' + KNOWN[r.t] : 'FAIL';
      if (!ok && !KNOWN[r.t]) failed++;
      console.log(`${r.t.padEnd(16)} browser ${String(wa).padStart(4)} px · FigCraft ${String(wb).padStart(4)} px · differing ${String(pct).padStart(5)} %  ${verdict}`);
    }
    if (tiles.length) await sharp({ create: { width: 720, height: tiles[tiles.length - 1].top + 48, channels: 3, background: '#EB0000' } }).composite(tiles).png().toFile(process.env.FEATURES_SHEET);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log(failed ? `FAIL: ${failed} line(s)` : 'PASS');
  if (failed) process.exitCode = 1;
})().catch(e => { console.error(e); process.exit(1); });
