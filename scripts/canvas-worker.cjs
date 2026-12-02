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
var import_node_fs = require("node:fs");
var import_node_crypto = require("node:crypto");
var import_node_path = require("node:path");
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

// lib/canvas/interact/version.ts
var PROTO_VERSION = "17";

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
var CHILD_LAYOUT = ["layoutAlign", "layoutGrow", "layoutPositioning", "layoutSizingHorizontal", "layoutSizingVertical", "constraints"];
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
function buildWidth(cw, opts) {
  const { uid } = opts;
  const base = clone(cw.base.document.children[0].children[0]);
  const rawBase = clone(base);
  const W = cw.width;
  const screenName = `${opts.title} \xB7 ${W}`;
  base.name = screenName;
  const by = /* @__PURE__ */ new Map();
  const of = (t) => by.get(t) || (by.set(t, { target: t, anims: [] }), by.get(t));
  for (const h of cw.hovers) of(h.target).hover = h;
  for (const a of cw.animations) of(a.target).anims.push(a);
  const restIndex = /* @__PURE__ */ new Map();
  each(rawBase, (n) => {
    const id = idOf(n);
    if (id) restIndex.set(id, n);
  });
  const pageStates = cw.states.filter((st) => st.id !== "s0" && st.walk && !st.roots);
  const rootsOf = /* @__PURE__ */ new Map();
  for (const st of cw.states) {
    const m = /* @__PURE__ */ new Map();
    if (st.walk && st.roots) {
      for (const c of st.walk.file.document.children || []) if (idOf(c)) m.set(idOf(c), c);
    }
    rootsOf.set(st.id, m);
  }
  const regions = [...new Set([...rootsOf.values()].flatMap((m) => [...m.keys()]))].filter((id) => restIndex.has(id));
  const lookIn = (g, state) => {
    for (const [id, sub] of rootsOf.get(state) || []) {
      if (id === g) return sub;
      if (g.startsWith(id + "/")) return find(sub, g);
    }
    const t = clone(restIndex.get(g));
    for (const [id, sub] of rootsOf.get(state) || []) {
      if (!id.startsWith(g + "/")) continue;
      const swap = (n) => {
        const kids = n.children || [];
        for (let i = 0; i < kids.length; i++) {
          if (idOf(kids[i]) === id) {
            kids[i] = clone(sub);
            return true;
          }
          if (swap(kids[i])) return true;
        }
        return false;
      };
      swap(t);
    }
    return t;
  };
  const ownRegionLook = (tree, g) => {
    const t = clone(tree);
    const mask = (n) => {
      const kids = n.children || [];
      for (let i = 0; i < kids.length; i++) {
        const id = idOf(kids[i]);
        if (id && id !== g && regions.includes(id)) kids[i] = { name: id, absoluteBoundingBox: { x: 0, y: 0, width: 0, height: 0 } };
        else mask(kids[i]);
      }
    };
    mask(t);
    return placedLook(t);
  };
  const stateLabel = (st) => {
    const target = st.path[st.path.length - 1] || "";
    let t = "";
    const n = restIndex.get(target);
    if (n) each(n, (k) => {
      if (k.characters) t += k.characters + " ";
    });
    return (t.replace(/\s+/g, " ").trim() || target.split("/").pop() || "").slice(0, 32);
  };
  const regionOf = /* @__PURE__ */ new Map();
  for (const g of regions) {
    const r = { id: g, varId: `VariableID:${uid()}`, name: `${restIndex.get(g).name} \xB7 ${W}`, variants: [], of: /* @__PURE__ */ new Map() };
    const restLook2 = ownRegionLook(restIndex.get(g), g);
    for (const st of cw.states) {
      if (pageStates.includes(st)) continue;
      const tree = lookIn(g, st.id);
      if (!tree) continue;
      const l = ownRegionLook(tree, g);
      let v = r.variants.find((x) => ownRegionLook(x.tree, g) === l);
      if (!v) {
        const used = new Set(r.variants.map((x) => x.name));
        const clean2 = (t) => t.replace(/[,=]/g, " ").replace(/\s+/g, " ").trim();
        let name = l === restLook2 ? "Rest" : clean2(stateLabel(st)) || st.id;
        for (let k = 2; used.has(name); k++) name = `${clean2(stateLabel(st)) || st.id} ${k}`;
        v = { name, tree, states: [] };
        r.variants.push(v);
      }
      v.states.push(st.id);
      r.of.set(st.id, v.name);
    }
    if (r.variants.length >= 2) regionOf.set(g, r);
  }
  const looksOf = /* @__PURE__ */ new Map();
  if (cw.data) {
    const extra = /* @__PURE__ */ new Map();
    const add = (g, name, tree) => {
      const slot = restIndex.get(g);
      if (!slot) return null;
      const t = clone(tree);
      shift(t, slot.absoluteBoundingBox.x - t.absoluteBoundingBox.x, slot.absoluteBoundingBox.y - t.absoluteBoundingBox.y);
      const list = extra.get(g) || (extra.set(g, []), extra.get(g));
      list.push({ name, tree: t });
      return name;
    };
    const listName = (l, k) => l.match(/\[([^\]]+)\]/g)?.pop()?.slice(1, -1) || `list ${k + 1}`;
    for (const [item, byList] of Object.entries(cw.data.drag.looks || {})) {
      for (const [list, look2] of Object.entries(byList)) {
        const tree = clone(look2.walk.file.document);
        each(tree, (n) => {
          const id = idOf(n);
          if (id && id.startsWith(look2.at)) n.pluginData.oskar.id = item + id.slice(look2.at.length);
        });
        const name = add(item, `In ${listName(list, cw.data.drag.zones.findIndex((z) => z.list === list))}`, tree);
        if (name) {
          const m = looksOf.get(item) || { in: {} };
          m.in[list] = name;
          looksOf.set(item, m);
        }
      }
    }
    for (const i of cw.data.inputs) {
      if (!i.focus || !add(i.el, "Focus", i.focus.file.document)) continue;
      looksOf.set(i.el, { ...looksOf.get(i.el) || { in: {} }, focus: "Focus" });
    }
    for (const [g, looks] of extra) {
      let r = regionOf.get(g);
      if (!r) {
        r = { id: g, varId: `VariableID:${uid()}`, name: `${restIndex.get(g).name} \xB7 ${W}`, variants: [{ name: "Rest", tree: clone(restIndex.get(g)), states: [] }], of: /* @__PURE__ */ new Map() };
        regionOf.set(g, r);
      }
      const used = new Set(r.variants.map((v) => v.name));
      for (const l of looks) {
        let name = l.name;
        for (let k = 2; used.has(name); k++) name = `${l.name} ${k}`;
        used.add(name);
        const m = looksOf.get(g);
        if (m && name !== l.name) {
          for (const [k, v] of Object.entries(m.in)) if (v === l.name) m.in[k] = name;
          if (m.focus === l.name) m.focus = name;
        }
        r.variants.push({ name, tree: l.tree, states: [] });
      }
    }
  }
  const regionAt = (id) => regionOf.get(id);
  const insideRegion = (id) => [...regionOf.keys()].find((g) => id === g || id.startsWith(g + "/"));
  const edgesFrom = /* @__PURE__ */ new Map();
  for (const e of cw.edges) {
    if (!edgesFrom.has(e.from)) edgesFrom.set(e.from, /* @__PURE__ */ new Map());
    edgesFrom.get(e.from).set(e.target, e);
  }
  const explored = new Map(cw.states.map((st) => [st.id, new Set(st.explored || [])]));
  const edgeIn = (states, target) => {
    for (const s of states) {
      const e = edgesFrom.get(s)?.get(target);
      if (e) return e;
    }
    for (const s of states) if (s !== "s0" && explored.get(s)?.has(target)) return void 0;
    return edgesFrom.get("s0")?.get(target);
  };
  const frameIdOf = new Map([["s0", base.id], ...pageStates.map((st) => [st.id, uid()])]);
  const components = {};
  const componentSets = {};
  const sets = [];
  const overlays = [];
  const restVariant = /* @__PURE__ */ new Map();
  const startVariant = /* @__PURE__ */ new Map();
  const overlayFor = /* @__PURE__ */ new Map();
  const overlay = (kind, message) => {
    const k = kind + "\0" + message;
    if (overlayFor.has(k)) return overlayFor.get(k);
    const f = alertFrame(kind, message, uid);
    overlays.push(f);
    overlayFor.set(k, f.id);
    return f.id;
  };
  const clickInteractions = (target, states) => {
    const e = edgeIn(states, target);
    if (!e) return [];
    const actions = [];
    if (e.call?.alert != null) actions.push({ type: "NODE", destinationId: overlay("alert", e.call.alert), navigation: "OVERLAY", transition: null });
    else if (e.call?.confirm != null) actions.push({ type: "NODE", destinationId: overlay("confirm", e.call.confirm), navigation: "OVERLAY", transition: null });
    else if (e.call?.open) actions.push({ type: "URL", url: e.call.open, openInNewTab: true });
    const tr = e.transition ? smart(e.transition.duration, e.transition.easing) : null;
    if (e.to && frameIdOf.has(e.to) && e.to !== "s0" && !states.includes(e.to)) {
      actions.push({ type: "NODE", destinationId: frameIdOf.get(e.to), navigation: "NAVIGATE", transition: tr, preserveScrollPosition: true });
    } else if (e.to) {
      for (const r of regionOf.values()) {
        const want = r.of.get(e.to), had = r.of.get(e.from);
        if (want != null && want !== had) actions.push({ type: "SET_VARIABLE", variableId: r.varId, variableValue: { type: "STRING", resolvedType: "STRING", value: want } });
      }
    }
    return actions.length ? [{ trigger: { type: "ON_CLICK" }, actions, ...tr ? { transition: tr } : {} }] : [];
  };
  const targets = [...by.values()].filter((b) => b.hover || b.anims.length).sort((a, b) => b.target.split("/").length - a.target.split("/").length);
  const componentTargets = new Set(targets.map((b) => b.target));
  const baseDoc = cw.base.document;
  const restLook = /* @__PURE__ */ new Map();
  const looksAtRest = (target, n) => {
    if (!restLook.has(target)) {
      const r = find(baseDoc, target);
      restLook.set(target, r ? placedLook(r) : "");
    }
    return restLook.get(target) === placedLook(n);
  };
  const componentize = (root, states, pick = (t) => startVariant.get(t)) => {
    const visit = (n, isRoot) => {
      const kids = n.children || [];
      for (let i = 0; i < kids.length; i++) {
        const k = kids[i], kid = idOf(k);
        if (kid && regionAt(kid) && regionNodes.has(kid)) kids[i] = regionInstance(k, kid);
        else if (kid && startVariant.has(kid) && looksAtRest(kid, k)) kids[i] = instanceOf(k, kid, pick(kid));
        else visit(k, false);
      }
      const own = idOf(n);
      if (own && !isRoot && !componentTargets.has(own)) {
        const ix = clickInteractions(own, states);
        if (ix.length) n.interactions = [...n.interactions || [], ...ix];
      }
    };
    visit(root, true);
  };
  const stateTree = (doc, target) => {
    const n = find(doc, target);
    if (!n) return null;
    const t = clone(n);
    each(t, (k) => {
      k.id = uid();
    });
    componentize(t, ["s0"]);
    return t;
  };
  const instanceOf = (el, target, variantId = startVariant.get(target)) => {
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
  const regionNodes = /* @__PURE__ */ new Map();
  const regionInstance = (el, g) => {
    const inst = instanceOf(el, g, regionNodes.get(g));
    inst.boundVariables = { componentProperties: { State: { type: "VARIABLE_ALIAS", id: regionOf.get(g).varId } } };
    return inst;
  };
  let setY = 0;
  const setX = (pageStates.length + 1) * (W + 200) + 200;
  let introMs = 0;
  const entryTargets = /* @__PURE__ */ new Set();
  const addSet = (name, variants, slotBox, rootClicks) => {
    const setId = uid();
    const props = [...new Set(variants.flatMap((v) => Object.keys(v.props)))];
    const gap = 40;
    let vx = setX, hMax = 0;
    const kids = [];
    for (const v of variants) {
      v.id = uid();
      const vname = props.map((p) => `${p}=${v.props[p] ?? ""}`).join(", ");
      const box = v.tree.absoluteBoundingBox || slotBox;
      const w = Math.max(slotBox.width, box.width), h = Math.max(slotBox.height, box.height);
      const comp = { id: v.id, name: vname, type: "COMPONENT", visible: true, absoluteBoundingBox: { x: vx, y: setY + gap, width: w, height: h }, fills: [], strokes: [], effects: [], clipsContent: false, children: [] };
      const tree = clone(v.tree);
      shift(tree, vx - slotBox.x, setY + gap - slotBox.y);
      if (rootClicks.length) tree.interactions = [...tree.interactions || [], ...rootClicks];
      comp.children = [tree];
      kids.push(comp);
      components[v.id] = { key: v.id, name: vname, description: "", componentSetId: setId, __node: comp };
      vx += w + gap;
      hMax = Math.max(hMax, h);
    }
    for (const v of variants) {
      const comp = kids.find((k) => k.id === v.id);
      comp.interactions = v.interactions.map((it) => ({ trigger: it.trigger, actions: [changeTo(it.__to.id, it.__transition)] }));
    }
    sets.push({
      id: setId,
      name: `${name} \xB7 ${W}`,
      type: "COMPONENT_SET",
      visible: true,
      absoluteBoundingBox: { x: setX, y: setY, width: vx - setX, height: hMax + 2 * gap },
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
  for (const b of targets) {
    const slot = find(base, b.target);
    if (!slot) continue;
    const variants = [];
    const restTree = stateTree(baseDoc, b.target);
    if (!restTree) continue;
    const entry = b.anims.find((a) => a.timing.iterations != null && a.snapshots.length >= 2);
    const loop = b.anims.find((a) => a.timing.iterations == null && a.snapshots.length >= 2);
    if (entry) {
      const from = stateTree(entry.snapshots[0].walk.file.document, b.target) || restTree;
      const fromV = { props: { Enter: "From", ...b.hover ? { State: "Default" } : {} }, tree: from, interactions: [] };
      const toV = { props: { Enter: "To", ...b.hover ? { State: "Default" } : {} }, tree: restTree, interactions: [] };
      variants.push(fromV, toV);
      entryTargets.add(b.target);
      introMs = Math.max(introMs, entry.timing.delay + entry.timing.duration);
      const ease = entry.keyframes[0]?.easing !== "linear" ? entry.keyframes[0]?.easing : entry.timing.easing;
      fromV.interactions.push({ trigger: afterDelay(entry.timing.delay), actions: [], __to: toV, __transition: smart(entry.timing.duration, ease) });
      if (b.hover) {
        const hv = { props: { Enter: "To", State: "Hover" }, tree: stateTree(b.hover.walk.file.document, b.target) || restTree, interactions: [] };
        variants.push(hv);
        toV.interactions.push({ trigger: { type: "ON_HOVER" }, actions: [], __to: hv, __transition: b.hover.transition ? smart(b.hover.transition.duration, b.hover.transition.easing) : null });
      }
    } else if (loop) {
      const D = loop.timing.duration;
      const frames2 = loop.snapshots.map((s, i) => ({ offset: s.offset, easing: loop.keyframes[i]?.easing || loop.timing.easing, tree: stateTree(s.walk.file.document, b.target) || restTree }));
      const states = [];
      const stateOf = (t) => {
        const l = look(t);
        let v = states.find((s) => look(s.tree) === l);
        if (!v) {
          v = { props: { Frame: String(states.length + 1) }, tree: t, interactions: [] };
          states.push(v);
        }
        return v;
      };
      const seq = frames2.map((f) => ({ ...f, v: stateOf(f.tree) }));
      if (states.length >= 2) {
        let hold = 0;
        for (let i = 0; i < seq.length; i++) {
          const a = seq[i], next = seq[(i + 1) % seq.length];
          const span = i + 1 < seq.length ? (next.offset - a.offset) * D : 0;
          if (next.v === a.v) {
            hold += span;
            continue;
          }
          const tr = i + 1 < seq.length ? smart(span, a.easing) : null;
          a.v.interactions.push({ trigger: afterDelay(hold), actions: [], __to: next.v, __transition: tr });
          hold = 0;
        }
        variants.push(...states);
      }
    } else if (b.hover) {
      const dv = { props: { State: "Default" }, tree: restTree, interactions: [] };
      const hv = { props: { State: "Hover" }, tree: stateTree(b.hover.walk.file.document, b.target) || restTree, interactions: [] };
      dv.interactions.push({ trigger: { type: "ON_HOVER" }, actions: [], __to: hv, __transition: b.hover.transition ? smart(b.hover.transition.duration, b.hover.transition.easing) : null });
      variants.push(dv, hv);
    }
    if (variants.length < 2) continue;
    addSet(slot.name || b.target.split("/").pop() || "Component", variants, slot.absoluteBoundingBox, clickInteractions(b.target, ["s0"]));
    restVariant.set(b.target, variants.find((v) => v.props.Enter !== "From" && v.props.State !== "Hover")?.id || variants[0].id);
    startVariant.set(b.target, variants[0].id);
  }
  for (const g of [...regionOf.keys()].sort((a, b) => b.split("/").length - a.split("/").length)) {
    const r = regionOf.get(g);
    const slot = restIndex.get(g);
    const variants = r.variants.map((v) => {
      const t = clone(v.tree);
      each(t, (k) => {
        k.id = uid();
      });
      componentize(t, v.states);
      const own = startVariant.has(g) && looksAtRest(g, t) ? instanceOf(t, g) : t;
      if (own === t) {
        const ix = clickInteractions(g, v.states);
        if (ix.length) t.interactions = [...t.interactions || [], ...ix];
      }
      return { props: { State: v.name }, tree: own, interactions: [] };
    });
    addSet(slot.name, variants, slot.absoluteBoundingBox, []);
    regionNodes.set(g, variants[0].id);
  }
  const intro = introMs > 0 ? clone(base) : null;
  const screen = base;
  const atRest = (t) => entryTargets.has(t) ? restVariant.get(t) : startVariant.get(t);
  componentize(screen, ["s0"], atRest);
  const frames = [];
  pageStates.forEach((st, k) => {
    const f = clone(st.walk.file.document);
    each(f, (n) => {
      n.id = uid();
    });
    f.id = frameIdOf.get(st.id);
    f.name = `${screenName} \xB7 ${stateLabel(st)}`;
    shift(f, (k + 1) * (W + 200) - f.absoluteBoundingBox.x, -f.absoluteBoundingBox.y);
    componentize(f, [st.id], atRest);
    frames.push(f);
  });
  for (const tl of cw.timelines || []) {
    const ids = tl.beats.map(() => uid());
    const y0 = screen.absoluteBoundingBox.y + screen.absoluteBoundingBox.height + 400;
    tl.beats.forEach((b, k) => {
      const f = clone(b.walk.file.document);
      each(f, (n) => {
        n.id = uid();
      });
      f.id = ids[k];
      f.name = `${screenName} \xB7 ${(b.at / 1e3).toFixed(2)} s`;
      shift(f, k * (W + 200) - f.absoluteBoundingBox.x, y0 - f.absoluteBoundingBox.y);
      const next = tl.beats[k + 1];
      if (next) {
        const gap = Math.max(1, next.at - b.at);
        const motion = next.moving || b.moving;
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
  if (intro) {
    each(intro, (k) => {
      k.id = uid();
    });
    componentize(intro, ["s0"], (t) => startVariant.get(t));
    intro.name = `${screenName} \xB7 Intro`;
    shift(intro, -(W + 200), 0);
    intro.interactions = [{ trigger: afterDelay(introMs + 50), actions: [{ type: "NODE", destinationId: screen.id, navigation: "NAVIGATE", transition: null, preserveScrollPosition: false }] }];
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
    for (const root of [screen, ...frames, ...intro ? [intro] : [], ...sets]) each(root, (n) => {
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
  let oy = screen.absoluteBoundingBox.y + screen.absoluteBoundingBox.height + 200;
  for (const o of overlays) {
    shift(o, screen.absoluteBoundingBox.x - o.absoluteBoundingBox.x, oy - o.absoluteBoundingBox.y);
    oy += o.absoluteBoundingBox.height + 80;
  }
  for (const c of Object.values(components)) delete c.__node;
  const deviceH = screenHeight(W);
  for (const f of [screen, ...frames, ...intro ? [intro] : []]) if (f.absoluteBoundingBox.height > deviceH + 1) f.overflowDirection = "VERTICAL_SCROLLING";
  const start = intro || screen;
  const canvas = {
    id: opts.pageId,
    name: `${W}`,
    type: "CANVAS",
    backgroundColor: { r: 0.9, g: 0.9, b: 0.9, a: 1 },
    children: [screen, ...frames, ...intro ? [intro] : [], ...overlays, ...sets],
    flowStartingPoints: [{ nodeId: start.id, name: screenName }],
    prototypeStartNodeID: start.id,
    prototypeDevice: { type: "CUSTOM", size: { width: W, height: deviceH }, rotation: "NONE" }
  };
  const variables = [...regionOf.values()].map((r) => ({
    id: r.varId,
    name: r.name,
    key: r.varId,
    variableCollectionId: opts.collection,
    resolvedType: "STRING",
    valuesByMode: { [opts.mode]: r.variants[0].name },
    remote: false,
    scopes: ["ALL_SCOPES"],
    hiddenFromPublishing: false
  }));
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
function buildPrototype(title, widths, sound) {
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
    const b = buildWidth(cw, { title, uid, pageId: `0:${i + 1}`, collection, mode, sound });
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
  const ext = (0, import_node_path.extname)(u.pathname).toLowerCase();
  const sameOrigin = u.origin === new URL(pageUrl).origin;
  if (sameOrigin) {
    const onDisk = (0, import_node_path.join)(publicRoot, decodeURIComponent(u.pathname));
    if (!onDisk.startsWith(publicRoot + "/")) return { missing: "outside public/" };
    if (ext === ".ttf" || ext === ".otf" || ext === ".ttc" || ext === ".otc") return (0, import_node_fs.existsSync)(onDisk) ? { path: onDisk } : { missing: "not on disk" };
    for (const twin of [".otf", ".ttf"]) {
      const p = onDisk.slice(0, -ext.length) + twin;
      if ((0, import_node_fs.existsSync)(p)) return { path: p };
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
  const ext = source.startsWith("data:") ? /otf/i.test(source.slice(0, 40)) ? ".otf" : ".ttf" : (0, import_node_path.extname)(source.startsWith("/") ? source : new URL(source).pathname).toLowerCase() || ".ttf";
  const p = (0, import_node_path.join)(dir, `${family.split(",")[0].replace(/['"]/g, "").trim().replace(/[^A-Za-z0-9]+/g, "-")}-${h.toString(16)}${ext}`);
  if (!(0, import_node_fs.existsSync)(p)) {
    (0, import_node_fs.mkdirSync)(dir, { recursive: true });
    const tmp = p + ".tmp-" + process.pid;
    (0, import_node_fs.writeFileSync)(tmp, await read2());
    (0, import_node_fs.renameSync)(tmp, p);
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
    const f = (0, import_node_fs.readdirSync)(fontsDir).find((n) => n.includes(`-${sha.slice(0, 12)}.`));
    return f ? (0, import_node_path.join)(fontsDir, f) : null;
  } catch {
    return null;
  }
}
async function readSrc(src, pageUrl, publicRoot) {
  if (src.startsWith("data:")) return fetchBytes(src);
  const u = new URL(src, pageUrl);
  if (u.origin === new URL(pageUrl).origin) {
    const onDisk = (0, import_node_path.join)(publicRoot, decodeURIComponent(u.pathname));
    if (onDisk.startsWith(publicRoot + "/") && (0, import_node_fs.existsSync)(onDisk)) return (0, import_node_fs.readFileSync)(onDisk);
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
  (0, import_node_fs.mkdirSync)((0, import_node_path.dirname)(path), { recursive: true });
  (0, import_node_fs.writeFileSync)(path, thumb);
}
function atomicWriteBytes(target, bytes) {
  (0, import_node_fs.mkdirSync)((0, import_node_path.dirname)(target), { recursive: true });
  const tmp = `${target}.tmp-${process.pid}-${Date.now()}`;
  (0, import_node_fs.writeFileSync)(tmp, bytes);
  (0, import_node_fs.renameSync)(tmp, target);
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
  const bytes = (0, import_node_fs.readFileSync)(job.copy);
  const doc = parseCopy(bytes);
  const fontDir = (0, import_node_path.join)((0, import_node_path.dirname)(job.copy), "fonts");
  if ((0, import_node_fs.existsSync)(fontDir)) {
    for (const f of (0, import_node_fs.readdirSync)(fontDir)) if (/\.(ttf|otf|ttc|otc)$/i.test(f)) design.load_font(new Uint8Array((0, import_node_fs.readFileSync)((0, import_node_path.join)(fontDir, f))));
  }
  const h = design.open(new Uint8Array(bytes));
  let out;
  try {
    if (job.mode === "audit") out = JSON.parse(design.audit(h));
    else if (job.mode === "cover") {
      const first = topFrames(doc)[0];
      if (!first) throw new Error(`${(0, import_node_path.basename)(job.copy)} has no frame to draw`);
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
      const dsCopy = (0, import_node_path.join)(job.sessionDir, "figma", "design-system.figcraft");
      if ((0, import_node_fs.existsSync)(dsCopy) && dsCopy !== job.copy && typeof design.register_library === "function") {
        try {
          design.register_library(h, "session://design-system.figcraft", new Uint8Array((0, import_node_fs.readFileSync)(dsCopy)));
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
          const fullImg = (0, import_node_path.join)(job.sessionDir, rel);
          if (!fullImg.startsWith(job.sessionDir + "/") || !(0, import_node_fs.existsSync)(fullImg)) {
            throw new Error(`Session image not found: ${params.imageFile}`);
          }
          params.data = (0, import_node_fs.readFileSync)(fullImg).toString("base64");
          if (!params.name && step.command === "image.place") params.name = (0, import_node_path.basename)(fullImg);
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
      const imgBytes = (0, import_node_fs.readFileSync)(job.imagePath);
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
        if (!job.libraryCopy || !(0, import_node_fs.existsSync)(job.libraryCopy)) throw new Error("Library .figcraft file not found");
        const libBytes = (0, import_node_fs.readFileSync)(job.libraryCopy);
        syncRes = JSON.parse(design.add_library(h, job.libraryPath || `session://${(0, import_node_path.basename)(job.libraryCopy)}`, new Uint8Array(libBytes)));
      } else {
        if (job.libraryCopy && (0, import_node_fs.existsSync)(job.libraryCopy)) {
          const libBytes = (0, import_node_fs.readFileSync)(job.libraryCopy);
          design.register_library(h, job.libraryPath || `session://${(0, import_node_path.basename)(job.libraryCopy)}`, new Uint8Array(libBytes));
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
      const m = JSON.parse((0, import_node_fs.readFileSync)(job.measure, "utf8"));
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
  (0, import_node_fs.writeFileSync)(job.resultPath, JSON.stringify(out));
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
  const design = (0, import_node_module.createRequire)((0, import_node_path.join)(process.cwd(), "package.json"))("./scripts/craft/craft_design.js");
  if ("mode" in payload) return read(payload, design);
  const job = payload;
  const t0 = Date.now();
  const multi = job.multi;
  const fontDir = (0, import_node_path.join)((0, import_node_path.dirname)(job.out), "fonts");
  const roots = [];
  const walked = [];
  const images = {};
  const widths = [];
  const placeholders = [];
  const faces = [];
  const sheetsRead = /* @__PURE__ */ new Set();
  const keyInfo = /* @__PURE__ */ new Map();
  let title = "Vibe";
  let seq = 0;
  const stateRoots = [];
  const captured = [];
  const installedOf = /* @__PURE__ */ new Map();
  const facesOf = /* @__PURE__ */ new Map();
  for (const [pi, pj] of job.pages.entries()) {
    const m = JSON.parse((0, import_node_fs.readFileSync)(pj.measure, "utf8"));
    if ((m.installedStacks || []).length && !m.fontsResolved) throw new Error(`${pj.page} draws with fonts installed on the computer and the browser hasn't handed them over yet`);
    for (const [stack, fam] of Object.entries(m.installed || {})) installedOf.set(stack, fam);
    for (const [fam, faces2] of Object.entries(m.installedFaces || {})) facesOf.set(fam, faces2);
    const entry = { page: pj.page, pageFile: pj.pageFile, stamp: m.stamp, title: m.title || "", roots: [] };
    const pageUrl = m.url || pj.url;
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
        for (const st of states) {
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
  const load = async (file2, read2) => {
    if (!loaded.has(file2)) loaded.set(file2, JSON.parse(design.load_font(new Uint8Array(await read2()))));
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
          const p = await cachedFont(from, () => src.path ? (0, import_node_fs.readFileSync)(src.path) : fetchBytes(src.url), fontDir, cssFamily, face.weight);
          await load(p, () => (0, import_node_fs.readFileSync)(p));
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
        if (p) await load(p, () => (0, import_node_fs.readFileSync)(p));
      }
      loadedFamilies = await load(file2, () => (0, import_node_fs.readFileSync)(file2));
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
            const p = await cachedFont(from, () => src.path ? (0, import_node_fs.readFileSync)(src.path) : fetchBytes(src.url), fontDir, family, weight);
            loadedFamilies = await load(p, () => (0, import_node_fs.readFileSync)(p));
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
    (0, import_node_fs.writeFileSync)(wav, Buffer.from(track.wav, "base64"));
    sound = "/" + wav.slice(job.publicRoot.length + 1).split("/").map(encodeURIComponent).join("/");
  }
  const file = proto ? buildPrototype(title, captured, sound) : { name: multi ? `${title} \u2014 site` : title, document: { id: "0:0", name: "Document", type: "DOCUMENT", children: canvases }, components: {}, componentSets: {}, styles: {}, schemaVersion: 0 };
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
    for (const g of frameGroups) if (g.frames[0]) await cover(g.frames[0].id, (0, import_node_path.join)((0, import_node_path.dirname)(job.out), `${(0, import_node_path.basename)(g.w.page.replace(/^\//, "") || "index", (0, import_node_path.extname)(g.w.page)) || "page"}.thumb.png`));
  }
  const bytes = design.save(h);
  design.close(h);
  (0, import_node_fs.mkdirSync)((0, import_node_path.dirname)(job.out), { recursive: true });
  const tmp = job.out + ".tmp-" + process.pid;
  (0, import_node_fs.writeFileSync)(tmp, bytes);
  (0, import_node_fs.renameSync)(tmp, job.out);
  const result = { out: job.out, bytes: bytes.length, ms: Date.now() - t0, widths, fonts, families: Object.fromEntries(families), stamp, baseline, placeholders };
  (0, import_node_fs.writeFileSync)(job.resultPath, JSON.stringify(result));
}
main().catch((e) => {
  process.stderr.write("canvas-worker fatal: " + (e && e.stack ? e.stack : String(e)) + "\n");
  process.exit(1);
});
