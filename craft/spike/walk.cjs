// Fidelity test, way in: walk a live vibe page in headless Chrome and write it as Figma REST file
// JSON for FigCraft's reader, plus the browser's own full-page picture of the same state.
// usage: node walk.cjs <url> <outdir> <width> [layout]
const { createRequire } = require('module');
const fs = require('fs');
const path = require('path');
const req = createRequire('/Users/ralphlengler/OskarOS/oskar-prototype/');
const puppeteer = req('puppeteer');

function walkPage(opts) {
  const W = document.documentElement.clientWidth;
  const H = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight);
  let n = 0;
  const id = () => '1:' + (++n);
  const stats = { elements: 0, texts: 0, multiLineTexts: 0, lines: 0, images: 0, bgImages: 0, gradients: 0, gradientsSkipped: 0, pseudo: 0, pseudoSkipped: 0, svg: 0, shadows: 0, transforms: 0, autoLayout: 0, grid: 0, flex: 0 };
  const fonts = {};
  const images = {};
  const shots = [];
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

  function gradient(s, w, h) {
    const m = s.match(/^linear-gradient\((.*)\)$/s);
    if (!m) return null;
    const parts = splitTop(m[1]);
    let ang = 180;
    const first = parts[0];
    if (/deg$/.test(first)) { ang = parseFloat(first); parts.shift(); }
    else if (/^to /.test(first)) {
      const t = first.slice(3);
      ang = { top: 0, right: 90, bottom: 180, left: 270, 'top right': Math.atan2(w, h) * 180 / Math.PI, 'right top': Math.atan2(w, h) * 180 / Math.PI, 'bottom right': 180 - Math.atan2(w, h) * 180 / Math.PI, 'right bottom': 180 - Math.atan2(w, h) * 180 / Math.PI, 'bottom left': 180 + Math.atan2(w, h) * 180 / Math.PI, 'left bottom': 180 + Math.atan2(w, h) * 180 / Math.PI, 'top left': 360 - Math.atan2(w, h) * 180 / Math.PI, 'left top': 360 - Math.atan2(w, h) * 180 / Math.PI }[t];
      if (ang === undefined) return null;
      parts.shift();
    }
    const stops = [];
    for (const p of parts) {
      const c = color(p);
      if (!c) return null;
      const rest = p.replace(/rgba?\([^)]*\)|color\([^)]*\)/, '').trim();
      const pm = rest.match(/(-?[\d.]+)%/);
      stops.push({ c, pos: pm ? parseFloat(pm[1]) / 100 : null });
    }
    if (stops.length < 2) return null;
    if (stops[0].pos === null) stops[0].pos = 0;
    if (stops[stops.length - 1].pos === null) stops[stops.length - 1].pos = 1;
    for (let i = 1; i < stops.length - 1; i++) if (stops[i].pos === null) {
      let j = i; while (stops[j].pos === null) j++;
      const a = stops[i - 1].pos, b = stops[j].pos;
      for (let k = i; k < j; k++) stops[k].pos = a + (b - a) * (k - i + 1) / (j - i + 1);
    }
    const t = ang * Math.PI / 180, dx = Math.sin(t), dy = -Math.cos(t);
    const L = Math.abs(w * Math.sin(t)) + Math.abs(h * Math.cos(t));
    const s0 = { x: (w / 2 - dx * L / 2) / w, y: (h / 2 - dy * L / 2) / h }, e0 = { x: (w / 2 + dx * L / 2) / w, y: (h / 2 + dy * L / 2) / h };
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
      const layers = splitTop(bi).reverse();
      for (const layer of layers) {
        const um = layer.match(/^url\("?(.*?)"?\)$/);
        if (um) {
          const k = key(um[1]); images[k] = um[1]; stats.bgImages++;
          fills.push({ type: 'IMAGE', visible: true, opacity: 1, blendMode: 'NORMAL', scaleMode: cs.backgroundSize === 'contain' ? 'FIT' : 'FILL', imageRef: k });
        } else {
          const g = gradient(layer, w, h);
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

  const GENERIC = { 'sans-serif': 'Helvetica', serif: 'Times', monospace: 'Courier', 'system-ui': 'Helvetica Neue', '-apple-system': 'Helvetica Neue', BlinkMacSystemFont: 'Helvetica Neue', 'ui-sans-serif': 'Helvetica Neue', 'ui-serif': 'Times', 'ui-monospace': 'Menlo', cursive: 'Apple Chancery', fantasy: 'Papyrus' };
  const webFamilies = new Set([...document.fonts].map(f => f.family.replace(/^["']|["']$/g, '')));
  const famCache = {};
  function family(cs) {
    const k = cs.fontFamily;
    if (famCache[k]) return famCache[k];
    const list = splitTop(k).map(f => f.replace(/^["']|["']$/g, ''));
    let pick = null;
    for (const f of list) {
      if (GENERIC[f]) { pick = GENERIC[f]; break; }
      if (webFamilies.has(f)) { pick = f; break; }
      // installed font? compare its width with the fallback's
      const c = document.createElement('canvas').getContext('2d');
      c.font = '72px monospace'; const a = c.measureText('mmmmmmmmmmlli').width;
      c.font = '72px "' + f + '", monospace'; const b = c.measureText('mmmmmmmmmmlli').width;
      if (a !== b) { pick = f; break; }
    }
    return (famCache[k] = pick || 'Helvetica');
  }
  function tstyle(cs) {
    const fam = family(cs);
    const w = parseInt(cs.fontWeight, 10) || 400;
    const it = cs.fontStyle === 'italic' || cs.fontStyle.startsWith('oblique');
    fonts[fam + '|' + w + '|' + (it ? 'i' : 'n')] = (fonts[fam + '|' + w + '|' + (it ? 'i' : 'n')] || 0) + 1;
    const fs = px(cs.fontSize);
    const st = { fontFamily: fam, fontWeight: w, italic: it, fontSize: fs, letterSpacing: cs.letterSpacing === 'normal' ? 0 : px(cs.letterSpacing) };
    const deco = cs.textDecorationLine || '';
    if (deco.includes('underline')) st.textDecoration = 'UNDERLINE';
    else if (deco.includes('line-through')) st.textDecoration = 'STRIKETHROUGH';
    const c = color(cs.color) || { r: 0, g: 0, b: 0, a: 1 };
    st.fills = [solid(c)];
    return st;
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

  function textNode(range, runs, cs, container) {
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
        if (sig(st) !== sig(base)) { const s = sig(st); if (!seen[s]) { seen[s] = ++oid; table[oid] = st; } o = seen[s]; }
      }
      for (let i = 0; i < run.text.length; i++) overrides.push(o);
      chars += run.text;
    }
    const lhCss = cs.lineHeight === 'normal' ? null : px(cs.lineHeight);
    const contentH = tops[0].h;
    const lh = lhCss || contentH;
    const style = Object.assign({}, base, { lineHeightPx: lh, lineHeightUnit: 'PIXELS', textAlignVertical: 'TOP' });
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
    const node = { id: tid, name: tid + ' ' + chars.slice(0, 40), type: 'TEXT', visible: true, absoluteBoundingBox: box, characters: chars, style, fills, strokes: [], effects: shadows(cs.textShadow), characterStyleOverrides: oid ? overrides : [], styleOverrideTable: table };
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
        runs.push({ text: tcase(t, cs), cs: c.parentElement === top ? null : cs });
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

  function element(el) {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return null;
    const tag = el.tagName.toLowerCase();
    if (['script', 'style', 'link', 'meta', 'head', 'noscript', 'template'].includes(tag)) return null;
    const r = el.getBoundingClientRect();
    const box = abs(r);
    stats.elements++;
    const name = tag + (el.id ? '#' + el.id : '') + (el.classList.length ? '.' + [...el.classList].slice(0, 2).join('.') : '');
    if (tag === 'img' || tag === 'svg' || tag === 'video' || tag === 'canvas' || tag === 'picture') {
      if (r.width < 0.5 || r.height < 0.5) return null;
      const node = { id: id(), name, type: 'RECTANGLE', visible: true, absoluteBoundingBox: box, _z: zrank(cs), _abs: cs.position === 'absolute' || cs.position === 'fixed', _grow: px(cs.flexGrow) };
      paint(node, cs, r.width, r.height, el);
      if (tag === 'img' && el.currentSrc && !/\.svg(\?|$)/i.test(el.currentSrc) && !el.currentSrc.startsWith('data:image/svg')) {
        const k = key(el.currentSrc); images[k] = el.currentSrc; stats.images++;
        node.fills.push({ type: 'IMAGE', visible: true, opacity: 1, blendMode: 'NORMAL', scaleMode: cs.objectFit === 'contain' ? 'FIT' : 'FILL', imageRef: k });
        if (cs.filter && cs.filter !== 'none') {
          const bm = cs.filter.match(/^brightness\(([\d.]+)\)$/);
          if (bm && +bm[1] <= 1) node.fills.push(solid({ r: 0, g: 0, b: 0, a: 1 - +bm[1] })); else stats.filtersSkipped = (stats.filtersSkipped || 0) + 1;
        }
      } else {
        const k = 'shot' + shots.length; el.setAttribute('data-fcw', k); shots.push(k);
        if (tag === 'svg') stats.svg++; else stats.images++;
        node.fills.push({ type: 'IMAGE', visible: true, opacity: 1, blendMode: 'NORMAL', scaleMode: 'FILL', imageRef: k });
      }
      return node;
    }
    const node = { id: id(), name, type: 'FRAME', visible: true, absoluteBoundingBox: box, clipsContent: cs.overflowX !== 'visible' || cs.overflowY !== 'visible', children: [], _z: zrank(cs), _abs: cs.position === 'absolute' || cs.position === 'fixed', _grow: px(cs.flexGrow) };
    paint(node, cs, r.width, r.height, el);
    const before = pseudo(el, '::before', box);
    if (before) node.children.push(before);
    if (hasText(el) && inlineOnly(el)) {
      const range = document.createRange(); range.selectNodeContents(el);
      const runs = []; collectRuns(el, runs, el);
      const t = textNode(range, trimRuns(runs), cs, isInline(el) ? (el.parentElement || el) : el);
      if (t) node.children.push(t);
    } else {
      for (const c of el.childNodes) {
        if (c.nodeType === 3) {
          if (!c.textContent.trim()) continue;
          const range = document.createRange(); range.selectNodeContents(c);
          const t = textNode(range, trimRuns([{ text: tcase(c.textContent.replace(/\s+/g, ' '), cs), cs: null }]), cs, el);
          if (t) node.children.push(t);
        } else if (c.nodeType === 1) {
          const ch = element(c);
          if (ch) node.children.push(ch);
        }
      }
    }
    const after = pseudo(el, '::after', box);
    if (after) node.children.push(after);
    if (!(L2 && autoLayout(node, cs))) node.children = node.children.map((c, i) => [c, i]).sort((a, b) => (a[0]._z || 0) - (b[0]._z || 0) || a[1] - b[1]).map(c => c[0]);
    if (cs.display.includes('flex')) stats.flex++;
    if (cs.display.includes('grid')) stats.grid++;
    return node;
  }

  const root = { id: id(), name: 'Desktop ' + W, type: 'FRAME', visible: true, absoluteBoundingBox: { x: 0, y: 0, width: W, height: H }, clipsContent: true, children: [], strokes: [], effects: [] };
  const hb = color(getComputedStyle(document.documentElement).backgroundColor), bb = color(getComputedStyle(document.body).backgroundColor);
  root.fills = [solid(hb && hb.a > 0 ? hb : bb && bb.a > 0 ? bb : { r: 1, g: 1, b: 1, a: 1 })];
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
  return { file, stats, fonts, images, shots, texts, W, H };
}

(async () => {
  const [url, outdir, width] = process.argv.slice(2);
  fs.mkdirSync(path.join(outdir, 'images'), { recursive: true });
  const browser = await puppeteer.launch({ headless: 'new' });
  const page = await browser.newPage();
  await page.setViewport({ width: +width, height: 900, deviceScaleFactor: 1 });
  await page.goto(url, { waitUntil: 'networkidle2', timeout: 60000 });
  // bring scroll-revealed parts into their shown state, then return to the top
  await page.evaluate(async () => {
    const h = document.documentElement.scrollHeight;
    for (let y = 0; y < h; y += 500) { window.scrollTo(0, y); await new Promise(r => setTimeout(r, 120)); }
    window.scrollTo(0, 0);
    await document.fonts.ready;
    await new Promise(r => setTimeout(r, 1500));
  });
  const res = await page.evaluate(walkPage, { level: +(process.argv[5] || 1) });
  fs.writeFileSync(path.join(outdir, 'page.json'), JSON.stringify(res.file));
  await page.screenshot({ path: path.join(outdir, 'browser.png'), fullPage: true });
  let got = 0, failed = 0;
  for (const [k, src] of Object.entries(res.images)) {
    try {
      const abs = new URL(src, url).href;
      let buf;
      if (abs.startsWith('data:')) buf = Buffer.from(abs.split(',')[1], abs.includes(';base64') ? 'base64' : 'utf8');
      else { const r = await fetch(abs); if (!r.ok) throw new Error(String(r.status)); buf = Buffer.from(await r.arrayBuffer()); }
      fs.writeFileSync(path.join(outdir, 'images', k), buf); got++;
    } catch (e) { failed++; }
  }
  for (const k of res.shots) {
    try { const h = await page.$('[data-fcw="' + k + '"]'); await h.screenshot({ path: path.join(outdir, 'images', k + '.png') }); fs.renameSync(path.join(outdir, 'images', k + '.png'), path.join(outdir, 'images', k)); got++; } catch (e) { failed++; }
  }
  fs.writeFileSync(path.join(outdir, 'walk.json'), JSON.stringify({ url, W: res.W, H: res.H, stats: res.stats, fonts: res.fonts, images: { got, failed }, texts: res.texts }, null, 1));
  console.log(JSON.stringify({ W: res.W, H: res.H, stats: res.stats, fonts: res.fonts, images: { got, failed } }));
  await browser.close();
})();
