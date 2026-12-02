// ============================================================================
// lib/canvas/walk.ts — the walk of a live vibe page into Figma's file JSON, which FigCraft's reader
// (rest::try_import_with, patched to keep pluginData) turns into a working copy.
//
// Runs INSIDE the page, in the page's own browser window (public/__canvas__/measure.js, bundled from
// lib/canvas/measure-entry.ts; until 1 Dec 2026 a headless Chrome on the server ran it through
// page.evaluate); bundled now, so module-level helpers (drawnFamily) are fine. It records every
// element's box and computed style, each text's runs and line breaks, images, gradients, shadows
// and radii. Level 2 (the default) hands containers over as auto layout so FigCraft's own layout
// places the boxes: flex → auto layout, grid → FigCraft grid,
// block flow → vertical stacks (gaps from the measured boxes), absolute children keep their place,
// content-driven stacks hug. Measured on three vibes at three widths (craft/F0-RESULTS.md, F0.3).
//
// Oskar's anchors ride every node as pluginData.oskar.*: selector (unique CSS path), tag, href, src,
// and per text node the font it asks for (family|weight|style); the worker resolves that to the
// @font-face file the browser used, or to the installed font's file the measuring tab handed over
// (oskar.fontFile).
//
// Started from Claude Fable 5.2's level-one walk (craft/spike/walk.cjs), extended for level two.
// ============================================================================
/* eslint-disable */
// @ts-nocheck — browser-side code, serialised into the page; typed at the call site.

export interface WalkResult {
  file: unknown
  stats: Record<string, number>
  fonts: Record<string, number>
  runFonts: Record<string, { selector: string; family: string; weight: number; italic: boolean }>
  images: Record<string, string>
  svgs: Record<string, { src?: string; markup?: string }>
  placeholders: { selector: string; tag: string; width: number; height: number }[] // elements with no source file
  texts: unknown[]
  fontFaces: { family: string; weight: string; style: string; stretch: string; src: string; sheet: string }[]
  crossOriginSheets: string[]
  W: number
  H: number
}

/** The family a text with this CSS stack is drawn in: the first of the stack the browser has — a web font
 *  (@font-face) by its name; otherwise a font installed on the computer, which a page can't name for sure
 *  (a generic like sans-serif, or the browser's default): then the STACK itself, which the tab that
 *  measured resolves against the browser's own fonts and hands their files over (lib/canvas/measure-client.ts,
 *  Local Font Access). No table of what a generic "usually" is. Runs in the page. */
export function drawnFamily(stack: string): string {
  const unq = (f: string) => f.trim().replace(/^["']|["']$/g, '')
  const web = new Set(Array.from(document.fonts).map((f) => unq(f.family)))
  const list: string[] = []
  let d = 0, cur = ''
  for (const ch of stack) { if (ch === '(') d++; if (ch === ')') d--; if (ch === ',' && d === 0) { list.push(unq(cur)); cur = '' } else cur += ch }
  if (cur.trim()) list.push(unq(cur))
  const c = document.createElement('canvas').getContext('2d')!
  for (const f of list) {
    if (web.has(f)) return f
    if (GENERIC_FAMILIES.has(f.toLowerCase())) break
    // installed? a family the computer has changes a text's width against both fallbacks
    const installed = ['monospace', 'serif'].some((fb) => {
      c.font = '72px ' + fb; const a = c.measureText('mmmmmmmmmmlli WQ').width
      c.font = '72px "' + f + '", ' + fb; return c.measureText('mmmmmmmmmmlli WQ').width !== a
    })
    if (installed) break
  }
  return stack
}
export const GENERIC_FAMILIES = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded', 'emoji', 'math', 'fangsong', '-apple-system', 'blinkmacsystemfont'])

// The installed families a browser borrows single characters from (an arrow, a star, an emoji the text's own font
// lacks). Which one it took can only be seen: the character drawn in the text's font stack is, to the pixel, the one
// of that family. A family without the character borrows alike, so there can be several: the worker, which reads the
// files, keeps the first that has it (lib/canvas/glyph-fonts.ts).
const LENDERS = ['Apple Color Emoji', 'Zapf Dingbats', 'Apple Symbols', 'Menlo', 'Courier', 'Courier New', 'Monaco', 'STIX Two Math', 'Arial Unicode MS', 'Lucida Grande', 'Helvetica Neue', 'Helvetica', 'Arial', 'Times', 'Geneva', 'Hiragino Sans', 'PingFang SC', 'Segoe UI Emoji', 'Segoe UI Symbol', 'Segoe UI', 'Noto Color Emoji', 'Noto Sans Symbols', 'Noto Sans Symbols 2', 'DejaVu Sans']
const borrowed = new Map<string, string[]>()
let glyphCtx: CanvasRenderingContext2D | null = null
function lendersOf(ch: string, font: string, stack: string): string[] {
  const key = ch + '\u0000' + font + '\u0000' + stack
  if (borrowed.has(key)) return borrowed.get(key)!
  const S = 48
  if (!glyphCtx) { const c = document.createElement('canvas'); c.width = S * 2; c.height = S * 2; glyphCtx = c.getContext('2d', { willReadFrequently: true })! }
  const ctx = glyphCtx
  const draw = (family: string) => {
    ctx.clearRect(0, 0, S * 2, S * 2)
    ctx.font = `${font} ${S}px ${family}`
    ctx.fillStyle = '#c00'
    ctx.fillText(ch, S / 2, S * 1.4)
    const d = ctx.getImageData(0, 0, S * 2, S * 2).data
    let h = ctx.measureText(ch).width * 1000 | 0
    for (let i = 0; i < d.length; i += 4) h = (h * 31 + d[i] + d[i + 2] * 3 + d[i + 3] * 7) | 0
    return h
  }
  const own = draw(stack)
  const out = LENDERS.filter((f) => draw(`"${f}"`) === own)
  borrowed.set(key, out)
  return out
}
const bgPictures: Record<string, HTMLImageElement> = {}
const naturalSizes: Record<string, [number, number]> = {} // background images' own sizes, kept between the walks of a page
/** `root`: only this element (a state of one part), in the page's frame as its only child. */
export async function walkPage(opts: { level?: number; viewport?: number; root?: Element }): Promise<WalkResult> {
  const W = document.documentElement.clientWidth;
  const H = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight);
  let n = 0;
  const id = () => '1:' + (++n);
  const stats = { elements: 0, texts: 0, multiLineTexts: 0, mixedFeatures: 0, inlineGrown: 0, lines: 0,images: 0, bgImages: 0, gradients: 0, gradientsSkipped: 0, pseudo: 0, pseudoSkipped: 0, svg: 0, shadows: 0, transforms: 0, autoLayout: 0, grid: 0, flex: 0 };
  const fonts = {};
  const runFonts = {}; // font key of a run set in another face than its text → the element to ask Chrome about
  const images = {};
  const svgs = {}; // key → { src } for an <img> of an SVG, { markup } for inline <svg>
  const natural = naturalSizes; // background image URL → [width, height]
  const placeholders = [];
  const texts = [];
  const sx = window.scrollX, sy = window.scrollY;
  const px = v => parseFloat(v) || 0;
  const color = s => {
    if (!s) return null;
    let m = s.match(/rgba?\(([^)]+)\)/);
    if (m) {
      const p = m[1].split(/[,\s/]+/).filter(Boolean).map(Number);
      return { r: p[0] / 255, g: p[1] / 255, b: p[2] / 255, a: p[3] === undefined ? 1 : p[3] };
    }
    m = s.match(/color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)(?: \/ ([\d.]+))?\)/);
    if (m) return { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] };
    return null;
  };
  const solid = c => ({ type: 'SOLID', visible: true, opacity: c.a, blendMode: 'NORMAL', color: { r: c.r, g: c.g, b: c.b, a: 1 } });
  const abs = r => ({ x: r.left + sx, y: r.top + sy, width: r.width, height: r.height });
  const key = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0; return 'img' + h.toString(16); };
  const splitTop = s => { const out = []; let d = 0, cur = '', q = false; for (const ch of s) { if (ch === '"') q = !q; if (!q && ch === '(') d++; if (!q && ch === ')') d--; if (ch === ',' && d === 0 && !q) { out.push(cur.trim()); cur = ''; } else cur += ch; } if (cur.trim()) out.push(cur.trim()); return out; };

  // The window of an image a box shows. Cover places the scaled image at object-position /
  // background-position (a percentage of the room left over, or pixels); FigCraft's STRETCH paint
  // takes that window as imageTransform, the unit box mapped into the image. Fill stretches.
  const offset = (v, room) => /%$/.test(v) ? parseFloat(v) / 100 * room : px(v);
  function imagePaint(k, fit, pos, w, h, iw, ih) {
    const base = { type: 'IMAGE', visible: true, opacity: 1, blendMode: 'NORMAL', imageRef: k };
    if (!iw || !ih || !w || !h) return { ...base, scaleMode: fit === 'contain' ? 'FIT' : 'FILL' };
    if (fit === 'fill') return { ...base, scaleMode: 'STRETCH', imageTransform: [[1, 0, 0], [0, 1, 0]] };
    if (fit === 'cover') {
      const s = Math.max(w / iw, h / ih), dw = iw * s, dh = ih * s;
      const [p0, p1] = (pos || '50% 50%').split(/\s+/);
      const ox = offset(p0, w - dw), oy = offset(p1 || '50%', h - dh);
      return { ...base, scaleMode: 'STRETCH', imageTransform: [[w / dw, 0, -ox / dw], [0, h / dh, -oy / dh]] };
    }
    return { ...base, scaleMode: fit === 'contain' || fit === 'scale-down' ? 'FIT' : 'FILL' };
  }
  // CSS filter on an image → FigCraft's image adjustments (and a layer blur); what has none is counted.
  function imageFilter(filter, node, paint) {
    for (const m of filter.matchAll(/([a-z-]+)\(([^)]*)\)/g)) {
      const v = parseFloat(m[2]) / (/%/.test(m[2]) ? 100 : 1);
      const f = paint.filters || (paint.filters = {});
      if (m[1] === 'grayscale') f.saturation = -Math.min(1, v);
      else if (m[1] === 'saturate') f.saturation = Math.max(-1, Math.min(1, v - 1));
      else if (m[1] === 'contrast') f.contrast = Math.max(-1, Math.min(1, v - 1));
      else if (m[1] === 'brightness' && v <= 1) node.fills.push(solid({ r: 0, g: 0, b: 0, a: 1 - v }));
      else if (m[1] === 'blur') node.effects = [...(node.effects || []), { type: 'LAYER_BLUR', visible: true, radius: px(m[2]) }];
      else stats.filtersSkipped = (stats.filtersSkipped || 0) + 1;
    }
  }

  // CSS filter on an element that isn't an image: what it does to the colours drawn inside it (every fill,
  // stroke, gradient stop and text), to its images as their adjustments, its shadow and blur as effects.
  function filterSteps(filter) {
    const out = []; let d = 0, name = '', arg = '';
    for (const ch of filter) {
      if (ch === '(') { if (d++ > 0) arg += ch; continue; }
      if (ch === ')') { if (--d === 0) { out.push([name.trim(), arg]); name = ''; arg = ''; } else arg += ch; continue; }
      if (d) arg += ch; else name += ch;
    }
    return out;
  }
  function filterColor(c, steps) {
    let { r, g, b } = c;
    const mat = m => { [r, g, b] = [m[0] * r + m[1] * g + m[2] * b, m[3] * r + m[4] * g + m[5] * b, m[6] * r + m[7] * g + m[8] * b]; };
    const sat = s => mat([0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s, 0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s, 0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s]);
    for (const [n, a] of steps) {
      const v = parseFloat(a) / (/%/.test(a) ? 100 : 1);
      if (n === 'grayscale') sat(1 - Math.min(1, v));
      else if (n === 'saturate') sat(v);
      else if (n === 'brightness') { r *= v; g *= v; b *= v; }
      else if (n === 'contrast') { r = (r - 0.5) * v + 0.5; g = (g - 0.5) * v + 0.5; b = (b - 0.5) * v + 0.5; }
      else if (n === 'invert') { r = v + r * (1 - 2 * v); g = v + g * (1 - 2 * v); b = v + b * (1 - 2 * v); }
      else if (n === 'sepia') { const k = 1 - Math.min(1, v); mat([0.393 + 0.607 * k, 0.769 - 0.769 * k, 0.189 - 0.189 * k, 0.349 - 0.349 * k, 0.686 + 0.314 * k, 0.168 - 0.168 * k, 0.272 - 0.272 * k, 0.534 - 0.534 * k, 0.131 + 0.869 * k]); }
      r = Math.max(0, Math.min(1, r)); g = Math.max(0, Math.min(1, g)); b = Math.max(0, Math.min(1, b));
    }
    return { ...c, r, g, b };
  }
  function boxFilter(node, filter) {
    const steps = filterSteps(filter);
    const tint = steps.filter(([n]) => /^(grayscale|saturate|brightness|contrast|invert|sepia)$/.test(n));
    if (tint.length) {
      const text = tint.map(([n, a]) => `${n}(${a})`).join(' ');
      const paints = (n, list) => { for (const p of [...(list || [])]) { if (p.type === 'IMAGE') imageFilter(text, n, p); else if (p.color) p.color = filterColor(p.color, tint); for (const st of p.gradientStops || []) st.color = filterColor(st.color, tint); } };
      const visit = n => { paints(n, n.fills); paints(n, n.strokes); for (const o of Object.values(n.styleOverrideTable || {})) paints(n, o.fills); (n.children || []).forEach(visit); };
      visit(node);
    }
    for (const [n, a] of steps) {
      if (n === 'blur' && px(a) > 0) node.effects = [...(node.effects || []), { type: 'LAYER_BLUR', visible: true, radius: px(a) }];
      else if (n === 'drop-shadow') node.effects = [...(node.effects || []), ...shadows(a)];
      else if (n === 'opacity') node.opacity = (node.opacity ?? 1) * parseFloat(a) / (/%/.test(a) ? 100 : 1);
    }
  }

  // An SVG as markup FigCraft's SVG reader can take on its own: the page's CSS doesn't travel with
  // inline markup, so each shape carries what the browser draws of it now — its computed paint and
  // geometry, its place (CSS transforms, motion along a path), and of a dashed line what its offset and
  // pathLength leave visible (a line that "draws itself in" is one long dash pushed along it: drawn to its
  // end it is a plain line). <use> targets outside it come along.
  function dashes(o, cs) {
    const list = cs.strokeDasharray;
    if (!list || list === 'none' || typeof o.getTotalLength !== 'function') return null;
    let L = 0; try { L = o.getTotalLength(); } catch { return null; }
    if (!(L > 0)) return null;
    // dash lengths count in pathLength units where the shape has one; a percentage is of the SVG's size
    const pl = parseFloat(o.getAttribute('pathLength')), k = pl > 0 ? L / pl : 1;
    const vb = o.ownerSVGElement && o.ownerSVGElement.viewBox && o.ownerSVGElement.viewBox.baseVal;
    const diag = vb && vb.width ? Math.hypot(vb.width, vb.height) / Math.SQRT2 : 100;
    const len = v => (/%$/.test(v) ? parseFloat(v) / 100 * diag : (parseFloat(v) || 0) * k);
    let d = list.split(/[\s,]+/).filter(Boolean).map(len);
    if (d.length % 2) d = [...d, ...d];
    const total = d.reduce((a, b) => a + b, 0);
    if (!(total > 0) || d.every((v, i) => i % 2 === 0 || v < 1e-3)) return { solid: true };
    let at = len(cs.strokeDashoffset || '0') % total; if (at < 0) at += total;
    const start = at;
    let i = 0; while (at >= d[i] - 1e-6 && i < d.length - 1) { at -= d[i]; i++; }
    const left = d[i] - at; // how far the dash or gap the line starts in still goes
    if (left >= L * 0.998) return i % 2 === 0 ? { solid: true } : { hidden: true };
    // a few long pieces (a line drawing itself in, half there) are drawn as what they are: shorter lines. FigCraft, like
    // Figma, lays dashes out alike from both ends of a line.
    const seen = []; let from = 0, k2 = i, rest = left;
    while (from < L - 1e-6 && seen.length < 4) { const to = Math.min(L, from + rest); if (k2 % 2 === 0 && to - from > 1e-3) seen.push([from, to]); from = to; k2 = (k2 + 1) % d.length; rest = d[k2]; }
    if (from >= L - 1e-6 && seen.length < 4 && Math.max(...d) > L * 0.25) return seen.length ? { cut: seen } : { hidden: true };
    return { list: d.map(v => +v.toFixed(3)).join(' '), offset: +start.toFixed(3) };
  }
  function svgMarkup(el, w, h) {
    const clone = el.cloneNode(true);
    const src = [el, ...el.querySelectorAll('*')], dst = [clone, ...clone.querySelectorAll('*')];
    const props = ['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'opacity', 'font-family', 'font-size', 'font-weight', 'font-style', 'letter-spacing', 'text-anchor', 'dominant-baseline', 'stop-color', 'stop-opacity', 'visibility'];
    const geometry = { circle: ['cx', 'cy', 'r'], ellipse: ['cx', 'cy', 'rx', 'ry'], rect: ['x', 'y', 'width', 'height', 'rx', 'ry'], image: ['x', 'y', 'width', 'height'] };
    const inDefs = o => !!o.closest('defs, clipPath, mask, marker, pattern, symbol, linearGradient, radialGradient, filter');
    const cuts = []; // shapes of whose outline only a part shows
    src.forEach((o, i) => {
      if (!(o instanceof SVGElement)) return;
      const cs = getComputedStyle(o), t = dst[i], tag = o.tagName.toLowerCase();
      t.removeAttribute('style'); // its computed values follow as attributes; an inline style would win over them
      for (const p of props) { const v = cs.getPropertyValue(p); if (v && v !== 'normal' && v !== 'auto') t.setAttribute(p, v); }
      if (cs.display === 'none' && !inDefs(o)) t.setAttribute('display', 'none');
      for (const p of geometry[tag] || []) { const v = cs.getPropertyValue(p); if (/px$/.test(v)) t.setAttribute(p, String(parseFloat(v))); }
      const ds = dashes(o, cs);
      t.removeAttribute('pathLength'); t.removeAttribute('stroke-dasharray'); t.removeAttribute('stroke-dashoffset');
      if (ds && ds.cut) {
        const L = o.getTotalLength(), n = v => +v.toFixed(2);
        cuts.push({ t, d: ds.cut.map(([a, b]) => { const steps = Math.max(2, Math.ceil((b - a) / L * 96)); return Array.from({ length: steps + 1 }, (_, i) => { const q = o.getPointAtLength(a + (b - a) * i / steps); return (i ? 'L' : 'M') + n(q.x) + ' ' + n(q.y); }).join(''); }).join('') });
      }
      if (ds && ds.hidden) t.setAttribute('stroke', 'none');
      else if (ds && ds.list) { t.setAttribute('stroke-dasharray', ds.list); if (ds.offset) t.setAttribute('stroke-dashoffset', String(ds.offset)); }
      // where the browser draws it: its own transform, worked out from its place and its parent's
      if (o !== el && o instanceof SVGGraphicsElement && !(o instanceof SVGSVGElement) && tag !== 'tspan' && !inDefs(o) && o.parentNode && o.parentNode.getScreenCTM) {
        try {
          const m = o.parentNode.getScreenCTM().inverse().multiply(o.getScreenCTM());
          const f = [m.a, m.b, m.c, m.d, m.e, m.f].map(v => +v.toFixed(5));
          if (f.some(v => !Number.isFinite(v))) throw 0;
          if (Math.abs(f[0] * f[3] - f[1] * f[2]) < 1e-9) t.setAttribute('display', 'none'); // scaled to nothing
          else if (f.join() === '1,0,0,1,0,0') t.removeAttribute('transform');
          else t.setAttribute('transform', `matrix(${f.join(' ')})`);
        } catch { /* not on screen: as written */ }
      }
      if (tag === 'text' || tag === 'tspan') for (const c of t.childNodes) if (c.nodeType === 3) c.textContent = tcase(c.textContent, cs);
    });
    for (const { t, d } of cuts) {
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      for (const a of t.attributes) if (!/^(d|x|y|x1|y1|x2|y2|cx|cy|r|rx|ry|width|height|points|id|style|class)$/.test(a.name)) line.setAttribute(a.name, a.value);
      line.setAttribute('d', d); line.setAttribute('fill', 'none');
      t.parentNode.insertBefore(line, t.nextSibling);
      t.setAttribute('stroke', 'none');
    }
    // paint-order: stroke (a halo around a label): the shape with its outline, then the shape alone over it
    src.forEach((o, i) => {
      if (!(o instanceof SVGGraphicsElement) || o === el || inDefs(o) || o.tagName.toLowerCase() === 'tspan') return;
      const t = dst[i];
      if (!/^\s*stroke/.test(getComputedStyle(o).paintOrder || '') || !t.parentNode || (t.getAttribute('stroke') || 'none') === 'none') return;
      t.parentNode.insertBefore(t.cloneNode(true), t);
      for (const x of [t, ...t.querySelectorAll('*')]) x.setAttribute('stroke', 'none');
    });
    for (const a of clone.querySelectorAll('animate, animateMotion, animateTransform, set, script, style')) a.remove();
    const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
    for (const u of clone.querySelectorAll('use')) {
      const ref = (u.getAttribute('href') || u.getAttribute('xlink:href') || '').replace(/^#/, '');
      const t = ref && document.getElementById(ref);
      if (t && !el.contains(t) && !defs.querySelector('#' + CSS.escape(ref))) defs.appendChild(t.cloneNode(true));
    }
    if (defs.childNodes.length) clone.insertBefore(defs, clone.firstChild);
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('width', String(w)); clone.setAttribute('height', String(h));
    return new XMLSerializer().serializeToString(clone);
  }

  // A gradient's tile in the box (CSS background-size and -position: a gradient has no size of its own,
  // so auto is the box; a percentage position puts that point of the tile on that point of the box).
  function bgTile(size, pos, w, h) {
    const sz = (size || 'auto').trim();
    let tw = w, th = h;
    if (sz !== 'cover' && sz !== 'contain') {
      const p = sz.split(/\s+/), len = (v, ref) => (v === 'auto' ? null : v.endsWith('%') ? ref * parseFloat(v) / 100 : parseFloat(v));
      tw = len(p[0], w) ?? w; th = p.length > 1 ? (len(p[1], h) ?? h) : h;
    }
    const pp = (pos || '0% 0%').trim().split(/\s+/), off = (v, box, t) => (v && v.endsWith('%') ? (box - t) * parseFloat(v) / 100 : parseFloat(v) || 0);
    return { x: off(pp[0], w, tw), y: off(pp[1] || '0%', h, th), w: tw, h: th };
  }

  // words of a CSS value, calc() and colours kept whole; a length of it against what its percentage is of
  const words = s => { const out = []; let d = 0, cur = ''; for (const ch of s.trim()) { if (ch === '(') d++; if (ch === ')') d--; if (/\s/.test(ch) && d === 0) { if (cur) out.push(cur); cur = ''; } else cur += ch; } if (cur) out.push(cur); return out; };
  const clen = (v, ref) => { let t = 0; for (const m of v.matchAll(/([+-]?)\s*(\d*\.?\d+)(px|%)?/g)) t += (m[1] === '-' ? -1 : 1) * parseFloat(m[2]) * (m[3] === '%' ? ref / 100 : 1); return t; };
  // a gradient's stops (a colour with none, one, or two positions: "red 0 4px"), in % or px of a line L long;
  // a repeating one laid out over 0…1
  function gradientStops(parts, L, repeating) {
    let stops = [];
    for (const p of parts) {
      const c = color(p);
      if (!c) return null;
      const rest = p.replace(/rgba?\([^)]*\)|color\([^)]*\)|#[0-9a-f]+|^[a-z]+/i, '').trim();
      const ps = rest ? words(rest).map(v => clen(v, L) / Math.max(L, 1e-6)) : [];
      if (!ps.length) stops.push({ c, pos: null });
      for (const v of ps.slice(0, 2)) stops.push({ c, pos: v });
    }
    if (stops.length < 2) return null;
    if (stops[0].pos === null) stops[0].pos = 0;
    if (stops[stops.length - 1].pos === null) stops[stops.length - 1].pos = repeating ? stops[0].pos + 1 : 1;
    for (let i = 1; i < stops.length - 1; i++) if (stops[i].pos === null) {
      let j = i; while (stops[j].pos === null) j++;
      const a = stops[i - 1].pos, b = stops[j].pos;
      for (let k = i; k < j; k++) stops[k].pos = a + (b - a) * (k - i + 1) / (j - i + 1);
    }
    for (let i = 1; i < stops.length; i++) if (stops[i].pos < stops[i - 1].pos) stops[i].pos = stops[i - 1].pos;
    if (repeating) {
      const p0 = stops[0].pos, period = stops[stops.length - 1].pos - p0;
      if (period > 1e-4) {
        const one = stops.map((st) => ({ c: st.c, pos: st.pos - p0 }));
        const out = [];
        for (let k = Math.floor(-p0 / period) - 1; p0 + k * period < 1 && out.length < 4000; k++) for (const st of one) out.push({ c: st.c, pos: p0 + k * period + st.pos });
        stops = out.filter((st, i, a) => (st.pos >= 0 || (a[i + 1] && a[i + 1].pos > 0)) && (st.pos <= 1 || (a[i - 1] && a[i - 1].pos < 1)));
      }
    }
    // the browser fades a colour to "transparent" without going through black: the transparent end takes the
    // colour it fades from (two stops where it lies between two colours)
    return stops.flatMap((st, i) => {
      if (st.c.a > 0) return [st];
      const l = stops[i - 1] && stops[i - 1].c, r = stops[i + 1] && stops[i + 1].c;
      const clear = c => ({ c: { ...c, a: 0 }, pos: st.pos });
      if (l && r && l.a > 0 && r.a > 0) return [clear(l), clear(r)];
      return l && l.a > 0 ? [clear(l)] : r && r.a > 0 ? [clear(r)] : [st];
    });
  }
  const stopJson = stops => stops.map(st => ({ position: Math.max(0, Math.min(1, st.pos)), color: { r: st.c.r, g: st.c.g, b: st.c.b, a: st.c.a } }));
  // the direction a linear gradient runs in, in degrees; takes it off the list of its parts
  function gradientAngle(parts, tw, th) {
    const first = parts[0];
    if (/deg$/.test(first)) { parts.shift(); return parseFloat(first); }
    if (/^to /.test(first)) {
      parts.shift();
      const d = Math.atan2(tw, th) * 180 / Math.PI;
      return { top: 0, right: 90, bottom: 180, left: 270, 'top right': d, 'right top': d, 'bottom right': 180 - d, 'right bottom': 180 - d, 'bottom left': 180 + d, 'left bottom': 180 + d, 'top left': 360 - d, 'left top': 360 - d }[first.slice(3)] ?? null;
    }
    return 180;
  }
  function gradient(s, w, h, tile) {
    const T = tile || { x: 0, y: 0, w, h };
    const r = radialGradient(s, w, h, T);
    if (r) return r;
    // repeating-linear-gradient (a hatch, stripes): Figma has no repeating gradient — the period is laid out
    // again and again along the gradient line, as many stops as it takes
    const m = s.match(/^(repeating-)?linear-gradient\((.*)\)$/s);
    if (!m) return null;
    const parts = splitTop(m[2]), ang = gradientAngle(parts, T.w, T.h);
    if (ang === null) return null;
    const t = ang * Math.PI / 180, dx = Math.sin(t), dy = -Math.cos(t);
    const L = Math.abs(T.w * Math.sin(t)) + Math.abs(T.h * Math.cos(t));
    const stops = gradientStops(parts, L, !!m[1]);
    if (!stops) return null;
    const cx = T.x + T.w / 2, cy = T.y + T.h / 2;
    // stops before the start or past the end of the line: the line reaches as far as they do
    const lo = Math.min(0, stops[0].pos), hi = Math.max(1, stops[stops.length - 1].pos), at = v => ({ x: (cx + dx * L * (v - 0.5)) / w, y: (cy + dy * L * (v - 0.5)) / h });
    const s0 = at(lo), e0 = at(hi);
    return {
      type: 'GRADIENT_LINEAR', visible: true, opacity: 1, blendMode: 'NORMAL',
      gradientHandlePositions: [s0, e0, { x: s0.x - (e0.y - s0.y) * h / w, y: s0.y + (e0.x - s0.x) * w / h }],
      gradientStops: stopJson(stops.map(st => ({ c: st.c, pos: (st.pos - lo) / (hi - lo) }))),
    };
  }
  // radial-gradient: a circle or an ellipse around a point, as far as its size word says (farthest-corner if none)
  function radialGradient(s, w, h, T) {
    const m = s.match(/^radial-gradient\((.*)\)$/s);
    if (!m) return null;
    const parts = splitTop(m[1]);
    let shape = '', size = 'farthest-corner', cx = T.w / 2, cy = T.h / 2, own = [];
    if (!/^(rgba?|color)\(/.test(parts[0])) {
      const [how, where] = parts.shift().split(/(?:^|\s)at\s/);
      for (const v of words(how || '')) { if (v === 'circle' || v === 'ellipse') shape = v; else if (/^(closest|farthest)-(side|corner)$/.test(v)) size = v; else own.push(v); }
      if (where) { const named = { left: '0%', top: '0%', center: '50%', right: '100%', bottom: '100%' }, p = words(where).map(v => named[v] || v); cx = clen(p[0], T.w); cy = clen(p[1] || '50%', T.h); }
    }
    let rx, ry;
    if (own.length) { rx = clen(own[0], T.w); ry = own[1] ? clen(own[1], T.h) : rx; }
    else {
      const pick = size.startsWith('closest') ? Math.min : Math.max, x = pick(Math.abs(cx), Math.abs(T.w - cx)), y = pick(Math.abs(cy), Math.abs(T.h - cy));
      if (shape === 'circle') rx = ry = size.endsWith('side') ? pick(x, y) : Math.hypot(x, y);
      else { const k = size.endsWith('side') ? 1 : Math.SQRT2; rx = x * k; ry = y * k; }
    }
    if (!(rx > 0 && ry > 0)) return null;
    const stops = gradientStops(parts, rx, false);
    if (!stops) return null;
    const hi = Math.max(1, stops[stops.length - 1].pos), X = T.x + cx, Y = T.y + cy;
    return {
      type: 'GRADIENT_RADIAL', visible: true, opacity: 1, blendMode: 'NORMAL',
      gradientHandlePositions: [{ x: X / w, y: Y / h }, { x: X / w, y: (Y + ry * hi) / h }, { x: (X - rx * hi) / w, y: Y / h }],
      gradientStops: stopJson(stops.map(st => ({ c: st.c, pos: st.pos / hi }))),
    };
  }
  // A gradient the page tiles (a grid, scanlines, marching dashes): its tile drawn once as a picture, laid out by
  // FigCraft's tile paint. Only where the tile is smaller than the box, or a repeating gradient has many periods.
  function tiledGradient(s, w, h, T, repeat) {
    const m = s.match(/^(repeating-)?linear-gradient\((.*)\)$/s);
    if (!m) return null;
    const parts = splitTop(m[2]), ang = gradientAngle(parts, T.w, T.h);
    if (ang === null) return null;
    let tile = T, offX = T.x, offY = T.y;
    const rx = !/no-repeat|repeat-y/.test(repeat), ry = !/no-repeat|repeat-x/.test(repeat);
    const small = (rx && T.w < w - 0.5) || (ry && T.h < h - 0.5);
    const t = ang * Math.PI / 180, L = Math.abs(T.w * Math.sin(t)) + Math.abs(T.h * Math.cos(t));
    if (!small) {
      if (!m[1] || ang % 90 || T.w < w - 0.5 || T.h < h - 0.5) return null;
      const first = gradientStops(parts.slice(), L, false);
      const period = first && (first[first.length - 1].pos - first[0].pos) * L;
      if (!(period > 0.5) || L / period < 24) return null;
      const down = ang % 180 === 0;
      tile = { x: 0, y: 0, w: down ? 4 : period, h: down ? period : 4 };
      // the gradient line starts at the bottom for 0deg, at the right for 270deg
      offX = !down && ang % 360 === 270 ? w % period : 0; offY = down && ang % 360 === 0 ? h % period : 0;
    } else if ((!rx && T.w < w - 0.5) || (!ry && T.h < h - 0.5)) return null;
    const S = 2, pw = Math.max(1, Math.round(Math.min(tile.w, w) * S)), ph = Math.max(1, Math.round(Math.min(tile.h, h) * S));
    if (pw * ph > 4e6) return null;
    const LT = Math.abs(tile.w * Math.sin(t)) + Math.abs(tile.h * Math.cos(t)), stops = gradientStops(parts, LT, !!m[1]);
    if (!stops) return null;
    const c = document.createElement('canvas'); c.width = pw; c.height = ph;
    const ctx = c.getContext('2d'); if (!ctx) return null;
    ctx.scale(pw / Math.min(tile.w, w), ph / Math.min(tile.h, h));
    const mod = (v, n) => ((v % n) + n) % n, ox = mod(offX, tile.w), oy = mod(offY, tile.h), dx = Math.sin(t), dy = -Math.cos(t);
    for (const x of ox ? [ox - tile.w, ox] : [0]) for (const y of oy ? [oy - tile.h, oy] : [0]) {
      const cx = x + tile.w / 2, cy = y + tile.h / 2, g = ctx.createLinearGradient(cx - dx * LT / 2, cy - dy * LT / 2, cx + dx * LT / 2, cy + dy * LT / 2);
      for (const st of stops) if (st.pos >= 0 && st.pos <= 1) g.addColorStop(st.pos, `rgba(${Math.round(st.c.r * 255)},${Math.round(st.c.g * 255)},${Math.round(st.c.b * 255)},${st.c.a})`);
      ctx.fillStyle = g; ctx.fillRect(x, y, tile.w, tile.h);
    }
    const url = c.toDataURL('image/png'), k = key(url);
    images[k] = url;
    return { type: 'IMAGE', visible: true, opacity: 1, blendMode: 'NORMAL', imageRef: k, scaleMode: 'TILE', scalingFactor: 1 / S };
  }

  // A picture the page repeats (a grid, a texture): drawn once at the size it has there, as FigCraft's tile paint.
  function tiledImage(src, T) {
    const img = bgPictures[src];
    const S = 2, pw = Math.round(T.w * S), ph = Math.round(T.h * S);
    if (!img || !(pw > 0 && ph > 0) || pw * ph > 8e6) return null;
    try {
      const c = document.createElement('canvas'); c.width = pw; c.height = ph;
      const ctx = c.getContext('2d'), mod = (v, n) => ((v % n) + n) % n, ox = mod(T.x * S, pw), oy = mod(T.y * S, ph);
      for (const x of ox ? [ox - pw, ox] : [0]) for (const y of oy ? [oy - ph, oy] : [0]) ctx.drawImage(img, x, y, pw, ph);
      const url = c.toDataURL('image/png'), k = key(url);
      images[k] = url;
      return { type: 'IMAGE', visible: true, opacity: 1, blendMode: 'NORMAL', imageRef: k, scaleMode: 'TILE', scalingFactor: 1 / S };
    } catch { return null; } // a picture of another site the browser won't hand over
  }

  function shadows(s) {
    if (!s || s === 'none') return [];
    const out = [];
    for (const part of splitTop(s)) {
      const c = color(part); if (!c) continue;
      const inset = /inset/.test(part);
      const nums = part.replace(/rgba?\([^)]*\)|color\([^)]*\)/, '').replace('inset', '').trim().split(/\s+/).map(parseFloat);
      out.push({ type: inset ? 'INNER_SHADOW' : 'DROP_SHADOW', visible: true, blendMode: 'NORMAL', color: { r: c.r, g: c.g, b: c.b, a: c.a }, offset: { x: nums[0] || 0, y: nums[1] || 0 }, radius: nums[2] || 0, spread: nums[3] || 0 });
      stats.shadows++;
    }
    return out;
  }

  function radius(v, w, h) {
    const first = v.split(' ')[0];
    if (first.endsWith('%')) return Math.min(w, h) * parseFloat(first) / 100;
    return Math.min(px(first), Math.min(w, h) / 2);
  }

  function paint(node, cs, w, h, el) {
    const fills = [];
    const bg = color(cs.backgroundColor);
    if (bg && bg.a > 0) fills.push(solid(bg));
    const bi = cs.backgroundImage;
    if (bi && bi !== 'none') {
      const layers = splitTop(bi), sizes = splitTop(cs.backgroundSize || ''), positions = splitTop(cs.backgroundPosition || ''), repeats = splitTop(cs.backgroundRepeat || '');
      for (let i = layers.length - 1; i >= 0; i--) {
        const layer = layers[i];
        const um = layer.match(/^url\("?(.*?)"?\)$/);
        if (um) {
          const k = key(um[1]); images[k] = um[1]; stats.bgImages++;
          const bs = sizes[i] || sizes[0] || 'auto', n = natural[um[1]] || [], rp = repeats[i] || repeats[0] || 'repeat';
          // a picture at its own size or one given in px (an icon in a corner, a pattern): where it lies in the box, and
          // repeated from there
          if (bs !== 'cover' && bs !== 'contain' && bs !== '100% 100%' && n[0] && n[1] && w && h) {
            const q = words(bs), one = (v, ref) => (!v || v === 'auto' ? null : clen(v, ref));
            let tw = one(q[0], w), th = one(q[1], h);
            if (tw === null && th === null) { tw = n[0]; th = n[1]; } else if (tw === null) tw = th * n[0] / n[1]; else if (th === null) th = tw * n[1] / n[0];
            const T = bgTile(`${tw}px ${th}px`, positions[i] || positions[0], w, h);
            const again = (!/no-repeat|repeat-y/.test(rp) && (T.w < w - 0.5 || Math.abs(T.x) > 0.5)) || (!/no-repeat|repeat-x/.test(rp) && (T.h < h - 0.5 || Math.abs(T.y) > 0.5));
            const tile = again && tiledImage(um[1], T);
            fills.push(tile || { type: 'IMAGE', visible: true, opacity: 1, blendMode: 'NORMAL', imageRef: k, scaleMode: 'STRETCH', imageTransform: [[w / T.w, 0, -T.x / T.w], [0, h / T.h, -T.y / T.h]] });
            if (tile) delete images[k];
            continue;
          }
          const fit = bs === 'cover' ? 'cover' : bs === 'contain' ? 'contain' : bs === '100% 100%' ? 'fill' : 'auto';
          fills.push(imagePaint(k, fit, positions[i] || positions[0], w, h, n[0], n[1]));
        } else {
          const T = bgTile(sizes[i] || sizes[0], positions[i] || positions[0], w, h);
          const g = tiledGradient(layer, w, h, T, repeats[i] || repeats[0] || 'repeat') || gradient(layer, w, h, T);
          if (g) { fills.push(g); stats.gradients++; } else stats.gradientsSkipped++;
        }
      }
    }
    node.fills = fills;
    const bw = [px(cs.borderTopWidth), px(cs.borderRightWidth), px(cs.borderBottomWidth), px(cs.borderLeftWidth)];
    const bst = [cs.borderTopStyle, cs.borderRightStyle, cs.borderBottomStyle, cs.borderLeftStyle];
    const bc = [cs.borderTopColor, cs.borderRightColor, cs.borderBottomColor, cs.borderLeftColor];
    const vis = bw.map((v, i) => (bst[i] !== 'none' && bst[i] !== 'hidden' && (color(bc[i]) || { a: 0 }).a > 0 ? v : 0));
    // sides of another colour (a card with an accent down its left): a layer takes one stroke colour, the one most
    // sides have; the others are bars of their own
    if (node.type === 'FRAME') {
      const n = {}; vis.forEach((v, i) => { if (v > 0) n[bc[i]] = (n[bc[i]] || 0) + 1; });
      const main = Object.keys(n).sort((a, b) => n[b] - n[a])[0], B = node.absoluteBoundingBox;
      if (Object.keys(n).length > 1) vis.forEach((v, i) => {
        if (!v || bc[i] === main) return;
        const at = [{ x: B.x, y: B.y, width: B.width, height: v }, { x: B.x + B.width - v, y: B.y, width: v, height: B.height }, { x: B.x, y: B.y + B.height - v, width: B.width, height: v }, { x: B.x, y: B.y, width: v, height: B.height }][i];
        node.children.push({ id: id(), name: 'border-' + ['top', 'right', 'bottom', 'left'][i], type: 'RECTANGLE', visible: true, absoluteBoundingBox: at, fills: [solid(color(bc[i]))], strokes: [], effects: [], _z: 0, _abs: true });
        vis[i] = 0;
      });
    }
    node.strokes = [];
    if (vis.some(v => v > 0)) {
      const i = vis.findIndex(v => v > 0);
      const c = color(bc[i]);
      if (c && c.a > 0) {
        node.strokes = [solid(c)];
        node.strokeWeight = Math.max(...vis);
        node.strokeAlign = 'INSIDE';
        // Chrome's dashes: three widths on and two off below 3 px, two and one from there
        const bw1 = node.strokeWeight;
        if (bst[i] === 'dashed') node.strokeDashes = bw1 >= 3 ? [2 * bw1, bw1] : [3 * bw1, 2 * bw1];
        else if (bst[i] === 'dotted') node.strokeDashes = [bw1, bw1];
        if (!(vis[0] === vis[1] && vis[1] === vis[2] && vis[2] === vis[3])) node.individualStrokeWeights = { top: vis[0], right: vis[1], bottom: vis[2], left: vis[3] };
      }
    }
    const r = [radius(cs.borderTopLeftRadius, w, h), radius(cs.borderTopRightRadius, w, h), radius(cs.borderBottomRightRadius, w, h), radius(cs.borderBottomLeftRadius, w, h)];
    if (r.some(v => v > 0)) { if (r.every(v => v === r[0])) node.cornerRadius = r[0]; else node.rectangleCornerRadii = r; }
    const o = parseFloat(cs.opacity);
    if (o < 1) node.opacity = o;
    if (cs.mixBlendMode && cs.mixBlendMode !== 'normal') node.blendMode = cs.mixBlendMode === 'plus-lighter' ? 'LINEAR_DODGE' : cs.mixBlendMode.toUpperCase().replace(/-/g, '_');
    node.effects = shadows(cs.boxShadow);
    if (cs.transform && cs.transform !== 'none' && !/^matrix\(1, 0, 0, 1, 0, 0\)$/.test(cs.transform)) stats.transforms++;
  }

  const famCache = {};
  // the weight the text is drawn at: a variable font's "wght" setting wins over font-weight (a deck's
  // headings settle from wght 100 to 900 while their font-weight stays 600)
  function drawnWeight(cs) {
    const v = /["']wght["']\s+(-?[\d.]+)/.exec(cs.fontVariationSettings || '');
    return v ? Math.max(1, Math.min(1000, Math.round(parseFloat(v[1])))) : (parseInt(cs.fontWeight, 10) || 400);
  }
  function family(cs) {
    const k = cs.fontFamily;
    return famCache[k] || (famCache[k] = drawnFamily(k));
  }
  function tstyle(cs) {
    const fam = family(cs);
    const w = drawnWeight(cs);
    const it = cs.fontStyle === 'italic' || cs.fontStyle.startsWith('oblique');
    fonts[fam + '|' + w + '|' + (it ? 'i' : 'n')] = (fonts[fam + '|' + w + '|' + (it ? 'i' : 'n')] || 0) + 1;
    const fs = px(cs.fontSize);
    const st = { fontFamily: fam, fontWeight: w, italic: it, fontSize: fs, letterSpacing: cs.letterSpacing === 'normal' ? 0 : px(cs.letterSpacing) };
    const deco = cs.textDecorationLine || '';
    if (deco.includes('underline')) st.textDecoration = 'UNDERLINE';
    else if (deco.includes('line-through')) st.textDecoration = 'STRIKETHROUGH';
    // Small caps are a text case in Figma's file JSON and ride each run. Always written: a run set
    // back to normal inside a small-caps element has to say so, or it takes the element's case.
    st.textCase = cs.fontVariantCaps === 'small-caps' ? 'SMALL_CAPS' : cs.fontVariantCaps === 'all-small-caps' ? 'SMALL_CAPS_FORCED' : 'ORIGINAL';
    const c = color(cs.color) || { r: 0, g: 0, b: 0, a: 1 };
    st.fills = [solid(c)];
    return st;
  }
  // The OpenType features a text asks for, as Figma's file JSON carries them: tag → 1 or 0, under
  // `openTypeFlags` on the layer's style (the spelling FigCraft's reader takes at 6aa490a and still
  // takes at v0.19.0, where `opentypeFlags` comes first). font-feature-settings is the low-level word
  // and wins over the font-variant properties, as in CSS.
  const NUMERIC = { 'lining-nums': 'LNUM', 'oldstyle-nums': 'ONUM', 'proportional-nums': 'PNUM', 'tabular-nums': 'TNUM', 'diagonal-fractions': 'FRAC', 'stacked-fractions': 'AFRC', 'ordinal': 'ORDN', 'slashed-zero': 'ZERO' };
  const LIGATURES = { 'none': ['LIGA', 0, 'CLIG', 0, 'DLIG', 0, 'HLIG', 0, 'CALT', 0], 'common-ligatures': ['LIGA', 1, 'CLIG', 1], 'no-common-ligatures': ['LIGA', 0, 'CLIG', 0], 'discretionary-ligatures': ['DLIG', 1], 'no-discretionary-ligatures': ['DLIG', 0], 'historical-ligatures': ['HLIG', 1], 'no-historical-ligatures': ['HLIG', 0], 'contextual': ['CALT', 1], 'no-contextual': ['CALT', 0] };
  const CAPS = { 'all-small-caps': ['C2SC', 1], 'petite-caps': ['PCAP', 1], 'all-petite-caps': ['PCAP', 1, 'C2PC', 1], 'unicase': ['UNIC', 1], 'titling-caps': ['TITL', 1] };
  function features(cs) {
    const f = {};
    const put = list => { for (let i = 0; i + 1 < list.length; i += 2) f[list[i]] = list[i + 1]; };
    for (const t of (cs.fontVariantLigatures || '').split(/\s+/)) if (LIGATURES[t]) put(LIGATURES[t]);
    // Letter-spacing switches ligatures and contextual forms off in Chrome, whatever font-variant-ligatures
    // says; only font-feature-settings brings one back (measured 1 Dec: "office fluffy" in Source Serif 4,
    // "12:30 -> 3x4" in Inter). FigCraft keeps them on, so tracked headlines came out with fi, fl and Th joined.
    if (cs.letterSpacing !== 'normal' && px(cs.letterSpacing) !== 0) put(['LIGA', 0, 'CLIG', 0, 'DLIG', 0, 'HLIG', 0, 'CALT', 0]);
    for (const t of (cs.fontVariantNumeric || '').split(/\s+/)) if (NUMERIC[t]) f[NUMERIC[t]] = 1;
    if (CAPS[cs.fontVariantCaps]) put(CAPS[cs.fontVariantCaps]);
    if (cs.fontVariantPosition === 'super') f.SUPS = 1; else if (cs.fontVariantPosition === 'sub') f.SUBS = 1;
    if (/historical-forms/.test(cs.fontVariantAlternates || '')) f.HIST = 1;
    if (cs.fontKerning === 'none') f.KERN = 0;
    for (const m of (cs.fontFeatureSettings || '').matchAll(/["']([\x20-\x7e]{4})["']\s*(on|off|\d+)?/g)) f[m[1].toUpperCase()] = m[2] === 'off' || m[2] === '0' ? 0 : 1;
    return f;
  }
  const tcase = (s, cs) => cs.textTransform === 'uppercase' ? s.toUpperCase() : cs.textTransform === 'lowercase' ? s.toLowerCase() : cs.textTransform === 'capitalize' ? s.replace(/(^|\s)(\S)/g, (m, a, b) => a + b.toUpperCase()) : s;
  const isInline = el => { const d = getComputedStyle(el).display; return d === 'inline' || d === 'contents'; };
  function inlineOnly(el) {
    for (const c of el.childNodes) {
      if (c.nodeType === 3) continue;
      if (c.nodeType !== 1) continue;
      if (c.tagName === 'BR') continue;
      if (['IMG', 'SVG', 'svg', 'VIDEO', 'CANVAS', 'IFRAME', 'PICTURE', 'INPUT', 'BUTTON', 'SELECT', 'TEXTAREA'].includes(c.tagName)) return false;
      if (!isInline(c) || !inlineOnly(c)) return false;
    }
    return true;
  }
  const hasText = el => [...el.childNodes].some(c => c.nodeType === 3 && c.textContent.trim());
  const deepText = el => !!el.textContent.trim();

  // A CSS path that finds this element again on the page: from the nearest id, else from body.
  function selectorOf(el) {
    const parts = [];
    for (let e = el; e && e.nodeType === 1 && e !== document.documentElement; e = e.parentElement) {
      if (e.id && document.querySelectorAll('#' + CSS.escape(e.id)).length === 1) { parts.unshift('#' + CSS.escape(e.id)); break; }
      const tag = e.tagName.toLowerCase();
      if (tag === 'body') { parts.unshift('body'); break; }
      const same = e.parentElement ? [...e.parentElement.children].filter(s => s.tagName === e.tagName) : [];
      parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(e) + 1})` : tag);
    }
    return parts.join(' > ');
  }
  // An element's identity across states (hover, an opened card, a moved kanban card): the path from
  // <body>, each step its tag plus the React key that keyed it (a lead id), else its place among
  // same-tag siblings. Smart animate matches layers by name and hierarchy, so a layer's name carries
  // the same step: never two siblings named alike, never a name that changes with the content.
  const reactKey = el => {
    const fk = Object.keys(el).find(k => k.startsWith('__reactFiber$'));
    for (let f = fk && el[fk]; f; f = f.return) {
      if (f.key != null) return String(f.key);
      if (f.return && f.return.stateNode instanceof Element) break; // reached the parent element
    }
    return null;
  };
  const idMemo = new Map();
  const stepOf = el => {
    const tag = el.tagName.toLowerCase();
    const k = reactKey(el);
    if (k != null) return { step: tag + '[' + k + ']', key: k, nth: 0 };
    let nth = 1;
    for (let p = el.previousElementSibling; p; p = p.previousElementSibling) if (p.tagName === el.tagName && reactKey(p) == null) nth++;
    return { step: nth > 1 ? tag + ':' + nth : tag, key: null, nth };
  };
  const identityOf = el => {
    if (idMemo.has(el)) return idMemo.get(el);
    const parent = el.parentElement && el.parentElement !== document.documentElement ? identityOf(el.parentElement) : '';
    const v = (parent ? parent + '/' : '') + stepOf(el).step;
    idMemo.set(el, v);
    return v;
  };
  const anchor = (el, tag) => {
    const o = { selector: selectorOf(el), tag, id: identityOf(el) };
    if (tag === 'a' && el.getAttribute('href')) o.href = el.getAttribute('href');
    if (tag === 'img' && el.getAttribute('src')) o.src = el.getAttribute('src');
    const morph = getComputedStyle(el).viewTransitionName;
    if (morph && morph !== 'none' && morph !== 'auto') o.morph = morph;
    return { oskar: o };
  };

  // Whether the words would take fewer lines than the browser gave them, were the box a hair wider or the letter
  // spacing after a line's last letter not counted (FigCraft doesn't).
  let wrapCtx = null;
  function fitsTighter(text, cs, width, lines) {
    if (lines > 12) return false;
    if (!wrapCtx) wrapCtx = document.createElement('canvas').getContext('2d');
    const ctx = wrapCtx, ls = cs.letterSpacing === 'normal' ? 0 : px(cs.letterSpacing);
    ctx.font = `${cs.fontStyle} ${drawnWeight(cs)} ${cs.fontSize} ${cs.fontFamily}`;
    ctx.letterSpacing = ls + 'px';
    const w = t => ctx.measureText(t).width - ls;
    let n = 0;
    for (const para of text.split('\n')) {
      let line = ''; n++;
      for (const word of para.split(' ')) { const t = line ? line + ' ' + word : word; if (line && w(t) > width + 1.5) { n++; line = word; } else line = t; }
    }
    return n < lines;
  }
  const fontKey = s => [s.fontFamily, drawnWeight(s), s.fontStyle, s.fontStretch].join('|');
  function textNode(range, runs, cs, container, owner) {
    const rects = [...range.getClientRects()].filter(r => r.width > 0.5 && r.height > 0.5);
    if (!rects.length) return null;
    const tops = [];
    for (const r of rects) { const mid = r.top + r.height / 2; if (!tops.some(t => Math.abs(t.mid - mid) < r.height * 0.6)) tops.push({ mid, top: r.top, h: r.height }); }
    tops.sort((a, b) => a.mid - b.mid);
    const lines = tops.length;
    const bb = range.getBoundingClientRect();
    let chars = '';
    const overrides = [];
    const table = {};
    const base = tstyle(cs);
    let oid = 0;
    const sig = s => JSON.stringify(s);
    const seen = {}, lent = {};
    for (const run of runs) {
      let o = 0;
      if (run.cs) {
        const st = tstyle(run.cs);
        // A run in another face (an <em>, a <strong>, a <code>): the worker finds its file too and
        // names the run by the face Chrome drew it with, as it does for the text's own.
        const fk = fontKey(run.cs);
        if (fk !== fontKey(cs) && !runFonts[fk]) runFonts[fk] = { selector: selectorOf(run.el), family: st.fontFamily, weight: st.fontWeight, italic: st.italic };
        if (sig(st) !== sig(base)) { const s = sig(st); if (!seen[s]) { seen[s] = ++oid; table[oid] = st; } o = seen[s]; }
      }
      for (let i = 0; i < run.text.length; i++) overrides.push(o);
      chars += run.text;
      // characters beyond the letters: the installed font each is borrowed from, if it isn't the text's own
      const rs = run.cs || cs;
      for (const ch of run.text) {
        const cp = ch.codePointAt(0);
        if (cp < 0x2010 || (cp >= 0x2010 && cp <= 0x2027) || cp === 0x20ac || (cp >= 0x2e80 && cp < 0x1f000) || cp === 0xfe0f || cp === 0x200d || lent[ch] !== undefined) continue;
        const who = lendersOf(ch, `${rs.fontStyle} ${drawnWeight(rs)}`, rs.fontFamily);
        if (who.length) lent[ch] = who;
      }
    }
    const lhCss = cs.lineHeight === 'normal' ? null : px(cs.lineHeight);
    const contentH = tops[0].h;
    const lh = lhCss || contentH;
    const style = Object.assign({}, base, { lineHeightPx: lh, lineHeightUnit: 'PIXELS', textAlignVertical: 'TOP' });
    // FigCraft keeps features per layer, not per run. Runs that all ask for the same set (a lone
    // <span> carrying tabular numbers) give that set; where they differ the element's own stands
    // and the text is counted (stats.mixedFeatures).
    const sets = [...new Set(runs.map(r => JSON.stringify(features(r.cs || cs))))];
    const flags = sets.length === 1 ? JSON.parse(sets[0]) : features(cs);
    if (sets.length > 1) stats.mixedFeatures++;
    if (Object.keys(flags).length) style.openTypeFlags = flags;
    const fills = style.fills; delete style.fills;
    let box;
    const hard = chars.split('\n').length;
    const ta0 = cs.textAlign;
    if (lines === 1 || lines === hard) {
      style.textAutoResize = 'WIDTH_AND_HEIGHT';
      style.textAlignHorizontal = lines === 1 ? 'LEFT' : ta0 === 'center' ? 'CENTER' : (ta0 === 'right' || ta0 === 'end') ? 'RIGHT' : 'LEFT';
      box = { x: bb.left + sx, y: tops[0].top - (lh - contentH) / 2 + sy, width: bb.width, height: lines * lh };
    } else {
      const cr = container.getBoundingClientRect();
      const ccs = getComputedStyle(container);
      const left = cr.left + px(ccs.paddingLeft) + px(ccs.borderLeftWidth);
      const width = cr.width - px(ccs.paddingLeft) - px(ccs.paddingRight) - px(ccs.borderLeftWidth) - px(ccs.borderRightWidth);
      const usable = width >= bb.width - 1 && left <= bb.left + 1 && !fitsTighter(chars, cs, width, lines);
      style.textAutoResize = 'HEIGHT';
      const ta = cs.textAlign;
      style.textAlignHorizontal = ta === 'center' ? 'CENTER' : (ta === 'right' || ta === 'end') ? 'RIGHT' : ta === 'justify' ? 'JUSTIFIED' : 'LEFT';
      box = { x: (usable ? left : bb.left) + sx, y: tops[0].top - (lh - contentH) / 2 + sy, width: usable ? Math.max(width, bb.width + 0.6) : bb.width + Math.max(0.6, Math.min(1, width - bb.width)), height: lines * lh };
      stats.multiLineTexts++;
    }
    stats.texts++; stats.lines += lines;
    const tid = id();
    const node = { id: tid, name: 'Text', type: 'TEXT', visible: true, absoluteBoundingBox: box, characters: chars, style, fills, strokes: [], effects: shadows(cs.textShadow), characterStyleOverrides: oid ? overrides : [], styleOverrideTable: table,
      pluginData: { oskar: { selector: selectorOf(owner || container), font: fontKey(cs), ...(Object.keys(lent).length ? { lent: JSON.stringify(lent) } : {}) } } };
    const o = parseFloat(cs.opacity);
    texts.push({ id: node.id, lines, soft: !(lines === 1 || lines === hard), bw: bb.width, chars: chars.length, x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width), h: Math.round(box.height), family: base.fontFamily, size: base.fontSize });
    return node;
  }

  function collectRuns(el, runs, top) {
    for (const c of el.childNodes) {
      if (c.nodeType === 3) {
        const cs = getComputedStyle(c.parentElement);
        let t = c.textContent;
        if (!/pre/.test(cs.whiteSpace)) t = t.replace(/\s+/g, ' ');
        runs.push({ text: tcase(t, cs), cs: c.parentElement === top ? null : cs, el: c.parentElement });
      } else if (c.nodeType === 1) {
        if (c.tagName === 'BR') runs.push({ text: '\n', cs: null });
        else if (getComputedStyle(c).display !== 'none') collectRuns(c, runs, top);
      }
    }
  }
  function trimRuns(runs) {
    // collapse spaces across run borders and trim the ends, as the browser does
    let prevSpace = true;
    for (const r of runs) {
      let out = '';
      for (const ch of r.text) {
        if (ch === ' ') { if (!prevSpace) out += ch; prevSpace = true; }
        else if (ch === '\n') { out = out.replace(/ $/, '') + ch; prevSpace = true; }
        else { out += ch; prevSpace = false; }
      }
      r.text = out;
    }
    for (let i = runs.length - 1; i >= 0; i--) { if (runs[i].text.endsWith(' ')) { runs[i].text = runs[i].text.slice(0, -1); } if (runs[i].text) break; }
    return runs.filter(r => r.text);
  }

  const zrank = cs => { if (cs.position === 'static') return 0; const z = parseInt(cs.zIndex, 10); return isNaN(z) ? 1 : z < 0 ? -1 : 1 + z; };

  // ---- level two: containers handed over as auto layout, so FigCraft's layout places the boxes ----
  // Spacing comes from the measured boxes (the render knows collapsed margins; the stylesheet doesn't).
  // A child whose gap or offset differs from its siblings' gets a wrapper frame carrying it as padding.
  const L2 = (opts && opts.level) >= 2;
  const bx = k => k.absoluteBoundingBox;
  const near = (a, b, t) => Math.abs(a - b) <= (t === undefined ? 1 : t);
  const gapOf = v => (v === 'normal' || !v) ? 0 : px(v);
  function wrapper(child, padTop, padLeft, width, horizontal) {
    stats.wrappers = (stats.wrappers || 0) + 1;
    const b = bx(child);
    const w = { id: id(), name: 'gap', type: 'FRAME', visible: true, fills: [], strokes: [], effects: [], clipsContent: false,
      absoluteBoundingBox: horizontal ? { x: b.x - padLeft, y: b.y - padTop, width: b.width + padLeft, height: b.height + padTop }
                                      : { x: b.x - padLeft, y: b.y - padTop, width, height: b.height + padTop },
      layoutMode: horizontal ? 'HORIZONTAL' : 'VERTICAL', itemSpacing: 0, paddingTop: padTop, paddingLeft: padLeft, paddingRight: 0, paddingBottom: 0,
      primaryAxisSizingMode: 'AUTO', counterAxisSizingMode: horizontal ? 'AUTO' : 'FIXED',
      layoutSizingHorizontal: horizontal ? 'HUG' : 'FIXED', layoutSizingVertical: 'HUG', children: [child] };
    return w;
  }
  function insets(cs) {
    return { t: px(cs.paddingTop) + px(cs.borderTopWidth), r: px(cs.paddingRight) + px(cs.borderRightWidth),
             b: px(cs.paddingBottom) + px(cs.borderBottomWidth), l: px(cs.paddingLeft) + px(cs.borderLeftWidth) };
  }
  // A stack along one axis: children in order, spacing between them read off the boxes.
  function stack(node, flow, horizontal, cs, mainAlign) {
    const b = bx(node), p = insets(cs);
    const s0 = k => horizontal ? bx(k).x : bx(k).y, e0 = k => horizontal ? bx(k).x + bx(k).width : bx(k).y + bx(k).height;
    const items = flow.slice().sort((a, c) => s0(a) - s0(c));
    for (let i = 1; i < items.length; i++) if (s0(items[i]) < e0(items[i - 1]) - 1) return null; // overlap: not a stack
    const spans = []; for (let i = 1; i < items.length; i++) spans.push(s0(items[i]) - e0(items[i - 1]));
    const gap = spans.length ? Math.max(0, Math.min(...spans)) : 0;
    const lead = s0(items[0]) - (horizontal ? b.x : b.y);
    // an alignment along the stack counts only where it puts the children where the browser did (a margin or a shift
    // makes "centred" something else): else they start where the first one stands
    if (mainAlign && mainAlign !== 'MIN') {
      const before = lead - (horizontal ? p.l : p.t), after = (horizontal ? b.x + b.width : b.y + b.height) - e0(items[items.length - 1]) - (horizontal ? p.r : p.b);
      const held = mainAlign === 'CENTER' ? near(before, after, 1.5) : mainAlign === 'MAX' ? near(after, 0, 1) : near(before, 0, 1) && (items.length < 2 || near(after, 0, 1)) && spans.every(v => near(v, spans[0], 1.5));
      if (!held) mainAlign = 'MIN';
    }
    const props = { layoutMode: horizontal ? 'HORIZONTAL' : 'VERTICAL', itemSpacing: mainAlign === 'SPACE_BETWEEN' ? 0 : gap,
      primaryAxisAlignItems: mainAlign || 'MIN', primaryAxisSizingMode: 'FIXED', counterAxisSizingMode: 'FIXED',
      paddingTop: horizontal ? p.t : (mainAlign && mainAlign !== 'MIN' ? p.t : lead), paddingBottom: p.b,
      paddingLeft: horizontal ? (mainAlign && mainAlign !== 'MIN' ? p.l : lead) : p.l, paddingRight: p.r };
    // cross axis: where each child sits across the stack
    const cStart = horizontal ? b.y + props.paddingTop : b.x + props.paddingLeft;
    const cSize = horizontal ? b.height - props.paddingTop - props.paddingBottom : b.width - props.paddingLeft - props.paddingRight;
    const cOff = k => (horizontal ? bx(k).y : bx(k).x) - cStart, cLen = k => horizontal ? bx(k).height : bx(k).width;
    // A child pulled out past the start (a negative margin: Sursee's logo sits 430 px over the nav)
    // is an overhang padding can't hold: the container keeps its children where the browser put them.
    // Text doesn't count: its line boxes stick out past a tight line-height by a few pixels (Silke).
    const pulled = k => k.type !== 'TEXT';
    if ((lead < -0.5 && pulled(items[0])) || items.some(k => pulled(k) && cOff(k) < -0.5)) return null;
    let cross = 'MIN';
    const ai = cs.alignItems;
    if (cs.display.includes('flex')) {
      cross = ai === 'center' ? 'CENTER' : (ai === 'flex-end' || ai === 'end') ? 'MAX' : 'MIN';
      // (a baseline, a child with an alignment of its own: each child's own offset says where it stands)
      if (cross === 'CENTER' && !items.every(k => near(cOff(k), (cSize - cLen(k)) / 2, 0.8)) || cross === 'MAX' && !items.every(k => near(cOff(k) + cLen(k), cSize, 0.8))) cross = 'MIN';
    }
    else if (items.every(k => near(cOff(k), cSize - cOff(k) - cLen(k), 1.5)) && !items.every(k => near(cOff(k), 0))) cross = 'CENTER';
    props.counterAxisAlignItems = cross;
    // what grows fills what is left, in equal parts: children the page let grow unequally (a search field with a
    // max-width beside a spacer) keep their size but for the largest; where room is left over or missing, nothing fills
    if (cs.display.includes('flex')) {
      const main = k => (horizontal ? bx(k).width : bx(k).height), growers = items.filter(k => k._grow > 0);
      const left = (horizontal ? b.x + b.width - p.r : b.y + b.height - p.b) - e0(items[items.length - 1]);
      const largest = growers.reduce((m, k) => (!m || main(k) > main(m) ? k : m), null);
      if (growers.length && !growers.every(k => near(main(k), main(growers[0]), 1))) for (const k of growers) if (k !== largest) k._grow = 0;
      if (Math.abs(left) > 1.5) for (const k of growers) k._grow = 0; // (or the row is fuller than it is wide)
    }
    const children = items.map((k, i) => {
      const extra = i === 0 ? 0 : (mainAlign === 'SPACE_BETWEEN' ? 0 : spans[i - 1] - gap);
      const off = cross === 'MIN' ? cOff(k) : 0;
      const fill = near(cLen(k), cSize, 1);
      if (fill && k.type === 'FRAME') { if (horizontal) k.layoutSizingVertical = 'FILL'; else k.layoutSizingHorizontal = 'FILL'; }
      if (k._grow > 0 && cs.display.includes('flex')) { if (horizontal) k.layoutSizingHorizontal = 'FILL'; else k.layoutSizingVertical = 'FILL'; }
      if (extra > 0.5 || off > 0.5) { const w = horizontal ? wrapper(k, off, extra, 0, true) : wrapper(k, extra, off, cSize, false); w.counterAxisAlignItems = cross === 'BASELINE' ? 'MIN' : cross; return w; }
      return k;
    });
    // A vertical stack whose height is its content (block flow, column flex without a set height)
    // hugs, so a gap or a text that grows on the canvas pushes what follows, as on the page. A height
    // the content doesn't explain (100vh heroes, min-height) stays fixed.
    if (!horizontal && mainAlign !== 'SPACE_BETWEEN') {
      const last = items[items.length - 1];
      const content = e0(last) - b.y + p.b;
      if (near(content, b.height, 1.5)) props.primaryAxisSizingMode = 'AUTO';
    }
    return { props, children };
  }
  function gridLayout(node, flow, cs) {
    const cols = cs.gridTemplateColumns.split(/\s+/).filter(Boolean), rows = cs.gridTemplateRows.split(/\s+/).filter(Boolean);
    if (cols[0] === 'none' || rows[0] === 'none' || ![...cols, ...rows].every(t => /^[\d.]+px$/.test(t))) return null;
    const b = bx(node), p = insets(cs), cg = gapOf(cs.columnGap), rg = gapOf(cs.rowGap);
    const starts = (tracks, origin, g) => { const out = []; let at = origin; for (const t of tracks) { out.push([at, at + px(t)]); at += px(t) + g; } return out; };
    const cs0 = starts(cols, b.x + p.l, cg), rs0 = starts(rows, b.y + p.t, rg);
    const cell = (tr, a, len) => { let i = tr.findIndex(([s, e]) => a >= s - 1.5 && a < e - 0.5); if (i < 0) return null; let j = i; while (j + 1 < tr.length && tr[j][1] < a + len - 1.5) j++; return [i, j - i + 1]; };
    const children = [];
    for (const k of flow) {
      const c = cell(cs0, bx(k).x, bx(k).width), r = cell(rs0, bx(k).y, bx(k).height);
      if (!c || !r) return null;
      k.gridColumnAnchorIndex = c[0]; k.gridColumnSpan = c[1]; k.gridRowAnchorIndex = r[0]; k.gridRowSpan = r[1];
      const cw = cs0[c[0] + c[1] - 1][1] - cs0[c[0]][0], rh = rs0[r[0] + r[1] - 1][1] - rs0[r[0]][0];
      if (k.type === 'FRAME') { if (near(bx(k).width, cw)) k.layoutSizingHorizontal = 'FILL'; if (near(bx(k).height, rh)) k.layoutSizingVertical = 'FILL'; }
      // a child that isn't at its cell's start: centred in it or at its end, as its cell's alignment; anywhere else, in
      // a frame the size of the cell that holds it there
      const x0 = cs0[c[0]][0], y0 = rs0[r[0]][0], left = bx(k).x - x0, top = bx(k).y - y0;
      if (Math.abs(left) > 0.6 || Math.abs(top) > 0.6) {
        if (left < -0.6 || top < -0.6) return null; // it overhangs its cell: the children stay where the browser put them
        const b2 = bx(k), how = (a, z) => (a <= 0.6 ? 'MIN' : near(a, z, 1.2) ? 'CENTER' : z <= 0.6 ? 'MAX' : null);
        const ha = how(left, cw - left - b2.width), va = how(top, rh - top - b2.height);
        if (ha && va) { k.gridChildHorizontalAlign = ha; k.gridChildVerticalAlign = va; }
        else {
          const cell = { id: id(), name: 'cell', type: 'FRAME', visible: true, fills: [], strokes: [], effects: [], clipsContent: false,
            absoluteBoundingBox: { x: x0, y: y0, width: cw, height: rh }, layoutMode: 'VERTICAL', itemSpacing: 0, paddingTop: Math.max(0, top), paddingLeft: Math.max(0, left), paddingRight: 0, paddingBottom: 0,
            primaryAxisSizingMode: 'FIXED', counterAxisSizingMode: 'FIXED', primaryAxisAlignItems: 'MIN', counterAxisAlignItems: 'MIN', layoutSizingHorizontal: 'FILL', layoutSizingVertical: 'FILL', children: [k], _z: k._z, _abs: k._abs, _grow: k._grow };
          for (const f of ['gridColumnAnchorIndex', 'gridColumnSpan', 'gridRowAnchorIndex', 'gridRowSpan']) { cell[f] = k[f]; delete k[f]; }
          if (k.layoutSizingVertical === 'FILL') delete k.layoutSizingVertical;
          if (k.layoutSizingHorizontal === 'FILL' && left > 0.6) delete k.layoutSizingHorizontal;
          stats.wrappers = (stats.wrappers || 0) + 1;
          children.push(cell);
          continue;
        }
      }
      children.push(k);
    }
    return { props: { layoutMode: 'GRID', gridColumnCount: cols.length, gridRowCount: rows.length, gridColumnsSizing: cols.join(' '), gridRowsSizing: rows.join(' '),
      gridColumnGap: cg, gridRowGap: rg, paddingTop: p.t, paddingRight: p.r, paddingBottom: p.b, paddingLeft: p.l,
      primaryAxisSizingMode: 'FIXED', counterAxisSizingMode: 'FIXED' }, children };
  }
  function autoLayout(node, cs) {
    const flow = node.children.filter(k => !k._abs), abs = node.children.filter(k => k._abs);
    if (!flow.length) return false;
    const d = cs.display;
    let L = null, kind = null;
    if (d.includes('grid')) { L = gridLayout(node, flow, cs); kind = 'grid'; }
    else if (d.includes('flex')) {
      if (cs.flexDirection.endsWith('reverse') || cs.flexWrap !== 'nowrap') L = null;
      else { const jc = cs.justifyContent; const main = jc === 'center' ? 'CENTER' : (jc === 'flex-end' || jc === 'end') ? 'MAX' : jc === 'space-between' ? 'SPACE_BETWEEN' : 'MIN';
             L = stack(node, flow, cs.flexDirection.startsWith('row'), cs, main); }
      kind = 'flex';
    } else { L = stack(node, flow, false, cs) || stack(node, flow, true, cs); kind = 'block'; }
    if (!L) { stats.unmapped = (stats.unmapped || 0) + 1; stats['unmapped_' + kind] = (stats['unmapped_' + kind] || 0) + 1; return false; }
    Object.assign(node, L.props);
    for (const k of abs) k.layoutPositioning = 'ABSOLUTE';
    // Paint order: an absolute child goes below the flow when it stacks lower than the flow's highest
    // child, or as high but earlier in the page (a hero photo under its positioned content).
    const order = new Map(node.children.map((k, i) => [k, i]));
    const flowZ = Math.max(...flow.map(k => k._z || 0)), firstAtZ = Math.min(...flow.filter(k => (k._z || 0) === flowZ).map(k => order.get(k)));
    const below = k => (k._z || 0) < flowZ || ((k._z || 0) === flowZ && order.get(k) < firstAtZ);
    const byZ = (a, c) => (a._z || 0) - (c._z || 0) || order.get(a) - order.get(c);
    node.children = [...abs.filter(below).sort(byZ), ...L.children, ...abs.filter(k => !below(k)).sort(byZ)];
    stats['mapped_' + kind] = (stats['mapped_' + kind] || 0) + 1;
    stats.autoLayout++;
    return true;
  }
  function pseudo(el, which, parentBox) {
    const cs = getComputedStyle(el, which);
    if (!cs.content || cs.content === 'none' || cs.content === 'normal') return null;
    if (cs.display === 'none') return null;
    stats.pseudo++;
    if (el.hasAttribute(which === '::before' ? 'data-oskar-before' : 'data-oskar-after')) return null; // walked as an element (below)
    if (cs.position !== 'absolute') { stats.pseudoSkipped++; return null; }
    const pcs = getComputedStyle(el);
    const w = px(cs.width) + px(cs.paddingLeft) + px(cs.paddingRight) + px(cs.borderLeftWidth) + px(cs.borderRightWidth);
    const h = px(cs.height) + px(cs.paddingTop) + px(cs.paddingBottom) + px(cs.borderTopWidth) + px(cs.borderBottomWidth);
    if (!(w > 0 && h > 0)) { stats.pseudoSkipped++; return null; }
    const x = parentBox.x + px(pcs.borderLeftWidth) + px(cs.left), y = parentBox.y + px(pcs.borderTopWidth) + px(cs.top);
    const node = { id: id(), name: which, type: 'RECTANGLE', visible: true, absoluteBoundingBox: { x, y, width: w, height: h }, _z: zrank(cs), _abs: true };
    paint(node, cs, w, h, null);
    return node;
  }

  // What clip-path cuts an element to, as a layer that masks; mask-image as one that fades it.
  function clipShape(v, B) {
    if (!v || v === 'none') return null;
    const m = v.match(/^([a-z]+)\((.*)\)/s);
    if (!m) return null;
    const base = { id: id(), name: 'clip', visible: true, isMask: true, maskType: 'VECTOR', fills: [solid({ r: 0, g: 0, b: 0, a: 1 })], strokes: [], effects: [], _z: 0 };
    const [arg, round] = m[2].split(/\s+round\s+/);
    if (m[1] === 'polygon') {
      const rule = /^\s*evenodd/.test(arg) ? 'EVENODD' : 'NONZERO';
      const pts = splitTop(arg.replace(/^\s*(evenodd|nonzero)\s*,/, '')).map(p => { const [x, y] = words(p); return [clen(x, B.width), clen(y || '0', B.height)]; });
      if (pts.length < 3) return null;
      const x0 = Math.min(...pts.map(p => p[0])), y0 = Math.min(...pts.map(p => p[1])), x1 = Math.max(...pts.map(p => p[0])), y1 = Math.max(...pts.map(p => p[1]));
      if (pts.length === 4 && pts.every(p => (near(p[0], x0, 0.01) || near(p[0], x1, 0.01)) && (near(p[1], y0, 0.01) || near(p[1], y1, 0.01))) && x0 <= 0 && y0 <= 0 && x1 >= B.width && y1 >= B.height) return null; // the whole box
      const r = v2 => Math.round(v2 * 1000) / 1000;
      return { ...base, type: 'VECTOR', absoluteBoundingBox: { x: B.x + x0, y: B.y + y0, width: x1 - x0, height: y1 - y0 }, fillGeometry: [{ path: pts.map((p, i) => (i ? 'L' : 'M') + r(p[0] - x0) + ' ' + r(p[1] - y0)).join(' ') + ' Z', windingRule: rule }] };
    }
    if (m[1] === 'inset') {
      const p = words(arg), t = clen(p[0] || '0', B.height), rt = clen(p[1] || p[0] || '0', B.width), b = clen(p[2] || p[0] || '0', B.height), l = clen(p[3] || p[1] || p[0] || '0', B.width);
      if (!t && !rt && !b && !l && !round) return null;
      const w = Math.max(0, B.width - l - rt), h = Math.max(0, B.height - t - b), rad = round ? Math.min(clen(words(round)[0], Math.min(w, h)), w / 2, h / 2) : 0;
      return { ...base, type: 'RECTANGLE', absoluteBoundingBox: { x: B.x + l, y: B.y + t, width: w, height: h }, ...(rad > 0 ? { cornerRadius: rad } : {}) };
    }
    if (m[1] === 'circle' || m[1] === 'ellipse') {
      const [how, where] = arg.split(/(?:^|\s)at\s/), c = words(where || '50% 50%'), cx = clen(c[0], B.width), cy = clen(c[1] || '50%', B.height);
      const q = words(how || ''), side = (v2, a, b, ref) => (!v2 || v2 === 'closest-side' ? Math.min(Math.abs(a), Math.abs(b)) : v2 === 'farthest-side' ? Math.max(Math.abs(a), Math.abs(b)) : clen(v2, ref));
      let rx, ry;
      if (m[1] === 'circle') rx = ry = !q[0] || /side$/.test(q[0]) ? (q[0] === 'farthest-side' ? Math.max : Math.min)(Math.abs(cx), Math.abs(B.width - cx), Math.abs(cy), Math.abs(B.height - cy)) : clen(q[0], Math.hypot(B.width, B.height) / Math.SQRT2);
      else { rx = side(q[0], cx, B.width - cx, B.width); ry = side(q[1], cy, B.height - cy, B.height); }
      return { ...base, type: 'ELLIPSE', absoluteBoundingBox: { x: B.x + cx - rx, y: B.y + cy - ry, width: 2 * rx, height: 2 * ry } };
    }
    return null;
  }
  // The element inside a frame its clip or fade masks; that frame takes its place among its siblings.
  function masked(node, cs, B) {
    const layers = [clipShape(cs.clipPath, B)];
    const mi = cs.maskImage || cs.webkitMaskImage;
    if (mi && mi !== 'none') {
      const g = gradient(splitTop(mi)[0], B.width, B.height, null);
      if (g) layers.push({ id: id(), name: 'fade', type: 'RECTANGLE', visible: true, isMask: true, maskType: 'ALPHA', absoluteBoundingBox: { ...B }, fills: [g], strokes: [], effects: [], _z: 0 });
    }
    let out = node;
    for (const mask of layers) if (mask) {
      out = { id: id(), name: 'mask', type: 'FRAME', visible: true, absoluteBoundingBox: { ...B }, clipsContent: false, fills: [], strokes: [], effects: [], children: [mask, out], _z: out._z, _abs: out._abs, _grow: out._grow };
      const inner = out.children[1];
      for (const k of ['blendMode', 'scrollBehavior']) if (inner[k] !== undefined) { out[k] = inner[k]; delete inner[k]; }
      stats.masks = (stats.masks || 0) + 1;
    }
    return out;
  }

  // The bullet or number a list item hangs outside its box, where Chrome puts it: a disc two thirds of the ascent and
  // 7 px before the text, a number ending where the text starts.
  function listMarker(el, cs) {
    if (cs.display !== 'list-item' || cs.listStylePosition !== 'outside' || cs.listStyleType === 'none') return null;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let t; while ((t = walker.nextNode()) && !t.textContent.trim());
    if (!t) return null;
    const range = document.createRange(); range.selectNodeContents(t);
    const first = range.getClientRects()[0]; if (!first) return null;
    const r = el.getBoundingClientRect(), left = r.left + px(cs.borderLeftWidth) + px(cs.paddingLeft) + sx, top = first.top + sy;
    const c = color(getComputedStyle(el, '::marker').color) || color(cs.color) || { r: 0, g: 0, b: 0, a: 1 };
    if (!wrapCtx) wrapCtx = document.createElement('canvas').getContext('2d');
    wrapCtx.font = `${cs.fontStyle} ${drawnWeight(cs)} ${cs.fontSize} ${cs.fontFamily}`; wrapCtx.letterSpacing = '0px';
    const m = wrapCtx.measureText('x'), ascent = Math.round(m.fontBoundingBoxAscent), kind = cs.listStyleType;
    const base = { id: id(), name: 'marker', visible: true, strokes: [], effects: [], _z: 0, _abs: true };
    if (/^(disc|circle|square)$/.test(kind)) {
      const off = Math.floor(ascent * 2 / 3), d = Math.floor((off + 1) / 2);
      return { ...base, type: kind === 'square' ? 'RECTANGLE' : 'ELLIPSE', absoluteBoundingBox: { x: left - off - 6, y: top + Math.floor(3 * (ascent - off) / 2), width: d, height: d }, fills: kind === 'circle' ? [] : [solid(c)], ...(kind === 'circle' ? { strokes: [solid(c)], strokeWeight: 1, strokeAlign: 'INSIDE' } : {}) };
    }
    let n = el.value || 0;
    if (!n) { const list = el.parentElement; n = (list && list.start) || 1; for (const s of list ? list.children : []) { if (s === el) break; if (s.tagName === 'LI') n = (s.value || n) + 1; } }
    const letters = (v, a) => { let o = ''; for (; v > 0; v = Math.floor((v - 1) / 26)) o = String.fromCharCode(a + (v - 1) % 26) + o; return o; };
    const roman = v => [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']].reduce((o, [k, s]) => { while (v >= k) { o += s; v -= k; } return o; }, '');
    const text = /^"/.test(kind) ? kind.slice(1, -1) : (kind === 'decimal-leading-zero' ? String(n).padStart(2, '0') : /^lower-(alpha|latin)$/.test(kind) ? letters(n, 97) : /^upper-(alpha|latin)$/.test(kind) ? letters(n, 65) : kind === 'lower-roman' ? roman(n) : kind === 'upper-roman' ? roman(n).toUpperCase() : String(n)) + '.';
    const w = wrapCtx.measureText(text).width, gap = wrapCtx.measureText(' ').width, st = tstyle(cs);
    const fills = [solid(c)]; delete st.fills;
    return { ...base, type: 'TEXT', characters: text, fills, style: { ...st, letterSpacing: 0, lineHeightPx: first.height, lineHeightUnit: 'PIXELS', textAlignVertical: 'TOP', textAlignHorizontal: 'LEFT', textAutoResize: 'WIDTH_AND_HEIGHT' }, characterStyleOverrides: [], styleOverrideTable: {},
      absoluteBoundingBox: { x: left - w - (/^"/.test(kind) ? 0 : gap), y: top, width: w, height: first.height }, pluginData: { oskar: { font: fontKey(cs) } } };
  }

  // Whether an element draws a box of its own: a background, a border or a shadow.
  const paintsBox = s => (color(s.backgroundColor) || { a: 0 }).a > 0 || s.backgroundImage !== 'none' || s.boxShadow !== 'none'
    || ['Top', 'Right', 'Bottom', 'Left'].some(e => px(s['border' + e + 'Width']) > 0 && s['border' + e + 'Style'] !== 'none');
  function formText(el, cs, r) {
    const tag = el.tagName.toLowerCase();
    const typ = (el.getAttribute('type') || 'text').toLowerCase();
    const textual = tag === 'textarea' || (tag === 'input' && !/^(checkbox|radio|range|color|file|hidden|image)$/.test(typ));
    if (tag !== 'select' && !textual) return null;
    let text = '', placeholder = false;
    if (tag === 'select') text = (el.selectedOptions && el.selectedOptions[0] && el.selectedOptions[0].text) || '';
    else { text = el.value || ''; if (!text && el.placeholder) { text = el.placeholder; placeholder = true; } }
    if (typ === 'password' && !placeholder) text = '•'.repeat(text.length);
    if (!text.trim()) return null;
    const ph = placeholder ? getComputedStyle(el, '::placeholder') : cs;
    const span = document.createElement('span');
    const st = span.style;
    for (const k of ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontStretch', 'letterSpacing', 'wordSpacing', 'textTransform', 'fontVariant', 'fontFeatureSettings', 'fontVariationSettings']) st[k] = cs[k];
    st.color = ph.color; st.lineHeight = cs.lineHeight === 'normal' ? 'normal' : cs.lineHeight;
    st.position = 'fixed'; st.margin = '0'; st.padding = '0'; st.border = '0'; st.zIndex = '2147483647'; st.pointerEvents = 'none';
    st.whiteSpace = tag === 'textarea' ? 'pre-wrap' : 'pre'; st.overflow = 'hidden';
    const bl = px(cs.borderLeftWidth), bt = px(cs.borderTopWidth), pl = px(cs.paddingLeft), pt = px(cs.paddingTop), pr = px(cs.paddingRight), pb = px(cs.paddingBottom);
    const cw = Math.max(0, r.width - bl - px(cs.borderRightWidth) - pl - pr), ch = Math.max(0, r.height - bt - px(cs.borderBottomWidth) - pt - pb);
    if (tag === 'textarea') st.width = cw + 'px';
    const inset = tag === 'select' && nativeSelect(el, cs) ? 4 : 0; // Chrome's own, before a select's text
    st.left = (r.left + bl + pl + inset) + 'px'; st.top = (r.top + bt + pt) + 'px';
    span.textContent = text;
    document.body.appendChild(span);
    if (tag !== 'textarea') st.top = (r.top + bt + pt + Math.max(0, (ch - span.getBoundingClientRect().height) / 2)) + 'px';
    if (cs.textAlign === 'center') st.left = (r.left + bl + pl + Math.max(0, (cw - span.getBoundingClientRect().width) / 2)) + 'px';
    const range = document.createRange(); range.selectNodeContents(span);
    const t = textNode(range, trimRuns([{ text: tcase(text, cs), cs: null }]), getComputedStyle(span), span, el);
    span.remove();
    return t;
  }

  const nativeSelect = (el, cs) => !el.multiple && !(el.size > 1) && cs.appearance !== 'none' && cs.webkitAppearance !== 'none';
  // the arrow Chrome draws at the end of a <select> that keeps its native look: 10 px, in the text's colour
  function chevron(cs, r) {
    const c = color(cs.color) || { r: 0, g: 0, b: 0, a: 1 }, b = abs(r), k = 'svg' + (Object.keys(svgs).length + 1);
    const x = b.x + b.width - px(cs.borderRightWidth) - 14, // at the edge, whatever the padding
      y = b.y + b.height / 2 - 5;
    svgs[k] = { markup: `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 10 10"><path d="M1.4 3.2 L5 6.8 L8.6 3.2" fill="none" stroke="rgb(${[c.r, c.g, c.b].map(v => Math.round(v * 255)).join(',')})" stroke-opacity="${c.a}" stroke-width="2"/></svg>` };
    return { id: id(), name: 'chevron', type: 'FRAME', visible: true, absoluteBoundingBox: { x, y, width: 10, height: 10 }, clipsContent: false, children: [], fills: [], strokes: [], effects: [], _z: 0, _abs: true, pluginData: { oskar: { svg: k } } };
  }

  // A rotated element (a stamp, a tilted card): the browser only tells the box around it, so it is measured
  // straight and the walked layers are turned: FigCraft takes a layer's own size, its angle and the box around it.
  function turn(node, cx, cy, rad, dx, dy) {
    const cos = Math.cos(rad), sin = Math.sin(rad);
    const visit = n => {
      const b = n.absoluteBoundingBox;
      if (b) {
        const w = n.size ? n.size.x : b.width, h = n.size ? n.size.y : b.height;
        const mx = b.x + b.width / 2 - cx, my = b.y + b.height / 2 - cy;
        const x = cx + mx * cos - my * sin + dx, y = cy + mx * sin + my * cos + dy;
        n.size = { x: w, y: h };
        n.rotation = (n.rotation || 0) - rad; // Figma counts counter-clockwise
        const c = Math.abs(Math.cos(n.rotation)), s = Math.abs(Math.sin(n.rotation)), bw = w * c + h * s, bh = w * s + h * c;
        n.absoluteBoundingBox = { x: x - bw / 2, y: y - bh / 2, width: bw, height: bh };
      }
      (n.children || []).forEach(visit);
    };
    visit(node);
  }
  // A scaled element (a canvas zoomed out, a card that pops): the browser tells its boxes scaled but its type,
  // strokes and radii unscaled, so it is measured at its own size and the walked layers are scaled whole.
  function grow(node, k, ox, oy, dx, dy) {
    const num = (o, keys) => { for (const p of keys) if (typeof o[p] === 'number') o[p] *= k; };
    const type = st => { if (st) num(st, ['fontSize', 'letterSpacing', 'lineHeightPx']); };
    const visit = n => {
      const b = n.absoluteBoundingBox;
      if (b) n.absoluteBoundingBox = { x: ox + (b.x - ox) * k + dx, y: oy + (b.y - oy) * k + dy, width: b.width * k, height: b.height * k };
      if (n.size) n.size = { x: n.size.x * k, y: n.size.y * k };
      num(n, ['strokeWeight', 'cornerRadius', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'itemSpacing', 'gridColumnGap', 'gridRowGap']);
      if (n.individualStrokeWeights) num(n.individualStrokeWeights, ['top', 'right', 'bottom', 'left']);
      if (n.rectangleCornerRadii) n.rectangleCornerRadii = n.rectangleCornerRadii.map(v => v * k);
      if (n.strokeDashes) n.strokeDashes = n.strokeDashes.map(v => v * k);
      for (const p of ['gridColumnsSizing', 'gridRowsSizing']) if (n[p]) n[p] = n[p].replace(/[\d.]+(?=px)/g, v => String(parseFloat(v) * k));
      for (const g of n.fillGeometry || []) g.path = g.path.replace(/-?[\d.]+/g, v => String(Math.round(parseFloat(v) * k * 1000) / 1000));
      for (const p of n.fills || []) if (p.scaleMode === 'TILE') p.scalingFactor = (p.scalingFactor || 1) * k;
      for (const e of n.effects || []) { num(e, ['radius', 'spread']); if (e.offset) e.offset = { x: e.offset.x * k, y: e.offset.y * k }; }
      type(n.style); for (const o of Object.values(n.styleOverrideTable || {})) type(o);
      const svg = n.pluginData && n.pluginData.oskar && n.pluginData.oskar.svg && svgs[n.pluginData.oskar.svg];
      if (svg && svg.markup) svg.markup = svg.markup.replace(/^<svg[^>]*>/, t => {
        const w = parseFloat((t.match(/\swidth="([^"]+)"/) || [])[1]), h = parseFloat((t.match(/\sheight="([^"]+)"/) || [])[1]);
        const boxed = /\sviewBox=/.test(t) ? t : t.replace(/>$/, ` viewBox="0 0 ${w} ${h}">`);
        return boxed.replace(/\swidth="[^"]+"/, ` width="${w * k}"`).replace(/\sheight="[^"]+"/, ` height="${h * k}"`);
      });
      (n.children || []).forEach(visit);
    };
    visit(node);
  }
  // Walks with an element's own turn and scale taken off, and puts them on what was walked.
  function straight(el, walk) {
    if (!(el instanceof HTMLElement)) return walk();
    const cs = getComputedStyle(el);
    const m = cs.transform && cs.transform.match(/^matrix\(([^)]+)\)$/), own = cs.rotate && cs.rotate !== 'none' && cs.rotate.match(/^(-?[\d.]+)deg$/);
    const [a, b, c, d, e, f] = m ? m[1].split(',').map(Number) : [1, 0, 0, 1, 0, 0];
    const os = cs.scale && cs.scale !== 'none' ? cs.scale.split(/\s+/).map(Number) : [1];
    const rad = Math.atan2(b, a) + (own ? parseFloat(own[1]) * Math.PI / 180 : 0);
    const kx = Math.hypot(a, b) * os[0], ky = Math.hypot(c, d) * (os[1] ?? os[0]);
    const turned = Math.abs(Math.sin(rad)) > 1e-3 || Math.cos(rad) < 0, even = Math.abs(kx - ky) < 1e-3 && kx > 0.02, scaled = even && Math.abs(kx - 1) > 1e-3;
    // neither skewed nor mirrored
    if (!turned && !scaled || a * d - b * c <= 0 || Math.abs(a * c + b * d) > 1e-3) return walk();
    const was = el.getAttribute('style'); // put back to the letter: the capture knows a state by the page's HTML
    el.style.setProperty('transition', 'none', 'important');
    for (const p of ['rotate', 'scale', 'transform']) el.style.setProperty(p, 'none', 'important');
    const r = abs(el.getBoundingClientRect()), [ox, oy] = cs.transformOrigin.split(' ').map(px);
    if (!even) el.style.setProperty('transform', `scale(${kx}, ${ky})`, 'important');
    const node = walk();
    el.setAttribute('style', (was ? was + ';' : '') + 'transition:none !important');
    void getComputedStyle(el).transform; // back in place before its transitions are on again
    if (was === null) el.removeAttribute('style'); else el.setAttribute('style', was);
    if (node) {
      if (scaled) grow(node, kx, r.x + ox, r.y + oy, turned ? 0 : e, turned ? 0 : f);
      if (turned) { turn(node, r.x + ox, r.y + oy, rad, e, f); stats.rotated = (stats.rotated || 0) + 1; }
    }
    return node;
  }
  const element = el => straight(el, () => plainElement(el));
  // one part of the page on its own: with the turns and scales of everything around it taken off and put on too
  function part(el) {
    const around = []; for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) around.push(p);
    let walk = () => element(el);
    for (const p of around) { const inner = walk; walk = () => straight(p, inner); }
    return walk();
  }
  function plainElement(el) {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return null;
    const tag = el.tagName.toLowerCase();
    if (['script', 'style', 'link', 'meta', 'head', 'noscript', 'template'].includes(tag)) return null;
    const r = el.getBoundingClientRect();
    const box = abs(r);
    stats.elements++;
    const st = stepOf(el);
    // an element the page morphs between views (view-transition-name) is named by it: Smart animate matches
    // the layers of that name in the two frames, as the browser morphs the two elements
    const vtName = getComputedStyle(el).viewTransitionName;
    const name = vtName && vtName !== 'none' && vtName !== 'auto' ? vtName : tag + (el.id ? '#' + el.id : '') + (el.classList.length ? '.' + [...el.classList].slice(0, 2).join('.') : '') + (st.key != null ? ' [' + st.key + ']' : st.nth > 1 ? ' ' + st.nth : '');
    if (tag === 'img' || tag === 'svg' || tag === 'video' || tag === 'canvas' || tag === 'picture') {
      if (r.width < 0.5 || r.height < 0.5) return null;
      const svgSrc = tag === 'img' && el.currentSrc && (/\.svg(\?|#|$)/i.test(el.currentSrc) || el.currentSrc.startsWith('data:image/svg'));
      if (tag === 'svg' || svgSrc) {
        // An empty frame marked with its SVG; the design module fills it through FigCraft's SVG reader.
        const node = { id: id(), name, type: 'FRAME', visible: true, absoluteBoundingBox: box, clipsContent: false, children: [], fills: [], strokes: [], effects: [], _z: zrank(cs), _abs: cs.position === 'absolute' || cs.position === 'fixed', _grow: px(cs.flexGrow), pluginData: anchor(el, tag) };
        const k = 'svg' + (Object.keys(svgs).length + 1);
        node.pluginData.oskar.svg = k;
        svgs[k] = tag === 'svg' ? { markup: svgMarkup(el, r.width, r.height) } : { src: el.currentSrc };
        const o = parseFloat(cs.opacity); if (o < 1) node.opacity = o;
        // a drawing that reaches past its own box and is shown there (overflow: visible): a larger drawing inside the box
        if (tag === 'svg' && cs.overflowX === 'visible') {
          let L = 0, Tp = 0, R = 0, B = 0;
          for (const g of el.querySelectorAll('text, path, line, rect, circle, ellipse, polyline, polygon, use, image')) {
            if (g.closest('defs, clipPath, mask, marker, pattern, symbol')) continue;
            const q = g.getBoundingClientRect(); if (!(q.width || q.height)) continue;
            L = Math.max(L, r.left - q.left); Tp = Math.max(Tp, r.top - q.top); R = Math.max(R, q.right - r.right); B = Math.max(B, q.bottom - r.bottom);
          }
          if (Math.max(L, Tp, R, B) > 0.5 && Math.max(L, Tp, R, B) < 4000) {
            [L, Tp, R, B] = [L, Tp, R, B].map(v => (v > 0.5 ? Math.ceil(v) + 1 : 0));
            const w2 = r.width + L + R, h2 = r.height + Tp + B;
            svgs[k].markup = svgs[k].markup.replace(/^<svg[^>]*>/, t => {
              const vb = (t.match(/\sviewBox="([^"]+)"/) || [])[1], v = vb ? vb.trim().split(/[\s,]+/).map(Number) : [0, 0, r.width, r.height];
              // one user unit in px, as preserveAspectRatio "meet" draws it
              const u = Math.min(r.width / v[2], r.height / v[3]) || 1, none = /preserveAspectRatio="none"/.test(t), ux = none ? r.width / v[2] : u, uy = none ? r.height / v[3] : u;
              const padX = (r.width - v[2] * ux) / 2, padY = (r.height - v[3] * uy) / 2; // centred in its box
              const nv = [v[0] - (L + padX) / ux, v[1] - (Tp + padY) / uy, w2 / ux, h2 / uy].map(x => +x.toFixed(4)).join(' ');
              return (vb ? t.replace(/\sviewBox="[^"]+"/, ` viewBox="${nv}"`) : t.replace(/>$/, ` viewBox="${nv}">`)).replace(/\swidth="[^"]+"/, ` width="${w2}"`).replace(/\sheight="[^"]+"/, ` height="${h2}"`);
            });
            delete node.pluginData.oskar.svg;
            node.children.push({ id: id(), name: 'drawing', type: 'FRAME', visible: true, absoluteBoundingBox: { x: box.x - L, y: box.y - Tp, width: w2, height: h2 }, clipsContent: false, children: [], fills: [], strokes: [], effects: [], _z: 0, _abs: true, pluginData: { oskar: { svg: k } } });
          }
        }
        stats.svg++;
        return node;
      }
      const node = { id: id(), name, type: 'RECTANGLE', visible: true, absoluteBoundingBox: box, _z: zrank(cs), _abs: cs.position === 'absolute' || cs.position === 'fixed', _grow: px(cs.flexGrow), pluginData: anchor(el, tag) };
      paint(node, cs, r.width, r.height, el);
      // a <video> by its own file: FigCraft shows its first frame and plays it (muted, looping) when presented —
      // an MP4 with H.264, as pages use; its poster where it has no file
      const src = tag === 'img' ? el.currentSrc : tag === 'video' ? (el.currentSrc || el.src || el.querySelector('source')?.src || el.poster) : '';
      if (src) {
        // the ORIGINAL file, with its crop and position
        const k = key(src); images[k] = src; stats.images++;
        const iw = tag === 'img' ? el.naturalWidth : tag === 'video' ? el.videoWidth : 0, ih = tag === 'img' ? el.naturalHeight : tag === 'video' ? el.videoHeight : 0;
        const p = imagePaint(k, cs.objectFit, cs.objectPosition, r.width, r.height, iw, ih);
        node.fills.push(p);
        if (cs.filter && cs.filter !== 'none') imageFilter(cs.filter, node, p);
      } else {
        // no source file to take (a <canvas>, a video without poster): a flagged placeholder, listed
        stats.images++;
        node.fills.push({ type: 'SOLID', visible: true, opacity: 1, blendMode: 'NORMAL', color: { r: 0.85, g: 0.85, b: 0.85, a: 1 } });
        node.pluginData.oskar.placeholder = tag;
        placeholders.push({ selector: node.pluginData.oskar.selector, tag, width: Math.round(r.width), height: Math.round(r.height) });
      }
      return masked(node, cs, box);
    }
    const node = { id: id(), name, type: 'FRAME', visible: true, absoluteBoundingBox: box, clipsContent: cs.overflowX !== 'visible' || cs.overflowY !== 'visible', children: [], _z: zrank(cs), _abs: cs.position === 'absolute' || cs.position === 'fixed', _grow: px(cs.flexGrow), pluginData: anchor(el, tag) };
    paint(node, cs, r.width, r.height, el);
    // a box that scrolls its content (a lead list, a kanban column) scrolls in the prototype; fixed and
    // sticky elements keep their place while their parent scrolls
    const scrollsY = /auto|scroll/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 1;
    const scrollsX = /auto|scroll/.test(cs.overflowX) && el.scrollWidth > el.clientWidth + 1;
    if (scrollsX || scrollsY) node.overflowDirection = scrollsX && scrollsY ? 'HORIZONTAL_AND_VERTICAL_SCROLLING' : scrollsX ? 'HORIZONTAL_SCROLLING' : 'VERTICAL_SCROLLING';
    if (cs.position === 'fixed') node.scrollBehavior = 'FIXED';
    else if (cs.position === 'sticky') node.scrollBehavior = 'STICKY_SCROLLS';
    const before = pseudo(el, '::before', box);
    if (before) node.children.push(before);
    if (hasText(el) && inlineOnly(el)) {
      const range = document.createRange(); range.selectNodeContents(el);
      const runs = []; collectRuns(el, runs, el);
      const t = textNode(range, trimRuns(runs), cs, isInline(el) ? (el.parentElement || el) : el, el);
      if (t) node.children.push(t);
    } else {
      for (const c of el.childNodes) {
        if (c.nodeType === 3) {
          if (!c.textContent.trim()) continue;
          const range = document.createRange(); range.selectNodeContents(c);
          const t = textNode(range, trimRuns([{ text: tcase(c.textContent.replace(/\s+/g, ' '), cs), cs: null }]), cs, el, el);
          if (t) node.children.push(t);
        } else if (c.nodeType === 1) {
          const ch = element(c);
          if (ch) node.children.push(ch);
        }
      }
    }
    // a form control shows text that isn't in the DOM: its value, else its placeholder (in the
    // ::placeholder colour), a select its chosen option. The browser lays it out in a span placed at the
    // control's content box, and that span is taken like any text.
    const ft = formText(el, cs, r);
    if (ft) node.children.push(ft);
    if (tag === 'select' && nativeSelect(el, cs) && r.width > 24) node.children.push(chevron(cs, r));
    const mark = listMarker(el, cs);
    if (mark) node.children.push(mark);
    const after = pseudo(el, '::after', box);
    if (after) node.children.push(after);
    // An inline element's own box is as tall as its glyphs; the line box of the text it holds is
    // taller by the leading (2 px above and below at 32/48). Padding can't be negative, so that text
    // landed the difference too low. Nothing is painted on such a frame: it takes the line box's height,
    // as far as its parent's inner box reaches (the line's top is worked out from the glyph box and can
    // come out a fraction above the block it sits in; a frame sticking out would cost that block its
    // auto layout). An inline parent with nothing painted grows the same way after its children; one
    // that paints a box (a link with a border under it) keeps it, and is the limit.
    if (cs.display === 'inline' && !node.fills.length && !node.strokes.length && !node.effects.length) {
      let lim = null;
      for (let p = el.parentElement; p && !lim; p = p.parentElement) {
        const s = getComputedStyle(p);
        if (s.display === 'contents') continue;
        const r = abs(p.getBoundingClientRect());
        if (s.display !== 'inline') { const i = insets(s); lim = [r.y + i.t, r.y + r.height - i.b]; }
        else if (paintsBox(s)) lim = [r.y, r.y + r.height];
      }
      for (const k of node.children) {
        if (k._abs) continue;
        const a = node.absoluteBoundingBox, b = k.absoluteBoundingBox;
        let top = Math.min(a.y, b.y), bottom = Math.max(a.y + a.height, b.y + b.height);
        if (lim) { top = Math.min(a.y, Math.max(top, lim[0])); bottom = Math.max(a.y + a.height, Math.min(bottom, lim[1])); }
        if (top < a.y - 0.01 || bottom > a.y + a.height + 0.01) { node.absoluteBoundingBox = { x: a.x, y: top, width: a.width, height: bottom - top }; stats.inlineGrown++; }
      }
    }
    // what overflows is cut at the inside of the border, a frame cuts at its outside: a child placed over the border
    // (corner marks at -1 px) goes into a frame of the inner box
    const bw4 = [px(cs.borderTopWidth), px(cs.borderRightWidth), px(cs.borderBottomWidth), px(cs.borderLeftWidth)];
    if (node.clipsContent && bw4.some(v => v > 0)) {
      const P = { x: box.x + bw4[3], y: box.y + bw4[0], width: Math.max(0, box.width - bw4[1] - bw4[3]), height: Math.max(0, box.height - bw4[0] - bw4[2]) };
      node.children = node.children.map(k => {
        const b = k.absoluteBoundingBox;
        if (!k._abs || !b || /^border-/.test(k.name) || (b.x >= P.x - 0.05 && b.y >= P.y - 0.05 && b.x + b.width <= P.x + P.width + 0.05 && b.y + b.height <= P.y + P.height + 0.05)) return k;
        return { id: id(), name: 'inside', type: 'FRAME', visible: true, absoluteBoundingBox: { ...P }, clipsContent: true, fills: [], strokes: [], effects: [], children: [k], _z: k._z, _abs: true, _grow: 0 };
      });
    }
    if (!(L2 && autoLayout(node, cs))) node.children = node.children.map((c, i) => [c, i]).sort((a, b) => (a[0]._z || 0) - (b[0]._z || 0) || a[1] - b[1]).map(c => c[0]);
    if (cs.display.includes('flex')) stats.flex++;
    if (cs.display.includes('grid')) stats.grid++;
    if (cs.filter && cs.filter !== 'none') boxFilter(node, cs.filter);
    return masked(node, cs, box);
  }

  // Background images' own sizes, for their crops (an <img> knows its naturalWidth; a background doesn't).
  const bgUrls = new Set();
  for (const e of opts.root ? [opts.root, ...opts.root.querySelectorAll('*')] : document.querySelectorAll('*')) for (const which of [null, '::before', '::after'])
    for (const layer of splitTop(getComputedStyle(e, which).backgroundImage)) { const m = layer.match(/^url\("?(.*?)"?\)$/s); if (m) bgUrls.add(m[1]); }
  await Promise.all([...bgUrls].filter(u => !natural[u]).map(u => new Promise(res => { const i = new Image(); i.onload = () => { natural[u] = [i.naturalWidth, i.naturalHeight]; bgPictures[u] = i; res(0); }; i.onerror = () => res(0); i.src = u; })));

  // A ::before or ::after has no box to ask the browser for. One with text in it ("▸ ", a label) or standing in the
  // flow (a dot before a word, a tick line under it) is put there as an element with its computed style while the page
  // is walked, and taken out again; where that would move anything, it stays out.
  const stood = [];
  const pseudoStyle = document.createElement('style');
  pseudoStyle.textContent = '[data-oskar-before]::before,[data-oskar-after]::after{content:none!important;display:none!important}';
  document.head.appendChild(pseudoStyle);
  {
    const VOID = /^(IMG|INPUT|BR|HR|VIDEO|CANVAS|IFRAME|TEXTAREA|SELECT|SCRIPT|STYLE|HEAD|META|LINK|TITLE|OBJECT|EMBED|AUDIO)$/;
    const scope = opts.root ? [opts.root, ...opts.root.querySelectorAll('*')] : document.body.querySelectorAll('*');
    const todo = [];
    for (const el of scope) {
      if (!(el instanceof HTMLElement) || VOID.test(el.tagName)) continue;
      for (const which of ['::before', '::after']) {
        const ps = getComputedStyle(el, which);
        if (!ps.content || ps.content === 'none' || ps.content === 'normal' || ps.display === 'none') continue;
        const text = ps.content.replace(/attr\(([\w-]+)\)/g, (_, n) => JSON.stringify(el.getAttribute(n) || '')).match(/"(?:[^"\\]|\\.)*"/g);
        if (!text) continue; // a picture, a counter
        const t = text.map(v => { try { return JSON.parse(v); } catch { return v.slice(1, -1); } }).join('');
        const outOfFlow = ps.position === 'absolute' || ps.position === 'fixed';
        if (outOfFlow && !t.trim()) continue; // a painted box: pseudo() draws it
        if (!t && !(px(ps.width) > 0 && px(ps.height) > 0) && !paintsBox(ps)) continue;
        if (!t && ps.display === 'inline') continue;
        if (!t && (color(ps.backgroundColor) || { a: 0 }).a === 0 && ps.backgroundImage === 'none' && ps.boxShadow === 'none' && !paintsBox(ps)) continue; // only clears or spaces
        if (getComputedStyle(el).display === 'none' || !el.getClientRects().length) continue;
        let css = ''; for (let i = 0; i < ps.length; i++) { const n = ps[i]; if (!/^(animation|transition|content|-webkit-locale|perspective-origin|transform-origin)/.test(n)) css += n + ':' + ps.getPropertyValue(n) + ';'; }
        if (ps.width === 'auto' || ps.display === 'inline') css += 'width:auto;height:auto;';
        todo.push({ el, which, t, css });
      }
    }
    const marks = e => { const b = e.getBoundingClientRect(), f = e.firstElementChild && e.firstElementChild.tagName !== 'OSKAR-PSEUDO' ? e.firstElementChild.getBoundingClientRect() : b, p = e.parentElement ? e.parentElement.getBoundingClientRect() : b; return [b.x, b.y, b.width, b.height, f.x, f.y, p.width, p.height]; };
    const before = todo.map(x => marks(x.el));
    for (const x of todo) {
      const e = document.createElement('oskar-pseudo');
      e.setAttribute('style', x.css + 'animation:none!important;transition:none!important');
      e.textContent = x.t;
      x.el.setAttribute(x.which === '::before' ? 'data-oskar-before' : 'data-oskar-after', '');
      if (x.which === '::before') x.el.insertBefore(e, x.el.firstChild); else x.el.appendChild(e);
      stood.push({ el: x.el, which: x.which, e });
    }
    const undo = x => { x.e.remove(); x.el.removeAttribute(x.which === '::before' ? 'data-oskar-before' : 'data-oskar-after'); };
    // what moved goes back out, the last first (the moves of one may come from another)
    for (let i = todo.length - 1; i >= 0; i--) {
      const first = todo[i].el.firstElementChild === stood[i].e ? stood[i].e.nextElementSibling : todo[i].el.firstElementChild;
      const b = todo[i].el.getBoundingClientRect(), f = first && first.tagName !== 'OSKAR-PSEUDO' ? first.getBoundingClientRect() : b, p = todo[i].el.parentElement ? todo[i].el.parentElement.getBoundingClientRect() : b;
      const now = [b.x, b.y, b.width, b.height, f.x, f.y, p.width, p.height];
      if (now.some((v, k) => Math.abs(v - before[i][k]) > 0.75)) { undo(stood[i]); stood.splice(i, 1); stats.pseudoSkipped++; }
    }
    stats.pseudo += stood.length;
  }
  const pseudosOut = () => { for (const x of stood) { x.e.remove(); x.el.removeAttribute(x.which === '::before' ? 'data-oskar-before' : 'data-oskar-after'); } pseudoStyle.remove(); };

  const root = { id: id(), name: 'Desktop ' + W, type: 'FRAME', visible: true, absoluteBoundingBox: { x: 0, y: 0, width: W, height: H }, clipsContent: true, children: [], strokes: [], effects: [] };
  const hb = color(getComputedStyle(document.documentElement).backgroundColor), bb = color(getComputedStyle(document.body).backgroundColor);
  // the browser lays the page's background over white (a body of rgba(0,0,0,.88) shows near-black, not the
  // canvas grey behind a see-through frame)
  const pageBg = hb && hb.a > 0 ? hb : bb && bb.a > 0 ? bb : { r: 1, g: 1, b: 1, a: 1 };
  root.fills = [solid({ r: pageBg.r * pageBg.a + (1 - pageBg.a), g: pageBg.g * pageBg.a + (1 - pageBg.a), b: pageBg.b * pageBg.a + (1 - pageBg.a), a: 1 })];
  let body;
  try { body = opts.root ? part(opts.root) : element(document.body); } finally { pseudosOut(); }
  if (body) root.children.push(body);
  if (!opts.root && L2 && body && body.layoutMode === 'VERTICAL') {
    // The page frame hugs the body, so the canvas page grows with its content. The body's offsets in
    // the document (a top margin, content that overhangs its box) stay as the frame's padding.
    const bb = body.absoluteBoundingBox;
    Object.assign(root, { layoutMode: 'VERTICAL', itemSpacing: 0, paddingTop: bb.y, paddingRight: 0, paddingBottom: Math.max(0, H - bb.y - bb.height), paddingLeft: bb.x,
      primaryAxisSizingMode: 'AUTO', counterAxisSizingMode: 'FIXED', primaryAxisAlignItems: 'MIN', counterAxisAlignItems: 'MIN' });
    if (near(bb.width, W - bb.x, 1)) body.layoutSizingHorizontal = 'FILL';
  }
  const file = { name: document.title, document: { id: '0:0', name: 'Document', type: 'DOCUMENT', children: [{ id: '0:1', name: 'Page 1', type: 'CANVAS', backgroundColor: { r: 0.9, g: 0.9, b: 0.9, a: 1 }, children: [root] }] }, components: {}, componentSets: {}, styles: {}, schemaVersion: 0 };
  const strip = n => { delete n._z; delete n._abs; delete n._grow; (n.children || []).forEach(strip); };
  strip(root);
  // no two siblings named alike (texts, gaps, the boxes of ::before/::after): smart animate matches by name
  const unique = n => { const seen = {}; for (const c of n.children || []) { seen[c.name] = (seen[c.name] || 0) + 1; if (seen[c.name] > 1) c.name += ' ' + seen[c.name]; unique(c); } };
  unique(root);
  root.pluginData = { oskar: { viewport: String(opts && opts.viewport || W) } };
  // The @font-face rules the page declares, in order (the last matching one wins, as in the browser);
  // recursively follows @import (CSSImportRule.styleSheet / .href) as well as @media/@supports/@layer,
  // and collects cross-origin stylesheets (both <link> and @import) for the worker to fetch.
  const fontFaces = [], crossOriginSheets = [];
  const seenSheets = new Set(), seenCrossOrigin = new Set();
  const addCrossOrigin = href => {
    if (!href) return;
    let abs = href;
    try { abs = new URL(href, location.href).href; } catch {}
    if (!seenCrossOrigin.has(abs)) { seenCrossOrigin.add(abs); crossOriginSheets.push(abs); }
  };
  const readSheet = (sheet, fallbackHref) => {
    if (!sheet || seenSheets.has(sheet)) return;
    seenSheets.add(sheet);
    const href = sheet.href || fallbackHref || '';
    try {
      const rules = sheet.cssRules;
      if (rules) readRules(rules, href);
    } catch (e) {
      addCrossOrigin(href);
    }
  };
  const readRules = (rules, sheetHref) => {
    const base = sheetHref || location.href;
    for (const r of rules) {
      if (r.type === CSSRule.FONT_FACE_RULE) {
        const st = r.style;
        const src = (st.getPropertyValue('src').match(/url\((['"]?)([^'")]+)\1\)/g) || [])
          .map(u => {
            const raw = u.replace(/^url\((['"]?)/, '').replace(/['"]?\)$/, '');
            if (raw.startsWith('data:')) return raw;
            try { return new URL(raw, base).href; } catch { return raw; }
          });
        fontFaces.push({
          family: st.getPropertyValue('font-family').replace(/^['"]|['"]$/g, ''),
          weight: st.getPropertyValue('font-weight') || '400',
          style: st.getPropertyValue('font-style') || 'normal',
          stretch: st.getPropertyValue('font-stretch') || 'normal',
          src: src.join(' '),
          sheet: base,
        });
      } else if (r.type === CSSRule.IMPORT_RULE) {
        let resolved = (r.styleSheet && r.styleSheet.href) || '';
        if (!resolved && r.href) {
          try { resolved = new URL(r.href, base).href; } catch { resolved = r.href; }
        }
        if (r.styleSheet) readSheet(r.styleSheet, resolved);
        else addCrossOrigin(resolved);
      } else if (r.cssRules) {
        readRules(r.cssRules, (r.styleSheet && r.styleSheet.href) || sheetHref);
      }
    }
  };
  for (const sheet of document.styleSheets) readSheet(sheet, sheet.href);
  if (document.adoptedStyleSheets) {
    for (const sheet of document.adoptedStyleSheets) readSheet(sheet, sheet.href);
  }
  for (const link of document.querySelectorAll('link[rel~="stylesheet"][href]')) {
    const sh = link.sheet;
    if (sh) readSheet(sh, link.href);
    else if (link.href) addCrossOrigin(link.href);
  }
  return { file, stats, fonts, runFonts, images, svgs, placeholders, texts, fontFaces, crossOriginSheets, W, H };
}
