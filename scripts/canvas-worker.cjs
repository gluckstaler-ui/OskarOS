var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// scripts/canvas-worker-entry.ts
var canvas_worker_entry_exports = {};
module.exports = __toCommonJS(canvas_worker_entry_exports);
var import_node_fs2 = require("node:fs");
var import_node_crypto2 = require("node:crypto");
var import_node_path2 = require("node:path");
var import_node_os = require("node:os");
var import_node_module = require("node:module");
var import_puppeteer = __toESM(require("puppeteer"));

// lib/canvas/walk.ts
async function walkPage(opts) {
  const W = document.documentElement.clientWidth;
  const H = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight);
  let n = 0;
  const id = () => "1:" + ++n;
  const stats = { elements: 0, texts: 0, multiLineTexts: 0, mixedFeatures: 0, inlineGrown: 0, lines: 0, images: 0, bgImages: 0, gradients: 0, gradientsSkipped: 0, pseudo: 0, pseudoSkipped: 0, svg: 0, shadows: 0, transforms: 0, autoLayout: 0, grid: 0, flex: 0 };
  const fonts = {};
  const runFonts = {};
  const images = {};
  const svgs = {};
  const natural = {};
  const shots = [];
  const texts = [];
  const sx = window.scrollX, sy = window.scrollY;
  const px = (v) => parseFloat(v) || 0;
  const color = (s) => {
    if (!s) return null;
    let m = s.match(/rgba?\(([^)]+)\)/);
    if (m) {
      const p = m[1].split(/[,\s/]+/).filter(Boolean).map(Number);
      return { r: p[0] / 255, g: p[1] / 255, b: p[2] / 255, a: p[3] === void 0 ? 1 : p[3] };
    }
    m = s.match(/color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)(?: \/ ([\d.]+))?\)/);
    if (m) return { r: +m[1], g: +m[2], b: +m[3], a: m[4] === void 0 ? 1 : +m[4] };
    return null;
  };
  const solid = (c) => ({ type: "SOLID", visible: true, opacity: c.a, blendMode: "NORMAL", color: { r: c.r, g: c.g, b: c.b, a: 1 } });
  const abs = (r) => ({ x: r.left + sx, y: r.top + sy, width: r.width, height: r.height });
  const key = (s) => {
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = (h << 5) + h + s.charCodeAt(i) >>> 0;
    return "img" + h.toString(16);
  };
  const splitTop = (s) => {
    const out = [];
    let d = 0, cur = "";
    for (const ch of s) {
      if (ch === "(") d++;
      if (ch === ")") d--;
      if (ch === "," && d === 0) {
        out.push(cur.trim());
        cur = "";
      } else cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  };
  const offset2 = (v, room) => /%$/.test(v) ? parseFloat(v) / 100 * room : px(v);
  function imagePaint(k, fit, pos, w, h, iw, ih) {
    const base = { type: "IMAGE", visible: true, opacity: 1, blendMode: "NORMAL", imageRef: k };
    if (!iw || !ih || !w || !h) return { ...base, scaleMode: fit === "contain" ? "FIT" : "FILL" };
    if (fit === "fill") return { ...base, scaleMode: "STRETCH", imageTransform: [[1, 0, 0], [0, 1, 0]] };
    if (fit === "cover") {
      const s = Math.max(w / iw, h / ih), dw = iw * s, dh = ih * s;
      const [p0, p1] = (pos || "50% 50%").split(/\s+/);
      const ox = offset2(p0, w - dw), oy = offset2(p1 || "50%", h - dh);
      return { ...base, scaleMode: "STRETCH", imageTransform: [[w / dw, 0, -ox / dw], [0, h / dh, -oy / dh]] };
    }
    return { ...base, scaleMode: fit === "contain" || fit === "scale-down" ? "FIT" : "FILL" };
  }
  function imageFilter(filter, node, paint2) {
    for (const m of filter.matchAll(/([a-z-]+)\(([^)]*)\)/g)) {
      const v = parseFloat(m[2]) / (/%/.test(m[2]) ? 100 : 1);
      const f = paint2.filters || (paint2.filters = {});
      if (m[1] === "grayscale") f.saturation = -Math.min(1, v);
      else if (m[1] === "saturate") f.saturation = Math.max(-1, Math.min(1, v - 1));
      else if (m[1] === "contrast") f.contrast = Math.max(-1, Math.min(1, v - 1));
      else if (m[1] === "brightness" && v <= 1) node.fills.push(solid({ r: 0, g: 0, b: 0, a: 1 - v }));
      else if (m[1] === "blur") node.effects = [...node.effects || [], { type: "LAYER_BLUR", visible: true, radius: px(m[2]) }];
      else stats.filtersSkipped = (stats.filtersSkipped || 0) + 1;
    }
  }
  function svgMarkup(el, w, h) {
    const clone = el.cloneNode(true);
    const src = [el, ...el.querySelectorAll("*")], dst = [clone, ...clone.querySelectorAll("*")];
    const props = ["fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-opacity", "stroke-linecap", "stroke-linejoin", "stroke-dasharray", "opacity", "font-family", "font-size", "font-weight"];
    src.forEach((o, i) => {
      if (!(o instanceof SVGElement)) return;
      const cs = getComputedStyle(o);
      for (const p of props) {
        const v = cs.getPropertyValue(p);
        if (v && v !== "normal") dst[i].setAttribute(p, v);
      }
    });
    const defs = document.createElementNS("http://www.w3.org/2000/svg", "defs");
    for (const u of clone.querySelectorAll("use")) {
      const ref = (u.getAttribute("href") || u.getAttribute("xlink:href") || "").replace(/^#/, "");
      const t = ref && document.getElementById(ref);
      if (t && !el.contains(t) && !defs.querySelector("#" + CSS.escape(ref))) defs.appendChild(t.cloneNode(true));
    }
    if (defs.childNodes.length) clone.insertBefore(defs, clone.firstChild);
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    clone.setAttribute("width", String(w));
    clone.setAttribute("height", String(h));
    return new XMLSerializer().serializeToString(clone);
  }
  function gradient(s, w, h) {
    const m = s.match(/^linear-gradient\((.*)\)$/s);
    if (!m) return null;
    const parts = splitTop(m[1]);
    let ang = 180;
    const first = parts[0];
    if (/deg$/.test(first)) {
      ang = parseFloat(first);
      parts.shift();
    } else if (/^to /.test(first)) {
      const t2 = first.slice(3);
      ang = { top: 0, right: 90, bottom: 180, left: 270, "top right": Math.atan2(w, h) * 180 / Math.PI, "right top": Math.atan2(w, h) * 180 / Math.PI, "bottom right": 180 - Math.atan2(w, h) * 180 / Math.PI, "right bottom": 180 - Math.atan2(w, h) * 180 / Math.PI, "bottom left": 180 + Math.atan2(w, h) * 180 / Math.PI, "left bottom": 180 + Math.atan2(w, h) * 180 / Math.PI, "top left": 360 - Math.atan2(w, h) * 180 / Math.PI, "left top": 360 - Math.atan2(w, h) * 180 / Math.PI }[t2];
      if (ang === void 0) return null;
      parts.shift();
    }
    const stops = [];
    for (const p of parts) {
      const c = color(p);
      if (!c) return null;
      const rest = p.replace(/rgba?\([^)]*\)|color\([^)]*\)/, "").trim();
      const pm = rest.match(/(-?[\d.]+)%/);
      stops.push({ c, pos: pm ? parseFloat(pm[1]) / 100 : null });
    }
    if (stops.length < 2) return null;
    if (stops[0].pos === null) stops[0].pos = 0;
    if (stops[stops.length - 1].pos === null) stops[stops.length - 1].pos = 1;
    for (let i = 1; i < stops.length - 1; i++) if (stops[i].pos === null) {
      let j = i;
      while (stops[j].pos === null) j++;
      const a = stops[i - 1].pos, b = stops[j].pos;
      for (let k = i; k < j; k++) stops[k].pos = a + (b - a) * (k - i + 1) / (j - i + 1);
    }
    const t = ang * Math.PI / 180, dx = Math.sin(t), dy = -Math.cos(t);
    const L = Math.abs(w * Math.sin(t)) + Math.abs(h * Math.cos(t));
    const s0 = { x: (w / 2 - dx * L / 2) / w, y: (h / 2 - dy * L / 2) / h }, e0 = { x: (w / 2 + dx * L / 2) / w, y: (h / 2 + dy * L / 2) / h };
    return {
      type: "GRADIENT_LINEAR",
      visible: true,
      opacity: 1,
      blendMode: "NORMAL",
      gradientHandlePositions: [s0, e0, { x: s0.x - (e0.y - s0.y) * h / w, y: s0.y + (e0.x - s0.x) * w / h }],
      gradientStops: stops.map((st) => ({ position: Math.max(0, Math.min(1, st.pos)), color: { r: st.c.r, g: st.c.g, b: st.c.b, a: st.c.a } }))
    };
  }
  function shadows(s) {
    if (!s || s === "none") return [];
    const out = [];
    for (const part of splitTop(s)) {
      const c = color(part);
      if (!c) continue;
      const inset = /inset/.test(part);
      const nums = part.replace(/rgba?\([^)]*\)|color\([^)]*\)/, "").replace("inset", "").trim().split(/\s+/).map(parseFloat);
      out.push({ type: inset ? "INNER_SHADOW" : "DROP_SHADOW", visible: true, blendMode: "NORMAL", color: { r: c.r, g: c.g, b: c.b, a: c.a }, offset: { x: nums[0] || 0, y: nums[1] || 0 }, radius: nums[2] || 0, spread: nums[3] || 0 });
      stats.shadows++;
    }
    return out;
  }
  function radius(v, w, h) {
    const first = v.split(" ")[0];
    if (first.endsWith("%")) return Math.min(w, h) * parseFloat(first) / 100;
    return Math.min(px(first), Math.min(w, h) / 2);
  }
  function paint(node, cs, w, h, el) {
    const fills = [];
    const bg = color(cs.backgroundColor);
    if (bg && bg.a > 0) fills.push(solid(bg));
    const bi = cs.backgroundImage;
    if (bi && bi !== "none") {
      const layers = splitTop(bi), sizes = splitTop(cs.backgroundSize || ""), positions = splitTop(cs.backgroundPosition || "");
      for (let i = layers.length - 1; i >= 0; i--) {
        const layer = layers[i];
        const um = layer.match(/^url\("?(.*?)"?\)$/);
        if (um) {
          const k = key(um[1]);
          images[k] = um[1];
          stats.bgImages++;
          const bs = sizes[i] || sizes[0] || "auto", n2 = natural[um[1]] || [];
          const fit = bs === "cover" ? "cover" : bs === "contain" ? "contain" : bs === "100% 100%" ? "fill" : "auto";
          fills.push(imagePaint(k, fit, positions[i] || positions[0], w, h, n2[0], n2[1]));
        } else {
          const g = gradient(layer, w, h);
          if (g) {
            fills.push(g);
            stats.gradients++;
          } else stats.gradientsSkipped++;
        }
      }
    }
    node.fills = fills;
    const bw = [px(cs.borderTopWidth), px(cs.borderRightWidth), px(cs.borderBottomWidth), px(cs.borderLeftWidth)];
    const bst = [cs.borderTopStyle, cs.borderRightStyle, cs.borderBottomStyle, cs.borderLeftStyle];
    const bc = [cs.borderTopColor, cs.borderRightColor, cs.borderBottomColor, cs.borderLeftColor];
    const vis = bw.map((v, i) => bst[i] !== "none" && bst[i] !== "hidden" ? v : 0);
    node.strokes = [];
    if (vis.some((v) => v > 0)) {
      const i = vis.findIndex((v) => v > 0);
      const c = color(bc[i]);
      if (c && c.a > 0) {
        node.strokes = [solid(c)];
        node.strokeWeight = Math.max(...vis);
        node.strokeAlign = "INSIDE";
        if (!(vis[0] === vis[1] && vis[1] === vis[2] && vis[2] === vis[3])) node.individualStrokeWeights = { top: vis[0], right: vis[1], bottom: vis[2], left: vis[3] };
      }
    }
    const r = [radius(cs.borderTopLeftRadius, w, h), radius(cs.borderTopRightRadius, w, h), radius(cs.borderBottomRightRadius, w, h), radius(cs.borderBottomLeftRadius, w, h)];
    if (r.some((v) => v > 0)) {
      if (r.every((v) => v === r[0])) node.cornerRadius = r[0];
      else node.rectangleCornerRadii = r;
    }
    const o = parseFloat(cs.opacity);
    if (o < 1) node.opacity = o;
    node.effects = shadows(cs.boxShadow);
    if (cs.transform && cs.transform !== "none" && !/^matrix\(1, 0, 0, 1, 0, 0\)$/.test(cs.transform)) stats.transforms++;
  }
  const GENERIC = { "sans-serif": "Helvetica", serif: "Times", monospace: "Courier", "system-ui": "Helvetica Neue", "-apple-system": "Helvetica Neue", BlinkMacSystemFont: "Helvetica Neue", "ui-sans-serif": "Helvetica Neue", "ui-serif": "Times", "ui-monospace": "Menlo", cursive: "Apple Chancery", fantasy: "Papyrus" };
  const webFamilies = new Set([...document.fonts].map((f) => f.family.replace(/^["']|["']$/g, "")));
  const famCache = {};
  function family(cs) {
    const k = cs.fontFamily;
    if (famCache[k]) return famCache[k];
    const list = splitTop(k).map((f) => f.replace(/^["']|["']$/g, ""));
    let pick = null;
    for (const f of list) {
      if (GENERIC[f]) {
        pick = GENERIC[f];
        break;
      }
      if (webFamilies.has(f)) {
        pick = f;
        break;
      }
      const c = document.createElement("canvas").getContext("2d");
      c.font = "72px monospace";
      const a = c.measureText("mmmmmmmmmmlli").width;
      c.font = '72px "' + f + '", monospace';
      const b = c.measureText("mmmmmmmmmmlli").width;
      if (a !== b) {
        pick = f;
        break;
      }
    }
    return famCache[k] = pick || "Helvetica";
  }
  function tstyle(cs) {
    const fam = family(cs);
    const w = parseInt(cs.fontWeight, 10) || 400;
    const it = cs.fontStyle === "italic" || cs.fontStyle.startsWith("oblique");
    fonts[fam + "|" + w + "|" + (it ? "i" : "n")] = (fonts[fam + "|" + w + "|" + (it ? "i" : "n")] || 0) + 1;
    const fs = px(cs.fontSize);
    const st = { fontFamily: fam, fontWeight: w, italic: it, fontSize: fs, letterSpacing: cs.letterSpacing === "normal" ? 0 : px(cs.letterSpacing) };
    const deco = cs.textDecorationLine || "";
    if (deco.includes("underline")) st.textDecoration = "UNDERLINE";
    else if (deco.includes("line-through")) st.textDecoration = "STRIKETHROUGH";
    st.textCase = cs.fontVariantCaps === "small-caps" ? "SMALL_CAPS" : cs.fontVariantCaps === "all-small-caps" ? "SMALL_CAPS_FORCED" : "ORIGINAL";
    const c = color(cs.color) || { r: 0, g: 0, b: 0, a: 1 };
    st.fills = [solid(c)];
    return st;
  }
  const NUMERIC = { "lining-nums": "LNUM", "oldstyle-nums": "ONUM", "proportional-nums": "PNUM", "tabular-nums": "TNUM", "diagonal-fractions": "FRAC", "stacked-fractions": "AFRC", "ordinal": "ORDN", "slashed-zero": "ZERO" };
  const LIGATURES = { "none": ["LIGA", 0, "CLIG", 0, "DLIG", 0, "HLIG", 0, "CALT", 0], "common-ligatures": ["LIGA", 1, "CLIG", 1], "no-common-ligatures": ["LIGA", 0, "CLIG", 0], "discretionary-ligatures": ["DLIG", 1], "no-discretionary-ligatures": ["DLIG", 0], "historical-ligatures": ["HLIG", 1], "no-historical-ligatures": ["HLIG", 0], "contextual": ["CALT", 1], "no-contextual": ["CALT", 0] };
  const CAPS = { "all-small-caps": ["C2SC", 1], "petite-caps": ["PCAP", 1], "all-petite-caps": ["PCAP", 1, "C2PC", 1], "unicase": ["UNIC", 1], "titling-caps": ["TITL", 1] };
  function features(cs) {
    const f = {};
    const put = (list) => {
      for (let i = 0; i + 1 < list.length; i += 2) f[list[i]] = list[i + 1];
    };
    for (const t of (cs.fontVariantLigatures || "").split(/\s+/)) if (LIGATURES[t]) put(LIGATURES[t]);
    if (cs.letterSpacing !== "normal" && px(cs.letterSpacing) !== 0) put(["LIGA", 0, "CLIG", 0, "DLIG", 0, "HLIG", 0, "CALT", 0]);
    for (const t of (cs.fontVariantNumeric || "").split(/\s+/)) if (NUMERIC[t]) f[NUMERIC[t]] = 1;
    if (CAPS[cs.fontVariantCaps]) put(CAPS[cs.fontVariantCaps]);
    if (cs.fontVariantPosition === "super") f.SUPS = 1;
    else if (cs.fontVariantPosition === "sub") f.SUBS = 1;
    if (/historical-forms/.test(cs.fontVariantAlternates || "")) f.HIST = 1;
    if (cs.fontKerning === "none") f.KERN = 0;
    for (const m of (cs.fontFeatureSettings || "").matchAll(/["']([\x20-\x7e]{4})["']\s*(on|off|\d+)?/g)) f[m[1].toUpperCase()] = m[2] === "off" || m[2] === "0" ? 0 : 1;
    return f;
  }
  const tcase = (s, cs) => cs.textTransform === "uppercase" ? s.toUpperCase() : cs.textTransform === "lowercase" ? s.toLowerCase() : cs.textTransform === "capitalize" ? s.replace(/(^|\s)(\S)/g, (m, a, b) => a + b.toUpperCase()) : s;
  const isInline = (el) => {
    const d = getComputedStyle(el).display;
    return d === "inline" || d === "contents";
  };
  function inlineOnly(el) {
    for (const c of el.childNodes) {
      if (c.nodeType === 3) continue;
      if (c.nodeType !== 1) continue;
      if (c.tagName === "BR") continue;
      if (["IMG", "SVG", "svg", "VIDEO", "CANVAS", "IFRAME", "PICTURE", "INPUT", "BUTTON", "SELECT", "TEXTAREA"].includes(c.tagName)) return false;
      if (!isInline(c) || !inlineOnly(c)) return false;
    }
    return true;
  }
  const hasText = (el) => [...el.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim());
  const deepText = (el) => !!el.textContent.trim();
  function selectorOf2(el) {
    const parts = [];
    for (let e = el; e && e.nodeType === 1 && e !== document.documentElement; e = e.parentElement) {
      if (e.id && document.querySelectorAll("#" + CSS.escape(e.id)).length === 1) {
        parts.unshift("#" + CSS.escape(e.id));
        break;
      }
      const tag = e.tagName.toLowerCase();
      if (tag === "body") {
        parts.unshift("body");
        break;
      }
      const same = e.parentElement ? [...e.parentElement.children].filter((s) => s.tagName === e.tagName) : [];
      parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(e) + 1})` : tag);
    }
    return parts.join(" > ");
  }
  const anchor = (el, tag) => {
    const o = { selector: selectorOf2(el), tag };
    if (tag === "a" && el.getAttribute("href")) o.href = el.getAttribute("href");
    if (tag === "img" && el.getAttribute("src")) o.src = el.getAttribute("src");
    return { oskar: o };
  };
  const fontKey = (s) => [s.fontFamily, s.fontWeight, s.fontStyle, s.fontStretch].join("|");
  function textNode(range, runs, cs, container, owner) {
    const rects = [...range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5);
    if (!rects.length) return null;
    const tops = [];
    for (const r of rects) {
      const mid = r.top + r.height / 2;
      if (!tops.some((t) => Math.abs(t.mid - mid) < r.height * 0.6)) tops.push({ mid, top: r.top, h: r.height });
    }
    tops.sort((a, b) => a.mid - b.mid);
    const lines = tops.length;
    const bb2 = range.getBoundingClientRect();
    let chars = "";
    const overrides = [];
    const table = {};
    const base = tstyle(cs);
    let oid = 0;
    const sig = (s) => JSON.stringify(s);
    const seen = {};
    for (const run of runs) {
      let o2 = 0;
      if (run.cs) {
        const st = tstyle(run.cs);
        const fk = fontKey(run.cs);
        if (fk !== fontKey(cs) && !runFonts[fk]) runFonts[fk] = { selector: selectorOf2(run.el), family: st.fontFamily, weight: st.fontWeight, italic: st.italic };
        if (sig(st) !== sig(base)) {
          const s = sig(st);
          if (!seen[s]) {
            seen[s] = ++oid;
            table[oid] = st;
          }
          o2 = seen[s];
        }
      }
      for (let i = 0; i < run.text.length; i++) overrides.push(o2);
      chars += run.text;
    }
    const lhCss = cs.lineHeight === "normal" ? null : px(cs.lineHeight);
    const contentH = tops[0].h;
    const lh = lhCss || contentH;
    const style = Object.assign({}, base, { lineHeightPx: lh, lineHeightUnit: "PIXELS", textAlignVertical: "TOP" });
    const sets = [...new Set(runs.map((r) => JSON.stringify(features(r.cs || cs))))];
    const flags = sets.length === 1 ? JSON.parse(sets[0]) : features(cs);
    if (sets.length > 1) stats.mixedFeatures++;
    if (Object.keys(flags).length) style.openTypeFlags = flags;
    const fills = style.fills;
    delete style.fills;
    let box;
    const hard = chars.split("\n").length;
    const ta0 = cs.textAlign;
    if (lines === 1 || lines === hard) {
      style.textAutoResize = "WIDTH_AND_HEIGHT";
      style.textAlignHorizontal = lines === 1 ? "LEFT" : ta0 === "center" ? "CENTER" : ta0 === "right" || ta0 === "end" ? "RIGHT" : "LEFT";
      box = { x: bb2.left + sx, y: tops[0].top - (lh - contentH) / 2 + sy, width: bb2.width, height: lines * lh };
    } else {
      const cr = container.getBoundingClientRect();
      const ccs = getComputedStyle(container);
      const left = cr.left + px(ccs.paddingLeft) + px(ccs.borderLeftWidth);
      const width = cr.width - px(ccs.paddingLeft) - px(ccs.paddingRight) - px(ccs.borderLeftWidth) - px(ccs.borderRightWidth);
      const usable = width >= bb2.width - 1 && left <= bb2.left + 1;
      style.textAutoResize = "HEIGHT";
      const ta = cs.textAlign;
      style.textAlignHorizontal = ta === "center" ? "CENTER" : ta === "right" || ta === "end" ? "RIGHT" : ta === "justify" ? "JUSTIFIED" : "LEFT";
      box = { x: (usable ? left : bb2.left) + sx, y: tops[0].top - (lh - contentH) / 2 + sy, width: usable ? width : bb2.width, height: lines * lh };
      stats.multiLineTexts++;
    }
    stats.texts++;
    stats.lines += lines;
    const tid = id();
    const node = {
      id: tid,
      name: tid + " " + chars.slice(0, 40),
      type: "TEXT",
      visible: true,
      absoluteBoundingBox: box,
      characters: chars,
      style,
      fills,
      strokes: [],
      effects: shadows(cs.textShadow),
      characterStyleOverrides: oid ? overrides : [],
      styleOverrideTable: table,
      pluginData: { oskar: { selector: selectorOf2(owner || container), font: fontKey(cs) } }
    };
    const o = parseFloat(cs.opacity);
    texts.push({ id: node.id, lines, soft: !(lines === 1 || lines === hard), bw: bb2.width, chars: chars.length, x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width), h: Math.round(box.height), family: base.fontFamily, size: base.fontSize });
    return node;
  }
  function collectRuns(el, runs, top) {
    for (const c of el.childNodes) {
      if (c.nodeType === 3) {
        const cs = getComputedStyle(c.parentElement);
        let t = c.textContent;
        if (!/pre/.test(cs.whiteSpace)) t = t.replace(/\s+/g, " ");
        runs.push({ text: tcase(t, cs), cs: c.parentElement === top ? null : cs, el: c.parentElement });
      } else if (c.nodeType === 1) {
        if (c.tagName === "BR") runs.push({ text: "\n", cs: null });
        else if (getComputedStyle(c).display !== "none") collectRuns(c, runs, top);
      }
    }
  }
  function trimRuns(runs) {
    let prevSpace = true;
    for (const r of runs) {
      let out = "";
      for (const ch of r.text) {
        if (ch === " ") {
          if (!prevSpace) out += ch;
          prevSpace = true;
        } else if (ch === "\n") {
          out = out.replace(/ $/, "") + ch;
          prevSpace = true;
        } else {
          out += ch;
          prevSpace = false;
        }
      }
      r.text = out;
    }
    for (let i = runs.length - 1; i >= 0; i--) {
      if (runs[i].text.endsWith(" ")) {
        runs[i].text = runs[i].text.slice(0, -1);
      }
      if (runs[i].text) break;
    }
    return runs.filter((r) => r.text);
  }
  const zrank = (cs) => {
    if (cs.position === "static") return 0;
    const z = parseInt(cs.zIndex, 10);
    return isNaN(z) ? 1 : z < 0 ? -1 : 1 + z;
  };
  const L2 = (opts && opts.level) >= 2;
  const bx = (k) => k.absoluteBoundingBox;
  const near = (a, b, t) => Math.abs(a - b) <= (t === void 0 ? 1 : t);
  const gapOf = (v) => v === "normal" || !v ? 0 : px(v);
  function wrapper(child, padTop, padLeft, width, horizontal) {
    stats.wrappers = (stats.wrappers || 0) + 1;
    const b = bx(child);
    const w = {
      id: id(),
      name: "gap",
      type: "FRAME",
      visible: true,
      fills: [],
      strokes: [],
      effects: [],
      clipsContent: false,
      absoluteBoundingBox: horizontal ? { x: b.x - padLeft, y: b.y - padTop, width: b.width + padLeft, height: b.height + padTop } : { x: b.x - padLeft, y: b.y - padTop, width, height: b.height + padTop },
      layoutMode: horizontal ? "HORIZONTAL" : "VERTICAL",
      itemSpacing: 0,
      paddingTop: padTop,
      paddingLeft: padLeft,
      paddingRight: 0,
      paddingBottom: 0,
      primaryAxisSizingMode: "AUTO",
      counterAxisSizingMode: horizontal ? "AUTO" : "FIXED",
      layoutSizingHorizontal: horizontal ? "HUG" : "FIXED",
      layoutSizingVertical: "HUG",
      children: [child]
    };
    return w;
  }
  function insets(cs) {
    return {
      t: px(cs.paddingTop) + px(cs.borderTopWidth),
      r: px(cs.paddingRight) + px(cs.borderRightWidth),
      b: px(cs.paddingBottom) + px(cs.borderBottomWidth),
      l: px(cs.paddingLeft) + px(cs.borderLeftWidth)
    };
  }
  function stack(node, flow, horizontal, cs, mainAlign) {
    const b = bx(node), p = insets(cs);
    const s0 = (k) => horizontal ? bx(k).x : bx(k).y, e0 = (k) => horizontal ? bx(k).x + bx(k).width : bx(k).y + bx(k).height;
    const items = flow.slice().sort((a, c) => s0(a) - s0(c));
    for (let i = 1; i < items.length; i++) if (s0(items[i]) < e0(items[i - 1]) - 1) return null;
    const spans = [];
    for (let i = 1; i < items.length; i++) spans.push(s0(items[i]) - e0(items[i - 1]));
    const gap = spans.length ? Math.max(0, Math.min(...spans)) : 0;
    const lead = s0(items[0]) - (horizontal ? b.x : b.y);
    const props = {
      layoutMode: horizontal ? "HORIZONTAL" : "VERTICAL",
      itemSpacing: mainAlign === "SPACE_BETWEEN" ? 0 : gap,
      primaryAxisAlignItems: mainAlign || "MIN",
      primaryAxisSizingMode: "FIXED",
      counterAxisSizingMode: "FIXED",
      paddingTop: horizontal ? p.t : mainAlign && mainAlign !== "MIN" ? p.t : lead,
      paddingBottom: p.b,
      paddingLeft: horizontal ? mainAlign && mainAlign !== "MIN" ? p.l : lead : p.l,
      paddingRight: p.r
    };
    const cStart = horizontal ? b.y + props.paddingTop : b.x + props.paddingLeft;
    const cSize = horizontal ? b.height - props.paddingTop - props.paddingBottom : b.width - props.paddingLeft - props.paddingRight;
    const cOff = (k) => (horizontal ? bx(k).y : bx(k).x) - cStart, cLen = (k) => horizontal ? bx(k).height : bx(k).width;
    const pulled = (k) => k.type !== "TEXT";
    if (lead < -0.5 && pulled(items[0]) || items.some((k) => pulled(k) && cOff(k) < -0.5)) return null;
    let cross = "MIN";
    const ai = cs.alignItems;
    if (cs.display.includes("flex")) cross = ai === "center" ? "CENTER" : ai === "flex-end" || ai === "end" ? "MAX" : ai === "baseline" ? "BASELINE" : "MIN";
    else if (items.every((k) => near(cOff(k), cSize - cOff(k) - cLen(k), 1.5)) && !items.every((k) => near(cOff(k), 0))) cross = "CENTER";
    props.counterAxisAlignItems = cross;
    const children = items.map((k, i) => {
      const extra = i === 0 ? 0 : mainAlign === "SPACE_BETWEEN" ? 0 : spans[i - 1] - gap;
      const off = cross === "MIN" ? cOff(k) : 0;
      const fill = near(cLen(k), cSize, 1);
      if (fill && k.type === "FRAME") {
        if (horizontal) k.layoutSizingVertical = "FILL";
        else k.layoutSizingHorizontal = "FILL";
      }
      if (k._grow > 0 && cs.display.includes("flex")) {
        if (horizontal) k.layoutSizingHorizontal = "FILL";
        else k.layoutSizingVertical = "FILL";
      }
      if (extra > 0.5 || off > 0.5) {
        const w = horizontal ? wrapper(k, off, extra, 0, true) : wrapper(k, extra, off, cSize, false);
        w.counterAxisAlignItems = cross === "BASELINE" ? "MIN" : cross;
        return w;
      }
      return k;
    });
    if (!horizontal && mainAlign !== "SPACE_BETWEEN") {
      const last = items[items.length - 1];
      const content = e0(last) - b.y + p.b;
      if (near(content, b.height, 1.5)) props.primaryAxisSizingMode = "AUTO";
    }
    return { props, children };
  }
  function gridLayout(node, flow, cs) {
    const cols = cs.gridTemplateColumns.split(/\s+/).filter(Boolean), rows = cs.gridTemplateRows.split(/\s+/).filter(Boolean);
    if (cols[0] === "none" || rows[0] === "none" || ![...cols, ...rows].every((t) => /^[\d.]+px$/.test(t))) return null;
    const b = bx(node), p = insets(cs), cg = gapOf(cs.columnGap), rg = gapOf(cs.rowGap);
    const starts = (tracks, origin, g) => {
      const out = [];
      let at = origin;
      for (const t of tracks) {
        out.push([at, at + px(t)]);
        at += px(t) + g;
      }
      return out;
    };
    const cs0 = starts(cols, b.x + p.l, cg), rs0 = starts(rows, b.y + p.t, rg);
    const cell = (tr, a, len) => {
      let i = tr.findIndex(([s, e]) => a >= s - 1.5 && a < e - 0.5);
      if (i < 0) return null;
      let j = i;
      while (j + 1 < tr.length && tr[j][1] < a + len - 1.5) j++;
      return [i, j - i + 1];
    };
    const children = [];
    for (const k of flow) {
      const c = cell(cs0, bx(k).x, bx(k).width), r = cell(rs0, bx(k).y, bx(k).height);
      if (!c || !r) return null;
      k.gridColumnAnchorIndex = c[0];
      k.gridColumnSpan = c[1];
      k.gridRowAnchorIndex = r[0];
      k.gridRowSpan = r[1];
      const cw = cs0[c[0] + c[1] - 1][1] - cs0[c[0]][0], rh = rs0[r[0] + r[1] - 1][1] - rs0[r[0]][0];
      if (k.type === "FRAME") {
        if (near(bx(k).width, cw)) k.layoutSizingHorizontal = "FILL";
        if (near(bx(k).height, rh)) k.layoutSizingVertical = "FILL";
      }
      children.push(k);
    }
    return { props: {
      layoutMode: "GRID",
      gridColumnCount: cols.length,
      gridRowCount: rows.length,
      gridColumnsSizing: cols.join(" "),
      gridRowsSizing: rows.join(" "),
      gridColumnGap: cg,
      gridRowGap: rg,
      paddingTop: p.t,
      paddingRight: p.r,
      paddingBottom: p.b,
      paddingLeft: p.l,
      primaryAxisSizingMode: "FIXED",
      counterAxisSizingMode: "FIXED"
    }, children };
  }
  function autoLayout(node, cs) {
    const flow = node.children.filter((k) => !k._abs), abs2 = node.children.filter((k) => k._abs);
    if (!flow.length) return false;
    const d = cs.display;
    let L = null, kind = null;
    if (d.includes("grid")) {
      L = gridLayout(node, flow, cs);
      kind = "grid";
    } else if (d.includes("flex")) {
      if (cs.flexDirection.endsWith("reverse") || cs.flexWrap !== "nowrap") L = null;
      else {
        const jc = cs.justifyContent;
        const main2 = jc === "center" ? "CENTER" : jc === "flex-end" || jc === "end" ? "MAX" : jc === "space-between" ? "SPACE_BETWEEN" : "MIN";
        L = stack(node, flow, cs.flexDirection.startsWith("row"), cs, main2);
      }
      kind = "flex";
    } else {
      L = stack(node, flow, false, cs) || stack(node, flow, true, cs);
      kind = "block";
    }
    if (!L) {
      stats.unmapped = (stats.unmapped || 0) + 1;
      stats["unmapped_" + kind] = (stats["unmapped_" + kind] || 0) + 1;
      return false;
    }
    Object.assign(node, L.props);
    for (const k of abs2) k.layoutPositioning = "ABSOLUTE";
    const order = new Map(node.children.map((k, i) => [k, i]));
    const flowZ = Math.max(...flow.map((k) => k._z || 0)), firstAtZ = Math.min(...flow.filter((k) => (k._z || 0) === flowZ).map((k) => order.get(k)));
    const below = (k) => (k._z || 0) < flowZ || (k._z || 0) === flowZ && order.get(k) < firstAtZ;
    const byZ = (a, c) => (a._z || 0) - (c._z || 0) || order.get(a) - order.get(c);
    node.children = [...abs2.filter(below).sort(byZ), ...L.children, ...abs2.filter((k) => !below(k)).sort(byZ)];
    stats["mapped_" + kind] = (stats["mapped_" + kind] || 0) + 1;
    stats.autoLayout++;
    return true;
  }
  function pseudo(el, which, parentBox) {
    const cs = getComputedStyle(el, which);
    if (!cs.content || cs.content === "none" || cs.content === "normal") return null;
    if (cs.display === "none") return null;
    stats.pseudo++;
    if (cs.position !== "absolute") {
      stats.pseudoSkipped++;
      return null;
    }
    const pcs = getComputedStyle(el);
    const w = px(cs.width) + px(cs.paddingLeft) + px(cs.paddingRight) + px(cs.borderLeftWidth) + px(cs.borderRightWidth);
    const h = px(cs.height) + px(cs.paddingTop) + px(cs.paddingBottom) + px(cs.borderTopWidth) + px(cs.borderBottomWidth);
    if (!(w > 0 && h > 0)) {
      stats.pseudoSkipped++;
      return null;
    }
    const x = parentBox.x + px(pcs.borderLeftWidth) + px(cs.left), y = parentBox.y + px(pcs.borderTopWidth) + px(cs.top);
    const node = { id: id(), name: which, type: "RECTANGLE", visible: true, absoluteBoundingBox: { x, y, width: w, height: h }, _z: zrank(cs), _abs: true };
    paint(node, cs, w, h, null);
    return node;
  }
  const paintsBox = (s) => (color(s.backgroundColor) || { a: 0 }).a > 0 || s.backgroundImage !== "none" || s.boxShadow !== "none" || ["Top", "Right", "Bottom", "Left"].some((e) => px(s["border" + e + "Width"]) > 0 && s["border" + e + "Style"] !== "none");
  function element(el) {
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") return null;
    const tag = el.tagName.toLowerCase();
    if (["script", "style", "link", "meta", "head", "noscript", "template"].includes(tag)) return null;
    const r = el.getBoundingClientRect();
    const box = abs(r);
    stats.elements++;
    const name = tag + (el.id ? "#" + el.id : "") + (el.classList.length ? "." + [...el.classList].slice(0, 2).join(".") : "");
    if (tag === "img" || tag === "svg" || tag === "video" || tag === "canvas" || tag === "picture") {
      if (r.width < 0.5 || r.height < 0.5) return null;
      const svgSrc = tag === "img" && el.currentSrc && (/\.svg(\?|#|$)/i.test(el.currentSrc) || el.currentSrc.startsWith("data:image/svg"));
      if (tag === "svg" || svgSrc) {
        const node3 = { id: id(), name, type: "FRAME", visible: true, absoluteBoundingBox: box, clipsContent: false, children: [], fills: [], strokes: [], effects: [], _z: zrank(cs), _abs: cs.position === "absolute" || cs.position === "fixed", _grow: px(cs.flexGrow), pluginData: anchor(el, tag) };
        const k = "svg" + (Object.keys(svgs).length + 1);
        node3.pluginData.oskar.svg = k;
        svgs[k] = tag === "svg" ? { markup: svgMarkup(el, r.width, r.height) } : { src: el.currentSrc };
        const o = parseFloat(cs.opacity);
        if (o < 1) node3.opacity = o;
        stats.svg++;
        return node3;
      }
      const node2 = { id: id(), name, type: "RECTANGLE", visible: true, absoluteBoundingBox: box, _z: zrank(cs), _abs: cs.position === "absolute" || cs.position === "fixed", _grow: px(cs.flexGrow), pluginData: anchor(el, tag) };
      paint(node2, cs, r.width, r.height, el);
      if (tag === "img" && el.currentSrc) {
        const k = key(el.currentSrc);
        images[k] = el.currentSrc;
        stats.images++;
        const p = imagePaint(k, cs.objectFit, cs.objectPosition, r.width, r.height, el.naturalWidth, el.naturalHeight);
        node2.fills.push(p);
        if (cs.filter && cs.filter !== "none") imageFilter(cs.filter, node2, p);
      } else {
        const k = "shot" + shots.length;
        el.setAttribute("data-fcw", k);
        shots.push(k);
        if (tag === "svg") stats.svg++;
        else stats.images++;
        node2.fills.push({ type: "IMAGE", visible: true, opacity: 1, blendMode: "NORMAL", scaleMode: "FILL", imageRef: k });
      }
      return node2;
    }
    const node = { id: id(), name, type: "FRAME", visible: true, absoluteBoundingBox: box, clipsContent: cs.overflowX !== "visible" || cs.overflowY !== "visible", children: [], _z: zrank(cs), _abs: cs.position === "absolute" || cs.position === "fixed", _grow: px(cs.flexGrow), pluginData: anchor(el, tag) };
    paint(node, cs, r.width, r.height, el);
    const before = pseudo(el, "::before", box);
    if (before) node.children.push(before);
    if (hasText(el) && inlineOnly(el)) {
      const range = document.createRange();
      range.selectNodeContents(el);
      const runs = [];
      collectRuns(el, runs, el);
      const t = textNode(range, trimRuns(runs), cs, isInline(el) ? el.parentElement || el : el, el);
      if (t) node.children.push(t);
    } else {
      for (const c of el.childNodes) {
        if (c.nodeType === 3) {
          if (!c.textContent.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(c);
          const t = textNode(range, trimRuns([{ text: tcase(c.textContent.replace(/\s+/g, " "), cs), cs: null }]), cs, el, el);
          if (t) node.children.push(t);
        } else if (c.nodeType === 1) {
          const ch = element(c);
          if (ch) node.children.push(ch);
        }
      }
    }
    const after = pseudo(el, "::after", box);
    if (after) node.children.push(after);
    if (cs.display === "inline" && !node.fills.length && !node.strokes.length && !node.effects.length) {
      let lim = null;
      for (let p = el.parentElement; p && !lim; p = p.parentElement) {
        const s = getComputedStyle(p);
        if (s.display === "contents") continue;
        const r2 = abs(p.getBoundingClientRect());
        if (s.display !== "inline") {
          const i = insets(s);
          lim = [r2.y + i.t, r2.y + r2.height - i.b];
        } else if (paintsBox(s)) lim = [r2.y, r2.y + r2.height];
      }
      for (const k of node.children) {
        if (k._abs) continue;
        const a = node.absoluteBoundingBox, b = k.absoluteBoundingBox;
        let top = Math.min(a.y, b.y), bottom = Math.max(a.y + a.height, b.y + b.height);
        if (lim) {
          top = Math.min(a.y, Math.max(top, lim[0]));
          bottom = Math.max(a.y + a.height, Math.min(bottom, lim[1]));
        }
        if (top < a.y - 0.01 || bottom > a.y + a.height + 0.01) {
          node.absoluteBoundingBox = { x: a.x, y: top, width: a.width, height: bottom - top };
          stats.inlineGrown++;
        }
      }
    }
    if (!(L2 && autoLayout(node, cs))) node.children = node.children.map((c, i) => [c, i]).sort((a, b) => (a[0]._z || 0) - (b[0]._z || 0) || a[1] - b[1]).map((c) => c[0]);
    if (cs.display.includes("flex")) stats.flex++;
    if (cs.display.includes("grid")) stats.grid++;
    return node;
  }
  const bgUrls = /* @__PURE__ */ new Set();
  for (const e of document.querySelectorAll("*")) for (const which of [null, "::before", "::after"])
    for (const m of getComputedStyle(e, which).backgroundImage.matchAll(/url\("?(.*?)"?\)/g)) bgUrls.add(m[1]);
  await Promise.all([...bgUrls].map((u) => new Promise((res) => {
    const i = new Image();
    i.onload = () => {
      natural[u] = [i.naturalWidth, i.naturalHeight];
      res(0);
    };
    i.onerror = () => res(0);
    i.src = u;
  })));
  const root = { id: id(), name: "Desktop " + W, type: "FRAME", visible: true, absoluteBoundingBox: { x: 0, y: 0, width: W, height: H }, clipsContent: true, children: [], strokes: [], effects: [] };
  const hb = color(getComputedStyle(document.documentElement).backgroundColor), bb = color(getComputedStyle(document.body).backgroundColor);
  root.fills = [solid(hb && hb.a > 0 ? hb : bb && bb.a > 0 ? bb : { r: 1, g: 1, b: 1, a: 1 })];
  const body = element(document.body);
  if (body) root.children.push(body);
  if (L2 && body && body.layoutMode === "VERTICAL") {
    const bb2 = body.absoluteBoundingBox;
    Object.assign(root, {
      layoutMode: "VERTICAL",
      itemSpacing: 0,
      paddingTop: bb2.y,
      paddingRight: 0,
      paddingBottom: Math.max(0, H - bb2.y - bb2.height),
      paddingLeft: bb2.x,
      primaryAxisSizingMode: "AUTO",
      counterAxisSizingMode: "FIXED",
      primaryAxisAlignItems: "MIN",
      counterAxisAlignItems: "MIN"
    });
    if (near(bb2.width, W - bb2.x, 1)) body.layoutSizingHorizontal = "FILL";
  }
  const file = { name: document.title, document: { id: "0:0", name: "Document", type: "DOCUMENT", children: [{ id: "0:1", name: "Page 1", type: "CANVAS", backgroundColor: { r: 0.9, g: 0.9, b: 0.9, a: 1 }, children: [root] }] }, components: {}, componentSets: {}, styles: {}, schemaVersion: 0 };
  const strip = (n2) => {
    delete n2._z;
    delete n2._abs;
    delete n2._grow;
    (n2.children || []).forEach(strip);
  };
  strip(root);
  root.pluginData = { oskar: { viewport: String(opts && opts.viewport || W) } };
  const fontFaces = [], crossOriginSheets = [];
  const seenSheets = /* @__PURE__ */ new Set(), seenCrossOrigin = /* @__PURE__ */ new Set();
  const addCrossOrigin = (href) => {
    if (!href) return;
    let abs2 = href;
    try {
      abs2 = new URL(href, location.href).href;
    } catch {
    }
    if (!seenCrossOrigin.has(abs2)) {
      seenCrossOrigin.add(abs2);
      crossOriginSheets.push(abs2);
    }
  };
  const readSheet = (sheet, fallbackHref) => {
    if (!sheet || seenSheets.has(sheet)) return;
    seenSheets.add(sheet);
    const href = sheet.href || fallbackHref || "";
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
        const src = (st.getPropertyValue("src").match(/url\((['"]?)([^'")]+)\1\)/g) || []).map((u) => {
          const raw = u.replace(/^url\((['"]?)/, "").replace(/['"]?\)$/, "");
          if (raw.startsWith("data:")) return raw;
          try {
            return new URL(raw, base).href;
          } catch {
            return raw;
          }
        });
        fontFaces.push({
          family: st.getPropertyValue("font-family").replace(/^['"]|['"]$/g, ""),
          weight: st.getPropertyValue("font-weight") || "400",
          style: st.getPropertyValue("font-style") || "normal",
          stretch: st.getPropertyValue("font-stretch") || "normal",
          src: src.join(" "),
          sheet: base
        });
      } else if (r.type === CSSRule.IMPORT_RULE) {
        let resolved = r.styleSheet && r.styleSheet.href || "";
        if (!resolved && r.href) {
          try {
            resolved = new URL(r.href, base).href;
          } catch {
            resolved = r.href;
          }
        }
        if (r.styleSheet) readSheet(r.styleSheet, resolved);
        else addCrossOrigin(resolved);
      } else if (r.cssRules) {
        readRules(r.cssRules, r.styleSheet && r.styleSheet.href || sheetHref);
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
  return { file, stats, fonts, runFonts, images, svgs, shots, texts, fontFaces, crossOriginSheets, W, H };
}

// lib/canvas/font-match.ts
var STRETCH = {
  "ultra-condensed": 50,
  "extra-condensed": 62.5,
  condensed: 75,
  "semi-condensed": 87.5,
  normal: 100,
  "semi-expanded": 112.5,
  expanded: 125,
  "extra-expanded": 150,
  "ultra-expanded": 200
};
var num = (v, names, dflt) => {
  const parts = v.trim().split(/\s+/).map((p) => p in names ? names[p] : parseFloat(p));
  const a = Number.isFinite(parts[0]) ? parts[0] : dflt;
  const b = Number.isFinite(parts[1]) ? parts[1] : a;
  return [Math.min(a, b), Math.max(a, b)];
};
var weightRange = (w) => num(w || "400", { normal: 400, bold: 700 }, 400);
var stretchRange = (s) => num((s || "normal").replace(/%/g, ""), STRETCH, 100);
var styleOf = (s) => (s || "normal").split(/\s+/)[0];
var clean = (f) => f.trim().replace(/^['"]|['"]$/g, "").toLowerCase();
function weightRank(want, [lo, hi]) {
  if (want >= lo && want <= hi) return 0;
  const nearest = want < lo ? lo : hi;
  const below = nearest < want;
  if (want >= 400 && want <= 500) {
    if (!below && nearest <= 500) return nearest - want;
    if (below) return 1e3 + (want - nearest);
    return 2e3 + (nearest - want);
  }
  if (want < 400) return below ? want - nearest : 1e3 + (nearest - want);
  return below ? 1e3 + (want - nearest) : nearest - want;
}
function matchFace(req, faces) {
  const families = req.family.split(",").map(clean).filter(Boolean);
  const want = parseFloat(req.weight) || 400;
  const style = styleOf(req.style);
  const stretch = stretchRange(req.stretch.replace(/%/g, ""))[0];
  for (const fam of families) {
    const cands = faces.map((f, i) => ({ f, i })).filter(({ f }) => clean(f.family) === fam);
    if (!cands.length) continue;
    const sd = (f) => {
      const [lo, hi] = stretchRange(f.stretch);
      return stretch >= lo && stretch <= hi ? 0 : Math.min(Math.abs(stretch - lo), Math.abs(stretch - hi));
    };
    const best = Math.min(...cands.map((c) => sd(c.f)));
    let pool = cands.filter((c) => sd(c.f) === best);
    const order = style === "italic" ? ["italic", "oblique", "normal"] : style === "oblique" ? ["oblique", "italic", "normal"] : ["normal", "oblique", "italic"];
    for (const s of order) {
      const p = pool.filter((c) => styleOf(c.f.style) === s);
      if (p.length) {
        pool = p;
        break;
      }
    }
    const rank = Math.min(...pool.map((c) => weightRank(want, weightRange(c.f.weight))));
    pool = pool.filter((c) => weightRank(want, weightRange(c.f.weight)) === rank);
    const last = pool[pool.length - 1];
    return { family: fam, face: last.f };
  }
  return { family: families[0] || "", face: null };
}
function faceFiles(face) {
  const urls = face.src.split(/\s+/).filter(Boolean);
  const score = (u) => {
    if (/^data:(?:font\/(?:ttf|otf|sfnt)|application\/(?:x-font-ttf|font-sfnt))/i.test(u)) return 0;
    const cleanUrl = u.split(/[?#]/)[0].toLowerCase();
    if (/\.(ttf|otf|ttc|otc)$/.test(cleanUrl)) return 0;
    if (/\.woff2$/.test(cleanUrl)) return 1;
    if (/\.woff$/.test(cleanUrl)) return 2;
    return 3;
  };
  return [...urls].sort((a, b) => score(a) - score(b));
}
function parseCssImports(css, sheet) {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out = [];
  for (const m of stripped.matchAll(/@import\s+(?:url\(\s*(['"]?)([^'")]+)\1\s*\)|(['"])([^'"]+)\3)/gi)) {
    const raw = (m[2] || m[4] || "").trim();
    if (!raw || raw.startsWith("data:")) continue;
    try {
      const abs = new URL(raw, sheet).href;
      if (!out.includes(abs)) out.push(abs);
    } catch {
    }
  }
  return out;
}
function parseFontFaces(css, sheet) {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out = [];
  for (const m of stripped.matchAll(/@font-face\s*{([^}]*)}/gi)) {
    const body = m[1];
    const get = (k) => (body.match(new RegExp(`(?:^|[;\\s])${k}\\s*:\\s*([^;]+)`, "i")) || [])[1]?.trim() || "";
    const srcMatch = body.match(/(?:^|[;\s])src\s*:\s*([\s\S]*?)(?:;(?=\s*[a-z-]+\s*:)|;\s*$|$)/i);
    const srcVal = srcMatch ? srcMatch[1] : get("src");
    const src = [...srcVal.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi)].map((u) => {
      const raw = u[2].trim();
      if (raw.startsWith("data:")) return raw;
      try {
        return new URL(raw, sheet).href;
      } catch {
        return raw;
      }
    });
    out.push({
      family: get("font-family").replace(/^['"]|['"]$/g, ""),
      weight: get("font-weight") || "400",
      style: get("font-style") || "normal",
      stretch: get("font-stretch") || "normal",
      src: src.join(" "),
      sheet
    });
  }
  return out;
}

// lib/cli-paths.ts
var import_fs = require("fs");
var import_path = require("path");
var HOME = process.env.HOME || "";
var CANDIDATE_PATHS = {
  claude: [
    process.env.CLAUDE_BIN,
    "/opt/homebrew/bin/claude",
    "/usr/local/bin/claude",
    "/usr/bin/claude",
    "/snap/bin/claude",
    (0, import_path.join)(HOME, ".npm-global/bin/claude"),
    (0, import_path.join)(HOME, "node_modules/.bin/claude"),
    "claude"
  ],
  gemini: [
    process.env.GEMINI_BIN,
    "/opt/homebrew/bin/gemini",
    "/usr/local/bin/gemini",
    "/usr/bin/gemini",
    "/snap/bin/gemini",
    (0, import_path.join)(HOME, ".npm-global/bin/gemini"),
    "gemini"
  ],
  // Antigravity CLI — the Gemini brain's runtime (Ralph 2026-10-26: ~/.local/bin/agy, signed in there).
  agy: [
    process.env.AGY_BIN,
    (0, import_path.join)(HOME, ".local/bin/agy"),
    "/Applications/Gemini.app/Contents/Helpers/agy",
    "agy"
  ],
  // NOTE: the chromium resolver is defined here and READY, but the two Chromium
  // launchers (lib/thumbnail-generator.ts, app/api/mcp/screenshot/route.ts) are
  // deliberately NOT yet wired to it — that is WP-128 (split from WP-40).
  chromium: [
    process.env.CHROMIUM_BIN,
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/opt/homebrew/bin/chromium",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
    "/snap/bin/chromium",
    "chromium"
  ]
};
function findBinary(name) {
  for (const p of CANDIDATE_PATHS[name]) {
    if (!p) continue;
    if (p === name || (0, import_fs.existsSync)(p)) return p;
  }
  return name;
}

// lib/canvas/stamp.ts
var import_node_crypto = require("node:crypto");
var import_node_fs = require("node:fs");
var import_node_path = require("node:path");
var REF = /(?:\bsrc|\bhref|\bposter)\s*=\s*["']([^"'#?]+)[^"']*["']|url\(\s*["']?([^"')#?]+)[^"')]*["']?\s*\)/gi;
function references(text, fromDir, publicRoot) {
  const out = [];
  for (const m of text.matchAll(REF)) {
    const ref = (m[1] || m[2] || "").trim();
    if (!ref || /^(https?:|data:|mailto:|tel:|javascript:|\/\/)/i.test(ref) || /\.html?$/i.test(ref)) continue;
    let path;
    try {
      path = ref.startsWith("/") ? (0, import_node_path.join)(publicRoot, decodeURIComponent(ref)) : (0, import_node_path.resolve)(fromDir, decodeURIComponent(ref));
    } catch {
      continue;
    }
    if (path.startsWith(publicRoot + "/") && (0, import_node_fs.existsSync)(path) && (0, import_node_fs.statSync)(path).isFile()) out.push(path);
  }
  return out;
}
function pageStamp(pageFile, publicRoot) {
  const h = (0, import_node_crypto.createHash)("sha256");
  const seen = /* @__PURE__ */ new Set();
  const add = (path, depth) => {
    if (seen.has(path)) return;
    seen.add(path);
    const bytes = (0, import_node_fs.readFileSync)(path);
    h.update(path.slice(publicRoot.length)).update("\0").update(bytes);
    if (depth < 2 && /\.(html?|css)$/i.test(path)) for (const r of references(bytes.toString("utf8"), (0, import_node_path.dirname)(path), publicRoot)) add(r, depth + 1);
  };
  add(pageFile, 0);
  const engine = (0, import_node_path.join)(publicRoot, "__figcraft__", "VERSION");
  h.update("engine\0").update((0, import_node_fs.existsSync)(engine) ? (0, import_node_fs.readFileSync)(engine) : "none");
  return h.digest("hex").slice(0, 16);
}

// lib/canvas/copy.ts
var import_node_zlib = require("node:zlib");
function zipEntry(zip, name) {
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65557); i--) {
    if (zip.readUInt32LE(i) === 101010256) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const count = zip.readUInt16LE(eocd + 10);
  let p = zip.readUInt32LE(eocd + 16);
  for (let i = 0; i < count && zip.readUInt32LE(p) === 33639248; i++) {
    const method = zip.readUInt16LE(p + 10), size = zip.readUInt32LE(p + 20);
    const nameLen = zip.readUInt16LE(p + 28), extraLen = zip.readUInt16LE(p + 30), commentLen = zip.readUInt16LE(p + 32);
    const local = zip.readUInt32LE(p + 42);
    if (zip.toString("utf8", p + 46, p + 46 + nameLen) === name) {
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const data = zip.subarray(start, start + size);
      return method === 0 ? Buffer.from(data) : method === 8 ? (0, import_node_zlib.inflateRawSync)(data) : null;
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}
function parseCopy(zip, label = "working copy") {
  const json = zipEntry(zip, "document.json");
  if (!json) throw new Error(`${label}: no document.json`);
  return JSON.parse(json.toString("utf8"));
}
function offset(n) {
  return n.transform ? [n.transform[4] || 0, n.transform[5] || 0] : [0, 0];
}
function sections(doc, frame) {
  const kids = (n) => (n.children || []).map((id) => doc.nodes[String(id)]).filter(Boolean);
  const body = kids(frame).find((k) => (k.height || 0) > 40);
  if (!body) return [];
  const [bx, by] = offset(body);
  return kids(body).filter((k) => (k.height || 0) >= 24 && k.visible !== false).map((k) => {
    const [x, y] = offset(k);
    return { node: k, x: bx + x, y: by + y, width: k.width || 0, height: k.height || 0 };
  });
}
function topFrames(doc, sitePage) {
  const framesOf = (pageId) => (doc.nodes[String(pageId)]?.children || []).map((id) => doc.nodes[String(id)]).filter(Boolean);
  if (sitePage) {
    for (const pid of doc.pages) {
      const frames = framesOf(pid);
      if (frames.some((f) => f.plugin_data?.["oskar.page"] === sitePage)) return frames;
    }
    return [];
  }
  return framesOf(doc.pages[0]);
}

// scripts/canvas-worker-entry.ts
var import_sharp = __toESM(require("sharp"));
var SYSTEM_FONT_DIRS = ["/System/Library/Fonts", "/System/Library/Fonts/Supplemental", "/Library/Fonts", (0, import_node_path2.join)((0, import_node_os.homedir)(), "Library/Fonts"), "/usr/share/fonts", (0, import_node_path2.join)((0, import_node_os.homedir)(), ".fonts")];
var STYLE_WORDS = /^(regular|roman|normal|bold|italic|oblique|ital|light|extralight|ultralight|hairline|medium|semibold|demibold|extrabold|ultrabold|black|heavy|thin|condensed|compressed|narrow|wide|expanded|extended|book|mt|std|pro|display|text|variablefont|variable|vf|slnt|wght|opsz|wdth)*$/;
var SYSTEM_FONT_ALIASES = {
  "applesystem": ["/System/Library/Fonts/SFNS.ttf", "/System/Library/Fonts/SFNSItalic.ttf"],
  "blinkmacsystemfont": ["/System/Library/Fonts/SFNS.ttf", "/System/Library/Fonts/SFNSItalic.ttf"],
  "systemui": ["/System/Library/Fonts/SFNS.ttf", "/System/Library/Fonts/SFNSItalic.ttf"],
  "uisansserif": ["/System/Library/Fonts/SFNS.ttf", "/System/Library/Fonts/SFNSItalic.ttf"],
  "sfns": ["/System/Library/Fonts/SFNS.ttf", "/System/Library/Fonts/SFNSItalic.ttf"],
  "sfnstext": ["/System/Library/Fonts/SFNS.ttf", "/System/Library/Fonts/SFNSItalic.ttf"],
  "sfnsdisplay": ["/System/Library/Fonts/SFNS.ttf", "/System/Library/Fonts/SFNSItalic.ttf"],
  "sfpro": ["/System/Library/Fonts/SFNS.ttf", "/System/Library/Fonts/SFNSItalic.ttf"],
  "sfprotext": ["/System/Library/Fonts/SFNS.ttf", "/System/Library/Fonts/SFNSItalic.ttf"],
  "sfprodisplay": ["/System/Library/Fonts/SFNS.ttf", "/System/Library/Fonts/SFNSItalic.ttf"],
  "applesystemuifont": ["/System/Library/Fonts/SFNS.ttf", "/System/Library/Fonts/SFNSItalic.ttf"],
  "systemfont": ["/System/Library/Fonts/SFNS.ttf", "/System/Library/Fonts/SFNSItalic.ttf"],
  "sfnsmono": ["/System/Library/Fonts/SFNSMono.ttf", "/System/Library/Fonts/SFNSMonoItalic.ttf", "/System/Library/Fonts/Menlo.ttc"],
  "sfmono": ["/System/Library/Fonts/SFNSMono.ttf", "/System/Library/Fonts/SFNSMonoItalic.ttf", "/System/Library/Fonts/Menlo.ttc"],
  "applesystemuifontmonospaced": ["/System/Library/Fonts/SFNSMono.ttf", "/System/Library/Fonts/SFNSMonoItalic.ttf", "/System/Library/Fonts/Menlo.ttc"],
  "uimonospace": ["/System/Library/Fonts/SFNSMono.ttf", "/System/Library/Fonts/SFNSMonoItalic.ttf", "/System/Library/Fonts/Menlo.ttc"],
  "sfnsrounded": ["/System/Library/Fonts/SFNSRounded.ttf"],
  "uirounded": ["/System/Library/Fonts/SFNSRounded.ttf"],
  "uiserif": ["/System/Library/Fonts/NewYork.ttf", "/System/Library/Fonts/NewYorkItalic.ttf", "/System/Library/Fonts/Times.ttc"],
  "newyork": ["/System/Library/Fonts/NewYork.ttf", "/System/Library/Fonts/NewYorkItalic.ttf"],
  "sansserif": ["/System/Library/Fonts/HelveticaNeue.ttc", "/System/Library/Fonts/Helvetica.ttc", "/System/Library/Fonts/Supplemental/Arial.ttf"],
  "serif": ["/System/Library/Fonts/Times.ttc", "/System/Library/Fonts/Supplemental/Georgia.ttf"],
  "monospace": ["/System/Library/Fonts/Menlo.ttc", "/System/Library/Fonts/SFNSMono.ttf"]
};
var walkTree = (n, f) => {
  f(n);
  for (const c of n.children || []) walkTree(c, f);
};
function systemFontFiles(family) {
  const want = family.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!want) return [];
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  const push = (p) => {
    if (!seen.has(p) && (0, import_node_fs2.existsSync)(p)) {
      seen.add(p);
      out.push(p);
    }
  };
  const aliased = SYSTEM_FONT_ALIASES[want];
  if (aliased) {
    for (const p of aliased) push(p);
    if (out.length) return out;
  }
  for (const dir of SYSTEM_FONT_DIRS) {
    let names = [];
    try {
      names = (0, import_node_fs2.readdirSync)(dir);
    } catch {
      continue;
    }
    for (const f of names) {
      if (!/\.(ttf|otf|ttc|otc)$/i.test(f)) continue;
      const n = (0, import_node_path2.basename)(f, (0, import_node_path2.extname)(f)).toLowerCase().replace(/[^a-z0-9]/g, "");
      if (n === want || n.startsWith(want) && STYLE_WORDS.test(n.slice(want.length))) push((0, import_node_path2.join)(dir, f));
    }
  }
  return out;
}
function faceSource(url, pageUrl, publicRoot) {
  if (url.startsWith("data:")) {
    if (/^data:(?:font\/(?:ttf|otf|sfnt)|application\/(?:x-font-ttf|font-sfnt|octet-stream))/i.test(url)) return { url };
    return { missing: "embedded non-TTF/OTF data URI" };
  }
  const u = new URL(url);
  const ext = (0, import_node_path2.extname)(u.pathname).toLowerCase();
  const sameOrigin = u.origin === new URL(pageUrl).origin;
  if (sameOrigin) {
    const onDisk = (0, import_node_path2.join)(publicRoot, decodeURIComponent(u.pathname));
    if (!onDisk.startsWith(publicRoot + "/")) return { missing: "outside public/" };
    if (ext === ".ttf" || ext === ".otf" || ext === ".ttc" || ext === ".otc") return (0, import_node_fs2.existsSync)(onDisk) ? { path: onDisk } : { missing: "not on disk" };
    for (const twin of [".otf", ".ttf"]) {
      const p = onDisk.slice(0, -ext.length) + twin;
      if ((0, import_node_fs2.existsSync)(p)) return { path: p };
    }
    return { missing: `only ${ext.slice(1)} (no OTF/TTF twin beside it)` };
  }
  if (ext === ".ttf" || ext === ".otf" || ext === ".ttc" || ext === ".otc") return { url };
  return { missing: `only ${ext.slice(1) || "an unknown format"} from ${u.host}` };
}
function sizeSvg(svg, w, h) {
  return svg.replace(/<svg\b[^>]*>/i, (tag) => {
    const attr = (n) => tag.match(new RegExp(`\\s${n}\\s*=\\s*["']([^"']*)["']`, "i"))?.[1];
    let t = tag;
    if (!attr("viewBox")) {
      const ow = parseFloat(attr("width") || ""), oh = parseFloat(attr("height") || "");
      if (ow && oh) t = t.replace(/<svg\b/i, `<svg viewBox="0 0 ${ow} ${oh}"`);
    }
    t = t.replace(/\s(width|height)\s*=\s*["'][^"']*["']/gi, "");
    return t.replace(/<svg\b/i, `<svg width="${w}" height="${h}"`);
  });
}
async function fetchBytes(url) {
  if (url.startsWith("data:")) return Buffer.from(url.slice(url.indexOf(",") + 1), url.includes(";base64") ? "base64" : "utf8");
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`${r.status} ${url}`);
      return Buffer.from(await r.arrayBuffer());
    } catch (e) {
      if (i === 2) throw e;
      await new Promise((res) => setTimeout(res, 1e3 * (i + 1) * 2));
    }
  }
}
async function cachedFont(source, read2, dir, family, weight) {
  let h = 5381;
  for (const c of source) h = (h << 5) + h + c.charCodeAt(0) >>> 0;
  const ext = source.startsWith("data:") ? /otf/i.test(source.slice(0, 40)) ? ".otf" : ".ttf" : (0, import_node_path2.extname)(source.startsWith("/") ? source : new URL(source).pathname).toLowerCase() || ".ttf";
  const p = (0, import_node_path2.join)(dir, `${family.split(",")[0].replace(/['"]/g, "").trim().replace(/[^A-Za-z0-9]+/g, "-")}-${h.toString(16)}${ext}`);
  if (!(0, import_node_fs2.existsSync)(p)) {
    (0, import_node_fs2.mkdirSync)(dir, { recursive: true });
    const tmp = p + ".tmp-" + process.pid;
    (0, import_node_fs2.writeFileSync)(tmp, await read2());
    (0, import_node_fs2.renameSync)(tmp, p);
  }
  return p;
}
async function reveal(page) {
  await page.evaluate(async () => {
    const h = document.documentElement.scrollHeight;
    for (let y = 0; y < h; y += 500) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 120));
    }
    window.scrollTo(0, 0);
    await document.fonts.ready;
    await new Promise((r) => setTimeout(r, 1500));
  });
}
async function platformFonts(page, selectors) {
  const cdp = await page.createCDPSession();
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const { root } = await cdp.send("DOM.getDocument", { depth: 0 });
  const out = /* @__PURE__ */ new Map();
  for (const [key, selector] of selectors) {
    try {
      const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector });
      if (!nodeId) continue;
      let ask = nodeId;
      const { object } = await cdp.send("DOM.resolveNode", { nodeId });
      const own = await cdp.send("Runtime.callFunctionOn", { objectId: object.objectId, functionDeclaration: "function () { for (const c of this.childNodes) if (c.nodeType === 3 && c.textContent.trim()) return c; return null }" });
      if (own.result.objectId) ask = (await cdp.send("DOM.requestNode", { objectId: own.result.objectId })).nodeId || nodeId;
      const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId: ask });
      const top = [...fonts].sort((a, b) => b.glyphCount - a.glyphCount)[0];
      if (top) out.set(key, { family: top.familyName, postscript: top.postScriptName, custom: top.isCustomFont });
    } catch {
    }
  }
  await cdp.detach();
  return out;
}
function variablesHash(tokens) {
  return (0, import_node_crypto2.createHash)("sha256").update(tokens).digest("hex").slice(0, 16);
}
var frameName = (w) => (w >= 1024 ? "Desktop" : w >= 600 ? "Tablet" : "Mobile") + " " + w;
function selectorOf(doc, id) {
  for (let n = doc.nodes[String(id)]; n; n = n.parent !== void 0 ? doc.nodes[String(n.parent)] : null) {
    const s = n.plugin_data?.["oskar.selector"];
    if (s) return s;
  }
  return null;
}
function atomicWriteBytes(target, bytes) {
  (0, import_node_fs2.mkdirSync)((0, import_node_path2.dirname)(target), { recursive: true });
  const tmp = `${target}.tmp-${process.pid}-${Date.now()}`;
  (0, import_node_fs2.writeFileSync)(tmp, bytes);
  (0, import_node_fs2.renameSync)(tmp, target);
}
function resolveSelectorIds(doc, selector) {
  const exact = [];
  const fuzzy = [];
  const lower = selector.toLowerCase();
  for (const n of Object.values(doc.nodes)) {
    const s = n.plugin_data?.["oskar.selector"];
    if (s === selector) exact.push(n.id);
    else if (s && s.toLowerCase().includes(lower)) fuzzy.push(n.id);
  }
  return exact.length ? exact : fuzzy;
}
async function read(job, design) {
  const t0 = Date.now();
  const bytes = (0, import_node_fs2.readFileSync)(job.copy);
  const doc = parseCopy(bytes);
  const fontDir = (0, import_node_path2.join)((0, import_node_path2.dirname)(job.copy), "fonts");
  if ((0, import_node_fs2.existsSync)(fontDir)) {
    for (const f of (0, import_node_fs2.readdirSync)(fontDir)) if (/\.(ttf|otf|ttc|otc)$/i.test(f)) design.load_font(new Uint8Array((0, import_node_fs2.readFileSync)((0, import_node_path2.join)(fontDir, f))));
  }
  const h = design.open(new Uint8Array(bytes));
  let out;
  try {
    if (job.mode === "audit") out = JSON.parse(design.audit(h));
    else if (job.mode === "inspect_assets") {
      const assets = JSON.parse(design.inspect_assets(h));
      const anchors = JSON.parse(design.anchors(h));
      out = {
        ...assets,
        anchorCount: anchors.length,
        anchors: anchors.slice(0, 120).map((a) => ({ id: a.id, name: a.name, type: a.type, selector: a.oskar?.selector, tag: a.oskar?.tag })),
        ms: Date.now() - t0
      };
    } else if (job.mode === "edit") {
      const dsCopy = (0, import_node_path2.join)(job.sessionDir, "figma", "design-system.figcraft");
      if ((0, import_node_fs2.existsSync)(dsCopy) && dsCopy !== job.copy && typeof design.register_library === "function") {
        try {
          design.register_library(h, "session://design-system.figcraft", new Uint8Array((0, import_node_fs2.readFileSync)(dsCopy)));
        } catch {
        }
      }
      const prepared = job.commands.map((step) => {
        const params = { ...step.params || {} };
        if (typeof params.selector === "string" && params.selector.trim()) {
          const matched = resolveSelectorIds(doc, params.selector.trim());
          if (!matched.length) throw new Error(`No canvas layer matches selector "${params.selector}"`);
          delete params.selector;
          if (step.command === "image.place") {
            if (params.target == null) params.target = matched[0];
          } else if (params.id == null && params.ids == null) {
            params.ids = matched;
          }
        }
        if (typeof params.imageFile === "string" && params.imageFile.trim()) {
          const rel = params.imageFile.trim().replace(/^\/+/, "");
          const fullImg = (0, import_node_path2.join)(job.sessionDir, rel);
          if (!fullImg.startsWith(job.sessionDir + "/") || !(0, import_node_fs2.existsSync)(fullImg)) {
            throw new Error(`Session image not found: ${params.imageFile}`);
          }
          params.data = (0, import_node_fs2.readFileSync)(fullImg).toString("base64");
          if (!params.name && step.command === "image.place") params.name = (0, import_node_path2.basename)(fullImg);
          delete params.imageFile;
        }
        return { command: step.command, params };
      });
      const batchRes = JSON.parse(design.edit_batch(h, JSON.stringify(prepared)));
      let libraryPublished = void 0;
      if (job.publishLibrary && typeof design.publish_library === "function") {
        libraryPublished = JSON.parse(design.publish_library(h, job.libraryDescription || void 0));
      }
      const savedBytes = design.save(h);
      atomicWriteBytes(job.copy, savedBytes);
      out = { ...batchRes, libraryPublished, bytes: savedBytes.length, ms: Date.now() - t0 };
    } else if (job.mode === "place_image") {
      let target = job.target;
      if (target == null && job.selector) {
        const matched = resolveSelectorIds(doc, job.selector);
        if (!matched.length) throw new Error(`No canvas layer matches selector "${job.selector}"`);
        target = matched[0];
      }
      const imgBytes = (0, import_node_fs2.readFileSync)(job.imagePath);
      const res = JSON.parse(
        design.place_image(
          h,
          new Uint8Array(imgBytes),
          job.imageName,
          JSON.stringify({
            target,
            mode: job.modeFit || "fill",
            x: job.x,
            y: job.y,
            width: job.width,
            height: job.height,
            replace: job.replace !== false
          })
        )
      );
      const savedBytes = design.save(h);
      atomicWriteBytes(job.copy, savedBytes);
      out = { ...res, image: job.imageName, bytes: savedBytes.length, ms: Date.now() - t0 };
    } else if (job.mode === "library_sync") {
      let syncRes;
      if (job.subaction === "publish") {
        syncRes = JSON.parse(design.publish_library(h, job.description || void 0));
      } else if (job.subaction === "link") {
        if (!job.libraryCopy || !(0, import_node_fs2.existsSync)(job.libraryCopy)) throw new Error("Library .figcraft file not found");
        const libBytes = (0, import_node_fs2.readFileSync)(job.libraryCopy);
        syncRes = JSON.parse(design.add_library(h, job.libraryPath || `session://${(0, import_node_path2.basename)(job.libraryCopy)}`, new Uint8Array(libBytes)));
      } else {
        if (job.libraryCopy && (0, import_node_fs2.existsSync)(job.libraryCopy)) {
          const libBytes = (0, import_node_fs2.readFileSync)(job.libraryCopy);
          design.register_library(h, job.libraryPath || `session://${(0, import_node_path2.basename)(job.libraryCopy)}`, new Uint8Array(libBytes));
        }
        syncRes = JSON.parse(design.accept_library_updates(h));
      }
      const savedBytes = design.save(h);
      atomicWriteBytes(job.copy, savedBytes);
      out = { action: job.subaction, result: syncRes, bytes: savedBytes.length, ms: Date.now() - t0 };
    } else if (job.mode === "context") {
      const ids = new Set(job.ids || []);
      for (const sel of job.selectors || []) for (const n of Object.values(doc.nodes)) if (n.plugin_data?.["oskar.selector"] === sel) ids.add(n.id);
      if (!ids.size) for (const f of topFrames(doc)) ids.add(f.id);
      out = JSON.parse(design.context(h, JSON.stringify([...ids])));
    } else {
      let executablePath = findBinary("chromium");
      if (!(0, import_node_fs2.existsSync)(executablePath)) executablePath = await import_puppeteer.default.executablePath();
      const browser = await import_puppeteer.default.launch({ headless: true, executablePath, args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"] });
      const frames = [];
      try {
        for (const frame of topFrames(doc)) {
          const edits = JSON.parse(design.changes(h, BigInt(frame.id)));
          if (!((edits.added || 0) + (edits.modified || 0) + (edits.removed || 0))) continue;
          const width = Number(frame.plugin_data?.["oskar.viewport"]) || 1440;
          const page = await browser.newPage();
          await page.setViewport({ width, height: 900, deviceScaleFactor: 1 });
          await page.goto(job.url, { waitUntil: "networkidle2", timeout: 6e4 });
          await reveal(page);
          const shot = Buffer.from(await page.screenshot({ fullPage: true }));
          const meta = await (0, import_sharp.default)(shot).metadata();
          const newDifferences = [];
          const secs = sections(doc, frame);
          for (const s of secs) {
            const left = Math.max(0, Math.round(s.x)), top = Math.max(0, Math.round(s.y));
            const w = Math.min(Math.round(s.width), (meta.width || 0) - left), hh = Math.min(Math.round(s.height), (meta.height || 0) - top);
            if (w < 1 || hh < 1) continue;
            const crop = await (0, import_sharp.default)(shot).extract({ left, top, width: w, height: hh }).png().toBuffer();
            const now = JSON.parse(design.compare(h, BigInt(s.node.id), new Uint8Array(crop), 1)).differences || [];
            const base = JSON.parse(s.node.plugin_data?.["oskar.baseline"] || "[]");
            for (const d of now) {
              const was = base.find((b) => b.id === d.id && b.kind === d.kind);
              if (was && !((d.percent ?? 0) - (was.percent ?? 0) > 10)) continue;
              newDifferences.push({ section: s.node.name, id: d.id, kind: d.kind, percent: d.percent ?? null, selector: selectorOf(doc, d.id) });
            }
          }
          const texts = Object.values(doc.nodes).filter((n) => n.type === "text" && n.plugin_data?.["oskar.selector"] && n.characters && isIn(doc, n.id, frame.id));
          const pageTexts = await page.evaluate((sels) => Object.fromEntries(sels.map((s) => [s, (document.querySelector(s)?.innerText || "").replace(/\s+/g, " ").trim()])), [...new Set(texts.map((n) => n.plugin_data["oskar.selector"]))]);
          const textMismatches = [];
          for (const n of texts) {
            const sel = n.plugin_data["oskar.selector"], canvas = String(n.characters).replace(/\s+/g, " ").trim();
            if (canvas && !(pageTexts[sel] || "").toLowerCase().includes(canvas.toLowerCase())) textMismatches.push({ selector: sel, canvas, page: (pageTexts[sel] || "").slice(0, 200) });
          }
          frames.push({ name: frame.name, width, sections: secs.length, newDifferences, textMismatches });
          await page.close();
        }
      } finally {
        await browser.close().catch(() => {
        });
      }
      out = { clean: frames.every((f) => !f.newDifferences.length && !f.textMismatches.length), frames, ms: Date.now() - t0 };
    }
  } finally {
    design.close(h);
  }
  (0, import_node_fs2.writeFileSync)(job.resultPath, JSON.stringify(out));
}
function isIn(doc, id, frameId) {
  for (let n = doc.nodes[String(id)]; n; n = n.parent !== void 0 ? doc.nodes[String(n.parent)] : null) if (n.id === frameId) return true;
  return false;
}
async function main() {
  const arg = process.argv[2];
  if (!arg) {
    process.stderr.write("canvas-worker: missing payload arg\n");
    process.exit(2);
  }
  const payload = JSON.parse(arg);
  const design = (0, import_node_module.createRequire)((0, import_node_path2.join)(process.cwd(), "package.json"))("./scripts/craft/craft_design.js");
  if ("mode" in payload) return read(payload, design);
  const job = payload;
  const t0 = Date.now();
  let executablePath = findBinary("chromium");
  if (!(0, import_node_fs2.existsSync)(executablePath)) executablePath = await import_puppeteer.default.executablePath();
  const browser = await import_puppeteer.default.launch({
    headless: true,
    executablePath,
    env: { ...process.env, LD_LIBRARY_PATH: [(0, import_node_path2.join)((0, import_node_os.homedir)(), "lib"), process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") },
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--no-first-run", "--no-default-browser-check"]
  });
  const roots = [];
  const shots = [];
  const pageJobs = job.pages?.length ? job.pages : [{ url: job.url, page: "", pageFile: job.pageFile }];
  const multi = !!job.pages?.length;
  if (!job.url) job.url = pageJobs[0].url;
  const walked = [];
  const images = {};
  const widths = [];
  const faces = [];
  const sheetsRead = /* @__PURE__ */ new Set();
  const keyInfo = /* @__PURE__ */ new Map();
  const chrome = /* @__PURE__ */ new Map();
  let title = "Vibe";
  try {
    for (const [pi, pj] of pageJobs.entries()) {
      const entry = { page: pj.page, pageFile: pj.pageFile, title: "", roots: [], shots: [] };
      walked.push(entry);
      for (const [i, width] of job.widths.entries()) {
        const page = await browser.newPage();
        await page.setViewport({ width, height: 900, deviceScaleFactor: 1 });
        await page.goto(pj.url, { waitUntil: "networkidle2", timeout: 6e4 });
        await reveal(page);
        const res = await page.evaluate(walkPage, { level: 2, viewport: width });
        title = res.file.name || title;
        entry.title = res.file.name || entry.title;
        const root = res.file.document.children[0].children[0];
        const shot = Buffer.from(await page.screenshot({ fullPage: true }));
        shots.push(shot);
        entry.shots.push(shot);
        if (job.shotsDir) {
          (0, import_node_fs2.mkdirSync)(job.shotsDir, { recursive: true });
          (0, import_node_fs2.writeFileSync)((0, import_node_path2.join)(job.shotsDir, `${multi ? `p${pi}-` : ""}w${width}.png`), shot);
        }
        const prefix = `${pi * job.widths.length + i + 1}:`;
        const shotKey = (k) => `${multi ? `p${pi}-` : ""}w${width}-${k}`;
        const svgBox = /* @__PURE__ */ new Map();
        walkTree(root, (n) => {
          if (typeof n.id === "string") n.id = prefix + n.id.slice(n.id.indexOf(":") + 1);
          for (const f of n.fills || []) if (f.imageRef && res.shots.includes(f.imageRef)) f.imageRef = shotKey(f.imageRef);
          const o = n.pluginData?.oskar;
          if (o?.svg) {
            o.svg = shotKey(o.svg);
            svgBox.set(o.svg, n.absoluteBoundingBox);
          }
        });
        let got = 0, failed = 0;
        for (const [k, src] of Object.entries(res.images)) {
          if (images[k]) {
            got++;
            continue;
          }
          try {
            images[k] = new Uint8Array(await fetchBytes(new URL(src, pj.url).href));
            got++;
          } catch {
            failed++;
          }
        }
        for (const [k, s] of Object.entries(res.svgs)) {
          try {
            const box = svgBox.get(shotKey(k));
            const text = s.markup ?? sizeSvg((await fetchBytes(new URL(s.src, pj.url).href)).toString("utf8"), box.width, box.height);
            images[shotKey(k)] = new Uint8Array(Buffer.from(text, "utf8"));
            got++;
          } catch {
            failed++;
          }
        }
        for (const k of res.shots) {
          try {
            const h2 = await page.$(`[data-fcw="${k}"]`);
            images[shotKey(k)] = new Uint8Array(await h2.screenshot());
            got++;
          } catch {
            failed++;
          }
        }
        const fresh = /* @__PURE__ */ new Map();
        walkTree(root, (n) => {
          const o = n.pluginData?.oskar;
          if (n.type !== "TEXT" || !o?.font || keyInfo.has(o.font)) return;
          keyInfo.set(o.font, { selector: o.selector, family: n.style.fontFamily, weight: n.style.fontWeight, italic: !!n.style.italic });
          fresh.set(o.font, o.selector);
        });
        for (const [k, v] of Object.entries(res.runFonts || {})) {
          if (keyInfo.has(k)) continue;
          keyInfo.set(k, v);
          fresh.set(k, v.selector);
        }
        for (const [k, v] of await platformFonts(page, fresh)) chrome.set(k, v);
        for (const f of res.fontFaces) faces.push(f);
        const sheetQueue = res.crossOriginSheets.map((href) => ({ href, depth: 0 }));
        while (sheetQueue.length) {
          const { href, depth } = sheetQueue.shift();
          if (!href || sheetsRead.has(href) || depth > 4) continue;
          sheetsRead.add(href);
          try {
            const cssText = await (await fetch(href, { headers: { "user-agent": "node" } })).text();
            faces.push(...parseFontFaces(cssText, href));
            for (const nested of parseCssImports(cssText, href)) {
              if (!sheetsRead.has(nested)) sheetQueue.push({ href: nested, depth: depth + 1 });
            }
          } catch {
          }
        }
        root.name = frameName(width);
        widths.push({ width, height: res.H, frameName: multi ? `${pj.page} \xB7 ${root.name}` : root.name, stats: res.stats, images: { got, failed } });
        roots.push(root);
        entry.roots.push(root);
        await page.close();
      }
    }
  } finally {
    await browser.close().catch(() => {
    });
  }
  const loaded = /* @__PURE__ */ new Map();
  const load = async (file2, read2) => {
    if (!loaded.has(file2)) loaded.set(file2, JSON.parse(design.load_font(new Uint8Array(await read2()))));
    return loaded.get(file2);
  };
  const tryLoadSystemFamily = async (famName, weight) => {
    let lastFile = null;
    let lastSource = null;
    let lastFamilies = [];
    for (const p of systemFontFiles(famName)) {
      const fams = await load(p, () => (0, import_node_fs2.readFileSync)(p));
      if (!fams.length) continue;
      lastFile = await cachedFont(p, () => (0, import_node_fs2.readFileSync)(p), (0, import_node_path2.join)((0, import_node_path2.dirname)(job.out), "fonts"), famName, weight);
      lastSource = p;
      lastFamilies = fams;
    }
    return lastFile && lastSource ? { file: lastFile, source: lastSource, families: lastFamilies } : null;
  };
  const families = /* @__PURE__ */ new Map();
  const familyName = (s) => s.trim().replace(/^['"]|['"]$/g, "").toLowerCase();
  const loadFamily = async (cssFamily) => {
    const name = familyName(cssFamily);
    if (families.has(name)) return;
    const tally = { faces: 0, loaded: 0 };
    families.set(name, tally);
    const done = /* @__PURE__ */ new Set();
    for (const face of faces) {
      if (familyName(face.family) !== name || done.has(face.src)) continue;
      done.add(face.src);
      tally.faces++;
      for (const url of faceFiles(face)) {
        const src = faceSource(url, job.url, job.publicRoot);
        const from = src.path || src.url;
        if (!from) continue;
        try {
          const p = await cachedFont(from, () => src.path ? (0, import_node_fs2.readFileSync)(src.path) : fetchBytes(src.url), (0, import_node_path2.join)((0, import_node_path2.dirname)(job.out), "fonts"), cssFamily, face.weight);
          await load(p, () => (0, import_node_fs2.readFileSync)(p));
          tally.loaded++;
          break;
        } catch {
        }
      }
    }
  };
  const styleLabelFor = (weightStr, styleStr) => {
    const w = parseInt(weightStr, 10) || 400;
    const italic = /italic|oblique/i.test(styleStr);
    const base = w >= 850 ? "Black" : w >= 750 ? "ExtraBold" : w >= 650 ? "Bold" : w >= 550 ? "SemiBold" : w >= 450 ? "Medium" : w <= 150 ? "Thin" : w <= 250 ? "ExtraLight" : w <= 350 ? "Light" : "Regular";
    return italic ? base === "Regular" ? "Italic" : `${base} Italic` : base;
  };
  const fonts = [];
  for (const [key, info] of keyInfo) {
    const [family, weight, style, stretch] = key.split("|");
    const seen = chrome.get(key);
    const f = { key, file: null, postscript: seen?.postscript || null, face: null };
    let loadedFamilies = [];
    try {
      const stackFamilies = family.split(",").map((s) => s.trim().replace(/^['"]|['"]$/g, "")).filter(Boolean);
      const trySystemStack = async (extraFirst) => {
        const candidates = extraFirst ? [extraFirst, ...stackFamilies] : stackFamilies;
        for (const cand of candidates) {
          const hit = await tryLoadSystemFamily(cand, weight);
          if (hit) {
            f.file = hit.file;
            f.source = hit.source;
            loadedFamilies = hit.families;
            delete f.missing;
            return true;
          }
        }
        return false;
      };
      if (seen && !seen.custom) {
        if (!await trySystemStack(seen.family)) {
          f.missing = `installed font "${seen.family}" not on this computer`;
        }
      } else {
        const { face } = matchFace({ family, weight, style, stretch }, faces);
        const urls = face ? faceFiles(face) : [];
        if (!urls.length) {
          f.missing = "no @font-face for it";
        } else {
          let lastMissing = "no @font-face for it";
          for (const url of urls) {
            const src = faceSource(url, job.url, job.publicRoot);
            const from = src.path || src.url;
            if (from) {
              const p = await cachedFont(from, () => src.path ? (0, import_node_fs2.readFileSync)(src.path) : fetchBytes(src.url), (0, import_node_path2.join)((0, import_node_path2.dirname)(job.out), "fonts"), family, weight);
              loadedFamilies = await load(p, () => (0, import_node_fs2.readFileSync)(p));
              f.file = p;
              f.source = src.path ? src.path.replace(job.publicRoot, "") : src.url;
              delete f.missing;
              break;
            } else if (src.missing) {
              lastMissing = src.missing;
            }
          }
          if (!f.file) f.missing = lastMissing;
          if (face) await loadFamily(face.family);
        }
        if (!f.file) {
          await trySystemStack(seen?.family || info.family);
        }
      }
    } catch (e) {
      f.missing = "load failed: " + e.message.slice(0, 120);
    }
    if (f.postscript) f.face = JSON.parse(design.face(f.postscript));
    if (!f.face && f.file && loadedFamilies.length && !loadedFamilies.includes(info.family)) {
      f.face = { family: loadedFamilies[0], style: styleLabelFor(weight, style) };
    }
    fonts.push(f);
  }
  const byKey = new Map(fonts.map((f) => [f.key, f]));
  const rename = /* @__PURE__ */ new Map();
  for (const f of fonts) if (f.face) {
    const from = keyInfo.get(f.key).family;
    if (from !== f.face.family) rename.set(from, f.face.family);
  }
  const faceOf = /* @__PURE__ */ new Map();
  for (const f of fonts) if (f.face) {
    const i = keyInfo.get(f.key);
    faceOf.set(`${i.family}|${i.weight}|${!!i.italic}`, f.face);
  }
  for (const root of roots) walkTree(root, (n) => {
    if (n.type !== "TEXT") return;
    const f = byKey.get(n.pluginData?.oskar?.font);
    if (f?.file) n.pluginData.oskar.fontFile = f.file.startsWith("/") && !f.file.startsWith(job.publicRoot) ? "local:" + f.file : f.file.replace(job.publicRoot, "");
    if (f?.face) {
      n.style.fontFamily = f.face.family;
      n.style.fontStyle = f.face.style;
    }
    for (const o of Object.values(n.styleOverrideTable || {})) {
      const own = o.fontFamily && faceOf.get(`${o.fontFamily}|${o.fontWeight}|${!!o.italic}`);
      if (own) {
        o.fontFamily = own.family;
        o.fontStyle = own.style;
      } else if (o.fontFamily && rename.has(o.fontFamily)) o.fontFamily = rename.get(o.fontFamily);
    }
  });
  for (const w of walked) {
    let x = 0;
    for (const root of w.roots) {
      const dx = x - root.absoluteBoundingBox.x;
      walkTree(root, (n) => {
        if (n.absoluteBoundingBox) n.absoluteBoundingBox.x += dx;
      });
      x += root.absoluteBoundingBox.width + 160;
    }
  }
  const canvasBg = { r: 0.9, g: 0.9, b: 0.9, a: 1 };
  const canvases = multi ? walked.map((w, pi) => ({ id: `0:${pi + 1}`, name: `${w.page}${w.title ? ` \u2014 ${w.title}` : ""}`, type: "CANVAS", backgroundColor: canvasBg, children: w.roots })) : [{ id: "0:1", name: title, type: "CANVAS", backgroundColor: canvasBg, children: roots }];
  const file = { name: multi ? `${title} \u2014 site` : title, document: { id: "0:0", name: "Document", type: "DOCUMENT", children: canvases }, components: {}, componentSets: {}, styles: {}, schemaVersion: 0 };
  const imported = design.import_page(JSON.stringify(file), images);
  const h = design.open(imported);
  const pagesInfo = JSON.parse(design.inspect_assets(h)).pages || [];
  const frameGroups = walked.map((w, pi) => ({ w, frames: pagesInfo[pi]?.topFrames || [] }));
  const frames = frameGroups.flatMap((g) => g.frames);
  const stamp = job.pageFile ? pageStamp(job.pageFile, job.publicRoot) : void 0;
  const atOpen = { "oskar.framesAtOpen": JSON.stringify(frames.map((f) => f.id)), "oskar.variablesAtOpen": variablesHash(design.tokens(h)) };
  for (const g of frameGroups) {
    const pageStampHere = multi ? g.w.pageFile ? pageStamp(g.w.pageFile, job.publicRoot) : void 0 : stamp;
    for (const f of g.frames) {
      design.ready(h, BigInt(f.id));
      design.mark(h, BigInt(f.id), JSON.stringify({ ...pageStampHere ? { "oskar.stamp": pageStampHere } : {}, ...multi ? { "oskar.page": g.w.page } : {}, ...atOpen }));
    }
  }
  const doc = parseCopy(Buffer.from(design.save(h)));
  const baseline = [];
  const frameShots = walked.flatMap((w) => topFrames(doc, multi ? w.page : void 0).map((frame, i) => ({ frame, shot: w.shots[i] })));
  for (const { frame, shot } of frameShots) {
    if (!shot) continue;
    const t1 = Date.now();
    const meta = await (0, import_sharp.default)(shot).metadata();
    let entries = 0;
    const secs = sections(doc, frame);
    for (const s of secs) {
      const left = Math.max(0, Math.round(s.x)), top = Math.max(0, Math.round(s.y));
      const width = Math.min(Math.round(s.width), (meta.width || 0) - left), height = Math.min(Math.round(s.height), (meta.height || 0) - top);
      if (width < 1 || height < 1) continue;
      const crop = await (0, import_sharp.default)(shot).extract({ left, top, width, height }).png().toBuffer();
      const r = JSON.parse(design.compare(h, BigInt(s.node.id), new Uint8Array(crop), 1));
      const list = (r.differences || []).map((d) => ({ id: d.id, kind: d.kind, percent: d.percent ?? null }));
      entries += list.length;
      design.mark(h, BigInt(s.node.id), JSON.stringify({ "oskar.baseline": JSON.stringify(list) }));
    }
    baseline.push({ frame: frame.name, sections: secs.length, entries, ms: Date.now() - t1 });
  }
  const syncedAt = (/* @__PURE__ */ new Date()).toISOString();
  for (const f of frames) design.mark(h, BigInt(f.id), JSON.stringify({ "oskar.syncedAt": syncedAt }));
  if (multi && frames[0]) {
    try {
      const png = design.render(h, BigInt(frames[0].id), 0.25);
      const thumb = await (0, import_sharp.default)(Buffer.from(png)).resize({ width: 480, height: 270, fit: "cover", position: "top" }).png().toBuffer();
      (0, import_node_fs2.mkdirSync)((0, import_node_path2.dirname)(job.out), { recursive: true });
      (0, import_node_fs2.writeFileSync)(job.out.replace(/\.figcraft$/, ".thumb.png"), thumb);
    } catch {
    }
  }
  const bytes = design.save(h);
  design.close(h);
  (0, import_node_fs2.mkdirSync)((0, import_node_path2.dirname)(job.out), { recursive: true });
  const tmp = job.out + ".tmp-" + process.pid;
  (0, import_node_fs2.writeFileSync)(tmp, bytes);
  (0, import_node_fs2.renameSync)(tmp, job.out);
  const result = { out: job.out, bytes: bytes.length, ms: Date.now() - t0, widths, fonts, families: Object.fromEntries(families), stamp, baseline };
  (0, import_node_fs2.writeFileSync)(job.resultPath, JSON.stringify(result));
}
main().catch((e) => {
  process.stderr.write("canvas-worker fatal: " + (e && e.stack ? e.stack : String(e)) + "\n");
  process.exit(1);
});
