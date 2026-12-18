
  // ── at once: layers ──
  eye = (id) => (e) => { e.stopPropagation(); this.edit((doc) => { const l = this.L(id, doc); l.hidden = !l.hidden; this._n = (l.hidden ? 'Hidden: ' : 'Shown: ') + l.name; }, this.L(id).hidden ? 'Shown: ' + this.L(id).name : 'Hidden: ' + this.L(id).name); };
  lock = (id) => (e) => { e.stopPropagation(); const was = this.L(id).locked; this.edit((doc) => { this.L(id, doc).locked = !was; }, (was ? 'Unlocked: ' : 'Locked: ') + this.L(id).name); };
  pickRow = (sel) => () => this.setState({ sel, hover: null, area: null, tool: 'pick', panel: null });
  overRow = (h) => () => { if (!this.same(h, this.state.hover)) this.setState({ hover: h }); };
  liftRow = (id) => (e) => { e.stopPropagation(); const t = this.thing(id), l = this.L(id); this.add('lift', 'Lift ' + (l ? l.name : t[1]), null, id); this.setState({ sel: l ? { kind: 'layer', id } : { kind: 'thing', id } }); };
  letGo = () => this.setState({ sel: null, area: null, offer: null, hover: null, panel: null });
  layerSet = (k, f) => (e) => { const t = this.target(); if (t.kind !== 'layer') return; const v = f ? f(e.target.value) : e.target.value; const doc = clone(this.state.doc); this.L(t.tid, doc)[k] = v; this.lv = k; this.setState({ doc }); };
  layerEnd = () => { if (!this.lv) return; const k = this.lv; this.lv = null; this.commit(this.state.doc, this.target().label + ': ' + (k === 'op' ? 'opacity' : k === 'rot' ? 'turned' : k === 's' ? 'scale' : k), 'now'); };
  layerDo = (what) => () => {
    const t = this.target(), st = this.state; if (t.kind !== 'layer' || t.layer.isBg) { this.say('Pick a layer first.'); return; }
    const id = t.tid, name = t.label;
    if (what === 'flipX' || what === 'flipY') return this.edit((doc) => { const l = this.L(id, doc); l[what === 'flipX' ? 'fx' : 'fy'] = !l[what === 'flipX' ? 'fx' : 'fy']; }, name + ' mirrored ' + (what === 'flipX' ? 'left to right' : 'top to bottom'));
    if (what === 'front' || what === 'back') return this.edit((doc) => { const i = doc.layers.findIndex((l) => l.id === id), l = doc.layers.splice(i, 1)[0]; if (what === 'front') { const j = doc.layers.findIndex((x) => x.id === 'logo'); doc.layers.splice(j < 0 ? doc.layers.length : j, 0, l); } else doc.layers.splice(1, 0, l); }, name + (what === 'front' ? ' to the front' : ' to the back'));
    if (what === 'dup') return this.edit((doc) => { const i = doc.layers.findIndex((l) => l.id === id), c = clone(doc.layers[i]); c.id = id + '-' + this.uid++; c.name = name + ' copy'; c.dx += 160; c.dy += 120; c.src = this.srcOf(doc.layers[i], doc); c.group = undefined; doc.layers.splice(i + 1, 0, c); this._sel = c.id; }, 'Duplicated: ' + name);
    if (what === 'delete') return this.edit((doc) => { doc.layers = doc.layers.filter((l) => l.id !== id); }, 'Deleted: ' + name, { sel: null });
    if (what === 'reset') return this.edit((doc) => { const l = this.L(id, doc); l.dx = 0; l.dy = 0; l.s = 1; l.rot = 0; l.fx = false; l.fy = false; }, name + ' back in its place');
    if (what === 'lib') return this.say('In Oskar, ' + name + ' goes into the library as its own picture with a clear background.');
    if (what === 'group') return this.say('Group (\u2318G) puts the picked layers into one folder, like \u201cSofa he sits on\u201d. Merge makes them one layer.');
  };
  blendSet = (e) => { const t = this.target(); if (t.kind !== 'layer') return; const v = e.target.value; this.edit((doc) => { this.L(t.tid, doc).blend = v; }, t.label + ': ' + v.toLowerCase()); };

  // ── at once: develop (Camera Raw's own controls) ──
  devOwner(doc) { const t = this.target(); return t.kind === 'layer' && t.layer.lifted ? this.L(t.tid, doc) : doc; }
  devOf() { return this.devOwner(this.state.doc).dev || {}; }
  devSet = (k) => (e) => { const doc = clone(this.state.doc), o = this.devOwner(doc); o.dev = Object.assign({}, o.dev || {}, { [k]: +e.target.value }); this.dv = true; this.setState({ doc }); };
  devEnd = () => { if (!this.dv) return; this.dv = false; this.commit(this.state.doc, 'Develop: ' + this.target().label, 'now'); };
  devZero = (k) => () => this.edit((doc) => { const o = this.devOwner(doc); if (o.dev) { delete o.dev[k]; } }, 'Develop: ' + this.target().label);
  mixSet = (band) => (e) => { const doc = clone(this.state.doc), o = this.devOwner(doc), key = 'mix_' + this.state.mixTab + '_' + band; o.dev = Object.assign({}, o.dev || {}, { [key]: +e.target.value }); this.dv = true; this.setState({ doc }); };
  wheelSet = (key, f) => (e) => { const doc = clone(this.state.doc), o = this.devOwner(doc), w = Object.assign({ hue: 0, sat: 0, lum: 0 }, (o.dev || {})[key] || {}); w[f] = +e.target.value; o.dev = Object.assign({}, o.dev || {}, { [key]: w }); this.dv = true; this.setState({ doc }); };
  look = (vals, name) => () => this.edit((doc) => { this.devOwner(doc).dev = clone(vals); }, 'Look: ' + name + ' \u00b7 ' + this.target().label);
  devReset = (sec) => () => this.edit((doc) => { const o = this.devOwner(doc); if (!o.dev) return false; if (!sec) { o.dev = null; return; } const keys = sec === 'mixer' ? Object.keys(o.dev).filter((k) => k.indexOf('mix_') === 0) : sec === 'grading' ? WHEELS.map((w) => w[0]).concat(['gradeBlending', 'gradeBalance']) : CR[sec][1].map((r) => r[0]); keys.forEach((k) => delete o.dev[k]); }, 'Develop reset: ' + (sec ? CR[sec][0] : 'all') + ' \u00b7 ' + this.target().label);
  auto = () => {
    const h = D.hist, lum = h.r.map((v, i) => v * 0.3 + h.g[i] * 0.59 + h.b[i] * 0.11), tot = lum.reduce((a, b) => a + b, 0); let acc = 0, lo = 0, hi = 63, med = 32;
    for (let i = 0; i < 64; i++) { acc += lum[i]; if (acc < tot * 0.005) lo = i; if (acc < tot * 0.5) med = i; if (acc < tot * 0.995) hi = i; }
    const vals = { exposure: Math.round((0.46 - med / 64) * 2.2 * 20) / 20, contrast: 8, highlights: -Math.round(Math.max(0, hi - 54) * 3), shadows: Math.round(Math.max(0, 14 - lo) * 2 + 10), whites: Math.round((60 - hi) * 2.5), blacks: -Math.round(lo * 4) };
    this.edit((doc) => { const o = this.devOwner(doc); o.dev = Object.assign({}, o.dev || {}, vals); }, 'Develop: Auto \u00b7 ' + this.target().label);
  };
  hueRGB(h) { const f = (n) => { const k = (n + (((h % 360) + 360) % 360) / 60) % 6; return 1 - Math.max(0, Math.min(k, 4 - k, 1)); }; return [f(5), f(3), f(1)]; }
  curveFn(s, ch) {
    const g = (k) => (s[k] !== undefined ? s[k] : 0);
    const ex = Math.pow(2, g('exposure') * 0.9), c = g('contrast') / 100, hi = (g('highlights') + g('curveHighlights')) / 100, li = g('curveLights') / 100, da = g('curveDarks') / 100, sh = (g('shadows') + g('curveShadows')) / 100;
    const dh = g('dehaze') / 100, wp = 1 - g('whites') / 100 * 0.14, bp = -g('blacks') / 100 * 0.1 + dh * 0.05, cl = (g('clarity') * 0.5 + g('texture') * 0.2) / 100, t = g('temperature') / 100, ti = g('tint') / 100, st = g('shadowTint') / 100;
    const gain = ch === 'r' ? 1 + 0.16 * t + 0.05 * ti : ch === 'b' ? 1 - 0.16 * t + 0.05 * ti : 1 - 0.1 * ti;
    const pc = (g('pointRGB') + g(ch === 'r' ? 'pointRed' : ch === 'g' ? 'pointGreen' : 'pointBlue')) / 100, bal = g('gradeBalance') / 100;
    const ws = WHEELS.map((w) => { const v = s[w[0]]; if (!v || (!v.sat && !v.lum)) return null; const rgb = this.hueRGB(v.hue || 0), k = ch === 'r' ? rgb[0] : ch === 'g' ? rgb[1] : rgb[2], m = (rgb[0] + rgb[1] + rgb[2]) / 3; return [w[0], (k - m) * (v.sat || 0) / 100 * 0.55 + (v.lum || 0) / 100 * 0.22]; }).filter(Boolean);
    return (x) => {
      let y = x * ex; y = (y - bp) / Math.max(0.2, wp - bp); y = 0.5 + (y - 0.5) * (1 + c * 0.55 + cl * 0.28);
      const xs = clamp(x, 0, 1);
      y += sh * 0.22 * (1 - xs) * (1 - xs) * Math.min(1, xs * 6) + hi * 0.22 * xs * xs * Math.min(1, (1 - xs) * 6) + da * 0.16 * Math.exp(-Math.pow((xs - 0.3) / 0.18, 2)) + li * 0.16 * Math.exp(-Math.pow((xs - 0.7) / 0.18, 2));
      if (pc) y = Math.pow(clamp(y, 0, 1), Math.pow(2, -pc));
      for (const w of ws) { const sp = 0.5 + bal * 0.25; y += w[1] * (w[0] === 'gradeShadows' ? Math.pow(1 - xs, 2) : w[0] === 'gradeHighlights' ? xs * xs : w[0] === 'gradeMidtones' ? 4 * xs * (1 - xs) * (xs < sp ? 1 : 0.9) : 1); }
      if (st) y += (ch === 'g' ? -1 : 0.5) * st * 0.08 * (1 - xs) * (1 - xs);
      return clamp(y * gain, 0, 1);
    };
  }
  table(s, ch) { const f = this.curveFn(s, ch), o = []; for (let i = 0; i <= 16; i++) o.push(f(i / 16).toFixed(3)); return o.join(' '); }
  satOf(s) { const g = (k) => (s[k] || 0); return Math.max(0, (1 + g('saturation') / 100) * (1 + g('vibrance') / 100 * 0.55) * (1 + g('dehaze') / 100 * 0.2) * (1 + (g('calRedSat') + g('calGreenSat') + g('calBlueSat')) / 300 * 0.5)); }
  mergeDev(l, doc) { const a = l.locked ? null : doc.dev, b = l.dev; if (!a && !b) return null; if (!a) return b; if (!b) return a; const o = Object.assign({}, a); Object.keys(b).forEach((k) => { o[k] = typeof b[k] === 'number' && typeof a[k] === 'number' ? a[k] + b[k] : b[k]; }); return o; }
  edited(s, sec) { if (!s) return false; if (sec === 'mixer') return Object.keys(s).some((k) => k.indexOf('mix_') === 0 && s[k]); if (sec === 'grading') return WHEELS.some((w) => s[w[0]] && (s[w[0]].sat || s[w[0]].lum)) || !!s.gradeBalance; return CR[sec][1].some((r) => s[r[0]] !== undefined && s[r[0]] !== (CR_DEF[r[0]] || 0)); }

  // ── frames, turning, where it goes ──
  slots() { return SLOTS[this.state.doc.id] || []; }
  frameOf(id, doc) {
    let rw, rh; const sl = (SLOTS[doc.id] || []).find((x) => x.id === id);
    if (sl) { rw = sl.rw; rh = sl.rh; } else { const r = RATIOS.find((x) => x[0] === id); if (!r || !r[1]) return { x: 0, y: 0, w: doc.W, h: doc.H }; rw = r[1]; rh = r[2]; }
    const tall = rw / rh < doc.W / doc.H, w = tall ? doc.H * rw / rh : doc.W, h = tall ? doc.H : doc.W * rh / rw, off = doc.fx[id] !== undefined ? doc.fx[id] : tall ? (doc.W - w) / 2 : (doc.H - h) / 2;
    return tall ? { x: clamp(off, 0, doc.W - w), y: 0, w, h, tall } : { x: 0, y: clamp(off, 0, doc.H - h), w, h, tall };
  }
  pickFrame = (id) => () => { const st = this.state, on = st.frame === id && st.tool === 'frame'; this.setState({ frame: on ? null : id, tool: on ? 'pick' : 'frame', sel: null, hover: null, panel: null }); };
  setTool = (t) => () => { const st = this.state; if (st.doc.id === 'new' && t !== 'pick') { this.say('Make the picture first: say what it shows in the bar below.'); return; } this.setState({ tool: t, frame: t === 'frame' ? (st.frame || (this.slots()[1] || this.slots()[0] || {}).id || '16:9') : null, hover: null, panel: null, sel: t === 'pick' ? st.sel : null, view: 'flat' }); };
  docDo = (what) => () => {
    const st = this.state;
    if (what === 'cw' || what === 'ccw' || what === '180') return this.edit((doc) => { doc.turn = (doc.turn + (what === 'cw' ? 90 : what === 'ccw' ? 270 : 180)) % 360; }, 'Turned ' + (what === '180' ? '180\u00b0' : what === 'cw' ? '90\u00b0 clockwise' : '90\u00b0 counter-clockwise'), { sel: null });
    if (what === 'flipX' || what === 'flipY') return this.edit((doc) => { doc[what] = !doc[what]; }, 'Mirrored ' + (what === 'flipX' ? 'left to right' : 'top to bottom'), { sel: null });
    if (what === 'extend') return this.add('extend', 'Go on beyond the frame: ' + (st.frame || st.ratio), null, 'all');
    if (what === 'scan') return this.say('Scan is for a photographed page, print or menu: drag the four corners onto its corners and it comes back flat. This picture has no page in it.');
    if (what === 'assign') return this.say('In Oskar this opens the pages of the site: pick the page, then the place on it. The frame for that place appears here.');
  };
  straightenSet = (e) => { const doc = clone(this.state.doc); doc.straighten = +e.target.value; this.sv = true; this.setState({ doc }); };
  straightenEnd = () => { if (!this.sv) return; this.sv = false; this.commit(this.state.doc, 'Straightened ' + this.state.doc.straighten + '\u00b0', 'now'); };
  toggleDepth = () => { const on = this.state.view !== 'depth'; this.setState({ view: on ? 'depth' : 'flat', tx: 0.3, ty: -0.2, sel: null, hover: null, zoom: 1, px: 0, py: 0, panel: null, tool: 'pick', frame: null }); };
  setv = (k) => (e) => this.setState({ [k]: +e.target.value });
  origDown = () => this.setState({ orig: true });
  origUp = () => { if (this.state.orig) this.setState({ orig: false }); };
  flip = (k) => () => this.setState({ [k]: !this.state[k] });
  toggleOpen = (k) => () => this.setState({ open: Object.assign({}, this.state.open, { [k]: !this.state.open[k] }) });
  toggleDev = (k) => () => this.setState({ devOpen: Object.assign({}, this.state.devOpen, { [k]: !this.state.devOpen[k] }) });
  pick1 = (k, v) => () => this.setState({ [k]: v });
  setIn = (obj, k, v) => () => this.setState({ [obj]: Object.assign({}, this.state[obj], { [k]: v }) });
  setInE = (obj, k, num) => (e) => this.setState({ [obj]: Object.assign({}, this.state[obj], { [k]: num ? +e.target.value : e.target.value }) });
  tagDoc = (tag) => () => this.edit((doc) => { const i = doc.tags.indexOf(tag); if (i >= 0) doc.tags.splice(i, 1); else doc.tags.push(tag); }, 'Status: ' + tag);
  outPick = (k) => () => { const o = clone(this.state.out); o.picks[k] = !o.picks[k]; this.setState({ out: o }); };
  write = () => { const n = Object.values(this.state.out.picks).filter(Boolean).length; this.say('In Oskar this writes ' + n + ' deliverables into the library and puts each frame into its place on the page. Nothing is written from this prototype.'); };
  descCopy = () => this.setState({ prompt: (this.state.prompt ? this.state.prompt + ' ' : '') + this.state.doc.desc });

  // ── review by the rules CD works by (agents/CD-PROMPTING.md, How to write a change) ──
  reviewNow = () => {
    const s = (this.state.prompt || '').trim(); if (!s) { this.say('Type a change first; Review reads it against the rules CD writes by.'); return; }
    const out = [];
    if (/\b(no|not|without|never|don[\u2019']t)\b/i.test(s)) out.push(['Name nothing you do not want to see: \u201cno house\u201d draws a house.', 'no']);
    if (/\b\d+\s?(px|cm|mm|%|percent|meters?|m)\b/i.test(s)) out.push(['Tie a size to something in the picture (\u201cas tall as the lamp\u201d), never to a number.', 'no']);
    if ((s.match(/[.;]/g) || []).length > 1 || /\band\b.*\band\b/i.test(s)) out.push(['One small change per step. Split this into several changes; they still run together.', 'no']);
    if (/\b(keep|stays?|same|exactly|unchanged)\b/i.test(s)) out.push(['No need to say what stays: what is locked, and everything outside what you picked, is not sent.', 'tip']);
    if (s.split(/\s+/).length > 45) out.push(['Take out every word that does nothing.', 'no']);
    if (!out.length) out.push(['Reads well: it says first what it is about, then only that.', 'ok']);
    this.setState({ review: out });
  };

  // ── library ──
  openDoc = (id) => () => {
    const st = this.state; if (st.busy) return; if (id === st.doc.id && st.desk === 'picture') return;
    this.saved[st.doc.id] = { doc: st.doc, hist: st.hist, hi: st.hi };
    let s = this.saved[id];
    if (!s) { if (id === 'room') { const d = roomDoc(); s = { doc: d, hist: [{ label: 'Original', mark: '', note: 'client photo', snap: clone(d) }], hi: 0 }; } else if (id === 'hero') s = { doc: heroDoc(), hist: heroHist(), hi: 2 }; else if (id === 'new') { const d = { id: 'new', name: 'new picture', W: 1600, H: 900, origin: 'made', light: 'day', shot: null, room: 0, dev: null, turn: 0, flipX: false, flipY: false, straighten: 0, layers: [], fx: {}, tags: [], desc: '' }; s = { doc: d, hist: [{ label: 'Empty frame', mark: '', note: '', snap: clone(d) }], hi: 0 }; } else return; }
    this.setState({ desk: 'picture', doc: s.doc, hist: s.hist, hi: s.hi, sel: null, hover: null, queue: [], offer: null, area: null, panel: null, view: 'flat', zoom: 1, px: 0, py: 0, tool: 'pick', frame: null, shelfTab: id === 'new' ? 'new' : 'pick', recipe: id === 'room' ? 'r:staging' : null, shelf: true });
  };
  libClick = (it) => () => {
    const st = this.state;
    if (st.desk === 'sheet') { const sh = clone(st.sheet), n = GRIDS[sh.grid].cells.length; sh.slots[sh.active] = it.id; sh.active = (sh.active + 1) % n; this.setState({ sheet: sh }); return; }
    if (st.desk === 'film') { const f = clone(st.film); if (!f.first) f.first = it.id; else if (!f.last && !f.loop) f.last = it.id; else if (f.ings.indexOf(it.id) < 0) f.ings.push(it.id); this.setState({ film: f }); return; }
    if (st.desk === 'brand') { this.setState({ brandRef: it.id }); return; }
    if (it.open) return this.openDoc(it.open)();
    if (it.id === 'product') return this.openDoc('product')();
    this.say(it.name + ' opens the same way. Two pictures are prepared with real layers and results: falcamel-hero and living-room.');
  };
  libAdd = (it) => (e) => {
    e.stopPropagation(); const st = this.state;
    if (st.desk !== 'picture' || st.doc.id !== 'hero' || st.doc.shot) { this.say('A library picture goes into the open picture as a new layer. Open falcamel-hero first.'); return; }
    const w = 1900, h = Math.round(w * it.h / it.w), id = 'add' + this.uid++, name = it.add || it.name.replace(/\.\w+$/, '');
    this.edit((doc) => { doc.layers.splice(doc.layers.length - 1, 0, mkLayer({ id, name, src: D.urls[it.src], x0: (doc.W - w) / 2, y0: (doc.H - h) / 2, w0: w, h0: h, z: 80, added: true })); }, 'Added: ' + name, { sel: { kind: 'layer', id }, offer: { id }, tool: 'pick', view: 'flat' });
  };
  libRef = (it) => (e) => { e.stopPropagation(); const r = this.state.refs.slice(), i = r.indexOf(it.id); if (i >= 0) r.splice(i, 1); else r.push(it.id); this.setState({ refs: r }); };
  libStar = (id) => (e) => { e.stopPropagation(); this.setState({ stars: Object.assign({}, this.state.stars, { [id]: !this.state.stars[id] }) }); };
  libFilter = (f) => () => this.setState({ libFilter: this.state.libFilter === f ? null : f });
  upload = () => this.say('Opens the file dialog. Photos, .psd and .psb come in; a Photoshop file opens as a layered picture.');

  // ── recipes ──
  pickRecipe = (id) => () => this.setState({ recipe: this.state.recipe === id ? null : id });
  planTick = (k) => () => this.setState({ plan: Object.assign({}, this.state.plan, { [k]: !this.state.plan[k] }) });
  recipeAdd = () => {
    const st = this.state, r = st.recipe, q = st.queue.slice(), push = (o) => q.push(Object.assign({ id: this.uid++ }, o));
    if (r === 'r:bluehour') push({ verb: 'light', tid: 'all', label: 'Light: blue hour', light: 'Blue hour' });
    else if (r === 'r:depth') ['falcon', 'blackcat'].forEach((id) => { const l = this.L(id); if (l && !l.lifted && !q.some((x) => x.verb === 'lift' && x.tid === id)) push({ verb: 'lift', tid: id, label: 'Lift ' + l.name }); });
    else if (r === 'r:product') { if (!this.L('dallah')) push({ verb: 'lift', tid: 'dallah', label: 'Lift Dallah' }); push({ verb: 'stage', tid: 'all', label: 'New stage: matte concrete pedestal, soft light from front right' }); push({ verb: 'fit', tid: 'dallah', label: 'Fit in Dallah' }); }
    else if (r === 'r:staging') { const order = ['clear', 'walls', 'light'], on = order.filter((k) => st.plan[k]), names = { clear: ['Clear away: person, coat, blanket, mugs, papers, cables', 'Home staging: cleared away', 30], walls: ['Walls: warm neutral', 'Home staging: walls repainted', 31], light: ['Curtains open, lamps on', 'Home staging: curtains open, lamps on', 55] }; const straight = on.every((k, i) => k === order[i]) && st.doc.room === 0; on.forEach((k, i) => push(straight ? { verb: 'step', tid: 'all', label: names[k][0], done: names[k][1], secs: names[k][2], room: i + 1 } : { verb: 'words', tid: 'all', label: names[k][0], text: k })); }
    else if (r) { const p = D.presets[+r.slice(2)]; if (p) push({ verb: 'words', tid: this.target().tid === 'all' || p[0] !== 'edit' ? 'all' : this.target().tid, label: 'Recipe: ' + p[2], text: 'recipe' }); }
    this.setState({ queue: q, sel: r && r.indexOf('r:') === 0 ? null : st.sel });
  };

  // ── sheet, film, brand ──
  sheetGrid = (g) => () => { const sh = clone(this.state.sheet); sh.grid = g; sh.active = 0; this.setState({ sheet: sh }); };
  sheetCell = (i) => () => { const sh = clone(this.state.sheet); sh.active = i; this.setState({ sheet: sh }); };
  sheetClear = () => { const sh = clone(this.state.sheet); sh.slots = []; sh.active = 0; this.setState({ sheet: sh }); };
  sheetWrite = () => this.say('In Oskar the sheet is put together at once from the pictures\u2019 own pixels, no model call, and lands in the library.');
  filmDrop = (k, i) => () => { const f = clone(this.state.film); if (k === 'ings') f.ings.splice(i, 1); else f[k] = null; this.setState({ film: f }); };
  filmPreset = (g, name) => () => { const f = clone(this.state.film); f.preset = name; f.mode = g === 'extend' ? 'extend' : g === 'edit' ? 'edit' : 'new'; f.prompt = name + ': '; this.setState({ film: f }); };
  filmGo = () => this.say('No film was made for this prototype: a film costs far more than a picture. Every control here is the one Video and Vid \u2192 Vid have today.');
  toFilm = () => { const f = clone(this.state.film); f.first = this.state.doc.id === 'hero' ? 'hero' : this.state.doc.id === 'room' ? 'room' : f.first; this.setState({ desk: 'film', film: f }); };
  brandGo = () => this.say('No brand deliverable was made for this prototype. In Oskar this runs the deliverable with the brand\u2019s fonts, colours and voice above.');
  brandColor = (i) => (e) => { const b = clone(this.state.brand); b.colors[i] = e.target.value; this.setState({ brand: b }); };

  // ── keys ──
  key = (e) => {
    const st = this.state, k = e.key, tg = e.target && e.target.tagName;
    if (tg === 'INPUT' || tg === 'TEXTAREA' || tg === 'SELECT') return;
    if ((e.metaKey || e.ctrlKey) && k.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) this.redo(); else this.undo(); return; }
    if ((e.metaKey || e.ctrlKey) && k.toLowerCase() === 'j') { e.preventDefault(); return this.layerDo('dup')(); }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tools = { v: 'pick', b: 'brush', e: 'erase', f: 'frame', l: 'light', c: 'camera' };
    if (tools[k.toLowerCase()] && st.desk === 'picture') return this.setTool(tools[k.toLowerCase()])();
    if (k === 'd' || k === 'D') return this.toggleDepth();
    if (k === 'o' || k === 'O') { if (!st.orig) this.setState({ orig: true }); return; }
    if (k === '.') return this.setState({ focus: !st.focus });
    if (k === '0') return this.zoomTo(1)();
    if (k === '+' || k === '=') return this.zoomBy(1.25)();
    if (k === '-') return this.zoomBy(0.8)();
    const t = this.target();
    if ((k === 'Delete' || k === 'Backspace') && t.kind !== 'all') { e.preventDefault(); return this.act('remove')(); }
    if (k.indexOf('Arrow') === 0 && t.kind === 'layer' && t.layer.lifted && !t.layer.locked) { e.preventDefault(); const n = e.shiftKey ? st.doc.W / 40 : st.doc.W / 400; this.edit((doc) => { const l = this.L(t.tid, doc); if (k === 'ArrowLeft') l.dx -= n; if (k === 'ArrowRight') l.dx += n; if (k === 'ArrowUp') l.dy -= n; if (k === 'ArrowDown') l.dy += n; }, t.label + ' nudged', { offer: { id: t.tid } }); }
  };
  keyUp = (e) => { if ((e.key === 'o' || e.key === 'O') && this.state.orig) this.setState({ orig: false }); };
