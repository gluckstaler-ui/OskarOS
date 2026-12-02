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

export async function walkPage(opts: { level?: number; viewport?: number }): Promise<WalkResult> {
  const W = document.documentElement.clientWidth;
  const H = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight);
  let n = 0;
  const id = () => '1:' + (++n);
  const stats = { elements: 0, texts: 0, multiLineTexts: 0, mixedFeatures: 0, inlineGrown: 0, lines: 0,images: 0, bgImages: 0, gradients: 0, gradientsSkipped: 0, pseudo: 0, pseudoSkipped: 0, svg: 0, shadows: 0, transforms: 0, autoLayout: 0, grid: 0, flex: 0 };
  const fonts = {};
  const runFonts = {}; // font key of a run set in another face than its text → the element to ask Chrome about
  const images = {};
  const svgs = {}; // key → { src } for an <img> of an SVG, { markup } for inline <svg>
  const natural = {}; // background image URL → [width, height]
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
  const splitTop = s => { const out = []; let d = 0, cur = ''; for (const ch of s) { if (ch === '(') d++; if (ch === ')') d--; if (ch === ',' && d === 0) { out.push(cur.trim()); cur = ''; } else cur += ch; } if (cur.trim()) out.push(cur.trim()); return out; };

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

  // An SVG as markup FigCraft's SVG reader can take on its own: the page's CSS doesn't travel with
  // inline markup, so each shape carries its computed paint; <use> targets outside it come along.
  function svgMarkup(el, w, h) {
    const clone = el.cloneNode(true);
    const src = [el, ...el.querySelectorAll('*')], dst = [clone, ...clone.querySelectorAll('*')];
    const props = ['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'opacity', 'font-family', 'font-size', 'font-weight'];
    src.forEach((o, i) => {
      if (!(o instanceof SVGElement)) return;
      const cs = getComputedStyle(o);
      for (const p of props) { const v = cs.getPropertyValue(p); if (v && v !== 'normal') dst[i].setAttribute(p, v); }
    });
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

  function gradient(s, w, h, tile) {
    const T = tile || { x: 0, y: 0, w, h };
    // repeating-linear-gradient (a hatch, stripes): Figma has no repeating gradient — the period is laid out
    // again and again along the gradient line, as many stops as it takes
    const m = s.match(/^(repeating-)?linear-gradient\((.*)\)$/s);
    if (!m) return null;
    const repeating = !!m[1];
    const parts = splitTop(m[2]);
    let ang = 180;
    const first = parts[0];
    if (/deg$/.test(first)) { ang = parseFloat(first); parts.shift(); }
    else if (/^to /.test(first)) {
      const t = first.slice(3);
      const tw = T.w, th = T.h;
      ang = { top: 0, right: 90, bottom: 180, left: 270, 'top right': Math.atan2(tw, th) * 180 / Math.PI, 'right top': Math.atan2(tw, th) * 180 / Math.PI, 'bottom right': 180 - Math.atan2(tw, th) * 180 / Math.PI, 'right bottom': 180 - Math.atan2(tw, th) * 180 / Math.PI, 'bottom left': 180 + Math.atan2(tw, th) * 180 / Math.PI, 'left bottom': 180 + Math.atan2(tw, th) * 180 / Math.PI, 'top left': 360 - Math.atan2(tw, th) * 180 / Math.PI, 'left top': 360 - Math.atan2(tw, th) * 180 / Math.PI }[t];
      if (ang === undefined) return null;
      parts.shift();
    }
    const t = ang * Math.PI / 180, dx = Math.sin(t), dy = -Math.cos(t);
    const L = Math.abs(T.w * Math.sin(t)) + Math.abs(T.h * Math.cos(t));
    // a stop's positions (none, one, or two: "red 0 4px"), in % or px of the gradient line
    let stops = [];
    for (const p of parts) {
      const c = color(p);
      if (!c) return null;
      const rest = p.replace(/rgba?\([^)]*\)|color\([^)]*\)|#[0-9a-f]+|^[a-z]+/i, '').trim();
      const ps = [...rest.matchAll(/(-?[\d.]+)(%|px)?/g)].map((x) => (x[2] === 'px' ? parseFloat(x[1]) / Math.max(L, 1e-6) : x[2] === '%' ? parseFloat(x[1]) / 100 : parseFloat(x[1]) === 0 ? 0 : null)).filter((v) => v !== null);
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
    const cx = T.x + T.w / 2, cy = T.y + T.h / 2;
    const s0 = { x: (cx - dx * L / 2) / w, y: (cy - dy * L / 2) / h }, e0 = { x: (cx + dx * L / 2) / w, y: (cy + dy * L / 2) / h };
    return {
      type: 'GRADIENT_LINEAR', visible: true, opacity: 1, blendMode: 'NORMAL',
      gradientHandlePositions: [s0, e0, { x: s0.x - (e0.y - s0.y) * h / w, y: s0.y + (e0.x - s0.x) * w / h }],
      gradientStops: stops.map(st => ({ position: Math.max(0, Math.min(1, st.pos)), color: { r: st.c.r, g: st.c.g, b: st.c.b, a: st.c.a } })),
    };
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
      const layers = splitTop(bi), sizes = splitTop(cs.backgroundSize || ''), positions = splitTop(cs.backgroundPosition || '');
      for (let i = layers.length - 1; i >= 0; i--) {
        const layer = layers[i];
        const um = layer.match(/^url\("?(.*?)"?\)$/);
        if (um) {
          const k = key(um[1]); images[k] = um[1]; stats.bgImages++;
          const bs = sizes[i] || sizes[0] || 'auto', n = natural[um[1]] || [];
          const fit = bs === 'cover' ? 'cover' : bs === 'contain' ? 'contain' : bs === '100% 100%' ? 'fill' : 'auto';
          fills.push(imagePaint(k, fit, positions[i] || positions[0], w, h, n[0], n[1]));
        } else {
          const g = gradient(layer, w, h, bgTile(sizes[i] || sizes[0], positions[i] || positions[0], w, h));
          if (g) { fills.push(g); stats.gradients++; } else stats.gradientsSkipped++;
        }
      }
    }
    node.fills = fills;
    const bw = [px(cs.borderTopWidth), px(cs.borderRightWidth), px(cs.borderBottomWidth), px(cs.borderLeftWidth)];
    const bst = [cs.borderTopStyle, cs.borderRightStyle, cs.borderBottomStyle, cs.borderLeftStyle];
    const bc = [cs.borderTopColor, cs.borderRightColor, cs.borderBottomColor, cs.borderLeftColor];
    const vis = bw.map((v, i) => (bst[i] !== 'none' && bst[i] !== 'hidden' ? v : 0));
    node.strokes = [];
    if (vis.some(v => v > 0)) {
      const i = vis.findIndex(v => v > 0);
      const c = color(bc[i]);
      if (c && c.a > 0) {
        node.strokes = [solid(c)];
        node.strokeWeight = Math.max(...vis);
        node.strokeAlign = 'INSIDE';
        if (!(vis[0] === vis[1] && vis[1] === vis[2] && vis[2] === vis[3])) node.individualStrokeWeights = { top: vis[0], right: vis[1], bottom: vis[2], left: vis[3] };
      }
    }
    const r = [radius(cs.borderTopLeftRadius, w, h), radius(cs.borderTopRightRadius, w, h), radius(cs.borderBottomRightRadius, w, h), radius(cs.borderBottomLeftRadius, w, h)];
    if (r.some(v => v > 0)) { if (r.every(v => v === r[0])) node.cornerRadius = r[0]; else node.rectangleCornerRadii = r; }
    const o = parseFloat(cs.opacity);
    if (o < 1) node.opacity = o;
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
    const seen = {};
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
      const usable = width >= bb.width - 1 && left <= bb.left + 1;
      style.textAutoResize = 'HEIGHT';
      const ta = cs.textAlign;
      style.textAlignHorizontal = ta === 'center' ? 'CENTER' : (ta === 'right' || ta === 'end') ? 'RIGHT' : ta === 'justify' ? 'JUSTIFIED' : 'LEFT';
      box = { x: (usable ? left : bb.left) + sx, y: tops[0].top - (lh - contentH) / 2 + sy, width: usable ? width : bb.width, height: lines * lh };
      stats.multiLineTexts++;
    }
    stats.texts++; stats.lines += lines;
    const tid = id();
    const node = { id: tid, name: 'Text', type: 'TEXT', visible: true, absoluteBoundingBox: box, characters: chars, style, fills, strokes: [], effects: shadows(cs.textShadow), characterStyleOverrides: oid ? overrides : [], styleOverrideTable: table,
      pluginData: { oskar: { selector: selectorOf(owner || container), font: fontKey(cs) } } };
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
    if (cs.display.includes('flex')) cross = ai === 'center' ? 'CENTER' : (ai === 'flex-end' || ai === 'end') ? 'MAX' : ai === 'baseline' ? 'BASELINE' : 'MIN';
    else if (items.every(k => near(cOff(k), cSize - cOff(k) - cLen(k), 1.5)) && !items.every(k => near(cOff(k), 0))) cross = 'CENTER';
    props.counterAxisAlignItems = cross;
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
    st.left = (r.left + bl + pl + (cs.textAlign === 'center' ? 0 : 0)) + 'px'; st.top = (r.top + bt + pt) + 'px';
    span.textContent = text;
    document.body.appendChild(span);
    if (tag !== 'textarea') st.top = (r.top + bt + pt + Math.max(0, (ch - span.getBoundingClientRect().height) / 2)) + 'px';
    if (cs.textAlign === 'center') st.left = (r.left + bl + pl + Math.max(0, (cw - span.getBoundingClientRect().width) / 2)) + 'px';
    const range = document.createRange(); range.selectNodeContents(span);
    const t = textNode(range, trimRuns([{ text: tcase(text, cs), cs: null }]), getComputedStyle(span), span, el);
    span.remove();
    return t;
  }

  function element(el) {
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
      return node;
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
    if (!(L2 && autoLayout(node, cs))) node.children = node.children.map((c, i) => [c, i]).sort((a, b) => (a[0]._z || 0) - (b[0]._z || 0) || a[1] - b[1]).map(c => c[0]);
    if (cs.display.includes('flex')) stats.flex++;
    if (cs.display.includes('grid')) stats.grid++;
    return node;
  }

  // Background images' own sizes, for their crops (an <img> knows its naturalWidth; a background doesn't).
  const bgUrls = new Set();
  for (const e of document.querySelectorAll('*')) for (const which of [null, '::before', '::after'])
    for (const m of getComputedStyle(e, which).backgroundImage.matchAll(/url\("?(.*?)"?\)/g)) bgUrls.add(m[1]);
  await Promise.all([...bgUrls].map(u => new Promise(res => { const i = new Image(); i.onload = () => { natural[u] = [i.naturalWidth, i.naturalHeight]; res(0); }; i.onerror = () => res(0); i.src = u; })));

  const root = { id: id(), name: 'Desktop ' + W, type: 'FRAME', visible: true, absoluteBoundingBox: { x: 0, y: 0, width: W, height: H }, clipsContent: true, children: [], strokes: [], effects: [] };
  const hb = color(getComputedStyle(document.documentElement).backgroundColor), bb = color(getComputedStyle(document.body).backgroundColor);
  // the browser lays the page's background over white (a body of rgba(0,0,0,.88) shows near-black, not the
  // canvas grey behind a see-through frame)
  const pageBg = hb && hb.a > 0 ? hb : bb && bb.a > 0 ? bb : { r: 1, g: 1, b: 1, a: 1 };
  root.fills = [solid({ r: pageBg.r * pageBg.a + (1 - pageBg.a), g: pageBg.g * pageBg.a + (1 - pageBg.a), b: pageBg.b * pageBg.a + (1 - pageBg.a), a: 1 })];
  const body = element(document.body);
  if (body) root.children.push(body);
  if (L2 && body && body.layoutMode === 'VERTICAL') {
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
