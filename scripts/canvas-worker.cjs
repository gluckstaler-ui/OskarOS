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
var import_node_fs3 = require("node:fs");
var import_node_crypto = require("node:crypto");
var import_node_path2 = require("node:path");
var import_node_module = require("node:module");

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

// lib/canvas/interact/pack.ts
function unpack(pack, at) {
  const visit = (i, px, py) => {
    const [own, kids] = pack.nodes[i];
    const b = own.absoluteBoundingBox;
    const n = { ...own, _ref: i };
    const x = b ? b.x + px : px, y = b ? b.y + py : py;
    if (b) n.absoluteBoundingBox = { x, y, width: b.width, height: b.height };
    if (own.pluginData) n.pluginData = { ...own.pluginData, ...own.pluginData.oskar ? { oskar: { ...own.pluginData.oskar } } : {} };
    if (kids.length || own.type === "FRAME") n.children = kids.map((k) => visit(k, x, y));
    return n;
  };
  return visit(at.ref, at.x, at.y);
}
var layersOf = (n) => 1 + (n.children || []).reduce((a, c) => a + layersOf(c), 0);

// lib/canvas/interact/version.ts
var PROTO_VERSION = "25";

// lib/canvas/interact/screen.ts
function screenHeight(width) {
  return width >= 1200 ? 900 : width >= 700 ? 1024 : 844;
}

// lib/canvas/interact/build.ts
var idOf = (n) => n?.pluginData?.oskar?.id;
function find(n, id) {
  if (idOf(n) === id) return n;
  for (const c of n.children || []) {
    const r = find(c, id);
    if (r) return r;
  }
  return null;
}
var clone = (x) => JSON.parse(JSON.stringify(x));
var each = (n, f) => {
  f(n);
  for (const c of n.children || []) each(c, f);
};
var shift = (n, dx, dy) => each(n, (k) => {
  if (k.absoluteBoundingBox) {
    k.absoluteBoundingBox.x += dx;
    k.absoluteBoundingBox.y += dy;
  }
});
var look = (n) => JSON.stringify(n, (k, v) => k === "id" ? void 0 : v);
var placedLook = (n) => {
  const c = clone(n);
  shift(c, -c.absoluteBoundingBox.x, -c.absoluteBoundingBox.y);
  return look(c);
};
var CHILD_LAYOUT = ["layoutAlign", "layoutGrow", "layoutPositioning", "layoutSizingHorizontal", "layoutSizingVertical", "constraints", "gridColumnAnchorIndex", "gridColumnSpan", "gridRowAnchorIndex", "gridRowSpan", "gridChildHorizontalAlign", "gridChildVerticalAlign"];
function easingOf(css) {
  const c = (css || "ease").trim();
  const named = { ease: [0.25, 0.1, 0.25, 1], "ease-in": [0.42, 0, 1, 1], "ease-out": [0, 0, 0.58, 1], "ease-in-out": [0.42, 0, 0.58, 1] };
  if (c === "linear") return { type: "LINEAR" };
  const m = c.match(/^cubic-bezier\(([^)]+)\)$/);
  const b = m ? m[1].split(",").map(Number) : named[c];
  if (!b || b.length !== 4 || b.some((x) => !Number.isFinite(x))) return { type: "EASE_OUT" };
  return { type: "CUSTOM_CUBIC_BEZIER", easingFunctionCubicBezier: { x1: b[0], y1: b[1], x2: b[2], y2: b[3] } };
}
var smart = (ms, css) => ({ type: "SMART_ANIMATE", duration: Math.max(1, Math.round(ms)), easing: easingOf(css) });
var changeTo = (dest, transition) => ({ type: "NODE", destinationId: dest, navigation: "CHANGE_TO", transition, preserveScrollPosition: false });
var afterDelay = (ms) => ({ type: "AFTER_TIMEOUT", timeout: Math.max(1, Math.round(ms)) });
var clean2 = (t) => t.replace(/[,=]/g, " ").replace(/\s+/g, " ").trim();
function differing(a, b) {
  if (!a._stale && !b._stale && a._ref !== void 0 && a._ref === b._ref) return [];
  const id = idOf(a);
  const own = (n) => JSON.stringify(n, (k, v) => k === "id" || k === "children" || k === "_ref" || k === "_stale" ? void 0 : k === "absoluteBoundingBox" && v ? { w: Math.round(v.width * 2), h: Math.round(v.height * 2) } : v);
  const x = a.children || [], y = b.children || [];
  const A = a.absoluteBoundingBox, B = b.absoluteBoundingBox;
  const alike = own(a) === own(b) && x.length === y.length && x.every((c, i) => {
    const d = y[i], p = c.absoluteBoundingBox, q = d.absoluteBoundingBox;
    if (idOf(c) !== idOf(d)) return false;
    if (p && q && A && B && (Math.abs(p.x - A.x - (q.x - B.x)) > 0.6 || Math.abs(p.y - A.y - (q.y - B.y)) > 0.6)) return false;
    return !!idOf(c) || c._ref === d._ref || own(c) === own(d) && (c.children || []).length === (d.children || []).length;
  });
  if (!alike) return id ? [id] : [""];
  const out = [];
  for (let i = 0; i < x.length; i++) {
    const r = differing(x[i], y[i]);
    if (r.includes("")) return id ? [id] : [""];
    out.push(...r);
  }
  return out;
}
function buildWidth(cw, opts) {
  const { uid } = opts;
  const W = cw.width;
  const deviceH = screenHeight(W);
  const screenName = `${opts.title} \xB7 ${W}`;
  const treeOf = (doc) => cw.pack && doc.ref !== void 0 ? unpack(cw.pack, doc) : clone(doc);
  const docOf = (w) => treeOf(w.file.document);
  const basePage = () => cw.pack && cw.restAt ? unpack(cw.pack, cw.restAt) : clone(cw.base.document.children[0].children[0]);
  const stateOf = new Map(cw.states.map((st) => [st.id, st]));
  const screens = /* @__PURE__ */ new Map();
  const pageTree = (id) => id === "s0" ? basePage() : docOf(stateOf.get(id).walk);
  const textIn = (n) => {
    let t = "";
    if (n) each(n, (k) => {
      if (k.characters) t += k.characters + " ";
    });
    return clean2(t).slice(0, 36).trim();
  };
  for (const st of cw.states) {
    if (st.screen !== st.id && st.id !== "s0") continue;
    const index = /* @__PURE__ */ new Map();
    each(pageTree(st.id), (n) => {
      const id = idOf(n);
      if (id && !index.has(id)) index.set(id, n);
    });
    const label = st.path.map((t, k) => {
      const from = cw.states.find((x) => x.path.length === k && x.path.every((v, i) => v === st.path[i]));
      const at = screens.get(from?.screen || "s0")?.index.get(t) || screens.get("s0")?.index.get(t);
      const key = t.match(/\[([^\]]+)\]$/)?.[1];
      return [key, textIn(at)].filter(Boolean).join(" ") || t.split("/").pop();
    }).filter((l, k, a) => a.indexOf(l) === k).join(" \u203A ");
    screens.set(st.id, { id: st.id, frameId: uid(), label, index, states: [], regions: /* @__PURE__ */ new Map(), parts: [], modal: st.modal });
  }
  for (const st of cw.states) if (st.id !== st.screen && screens.has(st.screen) && st.walk && st.roots) screens.get(st.screen).states.push(st);
  const variables = [];
  const variable = (r) => variables.push({ id: r.varId, name: r.name, key: r.varId, variableCollectionId: opts.collection, resolvedType: "STRING", valuesByMode: { [opts.mode]: r.variants[0].name }, remote: false, scopes: ["ALL_SCOPES"], hiddenFromPublishing: false });
  const regionAt = /* @__PURE__ */ new Map();
  const insideOf = /* @__PURE__ */ new Map();
  for (const F of screens.values()) {
    if (!F.states.length) continue;
    const rootsOf = /* @__PURE__ */ new Map([[F.id, /* @__PURE__ */ new Map()]]);
    for (const st of F.states) rootsOf.set(st.id, new Map((docOf(st.walk).children || []).filter((c) => idOf(c)).map((c) => [idOf(c), c])));
    const lookIn = (g, state) => {
      for (const [id, sub] of rootsOf.get(state)) {
        if (id === g) return sub;
        if (g.startsWith(id + "/")) return find(sub, g);
      }
      const t = clone(F.index.get(g));
      for (const [id, sub] of rootsOf.get(state)) {
        if (!id.startsWith(g + "/")) continue;
        const swap = (n) => {
          const kids = n.children || [];
          for (let i = 0; i < kids.length; i++) {
            if (idOf(kids[i]) === id) {
              kids[i] = clone(sub);
              n._stale = true;
              return true;
            }
            if (swap(kids[i])) {
              n._stale = true;
              return true;
            }
          }
          return false;
        };
        swap(t);
      }
      return t;
    };
    const nested = /* @__PURE__ */ new Map(), outside = /* @__PURE__ */ new Set();
    const lookMemo = /* @__PURE__ */ new Map();
    const lookOnce = (g, state) => {
      const k = g + "|" + state;
      if (!lookMemo.has(k)) lookMemo.set(k, lookIn(g, state));
      return lookMemo.get(k);
    };
    for (const st of F.states) {
      const depth = stateOf.get(F.id).path.length + 1;
      const top = st.path.length > depth ? F.states.find((x) => x.path.length === depth && x.path.every((v, i) => v === st.path[i])) : void 0;
      if (!top) continue;
      const its = rootsOf.get(st.id), tops = rootsOf.get(top.id);
      const changed = [];
      let whole = [...tops.keys()].some((id) => ![...its.keys()].some((x) => x === id || id.startsWith(x + "/") || x.startsWith(id + "/")));
      for (const [id, sub] of its) {
        if (whole) break;
        const was = lookOnce(id, top.id);
        if (!was) {
          whole = true;
          break;
        }
        changed.push(...differing(was, sub));
      }
      if (whole || !changed.length || changed.some((c) => !c || tops.has(c))) continue;
      const inside = (c) => [...tops.keys()].some((t) => c.startsWith(t + "/"));
      const out = changed.filter((c) => !inside(c));
      if (out.some((c) => !F.index.has(c))) continue;
      const size = (id, state) => {
        const t = lookOnce(id, state);
        return t ? layersOf(t) : 0;
      };
      const within = changed.filter(inside);
      if (!within.length || within.reduce((a, c) => a + size(c, top.id), 0) > 0.6 * [...tops.values()].reduce((a, t) => a + layersOf(t), 0)) continue;
      nested.set(st.id, { top: top.id, changed: within });
      for (const c of out) outside.add(c);
    }
    const ids = [.../* @__PURE__ */ new Set([...[...rootsOf].filter(([id]) => !nested.has(id)).flatMap(([, m]) => [...m.keys()]), ...outside])].filter((id) => F.index.has(id));
    const ownLook = (tree, g, parts = ids) => {
      const t = clone(tree);
      const mask = (n) => {
        delete n._ref;
        delete n._stale;
        const kids = n.children || [];
        for (let i = 0; i < kids.length; i++) {
          const id = idOf(kids[i]);
          if (id && id !== g && parts.includes(id)) kids[i] = { name: id, absoluteBoundingBox: { x: 0, y: 0, width: 0, height: 0 } };
          else mask(kids[i]);
        }
      };
      mask(t);
      return placedLook(t);
    };
    for (const g of ids) {
      const slotOf = F.index.get(g);
      const r = { id: g, ref: slotOf._ref, slot: slotOf.absoluteBoundingBox, varId: `VariableID:${uid()}`, name: `${F.label || "Start"} / ${textIn(F.index.get(g)) || F.index.get(g).name} \xB7 ${W}`, variants: [], of: /* @__PURE__ */ new Map() };
      const looks = /* @__PURE__ */ new Map();
      for (const id of [F.id, ...F.states.map((x) => x.id)]) {
        const nest = nested.get(id);
        if (nest && rootsOf.get(nest.top).size && [...rootsOf.get(nest.top).keys()].some((x) => x === g || x.startsWith(g + "/") && !outside.has(g))) {
          const v2 = r.of.get(nest.top);
          if (v2) {
            r.of.set(id, v2);
            r.variants.find((x) => x.name === v2).states.push(id);
          }
          continue;
        }
        const tree = lookOnce(g, id);
        if (!tree) continue;
        const l = ownLook(tree, g);
        let v = looks.get(l);
        if (!v) {
          const st = stateOf.get(id), t = st.path[st.path.length - 1];
          const label = id === F.id ? "Rest" : textIn(F.index.get(t)) || clean2((t || "").split("/").pop() || id);
          const used = new Set(r.variants.map((x) => x.name));
          let name = label;
          for (let k = 2; used.has(name); k++) name = `${label} ${k}`;
          v = { name, tree, states: [] };
          r.variants.push(v);
          looks.set(l, v);
        }
        v.states.push(id);
        r.of.set(id, v.name);
      }
      if (r.variants.length < 2) continue;
      F.regions.set(g, r);
      if (!regionAt.has(g + "|" + r.ref)) regionAt.set(g + "|" + r.ref, r);
      variable(r);
    }
    for (const top of new Set([...nested.values()].map((n) => n.top))) {
      const own = [...nested].filter(([, n]) => n.top === top), parts = [...new Set(own.flatMap(([, n]) => n.changed))];
      const map = /* @__PURE__ */ new Map();
      const openedBy = stateOf.get(top).path.at(-1), label = openedBy.match(/\[([^\]]+)\]$/)?.[1] || textIn(F.index.get(openedBy)) || "Open";
      for (const g of parts) {
        const restLook = lookOnce(g, top);
        if (!restLook) continue;
        const r = { id: g, ref: restLook._ref, slot: restLook.absoluteBoundingBox, varId: `VariableID:${uid()}`, name: `${F.label || "Start"} / ${label} / ${textIn(restLook) || restLook.name} \xB7 ${W}`, variants: [], of: /* @__PURE__ */ new Map() };
        const looks = /* @__PURE__ */ new Map();
        for (const id of [top, ...own.map(([x]) => x)]) {
          const tree = lookOnce(g, id);
          if (!tree) continue;
          const l = ownLook(tree, g, parts);
          let v = looks.get(l);
          if (!v) {
            const t = stateOf.get(id).path.at(-1) || "";
            const name0 = id === top ? "Rest" : clean2(t.match(/\[([^\]]+)\]$/)?.[1] || t.split("/").pop() || id), used = new Set(r.variants.map((x) => x.name));
            let name = name0;
            for (let k = 2; used.has(name); k++) name = `${name0} ${k}`;
            v = { name, tree, states: [] };
            r.variants.push(v);
            looks.set(l, v);
          }
          v.states.push(id);
          r.of.set(id, v.name);
        }
        if (r.variants.length < 2) continue;
        map.set(g, r);
        F.parts.push(r);
        variable(r);
      }
      insideOf.set(top, map);
    }
  }
  const regionOf = (F, n, states) => {
    const id = idOf(n);
    if (!id) return void 0;
    for (const s of states) {
      const r = insideOf.get(s)?.get(id);
      if (r) return r;
    }
    return F.regions.get(id) || regionAt.get(id + "|" + n._ref);
  };
  const edgesFrom = /* @__PURE__ */ new Map();
  for (const e of cw.edges) {
    if (!edgesFrom.has(e.from)) edgesFrom.set(e.from, /* @__PURE__ */ new Map());
    edgesFrom.get(e.from).set(e.target, e);
  }
  const explored = new Map(cw.states.map((st) => [st.id, new Set(st.explored || [])]));
  const overlays = [];
  const overlayFor = /* @__PURE__ */ new Map();
  const overlay = (kind, message) => {
    const k = kind + "\0" + message;
    if (!overlayFor.has(k)) {
      const f = alertFrame(kind, message, uid);
      overlays.push(f);
      overlayFor.set(k, f.id);
    }
    return overlayFor.get(k);
  };
  const linkTo = (url) => {
    try {
      const u = new URL(url), p = opts.pageUrl ? new URL(opts.pageUrl) : null;
      return p && u.origin === p.origin && /\.html?$/i.test(u.pathname) ? `${u.origin}/canvas${u.pathname}` : url;
    } catch {
      return url;
    }
  };
  const clicks = (F, target, states) => {
    let e;
    const inScreen = (x) => !!x?.to && stateOf.get(x.to).screen !== x.to;
    for (const s of states) if (s !== F.id && inScreen(edgesFrom.get(s)?.get(target))) {
      e = edgesFrom.get(s).get(target);
      break;
    }
    if (!e) e = edgesFrom.get(F.id)?.get(target);
    if (!e) {
      for (const s of states) if (s !== F.id && (e = edgesFrom.get(s)?.get(target))) break;
    }
    if (!e && !screens.get("s0").states.some((x) => states.includes(x.id))) {
      const rest = edgesFrom.get("s0")?.get(target);
      if (rest && F.id !== "s0" && (inScreen(rest) || rest.call)) e = rest;
    }
    if (!e) return [];
    const actions = [];
    if (e.call?.alert != null) actions.push({ type: "NODE", destinationId: overlay("alert", e.call.alert), navigation: "OVERLAY", transition: null });
    else if (e.call?.confirm != null) actions.push({ type: "NODE", destinationId: overlay("confirm", e.call.confirm), navigation: "OVERLAY", transition: null });
    else if (e.call?.open) actions.push({ type: "URL", url: linkTo(e.call.open), openInNewTab: false });
    const tr = e.transition ? smart(e.transition.duration, e.transition.easing) : null;
    const to = e.to ? stateOf.get(e.to) : void 0;
    if (to) {
      const G = screens.get(to.screen);
      const here = G === F || e.shared || stateOf.get(e.from).screen === G.id;
      const from = here && stateOf.get(e.from).screen === G.id ? e.from : G.id;
      for (const r of [...G.regions.values(), ...G.parts]) {
        const want = r.of.get(to.id), had = r.of.get(from);
        if (want != null && want !== had) actions.push({ type: "SET_VARIABLE", variableId: r.varId, variableValue: { type: "STRING", resolvedType: "STRING", value: want } });
      }
      if (!here) actions.push({ type: "NODE", destinationId: G.frameId, navigation: "NAVIGATE", transition: tr, preserveScrollPosition: true });
    }
    return actions.length ? [{ trigger: { type: "ON_CLICK" }, actions, ...tr ? { transition: tr } : {} }] : [];
  };
  const PER_ROW = 10;
  const order = [...screens.values()];
  const heightOf = (F) => [...F.index.values()][0]?.absoluteBoundingBox?.height || deviceH;
  const rowH = [];
  order.forEach((F, k) => {
    const r = Math.floor(k / PER_ROW);
    rowH[r] = Math.max(rowH[r] || 0, heightOf(F));
  });
  const rowY = rowH.map((_, r) => rowH.slice(0, r).reduce((a, h) => a + h + 300, 0));
  const components = {};
  const componentSets = {};
  const sets = [];
  let setY = rowY[rowY.length - 1] + rowH[rowH.length - 1] + 900;
  const addSet = (name, variants, slot) => {
    const setId = uid();
    const props = [...new Set(variants.flatMap((v) => Object.keys(v.props)))];
    const gap = 40;
    let vx = 0, hMax = 0;
    const kids = [];
    for (const v of variants) {
      v.id = uid();
      const vname = props.map((p) => `${p}=${v.props[p] ?? ""}`).join(", ");
      const box = v.tree.absoluteBoundingBox || slot;
      const w = Math.max(slot.width, box.width), h = Math.max(slot.height, box.height);
      const comp = { id: v.id, name: vname, type: "COMPONENT", visible: true, absoluteBoundingBox: { x: vx, y: setY + gap, width: w, height: h }, fills: [], strokes: [], effects: [], clipsContent: false, children: [v.tree] };
      shift(v.tree, vx - slot.x, setY + gap - slot.y);
      kids.push(comp);
      components[v.id] = { key: v.id, name: vname, description: "", componentSetId: setId, __node: comp };
      vx += w + gap;
      hMax = Math.max(hMax, h);
    }
    for (const v of variants) kids.find((k) => k.id === v.id).interactions = v.interactions.map((it) => ({ trigger: it.trigger, actions: [changeTo(it.__to.id, it.__transition)] }));
    sets.push({
      id: setId,
      name: `${name} \xB7 ${W}`,
      type: "COMPONENT_SET",
      visible: true,
      absoluteBoundingBox: { x: 0, y: setY, width: vx, height: hMax + 2 * gap },
      fills: [],
      strokes: [{ type: "SOLID", visible: true, opacity: 1, blendMode: "NORMAL", color: { r: 0.59, g: 0.28, b: 1, a: 1 } }],
      strokeWeight: 1,
      effects: [],
      clipsContent: false,
      componentPropertyDefinitions: Object.fromEntries(props.map((p) => [p, { type: "VARIANT", defaultValue: variants[0].props[p] ?? "", variantOptions: [...new Set(variants.map((v) => v.props[p] ?? ""))] }])),
      children: kids
    });
    componentSets[setId] = { key: setId, name: `${name} \xB7 ${W}`, description: "" };
    setY += hMax + 2 * gap + 60;
  };
  const instanceOf = (el, variantId) => {
    const main2 = components[variantId].__node;
    const inst = { id: uid(), name: el.name, type: "INSTANCE", componentId: variantId, visible: true, children: clone(main2.children), absoluteBoundingBox: clone(el.absoluteBoundingBox), fills: [], strokes: [], effects: [], clipsContent: false, pluginData: el.pluginData };
    for (const f of CHILD_LAYOUT) if (el[f] !== void 0) inst[f] = el[f];
    const mb = main2.absoluteBoundingBox;
    for (const c of inst.children) shift(c, el.absoluteBoundingBox.x - mb.x, el.absoluteBoundingBox.y - mb.y);
    each(inst, (k) => {
      if (k !== inst) k.id = `I${inst.id};${k.id}`;
    });
    return inst;
  };
  const hoverAt = /* @__PURE__ */ new Map(), animAt = /* @__PURE__ */ new Map();
  for (const h of cw.hovers) hoverAt.set(h.target + "|" + h.at?.ref, h);
  for (const a of cw.animations) {
    const k = a.target + "|" + a.at?.ref;
    animAt.set(k, [...animAt.get(k) || [], a]);
  }
  const looksOf = /* @__PURE__ */ new Map();
  const lookTrees = /* @__PURE__ */ new Map();
  if (cw.data) {
    const add = (g, name, tree) => {
      const list = lookTrees.get(g) || (lookTrees.set(g, []), lookTrees.get(g));
      let nm = name;
      for (let k = 2; list.some((l) => l.name === nm); k++) nm = `${name} ${k}`;
      list.push({ name: nm, tree });
      return nm;
    };
    const listName = (l, k) => l.match(/\[([^\]]+)\]/g)?.pop()?.slice(1, -1) || `list ${k + 1}`;
    for (const [item, byList] of Object.entries(cw.data.drag.looks || {})) for (const [list, lk] of Object.entries(byList)) {
      const name = add(item, `In ${listName(list, cw.data.drag.zones.findIndex((z) => z.list === list))}`, () => {
        const t = docOf(lk.walk);
        each(t, (n) => {
          const id = idOf(n);
          if (id && id.startsWith(lk.at)) n.pluginData.oskar.id = item + id.slice(lk.at.length);
        });
        return t;
      });
      const m = looksOf.get(item) || { in: {} };
      m.in[list] = name;
      looksOf.set(item, m);
    }
    for (const i of cw.data.inputs) if (i.focus) looksOf.set(i.el, { ...looksOf.get(i.el) || { in: {} }, focus: add(i.el, "Focus", () => docOf(i.focus)) });
  }
  const restRef = /* @__PURE__ */ new Map();
  for (const [id, n] of screens.get("s0").index) restRef.set(id, n._ref);
  const builtFor = /* @__PURE__ */ new Map();
  let introMs = 0;
  const behaves = (id, ref) => hoverAt.has(id + "|" + ref) || animAt.has(id + "|" + ref) || lookTrees.has(id) && restRef.get(id) === ref;
  const hidden = (F, n) => {
    const id = idOf(n);
    return !!F.modal && !!id && id !== F.modal && !id.startsWith(F.modal + "/") && !F.modal.startsWith(id + "/");
  };
  const doesInside = (F, n, states) => {
    const out = [];
    for (const c of n.children || []) each(c, (k) => {
      const id = idOf(k);
      if (!id) return;
      if (hidden(F, k)) return;
      const r = regionOf(F, k, states);
      if (r) out.push(r.varId);
      const ix = clicks(F, id, states);
      if (ix.length) out.push(id + JSON.stringify(ix));
    });
    return out.join("");
  };
  const behaviourOf = (F, el, states) => {
    const id = idOf(el), at = id + "|" + el._ref;
    const key = at + "" + doesInside(F, el, states);
    if (builtFor.has(key)) return builtFor.get(key);
    builtFor.set(key, null);
    const slot = el.absoluteBoundingBox;
    const placed = (t, from) => {
      const o = from || t.absoluteBoundingBox;
      shift(t, slot.x - o.x, slot.y - o.y);
      each(t, (k) => {
        k.id = uid();
      });
      wire(F, t, states);
      return t;
    };
    const rest = () => placed(clone(el), slot);
    const hover = hoverAt.get(at), anims = (animAt.get(at) || []).filter((a) => a.snapshots.length >= 2);
    const hoverV = (props) => ({ props: { ...props, State: "Hover" }, tree: placed(docOf(hover.walk), hover.at), interactions: [] });
    const hoverTr = hover?.transition ? smart(hover.transition.duration, hover.transition.easing) : null;
    const entry = anims.find((a) => a.timing.iterations != null), loop = anims.find((a) => a.timing.iterations == null);
    const variants = [];
    let start2 = 0, restAt = 0;
    if (entry) {
      const fromV = { props: { Enter: "From", State: "Default" }, tree: placed(docOf(entry.snapshots[0].walk), entry.at), interactions: [] };
      const toV = { props: { Enter: "To", State: "Default" }, tree: rest(), interactions: [] };
      variants.push(fromV, toV);
      restAt = 1;
      if (F.id === "s0") introMs = Math.max(introMs, entry.timing.delay + entry.timing.duration);
      const ease = entry.keyframes[0]?.easing !== "linear" ? entry.keyframes[0]?.easing : entry.timing.easing;
      fromV.interactions.push({ trigger: afterDelay(entry.timing.delay), actions: [], __to: toV, __transition: smart(entry.timing.duration, ease) });
      if (hover) {
        const hv = hoverV({ Enter: "To" });
        variants.push(hv);
        toV.interactions.push({ trigger: { type: "ON_HOVER" }, actions: [], __to: hv, __transition: hoverTr });
      }
    } else if (loop) {
      const D = loop.timing.duration;
      const seq = loop.snapshots.map((sn, i) => ({ offset: sn.offset, easing: loop.keyframes[i]?.easing || loop.timing.easing, look: JSON.stringify(sn.walk.file.document), sn, v: null }));
      const states_ = [];
      for (const f of seq) {
        let k = states_.find((x) => x.look === f.look);
        if (!k) {
          k = { look: f.look, v: { props: { Frame: String(states_.length + 1) }, tree: placed(docOf(f.sn.walk), loop.at), interactions: [] } };
          states_.push(k);
        }
        f.v = k.v;
      }
      if (states_.length >= 2) {
        let hold = 0;
        for (let i = 0; i < seq.length; i++) {
          const a = seq[i], next = seq[(i + 1) % seq.length];
          const span = i + 1 < seq.length ? (next.offset - a.offset) * D : 0;
          if (next.v === a.v) {
            hold += span;
            continue;
          }
          a.v.interactions.push({ trigger: afterDelay(hold), actions: [], __to: next.v, __transition: i + 1 < seq.length ? smart(span, a.easing) : null });
          hold = 0;
        }
        variants.push(...states_.map((x) => x.v));
      }
    } else {
      const dv = { props: { State: "Default" }, tree: rest(), interactions: [] };
      variants.push(dv);
      if (hover) {
        const hv = hoverV({});
        variants.push(hv);
        dv.interactions.push({ trigger: { type: "ON_HOVER" }, actions: [], __to: hv, __transition: hoverTr });
      }
      if (restRef.get(id) === el._ref) for (const l of lookTrees.get(id) || []) variants.push({ props: { State: l.name }, tree: placed(l.tree()), interactions: [] });
    }
    if (variants.length < 2) return null;
    addSet(textIn(el) || el.name || "Component", variants, slot);
    const b = { start: variants[start2].id, rest: variants[restAt].id, entry: !!entry };
    builtFor.set(key, b);
    return b;
  };
  const setFor = /* @__PURE__ */ new Map(), building = /* @__PURE__ */ new Set();
  const setOf = (F, r) => {
    if (building.has(r.varId)) return void 0;
    const key = r.varId + "" + r.variants.map((v) => doesInside(F, { children: [v.tree] }, v.states)).join("");
    if (setFor.has(key)) return setFor.get(key);
    building.add(r.varId);
    const variants = r.variants.map((v) => {
      const t = clone(v.tree);
      each(t, (n) => {
        n.id = uid();
      });
      const box = { children: [t] };
      wire(F, box, v.states);
      return { props: { State: v.name }, tree: box.children[0], interactions: [] };
    });
    building.delete(r.varId);
    addSet(r.name.replace(/ · \d+$/, ""), variants, r.slot);
    setFor.set(key, variants[0].id);
    return variants[0].id;
  };
  const wire = (F, root, states, play) => {
    const visit = (n, isRoot) => {
      const kids = n.children || [];
      for (let i = 0; i < kids.length; i++) {
        const k = kids[i], id = idOf(k);
        if (hidden(F, k)) continue;
        const r = regionOf(F, k, states), set = r && setOf(F, r);
        if (r && set) {
          const inst = instanceOf(k, set);
          inst.boundVariables = { componentProperties: { State: { type: "VARIABLE_ALIAS", id: r.varId } } };
          kids[i] = inst;
          continue;
        }
        const b = id && behaves(id, k._ref) ? behaviourOf(F, k, states) : null;
        if (b) {
          const inst = instanceOf(k, b.entry && !(play ? play(id) : F.id !== "s0" && !restRef.has(id)) ? b.rest : b.start);
          const ix = clicks(F, id, states);
          if (ix.length) inst.interactions = ix;
          kids[i] = inst;
        } else visit(k, false);
      }
      const own = idOf(n);
      if (own && !isRoot) {
        const ix = clicks(F, own, states);
        if (ix.length) n.interactions = [...n.interactions || [], ...ix];
      }
    };
    visit(root, true);
  };
  const frames = [];
  order.forEach((F, k) => {
    const f = pageTree(F.id);
    each(f, (n) => {
      n.id = uid();
    });
    f.id = F.frameId;
    f.name = F.label ? `${screenName} \xB7 ${F.label}` : screenName;
    wire(F, f, [F.id]);
    shift(f, k % PER_ROW * (W + 200) - f.absoluteBoundingBox.x, rowY[Math.floor(k / PER_ROW)] - f.absoluteBoundingBox.y);
    frames.push(f);
  });
  const screen = frames[0];
  let intro = null;
  if (introMs > 0) {
    const F = screens.get("s0");
    intro = pageTree("s0");
    each(intro, (n) => {
      n.id = uid();
    });
    intro.name = `${screenName} \xB7 Intro`;
    wire(F, intro, ["s0"], () => true);
    shift(intro, -(W + 200) - intro.absoluteBoundingBox.x, -intro.absoluteBoundingBox.y);
    intro.interactions = [{ trigger: afterDelay(introMs + 50), actions: [{ type: "NODE", destinationId: screen.id, navigation: "NAVIGATE", transition: null, preserveScrollPosition: false }] }];
  }
  for (const tl of cw.timelines || []) {
    const ids = tl.beats.map(() => uid());
    const y0 = rowY[rowY.length - 1] + rowH[rowH.length - 1] + 400;
    tl.beats.forEach((b, k) => {
      const f = docOf(b.walk);
      each(f, (n) => {
        n.id = uid();
      });
      f.id = ids[k];
      f.name = `${screenName} \xB7 ${(b.at / 1e3).toFixed(2)} s`;
      shift(f, k * (W + 200) - f.absoluteBoundingBox.x, y0 - f.absoluteBoundingBox.y);
      const next = tl.beats[k + 1];
      if (next) {
        const gap = Math.max(1, next.at - b.at), motion = next.moving || b.moving;
        f.interactions = [{ trigger: afterDelay(motion ? 1 : gap), actions: [{ type: "NODE", destinationId: ids[k + 1], navigation: "NAVIGATE", transition: motion ? smart(gap, "linear") : null, preserveScrollPosition: false }] }];
      }
      if (k === 0 && opts.sound) f.pluginData = { ...f.pluginData || {}, oskar: { ...f.pluginData?.oskar || {}, sound: opts.sound } };
      frames.push(f);
    });
    for (const f of [screen, ...intro ? [intro] : []]) {
      const trig = find(f, tl.trigger);
      if (trig && ids.length) trig.interactions = [...trig.interactions || [], { trigger: { type: "ON_CLICK" }, actions: [{ type: "NODE", destinationId: ids[0], navigation: "NAVIGATE", transition: null, preserveScrollPosition: false }] }];
    }
  }
  const data = cw.data;
  if (data) {
    const items = new Set(data.drag.items);
    const zoneList = new Map(data.drag.zones.map((z) => [z.zone, z.list]));
    const computedAt = /* @__PURE__ */ new Map();
    for (const c of data.computed) computedAt.set(c.el, [...computedAt.get(c.el) || [], c]);
    const inputAt = new Map(data.inputs.map((i) => [i.el, i]));
    const filterOf = /* @__PURE__ */ new Map();
    for (const i of data.inputs) for (const [item, text] of Object.entries(i.filters?.items || {})) filterOf.set(item, { input: i.el, text });
    const rgb = (c) => {
      const m = c.match(/rgba?\(([^)]+)\)/);
      if (!m) return null;
      const [r, g, b, a = "1"] = m[1].split(/[ ,/]+/).filter(Boolean);
      return { r: +r / 255, g: +g / 255, b: +b / 255, a: +a };
    };
    const mark = (n, k, v) => {
      n.pluginData = { ...n.pluginData || {}, oskar: { ...n.pluginData?.oskar || {}, [k]: v } };
    };
    const texts = (n) => (n.children || []).filter((c) => c.type === "TEXT");
    for (const root of [...frames, ...intro ? [intro] : [], ...sets]) each(root, (n) => {
      const id = idOf(n);
      if (!id) return;
      if (items.has(id)) mark(n, "drag", String(data.drag.rank?.[id] ?? ""));
      if (zoneList.has(id)) mark(n, "dropList", zoneList.get(id));
      const f = filterOf.get(id);
      if (f) mark(n, "filter", JSON.stringify(f));
      for (const c of computedAt.get(id) || []) {
        const t = texts(n)[Math.min(c.text, texts(n).length - 1)];
        if (t) mark(t, "computed", JSON.stringify({ kind: c.kind, lists: c.lists, field: c.field, sep: c.format.sep, shown: !!c.shown }));
      }
      if (looksOf.has(id)) mark(n, "looks", JSON.stringify(looksOf.get(id)));
      const inp = inputAt.get(id);
      if (inp) {
        const t = texts(n)[0];
        if (t) mark(t, "input", JSON.stringify({ key: inp.el, placeholder: inp.placeholder, color: rgb(inp.color) }));
      }
    });
  }
  let ox = 0;
  const oy = rowY[rowY.length - 1] + rowH[rowH.length - 1] + 300;
  for (const o of overlays) {
    shift(o, ox - o.absoluteBoundingBox.x, oy - o.absoluteBoundingBox.y);
    ox += o.absoluteBoundingBox.width + 80;
  }
  for (const c of Object.values(components)) delete c.__node;
  for (const f of [...frames, ...intro ? [intro] : []]) if (f.absoluteBoundingBox.height > deviceH + 1) f.overflowDirection = "VERTICAL_SCROLLING";
  const start = intro || screen;
  const canvas = {
    id: opts.pageId,
    name: `${W}`,
    type: "CANVAS",
    backgroundColor: { r: 0.9, g: 0.9, b: 0.9, a: 1 },
    children: [...frames, ...intro ? [intro] : [], ...overlays, ...sets],
    flowStartingPoints: [{ nodeId: start.id, name: screenName }],
    prototypeStartNodeID: start.id,
    prototypeDevice: { type: "CUSTOM", size: { width: W, height: deviceH }, rotation: "NONE" }
  };
  each(canvas, (n) => {
    delete n._ref;
    delete n._stale;
  });
  return { canvas, components, componentSets, variables };
}
function alertFrame(kind, message, uid) {
  const W = 448, pad = 24;
  const lines = Math.max(1, Math.ceil(message.length / 52));
  const H = pad + 20 + 12 + lines * 20 + 24 + 32 + pad;
  const font = { fontFamily: "Inter", fontPostScriptName: null, fontWeight: 400, fontSize: 14, textAlignHorizontal: "LEFT", textAlignVertical: "TOP", letterSpacing: 0, lineHeightPx: 20, lineHeightUnit: "PIXELS" };
  const ink = { type: "SOLID", visible: true, opacity: 1, blendMode: "NORMAL", color: { r: 0.13, g: 0.13, b: 0.13, a: 1 } };
  const text = (chars, y, h, extra = {}) => ({ id: uid(), name: "Text", type: "TEXT", visible: true, characters: chars, absoluteBoundingBox: { x: pad, y, width: W - 2 * pad, height: h }, style: { ...font, ...extra }, fills: [ink], strokes: [], effects: [], characterStyleOverrides: [], styleOverrideTable: {} });
  const btnY = H - pad - 32;
  const button = (label, x, primary, close) => ({
    id: uid(),
    name: label,
    type: "FRAME",
    visible: true,
    absoluteBoundingBox: { x, y: btnY, width: 72, height: 32 },
    cornerRadius: 16,
    fills: [primary ? { type: "SOLID", visible: true, opacity: 1, blendMode: "NORMAL", color: { r: 0.1, g: 0.45, b: 0.91, a: 1 } } : { type: "SOLID", visible: true, opacity: 1, blendMode: "NORMAL", color: { r: 1, g: 1, b: 1, a: 1 } }],
    strokes: primary ? [] : [{ type: "SOLID", visible: true, opacity: 1, blendMode: "NORMAL", color: { r: 0.85, g: 0.86, b: 0.88, a: 1 } }],
    strokeWeight: 1,
    effects: [],
    clipsContent: false,
    interactions: close ? [{ trigger: { type: "ON_CLICK" }, actions: [{ type: "CLOSE" }] }] : [],
    children: [{ id: uid(), name: "Text", type: "TEXT", visible: true, characters: label, absoluteBoundingBox: { x, y: btnY + 6, width: 72, height: 20 }, style: { ...font, fontWeight: 500, textAlignHorizontal: "CENTER" }, fills: [primary ? { ...ink, color: { r: 1, g: 1, b: 1, a: 1 } } : { ...ink, color: { r: 0.1, g: 0.45, b: 0.91, a: 1 } }], strokes: [], effects: [], characterStyleOverrides: [], styleOverrideTable: {} }]
  });
  const kids = [
    text("localhost says", pad, 20, { fontWeight: 600, fontSize: 15 }),
    text(message, pad + 20 + 12, lines * 20),
    button("OK", W - pad - 72, true, true),
    ...kind === "confirm" ? [button("Cancel", W - pad - 72 - 8 - 72, false, true)] : []
  ];
  return {
    id: uid(),
    name: `${kind === "alert" ? "Alert" : "Confirm"} \xB7 ${message.slice(0, 48)}`,
    type: "FRAME",
    visible: true,
    absoluteBoundingBox: { x: 0, y: 0, width: W, height: H },
    cornerRadius: 8,
    clipsContent: true,
    fills: [{ type: "SOLID", visible: true, opacity: 1, blendMode: "NORMAL", color: { r: 1, g: 1, b: 1, a: 1 } }],
    strokes: [],
    effects: [{ type: "DROP_SHADOW", visible: true, blendMode: "NORMAL", color: { r: 0, g: 0, b: 0, a: 0.3 }, offset: { x: 0, y: 4 }, radius: 16, spread: 0 }],
    overlayPositionType: "TOP_CENTER",
    overlayBackgroundInteraction: "NONE",
    overlayBackground: { type: "NONE" },
    children: kids
  };
}
function buildDeck(title, deck, uid) {
  const ids = deck.slides.map(() => uid());
  const morphs = deck.slides.map((sl) => {
    const m = /* @__PURE__ */ new Set();
    each(sl.walk.file.document, (n) => {
      if (n.pluginData?.oskar?.morph) m.add(n.pluginData.oskar.morph);
    });
    return m;
  });
  let from = 0;
  const go = (k) => {
    const to = Math.max(0, Math.min(ids.length - 1, k));
    const shared = [...morphs[from]].some((m) => morphs[to].has(m));
    return { type: "NODE", destinationId: ids[to], navigation: "NAVIGATE", transition: shared ? smart(400, "ease") : null, preserveScrollPosition: false };
  };
  const key = (codes, k) => ({ trigger: { type: "ON_KEY_DOWN", device: "KEYBOARD", keyCodes: codes }, actions: [go(k)] });
  const frames = deck.slides.map((sl, i) => {
    from = i;
    const f = clone(sl.walk.file.document);
    each(f, (n) => {
      n.id = uid();
    });
    f.id = ids[i];
    f.type = "FRAME";
    f.name = `${String(i + 1).padStart(2, "0")} ${sl.label}`;
    shift(f, i * (deck.width + 200) - f.absoluteBoundingBox.x, -f.absoluteBoundingBox.y);
    f.absoluteBoundingBox.width = deck.width;
    f.absoluteBoundingBox.height = deck.height;
    f.clipsContent = true;
    f.visible = true;
    f.opacity = 1;
    const ix = [];
    if (i < ids.length - 1) ix.push(key([39], i + 1), key([32], i + 1), key([34], i + 1), { trigger: { type: "ON_CLICK" }, actions: [go(i + 1)] });
    if (i > 0) ix.push(key([37], i - 1), key([33], i - 1), key([36], 0));
    if (i < ids.length - 1) ix.push(key([35], ids.length - 1));
    for (let d = 1; d <= Math.min(9, ids.length); d++) if (d - 1 !== i) ix.push(key([48 + d], d - 1));
    f.interactions = ix;
    return f;
  });
  return {
    name: title,
    document: { id: "0:0", name: "Document", type: "DOCUMENT", children: [{
      id: "0:1",
      name: "Deck",
      type: "CANVAS",
      backgroundColor: { r: 0.9, g: 0.9, b: 0.9, a: 1 },
      children: frames,
      flowStartingPoints: [{ nodeId: ids[0], name: title }],
      prototypeStartNodeID: ids[0],
      prototypeDevice: { type: "CUSTOM", size: { width: deck.width, height: deck.height }, rotation: "NONE" }
    }] },
    components: {},
    componentSets: {},
    styles: {},
    schemaVersion: 0
  };
}
function buildPrototype(title, widths, sound, pageUrl) {
  const deck = widths.find((w) => w.deck)?.deck;
  if (deck) {
    let k = 0;
    return buildDeck(title, deck, () => `9000:${++k}`);
  }
  let n = 0;
  const uid = () => `9000:${++n}`;
  const components = {};
  const componentSets = {};
  const collection = "VariableCollectionId:9000:0", mode = "9000:0";
  const variables = [];
  const canvases = widths.map((cw, i) => {
    const b = buildWidth(cw, { title, uid, pageId: `0:${i + 1}`, collection, mode, sound, pageUrl });
    Object.assign(components, b.components);
    Object.assign(componentSets, b.componentSets);
    variables.push(...b.variables);
    return b.canvas;
  });
  const meta = variables.length ? {
    variableCollections: { [collection]: { id: collection, name: "Prototype state", key: collection, modes: [{ modeId: mode, name: "State" }], defaultModeId: mode, variableIds: variables.map((v) => v.id), remote: false, hiddenFromPublishing: false } },
    variables: Object.fromEntries(variables.map((v) => [v.id, v]))
  } : void 0;
  return { name: title, document: { id: "0:0", name: "Document", type: "DOCUMENT", children: canvases }, components, componentSets, styles: {}, schemaVersion: 0, ...meta ? { meta } : {} };
}

// lib/canvas/interact/capture.ts
var lookWalks = (d) => [
  ...Object.values(d?.drag.looks || {}).flatMap((byList) => Object.values(byList).map((l) => l.walk)),
  ...(d?.inputs || []).flatMap((i) => i.focus ? [i.focus] : [])
];

// lib/canvas/system-fonts.ts
var import_node_fs = require("node:fs");
var import_node_os = require("node:os");
var import_node_path = require("node:path");
function fontFolders() {
  const h = (0, import_node_os.homedir)();
  return (0, import_node_os.platform)() === "darwin" ? ["/System/Library/Fonts", "/Library/Fonts", (0, import_node_path.join)(h, "Library", "Fonts")] : ["/usr/share/fonts", "/usr/local/share/fonts", (0, import_node_path.join)(h, ".fonts"), (0, import_node_path.join)(h, ".local", "share", "fonts")];
}
var FONT_FILE = /\.(ttf|otf|ttc|otc)$/i;
var parsed = /* @__PURE__ */ new Map();
function installedFaces(folders = fontFolders()) {
  const out = [];
  const walk = (dir, depth) => {
    let entries;
    try {
      entries = (0, import_node_fs.readdirSync)(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = (0, import_node_path.join)(dir, e.name);
      if (e.isDirectory()) {
        if (depth < 4) walk(p, depth + 1);
        continue;
      }
      if (!FONT_FILE.test(e.name)) continue;
      let mtimeMs;
      try {
        mtimeMs = (0, import_node_fs.statSync)(p).mtimeMs;
      } catch {
        continue;
      }
      let hit = parsed.get(p);
      if (!hit || hit.mtimeMs !== mtimeMs) {
        let faces = [];
        try {
          faces = facesOfFile(p);
        } catch {
        }
        hit = { mtimeMs, faces };
        parsed.set(p, hit);
      }
      out.push(...hit.faces);
    }
  };
  for (const f of folders) walk(f, 0);
  return out;
}
function familyFaces(family, faces) {
  const want = family.toLowerCase();
  return faces.filter((f) => f.names.some((n) => n.toLowerCase() === want));
}
function readAt(fd, pos, len) {
  const b = Buffer.alloc(len);
  return b.subarray(0, (0, import_node_fs.readSync)(fd, b, 0, len, pos));
}
function facesOfFile(file) {
  const fd = (0, import_node_fs.openSync)(file, "r");
  try {
    const head = readAt(fd, 0, 12);
    if (head.length < 12) return [];
    let offsets = [0];
    if (head.toString("latin1", 0, 4) === "ttcf") {
      const n = head.readUInt32BE(8);
      const b = readAt(fd, 12, 4 * n);
      offsets = Array.from({ length: n }, (_, i) => b.readUInt32BE(4 * i));
    }
    return offsets.flatMap((off) => facesAt(fd, off, file));
  } finally {
    (0, import_node_fs.closeSync)(fd);
  }
}
function facesAt(fd, off, file) {
  const h = readAt(fd, off, 12);
  if (h.length < 12 || ![65536, 1330926671, 1953658213].includes(h.readUInt32BE(0))) return [];
  const n = h.readUInt16BE(4);
  const dir = readAt(fd, off + 12, 16 * n);
  const tables = /* @__PURE__ */ new Map();
  for (let i = 0; i < n; i++) tables.set(dir.toString("latin1", 16 * i, 16 * i + 4), { o: dir.readUInt32BE(16 * i + 8), l: dir.readUInt32BE(16 * i + 12) });
  const nt = tables.get("name");
  if (!nt) return [];
  const names = nameTable(readAt(fd, nt.o, nt.l));
  const family = names.get(16) || names.get(1);
  if (!family) return [];
  const familyNames = [...new Set([names.get(16), names.get(1)].filter((x) => !!x))];
  const base = { family, names: familyNames, file };
  const fv = tables.get("fvar");
  if (fv) {
    const b = readAt(fd, fv.o, fv.l);
    const axesOff = b.readUInt16BE(4), axisCount = b.readUInt16BE(8), axisSize = b.readUInt16BE(10);
    const instCount = b.readUInt16BE(12), instSize = b.readUInt16BE(14);
    const faces = [];
    for (let i = 0; i < instCount; i++) {
      const p = axesOff + axisCount * axisSize + i * instSize;
      if (p + instSize > b.length) break;
      const style2 = names.get(b.readUInt16BE(p));
      if (!style2) continue;
      const psId = instSize >= 6 + 4 * axisCount ? b.readUInt16BE(p + 4 + 4 * axisCount) : 65535;
      faces.push({ ...base, style: style2, fullName: `${family} ${style2}`, postscript: names.get(psId) || `${family}-${style2}`.replace(/\s+/g, "") });
    }
    if (faces.length) return faces;
  }
  const style = names.get(17) || names.get(2) || "Regular";
  return [{ ...base, style, fullName: names.get(4) || `${family} ${style}`, postscript: names.get(6) || "" }];
}
function nameTable(b) {
  const count = b.readUInt16BE(2), strOff = b.readUInt16BE(4);
  const best = /* @__PURE__ */ new Map();
  for (let i = 0; i < count; i++) {
    const r = 6 + 12 * i;
    if (r + 12 > b.length) break;
    const pid = b.readUInt16BE(r), eid = b.readUInt16BE(r + 2), lid = b.readUInt16BE(r + 4);
    const nid = b.readUInt16BE(r + 6), len = b.readUInt16BE(r + 8), o = b.readUInt16BE(r + 10);
    const raw = b.subarray(strOff + o, strOff + o + len);
    let s, score;
    if (pid === 3 && (eid === 1 || eid === 10)) {
      s = utf16be(raw);
      score = lid === 1033 ? 4 : 1;
    } else if (pid === 0) {
      s = utf16be(raw);
      score = 3;
    } else if (pid === 1 && eid === 0) {
      s = raw.toString("latin1");
      score = lid === 0 ? 2 : 0;
    } else continue;
    const cur = best.get(nid);
    if (s && (!cur || score > cur.score)) best.set(nid, { score, s });
  }
  return new Map([...best].map(([k, v]) => [k, v.s.trim()]));
}
function utf16be(raw) {
  const c = Buffer.from(raw.subarray(0, raw.length - raw.length % 2));
  return c.swap16().toString("utf16le");
}

// lib/canvas/glyph-fonts.ts
var import_node_fs2 = require("node:fs");
var read = (fd, off, len) => {
  const b = Buffer.alloc(len);
  (0, import_node_fs2.readSync)(fd, b, 0, len, off);
  return b;
};
function tablesOf(fd, face = 0) {
  const head = read(fd, 0, 12);
  let start = 0;
  if (head.toString("latin1", 0, 4) === "ttcf") start = read(fd, 12 + face * 4, 4).readUInt32BE(0);
  const n = read(fd, start, 12).readUInt16BE(4), dir = read(fd, start + 12, n * 16);
  const out = /* @__PURE__ */ new Map();
  for (let i = 0; i < n; i++) out.set(dir.toString("latin1", i * 16, i * 16 + 4), { off: dir.readUInt32BE(i * 16 + 8), len: dir.readUInt32BE(i * 16 + 12) });
  return out;
}
function cmapOf(cmap) {
  const n = cmap.readUInt16BE(2);
  const subs = [];
  for (let i = 0; i < n; i++) {
    const plat = cmap.readUInt16BE(4 + i * 8), enc = cmap.readUInt16BE(6 + i * 8), off = cmap.readUInt32BE(8 + i * 8);
    const fmt = cmap.readUInt16BE(off);
    if ((fmt === 12 || fmt === 4) && (plat === 0 || plat === 3 && (enc === 1 || enc === 10))) subs.push({ off, fmt });
  }
  subs.sort((a, b) => b.fmt - a.fmt);
  return (cp) => {
    for (const { off, fmt } of subs) {
      if (fmt === 12) {
        let lo = 0, hi = cmap.readUInt32BE(off + 12) - 1;
        while (lo <= hi) {
          const m = lo + hi >> 1, g = off + 16 + m * 12, s = cmap.readUInt32BE(g), e = cmap.readUInt32BE(g + 4);
          if (cp < s) hi = m - 1;
          else if (cp > e) lo = m + 1;
          else return cmap.readUInt32BE(g + 8) + cp - s;
        }
      } else if (cp <= 65535) {
        const seg = cmap.readUInt16BE(off + 6) / 2;
        for (let i = 0; i < seg; i++) {
          if (cp > cmap.readUInt16BE(off + 14 + i * 2)) continue;
          const s = cmap.readUInt16BE(off + 16 + seg * 2 + i * 2);
          if (cp < s) break;
          const delta = cmap.readUInt16BE(off + 16 + seg * 4 + i * 2), ro = off + 16 + seg * 6 + i * 2, r = cmap.readUInt16BE(ro);
          const g = r === 0 ? cp + delta : cmap.readUInt16BE(ro + r + (cp - s) * 2);
          const v = r === 0 ? g & 65535 : g ? g + delta & 65535 : 0;
          if (v) return v;
          break;
        }
      }
    }
    return 0;
  };
}
var cmaps = /* @__PURE__ */ new Map();
function hasGlyph(file, cp) {
  let f = cmaps.get(file);
  if (!f) {
    const fd = (0, import_node_fs2.openSync)(file, "r");
    try {
      const t = tablesOf(fd).get("cmap");
      f = t ? cmapOf(read(fd, t.off, t.len)) : () => 0;
    } catch {
      f = () => 0;
    } finally {
      (0, import_node_fs2.closeSync)(fd);
    }
    cmaps.set(file, f);
  }
  return f(cp) > 0;
}
function emojiFont(file, cps, family = "Apple Color Emoji") {
  const fd = (0, import_node_fs2.openSync)(file, "r");
  try {
    if ((0, import_node_fs2.fstatSync)(fd).size < 12) return null;
    const t = tablesOf(fd), get = (n2) => {
      const e = t.get(n2);
      return e ? read(fd, e.off, e.len) : null;
    };
    const cmap = get("cmap"), head = get("head"), hhea = get("hhea"), maxp = get("maxp"), os2 = get("OS/2"), hm = t.get("hmtx"), sb = t.get("sbix");
    if (!cmap || !head || !hhea || !maxp || !os2 || !hm || !sb) return null;
    const glyph = cmapOf(cmap);
    const want = [...new Set(cps)].map((cp) => ({ cp, g: glyph(cp) })).filter((x) => x.g).sort((a, b) => a.cp - b.cp);
    if (!want.length) return null;
    const gids = [0, ...want.map((x) => x.g)], n = gids.length;
    const metrics = hhea.readUInt16BE(34);
    const hmtx = Buffer.alloc(n * 4);
    gids.forEach((g, i) => {
      const m = Math.min(g, metrics - 1);
      read(fd, hm.off + m * 4, 4).copy(hmtx, i * 4);
    });
    const sh = read(fd, sb.off, 8), strikes = sh.readUInt32BE(4), offs = read(fd, sb.off + 8, strikes * 4);
    let best = { off: 0, ppem: 0, ppi: 72 };
    for (let i = 0; i < strikes; i++) {
      const off2 = sb.off + offs.readUInt32BE(i * 4), h = read(fd, off2, 4), ppem = h.readUInt16BE(0);
      if (!best.ppem || Math.abs(ppem - 160) < Math.abs(best.ppem - 160)) best = { off: off2, ppem, ppi: h.readUInt16BE(2) };
    }
    const image = (g, depth = 0) => {
      const o = read(fd, best.off + 4 + g * 4, 8), a = o.readUInt32BE(0), b = o.readUInt32BE(4);
      if (b <= a) return Buffer.alloc(0);
      const d = read(fd, best.off + a, b - a);
      return d.toString("latin1", 4, 8) === "dupe" && depth < 4 ? image(d.readUInt16BE(8), depth + 1) : d;
    };
    const pics = gids.map((g, i) => i ? image(g) : Buffer.alloc(0));
    const strikeHead = Buffer.alloc(4 + (n + 1) * 4);
    strikeHead.writeUInt16BE(best.ppem, 0);
    strikeHead.writeUInt16BE(best.ppi, 2);
    let at = strikeHead.length;
    pics.forEach((p, i) => {
      strikeHead.writeUInt32BE(at, 4 + i * 4);
      at += p.length;
    });
    strikeHead.writeUInt32BE(at, 4 + n * 4);
    const sbixHead = Buffer.alloc(12);
    sbixHead.writeUInt16BE(1, 0);
    sbixHead.writeUInt16BE(1, 2);
    sbixHead.writeUInt32BE(1, 4);
    sbixHead.writeUInt32BE(12, 8);
    const sbix = Buffer.concat([sbixHead, strikeHead, ...pics]);
    const groups = Buffer.alloc(want.length * 12);
    want.forEach((x, i) => {
      groups.writeUInt32BE(x.cp, i * 12);
      groups.writeUInt32BE(x.cp, i * 12 + 4);
      groups.writeUInt32BE(i + 1, i * 12 + 8);
    });
    const sub = Buffer.alloc(16);
    sub.writeUInt16BE(12, 0);
    sub.writeUInt32BE(16 + groups.length, 4);
    sub.writeUInt32BE(want.length, 12);
    const ch = Buffer.alloc(12);
    ch.writeUInt16BE(1, 2);
    ch.writeUInt16BE(3, 4);
    ch.writeUInt16BE(10, 6);
    ch.writeUInt32BE(12, 8);
    const names = [[1, family], [2, "Regular"], [4, family], [6, family.replace(/\s+/g, "")]];
    const strs = names.map(([, s]) => Buffer.from(s, "utf16le").swap16());
    const nameT = Buffer.alloc(6 + names.length * 12);
    nameT.writeUInt16BE(names.length, 2);
    nameT.writeUInt16BE(nameT.length, 4);
    let so = 0;
    names.forEach(([id], i) => {
      const o = 6 + i * 12;
      [3, 1, 1033, id, strs[i].length, so].forEach((v, k) => nameT.writeUInt16BE(v, o + k * 2));
      so += strs[i].length;
    });
    const hh = Buffer.from(hhea);
    hh.writeUInt16BE(n, 34);
    const mp = Buffer.from(maxp);
    mp.writeUInt16BE(n, 4);
    const hd = Buffer.from(head);
    hd.writeUInt32BE(0, 8);
    hd.writeInt16BE(0, 50);
    const post = Buffer.alloc(32);
    post.writeUInt32BE(196608, 0);
    const out = [["OS/2", os2], ["cmap", Buffer.concat([ch, sub, groups])], ["glyf", Buffer.alloc(4)], ["head", hd], ["hhea", hh], ["hmtx", hmtx], ["loca", Buffer.alloc((n + 1) * 2)], ["maxp", mp], ["name", Buffer.concat([nameT, ...strs])], ["post", post], ["sbix", sbix]];
    const sum = (b) => {
      let s = 0;
      for (let i = 0; i < b.length; i += 4) s = s + ((b[i] << 24 | (b[i + 1] || 0) << 16 | (b[i + 2] || 0) << 8 | (b[i + 3] || 0)) >>> 0) >>> 0;
      return s;
    };
    const dir = Buffer.alloc(12 + out.length * 16);
    dir.writeUInt32BE(65536, 0);
    dir.writeUInt16BE(out.length, 4);
    const p2 = 2 ** Math.floor(Math.log2(out.length));
    dir.writeUInt16BE(p2 * 16, 6);
    dir.writeUInt16BE(Math.log2(p2), 8);
    dir.writeUInt16BE((out.length - p2) * 16, 10);
    let off = dir.length;
    const body = [];
    out.forEach(([tag, b], i) => {
      const pad = Buffer.concat([b, Buffer.alloc((4 - b.length % 4) % 4)]), o = 12 + i * 16;
      dir.write(tag, o, "latin1");
      dir.writeUInt32BE(sum(pad), o + 4);
      dir.writeUInt32BE(off, o + 8);
      dir.writeUInt32BE(b.length, o + 12);
      body.push(pad);
      off += pad.length;
    });
    return Buffer.concat([dir, ...body]);
  } finally {
    (0, import_node_fs2.closeSync)(fd);
  }
}

// scripts/canvas-worker-entry.ts
var import_sharp = __toESM(require("sharp"));
var walkTree = (n, f) => {
  f(n);
  for (const c of n.children || []) walkTree(c, f);
};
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
    if (ext === ".ttf" || ext === ".otf" || ext === ".ttc" || ext === ".otc") return (0, import_node_fs3.existsSync)(onDisk) ? { path: onDisk } : { missing: "not on disk" };
    for (const twin of [".otf", ".ttf"]) {
      const p = onDisk.slice(0, -ext.length) + twin;
      if ((0, import_node_fs3.existsSync)(p)) return { path: p };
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
async function cachedFont(source, read3, dir, family, weight) {
  let h = 5381;
  for (const c of source) h = (h << 5) + h + c.charCodeAt(0) >>> 0;
  const ext = source.startsWith("data:") ? /otf/i.test(source.slice(0, 40)) ? ".otf" : ".ttf" : (0, import_node_path2.extname)(source.startsWith("/") ? source : new URL(source).pathname).toLowerCase() || ".ttf";
  const p = (0, import_node_path2.join)(dir, `${family.split(",")[0].replace(/['"]/g, "").trim().replace(/[^A-Za-z0-9]+/g, "-")}-${h.toString(16)}${ext}`);
  if (!(0, import_node_fs3.existsSync)(p)) {
    (0, import_node_fs3.mkdirSync)(dir, { recursive: true });
    const tmp = p + ".tmp-" + process.pid;
    (0, import_node_fs3.writeFileSync)(tmp, await read3());
    (0, import_node_fs3.renameSync)(tmp, p);
  }
  return p;
}
function cssFaceMatch(faces, weight, italic) {
  const W = (st) => {
    const s = st.toLowerCase().replace(/[\s-]+/g, "");
    return /thin|hairline/.test(s) ? 100 : /(ultra|extra)light/.test(s) ? 200 : /light/.test(s) ? 300 : /medium/.test(s) ? 500 : /(semi|demi)bold/.test(s) ? 600 : /(ultra|extra)bold/.test(s) ? 800 : /black|heavy/.test(s) ? 900 : /bold/.test(s) ? 700 : 400;
  };
  const slanted = (st) => /italic|oblique/i.test(st);
  const plainWidth = (st) => !/condensed|narrow|compressed|expanded|extended|wide/i.test(st);
  const pool = [faces.filter((x) => slanted(x.style) === italic && plainWidth(x.style)), faces.filter((x) => slanted(x.style) === italic), faces].find((p) => p.length) || [];
  const by = (w) => pool.find((x) => W(x.style) === w);
  const order = weight >= 400 && weight <= 500 ? [...range(weight, 500, 1), ...range(weight - 1, 1, -1), ...range(501, 1e3, 1)] : weight < 400 ? [...range(weight, 1, -1), ...range(weight + 1, 1e3, 1)] : [...range(weight, 1e3, 1), ...range(weight - 1, 1, -1)];
  for (const w of order) {
    const hit = by(w);
    if (hit) return hit;
  }
  return null;
}
function range(from, to, step) {
  const out = [];
  for (let w = from; step > 0 ? w <= to : w >= to; w += step) if (w % 100 === 0) out.push(w);
  return out;
}
function installedFontFile(fontsDir, sha) {
  try {
    const f = (0, import_node_fs3.readdirSync)(fontsDir).find((n) => n.includes(`-${sha.slice(0, 12)}.`));
    return f ? (0, import_node_path2.join)(fontsDir, f) : null;
  } catch {
    return null;
  }
}
async function readSrc(src, pageUrl, publicRoot) {
  if (src.startsWith("data:")) return fetchBytes(src);
  const u = new URL(src, pageUrl);
  if (u.origin === new URL(pageUrl).origin) {
    const onDisk = (0, import_node_path2.join)(publicRoot, decodeURIComponent(u.pathname));
    if (onDisk.startsWith(publicRoot + "/") && (0, import_node_fs3.existsSync)(onDisk)) return (0, import_node_fs3.readFileSync)(onDisk);
  }
  return fetchBytes(u.href);
}
function variablesHash(tokens) {
  return (0, import_node_crypto.createHash)("sha256").update(tokens).digest("hex").slice(0, 16);
}
var frameName = (w) => (w >= 1024 ? "Desktop" : w >= 600 ? "Tablet" : "Mobile") + " " + w;
function pageAnchors(root) {
  const out = /* @__PURE__ */ new Map();
  const count = /* @__PURE__ */ new Map();
  const r0 = root.absoluteBoundingBox;
  walkTree(root, (n) => {
    const sel = n.pluginData?.oskar?.selector;
    const b = n.absoluteBoundingBox;
    if (!sel || !b || n === root) return;
    const base = `${String(n.type).toLowerCase()}|${sel}`;
    const i = count.get(base) || 0;
    count.set(base, i + 1);
    out.set(`${base}#${i}`, { selector: sel, x: b.x - r0.x, y: b.y - r0.y, w: b.width, h: b.height });
  });
  return out;
}
function canvasAnchors(doc, frame) {
  const out = /* @__PURE__ */ new Map();
  const count = /* @__PURE__ */ new Map();
  const visit = (id, ox, oy) => {
    const n = doc.nodes[String(id)];
    if (!n) return;
    const x = ox + (n.transform?.[4] || 0), y = oy + (n.transform?.[5] || 0);
    const sel = n.plugin_data?.["oskar.selector"];
    if (sel) {
      const base = `${String(n.type).toLowerCase()}|${sel}`;
      const i = count.get(base) || 0;
      count.set(base, i + 1);
      out.set(`${base}#${i}`, { selector: sel, id: n.id, x, y, w: n.width || 0, h: n.height || 0 });
    }
    for (const c of n.children || []) visit(c, x, y);
  };
  for (const c of frame.children || []) visit(c, 0, 0);
  return out;
}
function structuralDiff(doc, frame, root) {
  const page = pageAnchors(root);
  const diffs = [];
  for (const [key, c] of canvasAnchors(doc, frame)) {
    const p = page.get(key);
    if (!p) {
      diffs.push({ key, selector: c.selector, kind: "missing", delta: 0 });
      continue;
    }
    const dPos = Math.max(Math.abs(c.x - p.x), Math.abs(c.y - p.y));
    const dSize = Math.max(Math.abs(c.w - p.w), Math.abs(c.h - p.h));
    if (dPos > 4) diffs.push({ key, selector: c.selector, kind: "position", delta: Math.round(dPos) });
    if (dSize > 4) diffs.push({ key, selector: c.selector, kind: "size", delta: Math.round(dSize) });
  }
  return diffs;
}
function pageTexts(root) {
  const out = /* @__PURE__ */ new Map();
  const visit = (n, holders) => {
    const sel = n.pluginData?.oskar?.selector;
    const here = sel && sel !== holders[holders.length - 1] ? [...holders, sel] : holders;
    if (n.type === "TEXT" && n.characters) for (const s of here) out.set(s, `${out.get(s) || ""} ${n.characters}`);
    for (const c of n.children || []) visit(c, here);
  };
  visit(root, []);
  for (const [k, v] of out) out.set(k, v.replace(/\s+/g, " ").trim());
  return out;
}
function nearestWidth(m, width) {
  return [...m.widths].sort((a, b) => Math.abs(a.innerWidth - width) - Math.abs(b.innerWidth - width))[0];
}
async function writeCover(design, h, frameId, path) {
  const png = design.render(h, BigInt(frameId), 0.25);
  const thumb = await (0, import_sharp.default)(Buffer.from(png)).resize({ width: 480, height: 270, fit: "cover", position: "top" }).png().toBuffer();
  (0, import_node_fs3.mkdirSync)((0, import_node_path2.dirname)(path), { recursive: true });
  (0, import_node_fs3.writeFileSync)(path, thumb);
}
function atomicWriteBytes(target, bytes) {
  (0, import_node_fs3.mkdirSync)((0, import_node_path2.dirname)(target), { recursive: true });
  const tmp = `${target}.tmp-${process.pid}-${Date.now()}`;
  (0, import_node_fs3.writeFileSync)(tmp, bytes);
  (0, import_node_fs3.renameSync)(tmp, target);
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
async function read2(job, design) {
  const t0 = Date.now();
  const bytes = (0, import_node_fs3.readFileSync)(job.copy);
  const doc = parseCopy(bytes);
  const fontDir = (0, import_node_path2.join)((0, import_node_path2.dirname)(job.copy), "fonts");
  if ((0, import_node_fs3.existsSync)(fontDir)) {
    for (const f of (0, import_node_fs3.readdirSync)(fontDir)) if (/\.(ttf|otf|ttc|otc)$/i.test(f)) design.load_font(new Uint8Array((0, import_node_fs3.readFileSync)((0, import_node_path2.join)(fontDir, f))));
  }
  const h = design.open(new Uint8Array(bytes));
  let out;
  try {
    if (job.mode === "audit") out = JSON.parse(design.audit(h));
    else if (job.mode === "cover") {
      const first = topFrames(doc)[0];
      if (!first) throw new Error(`${(0, import_node_path2.basename)(job.copy)} has no frame to draw`);
      const path = job.copy.replace(/\.figcraft$/, ".thumb.png");
      await writeCover(design, h, first.id, path);
      out = { cover: path };
    } else if (job.mode === "inspect_assets") {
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
      if ((0, import_node_fs3.existsSync)(dsCopy) && dsCopy !== job.copy && typeof design.register_library === "function") {
        try {
          design.register_library(h, "session://design-system.figcraft", new Uint8Array((0, import_node_fs3.readFileSync)(dsCopy)));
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
          if (!fullImg.startsWith(job.sessionDir + "/") || !(0, import_node_fs3.existsSync)(fullImg)) {
            throw new Error(`Session image not found: ${params.imageFile}`);
          }
          params.data = (0, import_node_fs3.readFileSync)(fullImg).toString("base64");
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
      const imgBytes = (0, import_node_fs3.readFileSync)(job.imagePath);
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
        if (!job.libraryCopy || !(0, import_node_fs3.existsSync)(job.libraryCopy)) throw new Error("Library .figcraft file not found");
        const libBytes = (0, import_node_fs3.readFileSync)(job.libraryCopy);
        syncRes = JSON.parse(design.add_library(h, job.libraryPath || `session://${(0, import_node_path2.basename)(job.libraryCopy)}`, new Uint8Array(libBytes)));
      } else {
        if (job.libraryCopy && (0, import_node_fs3.existsSync)(job.libraryCopy)) {
          const libBytes = (0, import_node_fs3.readFileSync)(job.libraryCopy);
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
      const m = JSON.parse((0, import_node_fs3.readFileSync)(job.measure, "utf8"));
      const frames = [];
      const site = job.page && Object.values(doc.nodes).some((n) => n.plugin_data?.["oskar.page"]) ? job.page : void 0;
      for (const frame of topFrames(doc, site)) {
        const edits = JSON.parse(design.changes(h, BigInt(frame.id)));
        if (!((edits.added || 0) + (edits.modified || 0) + (edits.removed || 0))) continue;
        const width = Number(frame.plugin_data?.["oskar.viewport"]) || 1440;
        const mw = nearestWidth(m, width);
        const root = mw.walk.file.document.children[0].children[0];
        const anchors = canvasAnchors(doc, frame);
        const ids = new Map([...anchors].map(([k, a]) => [k, a.id]));
        const raw = frame.plugin_data?.["oskar.baseline"] || "";
        const base = raw.startsWith("[") ? JSON.parse(raw) : [];
        const baselineKnown = !!raw && Array.isArray(base) && (base.length === 0 || "key" in base[0]);
        const newDifferences = [];
        for (const d of structuralDiff(doc, frame, root)) {
          const was = baselineKnown ? base.find((b) => b.key === d.key && b.kind === d.kind) : void 0;
          if (was && !(d.delta - was.delta > 8)) continue;
          newDifferences.push({ selector: d.selector, id: ids.get(d.key) ?? null, kind: d.kind, delta: d.delta, percent: null });
        }
        const texts = pageTexts(root);
        const textMismatches = [];
        for (const n of Object.values(doc.nodes)) {
          const sel = n.plugin_data?.["oskar.selector"];
          if (n.type !== "text" || !sel || !n.characters || !isIn(doc, n.id, frame.id)) continue;
          const canvas = String(n.characters).replace(/\s+/g, " ").trim();
          const pageText = texts.get(sel) || "";
          if (canvas && !pageText.toLowerCase().includes(canvas.toLowerCase())) textMismatches.push({ selector: sel, canvas, page: pageText.slice(0, 200) });
        }
        const notes = [
          Math.abs(mw.innerWidth - width) > 16 ? `the browser window reached ${mw.innerWidth}, not ${width}: compared at ${mw.innerWidth}` : "",
          baselineKnown ? "" : "this copy was made before the measured baseline: every difference is listed, including what the walk left"
        ].filter(Boolean).join("; ");
        frames.push({ name: frame.name, width, measuredWidth: mw.innerWidth, anchors: anchors.size, newDifferences, textMismatches, ...notes ? { note: notes } : {} });
      }
      out = { clean: frames.every((f) => !f.newDifferences.length && !f.textMismatches.length), frames, ms: Date.now() - t0 };
    }
  } finally {
    design.close(h);
  }
  (0, import_node_fs3.writeFileSync)(job.resultPath, JSON.stringify(out));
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
  if ("mode" in payload) return read2(payload, design);
  const job = payload;
  const t0 = Date.now();
  const multi = job.multi;
  const fontDir = (0, import_node_path2.join)((0, import_node_path2.dirname)(job.out), "fonts");
  const roots = [];
  const walked = [];
  const images = {};
  const widths = [];
  const placeholders = [];
  const faces = [];
  const sheetsRead = /* @__PURE__ */ new Set();
  const keyInfo = /* @__PURE__ */ new Map();
  let title = "Vibe";
  let pageHref;
  let seq = 0;
  const stateRoots = [];
  const captured = [];
  const installedOf = /* @__PURE__ */ new Map();
  const facesOf = /* @__PURE__ */ new Map();
  for (const [pi, pj] of job.pages.entries()) {
    const m = JSON.parse((0, import_node_fs3.readFileSync)(pj.measure, "utf8"));
    if ((m.installedStacks || []).length && !m.fontsResolved) throw new Error(`${pj.page} draws with fonts installed on the computer and the browser hasn't handed them over yet`);
    for (const [stack, fam] of Object.entries(m.installed || {})) installedOf.set(stack, fam);
    for (const [fam, faces2] of Object.entries(m.installedFaces || {})) facesOf.set(fam, faces2);
    const entry = { page: pj.page, pageFile: pj.pageFile, stamp: m.stamp, title: m.title || "", roots: [] };
    const pageUrl = m.url || pj.url;
    pageHref ??= pageUrl;
    walked.push(entry);
    const takeWalk = async (res, tree, label) => {
      const prefix = `${++seq}:`;
      const svgKey = (k) => `${label}-${k}`;
      const svgBox = /* @__PURE__ */ new Map();
      walkTree(tree, (n) => {
        if (typeof n.id === "string") n.id = prefix + n.id.slice(n.id.indexOf(":") + 1);
        const o = n.pluginData?.oskar;
        if (o?.svg) {
          o.svg = svgKey(o.svg);
          svgBox.set(o.svg, n.absoluteBoundingBox);
        }
      });
      let got = 0, failed = 0;
      for (const [k, src] of Object.entries(res.images || {})) {
        if (images[k]) {
          got++;
          continue;
        }
        try {
          images[k] = new Uint8Array(await readSrc(src, pageUrl, job.publicRoot));
          got++;
        } catch {
          failed++;
        }
      }
      for (const [k, sv] of Object.entries(res.svgs || {})) {
        const box = svgBox.get(svgKey(k));
        if (!box) continue;
        try {
          const text = sv.markup ?? sizeSvg((await readSrc(sv.src, pageUrl, job.publicRoot)).toString("utf8"), box.width, box.height);
          images[svgKey(k)] = new Uint8Array(Buffer.from(text, "utf8"));
          got++;
        } catch {
          failed++;
        }
      }
      walkTree(tree, (n) => {
        const o = n.pluginData?.oskar;
        if (n.type !== "TEXT" || !o?.font || keyInfo.has(o.font)) return;
        keyInfo.set(o.font, { selector: o.selector, family: n.style.fontFamily, weight: n.style.fontWeight, italic: !!n.style.italic });
      });
      for (const [k, v] of Object.entries(res.runFonts || {})) {
        if (!keyInfo.has(k)) keyInfo.set(k, v);
      }
      return { got, failed };
    };
    for (const mw of m.widths) {
      const res = mw.walk;
      const width = mw.innerWidth;
      title = res.file.name || title;
      entry.title = res.file.name || entry.title;
      const root = res.file.document.children[0].children[0];
      const { got, failed } = await takeWalk(res, root, `${multi ? `p${pi}-` : ""}w${width}`);
      for (const p of res.placeholders || []) {
        placeholders.push({ page: pj.page, width, selector: p.selector, tag: p.tag, width_px: p.width, height_px: p.height });
      }
      for (const f of res.fontFaces) faces.push(f);
      const sheetQueue = res.crossOriginSheets.map((href) => ({ href, depth: 0 }));
      while (sheetQueue.length) {
        const { href, depth } = sheetQueue.shift();
        if (!href || sheetsRead.has(href) || depth > 4) continue;
        sheetsRead.add(href);
        try {
          const cssText = await (await fetch(href, { headers: { "user-agent": "node" } })).text();
          faces.push(...parseFontFaces(cssText, href));
          for (const nested of parseCssImports(cssText, href)) if (!sheetsRead.has(nested)) sheetQueue.push({ href: nested, depth: depth + 1 });
        } catch {
        }
      }
      if (mw.interact && !multi) {
        let k = 0;
        const states = [
          ...mw.interact.animations.flatMap((a) => a.snapshots.map((sn) => sn.walk)),
          ...mw.interact.hovers.map((hv) => hv.walk),
          ...mw.interact.states.flatMap((st) => st.walk ? [st.walk] : []),
          ...lookWalks(mw.interact.data),
          ...(mw.interact.timelines || []).flatMap((t) => t.beats.map((b) => b.walk)),
          ...(mw.interact.deck?.slides || []).map((sl) => sl.walk)
        ];
        const pack = mw.interact.pack;
        if (pack) {
          const layers = { type: "FRAME", children: pack.nodes.map(([n]) => n) };
          await takeWalk(pack, layers, `w${width}`);
          stateRoots.push(layers);
        }
        for (const st of states) {
          if (st.file.document.ref !== void 0) continue;
          await takeWalk(st, st.file.document, `w${width}-s${++k}`);
          stateRoots.push(st.file.document);
        }
        captured.push({ width, base: res.file, ...mw.interact });
      }
      root.name = frameName(width);
      widths.push({ width, height: res.H, frameName: multi ? `${pj.page} \xB7 ${root.name}` : root.name, stats: res.stats, images: { got, failed } });
      roots.push(root);
      entry.roots.push(root);
    }
  }
  const loaded = /* @__PURE__ */ new Map();
  const load = async (file2, read3) => {
    if (!loaded.has(file2)) loaded.set(file2, JSON.parse(design.load_font(new Uint8Array(await read3()))));
    return loaded.get(file2);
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
        const src = faceSource(url, job.pages[0].url, job.publicRoot);
        const from = src.path || src.url;
        if (!from) continue;
        try {
          const p = await cachedFont(from, () => src.path ? (0, import_node_fs3.readFileSync)(src.path) : fetchBytes(src.url), fontDir, cssFamily, face.weight);
          await load(p, () => (0, import_node_fs3.readFileSync)(p));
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
    const f = { key, file: null, postscript: null, face: null };
    let loadedFamilies = [];
    const installedFamily = installedOf.get(family);
    if (installedFamily) {
      const all = facesOf.get(installedFamily) || [];
      const pick = cssFaceMatch(all, parseInt(weight, 10) || 400, /italic|oblique/i.test(style));
      const file2 = pick && installedFontFile(fontDir, pick.sha);
      if (!pick || !file2) throw new Error(`"${family}" is drawn with ${installedFamily}, installed on the computer, but its file isn't in figma/fonts \u2014 the browser didn't hand it over`);
      for (const other of all) {
        const p = installedFontFile(fontDir, other.sha);
        if (p) await load(p, () => (0, import_node_fs3.readFileSync)(p));
      }
      loadedFamilies = await load(file2, () => (0, import_node_fs3.readFileSync)(file2));
      f.file = file2;
      f.source = `installed: ${pick.fullName}`;
      f.postscript = pick.postscript;
      f.face = JSON.parse(design.face(pick.postscript)) || { family: pick.family, style: pick.style };
      fonts.push(f);
      continue;
    }
    try {
      const { face } = matchFace({ family, weight, style, stretch }, faces);
      const urls = face ? faceFiles(face) : [];
      if (!urls.length) {
        f.missing = "no @font-face for it";
      } else {
        let lastMissing = "no @font-face for it";
        for (const url of urls) {
          const src = faceSource(url, job.pages[0].url, job.publicRoot);
          const from = src.path || src.url;
          if (from) {
            const p = await cachedFont(from, () => src.path ? (0, import_node_fs3.readFileSync)(src.path) : fetchBytes(src.url), fontDir, family, weight);
            loadedFamilies = await load(p, () => (0, import_node_fs3.readFileSync)(p));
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
    } catch (e) {
      f.missing = "load failed: " + e.message.slice(0, 120);
    }
    if (f.file && loadedFamilies.length && !loadedFamilies.includes(info.family)) {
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
  for (const root of [...roots, ...stateRoots]) walkTree(root, (n) => {
    if (n.type !== "TEXT") return;
    const f = byKey.get(n.pluginData?.oskar?.font);
    if (f?.file) n.pluginData.oskar.fontFile = f.file.replace(job.publicRoot, "");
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
  {
    const texts = [];
    for (const root of [...roots, ...stateRoots]) walkTree(root, (n) => {
      if (n.type === "TEXT" && n.pluginData?.oskar?.lent) texts.push(n);
    });
    const machine = texts.length ? installedFaces() : [];
    const faceFor = /* @__PURE__ */ new Map();
    const lender = (cp, families2) => {
      const k = cp + "|" + families2.join();
      if (!faceFor.has(k)) {
        let hit = null;
        for (const fam of families2) {
          const f = familyFaces(fam, machine).find((x) => /^(regular|book|roman)?$/i.test(x.style)) || familyFaces(fam, machine)[0];
          if (f && hasGlyph(f.file, cp)) {
            hit = { family: f.family, file: f.file };
            break;
          }
        }
        faceFor.set(k, hit);
      }
      return faceFor.get(k);
    };
    const emoji = /* @__PURE__ */ new Map();
    const plain = /* @__PURE__ */ new Map();
    const runs = [];
    for (const n of texts) {
      const lent = JSON.parse(n.pluginData.oskar.lent);
      delete n.pluginData.oskar.lent;
      const at = /* @__PURE__ */ new Map();
      for (const [ch, fams] of Object.entries(lent)) {
        const cp = ch.codePointAt(0), f = lender(cp, fams);
        if (!f) continue;
        at.set(ch, f.family);
        if (/emoji/i.test(f.family)) {
          if (!emoji.has(f.file)) emoji.set(f.file, /* @__PURE__ */ new Set());
          emoji.get(f.file).add(cp);
        } else plain.set(f.file, f.family);
      }
      if (at.size) runs.push({ n, at });
    }
    (0, import_node_fs3.mkdirSync)(fontDir, { recursive: true });
    const keep = async (name, bytes2) => {
      const p = (0, import_node_path2.join)(fontDir, name);
      if (!(0, import_node_fs3.existsSync)(p)) (0, import_node_fs3.writeFileSync)(p, bytes2);
      await load(p, () => (0, import_node_fs3.readFileSync)(p));
    };
    for (const [file2, family] of plain) await keep(`${family.replace(/[^A-Za-z0-9]+/g, "-")}-${(0, import_node_crypto.createHash)("sha256").update((0, import_node_fs3.readFileSync)(file2)).digest("hex").slice(0, 12)}${(0, import_node_path2.extname)(file2).toLowerCase()}`, (0, import_node_fs3.readFileSync)(file2));
    for (const [file2, cps] of emoji) {
      const list = (0, import_node_path2.join)(fontDir, "emoji.json");
      const all = /* @__PURE__ */ new Set([...(0, import_node_fs3.existsSync)(list) ? JSON.parse((0, import_node_fs3.readFileSync)(list, "utf8")) : [], ...cps]);
      const font = emojiFont(file2, [...all]);
      if (!font) continue;
      const p = (0, import_node_path2.join)(fontDir, "Apple-Color-Emoji-used.ttf");
      (0, import_node_fs3.writeFileSync)(p, font);
      (0, import_node_fs3.writeFileSync)(list, JSON.stringify([...all].sort((a, b) => a - b)));
      await load(p, () => (0, import_node_fs3.readFileSync)(p));
    }
    for (const { n, at } of runs) {
      const table = n.styleOverrideTable = n.styleOverrideTable || {};
      const over = n.characterStyleOverrides?.length ? n.characterStyleOverrides : Array(n.characters.length).fill(0);
      const ids = /* @__PURE__ */ new Map();
      let i = 0;
      for (const ch of n.characters) {
        const fam = at.get(ch);
        if (fam) {
          const k = over[i] + "|" + fam;
          if (!ids.has(k)) {
            const id = Math.max(0, ...Object.keys(table).map(Number)) + 1;
            table[id] = { ...over[i] ? table[over[i]] : { fontSize: n.style.fontSize, letterSpacing: n.style.letterSpacing }, fontFamily: fam, fontStyle: "Regular", fontWeight: 400, italic: false };
            ids.set(k, id);
          }
          for (let k2 = 0; k2 < ch.length; k2++) over[i + k2] = ids.get(k);
        }
        i += ch.length;
      }
      n.characterStyleOverrides = over;
    }
  }
  const proto = captured.length > 0;
  if (!proto) for (const w of walked) {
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
  let sound;
  const track = captured.flatMap((c) => c.timelines || []).find((t) => t.sound)?.sound;
  if (track && job.out.startsWith(job.publicRoot + "/")) {
    const wav = job.out.replace(/\.figcraft$/, ".sound.wav");
    (0, import_node_fs3.writeFileSync)(wav, Buffer.from(track.wav, "base64"));
    sound = "/" + wav.slice(job.publicRoot.length + 1).split("/").map(encodeURIComponent).join("/");
  }
  const file = proto ? buildPrototype(title, captured, sound, pageHref) : { name: multi ? `${title} \u2014 site` : title, document: { id: "0:0", name: "Document", type: "DOCUMENT", children: canvases }, components: {}, componentSets: {}, styles: {}, schemaVersion: 0 };
  const imported = design.import_page(JSON.stringify(file), images);
  const h = design.open(imported);
  const pagesInfo = JSON.parse(design.inspect_assets(h)).pages || [];
  const frameGroups = proto ? [{ w: walked[0], frames: pagesInfo.map((p) => p.topFrames?.[0]).filter(Boolean) }] : walked.map((w, pi) => ({ w, frames: pagesInfo[pi]?.topFrames || [] }));
  const frames = frameGroups.flatMap((g) => g.frames);
  const stamp = multi ? void 0 : walked[0]?.stamp;
  const atOpen = { "oskar.framesAtOpen": JSON.stringify(frames.map((f) => f.id)), "oskar.variablesAtOpen": variablesHash(design.tokens(h)) };
  for (const g of frameGroups) {
    for (const f of g.frames) {
      design.ready(h, BigInt(f.id));
      design.mark(h, BigInt(f.id), JSON.stringify({ ...g.w.stamp ? { "oskar.stamp": g.w.stamp } : {}, ...multi ? { "oskar.page": g.w.page } : {}, ...proto ? { "oskar.proto": PROTO_VERSION } : {}, ...atOpen }));
    }
  }
  const doc = parseCopy(Buffer.from(design.save(h)));
  const baseline = [];
  for (const w of walked) {
    const screens = proto ? doc.pages.map((pid) => topFrames({ ...doc, pages: [pid] })[0]).filter(Boolean) : topFrames(doc, multi ? w.page : void 0);
    screens.forEach((frame, i) => {
      const root = w.roots[i];
      if (!root) return;
      const diffs = structuralDiff(doc, frame, root);
      design.mark(h, BigInt(frame.id), JSON.stringify({ "oskar.baseline": JSON.stringify(diffs) }));
      baseline.push({ frame: multi ? `${w.page} \xB7 ${frame.name}` : frame.name, anchors: canvasAnchors(doc, frame).size, entries: diffs.length });
    });
  }
  const syncedAt = (/* @__PURE__ */ new Date()).toISOString();
  for (const f of frames) design.mark(h, BigInt(f.id), JSON.stringify({ "oskar.syncedAt": syncedAt }));
  const cover = async (frameId, path) => {
    try {
      await writeCover(design, h, frameId, path);
    } catch {
    }
  };
  if (frames[0]) await cover(frames[0].id, job.out.replace(/\.figcraft$/, ".thumb.png"));
  if (multi) {
    for (const g of frameGroups) if (g.frames[0]) await cover(g.frames[0].id, (0, import_node_path2.join)((0, import_node_path2.dirname)(job.out), `${(0, import_node_path2.basename)(g.w.page.replace(/^\//, "") || "index", (0, import_node_path2.extname)(g.w.page)) || "page"}.thumb.png`));
  }
  const bytes = design.save(h);
  design.close(h);
  (0, import_node_fs3.mkdirSync)((0, import_node_path2.dirname)(job.out), { recursive: true });
  const tmp = job.out + ".tmp-" + process.pid;
  (0, import_node_fs3.writeFileSync)(tmp, bytes);
  (0, import_node_fs3.renameSync)(tmp, job.out);
  const result = { out: job.out, bytes: bytes.length, ms: Date.now() - t0, widths, fonts, families: Object.fromEntries(families), stamp, baseline, placeholders };
  (0, import_node_fs3.writeFileSync)(job.resultPath, JSON.stringify(result));
}
main().catch((e) => {
  process.stderr.write("canvas-worker fatal: " + (e && e.stack ? e.stack : String(e)) + "\n");
  process.exit(1);
});
