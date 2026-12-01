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

// scripts/ds-worker-entry.ts
var ds_worker_entry_exports = {};
module.exports = __toCommonJS(ds_worker_entry_exports);
var import_node_fs3 = require("node:fs");
var import_node_path3 = require("node:path");
var import_node_os = require("node:os");
var import_node_module = require("node:module");
var import_puppeteer = __toESM(require("puppeteer"));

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
function faceFile(face) {
  return faceFiles(face)[0] || null;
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

// lib/canvas/m3-color.ts
var clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function parseCssColor(input) {
  if (!input || typeof input !== "string") return null;
  const s = input.trim();
  if (!s || s === "transparent" || s === "none" || s === "inherit") return null;
  const hex = s.match(/^#([0-9a-f]{3,8})$/i);
  if (hex) {
    const h = hex[1];
    if (h.length === 3 || h.length === 4) {
      return {
        r: parseInt(h[0] + h[0], 16),
        g: parseInt(h[1] + h[1], 16),
        b: parseInt(h[2] + h[2], 16)
      };
    }
    if (h.length === 6 || h.length === 8) {
      return {
        r: parseInt(h.slice(0, 2), 16),
        g: parseInt(h.slice(2, 4), 16),
        b: parseInt(h.slice(4, 6), 16)
      };
    }
  }
  const rgb = s.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i);
  if (rgb) {
    const aRaw = rgb[4];
    if (aRaw !== void 0) {
      const a = aRaw.endsWith("%") ? parseFloat(aRaw) / 100 : parseFloat(aRaw);
      if (a < 0.08) return null;
    }
    return {
      r: clamp(Math.round(parseFloat(rgb[1])), 0, 255),
      g: clamp(Math.round(parseFloat(rgb[2])), 0, 255),
      b: clamp(Math.round(parseFloat(rgb[3])), 0, 255)
    };
  }
  return null;
}
function rgbToHex({ r, g, b }) {
  const to2 = (n) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, "0");
  return `#${to2(r)}${to2(g)}${to2(b)}`.toUpperCase();
}
function hexToRgba01(hex, a = 1) {
  const rgb = parseCssColor(hex) || { r: 0, g: 0, b: 0 };
  return { r: rgb.r / 255, g: rgb.g / 255, b: rgb.b / 255, a };
}
function srgbToLinear(c) {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}
function rgbToOklch(rgb) {
  const r = srgbToLinear(rgb.r);
  const g = srgbToLinear(rgb.g);
  const b = srgbToLinear(rgb.b);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bv = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const C = Math.sqrt(a * a + bv * bv);
  const h = Math.atan2(bv, a) * 180 / Math.PI;
  return { L, C, h: h < 0 ? h + 360 : h };
}
function relativeLuminance(hex) {
  const rgb = parseCssColor(hex) || { r: 0, g: 0, b: 0 };
  return 0.2126 * srgbToLinear(rgb.r) + 0.7152 * srgbToLinear(rgb.g) + 0.0722 * srgbToLinear(rgb.b);
}
function contrastRatio(hexA, hexB) {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return Math.round((hi + 0.05) / (lo + 0.05) * 100) / 100;
}
function contrastBadge(ratio) {
  if (ratio >= 7) return "AAA";
  if (ratio >= 4.5) return "AA";
  if (ratio >= 3) return "AA-L";
  return "LOW";
}
function isLightHex(hex) {
  return relativeLuminance(hex) > 0.36;
}
var chromaOf = (hex) => rgbToOklch(parseCssColor(hex) || { r: 0, g: 0, b: 0 }).C;
var hueOf = (hex) => rgbToOklch(parseCssColor(hex) || { r: 0, g: 0, b: 0 }).h;
var hueDist = (a, b) => {
  const d = Math.abs(hueOf(a) - hueOf(b));
  return Math.min(d, 360 - d);
};
var isChromatic = (hex) => chromaOf(hex) >= 0.045;
var isRed = (hex) => {
  const h = hueOf(hex);
  return chromaOf(hex) >= 0.08 && (h < 40 || h >= 345);
};
function slugColorName(raw) {
  return raw.toLowerCase().replace(/^--/, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "color";
}
function buildRolesFromDefinedColors(refs, hints) {
  const solid2 = () => refs.filter((r) => r.alpha >= 0.99);
  const byHex = (hex) => {
    if (!hex) return void 0;
    const want = hex.toUpperCase();
    return solid2().find((r) => r.hex.toUpperCase() === want);
  };
  const add = (id, name, hex, why) => {
    const existing = refs.find((r2) => r2.hex.toUpperCase() === hex.toUpperCase() && r2.alpha >= 0.99);
    if (existing) return existing;
    let uid = id;
    for (let n = 2; refs.some((r2) => r2.id === uid); n++) uid = `${id}-added${n > 2 ? `-${n}` : ""}`;
    const r = { id: uid, name, hex, alpha: 1, source: why, origin: "added" };
    refs.push(r);
    return r;
  };
  const lum = (r) => relativeLuminance(r.hex);
  const onFor = (ground, prefer) => {
    if (prefer && contrastRatio(ground.hex, prefer.hex) >= 4.5) return prefer;
    const ranked = solid2().filter((r) => r.id !== ground.id).map((r) => ({ r, c: contrastRatio(ground.hex, r.hex) })).sort((a, b) => b.c - a.c);
    if (ranked[0] && ranked[0].c >= 4.5) {
      const neutral = ranked.find((x) => x.c >= 4.5 && !isChromatic(x.r.hex));
      return (neutral || ranked[0]).r;
    }
    return isLightHex(ground.hex) ? add("black", "Black", "#000000", "added: on-color \u2014 no defined color reaches 4.5:1") : add("white", "White", "#FFFFFF", "added: on-color \u2014 no defined color reaches 4.5:1");
  };
  const lights = () => solid2().filter((r) => isLightHex(r.hex)).sort((a, b) => lum(b) - lum(a));
  const darks = () => solid2().filter((r) => !isLightHex(r.hex)).sort((a, b) => lum(a) - lum(b));
  const surfaceL = isLightHex(hints.bodyBg) && byHex(hints.bodyBg) || hints.groundRanked.map(byHex).find((r) => r && isLightHex(r.hex) && !isChromatic(r.hex)) || lights().find((r) => !isChromatic(r.hex)) || lights()[0] || add("white", "White", "#FFFFFF", "added: light ground \u2014 brand defines none");
  const onSurfaceL = onFor(surfaceL, byHex(hints.bodyColor));
  const surfaceD = hints.groundRanked.map(byHex).find((r) => r && !isLightHex(r.hex)) || !isLightHex(hints.bodyBg) && byHex(hints.bodyBg) || darks()[0] || onSurfaceL;
  const onSurfaceD = onFor(surfaceD, lights().find((r) => !isChromatic(r.hex)));
  const chromatic = solid2().filter((r) => isChromatic(r.hex) && !isRed(r.hex));
  const rankedAccents = [];
  for (const hx of hints.accentRanked) {
    const r = byHex(hx);
    if (r && isChromatic(r.hex) && !rankedAccents.includes(r)) rankedAccents.push(r);
  }
  for (const r of chromatic) if (!rankedAccents.includes(r)) rankedAccents.push(r);
  for (const r of solid2().filter((r2) => isRed(r2.hex))) if (!rankedAccents.includes(r) && hints.accentRanked.some((h) => h.toUpperCase() === r.hex.toUpperCase())) rankedAccents.push(r);
  const pickAccent = (ground, exclude, minHueGap, sameHueAs) => {
    const pool = rankedAccents.filter((r) => !exclude.some((e) => e.id === r.id || minHueGap > 0 && hueDist(e.hex, r.hex) < minHueGap));
    const legible = pool.filter((r) => contrastRatio(ground.hex, r.hex) >= 3);
    if (sameHueAs) {
      const sameHue = legible.filter((r) => hueDist(r.hex, sameHueAs.hex) < 30).sort((a, b) => contrastRatio(ground.hex, b.hex) - contrastRatio(ground.hex, a.hex));
      if (sameHue[0]) return sameHue[0];
    }
    return legible[0] || (exclude.length === 0 && !sameHueAs ? pool[0] : void 0);
  };
  const primaryL = pickAccent(surfaceL, [], 0) || onSurfaceL;
  const secondaryL = pickAccent(surfaceL, [primaryL], 22) || primaryL;
  const tertiaryL = pickAccent(surfaceL, [primaryL, secondaryL], 28) || secondaryL;
  const primaryD = pickAccent(surfaceD, [], 0, primaryL) || onSurfaceD;
  const secondaryD = pickAccent(surfaceD, [primaryD], 22, secondaryL) || primaryD;
  const tertiaryD = pickAccent(surfaceD, [primaryD, secondaryD], 28, tertiaryL) || secondaryD;
  const ladder = (pool, base) => {
    const neutrals = pool.filter((r) => !isChromatic(r.hex) || r.id === base.id);
    const src = neutrals.length ? neutrals : [base];
    return [0, 1, 2, 3, 4].map((i) => src[Math.min(src.length - 1, Math.round(i * (src.length - 1) / 4))]);
  };
  const ladderL = ladder(lights(), surfaceL);
  const ladderD = ladder(darks(), surfaceD);
  const containerFor = (accent, mode) => {
    const pool = mode === "light" ? lights() : darks();
    const ground = mode === "light" ? surfaceL : surfaceD;
    const tinted = pool.filter((r) => r.id !== ground.id && isChromatic(r.hex) && hueDist(r.hex, accent.hex) < 35);
    if (tinted[0]) return tinted[0];
    return (mode === "light" ? ladderL : ladderD)[3];
  };
  const onContainerFor = (container, accent, mode) => contrastRatio(container.hex, accent.hex) >= 4.5 ? accent : onFor(container, mode === "light" ? onSurfaceL : onSurfaceD);
  const definedRed = solid2().find((r) => isRed(r.hex) && contrastRatio(surfaceL.hex, r.hex) >= 3);
  const errorL = definedRed || add("error", "Error", "#B3261E", "added: functional error color \u2014 brand defines no red");
  const errorD = solid2().find((r) => isRed(r.hex) && contrastRatio(surfaceD.hex, r.hex) >= 3) || errorL;
  const borderRef = hints.borderRanked.map((hx) => refs.filter((r) => r.hex.toUpperCase() === hx.toUpperCase()).sort((a, b) => a.alpha - b.alpha)[0]).find(Boolean);
  const ruleLight = refs.find((r) => r.alpha < 0.99 && !isLightHex(r.hex));
  const ruleDark = refs.find((r) => r.alpha < 0.99 && isLightHex(r.hex));
  const outlineL = borderRef && !isLightHex(borderRef.hex) ? borderRef : ruleLight || darks()[darks().length - 1] || onSurfaceL;
  const outlineD = ruleDark || lights()[lights().length - 1] || onSurfaceD;
  const outlineVarL = ladderL[4];
  const outlineVarD = ladderD[4];
  const softest = (pool, ground, not) => pool.filter((r) => !isChromatic(r.hex) && r.id !== not.id && contrastRatio(ground.hex, r.hex) >= 4.5).sort((a, b) => contrastRatio(ground.hex, a.hex) - contrastRatio(ground.hex, b.hex))[0];
  const onSurfVarL = softest(darks(), surfaceL, onSurfaceL) || onSurfaceL;
  const onSurfVarD = softest(lights(), surfaceD, onSurfaceD) || onSurfaceD;
  const pairs = [];
  const accentRoles = (name, l, d) => {
    const cL = name === "error" ? ladderL[3] : containerFor(l, "light");
    const cD = name === "error" ? ladderD[3] : containerFor(d, "dark");
    pairs.push([name, name, l, d, `on-${name}`]);
    pairs.push([`on-${name}`, name, onFor(l), onFor(d)]);
    pairs.push([`${name}-container`, name, cL, cD, `on-${name}-container`]);
    pairs.push([`on-${name}-container`, name, onContainerFor(cL, l, "light"), onContainerFor(cD, d, "dark")]);
  };
  accentRoles("primary", primaryL, primaryD);
  accentRoles("secondary", secondaryL, secondaryD);
  accentRoles("tertiary", tertiaryL, tertiaryD);
  accentRoles("error", errorL, errorD);
  pairs.push(["surface", "surface", surfaceL, surfaceD, "on-surface"]);
  pairs.push(["surface-dim", "surface", ladderL[4], ladderD[0], "on-surface"]);
  pairs.push(["surface-bright", "surface", ladderL[0], ladderD[4], "on-surface"]);
  const rungs = ["surface-container-lowest", "surface-container-low", "surface-container", "surface-container-high", "surface-container-highest"];
  rungs.forEach((role, i) => pairs.push([role, "surface", ladderL[i], ladderD[i], "on-surface"]));
  pairs.push(["on-surface", "surface", onSurfaceL, onSurfaceD]);
  pairs.push(["on-surface-variant", "surface", onSurfVarL, onSurfVarD]);
  pairs.push(["outline", "outline", outlineL, outlineD]);
  pairs.push(["outline-variant", "outline", outlineVarL, outlineVarD]);
  pairs.push(["inverse-surface", "inverse", onSurfaceL, onSurfaceD, "inverse-on-surface"]);
  pairs.push(["inverse-on-surface", "inverse", surfaceL, surfaceD]);
  pairs.push(["inverse-primary", "inverse", primaryD, primaryL]);
  const roles = pairs.map(([role, group, l, d, onRole]) => ({
    role,
    cssVar: `--md-sys-color-${role}`,
    lightHex: l.hex,
    darkHex: d.hex,
    lightToneRef: l.id,
    darkToneRef: d.id,
    onRole,
    group
  }));
  const byRole = new Map(roles.map((r) => [r.role, r]));
  for (const r of roles) {
    if (!r.onRole) continue;
    const mate = byRole.get(r.onRole);
    if (!mate) continue;
    r.lightContrast = contrastRatio(r.lightHex, mate.lightHex);
    r.darkContrast = contrastRatio(r.darkHex, mate.darkHex);
    r.lightBadge = contrastBadge(r.lightContrast);
    r.darkBadge = contrastBadge(r.darkContrast);
  }
  return roles;
}

// lib/canvas/svg-icons.ts
var import_node_fs = require("node:fs");
var import_node_path = require("node:path");
var BASE_ICON_SET = [
  "menu",
  "x",
  "search",
  "arrow-right",
  "arrow-left",
  "arrow-up-right",
  "chevron-down",
  "chevron-right",
  "external-link",
  "plus",
  "minus",
  "check",
  "info",
  "calendar",
  "clock",
  "map-pin",
  "phone",
  "mail",
  "globe",
  "user",
  "download",
  "share-2",
  "heart",
  "star"
];
var num2 = (v, d = 0) => {
  const n = parseFloat(v ?? "");
  return Number.isFinite(n) ? n : d;
};
function elementToPath(tag, a) {
  switch (tag) {
    case "path":
      return a.d || null;
    case "line":
      return `M${num2(a.x1)} ${num2(a.y1)}L${num2(a.x2)} ${num2(a.y2)}`;
    case "polyline":
    case "polygon": {
      const pts = (a.points || "").trim().split(/[\s,]+/).map(Number);
      if (pts.length < 4) return null;
      let d = `M${pts[0]} ${pts[1]}`;
      for (let i = 2; i + 1 < pts.length; i += 2) d += `L${pts[i]} ${pts[i + 1]}`;
      return tag === "polygon" ? d + "Z" : d;
    }
    case "circle":
    case "ellipse": {
      const cx = num2(a.cx);
      const cy = num2(a.cy);
      const rx = tag === "circle" ? num2(a.r) : num2(a.rx);
      const ry = tag === "circle" ? num2(a.r) : num2(a.ry);
      if (rx <= 0 || ry <= 0) return null;
      return `M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`;
    }
    case "rect": {
      const x = num2(a.x);
      const y = num2(a.y);
      const w = num2(a.width);
      const h = num2(a.height);
      if (w <= 0 || h <= 0) return null;
      const r = Math.min(num2(a.rx, num2(a.ry)), w / 2, h / 2);
      if (r <= 0) return `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
      return `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`;
    }
    default:
      return null;
  }
}
function parseAttrs(src) {
  const out = {};
  for (const m of src.matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
    out[m[1]] = m[3] ?? m[4] ?? "";
  }
  return out;
}
function svgToIcon(svg, name, set, foundOn) {
  const root = svg.match(/<svg\b([^>]*)>/i);
  if (!root) return null;
  const ra = parseAttrs(root[1]);
  const vb = (ra.viewBox || ra.viewbox || "").trim().split(/[\s,]+/).map(Number);
  const viewBox = vb.length === 4 && vb.every(Number.isFinite) && vb[2] > 0 && vb[3] > 0 ? { x: vb[0], y: vb[1], w: vb[2], h: vb[3] } : { x: 0, y: 0, w: num2(ra.width, 24), h: num2(ra.height, 24) };
  const rootFill = ra.fill;
  const rootStroke = ra.stroke;
  const rootSw = num2(ra["stroke-width"], 1);
  const paths = [];
  for (const m of svg.matchAll(/<(path|circle|ellipse|rect|line|polyline|polygon)\b([^>]*?)\/?>/gi)) {
    const tag = m[1].toLowerCase();
    const a = parseAttrs(m[2]);
    if (a.display === "none" || a.visibility === "hidden") continue;
    const d = elementToPath(tag, a);
    if (!d) continue;
    const fill = a.fill ?? rootFill;
    const stroke = a.stroke ?? rootStroke;
    const stroked = !!stroke && stroke !== "none";
    const mode = tag === "line" || tag === "polyline" || fill === "none" && stroked ? "stroke" : "fill";
    paths.push({ d, mode, strokeWidth: num2(a["stroke-width"], rootSw) });
  }
  if (!paths.length) return null;
  return { name, set, viewBox, paths, foundOn };
}
function lucideSvg(cwd, name) {
  const file = (0, import_node_path.join)(cwd, "node_modules", "lucide-react", "dist", "esm", "icons", `${name}.mjs`);
  if (!(0, import_node_fs.existsSync)(file)) return null;
  const src = (0, import_node_fs.readFileSync)(file, "utf8");
  const m = src.match(/const __iconNode = (\[[\s\S]*?\]);\s*\n/);
  if (!m) return null;
  let nodes;
  try {
    nodes = new Function(`return ${m[1]}`)();
  } catch {
    return null;
  }
  const body = nodes.map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).filter(([k]) => k !== "key").map(([k, v]) => `${k}="${v}"`).join(" ")}/>`).join("");
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
}
function baseIconSet(cwd) {
  const out = [];
  for (const name of BASE_ICON_SET) {
    const svg = lucideSvg(cwd, name);
    const icon = svg && svgToIcon(svg, name, "base");
    if (icon) out.push(icon);
  }
  return out;
}
function transformPath(d, scale, dx, dy) {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) || [];
  const out = [];
  let cmd = "";
  let i = 0;
  const n = () => parseFloat(tokens[i++]);
  const f = (v) => String(Math.round(v * 1e3) / 1e3);
  const arity = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };
  while (i < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[i])) {
      cmd = tokens[i++];
      out.push(cmd);
      if (cmd.toLowerCase() === "z") continue;
    } else if (!cmd) {
      i++;
      continue;
    }
    const lc = cmd.toLowerCase();
    const abs = cmd !== lc;
    const k = arity[lc];
    if (k === void 0 || k === 0) continue;
    if (i + k > tokens.length) break;
    const args = [];
    for (let j = 0; j < k; j++) args.push(n());
    if (lc === "h") out.push(f(args[0] * scale + (abs ? dx : 0)));
    else if (lc === "v") out.push(f(args[0] * scale + (abs ? dy : 0)));
    else if (lc === "a") {
      out.push(f(args[0] * scale), f(args[1] * scale), f(args[2]), f(args[3]), f(args[4]), f(args[5] * scale + (abs ? dx : 0)), f(args[6] * scale + (abs ? dy : 0)));
    } else {
      for (let j = 0; j < k; j += 2) out.push(f(args[j] * scale + (abs ? dx : 0)), f(args[j + 1] * scale + (abs ? dy : 0)));
    }
    if (lc === "m") cmd = abs ? "L" : "l";
  }
  return out.join(" ");
}

// lib/canvas/m3-figcraft-builder.ts
var COL_REF = "VC:ref-palettes";
var COL_SYS_COLOR = "VC:sys-color";
var COL_SYS_TYPE = "VC:sys-type";
var COL_SYS_SHAPE_SPACE = "VC:sys-shape-space";
var COL_COMP = "VC:comp";
var MODE_REF = "M:ref-default";
var MODE_LIGHT = "M:color-light";
var MODE_DARK = "M:color-dark";
var MODE_DESKTOP = "M:type-1440";
var MODE_TABLET = "M:type-768";
var MODE_MOBILE = "M:type-390";
var MODE_SPACE = "M:space-default";
var MODE_COMP = "M:comp-default";
var CHROME = {
  canvasBg: "#F1F2F6",
  sheetBg: "#FFFFFF",
  sheetBorder: "#E3E5EC",
  subtleBg: "#F7F8FB",
  divider: "#E8EAF0",
  ink: "#121318",
  inkSecondary: "#4B5060",
  inkMuted: "#7B8194",
  accentBar: "#121318",
  badgeGreenBg: "#DCFCE7",
  badgeGreenInk: "#166534",
  badgeAmberBg: "#FEF3C7",
  badgeAmberInk: "#92400E",
  redline: "#E11D48",
  redlineTint: "#FFF1F2"
};
var solid = (hex, opacity = 1, boundVarId) => {
  const f = { type: "SOLID", color: hexToRgba01(hex, 1), opacity };
  if (boundVarId) f.boundVariables = { color: { type: "VARIABLE_ALIAS", id: boundVarId } };
  return f;
};
var varAlias = (id) => ({ type: "VARIABLE_ALIAS", id });
function buildM3DesignSystemRestJson(spec, version = 1) {
  let seq = 1;
  let iconComponentCount = 0;
  const nextId = (pageIdx) => `${pageIdx}:${seq++}`;
  const stylesMeta = {};
  const componentsMeta = {};
  const componentSetsMeta = {};
  const variableCollections = {};
  const variables = {};
  const collectionOrder = [COL_REF, COL_SYS_COLOR, COL_SYS_TYPE, COL_SYS_SHAPE_SPACE, COL_COMP];
  const variableOrder = [];
  const addCollection = (id, name, modes) => {
    variableCollections[id] = {
      id,
      key: id,
      name,
      modes,
      defaultModeId: modes[0].modeId,
      remote: false,
      hiddenFromPublishing: false,
      variableIds: []
    };
  };
  addCollection(COL_REF, "01 \xB7 Ref / Tonal Palettes", [{ modeId: MODE_REF, name: "Default" }]);
  addCollection(COL_SYS_COLOR, "02 \xB7 Sys / Color Roles", [
    { modeId: MODE_LIGHT, name: "Light" },
    { modeId: MODE_DARK, name: "Dark" }
  ]);
  addCollection(COL_SYS_TYPE, "03 \xB7 Sys / Typography", [
    { modeId: MODE_DESKTOP, name: "Desktop 1440" },
    { modeId: MODE_TABLET, name: "Tablet 768" },
    { modeId: MODE_MOBILE, name: "Mobile 390" }
  ]);
  addCollection(COL_SYS_SHAPE_SPACE, "04 \xB7 Sys / Shape & Space", [{ modeId: MODE_SPACE, name: "Default" }]);
  addCollection(COL_COMP, "05 \xB7 Comp / Components", [{ modeId: MODE_COMP, name: "Default" }]);
  const addVar = (id, collectionId, name, resolvedType, valuesByMode, webCssVar, scopes = ["ALL_SCOPES"], description = "") => {
    variables[id] = {
      id,
      key: id,
      name,
      variableCollectionId: collectionId,
      resolvedType,
      valuesByMode,
      remote: false,
      description,
      hiddenFromPublishing: false,
      scopes,
      codeSyntax: { WEB: `var(${webCssVar})` }
    };
    variableCollections[collectionId].variableIds.push(id);
    variableOrder.push(id);
  };
  const refVarId = (id) => `V:ref:${id}`;
  for (const r of spec.refColors) {
    addVar(
      refVarId(r.id),
      COL_REF,
      `palette/${r.id}`,
      "COLOR",
      { [MODE_REF]: hexToRgba01(r.hex, r.alpha) },
      `--md-ref-palette-${r.id}`,
      ["ALL_FILLS", "STROKE_COLOR"],
      r.origin === "added" ? `ADDED \u2014 ${r.source}` : `Defined: ${r.source}`
    );
  }
  const sysColorVarId = (role) => `V:sys:color:${role}`;
  const roleByName = new Map(spec.roles.map((r) => [r.role, r]));
  for (const r of spec.roles) {
    addVar(
      sysColorVarId(r.role),
      COL_SYS_COLOR,
      `color/${r.role}`,
      "COLOR",
      { [MODE_LIGHT]: varAlias(refVarId(r.lightToneRef)), [MODE_DARK]: varAlias(refVarId(r.darkToneRef)) },
      r.cssVar,
      ["ALL_FILLS", "STROKE_COLOR", "EFFECT_COLOR"],
      `${r.lightToneRef} (light) \xB7 ${r.darkToneRef} (dark)` + (r.onRole ? ` \u2014 text: ${r.onRole} (${r.lightContrast ?? "-"}:1 / ${r.darkContrast ?? "-"}:1)` : "")
    );
  }
  addVar("V:ref:font:display", COL_SYS_TYPE, "typeface/display", "STRING", { [MODE_DESKTOP]: spec.fonts.display.family, [MODE_TABLET]: spec.fonts.display.family, [MODE_MOBILE]: spec.fonts.display.family }, "--md-ref-typeface-display", ["FONT_FAMILY"]);
  addVar("V:ref:font:body", COL_SYS_TYPE, "typeface/body", "STRING", { [MODE_DESKTOP]: spec.fonts.body.family, [MODE_TABLET]: spec.fonts.body.family, [MODE_MOBILE]: spec.fonts.body.family }, "--md-ref-typeface-body", ["FONT_FAMILY"]);
  addVar("V:ref:font:mono", COL_SYS_TYPE, "typeface/mono", "STRING", { [MODE_DESKTOP]: spec.fonts.mono.family, [MODE_TABLET]: spec.fonts.mono.family, [MODE_MOBILE]: spec.fonts.mono.family }, "--md-ref-typeface-mono", ["FONT_FAMILY"]);
  for (const t of spec.typeScale) {
    addVar(
      `V:sys:type:${t.id}:size`,
      COL_SYS_TYPE,
      `typescale/${t.group.toLowerCase()}/${t.sizeLabel.toLowerCase()}/size`,
      "FLOAT",
      { [MODE_DESKTOP]: t.sizeDesktop, [MODE_TABLET]: t.sizeTablet, [MODE_MOBILE]: t.sizeMobile },
      `--md-sys-typescale-${t.cssPrefix}-size`,
      ["FONT_SIZE"],
      `Fluid CSS: ${t.clampCss}`
    );
    addVar(
      `V:sys:type:${t.id}:lh`,
      COL_SYS_TYPE,
      `typescale/${t.group.toLowerCase()}/${t.sizeLabel.toLowerCase()}/line-height`,
      "FLOAT",
      { [MODE_DESKTOP]: t.lineHeightDesktop, [MODE_TABLET]: Math.round((t.lineHeightDesktop + t.lineHeightMobile) / 2), [MODE_MOBILE]: t.lineHeightMobile },
      `--md-sys-typescale-${t.cssPrefix}-line-height`,
      ["LINE_HEIGHT"]
    );
  }
  const shapeEntries = [
    ["none", "none", spec.shape.none],
    ["extra-small", "extra-small", spec.shape.extraSmall],
    ["small", "small", spec.shape.small],
    ["medium", "medium", spec.shape.medium],
    ["large", "large", spec.shape.large],
    ["extra-large", "extra-large", spec.shape.extraLarge],
    ["full", "full", spec.shape.full]
  ];
  for (const [k, label, px] of shapeEntries) {
    addVar(`V:sys:shape:${k}`, COL_SYS_SHAPE_SPACE, `shape/corner-${label}`, "FLOAT", { [MODE_SPACE]: px }, `--md-sys-shape-corner-${k}`, ["CORNER_RADIUS"]);
  }
  for (const s of spec.spacing.scale) {
    addVar(`V:sys:space:${s.token}`, COL_SYS_SHAPE_SPACE, `space/${s.token}`, "FLOAT", { [MODE_SPACE]: s.px }, `--md-sys-space-${s.token}`, ["GAP", "WIDTH_HEIGHT"]);
  }
  addVar("V:sys:layout:container", COL_SYS_SHAPE_SPACE, "layout/container-max", "FLOAT", { [MODE_SPACE]: spec.spacing.containerMax }, "--md-sys-layout-container-max", ["WIDTH_HEIGHT"]);
  const btnShapeKey = spec.shape.dominantRadius >= 20 ? "full" : spec.shape.dominantRadius <= 2 ? "none" : "small";
  const cardShapeKey = spec.shape.dominantRadius <= 2 ? "extra-small" : "medium";
  const comp = (id, name, type, target, scopes) => addVar(id, COL_COMP, name, type, { [MODE_COMP]: varAlias(target) }, `--md-${name.replace(/\//g, "-")}`, scopes);
  const C = (role) => sysColorVarId(role);
  const S = (k) => `V:sys:shape:${k}`;
  comp("V:comp:btn:filled-bg", "filled-button/container-color", "COLOR", C("primary"), ["ALL_FILLS"]);
  comp("V:comp:btn:filled-fg", "filled-button/label-text-color", "COLOR", C("on-primary"), ["TEXT_FILL"]);
  comp("V:comp:btn:radius", "filled-button/container-shape", "FLOAT", S(btnShapeKey), ["CORNER_RADIUS"]);
  comp("V:comp:btn:tonal-bg", "filled-tonal-button/container-color", "COLOR", C("secondary-container"), ["ALL_FILLS"]);
  comp("V:comp:btn:tonal-fg", "filled-tonal-button/label-text-color", "COLOR", C("on-secondary-container"), ["TEXT_FILL"]);
  comp("V:comp:btn:outlined-outline", "outlined-button/outline-color", "COLOR", C("outline"), ["STROKE_COLOR"]);
  comp("V:comp:btn:outlined-fg", "outlined-button/label-text-color", "COLOR", C("primary"), ["TEXT_FILL"]);
  comp("V:comp:btn:text-fg", "text-button/label-text-color", "COLOR", C("primary"), ["TEXT_FILL"]);
  comp("V:comp:card:bg", "filled-card/container-color", "COLOR", C("surface-container-low"), ["ALL_FILLS"]);
  comp("V:comp:card:elevated-bg", "elevated-card/container-color", "COLOR", C("surface-container-lowest"), ["ALL_FILLS"]);
  comp("V:comp:card:border", "outlined-card/outline-color", "COLOR", C("outline-variant"), ["STROKE_COLOR"]);
  comp("V:comp:card:radius", "card/container-shape", "FLOAT", S(cardShapeKey), ["CORNER_RADIUS"]);
  comp("V:comp:chip:outline", "filter-chip/outline-color", "COLOR", C("outline"), ["STROKE_COLOR"]);
  comp("V:comp:chip:selected-bg", "filter-chip/selected-container-color", "COLOR", C("secondary-container"), ["ALL_FILLS"]);
  comp("V:comp:field:outline", "outlined-text-field/outline-color", "COLOR", C("outline"), ["STROKE_COLOR"]);
  comp("V:comp:field:focus-outline", "outlined-text-field/focus-outline-color", "COLOR", C("primary"), ["STROKE_COLOR"]);
  comp("V:comp:field:error-outline", "outlined-text-field/error-outline-color", "COLOR", C("error"), ["STROKE_COLOR"]);
  comp("V:comp:field:input", "outlined-text-field/input-text-color", "COLOR", C("on-surface"), ["TEXT_FILL"]);
  comp("V:comp:field:radius", "outlined-text-field/container-shape", "FLOAT", S("extra-small"), ["CORNER_RADIUS"]);
  comp("V:comp:nav:bg", "navigation-bar/container-color", "COLOR", C("surface-container"), ["ALL_FILLS"]);
  comp("V:comp:nav:indicator", "navigation-bar/active-indicator-color", "COLOR", C("secondary-container"), ["ALL_FILLS"]);
  comp("V:comp:nav:label", "navigation-bar/label-text-color", "COLOR", C("on-surface-variant"), ["TEXT_FILL"]);
  comp("V:comp:icon:color", "icon/color", "COLOR", C("on-surface-variant"), ["STROKE_COLOR", "ALL_FILLS"]);
  for (const [k, px] of [["small", 20], ["medium", 24], ["large", 40], ["extra-large", 48]]) {
    addVar(`V:sys:icon:size-${k}`, COL_SYS_SHAPE_SPACE, `icon/size-${k}`, "FLOAT", { [MODE_SPACE]: px }, `--md-sys-icon-size-${k}`, ["WIDTH_HEIGHT"]);
  }
  addVar("V:sys:icon:stroke", COL_SYS_SHAPE_SPACE, "icon/stroke-weight", "FLOAT", { [MODE_SPACE]: 1.75 }, "--md-sys-icon-stroke-weight", ["STROKE_FLOAT"]);
  comp("V:comp:icon:size", "icon/size", "FLOAT", "V:sys:icon:size-medium", ["WIDTH_HEIGHT"]);
  for (const t of spec.typeScale) {
    stylesMeta[`S:text:${t.id}`] = {
      key: `S:text:${t.id}`,
      name: `M3/${t.group}/${t.sizeLabel}`,
      styleType: "TEXT",
      description: `${t.fontFamily} ${t.fontWeight} \xB7 ${t.sizeDesktop}px/${t.lineHeightDesktop}px \xB7 ${t.clampCss}`
    };
  }
  for (const e of spec.elevation) {
    if (e.level === 0) continue;
    stylesMeta[`S:effect:elev-${e.level}`] = {
      key: `S:effect:elev-${e.level}`,
      name: `Elevation/Level ${e.level}`,
      styleType: "EFFECT",
      description: `${e.cssVar}: 0 ${e.y}px ${e.blur}px rgba(0,0,0,${e.alpha})`
    };
  }
  const roleHex = (name, mode = "light") => {
    const r = roleByName.get(name);
    return mode === "dark" ? r?.darkHex || "#141418" : r?.lightHex || "#FFFFFF";
  };
  const frame = (pIdx, name, x, y, w, h, opts) => {
    const id = nextId(pIdx);
    const node = {
      id,
      name,
      type: opts?.type || "FRAME",
      visible: true,
      absoluteBoundingBox: { x, y, width: w, height: h },
      clipsContent: opts?.clipsContent ?? false,
      fills: opts?.fill === null ? [] : [solid(opts?.fill || CHROME.sheetBg, opts?.fillOpacity ?? 1, opts?.fillVar)],
      strokes: opts?.stroke ? [solid(opts.stroke, 1, opts.strokeVar)] : [],
      strokeWeight: opts?.stroke ? opts.strokeWeight ?? 1 : 0,
      cornerRadius: opts?.radius ?? 0,
      effects: opts?.effects || [],
      children: opts?.children || []
    };
    if (opts?.radiusVar) {
      const a = varAlias(opts.radiusVar);
      node.boundVariables = { topLeftRadius: a, topRightRadius: a, bottomLeftRadius: a, bottomRightRadius: a };
    }
    if (opts?.effectStyleId) node.styles = { effect: opts.effectStyleId };
    if (opts?.explicitModes) node.explicitVariableModes = opts.explicitModes;
    return node;
  };
  const rect = (pIdx, name, x, y, w, h, opts) => {
    const fills = [];
    if (opts.imageRef) {
      fills.push({ type: "IMAGE", scaleMode: "FILL", imageRef: opts.imageRef, opacity: 1 });
    } else if (opts.fill !== null) {
      fills.push(solid(opts.fill || "#E5E7EB", opts.fillOpacity ?? 1, opts.fillVar));
    }
    const node = {
      id: nextId(pIdx),
      name,
      type: "RECTANGLE",
      visible: true,
      absoluteBoundingBox: { x, y, width: w, height: h },
      fills,
      strokes: opts.stroke ? [solid(opts.stroke, 1, opts.strokeVar)] : [],
      strokeWeight: opts.stroke ? opts.strokeWeight ?? 1 : 0,
      cornerRadius: opts.radius ?? 0,
      effects: opts.effects || []
    };
    if (opts.radiusVar) {
      const a = varAlias(opts.radiusVar);
      node.boundVariables = { topLeftRadius: a, topRightRadius: a, bottomLeftRadius: a, bottomRightRadius: a };
    }
    if (opts.effectStyleId) node.styles = { effect: opts.effectStyleId };
    return node;
  };
  const text = (pIdx, name, characters, x, y, w, h, opts) => {
    const size = opts?.fontSize ?? 13;
    const node = {
      id: nextId(pIdx),
      name,
      type: "TEXT",
      visible: true,
      characters,
      absoluteBoundingBox: { x, y, width: w, height: h },
      fills: [solid(opts?.color || CHROME.ink, opts?.opacity ?? 1, opts?.colorVar)],
      strokes: [],
      style: {
        fontFamily: opts?.fontFamily || "Inter",
        ...opts?.fontStyle ? { fontStyle: opts.fontStyle } : {},
        fontWeight: opts?.fontWeight ?? 400,
        fontSize: size,
        lineHeightPx: opts?.lineHeightPx ?? Math.round(size * 1.4),
        lineHeightUnit: "PIXELS",
        letterSpacing: opts?.letterSpacing ?? 0,
        textAlignHorizontal: opts?.align || "LEFT",
        textAlignVertical: "TOP",
        ...opts?.uppercase ? { textCase: "UPPER" } : {}
      }
    };
    if (opts?.textStyleId) node.styles = { text: opts.textStyleId };
    return node;
  };
  const sheetHeader = (pIdx, x, y, w, code, title, subtitle) => [
    rect(pIdx, "Header Accent Pill", x, y + 3, 28, 6, { fill: roleHex("primary"), fillVar: sysColorVarId("primary"), radius: 3 }),
    text(pIdx, "Eyebrow", `${spec.brandName.toUpperCase()}  \xB7  DESIGN SYSTEM v${version}  \xB7  ${code}`, x + 40, y, w - 240, 16, {
      fontFamily: "Inter",
      fontWeight: 700,
      fontSize: 11,
      letterSpacing: 1.4,
      color: CHROME.inkMuted
    }),
    text(pIdx, "Source Tag", `SOURCE: ${spec.sourcePage.toUpperCase()}`, x + w - 260, y, 260, 16, {
      fontFamily: "Inter",
      fontWeight: 600,
      fontSize: 10,
      letterSpacing: 1,
      color: CHROME.inkMuted,
      align: "RIGHT"
    }),
    text(pIdx, "Sheet Title", title, x, y + 26, w, 42, {
      fontFamily: "Inter",
      fontWeight: 700,
      fontSize: 34,
      lineHeightPx: 40,
      letterSpacing: -0.6,
      color: CHROME.ink
    }),
    text(pIdx, "Sheet Subtitle", subtitle, x, y + 74, w - 120, 24, {
      fontFamily: "Inter",
      fontWeight: 400,
      fontSize: 14,
      lineHeightPx: 22,
      color: CHROME.inkSecondary
    }),
    rect(pIdx, "Header Rule", x, y + 112, w, 1, { fill: CHROME.divider })
  ];
  const sectionLabel = (pIdx, x, y, label, note) => {
    const out = [
      text(pIdx, `Section ${label}`, label.toUpperCase(), x, y, 540, 16, {
        fontFamily: "Inter",
        fontWeight: 700,
        fontSize: 11,
        letterSpacing: 1.4,
        color: CHROME.inkMuted
      })
    ];
    if (note) {
      out.push(
        text(pIdx, `Note ${label}`, note, x, y + 20, 960, 20, {
          fontFamily: "Inter",
          fontWeight: 400,
          fontSize: 13,
          color: CHROME.inkSecondary
        })
      );
    }
    return out;
  };
  const elevEffect = (level) => {
    const e = spec.elevation.find((x) => x.level === level);
    if (!e || e.level === 0) return [];
    return [
      {
        type: "DROP_SHADOW",
        visible: true,
        color: { r: 0, g: 0, b: 0, a: e.alpha },
        offset: { x: 0, y: e.y },
        radius: e.blur,
        spread: e.spread
      }
    ];
  };
  const p0Kids = [];
  {
    const pIdx = 1;
    const W = 1600;
    const H = 1170;
    const pad = 64;
    const innerW = W - pad * 2;
    const coverKids = [];
    const bannerBg = roleHex("primary", "light");
    const bannerInk = roleHex("on-primary", "light");
    coverKids.push(
      frame(pIdx, "Brand Hero Banner", pad, pad, innerW, 380, {
        fill: bannerBg,
        fillVar: sysColorVarId("primary"),
        radius: 20,
        clipsContent: true,
        children: [
          ...spec.heroImageKey ? [
            rect(pIdx, "Hero Visual", pad + innerW - 560, pad, 560, 380, { imageRef: spec.heroImageKey }),
            rect(pIdx, "Hero Scrim", pad + innerW - 560, pad, 560, 380, { fill: bannerBg, fillOpacity: 0.25 })
          ] : [],
          rect(pIdx, "M3 Pill", pad + 44, pad + 40, 210, 28, {
            fill: bannerInk,
            fillOpacity: 0.14,
            radius: 999
          }),
          text(pIdx, "M3 Pill Label", `DESIGN SYSTEM  \xB7  VERSION ${version}`, pad + 58, pad + 47, 190, 16, {
            fontFamily: "Inter",
            fontWeight: 700,
            fontSize: 10,
            letterSpacing: 1.2,
            color: bannerInk
          }),
          text(pIdx, "Brand Display Title", spec.brandName, pad + 44, pad + 94, innerW - 620, 96, {
            fontFamily: spec.fonts.display.family,
            fontStyle: spec.fonts.display.style,
            fontWeight: 700,
            fontSize: 64,
            lineHeightPx: 72,
            letterSpacing: -1.2,
            color: bannerInk
          }),
          text(pIdx, "Vibe Subtitle", `${spec.sourceVibeName}  \u2014  ${spec.oneLiner || spec.mood}`, pad + 44, pad + 188, innerW - 640, 52, {
            fontFamily: spec.fonts.body.family,
            fontStyle: spec.fonts.body.style,
            fontWeight: 400,
            fontSize: 18,
            lineHeightPx: 26,
            color: bannerInk,
            opacity: 0.88
          }),
          text(
            pIdx,
            "Meta Footer",
            `Material 3 \xB7 3-Tier Tokens (Ref \u2192 Sys \u2192 Comp)  \xB7  Promoted from ${spec.sourcePage}  \xB7  CSS: tokens.css`,
            pad + 44,
            pad + 324,
            innerW - 640,
            20,
            {
              fontFamily: "Inter",
              fontWeight: 500,
              fontSize: 12,
              color: bannerInk,
              opacity: 0.72
            }
          )
        ]
      })
    );
    const midY = pad + 412;
    const seedEntries = [];
    for (const [label, role] of [["Primary", "primary"], ["Secondary", "secondary"], ["Tertiary", "tertiary"], ["Surface", "surface"], ["Ink", "on-surface"]]) {
      const ref = spec.refColors.find((r) => r.id === roleByName.get(role)?.lightToneRef);
      if (!ref) continue;
      const prev = seedEntries.find((e) => e.hex === ref.hex);
      if (prev) prev.label += ` \xB7 ${label}`;
      else seedEntries.push({ label, hex: ref.hex, name: ref.name });
    }
    const swW = 104;
    const swGap = 12;
    coverKids.push(
      frame(pIdx, "Seed Colors Card", pad, midY, 612, 184, {
        fill: CHROME.subtleBg,
        stroke: CHROME.sheetBorder,
        radius: 16,
        children: [
          text(pIdx, "Label", `BRAND COLORS  \xB7  ${spec.refColors.filter((r) => r.origin === "defined").length} DEFINED`, pad + 24, midY + 20, 300, 16, {
            fontWeight: 700,
            fontSize: 10,
            letterSpacing: 1.4,
            color: CHROME.inkMuted
          }),
          ...seedEntries.flatMap((s, i) => {
            const sx = pad + 24 + i * (swW + swGap);
            const sy = midY + 48;
            const ink = isLightHex(s.hex) ? "#121318" : "#FFFFFF";
            return [
              rect(pIdx, `Seed ${s.label}`, sx, sy, swW, 74, { fill: s.hex, radius: 10, stroke: CHROME.sheetBorder }),
              text(pIdx, `Seed Hex ${s.label}`, s.hex, sx + 10, sy + 50, swW - 16, 16, {
                fontWeight: 700,
                fontSize: 10,
                color: ink
              }),
              text(pIdx, `Seed Role ${s.label}`, s.label.slice(0, 16), sx, sy + 82, swW, 16, {
                fontWeight: 600,
                fontSize: 11,
                color: CHROME.ink
              }),
              text(pIdx, `Seed Name ${s.label}`, s.name.slice(0, 14), sx, sy + 98, swW, 14, {
                fontSize: 10,
                color: CHROME.inkMuted
              })
            ];
          })
        ]
      })
    );
    const typeCardX = pad + 636;
    coverKids.push(
      frame(pIdx, "Typography Pairing Card", typeCardX, midY, 444, 184, {
        fill: CHROME.subtleBg,
        stroke: CHROME.sheetBorder,
        radius: 16,
        children: [
          text(pIdx, "Label", "TYPOGRAPHY PAIRING", typeCardX + 24, midY + 20, 260, 16, {
            fontWeight: 700,
            fontSize: 10,
            letterSpacing: 1.4,
            color: CHROME.inkMuted
          }),
          text(pIdx, "Display Aa", "Aa", typeCardX + 24, midY + 46, 84, 72, {
            fontFamily: spec.fonts.display.family,
            fontStyle: spec.fonts.display.style,
            fontWeight: 700,
            fontSize: 56,
            lineHeightPx: 62,
            color: roleHex("primary"),
            colorVar: sysColorVarId("primary")
          }),
          text(pIdx, "Display Name", spec.fonts.display.family, typeCardX + 118, midY + 54, 300, 26, {
            fontFamily: spec.fonts.display.family,
            fontStyle: spec.fonts.display.style,
            fontWeight: 700,
            fontSize: 20,
            color: CHROME.ink
          }),
          text(pIdx, "Display Role", "Display & Headline \xB7 M3 Type Scale", typeCardX + 118, midY + 84, 300, 18, {
            fontSize: 11,
            color: CHROME.inkMuted
          }),
          rect(pIdx, "Divider", typeCardX + 24, midY + 122, 396, 1, { fill: CHROME.divider }),
          text(pIdx, "Body Pair", `Body: ${spec.fonts.body.family}   \xB7   Mono: ${spec.fonts.mono.family}`, typeCardX + 24, midY + 138, 396, 20, {
            fontWeight: 500,
            fontSize: 12,
            color: CHROME.inkSecondary
          })
        ]
      })
    );
    const invX = pad + 1104;
    const invW = innerW - 1104;
    coverKids.push(
      frame(pIdx, "System Inventory Card", invX, midY, invW, 184, {
        fill: CHROME.subtleBg,
        stroke: CHROME.sheetBorder,
        radius: 16,
        children: [
          text(pIdx, "Label", "SYSTEM INVENTORY", invX + 24, midY + 20, 260, 16, {
            fontWeight: 700,
            fontSize: 10,
            letterSpacing: 1.4,
            color: CHROME.inkMuted
          }),
          text(pIdx, "Vars Count", `${Object.keys(variables).length}`, invX + 24, midY + 52, 120, 36, {
            fontWeight: 700,
            fontSize: 32,
            color: CHROME.ink
          }),
          text(pIdx, "Vars Label", "Variables (5 collections)", invX + 24, midY + 90, 150, 16, {
            fontSize: 11,
            color: CHROME.inkMuted
          }),
          text(pIdx, "Styles Count", `${Object.keys(stylesMeta).length}`, invX + 196, midY + 52, 120, 36, {
            fontWeight: 700,
            fontSize: 32,
            color: CHROME.ink
          }),
          text(pIdx, "Styles Label", "Text & Effect Styles", invX + 196, midY + 90, 160, 16, {
            fontSize: 11,
            color: CHROME.inkMuted
          }),
          rect(pIdx, "Divider", invX + 24, midY + 122, invW - 48, 1, { fill: CHROME.divider }),
          text(pIdx, "Binding Note", "Bound to tokens.css + DESIGN-SYSTEM.md", invX + 24, midY + 138, invW - 48, 20, {
            fontWeight: 600,
            fontSize: 11,
            color: roleHex("primary"),
            colorVar: sysColorVarId("primary")
          })
        ]
      })
    );
    const dirY = midY + 216;
    coverKids.push(...sectionLabel(pIdx, pad, dirY, "Library Pages \u2014 Material Design 3 Architecture"));
    const tocPages = [
      { num: "01", name: "Color System", desc: "The brand's defined colors (ref) and the M3 roles aliased onto them, Light & Dark, with live contrast." },
      { num: "02", name: "Typography", desc: "Complete 5\xD73 M3 Type Scale bound to Text Styles & responsive modes." },
      { num: "03", name: "Shape, Space & Elevation", desc: "Corner scale, 4px spacing ramp, 12/8/4 grids, levels 0\u20135, state layers." },
      { num: "04", name: "Brand & Imagery", desc: "Wordmark on Light/Dark/Primary grounds + photography crops & scrims." },
      { num: "05", name: "Icons", desc: "Icons the production pages draw + a functional base set, as components with icon tokens." },
      { num: "06", name: "Components", desc: "Live Component Sets (Buttons, Cards, Chips, Inputs, Nav, Quote) \xD7 states." },
      { num: "07", name: "Sections & Patterns", desc: "Full-width 1440px reusable page bands ready to compose new pages." }
    ];
    const tocW = Math.floor((innerW - 20 * 2) / 3);
    tocPages.forEach((tp, idx) => {
      const col = idx % 3;
      const row = Math.floor(idx / 3);
      const cx = pad + col * (tocW + 20);
      const cy = dirY + 34 + row * 124;
      coverKids.push(
        frame(pIdx, `TOC ${tp.num} ${tp.name}`, cx, cy, tocW, 108, {
          fill: CHROME.sheetBg,
          stroke: CHROME.sheetBorder,
          radius: 14,
          children: [
            rect(pIdx, "Num Badge", cx + 18, cy + 18, 34, 24, {
              fill: roleHex("primary-container"),
              fillVar: sysColorVarId("primary-container"),
              radius: 6
            }),
            text(pIdx, "Num", tp.num, cx + 18, cy + 23, 34, 16, {
              fontWeight: 700,
              fontSize: 11,
              color: roleHex("on-primary-container"),
              colorVar: sysColorVarId("on-primary-container"),
              align: "CENTER"
            }),
            text(pIdx, "Page Name", tp.name, cx + 62, cy + 20, tocW - 80, 22, {
              fontWeight: 700,
              fontSize: 15,
              color: CHROME.ink
            }),
            text(pIdx, "Page Desc", tp.desc, cx + 18, cy + 54, tocW - 36, 40, {
              fontSize: 12,
              lineHeightPx: 18,
              color: CHROME.inkSecondary
            })
          ]
        })
      );
    });
    p0Kids.push(
      frame(pIdx, "00 \xB7 Design System Cover", 0, 0, W, H, {
        fill: CHROME.sheetBg,
        stroke: CHROME.sheetBorder,
        radius: 24,
        clipsContent: true,
        children: coverKids
      })
    );
  }
  const p1Kids = [];
  {
    const pIdx = 2;
    const W = 1600;
    const pad = 64;
    const innerW = W - pad * 2;
    const kids = [
      ...sheetHeader(
        pIdx,
        pad,
        pad,
        innerW,
        "01 \xB7 COLOR SYSTEM",
        "Color System",
        "Material 3 token tiers: the brand's defined colors (ref) \u2192 paired, contrast-checked roles (sys) that alias them in Light & Dark \u2192 component tokens (comp)."
      )
    ];
    let curY = pad + 140;
    const defined = spec.refColors.filter((r) => r.origin === "defined");
    const added = spec.refColors.filter((r) => r.origin === "added");
    kids.push(
      ...sectionLabel(
        pIdx,
        pad,
        curY,
        `Tier 1 \xB7 Reference colors (ref/palette/*) \u2014 ${defined.length} defined${added.length ? ` + ${added.length} added` : ""}`,
        "Only the colors the brand defines and its pages use. Every system role below is an alias onto one of these \u2014 change a swatch and every role that points at it follows."
      )
    );
    curY += 56;
    const cols = 6;
    const gapX = 16;
    const swW = Math.floor((innerW - gapX * (cols - 1)) / cols);
    const swH = 112;
    const usedBy = (id) => spec.roles.filter((r) => r.lightToneRef === id || r.darkToneRef === id).map((r) => r.role);
    spec.refColors.forEach((r, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const sx = pad + col * (swW + gapX);
      const sy = curY + row * (swH + 92);
      const onCol = isLightHex(r.hex) && r.alpha > 0.5 ? "#121318" : r.alpha <= 0.5 ? "#121318" : "#FFFFFF";
      const roleList = usedBy(r.id);
      kids.push(
        rect(pIdx, `palette/${r.id}`, sx, sy, swW, swH, {
          fill: r.hex,
          fillOpacity: r.alpha,
          fillVar: refVarId(r.id),
          radius: 12,
          stroke: CHROME.sheetBorder
        }),
        text(pIdx, `Hex ${r.id}`, r.alpha < 0.99 ? `${r.hex} \xB7 ${Math.round(r.alpha * 100)}%` : r.hex, sx + 12, sy + swH - 28, swW - 24, 16, {
          fontWeight: 700,
          fontSize: 11,
          color: onCol
        }),
        ...r.origin === "added" ? [
          rect(pIdx, `Added badge ${r.id}`, sx + 10, sy + 10, 58, 20, { fill: CHROME.badgeAmberBg, radius: 6 }),
          text(pIdx, `Added ${r.id}`, "ADDED", sx + 10, sy + 14, 58, 14, { fontWeight: 700, fontSize: 9, letterSpacing: 1, color: CHROME.badgeAmberInk, align: "CENTER" })
        ] : [],
        text(pIdx, `Name ${r.id}`, r.name, sx, sy + swH + 8, swW, 18, { fontWeight: 700, fontSize: 13, color: CHROME.ink }),
        text(pIdx, `Token ${r.id}`, `--md-ref-palette-${r.id}`, sx, sy + swH + 28, swW, 14, { fontSize: 10, color: CHROME.inkSecondary }),
        text(pIdx, `Source ${r.id}`, r.source.slice(0, 44), sx, sy + swH + 44, swW, 14, { fontSize: 9.5, color: CHROME.inkMuted }),
        text(pIdx, `Roles ${r.id}`, roleList.length ? `\u2192 ${roleList.slice(0, 3).join(", ")}${roleList.length > 3 ? ` +${roleList.length - 3}` : ""}` : "\u2192 no role (reference only)", sx, sy + swH + 60, swW, 14, {
          fontSize: 9.5,
          color: roleList.length ? CHROME.inkSecondary : CHROME.inkMuted
        })
      );
    });
    curY += Math.ceil(spec.refColors.length / cols) * (swH + 92) - 10;
    curY += 36;
    kids.push(
      ...sectionLabel(
        pIdx,
        pad,
        curY,
        "Tier 2 \xB7 Semantic Color Roles \u2014 Light & Dark Modes (sys/color/*)",
        "Both columns bind the exact same sys/color/* variables with explicit Light vs. Dark variable modes and live WCAG 2.1 contrast checks."
      )
    );
    curY += 56;
    const renderModeBoard = (mode, bx, by, bw) => {
      const isDark = mode === "dark";
      const boardBg = roleHex("surface", mode);
      const boardInk = roleHex("on-surface", mode);
      const boardMuted = roleHex("on-surface-variant", mode);
      const mKids = [];
      const mPad = 24;
      const mW = bw - mPad * 2;
      mKids.push(
        text(pIdx, `${mode} Header`, isDark ? 'DARK MODE  \xB7  [data-theme="dark"]' : "LIGHT MODE  \xB7  :root (default)", bx + mPad, by + 20, mW, 18, {
          fontWeight: 700,
          fontSize: 11,
          letterSpacing: 1.4,
          color: boardMuted,
          colorVar: sysColorVarId("on-surface-variant")
        })
      );
      const accentGroups = [
        { bg: "primary", fg: "on-primary", cBg: "primary-container", cFg: "on-primary-container", label: "Primary" },
        { bg: "secondary", fg: "on-secondary", cBg: "secondary-container", cFg: "on-secondary-container", label: "Secondary" },
        { bg: "tertiary", fg: "on-tertiary", cBg: "tertiary-container", cFg: "on-tertiary-container", label: "Tertiary" },
        { bg: "error", fg: "on-error", cBg: "error-container", cFg: "on-error-container", label: "Error" }
      ];
      const colW = Math.floor((mW - 12 * 3) / 4);
      let my = by + 52;
      accentGroups.forEach((g, idx) => {
        const cx = bx + mPad + idx * (colW + 12);
        const rMain = roleByName.get(g.bg);
        const rCont = roleByName.get(g.cBg);
        const mainHex = isDark ? rMain.darkHex : rMain.lightHex;
        const onMainHex = roleHex(g.fg, mode);
        const contHex = isDark ? rCont.darkHex : rCont.lightHex;
        const onContHex = roleHex(g.cFg, mode);
        const mainRatio = isDark ? rMain.darkContrast : rMain.lightContrast;
        const mainBadge = isDark ? rMain.darkBadge : rMain.lightBadge;
        const contRatio = isDark ? rCont.darkContrast : rCont.lightContrast;
        const contBadge = isDark ? rCont.darkBadge : rCont.lightBadge;
        mKids.push(
          rect(pIdx, `${mode}/${g.bg}`, cx, my, colW, 94, { fill: mainHex, fillVar: sysColorVarId(g.bg), radius: 10 }),
          text(pIdx, `T ${g.bg}`, g.label, cx + 12, my + 12, colW - 24, 18, { fontWeight: 700, fontSize: 12, color: onMainHex, colorVar: sysColorVarId(g.fg) }),
          text(pIdx, `H ${g.bg}`, mainHex, cx + 12, my + 32, colW - 24, 14, { fontWeight: 500, fontSize: 10, color: onMainHex, colorVar: sysColorVarId(g.fg), opacity: 0.8 }),
          text(pIdx, `C ${g.bg}`, `${mainRatio}:1 ${mainBadge}`, cx + 12, my + 70, colW - 24, 14, { fontWeight: 700, fontSize: 10, color: onMainHex, colorVar: sysColorVarId(g.fg) }),
          rect(pIdx, `${mode}/${g.fg}`, cx, my + 98, colW, 42, { fill: onMainHex, fillVar: sysColorVarId(g.fg), radius: 8, stroke: roleHex("outline-variant", mode) }),
          text(pIdx, `T ${g.fg}`, `On ${g.label}`, cx + 12, my + 112, colW - 24, 16, { fontWeight: 600, fontSize: 10, color: mainHex, colorVar: sysColorVarId(g.bg) })
        );
        const cy2 = my + 150;
        mKids.push(
          rect(pIdx, `${mode}/${g.cBg}`, cx, cy2, colW, 84, { fill: contHex, fillVar: sysColorVarId(g.cBg), radius: 10 }),
          text(pIdx, `T ${g.cBg}`, `${g.label} Container`, cx + 12, cy2 + 10, colW - 24, 16, { fontWeight: 700, fontSize: 11, color: onContHex, colorVar: sysColorVarId(g.cFg) }),
          text(pIdx, `H ${g.cBg}`, contHex, cx + 12, cy2 + 28, colW - 24, 14, { fontSize: 10, color: onContHex, colorVar: sysColorVarId(g.cFg), opacity: 0.8 }),
          text(pIdx, `C ${g.cBg}`, `${contRatio}:1 ${contBadge}`, cx + 12, cy2 + 60, colW - 24, 14, { fontWeight: 700, fontSize: 10, color: onContHex, colorVar: sysColorVarId(g.cFg) }),
          rect(pIdx, `${mode}/${g.cFg}`, cx, cy2 + 88, colW, 40, { fill: onContHex, fillVar: sysColorVarId(g.cFg), radius: 8 }),
          text(pIdx, `T ${g.cFg}`, `On ${g.label} Cont.`, cx + 12, cy2 + 101, colW - 24, 16, { fontWeight: 600, fontSize: 10, color: contHex, colorVar: sysColorVarId(g.cBg) })
        );
      });
      my += 296;
      mKids.push(
        text(pIdx, `${mode} Surface Ladder Title`, "SURFACE CONTAINER LADDER (LOWEST \u2192 HIGHEST)", bx + mPad, my, mW, 16, {
          fontWeight: 700,
          fontSize: 10,
          letterSpacing: 1.2,
          color: boardMuted,
          colorVar: sysColorVarId("on-surface-variant")
        })
      );
      my += 24;
      const ladder = [
        { role: "surface-container-lowest", label: "Lowest" },
        { role: "surface-container-low", label: "Low" },
        { role: "surface-container", label: "Default" },
        { role: "surface-container-high", label: "High" },
        { role: "surface-container-highest", label: "Highest" }
      ];
      const lW = Math.floor((mW - 8 * 4) / 5);
      ladder.forEach((item, idx) => {
        const lx = bx + mPad + idx * (lW + 8);
        const hx = roleHex(item.role, mode);
        mKids.push(
          rect(pIdx, `${mode}/${item.role}`, lx, my, lW, 74, {
            fill: hx,
            fillVar: sysColorVarId(item.role),
            stroke: roleHex("outline-variant", mode),
            strokeVar: sysColorVarId("outline-variant"),
            radius: 10
          }),
          text(pIdx, `L ${item.label}`, item.label, lx + 10, my + 12, lW - 20, 16, { fontWeight: 700, fontSize: 11, color: boardInk, colorVar: sysColorVarId("on-surface") }),
          text(pIdx, `H ${item.label}`, hx, lx + 10, my + 48, lW - 20, 14, { fontSize: 9.5, color: boardMuted, colorVar: sysColorVarId("on-surface-variant") })
        );
      });
      my += 92;
      const bottomRoles = [
        { role: "on-surface", label: "On Surface", fg: "surface" },
        { role: "on-surface-variant", label: "On Surf. Var", fg: "surface" },
        { role: "outline", label: "Outline", fg: "surface" },
        { role: "outline-variant", label: "Outline Var", fg: "on-surface" },
        { role: "inverse-surface", label: "Inverse Surf", fg: "inverse-on-surface" }
      ];
      bottomRoles.forEach((item, idx) => {
        const lx = bx + mPad + idx * (lW + 8);
        const hx = roleHex(item.role, mode);
        const fg = roleHex(item.fg, mode);
        mKids.push(
          rect(pIdx, `${mode}/${item.role}`, lx, my, lW, 56, { fill: hx, fillVar: sysColorVarId(item.role), radius: 8 }),
          text(pIdx, `L ${item.label}`, item.label, lx + 10, my + 10, lW - 20, 14, { fontWeight: 700, fontSize: 10, color: fg }),
          text(pIdx, `H ${item.label}`, hx, lx + 10, my + 32, lW - 20, 12, { fontSize: 9, color: fg, opacity: 0.8 })
        );
      });
      return frame(pIdx, isDark ? "Semantic Roles \xB7 Dark Mode" : "Semantic Roles \xB7 Light Mode", bx, by, bw, 540, {
        fill: boardBg,
        fillVar: sysColorVarId("surface"),
        stroke: roleHex("outline-variant", mode),
        strokeVar: sysColorVarId("outline-variant"),
        radius: 18,
        explicitModes: { [COL_SYS_COLOR]: isDark ? MODE_DARK : MODE_LIGHT },
        children: mKids
      });
    };
    const modeW = Math.floor((innerW - 24) / 2);
    kids.push(renderModeBoard("light", pad, curY, modeW));
    kids.push(renderModeBoard("dark", pad + modeW + 24, curY, modeW));
    const totalH = curY + 540 + pad;
    p1Kids.push(
      frame(pIdx, "01 \xB7 Color System Sheet", 0, 0, W, totalH, {
        fill: CHROME.sheetBg,
        stroke: CHROME.sheetBorder,
        radius: 24,
        children: kids
      })
    );
  }
  const p2Kids = [];
  {
    const pIdx = 3;
    const W = 1600;
    const pad = 64;
    const innerW = W - pad * 2;
    const kids = [
      ...sheetHeader(
        pIdx,
        pad,
        pad,
        innerW,
        "02 \xB7 TYPOGRAPHY",
        "Typography & Type Scale",
        "Material 3 five-group type scale (Display, Headline, Title, Body, Label \xD7 L/M/S). Each specimen is linked to a live FigCraft Text Style."
      )
    ];
    let curY = pad + 140;
    const famCards = [
      { role: "DISPLAY & HEADLINE", family: spec.fonts.display.family, style: spec.fonts.display.style, css: "--md-ref-typeface-display", glyph: "Aa", note: "Editorial authority, hero headlines, pull quotes" },
      { role: "BODY & UI", family: spec.fonts.body.family, style: spec.fonts.body.style, css: "--md-ref-typeface-body", glyph: "Aa", note: "Long-form reading, navigation, descriptions, controls" },
      { role: "MONO & TECHNICAL", family: spec.fonts.mono.family, style: spec.fonts.mono.style, css: "--md-ref-typeface-mono", glyph: "01", note: "Eyebrows, token tables, specs, prices, badges" }
    ];
    const fW = Math.floor((innerW - 20 * 2) / 3);
    famCards.forEach((fc, idx) => {
      const fx = pad + idx * (fW + 20);
      kids.push(
        frame(pIdx, `Font Card ${fc.role}`, fx, curY, fW, 152, {
          fill: CHROME.subtleBg,
          stroke: CHROME.sheetBorder,
          radius: 16,
          children: [
            text(pIdx, "Role", fc.role, fx + 22, curY + 18, fW - 44, 14, { fontWeight: 700, fontSize: 10, letterSpacing: 1.4, color: CHROME.inkMuted }),
            text(pIdx, "Glyph", fc.glyph, fx + 22, curY + 42, 92, 68, {
              fontFamily: fc.family,
              fontStyle: fc.style,
              fontWeight: 700,
              fontSize: 52,
              lineHeightPx: 58,
              color: roleHex("primary"),
              colorVar: sysColorVarId("primary")
            }),
            text(pIdx, "Family", fc.family, fx + 120, curY + 48, fW - 140, 26, {
              fontFamily: fc.family,
              fontStyle: fc.style,
              fontWeight: 700,
              fontSize: 20,
              color: CHROME.ink
            }),
            text(pIdx, "Note", fc.note, fx + 120, curY + 78, fW - 140, 32, { fontSize: 11.5, lineHeightPx: 16, color: CHROME.inkSecondary }),
            text(pIdx, "CSS Var", fc.css, fx + 22, curY + 122, fW - 44, 16, { fontWeight: 600, fontSize: 10.5, color: CHROME.inkMuted })
          ]
        })
      );
    });
    curY += 186;
    kids.push(...sectionLabel(pIdx, pad, curY, "M3 5 \xD7 3 Type Scale (Desktop 1440 \u2192 Tablet 768 \u2192 Mobile 390)"));
    curY += 34;
    kids.push(
      rect(pIdx, "Table Head Bg", pad, curY, innerW, 34, { fill: CHROME.subtleBg, radius: 8 }),
      text(pIdx, "Col Role", "ROLE / STYLE", pad + 16, curY + 10, 200, 14, { fontWeight: 700, fontSize: 10, letterSpacing: 1.2, color: CHROME.inkMuted }),
      text(pIdx, "Col Spec", "1440 \u2192 768 \u2192 390  \xB7  WEIGHT / LH", pad + 240, curY + 10, 320, 14, { fontWeight: 700, fontSize: 10, letterSpacing: 1.2, color: CHROME.inkMuted }),
      text(pIdx, "Col Live", "LIVE SPECIMEN (BOUND TO TEXT STYLE)", pad + 580, curY + 10, 600, 14, { fontWeight: 700, fontSize: 10, letterSpacing: 1.2, color: CHROME.inkMuted })
    );
    curY += 42;
    const specColX = pad + 580;
    const specColW = innerW - 596;
    const fitOneLine = (s, maxChars) => {
      const clean2 = s.replace(/\s+/g, " ").trim();
      if (clean2.length <= maxChars) return clean2;
      const cut = clean2.slice(0, Math.max(8, maxChars - 1));
      const lastSpace = cut.lastIndexOf(" ");
      return (lastSpace > maxChars * 0.55 ? cut.slice(0, lastSpace) : cut).trim() + "\u2026";
    };
    for (const t of spec.typeScale) {
      const charW = t.sizeDesktop * (t.uppercase ? 0.68 : t.fontWeight >= 700 ? 0.58 : 0.54);
      const charsPerLine = Math.max(12, Math.floor(specColW / Math.max(6, charW)));
      const displaySample = t.sizeDesktop >= 36 ? fitOneLine(t.sample, Math.max(16, charsPerLine - 2)) : t.sample;
      const estLines = Math.max(1, Math.ceil(displaySample.length / Math.max(10, charsPerLine - 2)));
      const textBoxH = Math.round(estLines * t.lineHeightDesktop + 8);
      const rH = Math.max(66, textBoxH + 28);
      kids.push(
        rect(pIdx, `Row Divider ${t.id}`, pad, curY + rH - 1, innerW, 1, { fill: CHROME.divider }),
        text(pIdx, `Role ${t.id}`, t.name, pad + 16, curY + 14, 210, 18, { fontWeight: 700, fontSize: 13, color: CHROME.ink }),
        text(pIdx, `Token ${t.id}`, `--md-sys-typescale-${t.cssPrefix}`, pad + 16, curY + 34, 215, 14, { fontSize: 10, color: CHROME.inkMuted }),
        text(
          pIdx,
          `Metrics ${t.id}`,
          `${t.sizeDesktop} / ${t.sizeTablet} / ${t.sizeMobile} px  \xB7  w${t.fontWeight}  \xB7  lh ${t.lineHeightDesktop}px`,
          pad + 240,
          curY + 14,
          320,
          18,
          { fontWeight: 600, fontSize: 11.5, color: CHROME.inkSecondary }
        ),
        text(pIdx, `Clamp ${t.id}`, `${t.fontFamily}  \xB7  ${t.clampCss}`, pad + 240, curY + 34, 320, 14, { fontSize: 10, color: CHROME.inkMuted }),
        text(pIdx, `Specimen ${t.name}`, displaySample, specColX, curY + Math.max(12, Math.round((rH - textBoxH) / 2)), specColW, textBoxH, {
          fontFamily: t.fontFamily,
          fontStyle: t.fontStyle,
          fontWeight: t.fontWeight,
          fontSize: t.sizeDesktop,
          lineHeightPx: t.lineHeightDesktop,
          letterSpacing: t.letterSpacing,
          uppercase: t.uppercase,
          color: CHROME.ink,
          textStyleId: `S:text:${t.id}`
        })
      );
      curY += rH;
    }
    p2Kids.push(
      frame(pIdx, "02 \xB7 Typography Sheet", 0, 0, W, curY + pad, {
        fill: CHROME.sheetBg,
        stroke: CHROME.sheetBorder,
        radius: 24,
        children: kids
      })
    );
  }
  const p3Kids = [];
  {
    const pIdx = 4;
    const W = 1600;
    const pad = 64;
    const innerW = W - pad * 2;
    const kids = [
      ...sheetHeader(
        pIdx,
        pad,
        pad,
        innerW,
        "03 \xB7 SHAPE, SPACE & ELEVATION",
        "Shape, Spacing, Grid & Elevation",
        "Structural geometry tokens: M3 corner radius scale, 4px spatial rhythm, responsive column grids, elevation levels 0\u20135, and state layers."
      )
    ];
    let curY = pad + 140;
    kids.push(...sectionLabel(pIdx, pad, curY, "Shape Scale (sys/shape/*)"));
    curY += 32;
    const shapeW = Math.floor((innerW - 16 * 6) / 7);
    shapeEntries.forEach(([k, label, px], idx) => {
      const sx = pad + idx * (shapeW + 16);
      const isDom = Math.abs(px - spec.shape.dominantRadius) <= 3;
      kids.push(
        frame(pIdx, `Shape ${label}`, sx, curY, shapeW, 134, {
          fill: CHROME.subtleBg,
          stroke: isDom ? roleHex("primary") : CHROME.sheetBorder,
          strokeWeight: isDom ? 2 : 1,
          radius: 14,
          children: [
            rect(pIdx, `Box ${label}`, sx + Math.round((shapeW - 64) / 2), curY + 18, 64, 56, {
              fill: roleHex("primary-container"),
              fillVar: sysColorVarId("primary-container"),
              stroke: roleHex("primary"),
              strokeVar: sysColorVarId("primary"),
              strokeWeight: 1.5,
              radius: Math.min(px, 28),
              radiusVar: `V:sys:shape:${k}`
            }),
            text(pIdx, `Label ${label}`, label.replace("-", " "), sx + 8, curY + 86, shapeW - 16, 16, { fontWeight: 700, fontSize: 11.5, color: CHROME.ink, align: "CENTER" }),
            text(pIdx, `Px ${label}`, `${px} px${isDom ? " \xB7 active" : ""}`, sx + 8, curY + 104, shapeW - 16, 14, { fontSize: 10.5, color: isDom ? roleHex("primary") : CHROME.inkMuted, align: "CENTER" })
          ]
        })
      );
    });
    curY += 172;
    const halfW = Math.floor((innerW - 28) / 2);
    kids.push(...sectionLabel(pIdx, pad, curY, `Spacing Scale (${spec.spacing.unit}px Base Grid \xB7 sys/space/*)`));
    kids.push(...sectionLabel(pIdx, pad + halfW + 28, curY, "Responsive Layout Grids (1440 / 768 / 390)"));
    curY += 32;
    const spKids = [];
    spec.spacing.scale.forEach((s, idx) => {
      const sy = curY + 20 + idx * 32;
      spKids.push(
        text(pIdx, `Sp Name ${s.token}`, `${s.token}`, pad + 20, sy + 2, 56, 16, { fontWeight: 700, fontSize: 11.5, color: CHROME.ink }),
        text(pIdx, `Sp Px ${s.token}`, `${s.px}px`, pad + 80, sy + 2, 52, 16, { fontSize: 11, color: CHROME.inkMuted }),
        rect(pIdx, `Sp Bar ${s.token}`, pad + 144, sy + 3, Math.min(s.px * 4, halfW - 180), 16, {
          fill: roleHex("primary"),
          fillVar: sysColorVarId("primary"),
          fillOpacity: 0.85,
          radius: 4
        })
      );
    });
    kids.push(frame(pIdx, "Spacing Card", pad, curY, halfW, 324, { fill: CHROME.subtleBg, stroke: CHROME.sheetBorder, radius: 16, children: spKids }));
    const gridX = pad + halfW + 28;
    const bpSpecs = [
      { label: "Desktop 1440 px", cols: 12, gutter: spec.spacing.gutterDesktop, margin: spec.spacing.marginDesktop, note: `Max ${spec.spacing.containerMax}px` },
      { label: "Tablet 768 px", cols: 8, gutter: spec.spacing.gutterTablet, margin: spec.spacing.marginTablet, note: "Fluid" },
      { label: "Mobile 390 px", cols: 4, gutter: spec.spacing.gutterMobile, margin: spec.spacing.marginMobile, note: "Single/2-col" }
    ];
    const gKids = [];
    bpSpecs.forEach((bp, idx) => {
      const gy = curY + 20 + idx * 100;
      const boxW = halfW - 40;
      const colSpan = Math.floor((boxW - (bp.cols - 1) * 6) / bp.cols);
      gKids.push(
        text(pIdx, `BP ${bp.label}`, `${bp.label}  \u2014  ${bp.cols} columns \xB7 ${bp.gutter}px gutter \xB7 ${bp.margin}px margin \xB7 ${bp.note}`, gridX + 20, gy, boxW, 16, {
          fontWeight: 600,
          fontSize: 11.5,
          color: CHROME.ink
        })
      );
      for (let c = 0; c < bp.cols; c++) {
        gKids.push(
          rect(pIdx, `Col ${bp.cols}-${c}`, gridX + 20 + c * (colSpan + 6), gy + 24, colSpan, 52, {
            fill: roleHex("primary"),
            fillVar: sysColorVarId("primary"),
            fillOpacity: 0.16,
            radius: 4
          })
        );
      }
    });
    kids.push(frame(pIdx, "Grids Card", gridX, curY, halfW, 324, { fill: CHROME.subtleBg, stroke: CHROME.sheetBorder, radius: 16, children: gKids }));
    curY += 360;
    kids.push(...sectionLabel(pIdx, pad, curY, "Elevation Levels 0 \u2013 5 (Effect Styles + Tonal Surface Shift)"));
    curY += 34;
    const elW = Math.floor((innerW - 20 * 5) / 6);
    spec.elevation.forEach((el, idx) => {
      const ex = pad + idx * (elW + 20);
      kids.push(
        frame(pIdx, `Elevation ${el.level}`, ex, curY, elW, 132, {
          fill: roleHex(idx <= 1 ? "surface-container-lowest" : idx <= 3 ? "surface-container-low" : "surface-container"),
          stroke: el.level === 0 ? CHROME.sheetBorder : void 0,
          radius: 16,
          effects: elevEffect(el.level),
          effectStyleId: el.level > 0 ? `S:effect:elev-${el.level}` : void 0,
          children: [
            text(pIdx, `El Title ${el.level}`, `Level ${el.level}`, ex + 18, curY + 20, elW - 36, 20, { fontWeight: 700, fontSize: 14, color: CHROME.ink }),
            text(pIdx, `El Name ${el.level}`, el.name, ex + 18, curY + 42, elW - 36, 16, { fontSize: 11.5, color: CHROME.inkSecondary }),
            text(
              pIdx,
              `El Spec ${el.level}`,
              el.level === 0 ? "Flat \xB7 no shadow" : `y:${el.y} blur:${el.blur} a:${el.alpha}`,
              ex + 18,
              curY + 94,
              elW - 36,
              16,
              { fontSize: 10, color: CHROME.inkMuted }
            )
          ]
        })
      );
    });
    curY += 172;
    kids.push(...sectionLabel(pIdx, pad, curY, "State Layers & Motion Posture"));
    curY += 32;
    const states = [
      { name: "Enabled", pct: "0%", op: 0 },
      { name: "Hover", pct: "+8%", op: 0.08 },
      { name: "Focus", pct: "+10%", op: 0.1 },
      { name: "Pressed", pct: "+10%", op: 0.14 },
      { name: "Disabled", pct: "38%", op: 0.38 }
    ];
    const stW = Math.floor((halfW - 12 * 4) / 5);
    states.forEach((st, idx) => {
      const sx = pad + idx * (stW + 12);
      kids.push(
        frame(pIdx, `State ${st.name}`, sx, curY, stW, 96, {
          fill: roleHex("surface-container-low"),
          stroke: CHROME.sheetBorder,
          radius: 12,
          children: [
            ...st.op > 0 ? [rect(pIdx, `Overlay ${st.name}`, sx, curY, stW, 96, { fill: roleHex("primary"), fillVar: sysColorVarId("primary"), fillOpacity: st.op, radius: 12 })] : [],
            text(pIdx, `St Name ${st.name}`, st.name, sx + 12, curY + 24, stW - 24, 18, { fontWeight: 700, fontSize: 12, color: CHROME.ink }),
            text(pIdx, `St Pct ${st.name}`, st.pct, sx + 12, curY + 48, stW - 24, 16, { fontSize: 11, color: CHROME.inkSecondary })
          ]
        })
      );
    });
    kids.push(
      frame(pIdx, "Motion Card", gridX, curY, halfW, 96, {
        fill: CHROME.subtleBg,
        stroke: CHROME.sheetBorder,
        radius: 12,
        children: [
          text(pIdx, "Motion Head", `MOTION POSTURE  \xB7  ${spec.motion.posture}`, gridX + 20, curY + 16, halfW - 40, 18, { fontWeight: 700, fontSize: 11, color: CHROME.ink }),
          text(
            pIdx,
            "Motion Easing",
            `Emphasized: ${spec.motion.easingEmphasized}  \xB7  Standard: ${spec.motion.easingStandard}`,
            gridX + 20,
            curY + 42,
            halfW - 40,
            16,
            { fontSize: 11, color: CHROME.inkSecondary }
          ),
          text(
            pIdx,
            "Motion Durations",
            `Short: ${spec.motion.durationShort}ms   \xB7   Medium: ${spec.motion.durationMedium}ms   \xB7   Long: ${spec.motion.durationLong}ms`,
            gridX + 20,
            curY + 64,
            halfW - 40,
            16,
            { fontWeight: 600, fontSize: 11, color: CHROME.inkMuted }
          )
        ]
      })
    );
    p3Kids.push(
      frame(pIdx, "03 \xB7 Shape Space Elevation Sheet", 0, 0, W, curY + 96 + pad, {
        fill: CHROME.sheetBg,
        stroke: CHROME.sheetBorder,
        radius: 24,
        children: kids
      })
    );
  }
  const p4Kids = [];
  {
    const pIdx = 5;
    const W = 1600;
    const pad = 64;
    const innerW = W - pad * 2;
    const kids = [
      ...sheetHeader(
        pIdx,
        pad,
        pad,
        innerW,
        "04 \xB7 BRAND & IMAGERY",
        "Brand Lockups & Art Direction",
        "Wordmark contrast checks across Light, Dark, and Primary grounds, plus photography aspect-ratio and scrim rules."
      )
    ];
    let curY = pad + 140;
    kids.push(...sectionLabel(pIdx, pad, curY, "Brand Wordmark Across Grounds (Clear-Space & Contrast Check)"));
    curY += 34;
    const groundCards = [
      { label: "LIGHT SURFACE", bg: roleHex("surface", "light"), fg: roleHex("on-surface", "light"), sub: roleHex("primary", "light"), bgVar: sysColorVarId("surface") },
      { label: "DARK SURFACE", bg: roleHex("surface", "dark"), fg: roleHex("on-surface", "dark"), sub: roleHex("primary", "dark"), bgVar: sysColorVarId("surface") },
      { label: "PRIMARY BRAND", bg: roleHex("primary", "light"), fg: roleHex("on-primary", "light"), sub: roleHex("primary-container", "light"), bgVar: sysColorVarId("primary") }
    ];
    const gcW = Math.floor((innerW - 20 * 2) / 3);
    groundCards.forEach((gc, idx) => {
      const gx = pad + idx * (gcW + 20);
      const ratio = contrastRatio(gc.bg, gc.fg);
      kids.push(
        frame(pIdx, `Ground ${gc.label}`, gx, curY, gcW, 200, {
          fill: gc.bg,
          stroke: CHROME.sheetBorder,
          radius: 16,
          children: [
            text(pIdx, "Tag", `${gc.label}  \xB7  ${ratio}:1`, gx + 22, curY + 18, gcW - 44, 14, { fontWeight: 700, fontSize: 10, letterSpacing: 1.2, color: gc.fg, opacity: 0.7 }),
            rect(pIdx, "Clear Space Guide", gx + 32, curY + 54, gcW - 64, 108, { fill: null, stroke: gc.fg, strokeWeight: 1, radius: 8 }),
            text(pIdx, "Wordmark", spec.brandName, gx + 48, curY + 80, gcW - 96, 44, {
              fontFamily: spec.fonts.display.family,
              fontStyle: spec.fonts.display.style,
              fontWeight: 700,
              fontSize: 30,
              lineHeightPx: 36,
              color: gc.fg,
              align: "CENTER"
            }),
            text(pIdx, "Subline", spec.sourceVibeName.toUpperCase(), gx + 48, curY + 126, gcW - 96, 16, {
              fontWeight: 700,
              fontSize: 10,
              letterSpacing: 2,
              color: gc.sub,
              align: "CENTER"
            })
          ]
        })
      );
    });
    curY += 240;
    kids.push(...sectionLabel(pIdx, pad, curY, "Photography Aspect Ratios & Scrim Readability", spec.imagery.treatment));
    curY += 56;
    const imgFrames = [
      { label: "Hero \xB7 16:9 + Bottom Scrim", w: 680, h: 382, img: spec.brandImageKeys[0]?.key || spec.heroImageKey, scrim: true },
      { label: "Editorial Feature \xB7 4:3", w: 410, h: 308, img: spec.brandImageKeys[1]?.key || spec.heroImageKey, scrim: false },
      { label: "Card Thumbnail \xB7 1:1", w: 308, h: 308, img: spec.brandImageKeys[2]?.key || spec.heroImageKey, scrim: false }
    ];
    let ix = pad;
    for (const im of imgFrames) {
      kids.push(
        frame(pIdx, im.label, ix, curY, im.w, im.h, {
          fill: roleHex("surface-container"),
          stroke: CHROME.sheetBorder,
          radius: spec.shape.medium,
          clipsContent: true,
          children: [
            ...im.img ? [rect(pIdx, "Photo", ix, curY, im.w, im.h, { imageRef: im.img })] : [],
            ...im.scrim ? [
              rect(pIdx, "Scrim", ix, curY + im.h - 150, im.w, 150, { fill: "#000000", fillOpacity: 0.62 }),
              text(pIdx, "Scrim Sample", spec.copySamples.heroHeadline.slice(0, 56), ix + 28, curY + im.h - 110, im.w - 56, 44, {
                fontFamily: spec.fonts.display.family,
                fontStyle: spec.fonts.display.style,
                fontWeight: 700,
                fontSize: 28,
                lineHeightPx: 34,
                color: "#FFFFFF"
              }),
              text(pIdx, "Scrim Caption", `Scrim rule: ${spec.imagery.overlayScrim}`, ix + 28, curY + im.h - 46, im.w - 56, 18, {
                fontSize: 11.5,
                color: "#FFFFFF",
                opacity: 0.85
              })
            ] : []
          ]
        }),
        text(pIdx, `Caption ${im.label}`, im.label, ix, curY + im.h + 12, im.w, 18, { fontWeight: 600, fontSize: 12, color: CHROME.inkSecondary })
      );
      ix += im.w + 36;
    }
    let sheetBottom = curY + 440;
    if (spec.brandImageKeys.length > 0) {
      let libY = curY + 436;
      kids.push(...sectionLabel(pIdx, pad, libY, `Session Media Assets (${spec.brandImageKeys.length} embedded from session folder)`));
      libY += 36;
      const cols = 4;
      const gap = 20;
      const thumbW = Math.floor((innerW - gap * (cols - 1)) / cols);
      const thumbH = 196;
      spec.brandImageKeys.slice(0, 8).forEach((asset, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const ax = pad + col * (thumbW + gap);
        const ay = libY + row * (thumbH + 46);
        kids.push(
          frame(pIdx, `Asset ${asset.label}`, ax, ay, thumbW, thumbH, {
            fill: roleHex("surface-container"),
            stroke: CHROME.sheetBorder,
            radius: spec.shape.small,
            clipsContent: true,
            children: [rect(pIdx, `Img ${asset.label}`, ax, ay, thumbW, thumbH, { imageRef: asset.key })]
          }),
          text(pIdx, `Label ${asset.label}`, asset.label.slice(0, 36), ax, ay + thumbH + 8, thumbW, 18, {
            fontWeight: 600,
            fontSize: 11.5,
            color: CHROME.inkSecondary
          })
        );
      });
      const rows = Math.ceil(Math.min(8, spec.brandImageKeys.length) / cols);
      sheetBottom = libY + rows * (thumbH + 46) + 12;
    }
    p4Kids.push(
      frame(pIdx, "04 \xB7 Brand & Imagery Sheet", 0, 0, W, sheetBottom + pad, {
        fill: CHROME.sheetBg,
        stroke: CHROME.sheetBorder,
        radius: 24,
        children: kids
      })
    );
  }
  const pIconsKids = [];
  {
    const pIdx = 8;
    const W = 1600;
    const pad = 64;
    const innerW = W - pad * 2;
    const kids = [
      ...sheetHeader(
        pIdx,
        pad,
        pad,
        innerW,
        "05 \xB7 ICONS",
        "Icon Library",
        "The icons the production pages actually draw, then a functional base set. Every icon is a component; color = icon/color (\u2192 on-surface-variant), size = icon/size (20 \xB7 24 \xB7 40 \xB7 48)."
      )
    ];
    const iconInk = roleHex("on-surface-variant");
    const iconVectors = (icon, x, y, size) => {
      const scale = size / Math.max(icon.viewBox.w, icon.viewBox.h);
      const dx = -icon.viewBox.x * scale + (size - icon.viewBox.w * scale) / 2;
      const dy = -icon.viewBox.y * scale + (size - icon.viewBox.h * scale) / 2;
      return icon.paths.map((p, i) => {
        const node = {
          id: nextId(pIdx),
          name: `${icon.name} \xB7 ${p.mode} ${i + 1}`,
          type: "VECTOR",
          visible: true,
          absoluteBoundingBox: { x, y, width: size, height: size },
          fillGeometry: [{ path: transformPath(p.d, scale, dx, dy), windingRule: "NONZERO" }],
          fills: p.mode === "fill" ? [solid(iconInk, 1, "V:comp:icon:color")] : [],
          strokes: p.mode === "stroke" ? [solid(iconInk, 1, "V:comp:icon:color")] : [],
          strokeWeight: p.mode === "stroke" ? Math.max(0.5, Math.round(p.strokeWidth * scale * 100) / 100) : 0,
          strokeCap: "ROUND",
          strokeJoin: "ROUND"
        };
        return node;
      });
    };
    const iconComponent = (icon, x, y, size) => {
      const node = frame(pIdx, `Icon / ${icon.set === "page" ? "Site" : "Base"} / ${icon.name}`, x, y, size, size, {
        type: "COMPONENT",
        fill: null,
        children: iconVectors(icon, x, y, size)
      });
      componentsMeta[node.id] = {
        key: node.id,
        name: `Icon / ${icon.set === "page" ? "Site" : "Base"} / ${icon.name}`,
        description: icon.set === "page" ? `Drawn on: ${(icon.foundOn || []).join(", ")}` : "Functional base set (lucide, ISC)"
      };
      iconComponentCount++;
      return node;
    };
    let curY = pad + 140;
    kids.push(...sectionLabel(pIdx, pad, curY, "Icon tokens", "icon/size-small 20 \xB7 size-medium 24 (default) \xB7 size-large 40 \xB7 size-extra-large 48 \xB7 icon/stroke-weight \xB7 icon/color \u2192 sys/color/on-surface-variant"));
    curY += 56;
    const sample = spec.icons.find((i) => i.set === "page") || spec.icons[0];
    if (sample) {
      let sx = pad;
      for (const [label, px] of [["20", 20], ["24", 24], ["40", 40], ["48", 48]]) {
        kids.push(
          frame(pIdx, `Size ${label}`, sx, curY, 120, 104, {
            fill: CHROME.subtleBg,
            stroke: CHROME.sheetBorder,
            radius: 12,
            children: [
              ...iconVectors(sample, sx + 60 - px / 2, curY + 40 - px / 2, px),
              text(pIdx, `Size label ${label}`, `${label} px`, sx, curY + 78, 120, 14, { fontWeight: 600, fontSize: 11, color: CHROME.inkSecondary, align: "CENTER" })
            ]
          })
        );
        sx += 136;
      }
      curY += 136;
    }
    const grid = (list, title, note) => {
      if (!list.length) return;
      kids.push(...sectionLabel(pIdx, pad, curY, title, note));
      curY += 56;
      const cols = 10;
      const cellW = Math.floor(innerW / cols);
      const cellH = 104;
      list.forEach((icon, i) => {
        const cx = pad + i % cols * cellW;
        const cy = curY + Math.floor(i / cols) * cellH;
        kids.push(
          rect(pIdx, `Cell ${icon.name}`, cx, cy, cellW - 12, 72, { fill: CHROME.subtleBg, stroke: CHROME.sheetBorder, radius: 10 }),
          iconComponent(icon, cx + (cellW - 12) / 2 - 12, cy + 24, 24),
          text(pIdx, `Name ${icon.name}`, icon.name.slice(0, 22), cx, cy + 78, cellW - 12, 14, { fontSize: 10.5, color: CHROME.inkSecondary, align: "CENTER" })
        );
      });
      curY += Math.ceil(list.length / cols) * cellH + 24;
    };
    const pageIcons = spec.icons.filter((i) => i.set === "page");
    grid(
      pageIcons,
      `Drawn on the production pages (${pageIcons.length})`,
      pageIcons.length ? "Found small (\u2264 72 px) as inline <svg> or <img *.svg> on the pages this system was measured from." : ""
    );
    if (!pageIcons.length) {
      kids.push(...sectionLabel(pIdx, pad, curY, "Drawn on the production pages (0)", "The pages draw no icons of their own \u2014 every icon below comes from the base set."));
      curY += 64;
    }
    grid(spec.icons.filter((i) => i.set === "base"), `Functional base set (${spec.icons.filter((i) => i.set === "base").length})`, "Navigation, contact, booking and status jobs \u2014 lucide geometry (ISC), stroke 2 on a 24 grid.");
    pIconsKids.push(
      frame(pIdx, "05 \xB7 Icons Sheet", 0, 0, W, curY + pad, {
        fill: CHROME.sheetBg,
        stroke: CHROME.sheetBorder,
        radius: 24,
        children: kids
      })
    );
  }
  const p5Kids = [];
  let componentSetCount = 0;
  let componentCount = 0;
  {
    const pIdx = 6;
    const W = 1600;
    const pad = 64;
    const innerW = W - pad * 2;
    const kids = [
      ...sheetHeader(
        pIdx,
        pad,
        pad,
        innerW,
        "06 \xB7 COMPONENTS",
        "Component Library (Variant Matrices)",
        "Editable FigCraft Component Sets organized the Material 3 way: Variant rows \xD7 State columns, bound to semantic & component tokens."
      )
    ];
    const btnRadius = spec.shape.dominantRadius >= 20 ? spec.shape.full : spec.shape.dominantRadius <= 2 ? 0 : spec.shape.small;
    const cardRadius = spec.shape.dominantRadius <= 2 ? spec.shape.extraSmall : spec.shape.medium;
    let curY = pad + 140;
    kids.push(
      ...sectionLabel(
        pIdx,
        pad,
        curY,
        "Buttons  \xB7  Component Set (Style \xD7 State)",
        "Use Filled for the single primary CTA per section, Tonal for secondary emphasis, Outlined for medium emphasis, Text for inline actions."
      )
    );
    curY += 54;
    const btnStyles = ["Filled", "Tonal", "Outlined", "Text"];
    const btnStates = ["Enabled", "Hover", "Focused", "Pressed", "Disabled"];
    const btnSetX = pad;
    const btnSetY = curY;
    const btnSetW = 1040;
    const btnSetH = 316;
    const btnVariants = [];
    const btnSetId = nextId(pIdx);
    componentSetCount++;
    componentSetsMeta[btnSetId] = { key: btnSetId, name: "Button", description: "M3 Button component set (Style \xD7 State)" };
    let primaryFilledComponentId = "";
    btnStyles.forEach((st, rIdx) => {
      btnStates.forEach((state, cIdx) => {
        const bx = btnSetX + 24 + cIdx * 198;
        const by = btnSetY + 24 + rIdx * 68;
        const bw = 176;
        const bh = 46;
        const isDis = state === "Disabled";
        const isFocus = state === "Focused";
        const isHover = state === "Hover";
        const isPress = state === "Pressed";
        let fill = roleHex("primary");
        let fillVar = "V:comp:btn:filled-bg";
        let fg = roleHex("on-primary");
        let fgVar = "V:comp:btn:filled-fg";
        let stroke;
        let strokeVar;
        if (st === "Tonal") {
          fill = roleHex("secondary-container");
          fillVar = "V:comp:btn:tonal-bg";
          fg = roleHex("on-secondary-container");
          fgVar = "V:comp:btn:tonal-fg";
        } else if (st === "Outlined") {
          fill = null;
          fillVar = void 0;
          fg = roleHex("primary");
          fgVar = sysColorVarId("primary");
          stroke = roleHex("outline");
          strokeVar = sysColorVarId("outline");
        } else if (st === "Text") {
          fill = null;
          fillVar = void 0;
          fg = roleHex("primary");
          fgVar = sysColorVarId("primary");
        }
        const comp2 = frame(pIdx, `Style=${st}, State=${state}`, bx, by, bw, bh, {
          type: "COMPONENT",
          fill,
          fillVar,
          fillOpacity: isDis ? 0.32 : isHover ? 0.92 : isPress ? 0.84 : 1,
          stroke: isFocus ? roleHex("primary") : stroke,
          strokeVar: isFocus ? sysColorVarId("primary") : strokeVar,
          strokeWeight: isFocus ? 2 : stroke ? 1.25 : 0,
          radius: btnRadius,
          radiusVar: "V:comp:btn:radius",
          effects: st === "Filled" && isHover ? elevEffect(1) : [],
          children: [
            text(pIdx, "Label", rIdx === 0 && cIdx === 0 ? spec.copySamples.primaryCta.slice(0, 18) : `${st} \xB7 ${state}`, bx + 12, by + 15, bw - 24, 18, {
              fontFamily: spec.fonts.body.family,
              fontWeight: 600,
              fontSize: 13,
              lineHeightPx: 18,
              color: fg,
              colorVar: fgVar,
              opacity: isDis ? 0.45 : 1,
              align: "CENTER"
            })
          ]
        });
        const cid = comp2.id;
        if (st === "Filled" && state === "Enabled") primaryFilledComponentId = cid;
        componentCount++;
        componentsMeta[cid] = { key: cid, name: `Style=${st}, State=${state}`, componentSetId: btnSetId, description: "" };
        btnVariants.push(comp2);
      });
    });
    kids.push({
      id: btnSetId,
      name: "Button",
      type: "COMPONENT_SET",
      visible: true,
      absoluteBoundingBox: { x: btnSetX, y: btnSetY, width: btnSetW, height: btnSetH },
      clipsContent: false,
      fills: [solid(CHROME.subtleBg)],
      strokes: [solid("#9747FF", 0.45)],
      strokeWeight: 1,
      cornerRadius: 16,
      effects: [],
      children: btnVariants
    });
    const anatX = pad + btnSetW + 24;
    const anatW = innerW - btnSetW - 24;
    kids.push(
      frame(pIdx, "Button Redline Anatomy", anatX, btnSetY, anatW, btnSetH, {
        fill: CHROME.subtleBg,
        stroke: CHROME.sheetBorder,
        radius: 16,
        children: [
          text(pIdx, "Anat Head", "ANATOMY & TOKENS", anatX + 24, btnSetY + 22, anatW - 48, 16, { fontWeight: 700, fontSize: 10, letterSpacing: 1.4, color: CHROME.inkMuted }),
          // Annotated button diagram
          rect(pIdx, "Pad Left", anatX + 48, btnSetY + 74, 24, 46, { fill: CHROME.redline, fillOpacity: 0.18 }),
          rect(pIdx, "Pad Right", anatX + 236, btnSetY + 74, 24, 46, { fill: CHROME.redline, fillOpacity: 0.18 }),
          rect(pIdx, "Demo Btn", anatX + 48, btnSetY + 74, 212, 46, {
            fill: roleHex("primary"),
            fillVar: sysColorVarId("primary"),
            fillOpacity: 0.9,
            radius: btnRadius
          }),
          text(pIdx, "Demo Label", spec.copySamples.primaryCta.slice(0, 18), anatX + 72, btnSetY + 89, 164, 18, {
            fontWeight: 600,
            fontSize: 13,
            color: roleHex("on-primary"),
            align: "CENTER"
          }),
          text(pIdx, "Spec 1", `Height: 46px (min touch 44px)`, anatX + 24, btnSetY + 148, anatW - 48, 18, { fontWeight: 600, fontSize: 12, color: CHROME.ink }),
          text(pIdx, "Spec 2", `Padding X: 24px (--md-sys-space-lg)`, anatX + 24, btnSetY + 174, anatW - 48, 18, { fontSize: 12, color: CHROME.inkSecondary }),
          text(pIdx, "Spec 3", `Radius: ${btnRadius}px (--md-comp-button-shape)`, anatX + 24, btnSetY + 200, anatW - 48, 18, { fontSize: 12, color: CHROME.inkSecondary }),
          text(pIdx, "Spec 4", `Type: Label Large \xB7 14px / 600`, anatX + 24, btnSetY + 226, anatW - 48, 18, { fontSize: 12, color: CHROME.inkSecondary }),
          text(pIdx, "Spec 5", `Fill: --md-comp-button-filled-container-color`, anatX + 24, btnSetY + 252, anatW - 48, 18, { fontSize: 11.5, color: CHROME.redline })
        ]
      })
    );
    curY += btnSetH + 44;
    kids.push(...sectionLabel(pIdx, pad, curY, "Cards  \xB7  Component Set (Elevated / Filled / Outlined)"));
    curY += 34;
    const cardSetId = nextId(pIdx);
    componentSetCount++;
    componentSetsMeta[cardSetId] = { key: cardSetId, name: "Card", description: "M3 Card surfaces" };
    const cardW = 450;
    const cardH = 220;
    const cardSpecs = [
      { variant: "Elevated", fill: roleHex("surface-container-low"), stroke: void 0, elev: 2 },
      { variant: "Filled", fill: roleHex("surface-container-high"), stroke: void 0, elev: 0 },
      { variant: "Outlined", fill: roleHex("surface"), stroke: roleHex("outline-variant"), elev: 0 }
    ];
    const cardVariants = cardSpecs.map((cs, idx) => {
      const cx = pad + 24 + idx * (cardW + 24);
      const cy = curY + 24;
      const comp2 = frame(pIdx, `Variant=${cs.variant}`, cx, cy, cardW, cardH, {
        type: "COMPONENT",
        fill: cs.fill,
        stroke: cs.stroke,
        radius: cardRadius,
        radiusVar: "V:comp:card:radius",
        effects: cs.elev ? elevEffect(cs.elev) : [],
        effectStyleId: cs.elev ? `S:effect:elev-${cs.elev}` : void 0,
        children: [
          text(pIdx, "Eyebrow", `${cs.variant.toUpperCase()}  \xB7  ${spec.copySamples.cardEyebrow.toUpperCase()}`, cx + 24, cy + 22, cardW - 48, 14, {
            fontFamily: spec.fonts.mono.family,
            fontWeight: 700,
            fontSize: 10.5,
            letterSpacing: 1.4,
            color: roleHex("primary"),
            colorVar: sysColorVarId("primary")
          }),
          text(pIdx, "Card Title", spec.copySamples.cardTitle, cx + 24, cy + 46, cardW - 48, 30, {
            fontFamily: spec.fonts.display.family,
            fontStyle: spec.fonts.display.style,
            fontWeight: 700,
            fontSize: 22,
            lineHeightPx: 28,
            color: roleHex("on-surface"),
            colorVar: sysColorVarId("on-surface")
          }),
          text(pIdx, "Card Body", spec.copySamples.cardBody.slice(0, 128), cx + 24, cy + 86, cardW - 48, 66, {
            fontFamily: spec.fonts.body.family,
            fontStyle: spec.fonts.body.style,
            fontSize: 14,
            lineHeightPx: 21,
            color: roleHex("on-surface-variant"),
            colorVar: sysColorVarId("on-surface-variant")
          }),
          text(pIdx, "Card Meta", spec.copySamples.cardMeta, cx + 24, cy + 174, cardW - 48, 22, {
            fontFamily: spec.fonts.mono.family,
            fontWeight: 700,
            fontSize: 13,
            color: roleHex("primary"),
            colorVar: sysColorVarId("primary")
          })
        ]
      });
      const cid = comp2.id;
      componentCount++;
      componentsMeta[cid] = { key: cid, name: `Variant=${cs.variant}`, componentSetId: cardSetId, description: "" };
      return comp2;
    });
    kids.push({
      id: cardSetId,
      name: "Card",
      type: "COMPONENT_SET",
      visible: true,
      absoluteBoundingBox: { x: pad, y: curY, width: innerW, height: cardH + 48 },
      clipsContent: false,
      fills: [solid(CHROME.subtleBg)],
      strokes: [solid("#9747FF", 0.45)],
      strokeWeight: 1,
      cornerRadius: 16,
      effects: [],
      children: cardVariants
    });
    curY += cardH + 92;
    const leftSetW = 860;
    const rightSetX = pad + leftSetW + 24;
    const rightSetW = innerW - leftSetW - 24;
    kids.push(...sectionLabel(pIdx, pad, curY, "Form Inputs  \xB7  Component Set (Default / Focused / Error / Disabled)"));
    kids.push(...sectionLabel(pIdx, rightSetX, curY, "Chips & Badges  \xB7  Component Set"));
    curY += 34;
    const inputSetId = nextId(pIdx);
    componentSetCount++;
    componentSetsMeta[inputSetId] = { key: inputSetId, name: "Text Input", description: "M3 Outlined Text Field" };
    const inputStates = [
      { state: "Default", border: roleHex("outline"), labelColor: roleHex("on-surface-variant"), value: "guest@domain.com", helper: "Supporting text" },
      { state: "Focused", border: roleHex("primary"), labelColor: roleHex("primary"), value: "hello@brand.com|", helper: "Active focus ring (2px)" },
      { state: "Error", border: roleHex("error"), labelColor: roleHex("error"), value: "invalid@", helper: "Enter a valid email address" },
      { state: "Disabled", border: roleHex("outline-variant"), labelColor: roleHex("on-surface-variant"), value: "Disabled value", helper: "Read-only field" }
    ];
    const inputVariants = inputStates.map((st, idx) => {
      const ix = pad + 20 + idx * 206;
      const iy = curY + 24;
      const comp2 = frame(pIdx, `State=${st.state}`, ix, iy, 192, 92, {
        type: "COMPONENT",
        fill: null,
        children: [
          text(pIdx, "Label", `Label \xB7 ${st.state}`, ix, iy, 192, 16, { fontWeight: 600, fontSize: 11, color: st.labelColor, opacity: st.state === "Disabled" ? 0.5 : 1 }),
          rect(pIdx, "Field Box", ix, iy + 20, 192, 44, {
            fill: roleHex("surface"),
            stroke: st.border,
            strokeWeight: st.state === "Focused" || st.state === "Error" ? 2 : 1,
            radius: spec.shape.extraSmall
          }),
          text(pIdx, "Value", st.value, ix + 12, iy + 34, 168, 18, { fontSize: 13, color: roleHex("on-surface"), opacity: st.state === "Disabled" ? 0.45 : 1 }),
          text(pIdx, "Helper", st.helper, ix, iy + 70, 192, 14, { fontSize: 10.5, color: st.labelColor })
        ]
      });
      const cid = comp2.id;
      componentCount++;
      componentsMeta[cid] = { key: cid, name: `State=${st.state}`, componentSetId: inputSetId, description: "" };
      return comp2;
    });
    kids.push({
      id: inputSetId,
      name: "Text Input",
      type: "COMPONENT_SET",
      visible: true,
      absoluteBoundingBox: { x: pad, y: curY, width: leftSetW, height: 140 },
      clipsContent: false,
      fills: [solid(CHROME.subtleBg)],
      strokes: [solid("#9747FF", 0.45)],
      strokeWeight: 1,
      cornerRadius: 16,
      effects: [],
      children: inputVariants
    });
    const chipSetId = nextId(pIdx);
    componentSetCount++;
    componentSetsMeta[chipSetId] = { key: chipSetId, name: "Chip", description: "M3 Filter / Assist Chips" };
    const chipSpecs = [
      { variant: "Primary", bg: roleHex("primary"), fg: roleHex("on-primary"), stroke: void 0 },
      { variant: "Tonal", bg: roleHex("secondary-container"), fg: roleHex("on-secondary-container"), stroke: void 0 },
      { variant: "Tertiary", bg: roleHex("tertiary-container"), fg: roleHex("on-tertiary-container"), stroke: void 0 },
      { variant: "Outlined", bg: roleHex("surface"), fg: roleHex("on-surface"), stroke: roleHex("outline") }
    ];
    const chipVariants = chipSpecs.map((cs, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const cx = rightSetX + 24 + col * 260;
      const cy = curY + 26 + row * 50;
      const comp2 = frame(pIdx, `Variant=${cs.variant}`, cx, cy, 236, 36, {
        type: "COMPONENT",
        fill: cs.bg,
        stroke: cs.stroke,
        radius: 999,
        children: [
          text(pIdx, "Chip Label", `${cs.variant} Badge`, cx + 14, cy + 10, 208, 16, { fontWeight: 600, fontSize: 12, color: cs.fg, align: "CENTER" })
        ]
      });
      const cid = comp2.id;
      componentCount++;
      componentsMeta[cid] = { key: cid, name: `Variant=${cs.variant}`, componentSetId: chipSetId, description: "" };
      return comp2;
    });
    kids.push({
      id: chipSetId,
      name: "Chip",
      type: "COMPONENT_SET",
      visible: true,
      absoluteBoundingBox: { x: rightSetX, y: curY, width: rightSetW, height: 140 },
      clipsContent: false,
      fills: [solid(CHROME.subtleBg)],
      strokes: [solid("#9747FF", 0.45)],
      strokeWeight: 1,
      cornerRadius: 16,
      effects: [],
      children: chipVariants
    });
    curY += 184;
    kids.push(...sectionLabel(pIdx, pad, curY, "Navigation Bar (Component)  &  Live Instance Ground Check"));
    curY += 34;
    const navComp = frame(pIdx, "Navigation Bar", pad, curY, innerW, 76, {
      type: "COMPONENT",
      fill: roleHex("surface"),
      fillVar: sysColorVarId("surface"),
      stroke: roleHex("outline-variant"),
      strokeVar: sysColorVarId("outline-variant"),
      radius: 12,
      children: [
        text(pIdx, "Brand", spec.brandName, pad + 32, curY + 24, 300, 28, {
          fontFamily: spec.fonts.display.family,
          fontStyle: spec.fonts.display.style,
          fontWeight: 700,
          fontSize: 22,
          color: roleHex("on-surface"),
          colorVar: sysColorVarId("on-surface")
        }),
        ...spec.copySamples.navItems.slice(0, 5).map(
          (item, idx) => text(pIdx, `Nav ${item}`, item, pad + 420 + idx * 140, curY + 29, 130, 18, {
            fontFamily: spec.fonts.body.family,
            fontWeight: 500,
            fontSize: 14,
            color: roleHex("on-surface-variant"),
            colorVar: sysColorVarId("on-surface-variant")
          })
        ),
        {
          id: nextId(pIdx),
          name: "Nav CTA Instance",
          type: "INSTANCE",
          componentId: primaryFilledComponentId,
          visible: true,
          absoluteBoundingBox: { x: pad + innerW - 204, y: curY + 15, width: 176, height: 46 },
          fills: [solid(roleHex("primary"), 1, "V:comp:btn:filled-bg")],
          strokes: [],
          cornerRadius: btnRadius,
          children: [
            text(pIdx, "Label", spec.copySamples.primaryCta.slice(0, 18), pad + innerW - 192, curY + 30, 152, 18, {
              fontFamily: spec.fonts.body.family,
              fontWeight: 600,
              fontSize: 13,
              color: roleHex("on-primary"),
              colorVar: "V:comp:btn:filled-fg",
              align: "CENTER"
            })
          ]
        }
      ]
    });
    componentCount++;
    componentsMeta[navComp.id] = { key: navComp.id, name: "Navigation Bar", description: "Top site navigation bar" };
    kids.push(navComp);
    p5Kids.push(
      frame(pIdx, "06 \xB7 Components Sheet", 0, 0, W, curY + 110 + pad, {
        fill: CHROME.sheetBg,
        stroke: CHROME.sheetBorder,
        radius: 24,
        children: kids
      })
    );
  }
  const p6Kids = [];
  {
    const pIdx = 7;
    const W = 1440;
    let y = 0;
    const heroMode = spec.isDarkFirst ? "dark" : "light";
    const heroBg = roleHex("surface", heroMode);
    const heroInk = roleHex("on-surface", heroMode);
    const heroMuted = roleHex("on-surface-variant", heroMode);
    const heroPrimary = roleHex("primary", heroMode);
    const heroOnPrimary = roleHex("on-primary", heroMode);
    const heroOutline = roleHex("outline", heroMode);
    p6Kids.push(
      frame(pIdx, "Pattern / 01 \xB7 Hero Band", 0, y, W, 540, {
        fill: heroBg,
        fillVar: sysColorVarId("surface"),
        stroke: CHROME.sheetBorder,
        clipsContent: true,
        explicitModes: spec.isDarkFirst ? { [COL_SYS_COLOR]: MODE_DARK } : void 0,
        children: [
          ...spec.heroImageKey ? [
            rect(pIdx, "Hero Photo", 760, y, 680, 540, { imageRef: spec.heroImageKey }),
            rect(pIdx, "Hero Photo Scrim", 760, y, 680, 540, { fill: "#000000", fillOpacity: 0.14 })
          ] : [rect(pIdx, "Hero Visual Slot", 760, y + 48, 616, 444, { fill: roleHex("primary-container", heroMode), fillVar: sysColorVarId("primary-container"), radius: 20 })],
          text(pIdx, "Hero Eyebrow", spec.copySamples.heroEyebrow.toUpperCase(), 80, y + 84, 620, 18, {
            fontFamily: spec.fonts.mono.family,
            fontWeight: 700,
            fontSize: 12,
            letterSpacing: 2,
            color: heroPrimary,
            colorVar: sysColorVarId("primary")
          }),
          text(pIdx, "Hero H1", spec.copySamples.heroHeadline, 80, y + 120, 620, 150, {
            fontFamily: spec.fonts.display.family,
            fontStyle: spec.fonts.display.style,
            fontWeight: 700,
            fontSize: 56,
            lineHeightPx: 64,
            letterSpacing: -1,
            color: heroInk,
            colorVar: sysColorVarId("on-surface"),
            textStyleId: "S:text:display-large"
          }),
          text(pIdx, "Hero Body", spec.copySamples.heroSubhead, 80, y + 292, 580, 84, {
            fontFamily: spec.fonts.body.family,
            fontStyle: spec.fonts.body.style,
            fontSize: 18,
            lineHeightPx: 28,
            color: heroMuted,
            colorVar: sysColorVarId("on-surface-variant"),
            textStyleId: "S:text:body-large"
          }),
          rect(pIdx, "Primary CTA", 80, y + 408, 200, 50, { fill: heroPrimary, fillVar: sysColorVarId("primary"), radius: spec.shape.dominantRadius >= 20 ? 999 : spec.shape.small }),
          text(pIdx, "Primary CTA Label", spec.copySamples.primaryCta, 80, y + 424, 200, 18, {
            fontFamily: spec.fonts.body.family,
            fontWeight: 600,
            fontSize: 14,
            color: heroOnPrimary,
            colorVar: sysColorVarId("on-primary"),
            align: "CENTER"
          }),
          rect(pIdx, "Secondary CTA", 296, y + 408, 190, 50, { fill: null, stroke: heroOutline, strokeVar: sysColorVarId("outline"), strokeWeight: 1.5, radius: spec.shape.dominantRadius >= 20 ? 999 : spec.shape.small }),
          text(pIdx, "Secondary CTA Label", spec.copySamples.secondaryCta, 296, y + 424, 190, 18, {
            fontFamily: spec.fonts.body.family,
            fontWeight: 600,
            fontSize: 14,
            color: heroInk,
            colorVar: sysColorVarId("on-surface"),
            align: "CENTER"
          })
        ]
      })
    );
    y += 600;
    p6Kids.push(
      frame(pIdx, "Pattern / 02 \xB7 Pull-Quote & Stats Band", 0, y, W, 320, {
        fill: roleHex("primary"),
        fillVar: sysColorVarId("primary"),
        children: [
          text(pIdx, "Quote Eyebrow", "BRAND VOICE", 80, y + 48, 300, 16, {
            fontFamily: spec.fonts.mono.family,
            fontWeight: 700,
            fontSize: 11,
            letterSpacing: 2,
            color: roleHex("on-primary"),
            opacity: 0.72
          }),
          text(pIdx, "Pull Quote", `"${spec.copySamples.pullQuote.slice(0, 180)}"`, 80, y + 80, 780, 140, {
            fontFamily: spec.fonts.display.family,
            fontStyle: spec.fonts.display.style,
            fontWeight: 700,
            fontSize: 28,
            lineHeightPx: 40,
            color: roleHex("on-primary"),
            colorVar: sysColorVarId("on-primary")
          }),
          text(pIdx, "Quote Author", `\u2014 ${spec.copySamples.quoteAuthor}`, 80, y + 244, 500, 20, {
            fontFamily: spec.fonts.mono.family,
            fontSize: 13,
            color: roleHex("on-primary"),
            opacity: 0.8
          }),
          ...spec.copySamples.stats.slice(0, 3).flatMap((st, idx) => {
            const sx = 920 + idx * 156;
            return [
              text(pIdx, `Stat Val ${idx}`, st.value, sx, y + 104, 144, 48, {
                fontFamily: spec.fonts.display.family,
                fontWeight: 700,
                fontSize: 38,
                color: roleHex("on-primary")
              }),
              text(pIdx, `Stat Label ${idx}`, st.label.toUpperCase(), sx, y + 160, 144, 32, {
                fontFamily: spec.fonts.mono.family,
                fontSize: 11,
                letterSpacing: 1,
                color: roleHex("on-primary"),
                opacity: 0.75
              })
            ];
          })
        ]
      })
    );
    y += 380;
    p6Kids.push(
      frame(pIdx, "Pattern / 03 \xB7 Footer Band", 0, y, W, 180, {
        fill: roleHex("surface", "dark"),
        children: [
          text(pIdx, "Footer Brand", spec.brandName, 80, y + 48, 400, 32, {
            fontFamily: spec.fonts.display.family,
            fontWeight: 700,
            fontSize: 24,
            color: roleHex("on-surface", "dark")
          }),
          text(pIdx, "Footer Note", spec.copySamples.footerNote, 80, y + 96, 840, 22, {
            fontFamily: spec.fonts.body.family,
            fontSize: 14,
            color: roleHex("on-surface-variant", "dark")
          }),
          text(pIdx, "Footer System", `tokens.css  \xB7  M3 Design System v${version}`, 1080, y + 96, 280, 20, {
            fontFamily: spec.fonts.mono.family,
            fontSize: 11,
            color: roleHex("on-surface-variant", "dark"),
            align: "RIGHT"
          })
        ]
      })
    );
  }
  const canvasBg = hexToRgba01(CHROME.canvasBg);
  const pages = [
    { id: "0:1", name: "00 \xB7 Cover & Overview", type: "CANVAS", backgroundColor: canvasBg, children: p0Kids },
    { id: "0:2", name: "01 \xB7 Color System", type: "CANVAS", backgroundColor: canvasBg, children: p1Kids },
    { id: "0:3", name: "02 \xB7 Typography", type: "CANVAS", backgroundColor: canvasBg, children: p2Kids },
    { id: "0:4", name: "03 \xB7 Shape, Space & Elevation", type: "CANVAS", backgroundColor: canvasBg, children: p3Kids },
    { id: "0:5", name: "04 \xB7 Brand & Imagery", type: "CANVAS", backgroundColor: canvasBg, children: p4Kids },
    { id: "0:8", name: "05 \xB7 Icons", type: "CANVAS", backgroundColor: canvasBg, children: pIconsKids },
    { id: "0:6", name: "06 \xB7 Components", type: "CANVAS", backgroundColor: canvasBg, children: p5Kids },
    { id: "0:7", name: "07 \xB7 Sections & Patterns", type: "CANVAS", backgroundColor: canvasBg, children: p6Kids }
  ];
  const restJson = {
    name: `${spec.brandName} \xB7 Design System v${version}`,
    document: {
      id: "0:0",
      name: "Document",
      type: "DOCUMENT",
      children: pages
    },
    components: componentsMeta,
    componentSets: componentSetsMeta,
    styles: stylesMeta,
    meta: {
      variableCollections,
      variables,
      collectionOrder,
      variableOrder
    },
    schemaVersion: 0
  };
  return {
    restJson,
    counts: {
      pages: pages.length,
      variables: Object.keys(variables).length,
      collections: Object.keys(variableCollections).length,
      textStyles: Object.values(stylesMeta).filter((s) => s.styleType === "TEXT").length,
      effectStyles: Object.values(stylesMeta).filter((s) => s.styleType === "EFFECT").length,
      componentSets: componentSetCount,
      components: componentCount + iconComponentCount,
      icons: iconComponentCount
    }
  };
}

// lib/canvas/m3-emitters.ts
var import_node_fs2 = require("node:fs");
var import_node_path2 = require("node:path");
function fontStack(family, fallback) {
  const clean2 = family.replace(/['"]/g, "").trim();
  if (!clean2 || clean2 === "system-ui") return fallback;
  return `'${clean2}', ${fallback}`;
}
function emitTokensCss(spec, version = 1) {
  const lines = [];
  lines.push(`/* ============================================================================`);
  lines.push(` * ${spec.brandName} \u2014 Design System Tokens (Material 3 \xB7 3-Tier Architecture)`);
  lines.push(` * Version: v${version} \xB7 Source: ${spec.sourcePage}`);
  lines.push(` * Generated by OskarOS Studio \xB7 Edit visually in figma/design-system.figcraft`);
  lines.push(` * ============================================================================ */`);
  lines.push(``);
  lines.push(`:root {`);
  lines.push(`  /* \u2500\u2500 Tier 1 \xB7 Reference colors (md.ref.palette.*) \u2014 the brand's DEFINED colors \u2500\u2500 */`);
  const refCss = (hex, alpha) => {
    if (alpha >= 0.99) return hex;
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${n >> 16 & 255}, ${n >> 8 & 255}, ${n & 255}, ${alpha})`;
  };
  for (const r of spec.refColors) {
    lines.push(`  --md-ref-palette-${r.id}: ${refCss(r.hex, r.alpha)}; /* ${r.origin === "added" ? "ADDED \u2014 " : ""}${r.source} */`);
  }
  lines.push(``);
  lines.push(`  /* \u2500\u2500 Tier 2 \xB7 System color roles \u2014 Light (md.sys.color.*): aliases onto ref \u2500\u2500 */`);
  for (const r of spec.roles) {
    const comment = r.lightContrast ? ` /* ${r.lightContrast}:1 ${r.lightBadge} with ${r.onRole} */` : "";
    lines.push(`  ${r.cssVar}: var(--md-ref-palette-${r.lightToneRef});${comment}`);
  }
  lines.push(``);
  lines.push(`  /* \u2500\u2500 Tier 2 \xB7 System Typography (M3 5\xD73 Type Scale) \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500 */`);
  lines.push(`  --md-ref-typeface-display: ${fontStack(spec.fonts.display.family, spec.fonts.display.fallback)};`);
  lines.push(`  --md-ref-typeface-body: ${fontStack(spec.fonts.body.family, spec.fonts.body.fallback)};`);
  lines.push(`  --md-ref-typeface-mono: ${fontStack(spec.fonts.mono.family, spec.fonts.mono.fallback)};`);
  for (const t of spec.typeScale) {
    const faceVar = t.fontSlot === "display" ? "var(--md-ref-typeface-display)" : t.fontSlot === "mono" ? "var(--md-ref-typeface-mono)" : "var(--md-ref-typeface-body)";
    lines.push(`  --md-sys-typescale-${t.cssPrefix}-font: ${faceVar};`);
    lines.push(`  --md-sys-typescale-${t.cssPrefix}-weight: ${t.fontWeight};`);
    lines.push(`  --md-sys-typescale-${t.cssPrefix}-size: ${t.clampCss};`);
    lines.push(`  --md-sys-typescale-${t.cssPrefix}-line-height: ${(t.lineHeightDesktop / t.sizeDesktop).toFixed(2)};`);
    lines.push(`  --md-sys-typescale-${t.cssPrefix}-tracking: ${t.letterSpacing}px;`);
  }
  lines.push(``);
  lines.push(`  /* \u2500\u2500 Tier 2 \xB7 Shape, Spacing, Layout Grid & Motion \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500 */`);
  lines.push(`  --md-sys-shape-corner-none: ${spec.shape.none}px;`);
  lines.push(`  --md-sys-shape-corner-extra-small: ${spec.shape.extraSmall}px;`);
  lines.push(`  --md-sys-shape-corner-small: ${spec.shape.small}px;`);
  lines.push(`  --md-sys-shape-corner-medium: ${spec.shape.medium}px;`);
  lines.push(`  --md-sys-shape-corner-large: ${spec.shape.large}px;`);
  lines.push(`  --md-sys-shape-corner-extra-large: ${spec.shape.extraLarge}px;`);
  lines.push(`  --md-sys-shape-corner-full: ${spec.shape.full}px;`);
  for (const s of spec.spacing.scale) {
    lines.push(`  --md-sys-space-${s.token}: ${s.px}px;`);
  }
  lines.push(`  --md-sys-layout-container-max: ${spec.spacing.containerMax}px;`);
  lines.push(`  --md-sys-layout-gutter: ${spec.spacing.gutterDesktop}px;`);
  lines.push(`  --md-sys-layout-margin: ${spec.spacing.marginDesktop}px;`);
  lines.push(``);
  lines.push(`  /* \u2500\u2500 Tier 2 \xB7 Elevation & State Layers \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500 */`);
  for (const e of spec.elevation) {
    const shadow = e.level === 0 ? "none" : `0 ${e.y}px ${e.blur}px ${e.spread}px rgba(0, 0, 0, ${e.alpha.toFixed(2)})`;
    lines.push(`  ${e.cssVar}: ${shadow};`);
  }
  lines.push(`  --md-sys-state-hover-opacity: 0.08;`);
  lines.push(`  --md-sys-state-focus-opacity: 0.10;`);
  lines.push(`  --md-sys-state-pressed-opacity: 0.10;`);
  lines.push(`  --md-sys-state-disabled-opacity: 0.38;`);
  lines.push(`  --md-sys-motion-easing-emphasized: ${spec.motion.easingEmphasized};`);
  lines.push(`  --md-sys-motion-easing-standard: ${spec.motion.easingStandard};`);
  lines.push(`  --md-sys-motion-easing-decelerate: ${spec.motion.easingDecelerate};`);
  lines.push(`  --md-sys-motion-duration-short: ${spec.motion.durationShort}ms;`);
  lines.push(`  --md-sys-motion-duration-medium: ${spec.motion.durationMedium}ms;`);
  lines.push(`  --md-sys-motion-duration-long: ${spec.motion.durationLong}ms;`);
  lines.push(``);
  lines.push(`  /* \u2500\u2500 Tier 3 \xB7 Component tokens (M3: no tier prefix) \u2192 sys \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500 */`);
  const btnShape = spec.shape.dominantRadius >= 20 ? "full" : spec.shape.dominantRadius <= 2 ? "none" : "small";
  const cardShape = spec.shape.dominantRadius <= 2 ? "extra-small" : "medium";
  const comp = [
    ["filled-button-container-color", "var(--md-sys-color-primary)"],
    ["filled-button-label-text-color", "var(--md-sys-color-on-primary)"],
    ["filled-button-container-shape", `var(--md-sys-shape-corner-${btnShape})`],
    ["filled-tonal-button-container-color", "var(--md-sys-color-secondary-container)"],
    ["filled-tonal-button-label-text-color", "var(--md-sys-color-on-secondary-container)"],
    ["outlined-button-outline-color", "var(--md-sys-color-outline)"],
    ["outlined-button-label-text-color", "var(--md-sys-color-primary)"],
    ["text-button-label-text-color", "var(--md-sys-color-primary)"],
    ["filled-card-container-color", "var(--md-sys-color-surface-container-low)"],
    ["elevated-card-container-color", "var(--md-sys-color-surface-container-lowest)"],
    ["outlined-card-outline-color", "var(--md-sys-color-outline-variant)"],
    ["card-container-shape", `var(--md-sys-shape-corner-${cardShape})`],
    ["filter-chip-outline-color", "var(--md-sys-color-outline)"],
    ["filter-chip-selected-container-color", "var(--md-sys-color-secondary-container)"],
    ["outlined-text-field-outline-color", "var(--md-sys-color-outline)"],
    ["outlined-text-field-focus-outline-color", "var(--md-sys-color-primary)"],
    ["outlined-text-field-error-outline-color", "var(--md-sys-color-error)"],
    ["outlined-text-field-input-text-color", "var(--md-sys-color-on-surface)"],
    ["outlined-text-field-container-shape", "var(--md-sys-shape-corner-extra-small)"],
    ["navigation-bar-container-color", "var(--md-sys-color-surface-container)"],
    ["navigation-bar-active-indicator-color", "var(--md-sys-color-secondary-container)"],
    ["navigation-bar-label-text-color", "var(--md-sys-color-on-surface-variant)"],
    ["icon-color", "var(--md-sys-color-on-surface-variant)"],
    ["icon-size", "var(--md-sys-icon-size-medium)"]
  ];
  for (const [k, v] of comp) lines.push(`  --md-${k}: ${v};`);
  lines.push(`  --md-sys-icon-size-small: 20px;`);
  lines.push(`  --md-sys-icon-size-medium: 24px;`);
  lines.push(`  --md-sys-icon-size-large: 40px;`);
  lines.push(`  --md-sys-icon-size-extra-large: 48px;`);
  lines.push(`  --md-sys-icon-stroke-weight: 1.75px;`);
  lines.push(`}`);
  lines.push(``);
  lines.push(`[data-theme="dark"], .md-theme-dark {`);
  for (const r of spec.roles) {
    lines.push(`  ${r.cssVar}: var(--md-ref-palette-${r.darkToneRef});`);
  }
  lines.push(`}`);
  lines.push(``);
  lines.push(`@media (max-width: 1024px) {`);
  lines.push(`  :root {`);
  lines.push(`    --md-sys-layout-gutter: ${spec.spacing.gutterTablet}px;`);
  lines.push(`    --md-sys-layout-margin: ${spec.spacing.marginTablet}px;`);
  lines.push(`  }`);
  lines.push(`}`);
  lines.push(`@media (max-width: 600px) {`);
  lines.push(`  :root {`);
  lines.push(`    --md-sys-layout-gutter: ${spec.spacing.gutterMobile}px;`);
  lines.push(`    --md-sys-layout-margin: ${spec.spacing.marginMobile}px;`);
  lines.push(`  }`);
  lines.push(`}`);
  lines.push(``);
  return lines.join("\n");
}
function cssVarNameFromFigCraft(v) {
  const web = v.codeSyntax?.WEB?.trim();
  if (web) {
    const m = web.match(/^var\((--[^)]+)\)$/);
    if (m) return m[1];
    if (web.startsWith("--")) return web;
  }
  const slug = v.name.toLowerCase().replace(/[^a-z0-9/ -]+/g, "").replace(/[/\s]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  return `--md-${slug}`;
}
function formatVarValue(v, val, allVars) {
  if (val == null) return null;
  if (typeof val === "object" && val.type === "VARIABLE_ALIAS") {
    const target = allVars[val.id];
    if (target) return `var(${cssVarNameFromFigCraft(target)})`;
    return null;
  }
  if (v.resolvedType === "COLOR" && typeof val === "object") {
    const c = val;
    const a = c.a ?? 1;
    if (a >= 0.995) {
      return rgbToHex({ r: Math.round(c.r * 255), g: Math.round(c.g * 255), b: Math.round(c.b * 255) });
    }
    return `rgba(${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)}, ${a.toFixed(2)})`;
  }
  if (v.resolvedType === "FLOAT" && typeof val === "number") {
    const lower = v.name.toLowerCase();
    if (lower.includes("weight") || lower.includes("opacity") || lower.includes("ratio")) {
      return String(Math.round(val * 1e3) / 1e3);
    }
    if (lower.includes("duration")) return `${Math.round(val)}ms`;
    return `${Math.round(val * 100) / 100}px`;
  }
  if (v.resolvedType === "STRING" && typeof val === "string") {
    return val;
  }
  if (v.resolvedType === "BOOLEAN" && typeof val === "boolean") {
    return val ? "1" : "0";
  }
  return null;
}
function emitTokensCssFromFigCraftExport(rawJson, meta) {
  const outer = JSON.parse(rawJson);
  const parsed = typeof outer.text === "string" ? JSON.parse(outer.text) : outer;
  const colls = parsed.meta?.variableCollections || {};
  const vars = parsed.meta?.variables || {};
  const rootLines = [];
  const darkLines = [];
  const tabletLines = [];
  const mobileLines = [];
  let count = 0;
  for (const coll of Object.values(colls)) {
    const defaultMode = coll.defaultModeId || coll.modes[0]?.modeId;
    const darkMode = coll.modes.find((m) => /dark/i.test(m.name))?.modeId;
    const tabletMode = coll.modes.find((m) => /tablet|768/i.test(m.name))?.modeId;
    const mobileMode = coll.modes.find((m) => /mobile|390/i.test(m.name))?.modeId;
    rootLines.push(`  /* \u2500\u2500 ${coll.name} \u2500\u2500 */`);
    const ids = coll.variableIds?.length ? coll.variableIds : Object.keys(vars).filter((id) => vars[id].variableCollectionId === coll.id);
    for (const id of ids) {
      const v = vars[id];
      if (!v) continue;
      const cssName = cssVarNameFromFigCraft(v);
      const defVal = formatVarValue(v, v.valuesByMode?.[defaultMode], vars);
      if (defVal != null) {
        rootLines.push(`  ${cssName}: ${defVal};`);
        count++;
      }
      if (darkMode && darkMode !== defaultMode) {
        const dv = formatVarValue(v, v.valuesByMode?.[darkMode], vars);
        if (dv != null && dv !== defVal) darkLines.push(`  ${cssName}: ${dv};`);
      }
      if (tabletMode && tabletMode !== defaultMode) {
        const tv = formatVarValue(v, v.valuesByMode?.[tabletMode], vars);
        if (tv != null && tv !== defVal) tabletLines.push(`  ${cssName}: ${tv};`);
      }
      if (mobileMode && mobileMode !== defaultMode) {
        const mv = formatVarValue(v, v.valuesByMode?.[mobileMode], vars);
        if (mv != null && mv !== defVal) mobileLines.push(`  ${cssName}: ${mv};`);
      }
    }
    rootLines.push(``);
  }
  const out = [
    `/* ============================================================================`,
    ` * ${meta.brandName} \u2014 Published Design System Tokens (Material 3 \xB7 3-Tier)`,
    ` * Version: v${meta.version} \xB7 Source: ${meta.sourcePage}`,
    ` * Published from figma/design-system.figcraft on ${(/* @__PURE__ */ new Date()).toISOString()}`,
    ` * ============================================================================ */`,
    ``,
    `:root {`,
    ...rootLines,
    `}`
  ];
  if (darkLines.length) {
    out.push(``, `[data-theme="dark"], .md-theme-dark {`, ...darkLines, `}`);
  }
  if (tabletLines.length) {
    out.push(``, `@media (max-width: 1024px) {`, `  :root {`, ...tabletLines.map((l) => "  " + l), `  }`, `}`);
  }
  if (mobileLines.length) {
    out.push(``, `@media (max-width: 600px) {`, `  :root {`, ...mobileLines.map((l) => "  " + l), `  }`, `}`);
  }
  out.push(``);
  return { css: out.join("\n"), variableCount: count };
}
function emitDesignSystemMarkdown(spec, meta) {
  const lines = [];
  lines.push(`# ${spec.brandName} \u2014 Design System (v${meta.version})`);
  lines.push(``);
  lines.push(`> **Canonical Binding:** \`<link rel="stylesheet" href="tokens.css">\` (link BEFORE page overrides)`);
  lines.push(`> **Editable Visual Library:** \`figma/design-system.figcraft\` (8 Material-3-structured pages)`);
  lines.push(`> **Promoted From:** \`${spec.sourcePage}\` (${spec.sourceVibeName}) \xB7 **Updated:** ${meta.publishedAt || meta.generatedAt}`);
  lines.push(``);
  lines.push(`## Agent Rules (CD & WebDev)`);
  lines.push(`1. **Never hardcode hex colors, font stacks, or radii** when a \`--md-sys-*\` or \`--md-comp-*\` token exists in \`tokens.css\`.`);
  lines.push(`2. **Always use paired M3 roles** (\`--md-sys-color-on-primary\` on \`--md-sys-color-primary\`, \`--md-sys-color-on-surface\` on \`--md-sys-color-surface*\`) so WCAG AA/AAA contrast stays guaranteed.`);
  lines.push(`3. **Use the 5-step Surface Container Ladder** (\`surface-container-lowest\` \u2192 \`highest\`) for card/section hierarchy instead of inventing ad-hoc grays.`);
  lines.push(`4. **Follow the 5\xD73 Type Scale** (\`Display\`, \`Headline\`, \`Title\`, \`Body\`, \`Label\` \xD7 \`L/M/S\`).`);
  lines.push(``);
  lines.push(`## Brand Essence & Seeds`);
  lines.push(`- **Mood:** ${spec.mood || "Editorial, deliberate, brand-faithful"}`);
  lines.push(`- **Audience:** ${spec.audience || "Primary target audience"}`);
  if (spec.sourcePages.length) lines.push(`- **Production pages:** ${spec.sourcePages.map((p) => `\`${p}\``).join(", ")}`);
  lines.push(``);
  lines.push(`## 00 \xB7 Reference colors (the brand's defined palette \u2014 nothing generated)`);
  lines.push(`| Token | Value | Defined in | Used by roles |`);
  lines.push(`|---|---|---|---|`);
  for (const r of spec.refColors) {
    const used = spec.roles.filter((x) => x.lightToneRef === r.id || x.darkToneRef === r.id).map((x) => x.role);
    lines.push(`| \`--md-ref-palette-${r.id}\` | \`${r.hex}\`${r.alpha < 0.99 ? ` @ ${Math.round(r.alpha * 100)}%` : ""} | ${r.origin === "added" ? "**added** \u2014 " : ""}${r.source} | ${used.length ? used.join(", ") : "\u2014"} |`);
  }
  lines.push(``);
  lines.push(`## 01 \xB7 Semantic Color Roles (Light / Dark)`);
  lines.push(`| CSS Token | Light \u2192 ref | Dark \u2192 ref | Paired On-Role | Contrast (L / D) |`);
  lines.push(`|---|---|---|---|---|`);
  for (const r of spec.roles) {
    const pair = r.onRole ? `\`${r.onRole}\`` : "\u2014";
    const c = r.lightContrast && r.darkContrast ? `${r.lightContrast}:1 ${r.lightBadge} / ${r.darkContrast}:1 ${r.darkBadge}` : "\u2014";
    lines.push(`| \`${r.cssVar}\` | \`${r.lightToneRef}\` ${r.lightHex} | \`${r.darkToneRef}\` ${r.darkHex} | ${pair} | ${c} |`);
  }
  lines.push(``);
  lines.push(`## 02 \xB7 Typography Scale (5 \xD7 3)`);
  lines.push(`- **Display:** \`${spec.fonts.display.family}\` (\`--md-ref-typeface-display\`)`);
  lines.push(`- **Body:** \`${spec.fonts.body.family}\` (\`--md-ref-typeface-body\`)`);
  lines.push(`- **Mono / Eyebrows:** \`${spec.fonts.mono.family}\` (\`--md-ref-typeface-mono\`)`);
  lines.push(``);
  lines.push(`| Role | Font | Weight | Desktop \u2192 Mobile | Fluid CSS \`clamp()\` |`);
  lines.push(`|---|---|---|---|---|`);
  for (const t of spec.typeScale) {
    lines.push(`| **${t.name}** | ${t.fontFamily} | ${t.fontWeight} | ${t.sizeDesktop}px \u2192 ${t.sizeMobile}px | \`${t.clampCss}\` |`);
  }
  lines.push(``);
  lines.push(`## 03 \xB7 Shape, Spacing & Elevation`);
  lines.push(`- **Corners:** None \`${spec.shape.none}px\` \xB7 XS \`${spec.shape.extraSmall}px\` \xB7 SM \`${spec.shape.small}px\` \xB7 MD \`${spec.shape.medium}px\` \xB7 LG \`${spec.shape.large}px\` \xB7 XL \`${spec.shape.extraLarge}px\` \xB7 Full \`${spec.shape.full}px\``);
  lines.push(`- **Spacing (${spec.spacing.unit}px base):** ${spec.spacing.scale.map((s) => `\`${s.token}\`=${s.px}px`).join(" \xB7 ")}`);
  lines.push(`- **Grid:** Container \`${spec.spacing.containerMax}px\` \xB7 1440 (12 col / ${spec.spacing.gutterDesktop}px gutter) \xB7 768 (8 col / ${spec.spacing.gutterTablet}px) \xB7 390 (4 col / ${spec.spacing.gutterMobile}px)`);
  lines.push(`- **Motion:** ${spec.motion.posture} \xB7 Standard \`${spec.motion.easingStandard}\` (\`${spec.motion.durationMedium}ms\`)`);
  lines.push(`- **Imagery:** ${spec.imagery.treatment}`);
  lines.push(``);
  lines.push(`## 05 \xB7 Component Variants (in \`figma/design-system.figcraft\`)`);
  lines.push(`- **Buttons:** \`Filled\` (1 primary CTA per section), \`Tonal\` (secondary accent), \`Outlined\` (low emphasis), \`Text\` (inline) \xD7 States (\`Enabled / Hover / Focused / Pressed / Disabled\`)`);
  lines.push(`- **Cards:** \`Elevated\`, \`Filled\` (\`surface-container-low\`), \`Outlined\` (\`outline-variant\`)`);
  lines.push(`- **Chips & Badges:** \`Primary\`, \`Secondary\`, \`Tonal\`, \`Outlined\``);
  lines.push(`- **Inputs:** \`Default\`, \`Focused\`, \`Error\`, \`Disabled\``);
  lines.push(`- **Sections:** Hero Band, Editorial 3-Col Grid, Brand Voice Quote + Stats, Primary CTA Band, Footer`);
  lines.push(``);
  lines.push(`## 05 \xB7 Icons (${spec.icons.length})`);
  lines.push(`- Sizes: \`--md-sys-icon-size-small\` 20 \xB7 \`-medium\` 24 (default) \xB7 \`-large\` 40 \xB7 \`-extra-large\` 48 \xB7 color \`--md-icon-color\` \u2192 on-surface-variant`);
  const pageIcons = spec.icons.filter((i) => i.set === "page");
  lines.push(`- Drawn on the production pages: ${pageIcons.length ? pageIcons.map((i) => i.name).join(", ") : "none"}`);
  lines.push(`- Base set (lucide, ISC): ${spec.icons.filter((i) => i.set === "base").map((i) => i.name).join(", ")}`);
  lines.push(``);
  if (meta.driftedPages.length > 0) {
    lines.push(`## Pages Not Yet Bound to \`tokens.css\``);
    for (const p of meta.driftedPages) lines.push(`- \`${p}\``);
    lines.push(``);
  }
  return lines.join("\n");
}
var ROLE_PAIRS = {
  primary: "on-primary",
  "primary-container": "on-primary-container",
  secondary: "on-secondary",
  "secondary-container": "on-secondary-container",
  tertiary: "on-tertiary",
  "tertiary-container": "on-tertiary-container",
  error: "on-error",
  "error-container": "on-error-container",
  surface: "on-surface",
  "surface-dim": "on-surface",
  "surface-bright": "on-surface",
  "surface-container-lowest": "on-surface",
  "surface-container-low": "on-surface",
  "surface-container": "on-surface",
  "surface-container-high": "on-surface",
  "surface-container-highest": "on-surface",
  "inverse-surface": "inverse-on-surface"
};
function resolveColorHex(v, modeId, allVars, colls, depth = 0) {
  if (depth > 8) return null;
  const val = v.valuesByMode?.[modeId] ?? v.valuesByMode?.[colls[v.variableCollectionId]?.defaultModeId];
  if (val == null) return null;
  if (typeof val === "object" && val.type === "VARIABLE_ALIAS") {
    const target = allVars[val.id];
    if (!target) return null;
    const tColl = colls[target.variableCollectionId];
    const tMode = tColl?.defaultModeId || tColl?.modes[0]?.modeId || modeId;
    return resolveColorHex(target, tMode, allVars, colls, depth + 1);
  }
  if (typeof val === "object" && "r" in val) {
    const c = val;
    return rgbToHex({ r: Math.round(c.r * 255), g: Math.round(c.g * 255), b: Math.round(c.b * 255) });
  }
  if (typeof val === "string") {
    const rgb = parseCssColor(val);
    return rgb ? rgbToHex(rgb) : null;
  }
  return null;
}
function emitDesignSystemMarkdownFromFigCraftExport(rawJson, meta, existingMd) {
  const outer = JSON.parse(rawJson);
  const parsed = typeof outer.text === "string" ? JSON.parse(outer.text) : outer;
  const colls = parsed.meta?.variableCollections || {};
  const vars = parsed.meta?.variables || {};
  const prevMood = existingMd?.match(/^\-\s+\*\*Mood:\*\*\s*(.+)$/m)?.[1]?.trim() || "Editorial, deliberate, brand-faithful";
  const prevAudience = existingMd?.match(/^\-\s+\*\*Audience:\*\*\s*(.+)$/m)?.[1]?.trim() || "Primary target audience";
  const prevImagery = existingMd?.match(/^\-\s+\*\*Imagery:\*\*\s*(.+)$/m)?.[1]?.trim() || "Full-bleed editorial photography with contrast scrims.";
  const prevMotion = existingMd?.match(/^\-\s+\*\*Motion:\*\*\s*(.+)$/m)?.[1]?.trim() || "Crisp, purposeful transitions \xB7 respects prefers-reduced-motion";
  const colorRoles = [];
  const hexByRoleLight = /* @__PURE__ */ new Map();
  const hexByRoleDark = /* @__PURE__ */ new Map();
  const typeSizeRows = /* @__PURE__ */ new Map();
  const shapeTokens = [];
  const spaceTokens = [];
  let fontDisplay = meta.fonts.display;
  let fontBody = meta.fonts.body;
  let fontMono = meta.fonts.mono;
  for (const coll of Object.values(colls)) {
    const defaultMode = coll.defaultModeId || coll.modes[0]?.modeId;
    const darkMode = coll.modes.find((m) => /dark/i.test(m.name))?.modeId;
    const tabletMode = coll.modes.find((m) => /tablet|768/i.test(m.name))?.modeId;
    const mobileMode = coll.modes.find((m) => /mobile|390/i.test(m.name))?.modeId;
    const ids = coll.variableIds?.length ? coll.variableIds : Object.keys(vars).filter((id) => vars[id].variableCollectionId === coll.id);
    for (const id of ids) {
      const v = vars[id];
      if (!v) continue;
      const cssVar = cssVarNameFromFigCraft(v);
      if (v.resolvedType === "COLOR" && (cssVar.startsWith("--md-sys-color-") || /^(?:sys\/)?color\//i.test(v.name))) {
        const role = cssVar.startsWith("--md-sys-color-") ? cssVar.replace(/^--md-sys-color-/, "").toLowerCase() : v.name.replace(/^(?:sys\/)?color\//i, "").toLowerCase();
        const lightHex = resolveColorHex(v, defaultMode, vars, colls) || "#000000";
        const darkHex = (darkMode ? resolveColorHex(v, darkMode, vars, colls) : null) || lightHex;
        colorRoles.push({ role, cssVar, lightHex, darkHex });
        hexByRoleLight.set(role, lightHex);
        hexByRoleDark.set(role, darkHex);
      } else if (v.resolvedType === "FLOAT" && (/^--md-sys-typescale-.+-size$/.test(cssVar) || /^(?:sys\/)?type\/.+\/size$/i.test(v.name))) {
        const roleKey = cssVar.startsWith("--md-sys-typescale-") ? cssVar.replace(/^--md-sys-typescale-/, "").replace(/-size$/, "") : v.name.replace(/^(?:sys\/)?type\//i, "").replace(/\/size$/i, "");
        const d = typeof v.valuesByMode?.[defaultMode] === "number" ? Math.round(v.valuesByMode[defaultMode]) : void 0;
        const t = tabletMode && typeof v.valuesByMode?.[tabletMode] === "number" ? Math.round(v.valuesByMode[tabletMode]) : d;
        const m = mobileMode && typeof v.valuesByMode?.[mobileMode] === "number" ? Math.round(v.valuesByMode[mobileMode]) : t;
        typeSizeRows.set(roleKey, { desktop: d, tablet: t, mobile: m });
      } else if (v.resolvedType === "FLOAT" && (cssVar.startsWith("--md-sys-shape-corner-") || /^(?:sys\/)?shape\//i.test(v.name))) {
        const val = v.valuesByMode?.[defaultMode];
        const sName = cssVar.startsWith("--md-sys-shape-corner-") ? cssVar.replace(/^--md-sys-shape-corner-/, "") : v.name.replace(/^(?:sys\/)?shape\//i, "");
        if (typeof val === "number") shapeTokens.push({ name: sName, px: Math.round(val) });
      } else if (v.resolvedType === "FLOAT" && (cssVar.startsWith("--md-sys-space-") || /^(?:sys\/)?space\//i.test(v.name))) {
        const val = v.valuesByMode?.[defaultMode];
        const spName = cssVar.startsWith("--md-sys-space-") ? cssVar.replace(/^--md-sys-space-/, "") : v.name.replace(/^(?:sys\/)?space\//i, "");
        if (typeof val === "number") spaceTokens.push({ name: spName, px: Math.round(val) });
      } else if (v.resolvedType === "STRING" && /typeface/i.test(v.name)) {
        const val = String(v.valuesByMode?.[defaultMode] || "").trim();
        if (val) {
          if (/display/i.test(v.name)) fontDisplay = val;
          else if (/body/i.test(v.name)) fontBody = val;
          else if (/mono/i.test(v.name)) fontMono = val;
        }
      }
    }
  }
  const livePrimaryHex = hexByRoleLight.get("primary") || meta.seedColors.primary.hex;
  const liveSecondaryHex = hexByRoleLight.get("secondary") || meta.seedColors.secondary.hex;
  const liveTertiaryHex = hexByRoleLight.get("tertiary") || meta.seedColors.tertiary.hex;
  const liveNeutralHex = hexByRoleLight.get("surface") || meta.seedColors.neutral.hex;
  const liveErrorHex = hexByRoleLight.get("error") || meta.seedColors.error.hex;
  const lines = [];
  lines.push(`# ${meta.brandName} \u2014 Design System (v${meta.version})`);
  lines.push(``);
  lines.push(`> **Canonical Binding:** \`<link rel="stylesheet" href="tokens.css">\` (link BEFORE page overrides)`);
  lines.push(`> **Editable Visual Library:** \`figma/design-system.figcraft\` (8 Material-3-structured pages)`);
  lines.push(`> **Promoted From:** \`${meta.sourcePage}\` (${meta.sourceVibeName}) \xB7 **Updated:** ${meta.publishedAt || meta.generatedAt}`);
  lines.push(``);
  lines.push(`## Agent Rules (CD & WebDev)`);
  lines.push(`1. **Never hardcode hex colors, font stacks, or radii** when a \`--md-sys-*\` or \`--md-comp-*\` token exists in \`tokens.css\`.`);
  lines.push(`2. **Always use paired M3 roles** (\`--md-sys-color-on-primary\` on \`--md-sys-color-primary\`, \`--md-sys-color-on-surface\` on \`--md-sys-color-surface*\`) so WCAG AA/AAA contrast stays guaranteed.`);
  lines.push(`3. **Use the 5-step Surface Container Ladder** (\`surface-container-lowest\` \u2192 \`highest\`) for card/section hierarchy instead of inventing ad-hoc grays.`);
  lines.push(`4. **Follow the 5\xD73 Type Scale** (\`Display\`, \`Headline\`, \`Title\`, \`Body\`, \`Label\` \xD7 \`L/M/S\`).`);
  lines.push(``);
  lines.push(`## Brand Essence & Active Tokens`);
  lines.push(`- **Mood:** ${prevMood}`);
  lines.push(`- **Audience:** ${prevAudience}`);
  lines.push(`- **Primary:** \`${livePrimaryHex}\` (${meta.seedColors.primary.name})`);
  lines.push(`- **Secondary:** \`${liveSecondaryHex}\` (${meta.seedColors.secondary.name})`);
  lines.push(`- **Tertiary:** \`${liveTertiaryHex}\` (${meta.seedColors.tertiary.name})`);
  lines.push(`- **Surface Neutral:** \`${liveNeutralHex}\` (${meta.seedColors.neutral.name})`);
  lines.push(`- **Error:** \`${liveErrorHex}\` (${meta.seedColors.error.name})`);
  lines.push(``);
  lines.push(`## 01 \xB7 Semantic Color Roles (Light / Dark \u2014 Live from FigCraft)`);
  lines.push(`| CSS Token | Light | Dark | Paired On-Role | Contrast (L / D) |`);
  lines.push(`|---|---|---|---|---|`);
  for (const r of colorRoles) {
    const paired = ROLE_PAIRS[r.role];
    let contrastCell = "\u2014";
    if (paired) {
      const fgL = hexByRoleLight.get(paired);
      const fgD = hexByRoleDark.get(paired);
      if (fgL && fgD) {
        const crL = contrastRatio(r.lightHex, fgL);
        const crD = contrastRatio(r.darkHex, fgD);
        contrastCell = `${crL}:1 ${contrastBadge(crL)} / ${crD}:1 ${contrastBadge(crD)}`;
      }
    }
    lines.push(`| \`${r.cssVar}\` | \`${r.lightHex}\` | \`${r.darkHex}\` | ${paired ? `\`${paired}\`` : "\u2014"} | ${contrastCell} |`);
  }
  lines.push(``);
  lines.push(`## 02 \xB7 Typography Scale (5 \xD7 3)`);
  lines.push(`- **Display:** \`${fontDisplay}\` (\`--md-ref-typeface-display\`)`);
  lines.push(`- **Body:** \`${fontBody}\` (\`--md-ref-typeface-body\`)`);
  lines.push(`- **Mono / Eyebrows:** \`${fontMono}\` (\`--md-ref-typeface-mono\`)`);
  lines.push(``);
  if (typeSizeRows.size > 0) {
    lines.push(`| Role | Desktop (1440) | Tablet (768) | Mobile (390) |`);
    lines.push(`|---|---|---|---|`);
    for (const [roleKey, sz] of typeSizeRows.entries()) {
      const label = roleKey.split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
      lines.push(`| **${label}** | ${sz.desktop ?? "\u2014"}px | ${sz.tablet ?? "\u2014"}px | ${sz.mobile ?? "\u2014"}px |`);
    }
    lines.push(``);
  }
  lines.push(`## 03 \xB7 Shape, Spacing & Motion`);
  if (shapeTokens.length) {
    lines.push(`- **Corners:** ${shapeTokens.map((s) => `${s.name} \`${s.px}px\``).join(" \xB7 ")}`);
  }
  if (spaceTokens.length) {
    lines.push(`- **Spacing:** ${spaceTokens.map((s) => `\`${s.name}\`=${s.px}px`).join(" \xB7 ")}`);
  }
  lines.push(`- **Motion:** ${prevMotion}`);
  lines.push(`- **Imagery:** ${prevImagery}`);
  lines.push(``);
  lines.push(`## 05 \xB7 Component Variants (in \`figma/design-system.figcraft\`)`);
  lines.push(`- **Buttons:** \`Filled\` (1 primary CTA per section), \`Tonal\` (secondary accent), \`Outlined\` (low emphasis), \`Text\` (inline) \xD7 States (\`Enabled / Hover / Focused / Pressed / Disabled\`)`);
  lines.push(`- **Cards:** \`Elevated\`, \`Filled\` (\`surface-container-low\`), \`Outlined\` (\`outline-variant\`)`);
  lines.push(`- **Chips & Badges:** \`Primary\`, \`Secondary\`, \`Tonal\`, \`Outlined\``);
  lines.push(`- **Inputs:** \`Default\`, \`Focused\`, \`Error\`, \`Disabled\``);
  lines.push(`- **Sections:** Hero Band, Brand Voice Quote + Stats, Footer`);
  lines.push(``);
  if (meta.driftedPages.length > 0) {
    lines.push(`## Pages Not Yet Bound to \`tokens.css\``);
    for (const p of meta.driftedPages) lines.push(`- \`${p}\``);
    lines.push(``);
  }
  lines.push(`---`);
  lines.push(`_Published v${meta.version} from \`figma/design-system.figcraft\` (${meta.counts.variables} variables \u2192 \`tokens.css\` + \`DESIGN-SYSTEM.md\`) on ${meta.publishedAt || meta.generatedAt}._`);
  lines.push(``);
  return { markdown: lines.join("\n"), livePrimaryHex };
}
function findDriftedPages(sessionDir) {
  if (!(0, import_node_fs2.existsSync)(sessionDir)) return [];
  const drifted = [];
  for (const name of (0, import_node_fs2.readdirSync)(sessionDir)) {
    if (!/\.html?$/i.test(name)) continue;
    try {
      const html = (0, import_node_fs2.readFileSync)((0, import_node_path2.join)(sessionDir, name), "utf8");
      if (!/tokens\.css/i.test(html)) drifted.push(name);
    } catch {
    }
  }
  return drifted.sort();
}

// lib/markdown-fields.ts
function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function stripOrphanedBold(value) {
  return value.replace(/^\s*\*+\s*/, "").replace(/\s*\*+\s*$/, "").trim();
}
function matchField(text, fieldName, opts = {}) {
  const escaped = escapeRegex(fieldName);
  const anchor = opts.requireLineStart ? "^" : "";
  const pattern = new RegExp(
    `${anchor}(?:\\*+\\s*)?${escaped}(?:\\s*\\*+)?:(?:\\s*\\*+)?\\s*([^\\n]+)`,
    opts.flags ?? "i" + (opts.requireLineStart ? "m" : "")
  );
  const match = text.match(pattern);
  if (!match) return null;
  return stripOrphanedBold(match[1]);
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
function sitePages(doc) {
  const out = [];
  for (const pid of doc.pages) {
    const frames = (doc.nodes[String(pid)]?.children || []).map((id) => doc.nodes[String(id)]).filter(Boolean);
    const page = frames.find((f) => f.plugin_data?.["oskar.page"])?.plugin_data?.["oskar.page"];
    if (page) out.push({ page, frames });
  }
  return out;
}

// scripts/ds-worker-entry.ts
var SYSTEM_FONT_DIRS = [
  "/System/Library/Fonts",
  "/System/Library/Fonts/Supplemental",
  "/Library/Fonts",
  (0, import_node_path3.join)((0, import_node_os.homedir)(), "Library/Fonts"),
  "/usr/share/fonts",
  (0, import_node_path3.join)((0, import_node_os.homedir)(), ".fonts")
];
var STYLE_WORDS = /^(regular|roman|bold|italic|oblique|light|medium|semibold|demibold|black|heavy|thin|ultralight|condensed|book|mt|std|pro)*$/;
function atomicWrite(target, data) {
  (0, import_node_fs3.mkdirSync)((0, import_node_path3.dirname)(target), { recursive: true });
  const tmp = `${target}.tmp-${process.pid}-${Date.now()}`;
  (0, import_node_fs3.writeFileSync)(tmp, data);
  (0, import_node_fs3.renameSync)(tmp, target);
}
function systemFontFiles(family) {
  const want = family.toLowerCase().replace(/[^a-z0-9]/g, "");
  const out = [];
  for (const dir of SYSTEM_FONT_DIRS) {
    let names = [];
    try {
      names = (0, import_node_fs3.readdirSync)(dir);
    } catch {
      continue;
    }
    for (const f of names) {
      if (!/\.(ttf|otf|ttc|otc)$/i.test(f)) continue;
      const n = (0, import_node_path3.basename)(f, (0, import_node_path3.extname)(f)).toLowerCase().replace(/[^a-z0-9]/g, "");
      if (n === want || n.startsWith(want) && STYLE_WORDS.test(n.slice(want.length))) out.push((0, import_node_path3.join)(dir, f));
    }
  }
  return out;
}
async function fetchBytes(url) {
  if (url.startsWith("data:")) {
    return Buffer.from(url.slice(url.indexOf(",") + 1), url.includes(";base64") ? "base64" : "utf8");
  }
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`${r.status} ${url}`);
      return Buffer.from(await r.arrayBuffer());
    } catch (e) {
      if (i === 2) throw e;
      await new Promise((res) => setTimeout(res, 600 * (i + 1)));
    }
  }
}
function readSidecar(sessionDir, sourcePage) {
  const stem = (0, import_node_path3.basename)(sourcePage, (0, import_node_path3.extname)(sourcePage));
  const vm = sourcePage.match(/^vibe-(\d+)/i);
  const candidates = [
    (0, import_node_path3.join)(sessionDir, `${stem}.md`),
    ...vm ? [(0, import_node_path3.join)(sessionDir, `VIBE-${vm[1]}.md`), (0, import_node_path3.join)(sessionDir, `vibe-${vm[1]}.md`)] : []
  ];
  for (const p of candidates) {
    if (!(0, import_node_fs3.existsSync)(p)) continue;
    const text = (0, import_node_fs3.readFileSync)(p, "utf8");
    const name = matchField(text, "Name")?.trim() || text.match(/^#\s*VIBE[\s\-_]*\d+\s*[:·\-—]\s*(.+)$/im)?.[1]?.trim() || "";
    const oneLiner = matchField(text, "One-liner")?.trim() || "";
    const audience = matchField(text, "Audience")?.trim() || "";
    const mood = matchField(text, "Mood")?.trim() || "";
    const colorsRaw = matchField(text, "Colors")?.trim() || "";
    const fontsRaw = matchField(text, "Fonts")?.trim() || "";
    const heroRaw = matchField(text, "Hero")?.trim() || "";
    const namedColors = [];
    for (const m of colorsRaw.matchAll(/(#[0-9a-fA-F]{3,6})\s*(?:\(([^)]+)\))?/g)) {
      const parsed = parseCssColor(m[1]);
      if (parsed) namedColors.push({ hex: rgbToHex(parsed), name: (m[2] || "").trim() });
    }
    return { name, oneLiner, audience, mood, namedColors, fontsRaw, heroRaw };
  }
  return { name: "", oneLiner: "", audience: "", mood: "", namedColors: [], fontsRaw: "", heroRaw: "" };
}
function readBrandName(sessionDir, sessionId, pageTitle) {
  const briefPath = (0, import_node_path3.join)(sessionDir, "CREATIVE-BRIEF.md");
  if ((0, import_node_fs3.existsSync)(briefPath)) {
    try {
      const text = (0, import_node_fs3.readFileSync)(briefPath, "utf8");
      const sane = (v) => {
        const t = (v || "").replace(/\*+/g, "").trim();
        return t && t.length <= 40 && !/["“”]/.test(t) ? t : "";
      };
      const client = sane(matchField(text, "Client")) || sane(matchField(text, "Business")) || sane(matchField(text, "Brand"));
      if (client) return client;
      const h1 = text.match(/^#\s+(?:Creative Brief\s*[:·\-—]\s*)?(.+)$/im)?.[1]?.trim();
      if (h1 && !/^creative brief$/i.test(h1) && h1.length <= 60) return h1.replace(/\*+/g, "").replace(/\s*\([^)]*\)\s*$/, "").split(/\s+[—–]\s+/)[0].trim();
    } catch {
    }
  }
  if (pageTitle && pageTitle.length < 48) return pageTitle.split(/[—|·]/)[0].trim();
  return sessionId.replace(/^\d{4}-\d{2}-\d{2}-/, "").split(/[-_]+/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}
function clampCss(minPx, maxPx) {
  if (Math.abs(maxPx - minPx) < 1) return `${(maxPx / 16).toFixed(3)}rem`;
  const minRem = (minPx / 16).toFixed(3);
  const maxRem = (maxPx / 16).toFixed(3);
  const slope = ((maxPx - minPx) / (1440 - 390) * 100).toFixed(2);
  const intercept = ((minPx - (maxPx - minPx) / (1440 - 390) * 390) / 16).toFixed(3);
  return `clamp(${minRem}rem, ${intercept}rem + ${slope}vw, ${maxRem}rem)`;
}
async function collectPageSignals(page, pageName) {
  const raw = await page.evaluate(() => {
    const toHex = (rawCol) => {
      const m = rawCol.match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:\s*[,/]\s*([\d.]+))?/);
      if (!m) return null;
      if (m[4] !== void 0 && parseFloat(m[4]) < 0.2) return null;
      return "#" + [m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, "0")).join("").toUpperCase();
    };
    const rootColors = [];
    const scopeOf = (sel) => {
      const parts = sel.split(",").map((p) => p.trim());
      if (parts.some((p) => p === ":root" || p === "html")) return "";
      for (const p of parts) {
        const m = p.match(/^(?:html|:root)?\[data-theme=["']?([\w-]+)["']?\]$/);
        if (m) return m[1];
      }
      return null;
    };
    const used = /* @__PURE__ */ new Set();
    const scanText = (t) => {
      for (const m of t.matchAll(/var\(\s*(--[\w-]+)/g)) used.add(m[1]);
    };
    const walk = (rules, sheetName) => {
      for (const rule of Array.from(rules)) {
        if (rule instanceof CSSStyleRule) {
          const theme = scopeOf(rule.selectorText);
          if (theme !== null) {
            for (const prop of Array.from(rule.style)) {
              if (!prop.startsWith("--")) continue;
              const v = rule.style.getPropertyValue(prop).trim();
              if (/^(#[0-9a-f]{3,8}|rgba?\(|hsla?\(|oklch\()/i.test(v)) rootColors.push({ name: prop, value: v, sheet: sheetName, theme });
            }
          }
          scanText(rule.cssText);
        } else if ("cssRules" in rule && rule.cssRules) {
          walk(rule.cssRules, sheetName);
        }
      }
    };
    for (const sheet of Array.from(document.styleSheets)) {
      const name = sheet.href ? sheet.href.split("/").pop().split("?")[0] : "inline <style>";
      try {
        walk(sheet.cssRules, name);
      } catch {
      }
    }
    for (const el of Array.from(document.querySelectorAll("[style]"))) scanText(el.getAttribute("style") || "");
    const accents = /* @__PURE__ */ new Map();
    const grounds = /* @__PURE__ */ new Map();
    const borders = /* @__PURE__ */ new Map();
    const bump = (m, k, by) => {
      if (k) m.set(k, (m.get(k) || 0) + by);
    };
    const all = Array.from(document.querySelectorAll("body, body *")).slice(0, 2500);
    for (const el of all) {
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8) continue;
      const cs = getComputedStyle(el);
      const bg = toHex(cs.backgroundColor);
      const isBtn = el.tagName === "BUTTON" || el.tagName === "A" && (/btn|cta|button/i.test(String(el.className)) || bg !== null && r.height >= 32);
      if (isBtn) {
        bump(accents, bg, 120);
        bump(accents, toHex(cs.color), 20);
      } else if (bg && r.width * r.height > 6e4) {
        bump(grounds, bg, Math.min(r.width * r.height / 1e4, 200));
      }
      if (/^H[1-3]$/.test(el.tagName)) bump(accents, toHex(cs.color), 25);
      if (el.tagName === "A" && !isBtn) bump(accents, toHex(cs.color), 4);
      const bw = parseFloat(cs.borderTopWidth) || parseFloat(cs.borderBottomWidth) || 0;
      if (bw > 0 && cs.borderTopStyle !== "none") bump(borders, toHex(cs.borderTopColor) || toHex(cs.borderBottomColor), 1);
    }
    const inlineIcons = [];
    for (const svg of Array.from(document.querySelectorAll("svg"))) {
      const r = svg.getBoundingClientRect();
      if (r.width < 8 || r.width > 72 || r.height > 72) continue;
      const own = svg.getAttribute("aria-label") || svg.querySelector("title")?.textContent || "";
      const host = svg.closest('a,button,nav,header,footer,[role="button"]');
      if (!own && !host) continue;
      const clean2 = (t) => t.replace(/\s+/g, " ").trim().slice(0, 28);
      const href = svg.closest("a")?.getAttribute("href") || "";
      const job = href.match(/instagram|facebook|linkedin|youtube|tiktok|whatsapp|twitter|x\.com|maps\.|mailto:|tel:/i)?.[0];
      const label = (job ? job.replace(/[.:]$/, "").replace("x.com", "x").replace("maps.", "map").replace("mailto", "mail").replace("tel", "phone").toLowerCase() : "") || clean2(own) || clean2(host?.getAttribute("aria-label") || "") || clean2(svg.closest("a,button")?.textContent || "") || String(svg.getAttribute("class") || "").split(/\s+/)[0] || "icon";
      inlineIcons.push({ name: label, svg: svg.outerHTML });
    }
    const iconUrls = [];
    for (const img of Array.from(document.querySelectorAll("img"))) {
      const src = img.currentSrc || img.getAttribute("src") || "";
      if (!/\.svg(\?|$)/i.test(src)) continue;
      const r = img.getBoundingClientRect();
      if (r.width < 8 || r.width > 96 || r.height > 96) continue;
      iconUrls.push({ name: (img.alt || src.split("/").pop().replace(/\.svg.*$/i, "")).replace(/\s+/g, " ").trim().slice(0, 28), url: new URL(src, location.href).href });
    }
    const ranked = (m) => Array.from(m.entries()).map(([hex, score]) => ({ hex, score })).sort((a, b) => b.score - a.score);
    return { rootColors, usedVars: Array.from(used), accents: ranked(accents), grounds: ranked(grounds), borders: ranked(borders), inlineIcons, iconUrls };
  });
  return { page: pageName, ...raw };
}
function parseColorWithAlpha(v) {
  const s = v.trim();
  const h8 = s.match(/^#([0-9a-f]{8})$/i);
  if (h8) return { hex: rgbToHex(parseCssColor("#" + h8[1].slice(0, 6))), alpha: parseInt(h8[1].slice(6), 16) / 255 };
  const rgba = s.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)\s*(?:[,/]\s*([\d.]+%?))?\s*\)$/i);
  if (rgba) {
    const a = rgba[4] === void 0 ? 1 : rgba[4].endsWith("%") ? parseFloat(rgba[4]) / 100 : parseFloat(rgba[4]);
    return { hex: rgbToHex({ r: +rgba[1], g: +rgba[2], b: +rgba[3] }), alpha: Math.max(0, Math.min(1, a)) };
  }
  const rgb = parseCssColor(s);
  return rgb ? { hex: rgbToHex(rgb), alpha: 1 } : null;
}
async function runGenerate(job) {
  const t0 = Date.now();
  const design = (0, import_node_module.createRequire)((0, import_node_path3.join)(process.cwd(), "package.json"))("./scripts/craft/craft_design.js");
  const sidecar = readSidecar(job.sessionDir, job.sourcePage);
  let executablePath = findBinary("chromium");
  if (!(0, import_node_fs3.existsSync)(executablePath)) executablePath = await import_puppeteer.default.executablePath();
  const browser = await import_puppeteer.default.launch({
    headless: true,
    executablePath,
    env: { ...process.env, LD_LIBRARY_PATH: [(0, import_node_path3.join)((0, import_node_os.homedir)(), "lib"), process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") },
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--no-first-run", "--no-default-browser-check"]
  });
  let domDesktop;
  let tabletH1 = 44;
  let tabletH2 = 30;
  let tabletBody = 16;
  let mobileH1 = 36;
  let mobileH2 = 26;
  let mobileBody = 15;
  const signals = [];
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
    await page.goto(job.url, { waitUntil: "networkidle2", timeout: 6e4 });
    await page.evaluate(async () => {
      const h = document.documentElement.scrollHeight;
      for (let y = 0; y < h; y += 600) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 80));
      }
      window.scrollTo(0, 0);
      await document.fonts.ready;
      await new Promise((r) => setTimeout(r, 600));
    });
    domDesktop = await page.evaluate(() => {
      const cleanFont = (f) => (f || "").split(",")[0].replace(/['"]/g, "").trim();
      const bodyCs = getComputedStyle(document.body);
      const rootCs = getComputedStyle(document.documentElement);
      const cssVars = {};
      const fontFaces = [];
      const crossOriginSheets = [];
      for (const sheet of Array.from(document.styleSheets)) {
        try {
          for (const rule of Array.from(sheet.cssRules || [])) {
            if (rule instanceof CSSStyleRule && rule.selectorText === ":root") {
              for (const prop of Array.from(rule.style)) {
                if (prop.startsWith("--")) cssVars[prop] = rule.style.getPropertyValue(prop).trim();
              }
            } else if (rule instanceof CSSFontFaceRule) {
              const s = rule.style;
              fontFaces.push({
                family: s.getPropertyValue("font-family").replace(/['"]/g, "").trim(),
                weight: s.getPropertyValue("font-weight") || "400",
                style: s.getPropertyValue("font-style") || "normal",
                stretch: s.getPropertyValue("font-stretch") || "normal",
                src: s.getPropertyValue("src") || "",
                sheet: sheet.href || location.href
              });
            }
          }
        } catch {
          if (sheet.href) crossOriginSheets.push(sheet.href);
        }
      }
      const h1 = document.querySelector("h1");
      const h2 = document.querySelector("h2");
      const h3 = document.querySelector("h3");
      const charsByFont = /* @__PURE__ */ new Map();
      for (const el of Array.from(document.querySelectorAll("p"))) {
        const len = (el.textContent || "").trim().length;
        if (len < 40) continue;
        const fam = getComputedStyle(el).fontFamily;
        const cur = charsByFont.get(fam) || { n: 0, el };
        cur.n += len;
        charsByFont.set(fam, cur);
      }
      const pEl = Array.from(charsByFont.values()).sort((a, b) => b.n - a.n)[0]?.el || document.querySelector("main p, section p, p");
      const codeEl = Array.from(document.querySelectorAll("body *")).slice(0, 3e3).find((el) => /mono|code|courier|consol/i.test(getComputedStyle(el).fontFamily) && (el.textContent || "").trim().length > 2) || document.querySelector('code, pre, [class*="mono"], [class*="eyebrow"], [class*="label"]');
      const h1Cs = h1 ? getComputedStyle(h1) : bodyCs;
      const h2Cs = h2 ? getComputedStyle(h2) : h1Cs;
      const h3Cs = h3 ? getComputedStyle(h3) : h2Cs;
      const pCs = pEl ? getComputedStyle(pEl) : bodyCs;
      const accentMap = /* @__PURE__ */ new Map();
      const surfaceMap = /* @__PURE__ */ new Map();
      const radii = [];
      const toHex = (raw) => {
        const m = raw.match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:\s*[,/]\s*([\d.]+))?/);
        if (!m) return null;
        if (m[4] !== void 0 && parseFloat(m[4]) < 0.2) return null;
        return "#" + [m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, "0")).join("").toUpperCase();
      };
      for (const el of Array.from(document.querySelectorAll("a, button, section, article, div, header, footer, blockquote")).slice(0, 300)) {
        const r = el.getBoundingClientRect();
        if (r.width < 12 || r.height < 12) continue;
        const cs = getComputedStyle(el);
        const bg = toHex(cs.backgroundColor);
        const fg = toHex(cs.color);
        const rad = parseFloat(cs.borderTopLeftRadius) || 0;
        if (rad > 0 && rad < 200) radii.push(Math.round(rad));
        const isBtn = el.tagName === "BUTTON" || el.tagName === "A" && (r.height >= 32 || /btn|cta|button/i.test(el.className));
        if (bg) {
          if (isBtn) {
            const cur = accentMap.get(bg) || { score: 0, role: "button" };
            cur.score += 120;
            accentMap.set(bg, cur);
          } else if (r.width * r.height > 2e4) {
            surfaceMap.set(bg, (surfaceMap.get(bg) || 0) + Math.min(r.width * r.height / 1e4, 80));
          }
        }
        if (fg && (el.tagName === "H1" || el.tagName === "H2" || isBtn)) {
          const cur = accentMap.get(fg) || { score: 0, role: "text" };
          cur.score += 30;
          accentMap.set(fg, cur);
        }
      }
      const images = Array.from(document.querySelectorAll("img")).map((img) => {
        const r = img.getBoundingClientRect();
        return { src: img.currentSrc || img.getAttribute("src") || "", alt: img.alt || "", w: Math.round(r.width), h: Math.round(r.height) };
      }).filter((im) => im.src && im.w >= 120 && im.h >= 80).sort((a, b) => b.w * b.h - a.w * a.h).slice(0, 6);
      const txt = (el) => (el?.textContent || "").replace(/\s+/g, " ").trim();
      const btns = Array.from(document.querySelectorAll("a, button")).filter((el) => {
        const t = txt(el);
        const r = el.getBoundingClientRect();
        return t.length >= 3 && t.length <= 28 && r.height >= 28 && (el.tagName === "BUTTON" || /btn|cta|button/i.test(el.className));
      }).map(txt);
      const navItems = Array.from(document.querySelectorAll("nav a, header a")).map(txt).filter((t) => t.length >= 2 && t.length <= 20).slice(0, 5);
      const quoteEl = document.querySelector('blockquote, [class*="quote"]');
      const cards = Array.from(document.querySelectorAll('article, [class*="card"], [class*="resident"], [class*="menu-item"]'));
      const firstCard = cards[0] || null;
      const cardHeading = firstCard?.querySelector("h3, h4, h2, strong") || h3 || h2;
      const cardPara = firstCard?.querySelector("p") || pEl;
      const eyebrowCandidate = document.querySelector('[class*="eyebrow"], [class*="kicker"], [class*="tag"], [class*="badge"], small');
      const footerEl = document.querySelector("footer");
      return {
        title: document.title || "",
        bodyBg: toHex(bodyCs.backgroundColor) || toHex(rootCs.backgroundColor) || "#FFFFFF",
        bodyColor: toHex(bodyCs.color) || "#1A1A1A",
        bodyFont: cleanFont(pCs.fontFamily || bodyCs.fontFamily) || "Inter",
        bodySize: Math.round(parseFloat(pCs.fontSize) || 16),
        headingFont: cleanFont(h1Cs.fontFamily || h2Cs.fontFamily) || cleanFont(bodyCs.fontFamily) || "Inter",
        headingWeight: parseInt(h1Cs.fontWeight, 10) || 700,
        h1Size: Math.round(parseFloat(h1Cs.fontSize) || 56),
        h2Size: Math.round(parseFloat(h2Cs.fontSize) || 36),
        h3Size: Math.round(parseFloat(h3Cs.fontSize) || 24),
        monoFont: codeEl ? cleanFont(getComputedStyle(codeEl).fontFamily) : null,
        cssVars,
        accentCandidates: Array.from(accentMap.entries()).map(([hex, v]) => ({ hex, ...v })).sort((a, b) => b.score - a.score),
        surfaceCandidates: Array.from(surfaceMap.entries()).map(([hex, score]) => ({ hex, score })).sort((a, b) => b.score - a.score),
        radii,
        images,
        fontFaces,
        crossOriginSheets,
        copy: {
          heroEyebrow: txt(eyebrowCandidate).slice(0, 40) || "Signature Experience",
          heroHeadline: txt(h1).slice(0, 90) || document.title || "Crafted With Intention",
          heroSubhead: txt(pEl).slice(0, 180) || "Every color, type role, surface, and component unified into one reusable design system.",
          primaryCta: btns[0] || "Reserve Now",
          secondaryCta: btns[1] || "Explore More",
          navItems: navItems.length >= 2 ? navItems : ["Overview", "Menu", "Story", "Visit"],
          pullQuote: txt(quoteEl).slice(0, 180) || txt(pEl).slice(0, 160) || "Design is how a brand speaks before anyone reads the fine print.",
          quoteAuthor: document.title.split(/[—|·]/)[0].trim() || "Brand Voice",
          cardEyebrow: "Featured",
          cardTitle: txt(cardHeading).slice(0, 44) || "Signature Card",
          cardBody: txt(cardPara).slice(0, 140) || "Reusable card surface bound directly to Material 3 surface-container and outline tokens.",
          cardMeta: "Bound to sys/color & sys/shape",
          stats: [
            { label: "Color Roles", value: "30+" },
            { label: "Type Scale", value: "5\xD73" },
            { label: "Contrast", value: "AA+" }
          ],
          footerNote: txt(footerEl).slice(0, 110) || "Powered by OskarOS Material 3 Design System \xB7 tokens.css"
        }
      };
    });
    signals.push(await collectPageSignals(page, job.sourcePage));
    await page.setViewport({ width: 768, height: 1024, deviceScaleFactor: 1 });
    await new Promise((r) => setTimeout(r, 220));
    const tab = await page.evaluate(() => {
      const h1 = document.querySelector("h1");
      const h2 = document.querySelector("h2");
      const p = document.querySelector("main p, section p, p");
      return {
        h1: h1 ? Math.round(parseFloat(getComputedStyle(h1).fontSize) || 44) : 44,
        h2: h2 ? Math.round(parseFloat(getComputedStyle(h2).fontSize) || 30) : 30,
        body: p ? Math.round(parseFloat(getComputedStyle(p).fontSize) || 16) : 16
      };
    });
    tabletH1 = tab.h1;
    tabletH2 = tab.h2;
    tabletBody = tab.body;
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
    await new Promise((r) => setTimeout(r, 250));
    const mob = await page.evaluate(() => {
      const h1 = document.querySelector("h1");
      const h2 = document.querySelector("h2");
      const p = document.querySelector("main p, section p, p");
      return {
        h1: h1 ? Math.round(parseFloat(getComputedStyle(h1).fontSize) || 36) : 36,
        h2: h2 ? Math.round(parseFloat(getComputedStyle(h2).fontSize) || 26) : 26,
        body: p ? Math.round(parseFloat(getComputedStyle(p).fontSize) || 15) : 15
      };
    });
    mobileH1 = mob.h1;
    mobileH2 = mob.h2;
    mobileBody = mob.body;
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
    for (const other of (job.pages || []).filter((p) => p.page !== job.sourcePage)) {
      try {
        await page.goto(other.url, { waitUntil: "networkidle2", timeout: 6e4 });
        await page.evaluate(() => document.fonts.ready);
        signals.push(await collectPageSignals(page, other.page));
      } catch (e) {
        process.stderr.write(`ds-worker: could not measure ${other.page}: ${e instanceof Error ? e.message : String(e)}
`);
      }
    }
    await page.close();
  } finally {
    await browser.close().catch(() => {
    });
  }
  const brandName = readBrandName(job.sessionDir, job.sessionId, domDesktop.title);
  const sourceVibeName = job.productionName ? `${job.productionName} \xB7 ${(job.pages || []).length} production pages` : sidecar.name || (0, import_node_path3.basename)(job.sourcePage, (0, import_node_path3.extname)(job.sourcePage));
  const isDarkFirst = !isLightHex(domDesktop.bodyBg);
  const refColors = [];
  const usedVars = new Set(signals.flatMap((sg) => sg.usedVars));
  const addRef = (rawName, value, source) => {
    const c = parseColorWithAlpha(value);
    if (!c) return;
    const dup = refColors.find((r) => r.hex === c.hex && Math.abs(r.alpha - c.alpha) < 0.02);
    if (dup) {
      if (!dup.source.includes(source)) dup.source += ` \xB7 ${source}`;
      return;
    }
    let id = slugColorName(rawName);
    while (refColors.some((r) => r.id === id)) id += "-2";
    const name = id.split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
    refColors.push({ id, name, hex: c.hex, alpha: Math.round(c.alpha * 100) / 100, source, origin: "defined" });
  };
  for (const sg of signals) {
    for (const rc of sg.rootColors) {
      if (!usedVars.has(rc.name)) continue;
      addRef(rc.theme ? `${rc.name}-${rc.theme}` : rc.name, rc.value, `${rc.name}${rc.theme ? ` [data-theme=${rc.theme}]` : ""} (${rc.sheet})`);
    }
  }
  for (const nc of sidecar.namedColors) addRef(nc.name || nc.hex, nc.hex, `${(0, import_node_path3.basename)(job.sourcePage, (0, import_node_path3.extname)(job.sourcePage))}.md`);
  if (refColors.length === 0) {
    addRef("ground", domDesktop.bodyBg, `measured: page ground (${job.sourcePage})`);
    addRef("ink", domDesktop.bodyColor, `measured: body text (${job.sourcePage})`);
    for (const a of signals.flatMap((sg) => sg.accents).slice(0, 3)) addRef(`accent-${refColors.length - 1}`, a.hex, "measured: buttons / headings");
  }
  const mergeRanked = (pick) => {
    const m = /* @__PURE__ */ new Map();
    for (const sg of signals) for (const x of pick(sg)) m.set(x.hex, (m.get(x.hex) || 0) + x.score);
    return Array.from(m.entries()).sort((a, b) => b[1] - a[1]).map(([hex]) => hex);
  };
  const roles = buildRolesFromDefinedColors(refColors, {
    bodyBg: domDesktop.bodyBg,
    bodyColor: domDesktop.bodyColor,
    accentRanked: mergeRanked((sg) => sg.accents),
    groundRanked: mergeRanked((sg) => sg.grounds),
    borderRanked: mergeRanked((sg) => sg.borders)
  });
  const roleRef = (role) => {
    const r = roles.find((x) => x.role === role);
    const ref = refColors.find((x) => x.id === r.lightToneRef);
    return { hex: ref.hex, name: ref.name };
  };
  const seeds = {
    primary: roleRef("primary"),
    secondary: roleRef("secondary"),
    tertiary: roleRef("tertiary"),
    neutral: roleRef("surface"),
    neutralVariant: roleRef("on-surface-variant"),
    error: roleRef("error")
  };
  const icons = [];
  const seenIcon = /* @__PURE__ */ new Map();
  const keepIcon = (icon, page) => {
    if (!icon) return;
    const sig = icon.paths.map((p) => p.d).join("|");
    const prev = seenIcon.get(sig);
    if (prev) {
      if (!prev.foundOn?.includes(page)) prev.foundOn = [...prev.foundOn || [], page];
      return;
    }
    seenIcon.set(sig, icon);
    icons.push(icon);
  };
  for (const sg of signals) {
    for (const ic of sg.inlineIcons) keepIcon(svgToIcon(ic.svg, ic.name, "page", [sg.page]), sg.page);
    for (const iu of sg.iconUrls) {
      try {
        keepIcon(svgToIcon((await fetchBytes(iu.url)).toString("utf8"), iu.name, "page", [sg.page]), sg.page);
      } catch {
      }
    }
  }
  for (const ic of baseIconSet(process.cwd())) keepIcon(ic, "");
  const fontsDir = (0, import_node_path3.join)(job.sessionDir, "figma", "fonts");
  const faces = [...domDesktop.fontFaces];
  for (const href of domDesktop.crossOriginSheets) {
    try {
      const css = await (await fetch(href, { headers: { "user-agent": "node" } })).text();
      faces.push(...parseFontFaces(css, href));
    } catch {
    }
  }
  const ensureFontLoaded = async (family, weight) => {
    const clean2 = family.replace(/['"]/g, "").trim();
    if (!clean2 || /^(system-ui|sans-serif|serif|monospace)$/i.test(clean2)) return "Inter";
    const { face } = matchFace({ family: clean2, weight: String(weight), style: "normal", stretch: "normal" }, faces);
    const fUrl = face && faceFile(face);
    if (fUrl) {
      try {
        const u = new URL(fUrl);
        const ext = (0, import_node_path3.extname)(u.pathname).toLowerCase();
        if (ext === ".ttf" || ext === ".otf") {
          const bytes = await fetchBytes(fUrl);
          const fname = `${clean2.replace(/[^A-Za-z0-9]+/g, "-")}-${weight}${ext}`;
          const dest = (0, import_node_path3.join)(fontsDir, fname);
          if (!(0, import_node_fs3.existsSync)(dest)) atomicWrite(dest, bytes);
          const loaded = JSON.parse(design.load_font(new Uint8Array(bytes)));
          if (loaded.length) return loaded[0];
        }
      } catch {
      }
    }
    for (const p of systemFontFiles(clean2)) {
      try {
        const bytes = (0, import_node_fs3.readFileSync)(p);
        const loaded = JSON.parse(design.load_font(new Uint8Array(bytes)));
        if (loaded.length) return loaded[0];
      } catch {
      }
    }
    return clean2;
  };
  const displayFam = await ensureFontLoaded(domDesktop.headingFont, domDesktop.headingWeight || 700);
  const bodyFam = await ensureFontLoaded(domDesktop.bodyFont, 400);
  const monoFam = domDesktop.monoFont && /mono|code|courier/i.test(domDesktop.monoFont) ? await ensureFontLoaded(domDesktop.monoFont, 500) : "Inter";
  const isSerifDisplay = /palatino|georgia|caslon|playfair|garamond|baskerville|serif|cormorant|merriweather/i.test(displayFam);
  const isSerifBody = /palatino|georgia|caslon|serif|merriweather/i.test(bodyFam);
  const dL = Math.max(44, Math.min(72, domDesktop.h1Size || 57));
  const dLMob = Math.max(32, Math.min(dL - 8, mobileH1 || Math.round(dL * 0.65)));
  const dLTab = Math.max(dLMob, Math.min(dL, tabletH1 || Math.round((dL + dLMob) / 2)));
  const hL = Math.max(28, Math.min(44, domDesktop.h2Size || 36));
  const hLMob = Math.max(24, Math.min(hL - 4, mobileH2 || Math.round(hL * 0.78)));
  const hLTab = Math.max(hLMob, Math.min(hL, tabletH2 || Math.round((hL + hLMob) / 2)));
  const bL = Math.max(15, Math.min(19, domDesktop.bodySize || 16));
  const bLMob = Math.max(14, Math.min(bL, mobileBody || 15));
  const bLTab = Math.max(bLMob, Math.min(bL, tabletBody || bL));
  const makeTypeRole = (id, group, sizeLabel, fontSlot, weight, dSize, tSize, mSize, lhMult, tracking, sample, uppercase = false) => {
    const fam = fontSlot === "display" ? displayFam : fontSlot === "mono" ? monoFam : bodyFam;
    return {
      id,
      group,
      sizeLabel,
      name: `${group} ${sizeLabel}`,
      cssPrefix: id,
      fontSlot,
      fontFamily: fam,
      fontStyle: weight >= 700 ? "Bold" : weight >= 600 ? "SemiBold" : weight >= 500 ? "Medium" : "Regular",
      fontWeight: weight,
      sizeDesktop: dSize,
      sizeTablet: Math.round(tSize),
      sizeMobile: mSize,
      lineHeightDesktop: Math.round(dSize * lhMult),
      lineHeightMobile: Math.round(mSize * lhMult),
      letterSpacing: tracking,
      uppercase,
      clampCss: clampCss(mSize, dSize),
      sample
    };
  };
  const typeScale = [
    makeTypeRole("display-large", "Display", "Large", "display", 700, dL, dLTab, dLMob, 1.12, -0.8, domDesktop.copy.heroHeadline.slice(0, 38)),
    makeTypeRole("display-medium", "Display", "Medium", "display", 700, Math.round(dL * 0.79), Math.round(dLTab * 0.82), Math.round(dLMob * 0.85), 1.15, -0.4, `${brandName} \u2014 Editorial Display`),
    makeTypeRole("display-small", "Display", "Small", "display", 600, Math.round(dL * 0.64), Math.round(dLTab * 0.7), Math.round(dLMob * 0.76), 1.2, 0, sourceVibeName),
    makeTypeRole("headline-large", "Headline", "Large", "display", 700, hL, hLTab, hLMob, 1.22, -0.2, "Section Headline & Story Arc"),
    makeTypeRole("headline-medium", "Headline", "Medium", "display", 600, Math.round(hL * 0.82), Math.round(hLTab * 0.85), Math.round(hLMob * 0.88), 1.26, 0, "Feature Subheading & Highlights"),
    makeTypeRole("headline-small", "Headline", "Small", "display", 600, Math.max(20, Math.round(hL * 0.68)), Math.max(20, Math.round(hLTab * 0.72)), 20, 1.3, 0, domDesktop.copy.cardTitle.slice(0, 44)),
    makeTypeRole("title-large", "Title", "Large", "body", 600, 22, 21, 20, 1.32, 0, "Card Title & Prominent UI Header"),
    makeTypeRole("title-medium", "Title", "Medium", "body", 600, 16, 16, 15, 1.45, 0.15, "Navigation Item \xB7 Dialog Header \xB7 Sub-label"),
    makeTypeRole("title-small", "Title", "Small", "body", 600, 14, 14, 14, 1.42, 0.1, "Compact List Title \xB7 Metadata Key"),
    makeTypeRole("body-large", "Body", "Large", "body", 400, bL, bLTab, bLMob, 1.6, 0.1, domDesktop.copy.heroSubhead.slice(0, 96)),
    makeTypeRole("body-medium", "Body", "Medium", "body", 400, Math.max(14, bL - 2), Math.max(14, bLTab - 2), 14, 1.55, 0.15, domDesktop.copy.cardBody.slice(0, 96)),
    makeTypeRole("body-small", "Body", "Small", "body", 400, 12, 12, 12, 1.45, 0.25, "Captions, footnotes, timestamps, and supporting helper copy."),
    makeTypeRole("label-large", "Label", "Large", "body", 600, 14, 14, 14, 1.35, 0.2, `${domDesktop.copy.primaryCta}  \xB7  ${domDesktop.copy.secondaryCta}`),
    makeTypeRole("label-medium", "Label", "Medium", "mono", 700, 12, 12, 12, 1.35, 1.2, domDesktop.copy.heroEyebrow.toUpperCase(), true),
    makeTypeRole("label-small", "Label", "Small", "mono", 700, 11, 11, 11, 1.3, 1.4, "EYEBROW \xB7 BADGE \xB7 TOKEN METADATA", true)
  ];
  const sortedRadii = [...domDesktop.radii].sort((a, b) => a - b);
  const dominantRadius = sortedRadii.length ? sortedRadii[Math.floor(sortedRadii.length / 2)] : 8;
  const imagesMap = {};
  const brandImageKeys = [];
  const imgCandidates = [];
  const seenNames = /* @__PURE__ */ new Set();
  const pushUrlCand = (src, label) => {
    const abs = new URL(src, job.url).href;
    const fname = (0, import_node_path3.basename)(new URL(abs).pathname).toLowerCase();
    if (imgCandidates.some((c) => c.src === abs) || fname && seenNames.has(fname)) return;
    if (fname) seenNames.add(fname);
    imgCandidates.push({ src: abs, label });
  };
  if (sidecar.heroRaw) pushUrlCand(sidecar.heroRaw, "Hero");
  for (const im of domDesktop.images) {
    pushUrlCand(im.src, im.alt || (0, import_node_path3.basename)(new URL(im.src, job.url).pathname) || "Brand Visual");
  }
  for (const dirRel of ["", "images"]) {
    const dirAbs = dirRel ? (0, import_node_path3.join)(job.sessionDir, dirRel) : job.sessionDir;
    if (!(0, import_node_fs3.existsSync)(dirAbs)) continue;
    try {
      for (const f of (0, import_node_fs3.readdirSync)(dirAbs).sort()) {
        if (!/\.(jpg|jpeg|png|webp)$/i.test(f)) continue;
        const low = f.toLowerCase();
        if (seenNames.has(low)) continue;
        seenNames.add(low);
        const relUrl = dirRel ? `/${job.sessionId}/${dirRel}/${f}` : `/${job.sessionId}/${f}`;
        imgCandidates.push({ src: new URL(relUrl, job.url).href, localPath: (0, import_node_path3.join)(dirAbs, f), label: f });
      }
    } catch {
    }
  }
  for (const [idx, cand] of imgCandidates.slice(0, 8).entries()) {
    try {
      const bytes = cand.localPath && (0, import_node_fs3.existsSync)(cand.localPath) ? (0, import_node_fs3.readFileSync)(cand.localPath) : await fetchBytes(cand.src);
      const key = `ds-img-${idx}`;
      imagesMap[key] = new Uint8Array(bytes);
      brandImageKeys.push({ key, label: cand.label, url: cand.src });
    } catch {
    }
  }
  const metaPath = (0, import_node_path3.join)(job.sessionDir, "figma", "design-system.meta.json");
  let nextVersion = 1;
  if ((0, import_node_fs3.existsSync)(metaPath)) {
    try {
      const prev = JSON.parse((0, import_node_fs3.readFileSync)(metaPath, "utf8"));
      nextVersion = (prev.version || 0) + 1;
    } catch {
    }
  }
  const spec = {
    brandName,
    sourcePage: job.sourcePage,
    sourceVibeName,
    mood: sidecar.mood || "Editorial, deliberate, high-craft",
    audience: sidecar.audience || "Core brand audience",
    oneLiner: sidecar.oneLiner || "",
    heroImageKey: brandImageKeys[0]?.key || null,
    heroImageUrl: brandImageKeys[0]?.url || null,
    brandImageKeys,
    isDarkFirst,
    seeds,
    refColors,
    roles,
    sourcePages: (job.pages || []).map((p) => p.page),
    icons,
    fonts: {
      display: { family: displayFam, style: "Bold", fallback: isSerifDisplay ? "Georgia, serif" : "system-ui, sans-serif" },
      body: { family: bodyFam, style: "Regular", fallback: isSerifBody ? "Georgia, serif" : "system-ui, sans-serif" },
      mono: { family: monoFam, style: "Regular", fallback: "ui-monospace, Menlo, monospace" }
    },
    typeScale,
    shape: {
      none: 0,
      extraSmall: 4,
      small: 8,
      medium: 12,
      large: 16,
      extraLarge: 28,
      full: 9999,
      dominantRadius
    },
    spacing: {
      unit: 4,
      scale: [
        { token: "2xs", name: "2XS", px: 4 },
        { token: "xs", name: "XS", px: 8 },
        { token: "sm", name: "SM", px: 12 },
        { token: "md", name: "MD", px: 16 },
        { token: "lg", name: "LG", px: 24 },
        { token: "xl", name: "XL", px: 32 },
        { token: "2xl", name: "2XL", px: 48 },
        { token: "3xl", name: "3XL", px: 64 },
        { token: "4xl", name: "4XL", px: 96 }
      ],
      containerMax: 1280,
      gutterDesktop: 24,
      gutterTablet: 20,
      gutterMobile: 16,
      marginDesktop: 80,
      marginTablet: 32,
      marginMobile: 20
    },
    elevation: [
      { level: 0, name: "Flat", cssVar: "--md-sys-elevation-0", y: 0, blur: 0, spread: 0, alpha: 0, surfaceMixPct: 0 },
      { level: 1, name: "Raised", cssVar: "--md-sys-elevation-1", y: 1, blur: 3, spread: 1, alpha: 0.12, surfaceMixPct: 5 },
      { level: 2, name: "Card", cssVar: "--md-sys-elevation-2", y: 3, blur: 8, spread: 2, alpha: 0.14, surfaceMixPct: 8 },
      { level: 3, name: "Dropdown", cssVar: "--md-sys-elevation-3", y: 6, blur: 16, spread: 3, alpha: 0.16, surfaceMixPct: 11 },
      { level: 4, name: "Drawer", cssVar: "--md-sys-elevation-4", y: 10, blur: 24, spread: 4, alpha: 0.18, surfaceMixPct: 12 },
      { level: 5, name: "Modal", cssVar: "--md-sys-elevation-5", y: 14, blur: 32, spread: 6, alpha: 0.22, surfaceMixPct: 14 }
    ],
    motion: {
      easingEmphasized: "cubic-bezier(0.2, 0, 0, 1)",
      easingStandard: "cubic-bezier(0.2, 0, 0, 1)",
      easingDecelerate: "cubic-bezier(0, 0, 0, 1)",
      durationShort: 150,
      durationMedium: 300,
      durationLong: 500,
      posture: "Crisp, purposeful transitions \xB7 respects prefers-reduced-motion"
    },
    imagery: {
      treatment: "Full-bleed editorial photography with bottom scrim contrast guard; cards use crisp aspect crops.",
      heroAspect: "16:9",
      cardAspect: "4:3",
      overlayScrim: "linear-gradient(to top, rgba(0,0,0,0.68), transparent 60%)"
    },
    copySamples: domDesktop.copy
  };
  const built = buildM3DesignSystemRestJson(spec, nextVersion);
  let figBytes = design.import_page(JSON.stringify(built.restJson), imagesMap);
  if (typeof design.publish_library === "function") {
    const pubHandle = design.open(figBytes);
    try {
      design.publish_library(pubHandle, `${brandName} Material 3 Design System v${nextVersion} (from ${sourceVibeName})`);
      figBytes = design.save(pubHandle);
      try {
        const coverFrames = JSON.parse(design.frames(pubHandle));
        if (coverFrames[0]?.id) {
          const thumbPng = design.render(pubHandle, BigInt(coverFrames[0].id), 0.35);
          atomicWrite((0, import_node_path3.join)(job.sessionDir, "figma", "design-system.thumb.png"), thumbPng);
        }
      } catch {
      }
    } catch (e) {
      process.stderr.write(`ds-worker: library.publish warning: ${e instanceof Error ? e.message : String(e)}
`);
    } finally {
      design.close(pubHandle);
    }
  }
  const figPath = (0, import_node_path3.join)(job.sessionDir, "figma", "design-system.figcraft");
  const tokensPath = (0, import_node_path3.join)(job.sessionDir, "tokens.css");
  const docPath = (0, import_node_path3.join)(job.sessionDir, "DESIGN-SYSTEM.md");
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const driftedPages = findDriftedPages(job.sessionDir);
  const meta = {
    version: nextVersion,
    brandName,
    sourcePage: job.sourcePage,
    sourcePages: spec.sourcePages,
    sourceVibeName,
    generatedAt: nowIso,
    publishedAt: nowIso,
    fileUrl: `/${job.sessionId}/figma/design-system.figcraft`,
    tokensCssUrl: `/${job.sessionId}/tokens.css`,
    docUrl: `/${job.sessionId}/DESIGN-SYSTEM.md`,
    seedColors: {
      primary: seeds.primary,
      secondary: seeds.secondary,
      tertiary: seeds.tertiary,
      neutral: seeds.neutral,
      error: seeds.error
    },
    fonts: {
      display: spec.fonts.display.family,
      body: spec.fonts.body.family,
      mono: spec.fonts.mono.family
    },
    refColors,
    counts: built.counts,
    driftedPages
  };
  atomicWrite(figPath, figBytes);
  atomicWrite(tokensPath, emitTokensCss(spec, nextVersion));
  atomicWrite(docPath, emitDesignSystemMarkdown(spec, meta));
  atomicWrite(metaPath, JSON.stringify(meta, null, 2));
  atomicWrite(
    job.resultPath,
    JSON.stringify({
      ok: true,
      ms: Date.now() - t0,
      bytes: figBytes.length,
      meta
    })
  );
}
async function runPublish(job) {
  const t0 = Date.now();
  const design = (0, import_node_module.createRequire)((0, import_node_path3.join)(process.cwd(), "package.json"))("./scripts/craft/craft_design.js");
  const figPath = (0, import_node_path3.join)(job.sessionDir, "figma", "design-system.figcraft");
  const metaPath = (0, import_node_path3.join)(job.sessionDir, "figma", "design-system.meta.json");
  if (!(0, import_node_fs3.existsSync)(figPath)) throw new Error("figma/design-system.figcraft does not exist yet");
  const prevMeta = (0, import_node_fs3.existsSync)(metaPath) ? JSON.parse((0, import_node_fs3.readFileSync)(metaPath, "utf8")) : {
    version: 1,
    brandName: job.sessionId,
    sourcePage: "",
    sourceVibeName: "",
    generatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    publishedAt: null,
    fileUrl: `/${job.sessionId}/figma/design-system.figcraft`,
    tokensCssUrl: `/${job.sessionId}/tokens.css`,
    docUrl: `/${job.sessionId}/DESIGN-SYSTEM.md`,
    seedColors: {
      primary: { hex: "#6750A4", name: "Primary" },
      secondary: { hex: "#625B71", name: "Secondary" },
      tertiary: { hex: "#7D5260", name: "Tertiary" },
      neutral: { hex: "#F5F5F5", name: "Neutral" },
      error: { hex: "#BA1A1A", name: "Error" }
    },
    fonts: { display: "Inter", body: "Inter", mono: "Inter" },
    counts: { pages: 7, variables: 0, collections: 0, textStyles: 0, effectStyles: 0, componentSets: 0, components: 0 },
    driftedPages: []
  };
  const nextVersion = (prevMeta.version || 0) + 1;
  const bytes = (0, import_node_fs3.readFileSync)(figPath);
  const handle = design.open(new Uint8Array(bytes));
  let varsJson = "{}";
  let libraryPublishInfo = null;
  try {
    varsJson = design.tokens(handle);
    if (typeof design.publish_library === "function") {
      try {
        libraryPublishInfo = JSON.parse(
          design.publish_library(handle, `${prevMeta.brandName} Design System v${nextVersion}`)
        );
        const updatedBytes = design.save(handle);
        atomicWrite(figPath, updatedBytes);
        try {
          const coverFrames = JSON.parse(design.frames(handle));
          if (coverFrames[0]?.id) {
            const thumbPng = design.render(handle, BigInt(coverFrames[0].id), 0.35);
            atomicWrite((0, import_node_path3.join)(job.sessionDir, "figma", "design-system.thumb.png"), thumbPng);
          }
        } catch {
        }
      } catch (e) {
        process.stderr.write(`ds-worker publish: library.publish warning: ${e instanceof Error ? e.message : String(e)}
`);
      }
    }
  } finally {
    design.close(handle);
  }
  const { css, variableCount } = emitTokensCssFromFigCraftExport(varsJson, {
    brandName: prevMeta.brandName,
    sourcePage: prevMeta.sourcePage,
    version: nextVersion
  });
  const tokensPath = (0, import_node_path3.join)(job.sessionDir, "tokens.css");
  atomicWrite(tokensPath, css);
  const driftedPages = findDriftedPages(job.sessionDir);
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const updatedMeta = {
    ...prevMeta,
    version: nextVersion,
    publishedAt: nowIso,
    counts: { ...prevMeta.counts, variables: variableCount || prevMeta.counts.variables },
    driftedPages
  };
  atomicWrite(metaPath, JSON.stringify(updatedMeta, null, 2));
  const docPath = (0, import_node_path3.join)(job.sessionDir, "DESIGN-SYSTEM.md");
  const prevMd = (0, import_node_fs3.existsSync)(docPath) ? (0, import_node_fs3.readFileSync)(docPath, "utf8") : void 0;
  const { markdown, livePrimaryHex } = emitDesignSystemMarkdownFromFigCraftExport(varsJson, updatedMeta, prevMd);
  if (livePrimaryHex && livePrimaryHex !== updatedMeta.seedColors.primary.hex) {
    updatedMeta.seedColors = {
      ...updatedMeta.seedColors,
      primary: { ...updatedMeta.seedColors.primary, hex: livePrimaryHex }
    };
    atomicWrite(metaPath, JSON.stringify(updatedMeta, null, 2));
  }
  atomicWrite(docPath, markdown);
  atomicWrite(
    job.resultPath,
    JSON.stringify({
      ok: true,
      ms: Date.now() - t0,
      version: nextVersion,
      variableCount,
      driftedPages,
      meta: updatedMeta
    })
  );
}
async function runDiff(job) {
  const design = (0, import_node_module.createRequire)((0, import_node_path3.join)(process.cwd(), "package.json"))("./scripts/craft/craft_design.js");
  if (!(0, import_node_fs3.existsSync)(job.workingCopyPath)) throw new Error(`Working copy not found: ${job.workingCopyPath}`);
  const bytes = (0, import_node_fs3.readFileSync)(job.workingCopyPath);
  const handle = design.open(new Uint8Array(bytes));
  const changes = [];
  const frameSummaries = [];
  try {
    let frames = JSON.parse(design.frames(handle));
    const doc = parseCopy(bytes);
    const own = sitePages(doc).find((sp) => sp.page === job.page);
    if (own) frames = own.frames.map((f) => ({ id: f.id, name: `${job.page} \xB7 ${f.name}` }));
    const anchorsRaw = JSON.parse(design.anchors(handle));
    const anchorById = new Map(anchorsRaw.map((a) => [a.id, a]));
    for (const f of frames) {
      let frameChanges = 0;
      try {
        const cmp = JSON.parse(design.changes(handle, BigInt(f.id)));
        const list = (cmp.changes || []).map((c) => ({ ...c, kind: c.kind || (c.change === "changed" ? "modified" : c.change) || "modified" }));
        for (const ch of list) {
          const nid = Number(ch.id ?? ch.nodeId ?? 0);
          const anc = anchorById.get(nid);
          changes.push({
            viewport: f.name,
            nodeId: nid,
            name: String(ch.name || anc?.name || `Layer #${nid}`),
            type: String(ch.type || anc?.type || "LAYER"),
            selector: anc?.oskar?.selector || null,
            tag: anc?.oskar?.tag || null,
            kind: String(ch.kind || "modified"),
            details: ch
          });
          frameChanges++;
        }
      } catch {
        try {
          design.ready(handle, BigInt(f.id));
        } catch {
        }
      }
      frameSummaries.push({ name: f.name, viewport: f.name, changeCount: frameChanges });
    }
    if (changes.length === 0) {
    }
  } finally {
    design.close(handle);
  }
  const diff = {
    sessionId: job.sessionId,
    page: job.page,
    workingCopy: `/${job.sessionId}/figma/${(0, import_node_path3.basename)(job.workingCopyPath)}`,
    generatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    changeCount: changes.length,
    changes,
    comments: [],
    frameSummaries
  };
  const diffOutPath = (0, import_node_path3.join)(job.sessionDir, "figma", `${(0, import_node_path3.basename)(job.page, (0, import_node_path3.extname)(job.page))}.sync-diff.json`);
  atomicWrite(diffOutPath, JSON.stringify(diff, null, 2));
  atomicWrite(job.resultPath, JSON.stringify(diff));
}
async function main() {
  const arg = process.argv[2];
  if (!arg) {
    process.stderr.write("ds-worker: missing payload arg\n");
    process.exit(2);
  }
  const job = JSON.parse(arg);
  if (job.action === "generate") await runGenerate(job);
  else if (job.action === "publish") await runPublish(job);
  else if (job.action === "diff") await runDiff(job);
  else throw new Error(`Unknown ds-worker action`);
}
main().catch((e) => {
  process.stderr.write("ds-worker fatal: " + (e && e.stack ? e.stack : String(e)) + "\n");
  process.exit(1);
});
