const D = __DATA__;
const CELL = 40;
const clone = (o) => JSON.parse(JSON.stringify(o));
const P = (v) => (Math.round(v * 1000) / 1000) + '%';
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const cache = {};
function bits(key) {
  if (!cache[key]) { const b = atob(D.masks[key].bits), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); cache[key] = u; }
  return cache[key];
}
// the Layout tab's grids; where the tab leaves the number of pictures open, the prototype picks one
const GRIDS = (() => {
  const o = {}, cell = (c, r) => ({ role: 'cell', c: c || '', r: r || '' }), rep = (n) => Array.from({ length: n }, () => cell());
  Object.keys(D.grids).forEach((n) => {
    const g = clone(D.grids[n]);
    if (n === 'Filmstrip') { g.cols = 'repeat(5, 1fr)'; g.rows = '1fr'; g.cells = rep(5); }
    else if (n === 'Portfolio Grid') { g.cols = 'repeat(3, 1fr)'; g.rows = '1fr 1fr'; g.cells = rep(6); }
    else if (n === 'Vertical Stack') { g.cols = '1fr'; g.rows = '1fr 1fr 1fr'; g.cells = rep(3); }
    else if (n === 'Editorial Stack') { g.cols = '1fr 1fr'; g.rows = '1.6fr 1fr'; g.cells = [{ role: 'hero', c: '1 / 3', r: '1' }, cell('1', '2'), cell('2', '2')]; }
    else if (n === 'Feature + Detail') { g.cols = 'repeat(3, 1fr)'; g.rows = '2fr 1fr'; g.cells = [{ role: 'hero', c: '1 / 4', r: '1' }, cell('1', '2'), cell('2', '2'), cell('3', '2')]; }
    else if (n === 'Detail Inset') { g.cols = '2fr 1fr'; g.rows = '2fr 1fr'; g.cells = [{ role: 'hero', c: '1 / 3', r: '1 / 3' }, { role: 'cell', c: '2', r: '2', z: 2 }]; }
    o[n] = g;
  });
  return o;
})();
// Camera Raw's own column (lib/craft/camera-raw.ts): the sections, their rows and ranges
const CR = {
  light: ['Light', [['exposure', 'Exposure', -5, 5, 0.05], ['contrast', 'Contrast', -100, 100, 1], ['highlights', 'Highlights', -100, 100, 1], ['shadows', 'Shadows', -100, 100, 1], ['whites', 'Whites', -100, 100, 1], ['blacks', 'Blacks', -100, 100, 1]]],
  color: ['Color', [['temperature', 'Temperature', -100, 100, 1], ['tint', 'Tint', -100, 100, 1], ['vibrance', 'Vibrance', -100, 100, 1], ['saturation', 'Saturation', -100, 100, 1]]],
  effects: ['Effects', [['texture', 'Texture', -100, 100, 1], ['clarity', 'Clarity', -100, 100, 1], ['dehaze', 'Dehaze', -100, 100, 1], ['vignetteAmount', 'Vignette', -100, 100, 1], ['vignetteMidpoint', 'Midpoint', 0, 100, 1], ['vignetteRoundness', 'Roundness', -100, 100, 1], ['vignetteFeather', 'Feather', 0, 100, 1], ['vignetteHighlights', 'Vignette Highlights', 0, 100, 1], ['grainAmount', 'Grain', 0, 100, 1], ['grainSize', 'Grain Size', 0, 100, 1], ['grainRoughness', 'Grain Roughness', 0, 100, 1]]],
  curve: ['Curve', [['curveHighlights', 'Highlights', -100, 100, 1], ['curveLights', 'Lights', -100, 100, 1], ['curveDarks', 'Darks', -100, 100, 1], ['curveShadows', 'Shadows', -100, 100, 1], ['pointRGB', 'Point curve RGB', -100, 100, 1], ['pointRed', 'Point curve Red', -100, 100, 1], ['pointGreen', 'Point curve Green', -100, 100, 1], ['pointBlue', 'Point curve Blue', -100, 100, 1]]],
  mixer: ['Color Mixer', []],
  grading: ['Color Grading', [['gradeBlending', 'Blending', 0, 100, 1], ['gradeBalance', 'Balance', -100, 100, 1]]],
  detail: ['Detail', [['sharpenAmount', 'Sharpening', 0, 150, 1], ['sharpenRadius', 'Radius', 0.5, 3, 0.1], ['sharpenDetail', 'Detail', 0, 100, 1], ['sharpenMasking', 'Masking', 0, 100, 1], ['noiseLuminance', 'Noise Reduction', 0, 100, 1], ['noiseLuminanceDetail', 'Luminance Detail', 0, 100, 1], ['noiseColor', 'Color Noise Reduction', 0, 100, 1], ['noiseColorDetail', 'Color Detail', 0, 100, 1]]],
  calibration: ['Calibration', [['shadowTint', 'Shadows Tint', -100, 100, 1], ['calRedHue', 'Red Hue', -100, 100, 1], ['calRedSat', 'Red Saturation', -100, 100, 1], ['calGreenHue', 'Green Hue', -100, 100, 1], ['calGreenSat', 'Green Saturation', -100, 100, 1], ['calBlueHue', 'Blue Hue', -100, 100, 1], ['calBlueSat', 'Blue Saturation', -100, 100, 1]]],
};
const CR_ORDER = ['light', 'color', 'effects', 'curve', 'mixer', 'grading', 'detail', 'calibration'];
const CR_DEF = { sharpenRadius: 1, sharpenDetail: 25, vignetteMidpoint: 50, vignetteFeather: 50, grainSize: 25, grainRoughness: 50, gradeBlending: 50, noiseLuminanceDetail: 50, noiseColorDetail: 50 };
const BANDS = [['Reds', 0], ['Oranges', 30], ['Yellows', 60], ['Greens', 120], ['Aquas', 180], ['Blues', 240], ['Purples', 270], ['Magentas', 300]];
const WHEELS = [['gradeShadows', 'Shadows'], ['gradeMidtones', 'Midtones'], ['gradeHighlights', 'Highlights'], ['gradeGlobal', 'Global']];
// lib/craft/looks.ts, the values as they are in Oskar
const LOOKS = [['Vibrant', 'livelier colour, a little more contrast', { saturation: 25, vibrance: 35, contrast: 10, highlights: -5, shadows: 5 }], ['Brighten', 'lighter, open shadows, highlights held', { exposure: 0.85, shadows: 20, highlights: -10, whites: 10, contrast: -5 }], ['Dramatic Contrast', 'deep shadows, bright highlights, more definition', { contrast: 35, highlights: 15, shadows: -20, blacks: -15, clarity: 15 }], ['Vintage Film', 'warm, soft, lifted shadows, grain, a dark edge', { temperature: 12, tint: 5, exposure: 0.2, contrast: -15, shadows: 25, highlights: -15, grainAmount: 30, vignetteAmount: -15 }], ['Golden Hour Warmth', 'the warmth of an evening, without new light', { temperature: 22, tint: 8, exposure: 0.4, shadows: 15, highlights: -5, saturation: 10 }], ['Color Grade', 'teal shadows, amber highlights', { temperature: 8, tint: -2, contrast: 10, blacks: -5, gradeShadows: { hue: 210, sat: 15, lum: 0 }, gradeHighlights: { hue: 35, sat: 20, lum: 0 } }]];
const LIGHTS = [['Cinematic', 22, 45, 3200, 60, 70], ['Golden rim', 84, 24, 2900, 82, 75], ['Tungsten', 30, 30, 2700, 55, 55], ['Overhead', 50, 8, 5200, 70, 60], ['Clean key', 35, 35, 5600, 65, 40], ['Split noir', 8, 50, 4300, 75, 92], ['Blue hour', 50, 15, 7800, 35, 40], ['Moonlight', 70, 12, 9000, 30, 65]];
const SHOTS = [['Perspective', ['overhead', 'side', 'back', 'low']], ['Pan', ['left', 'right', 'up', 'down']], ['Zoom', ['in', 'out', 'detail']]];
const SWATCHES = [['Deep blue with gold', '#1E3A8A'], ['Heritage red', '#7A1F1F'], ['Sand', '#D9C3A0'], ['Emerald', '#15B981'], ['Ink', '#18181B'], ['Cream', '#F3E9DC']];
const BLENDS = ['Normal', 'Multiply', 'Screen', 'Overlay', 'Soft light', 'Hard light', 'Darken', 'Lighten', 'Color', 'Luminosity'];
const RATIOS = [['Free', 0, 0], ['1:1', 1, 1], ['4:5', 4, 5], ['3:4', 3, 4], ['2:3', 2, 3], ['9:16', 9, 16], ['4:3', 4, 3], ['3:2', 3, 2], ['16:9', 16, 9], ['21:9', 21, 9]];
const TAGS = ['READY', 'APPROVED', 'HERO', 'B-ROLL', 'REDO', 'TRASH'];
const SLOTS = {
  hero: [{ id: 'desk', page: 'Home', sec: 'Hero', dev: 'Desktop', rw: 16, rh: 9, out: [2400, 1350] }, { id: 'phone', page: 'Home', sec: 'Hero', dev: 'Phone', rw: 9, rh: 16, out: [1080, 1920] }, { id: 'post', page: 'Social', sec: 'Post', dev: 'Square', rw: 1, rh: 1, out: [1080, 1080] }],
  room: [{ id: 'list', page: 'Listing', sec: 'Living room', dev: 'Gallery', rw: 4, rh: 3, out: [2000, 1500] }, { id: 'tile', page: 'Listing', sec: 'Tile', dev: 'Square', rw: 1, rh: 1, out: [1080, 1080] }],
  product: [{ id: 'shop', page: 'Shop', sec: 'Dallah', dev: 'Square', rw: 1, rh: 1, out: [1600, 1600] }, { id: 'card', page: 'Home', sec: 'Card', dev: 'Portrait', rw: 4, rh: 5, out: [1200, 1500] }],
};
const KEEPS = ['Sofa', 'Desk', 'Chair', 'Bookcase', 'Floor lamp', 'Desk lamp', 'Potted plant', 'Window', 'Floor'];
const CLEAR = ['Person', 'Coat', 'Blanket', 'Mug', 'Laptop', 'Backpack', 'Trash can', 'Power strip', 'Pillow'];
const SNAP = { dx: 735, dy: -211 };
const LIB = [
  { id: 'hero', name: 'falcamel-hero.psd', src: 'orig', origin: 'made', tags: ['HERO'], used: 'Home \u203a Hero', open: 'hero', w: 5440, h: 3060 },
  { id: 'room', name: 'living-room.jpg', src: 'room0', origin: 'client', tags: [], used: '', open: 'room', w: 2336, h: 1752 },
  { id: 'night', name: 'hero-night.jpg', src: 'night', origin: 'made', tags: ['B-ROLL'], used: '', w: 5504, h: 3072 },
  { id: 'dallahpic', name: 'dallah.jpg', src: 'dallah', origin: 'made', tags: ['APPROVED'], used: 'Menu \u203a Coffee', w: 2400, h: 1792 },
  { id: 'sultan', name: 'sultan.jpg', src: 'sultan', origin: 'made', tags: [], used: '', add: 'Sultan', w: 1000, h: 410 },
  { id: 'haboob', name: 'haboob.jpg', src: 'haboob', origin: 'made', tags: [], used: '', add: 'Haboob', w: 960, h: 410 },
  { id: 'shams', name: 'shams.jpg', src: 'shams', origin: 'made', tags: [], used: '', add: 'Shams', w: 1000, h: 410 },
  { id: 'qamar', name: 'qamar.jpg', src: 'qamar', origin: 'made', tags: ['REDO'], used: '', add: 'Qamar', w: 1000, h: 410 },
];
const BRAND0 = { business: 'FalCaMel Caf\u00e9', font1: 'Cinzel', font2: 'Inter', target: 'Guests who come for the view and stay for the coffee', mood: 'heritage, elevated, warm, calm', colors: ['#4A1F14', '#F3E9DC', '#7A1F1F', '#C8A24A'], voice: 'Where heritage commands a view.' };
const DELIVS = [['Logo', '1:1', 'Complete logo system: primary, monochrome, icon, wordmark', 'Editable SVG + PNG'], ['Brand Guideline', '3:4', 'Bento sheet: title, seal, typography, colors, iconography, voice', 'Editable SVG + PNG'], ['Business Card', '16:9', 'Front and back at 85 \u00d7 54 mm, contact fields stay text', 'Editable SVG + PNG'], ['Pitch Slide', '16:9', 'Title slide: headline, tagline, call to action stay text', 'Editable SVG + PNG'], ['Website Hero', '16:9', 'Full-width hero: nav, headline, button, brand image', 'Raster PNG'], ['Social Post', '1:1', 'Feed post: bold headline and brand image', 'Editable SVG + PNG'], ['Social Story', '9:16', 'Vertical, full-bleed, headline and call to action', 'Editable SVG + PNG']];
const VGROUPS = { text: 'Text \u2192 video', image: 'Image \u2192 video', frames: 'First + last frame', refs: 'Ingredients', extend: 'Extend', edit: 'Edit' };

function mkLayer(o) { return Object.assign({ dx: 0, dy: 0, s: 1, rot: 0, fx: false, fy: false, v: 'base', lifted: true, hidden: false, locked: false, op: 100, blend: 'Normal', dev: null, z: 0 }, o); }
function heroDoc() { return { id: 'hero', name: 'falcamel-hero.psd', W: D.hero.W, H: D.hero.H, origin: 'made', light: 'day', shot: null, room: 0, dev: null, turn: 0, flipX: false, flipY: false, straighten: 0, layers: clone(D.hero.layers), fx: { desk: 0, phone: 768, post: 420 }, tags: ['HERO'], desc: 'A man in a white thobe drinks coffee on a red patterned sofa on a cliff terrace at sunset; a camel stands behind him, a falcon sits on a perch, two cats rest on the sofas; below, a theme park with a roller coaster fills the valley.' }; }
function roomDoc() { return { id: 'room', name: 'living-room.jpg', W: D.room.W, H: D.room.H, origin: 'client', light: 'day', shot: null, room: 0, dev: null, turn: 0, flipX: false, flipY: false, straighten: 0, layers: [mkLayer({ id: 'bg', name: 'Background', isBg: true, x0: 0, y0: 0, w0: D.room.W, h0: D.room.H })], fx: { list: 0, tile: 292 }, tags: [], desc: 'A lived-in living room that doubles as a home office: mustard walls, a grey sofa with a blanket and a coat, an oak desk with papers, mugs and cables, a man at the desk, a bookcase, a floor lamp, dark red drapes.' }; }
function productDoc(v) { const p = D.product, g = v === 'fitted' ? p.fit : p.raw; return { id: 'product', name: 'dallah-product.psd', W: p.W, H: p.H, origin: 'made', light: 'day', shot: null, room: 0, dev: null, turn: 0, flipX: false, flipY: false, straighten: 0, layers: [mkLayer({ id: 'bg', name: 'Stage', isBg: true, x0: 0, y0: 0, w0: p.W, h0: p.H, z: -160 })].concat(v ? [mkLayer({ id: 'dallah', name: 'Dallah', x0: g[0], y0: g[1], w0: g[2], h0: g[3], v, z: 60, mask: v === 'fitted' ? 'pFit' : 'pRaw' })] : []), fx: { shop: 0, card: 205 }, tags: [], desc: 'A copper and brass dallah on a round concrete pedestal in front of a sand-coloured wall.' }; }
function heroHist() { const d = heroDoc(); return [{ label: 'Original', mark: '', note: '', snap: d }, { label: 'Split: Logo, Man, Sofa he sits on, Camel', mark: 'nb', note: '18 Dec', snap: d }, { label: 'Split: Sleeping cat', mark: 'nb', note: '18 Dec', snap: d }]; }

class Component extends DCLogic {
  state = {
    vw: typeof window !== 'undefined' ? window.innerWidth : 2560, vh: typeof window !== 'undefined' ? window.innerHeight : 1600,
    desk: 'picture', doc: heroDoc(), hist: heroHist(), hi: 2, sel: null, hover: null, tool: 'pick', queue: [], offer: null, busy: null, area: null, ghost: false,
    view: 'flat', tx: 0.3, ty: -0.2, depthAmt: 70, zoom: 1, px: 0, py: 0, orig: false, focus: false, checker: false,
    prompt: '', refs: [], set: { result: 'Picture', ratio: '16:9', size: '2K', bg: 'Auto', think: 'Std', file: '' }, review: null,
    shelf: true, shelfTab: 'pick', recipe: null, plan: { clear: true, walls: true, light: true },
    open: { pick: true, dev: true, frame: true, deliver: true }, devOpen: { light: true, color: true, effects: false, curve: false, mixer: false, grading: false, detail: false, calibration: false }, mixTab: 'hue', scope: 'in',
    frame: null, ratio: 'Free', light: { name: 'Blue hour', x: 50, y: 15, k: 7800, p: 35, c: 40 }, panel: null, hex: '#1E3A8A', brush: 60, soft: 40,
    libFilter: null, stars: { hero: true }, rtab: 'edit', showMap: false, pageDev: 'desktop', pageScroll: 0,
    out: { fmt: 'WEBP', q: 82, lossless: false, kernel: 'Lanczos', width: 100, matte: false, key: false, cols: 3, rows: 1, pattern: '{name}-{n}', up: '4K', picks: { desk: true, phone: true, post: false, planes: true, psd: true, cut: false, film: false } },
    sheet: { grid: 'Bento 2\u00d72', slots: ['hero', 'dallahpic', 'sultan', 'night'], active: 0, gutter: 12, radius: 14, bg: '#ffffff' },
    film: { mode: 'new', len: 8, ratio: '16:9', think: 'High', take: 'New', first: 'hero', last: null, loop: false, ings: [], prompt: '', preset: null, cuts: false, file: 'video' },
    brand: clone(BRAND0), deliv: 'Logo', brandRef: null, vibe: 'vibe-11',
    toast: null,
  };
  saved = {};
  drag = null;
  uid = 1;

  componentDidMount() { this.onResize = () => this.setState({ vw: window.innerWidth, vh: window.innerHeight }); window.addEventListener('resize', this.onResize); this.onResize(); if (window.innerHeight < 950) this.setState({ shelf: false }); if (window.innerHeight >= 1900) this.setState({ devOpen: { light: true, color: true, effects: true, curve: true, mixer: true, grading: true, detail: true, calibration: false } }); }
  componentWillUnmount() { window.removeEventListener('resize', this.onResize); clearTimeout(this.tt); clearTimeout(this.bt); }

  // ── sizes follow the window: every panel's place is worked out from it ──
  lay() {
    const st = this.state, vw = Math.max(1200, st.vw), vh = Math.max(760, st.vh), big = vw >= 2600, mid = vw >= 1900, f = st.focus, pic = st.desk === 'picture';
    const PAD = 10, G = 10, TOP = 48, HEAD = 46, OPT = 42, RAIL = 64, R = 16 / 9;
    const IW = f ? 0 : big ? 404 : mid ? 360 : 316, SW = f || vw < 2300 ? 0 : big ? 452 : 380, tabbed = !f && SW === 0;
    // the canvas lays its own header over the top of a page that fills the window: keep clear of it
    const INSET = st.vw === 2560 && st.vh === 1600 ? 0 : 46;
    const right = (IW ? IW + G : 0) + (SW ? SW + G : 0), y0 = PAD + INSET + TOP + G, Hf = vh - y0 - PAD;
    const barFor = (cw) => (pic ? (cw >= 2000 ? 142 : cw >= 1420 ? 174 : cw >= 900 ? 202 : 230) : 0), gap = (b) => (b ? b + G : 0);
    // A: library, layers and history in a column left of the picture
    const LW = big ? 344 : mid ? 300 : 260, shelf = st.shelf ? (big ? 236 : 208) : 44, cwS = vw - 2 * PAD - LW - G - right, stS = Hf - gap(barFor(cwS)) - shelf - G;
    const pwS = Math.min(cwS - RAIL - 36, (stS - HEAD - OPT - 36) * R);
    // B: they sit in a band under the picture, and the picture gets the full width
    const cwT = vw - 2 * PAD - right, ideal = (cwT - RAIL - 36) / R + 36 + HEAD + OPT, BH = pic ? clamp(Hf - gap(barFor(cwT)) - G - ideal, 290, 620) : 300, stT = Hf - gap(barFor(cwT)) - BH - G;
    const pwT = Math.min(cwT - RAIL - 36, (stT - HEAD - OPT - 36) * R);
    const T = !f && pwT > pwS * 1.06;
    const cw = f ? vw - 2 * PAD : T ? cwT : cwS, cx = f || T ? PAD : PAD + LW + G, BAR = barFor(cw), stageH = f ? Hf - gap(BAR) : T ? stT : stS;
    const rc = (x, y, w, h) => (w > 0 && h > 0 ? 'left:' + Math.round(x) + 'px;top:' + Math.round(y) + 'px;width:' + Math.round(w) + 'px;height:' + Math.round(h) + 'px' : 'display:none');
    const none = 'display:none', by = y0 + stageH + G, ry = by + gap(BAR);
    let rLib = none, rLayers = none, rHist = none, rRec = none, recW = 0, layW = 0;
    if (!f && T) {
      const a = cw - 3 * G, wl = Math.round(a * (pic ? 0.25 : 0.45)), wy = pic ? Math.round(a * 0.23) : 0, wh = pic ? Math.round(a * 0.15) : 0; recW = pic ? a - wl - wy - wh : cw - wl - G; layW = wy;
      rLib = rc(cx, ry, wl, BH); if (pic) { rLayers = rc(cx + wl + G, ry, wy, BH); rHist = rc(cx + wl + wy + 2 * G, ry, wh, BH); } rRec = rc(cx + cw - recW, ry, recW, BH);
    } else if (!f) {
      const hl = pic ? Math.round((Hf - 2 * G) * 0.34) : Hf, hy = Math.round((Hf - 2 * G) * 0.4), hh = Hf - 2 * G - hl - hy; recW = cw; layW = LW;
      rLib = rc(PAD, y0, LW, hl); if (pic) { rLayers = rc(PAD, y0 + hl + G, LW, hy); rHist = rc(PAD, y0 + hl + hy + 2 * G, LW, hh); } rRec = rc(cx, ry, cw, shelf);
    }
    const doc = st.doc, zw = cw - RAIL, zh = stageH - HEAD - OPT, k = Math.min((zw - 36) / doc.W, (zh - 36) / doc.H);
    const ix = vw - PAD - (SW ? SW + G : 0) - IW, rI = rc(ix, y0, IW, Hf), rO = SW ? rc(vw - PAD - SW, y0, SW, Hf) : tabbed ? rI : none;
    return { vw, vh, big, T, tabbed, IW, SW, cw, stageH, zh, zw, BAR, barWide: cw >= 2000, recW, layW, shelfOpen: T || st.shelf, pageW: (SW || IW) - 44,
      PW: Math.max(200, Math.floor(doc.W * k)), PH: Math.max(120, Math.floor(doc.H * k)),
      rTop: rc(PAD, PAD + INSET, vw - 2 * PAD, TOP), rStage: rc(cx, y0, cw, stageH), rBar: BAR ? rc(cx, by, cw, BAR) : none, rLib, rLayers, rHist, rRec, rInsp: tabbed && st.rtab !== 'edit' ? none : rI, rOut: tabbed && st.rtab !== 'out' ? none : rO };
  }

  // ── the document ──
  box(l) { return { x: l.x0 + l.dx, y: l.y0 + l.dy, w: l.w0 * l.s, h: l.h0 * l.s }; }
  L(id, doc) { return (doc || this.state.doc).layers.find((l) => l.id === id); }
  things() { const d = this.state.doc; return d.id === 'hero' ? D.hero.things.filter((t) => !(t[0] === 'dallah' && d.layers.some((x) => x.id === 'dallah'))) : d.id === 'room' ? D.room.things : []; }
  thing(id) { return this.things().find((t) => t[0] === id); }
  srcOf(l, doc) {
    if (doc.id === 'room') return D.room.states[doc.room];
    if (doc.id === 'product') return l.isBg ? D.product.stage : l.v === 'fitted' ? D.product.fitted : D.product.cut;
    if (l.isBg && doc.layers.some((x) => x.id === 'dallah')) return D.product.heroBg;
    if (l.src) return l.src;
    const s = D.hero.src[l.id] || {};
    if (l.v !== 'base') return s[l.v];
    return doc.light === 'blue' && !l.locked ? s.blue : s.base;
  }
  hitLayer(l, x, y) {
    const b = this.box(l);
    if (x < b.x || y < b.y || x > b.x + b.w || y > b.y + b.h) return false;
    if (!l.mask) return true;
    const m = D.masks[l.mask], u = bits(l.mask);
    let ux = (x - b.x) / l.s, uy = (y - b.y) / l.s; if (l.fx) ux = l.w0 - ux; if (l.fy) uy = l.h0 - uy;
    const cx = Math.floor((l.x0 + ux) / CELL) - m.c0, cy = Math.floor((l.y0 + uy) / CELL) - m.r0;
    if (cx < 0 || cy < 0 || cx >= m.cols || cy >= m.rows) return false;
    const i = cy * m.cols + cx; return ((u[i >> 3] >> (i & 7)) & 1) === 1;
  }
  hit(x, y) {
    const doc = this.state.doc; if (doc.shot) return null;
    for (let i = doc.layers.length - 1; i >= 0; i--) { const l = doc.layers[i]; if (l.isBg || l.hidden) continue; if (this.hitLayer(l, x, y)) return { kind: 'layer', id: l.id }; }
    const fx = x / doc.W, fy = y / doc.H; let best = null, bestA = 9;
    for (const t of this.things()) { const b = t[3]; if (fx < b[0] || fy < b[1] || fx > b[2] || fy > b[3]) continue; const a = (b[2] - b[0]) * (b[3] - b[1]) + (t[2] === 'area' ? 4 : t[2] === 'line' ? 2 : 0); if (a < bestA) { bestA = a; best = t; } }
    return best ? { kind: 'thing', id: best[0] } : null;
  }
  partAt(l, x, y) {
    const ps = D.hero.parts[l.id] || [], doc = this.state.doc; if (doc.id !== 'hero' || (l.v !== 'base' && l.v !== 'blue2')) return null;
    const ox = (l.x0 + (x - (l.x0 + l.dx)) / l.s) / doc.W, oy = (l.y0 + (y - (l.y0 + l.dy)) / l.s) / doc.H;
    for (const p of ps) { const b = p[2]; if (ox >= b[0] && oy >= b[1] && ox <= b[2] && oy <= b[3]) return p[0]; }
    return null;
  }
  same(a, b) { return (!a && !b) || (a && b && a.kind === b.kind && a.id === b.id && a.part === b.part); }
  target() {
    const s = this.state.sel, doc = this.state.doc;
    const all = { kind: 'all', label: doc.shot ? 'New picture' : 'Whole picture', tid: 'all', what: 'the whole picture' };
    if (!s) return all;
    if (s.kind === 'area') return { kind: 'area', label: 'Painted area', tid: 'area', what: 'the painted area' };
    if (s.kind === 'thing') { const t = this.thing(s.id); return t ? { kind: 'thing', label: t[1], tid: s.id, what: 'the ' + t[1].toLowerCase(), photo: true } : all; }
    const l = this.L(s.id); if (!l) return all;
    if (s.kind === 'part') { const p = (D.hero.parts[s.id] || []).find((x) => x[0] === s.part); return { kind: 'part', label: l.name + ' \u203a ' + p[1], tid: s.id + '.' + s.part, what: 'the ' + l.name.toLowerCase() + '\u2019s ' + p[1].toLowerCase(), layer: l }; }
    return { kind: 'layer', label: l.name, tid: l.id, what: 'the ' + l.name.toLowerCase(), layer: l, photo: !l.lifted };
  }
  targetBox(tid) {
    const doc = this.state.doc; if (tid === 'all') return null;
    if (tid === 'area') { const a = this.state.area || []; if (!a.length) return null; const xs = a.map((q) => q[0]), ys = a.map((q) => q[1]); return { x: Math.min.apply(0, xs), y: Math.min.apply(0, ys), w: Math.max.apply(0, xs) - Math.min.apply(0, xs), h: Math.max.apply(0, ys) - Math.min.apply(0, ys) }; }
    const [id, part] = tid.split('.'), l = this.L(id);
    if (l) { if (!part) return this.box(l); const b = (D.hero.parts[id] || []).find((x) => x[0] === part)[2]; return { x: (b[0] * doc.W - l.x0) * l.s + l.x0 + l.dx, y: (b[1] * doc.H - l.y0) * l.s + l.y0 + l.dy, w: (b[2] - b[0]) * doc.W * l.s, h: (b[3] - b[1]) * doc.H * l.s }; }
    const t = this.thing(id); if (!t) return null; const b = t[3];
    return { x: b[0] * doc.W, y: b[1] * doc.H, w: (b[2] - b[0]) * doc.W, h: (b[3] - b[1]) * doc.H };
  }

  // ── history ──
  commit(doc, label, mark, note, more) { const st = this.state, hist = st.hist.slice(0, st.hi + 1); hist.push({ label, mark, note: note || '', snap: clone(doc) }); this.setState(Object.assign({ doc, hist, hi: hist.length - 1 }, more || {})); }
  go = (i) => { const st = this.state; if (i < 0 || i >= st.hist.length || st.busy) return; this.setState({ doc: clone(st.hist[i].snap), hi: i, sel: null, hover: null, queue: [], offer: null, area: null, panel: null }); };
  undo = () => this.go(this.state.hi - 1);
  redo = () => this.go(this.state.hi + 1);
  say(t) { clearTimeout(this.tt); this.setState({ toast: t }); this.tt = setTimeout(() => this.setState({ toast: null }), 5200); }
  edit(fn, label, more) { const doc = clone(this.state.doc); const r = fn(doc); if (r === false) return; this.commit(doc, label, 'now', '', more); }

  // ── the pointer on the picture ──
  pt(e, el) { const r = (el || e.currentTarget).getBoundingClientRect(), d = this.state.doc; return { x: (e.clientX - r.left) / r.width * d.W, y: (e.clientY - r.top) / r.height * d.H }; }
  down = (e) => {
    const st = this.state; if (st.busy || st.view === 'depth' || st.orig || st.doc.id === 'new') return;
    if (st.doc.turn || st.doc.flipX || st.doc.flipY || st.doc.straighten) { this.say('The picture is shown turned. Picking things in it works on the upright picture: undo the turn, or go on with whole-picture changes.'); return; }
    const p = this.pt(e); try { e.currentTarget.setPointerCapture(e.pointerId); } catch (x) {}
    if (st.tool === 'light') { this.drag = { mode: 'light' }; this.setLightAt(p); return; }
    if (st.tool === 'frame' && st.frame) { const f = this.frameOf(st.frame, st.doc); this.drag = { mode: 'frame', sx: p.x, sy: p.y, fx: st.doc.fx[st.frame] || 0, moved: false, wide: f.w < st.doc.W }; return; }
    if (st.tool === 'brush') { this.drag = { mode: 'area' }; this.setState({ area: [[p.x, p.y]], sel: null }); return; }
    if (st.tool === 'erase') { this.say('Erase works on the layer you picked: what you rub out shows what lies below. In this prototype the rubber leaves no mark; size and softness are in the bar above.'); return; }
    const h = this.hit(p.x, p.y);
    if (!h) { this.drag = st.zoom > 1 ? { mode: 'pan', cx: e.clientX, cy: e.clientY, px: st.px, py: st.py } : null; this.setState({ sel: null, area: null, offer: null, panel: null }); return; }
    let sel = h;
    if (h.kind === 'thing' && this.same(h, st.sel)) { this.drag = null; this.letGo(); return; }
    if (h.kind === 'layer') {
      const l = this.L(h.id);
      if (st.sel && st.sel.kind !== 'thing' && st.sel.id === h.id) { const part = this.partAt(l, p.x, p.y); if (part && st.sel.part !== part) sel = { kind: 'part', id: h.id, part }; else if (st.sel.part) sel = st.sel; }
      this.drag = { mode: l.lifted && !l.locked ? 'move' : 'tug', id: h.id, sx: p.x, sy: p.y, dx: l.dx, dy: l.dy, moved: false };
    } else this.drag = null;
    this.setState({ sel, area: null, panel: this.same(sel, st.sel) ? st.panel : null });
  };
  move = (e) => {
    const st = this.state, d = this.drag; if (st.view === 'depth') return;
    const p = this.pt(e);
    if (!d) { if (st.busy || st.tool !== 'pick' || st.doc.turn || st.doc.flipX || st.doc.flipY || st.doc.straighten) return; const h = this.hit(p.x, p.y); if (!this.same(h, st.hover)) this.setState({ hover: h }); return; }
    if (d.mode === 'light') { this.setLightAt(p); return; }
    if (d.mode === 'area') { const a = st.area || [], q = a[a.length - 1]; if (!q || Math.hypot(p.x - q[0], p.y - q[1]) > st.doc.W / 160) this.setState({ area: a.concat([[p.x, p.y]]) }); return; }
    if (d.mode === 'pan') { this.setState({ px: d.px + (e.clientX - d.cx), py: d.py + (e.clientY - d.cy) }); return; }
    if (d.mode === 'frame') { if (!d.wide) return; const doc = clone(st.doc), f = this.frameOf(st.frame, doc); d.moved = true; doc.fx[st.frame] = clamp(d.fx + (p.x - d.sx), 0, doc.W - f.w); this.setState({ doc }); return; }
    const ddx = p.x - d.sx, ddy = p.y - d.sy;
    if (!d.moved && Math.hypot(ddx, ddy) < st.doc.W / 260) return;
    if (d.mode === 'tug') { if (!d.moved) { d.moved = true; const l = this.L(d.id); this.say(l.locked ? l.name + ' is locked: it stays where it is. The lock is in the layer list.' : l.name + ' is still part of the photo. Lift it onto its own layer, then it moves at once.'); } return; }
    if (d.mode === 'scale') { this.scaleTo(p); return; }
    d.moved = true; const doc = clone(st.doc), l = this.L(d.id, doc); l.dx = d.dx + ddx; l.dy = d.dy + ddy;
    this.setState({ doc, hover: null, ghost: d.id === 'man' && l.v === 'base' && doc.id === 'hero' });
  };
  up = (e) => {
    const d = this.drag, st = this.state; this.drag = null; if (!d) return;
    if (d.mode === 'area') { const q = this.pt(e), a = (st.area || []).concat([[q.x, q.y]]); if (a.length < 2 || Math.hypot(a[a.length - 1][0] - a[0][0], a[a.length - 1][1] - a[0][1]) < st.doc.W / 200) this.setState({ area: null }); else this.setState({ area: a, sel: { kind: 'area', id: 'area' }, tool: 'pick' }); return; }
    if (d.mode === 'frame' && d.moved) { const f = this.slots().find((x) => x.id === st.frame); this.commit(st.doc, 'Frame moved: ' + (f ? f.page + ' \u203a ' + f.sec + ' ' + f.dev : st.ratio), 'now'); return; }
    if (d.mode === 'scale' && d.moved) { this.commit(st.doc, this.L(d.id).name + ' resized', 'now', '', { offer: { id: d.id } }); return; }
    if (d.mode === 'move' && d.moved) {
      const doc = clone(st.doc), l = this.L(d.id, doc); let label = l.name + ' moved';
      if (d.id === 'man' && doc.id === 'hero' && l.v === 'base' && Math.hypot(l.dx - SNAP.dx, l.dy - SNAP.dy) < 420) { l.dx = SNAP.dx; l.dy = SNAP.dy; label = 'Man moved to the right end of the sofa'; }
      this.commit(doc, label, 'now', '', { ghost: false, offer: { id: d.id } });
    }
  };
  zoneDown = (e) => { if (e.target === e.currentTarget && !this.state.busy) this.letGo(); };
  leave = () => { if (!this.drag && this.state.hover) this.setState({ hover: null }); };
  grip = (gx, gy) => (e) => {
    e.stopPropagation(); const st = this.state, l = this.L(st.sel.id), b = this.box(l), pic = e.currentTarget.parentNode.parentNode;
    try { pic.setPointerCapture(e.pointerId); } catch (x) {}
    const ax = b.x + (1 - gx) * b.w, ay = b.y + (1 - gy) * b.h, p = this.pt(e, pic);
    this.drag = { mode: 'scale', id: l.id, ax, ay, fx: 1 - gx, fy: 1 - gy, s: l.s, d0: Math.max(40, Math.hypot(p.x - ax, p.y - ay)), moved: false };
  };
  scaleTo(p) { const d = this.drag, doc = clone(this.state.doc), l = this.L(d.id, doc); const s = clamp(d.s * Math.hypot(p.x - d.ax, p.y - d.ay) / d.d0, 0.15, 5); l.s = s; l.dx = d.ax - d.fx * l.w0 * s - l.x0; l.dy = d.ay - d.fy * l.h0 * s - l.y0; d.moved = true; this.setState({ doc, hover: null }); }
  wheel = (e) => { if (this.state.view === 'depth') return; const z = clamp(this.state.zoom * (e.deltaY < 0 ? 1.12 : 0.89), 1, 8); this.setState(z === 1 ? { zoom: 1, px: 0, py: 0 } : { zoom: z }); };
  zoomTo = (z) => () => this.setState(z <= 1 ? { zoom: 1, px: 0, py: 0 } : { zoom: z });
  zoomBy = (f) => () => { const z = clamp(this.state.zoom * f, 1, 8); this.setState(z === 1 ? { zoom: 1, px: 0, py: 0 } : { zoom: z }); };
  tilt = (e) => { if (this.state.view !== 'depth') return; const r = e.currentTarget.getBoundingClientRect(); this.setState({ tx: ((e.clientX - r.left) / r.width - 0.5) * 2, ty: ((e.clientY - r.top) / r.height - 0.5) * 2 }); };
  setLightAt(p) { const d = this.state.doc; this.setState({ light: Object.assign({}, this.state.light, { name: 'Your own', x: Math.round(clamp(p.x / d.W * 100, 0, 100)), y: Math.round(clamp(p.y / d.H * 100, 0, 100)) }) }); }

  // ── changes Nano Banana makes: collected, then run together ──
  add(verb, label, more, tid) { const t = tid || this.target().tid; const q = this.state.queue.filter((x) => !(x.verb === verb && x.tid === t && verb !== 'words')); q.push(Object.assign({ id: this.uid++, verb, tid: t, label }, more || {})); this.setState({ queue: q, offer: verb === 'fit' ? null : this.state.offer }); }
  drop = (id) => () => this.setState({ queue: this.state.queue.filter((x) => x.id !== id) });
  clearQueue = () => this.setState({ queue: [] });
  typed = (e) => this.setState({ prompt: e.target.value, review: null });
  keyStop = (fn) => (e) => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); fn(); } };
  addWords = () => {
    const st = this.state, s = st.prompt.trim(), t = this.target(); if (!s) { if (st.queue.length) this.apply(); return; }
    const refs = st.refs.length ? ' \u00b7 ' + st.refs.length + (st.refs.length > 1 ? ' pictures' : ' picture') + ' to go by' : '';
    if (st.doc.id === 'new') this.add('make', 'New picture: ' + s + refs, { text: s }, 'all'); else this.add('words', (t.kind === 'all' ? '' : t.label + ': ') + s + refs, { text: s });
    this.setState({ prompt: '', review: null });
  };
  hint(t) { return t.tid === 'falcon' && t.layer && t.layer.v === 'base' ? 'spreads its wings wide, about to take off' : ''; }
  useHint = () => { const h = this.hint(this.target()); if (h) this.setState({ prompt: h }); };
  act = (id) => () => {
    const st = this.state, t = this.target(), l = t.layer;
    if (id === 'remove') {
      if (t.kind === 'layer' && l.lifted) { this.edit((doc) => { this.L(t.tid, doc).hidden = true; }, 'Removed: ' + t.label, { sel: null, panel: null }); return; }
      this.add('remove', 'Remove ' + t.label); return;
    }
    if (id === 'lift') { this.add('lift', 'Lift ' + t.label); return; }
    if (id === 'fit') { this.add('fit', 'Fit in ' + t.label); return; }
    if (id === 'split') { this.add('split', 'Split ' + t.label + ' into its parts'); return; }
    if (id === 'vector') { this.add('vector', t.label + ' into shapes'); return; }
    if (id === 'cut') { this.add('cut', 'Cut out ' + t.label + ': clear background'); return; }
    this.setState({ panel: st.panel === id ? null : id });
  };
  swatch = (name, hex) => () => { const t = this.target(); this.add('colour', t.label + ': ' + name.toLowerCase(), { hex, colour: name }); this.setState({ panel: null }); };
  hexTyped = (e) => this.setState({ hex: e.target.value });
  hexAdd = () => { const t = this.target(); this.add('colour', t.label + ': ' + this.state.hex, { hex: this.state.hex, colour: '' }); this.setState({ panel: null }); };
  lightPreset = (a) => () => this.setState({ light: { name: a[0], x: a[1], y: a[2], k: a[3], p: a[4], c: a[5] } });
  lightSet = (k) => (e) => this.setState({ light: Object.assign({}, this.state.light, { name: 'Your own', [k]: +e.target.value }) });
  lightAdd = () => { const n = this.state.light.name; this.add('light', 'Light: ' + n.toLowerCase(), { light: n }, 'all'); this.setState({ tool: 'pick' }); };
  shotAdd = (s) => () => this.add('camera', 'Camera: ' + s, { shot: s }, 'all');
  shotWords = () => { const s = this.state.prompt.trim(); if (!s) { this.say('Say from where in the words field, for example \u201cover the man\u2019s shoulder\u201d, then press this again.'); return; } this.add('camera', 'Camera: ' + s, { shot: s }, 'all'); this.setState({ prompt: '' }); };
  offerFit = () => { const o = this.state.offer; if (!o) return; const l = this.L(o.id); if (!l) return; this.add('fit', 'Fit in ' + l.name, null, o.id); };

  run(q, doc) {
    const no = { ok: false, note: 'not run here' }, id = q.tid.split('.')[0], l = this.L(id, doc);
    if (q.verb === 'step') { doc.room = q.room; return { ok: true, label: q.done, note: q.secs + ' s' }; }
    if (q.verb === 'lift' || q.verb === 'remove' || q.verb === 'cut') {
      if (id === 'dallah' && doc.id === 'hero' && !l && doc.light === 'day') { const g = D.product.heroDallah; doc.layers.splice(1, 0, mkLayer({ id: 'dallah', name: 'Dallah', src: D.product.cut, x0: g[0], y0: g[1], w0: g[2], h0: g[3], hidden: q.verb === 'remove', z: 30, mask: 'hDallah' })); return { ok: true, label: (q.verb === 'remove' ? 'Removed: ' : 'Lifted: ') + 'Dallah', note: D.product.secs.cut + ' s' }; }
      if (l && !l.lifted && (id === 'falcon' || id === 'blackcat')) { l.lifted = true; if (q.verb === 'remove') l.hidden = true; return { ok: true, label: (q.verb === 'remove' ? 'Removed: ' : 'Lifted: ') + l.name, note: id === 'falcon' ? '45 s' : '98 s' }; }
      return no;
    }
    if (q.verb === 'words') { if (id === 'falcon' && /wing/i.test(q.text) && l.v === 'base') { const g = D.geo['falcon.wings']; l.lifted = true; l.v = 'wings'; l.x0 = g[0]; l.y0 = g[1]; l.w0 = g[2]; l.h0 = g[3]; l.mask = 'wings'; return { ok: true, label: 'Falcon: ' + q.text, note: '38 s' }; } return no; }
    if (q.verb === 'colour') { if (q.tid === 'camel.blanket' && q.colour === 'Deep blue with gold' && l.v === 'base') { const g = D.geo['camel.blue2']; l.v = 'blue2'; l.y0 = g[1]; l.h0 = g[3]; return { ok: true, label: 'Camel \u203a Blanket: deep blue with gold', note: '18 Dec' }; } return no; }
    if (q.verb === 'fit') {
      if (id === 'dallah' && doc.id === 'product' && l && l.v === 'base' && l.dx === 0 && l.dy === 0 && l.s === 1) { const g = D.product.fit; l.v = 'fitted'; l.x0 = g[0]; l.y0 = g[1]; l.w0 = g[2]; l.h0 = g[3]; l.mask = 'pFit'; return { ok: true, label: 'Fitted in: Dallah', note: D.product.secs.fit + ' s' }; }
      if (id === 'man' && doc.id === 'hero' && l.v === 'base' && l.dx === SNAP.dx && l.dy === SNAP.dy && l.s === 1) { const g = D.geo['man.fitted']; l.v = 'fitted'; l.x0 = g[0]; l.y0 = g[1]; l.w0 = g[2]; l.h0 = g[3]; l.dx = 0; l.dy = 0; l.mask = 'manFitted'; return { ok: true, label: 'Fitted in: Man', note: '18 Dec' }; }
      return no;
    }
    if (q.verb === 'light') { if (q.light === 'Blue hour' && doc.id === 'hero' && !doc.layers.some((x) => x.id === 'dallah')) { doc.light = 'blue'; const kept = doc.layers.filter((x) => !x.isBg && !x.hidden && x.locked).map((x) => x.name), miss = doc.layers.filter((x) => !x.isBg && !x.hidden && !x.locked && (x.v !== 'base' || x.added)).map((x) => x.name); return { ok: true, label: 'Light: blue hour', note: '46 s', kept, miss }; } return no; }
    if (q.verb === 'camera') { if (q.shot === 'back' && doc.id === 'hero') { doc.shot = 'back'; return { ok: true, label: 'Camera: back', note: '63 s' }; } return no; }
    return no;
  }
  apply = () => {
    const st = this.state, queue = st.queue.slice(); if (!queue.length || st.busy) return;
    let i = 0, missed = 0, kept = [], miss2 = [];
    const next = () => {
      if (i >= queue.length) {
        this.setState({ busy: null, queue: [], sel: this.state.doc.shot ? null : this.state.sel });
        if (missed) this.say(missed === queue.length ? 'No real result is on file for ' + (missed > 1 ? 'these changes' : 'this change') + ', so the picture stays as it was. The history marks the step as not run.' : missed + ' of ' + queue.length + ' changes have no real result on file here; the history marks them.');
        else if (kept.length || miss2.length) this.say((kept.length ? 'Locked, so not sent: ' + kept.join(', ') + '. ' : '') + (miss2.length ? 'Still in daylight, because this combination was not run: ' + miss2.join(', ') + '.' : ''));
        return;
      }
      const q = queue[i];
      if (q.verb === 'stage') { this.setState({ busy: { label: q.label, n: i + 1, of: queue.length, box: null } }); this.bt = setTimeout(() => { const s2 = this.state; this.saved[s2.doc.id] = { doc: s2.doc, hist: s2.hist, hi: s2.hi }; const d0 = productDoc(null), d1 = productDoc('base'); this.setState({ doc: d1, hist: [{ label: 'New stage: concrete pedestal, soft light from front right', mark: 'nb', note: D.product.secs.stage + ' s', snap: d0 }, { label: 'Added: Dallah, its own pixels', mark: 'now', note: '', snap: clone(d1) }], hi: 1, sel: null, hover: null, offer: null, area: null, tool: 'pick', frame: null, zoom: 1, px: 0, py: 0, view: 'flat' }); i++; next(); }, 1500); return; }
      this.setState({ busy: { label: q.label, n: i + 1, of: queue.length, box: this.targetBox(q.tid) } });
      this.bt = setTimeout(() => { const doc = clone(this.state.doc), r = this.run(q, doc); if (!r.ok) missed++; if (r.kept) { kept = r.kept; miss2 = r.miss || []; } this.commit(r.ok ? doc : this.state.doc, r.label || q.label, r.ok ? 'nb' : 'no', r.note); i++; next(); }, 1500);
    };
    this.setState({ panel: null, hover: null, offer: null }); next();
  };
