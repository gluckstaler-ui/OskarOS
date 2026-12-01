// Peak memory per step in a fresh process each: which call drives the design module's memory?
// usage: node run-steps.cjs <walked-dir> <fonts-dir> <step> [crops-dir sections.json]
const fs = require('fs'), path = require('path');
const [dir, fontsDir, step, cropsDir, sectionsFile] = process.argv.slice(2);
let peak = 0; const tick = () => { peak = Math.max(peak, process.memoryUsage().rss); }; const timer = setInterval(tick, 2);
const d = require(path.resolve(__dirname, '../../target/node/craft_design.js'));
for (const f of fs.readdirSync(fontsDir)) d.load_font(fs.readFileSync(path.join(fontsDir, f)));
const images = {}; for (const k of fs.readdirSync(path.join(dir, 'images'))) images[k] = new Uint8Array(fs.readFileSync(path.join(dir, 'images', k)));
const base = process.memoryUsage().rss;
let t = performance.now(), note = '';
const bytes = step === 'open-only' && fs.existsSync(dir + '/working.figcraft') ? fs.readFileSync(dir + '/working.figcraft') : d.import_page(fs.readFileSync(path.join(dir, 'page.json'), 'utf8'), images);
if (step === 'import') { fs.writeFileSync(dir + '/working.figcraft', bytes); note = 'import_page'; }
else {
  const h = d.open(bytes); const f = JSON.parse(d.frames(h))[0].id;
  if (step === 'open-only') note = 'open';
  if (step === 'compare-sections') {
    const secs = JSON.parse(fs.readFileSync(sectionsFile, 'utf8')).sections; let n = 0, entries = 0; t = performance.now();
    for (const s of secs) { const p = path.join(cropsDir, 'sec-' + s.id + '.png'); if (!fs.existsSync(p)) continue; const r = JSON.parse(d.compare(h, BigInt(s.id), fs.readFileSync(p), 1.0)); n++; entries += (r.differences || []).length; }
    note = `compare ${n} sections, ${entries} entries`;
  }
  d.close(h);
}
tick(); clearInterval(timer);
console.log(JSON.stringify({ step: note, ms: Math.round(performance.now() - t), baseAfterFonts: Math.round(base / 1048576) + ' MB', peak: Math.round(peak / 1048576) + ' MB' }));
