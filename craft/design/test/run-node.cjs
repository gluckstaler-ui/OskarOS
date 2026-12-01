// F0.5: the design module in Node — start time, each call, peak memory, return to baseline.
// usage: node run-node.cjs <walked-dir> <fonts-dir> [section-crop.png section-id]
const fs = require('fs'), path = require('path');
const [dir, fontsDir] = process.argv.slice(2);
let peak = 0; const tick = () => { peak = Math.max(peak, process.memoryUsage().rss); };
const timer = setInterval(tick, 5);
const ms = t => Math.round(performance.now() - t);
const mb = b => (b / 1048576).toFixed(0) + ' MB';
const out = { rssBefore: mb(process.memoryUsage().rss) };
let t = performance.now();
const d = require(path.resolve(__dirname, '../../target/node/craft_design.js'));
out.start = ms(t) + ' ms'; tick(); out.rssAfterStart = mb(process.memoryUsage().rss);
out.version = d.version();
t = performance.now();
for (const f of fs.readdirSync(fontsDir)) d.load_font(fs.readFileSync(path.join(fontsDir, f)));
out.fonts = ms(t) + ' ms';
const images = {};
for (const k of fs.readdirSync(path.join(dir, 'images'))) images[k] = new Uint8Array(fs.readFileSync(path.join(dir, 'images', k)));
t = performance.now();
const bytes = d.import_page(fs.readFileSync(path.join(dir, 'page.json'), 'utf8'), images);
out.import_page = ms(t) + ' ms, ' + mb(bytes.length);
t = performance.now(); const h = d.open(bytes); out.open = ms(t) + ' ms';
const frames = JSON.parse(d.frames(h)); const f = frames[0].id;
t = performance.now(); const ctx = d.context(h, JSON.stringify([f])); out.context = ms(t) + ' ms, ' + Math.round(ctx.length / 1024) + ' KB';
t = performance.now(); try { d.changes(h, BigInt(f)); out.changes = ms(t) + ' ms'; } catch (e) { out.changes = 'error: ' + e.message.slice(0, 80); }
t = performance.now(); const png = d.render(h, BigInt(f), 1.0); out.render = ms(t) + ' ms, ' + mb(png.length);
t = performance.now(); const cmp = JSON.parse(d.compare(h, BigInt(f), fs.readFileSync(path.join(dir, 'browser.png')), 1.0)); out.compare = ms(t) + ' ms, ' + (cmp.differences || []).length + ' entries, ' + cmp.changedPercent + ' %';
t = performance.now(); const saved = d.save(h); out.save = ms(t) + ' ms, ' + mb(saved.length);
t = performance.now(); try { JSON.parse(d.audit(h)); out.audit = ms(t) + ' ms'; } catch (e) { out.audit = 'error: ' + e.message.slice(0, 80); }
d.close(h); tick();
out.peakRss = mb(peak); out.rssAfterClose = mb(process.memoryUsage().rss);
clearInterval(timer);
console.log(JSON.stringify(out, null, 1));
