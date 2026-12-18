/* ============================================================================
   ol — Oskar's layers on a page (18 Dec 2026)
   ----------------------------------------------------------------------------
   What Nano Banana 3 gives (a picture split into layers, the same picture in
   another state) made to move and answer. Beside scroll-craft's engine, which
   has the scroll acts, film, cues and reveals and stays as published: inside a
   `data-sc-act` a scene takes that act's progress; on a page without
   scroll-craft it takes its own way through the window.

   Vanilla JS, no dependencies. `image_ops` › layers › web writes the markup of
   a frame, places included.

     <div class="ol-scene" data-ol-scene data-ol-push=".4" data-ol-follow="2">
       <div class="ol-frame" style="--ol-w:2496;--ol-h:1663">
         <img style="left:0%;top:0%;width:100%" data-ol-depth="0" src="…">
         <img style="left:61%;top:40%;width:22%" data-ol-depth=".5" src="…">
       </div>
     </div>

   The scene fills its parent (give the parent a size). Two pictures, one for
   wide and one for upright windows: two frames, class `ol-wide` / `ol-tall`.

   ON THE SCENE
     data-ol-push=".4"        the camera goes in while the page scrolls: near
                              layers grow and pass, the background stays.
                              Negative: it starts inside and pulls back.
     data-ol-travel="12"      layers rise by this % of the scene's height over
                              the scroll, the nearest most.
     data-ol-follow="2"       layers lean away from the cursor, % of the width.
     data-ol-hold="sommer"    press: the state opens from under the finger until
                              it fills the picture; let go: it closes.
     data-ol-lens="sommer"    moving over the picture looks into that state
                              through a round opening. With data-ol-hold on the
                              same scene: move looks in, press opens it all.
     data-ol-magnify="2.4"    a magnifier under the cursor.
     data-ol-lens-size=".3"   opening / magnifier, part of the shorter side.
     data-ol-peek="off"       no short first opening. (Default: once, when the
                              scene has come to rest, so nobody has to be told.)
     data-ol-fit="contain"    show the whole picture instead of filling.

   STATES — the same picture, one thing changed. Each is a set; the first is the
   picture at rest:
     <div class="ol-set" data-ol-state="winter"> img… </div>
     <div class="ol-set" data-ol-state="sommer"> img… </div>
     data-ol-at="0.35"        on a later set: it fades in over the scroll from
                              here (0…1 of the act) and stays; "0.35 0.5" says
                              where it is complete. A jar keeps its place while
                              what is in it changes.
     <button data-ol-show="sommer" data-ol-scene-is="#glas">
                              shows a state on click (colour variants).
     The scene carries `data-ol-now` = the state on top; `ol:state` is fired.

   ON A LAYER (an img, or any element in the frame)
     data-ol-depth="0…1"      0 is the background, 1 the nearest.
     data-ol-float="2 .6 14"  drifts by itself: % of width, % of height, seconds.
     data-ol-fly="0 .5 -30 -20 -12 .8"
                              from, to (scroll 0…1), x%, y%, degrees, scale: it
                              comes from there into its place. from > to: it
                              leaves its place (an exploded product). A seventh
                              number is its opacity out there (default 1).
     data-ol-hover            seen only while the cursor is on the scene (steam);
                              with a selector: while it is on that element.
     data-ol-particles="0 .5" the picture gathers from crumbs over the scroll.

   Keyboard: the scene takes the focus; Space/Enter hold, arrows move the lens.
   Reduced motion: nothing moves by itself, a hold cross-fades, the lens stays.
   ========================================================================== */
(function (global) {
  'use strict';
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var clamp = function (x, a, b) { return x < a ? a : x > b ? b : x; };
  var ease = function (x) { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
  var nums = function (s) { return (s || '').trim().split(/[\s,]+/).map(parseFloat).filter(function (n) { return !isNaN(n); }); };
  var list = function (n) { return Array.prototype.slice.call(n); };
  var num = function (el, a, d) { var v = parseFloat(el.getAttribute(a)); return isNaN(v) ? d : v; };

  function Scene(el) {
    var S = {
      el: el, act: el.closest('[data-sc-act]'), live: false, frames: [],
      push: num(el, 'data-ol-push', 0), travel: num(el, 'data-ol-travel', 0), follow: num(el, 'data-ol-follow', 0),
      hold: el.getAttribute('data-ol-hold'), lens: el.getAttribute('data-ol-lens'), zoom: num(el, 'data-ol-magnify', 0),
      size: num(el, 'data-ol-lens-size', 0.3),
      p: null, mx: 0, my: 0, tmx: 0, tmy: 0,          // scroll, cursor −1…1 (eased, target)
      x: 0, y: 0, tx: 0, ty: 0, over: false, down: false, held: 0, open: 0, loupe: 0, shown: null, showT: 0,
      hov: 0, peek: 0, touched: false, rest: 0, now: null, keys: false
    };
    S.frames = list(el.querySelectorAll('.ol-frame')).map(function (f) {
      var sets = list(f.querySelectorAll('.ol-set'));
      if (!sets.length) sets = [f];
      return {
        el: f, loupe: null,
        sets: sets.map(function (s, i) {
          var at = nums(s.getAttribute('data-ol-at'));
          return { el: s, i: i, name: s.getAttribute('data-ol-state') || String(i), at: at.length ? [at[0], at.length > 1 ? at[1] : at[0] + 0.1] : null, vis: i ? 0 : 1, layers: [] };
        })
      };
    });
    S.frames.forEach(function (F) {
      F.sets.forEach(function (s) {
        s.layers = list(s.el.querySelectorAll('img,[data-ol-depth],[data-ol-float],[data-ol-fly]')).filter(function (n) { return s.el === F.el || n.closest('.ol-set') === s.el; }).map(function (n) {
          var fl = nums(n.getAttribute('data-ol-float')), fy = nums(n.getAttribute('data-ol-fly'));
          return {
            el: n, depth: num(n, 'data-ol-depth', 0), phase: Math.random() * 6.28,
            float: fl.length ? { x: fl[0] || 0, y: fl[1] || 0, s: fl[2] || 12 } : null,
            fly: fy.length >= 4 ? { a: fy[0], b: fy[1], x: fy[2], y: fy[3], r: fy[4] || 0, s: fy.length > 5 ? fy[5] : 1, o: fy.length > 6 ? fy[6] : 1 } : null,
            hover: n.hasAttribute('data-ol-hover') ? { on: 0, sel: n.getAttribute('data-ol-hover'), t: 0 } : null,
            dust: n.tagName === 'IMG' && n.hasAttribute('data-ol-particles') ? { at: nums(n.getAttribute('data-ol-particles')), parts: null, cv: null } : null,
            box: null
          };
        });
      });
    });
    if (S.hold || S.lens || S.zoom) { if (!el.hasAttribute('tabindex')) el.tabIndex = 0; if (!el.hasAttribute('role')) el.setAttribute('role', 'group'); }
    return S;
  }

  // Places are read once per size, never while scrolling.
  function measure(S) {
    S.w = S.el.clientWidth; S.h = S.el.clientHeight;
    S.frames.forEach(function (F) {
      F.on = F.el.offsetWidth > 0;
      if (!F.on) return;
      F.x = F.el.offsetLeft; F.y = F.el.offsetTop; F.w = F.el.offsetWidth; F.h = F.el.offsetHeight;
      var cs = getComputedStyle(F.el);
      F.fx = (parseFloat(cs.getPropertyValue('--ol-fx')) || 0.5) * F.w; F.fy = (parseFloat(cs.getPropertyValue('--ol-fy')) || 0.5) * F.h;
      F.sets.forEach(function (s) {
        s.layers.forEach(function (L) {
          var n = L.el, w = n.offsetWidth, h = n.offsetHeight, x = n.offsetLeft, y = n.offsetTop, t = 0.006;
          L.box = w && h ? { x: x, y: y, w: w, h: h, cx: x + w / 2, cy: y + h / 2,
            l: x <= F.w * t, r: x + w >= F.w * (1 - t), t: y <= F.h * t, b: y + h >= F.h * (1 - t) } : null;
        });
      });
    });
    S.sized = S.frames.some(function (F) { return F.on && F.sets[0].layers.every(function (L) { return L.box || L.el.tagName !== 'IMG' || L.el.complete; }); });
  }

  function progress(S) {
    if (S.act) { var v = parseFloat(S.act.style.getPropertyValue('--sc-p')); if (!isNaN(v)) return v; }
    var r = S.el.getBoundingClientRect();
    return clamp((innerHeight - r.top) / (innerHeight + r.height), 0, 1);
  }

  // A layer that ends at the picture's edge never shows that edge: its way is cut where the edge would come into view.
  function edges(S, F, L, tx, ty, s) {
    var b = L.box, hw = b.w * s / 2, hh = b.h * s / 2, vx0 = -F.x, vy0 = -F.y, vx1 = vx0 + S.w, vy1 = vy0 + S.h;
    if (b.l) tx = Math.min(tx, vx0 - (b.cx - hw)); if (b.r) tx = Math.max(tx, vx1 - (b.cx + hw));
    if (b.t) ty = Math.min(ty, vy0 - (b.cy - hh)); if (b.b) ty = Math.max(ty, vy1 - (b.cy + hh));
    return [tx, ty];
  }

  function place(S, F, L, now) {
    var b = L.box; if (!b) return;
    var d = L.depth, tx = 0, ty = 0, s = 1, rot = 0, op = 1, moved = false;
    if (!reduce) {
      if (S.push && d) {
        var k = S.push > 0 ? S.p * S.push : (1 - S.p) * -S.push;
        s = 1 / Math.max(1 - k * d, 0.12);
        tx += (b.cx - F.fx) * (s - 1); ty += (b.cy - F.fy) * (s - 1); moved = true;
      }
      if (S.travel && d) { ty -= (S.p - 0.5) * S.travel / 100 * S.h * d; moved = true; }
      if (S.follow) { var f = S.follow / 100 * S.w * (d || 0.06); tx -= S.mx * f; ty -= S.my * f * 0.6; moved = true; }
      if (L.float) { var a = now / 1000 * 6.283 / L.float.s + L.phase; tx += Math.sin(a) * L.float.x / 100 * F.w; ty += Math.sin(a * 0.73 + 1) * L.float.y / 100 * F.h; moved = true; }
    }
    if (moved) { var c = edges(S, F, L, tx, ty, s); tx = c[0]; ty = c[1]; }
    if (L.fly) {
      var y = L.fly, t = 1 - ease((S.p - y.a) / ((y.b - y.a) || 0.001));   // 1 = out there, 0 = in its place
      if (reduce) op *= 1 - t;
      else { tx += t * y.x / 100 * F.w; ty += t * y.y / 100 * F.h; rot = t * y.r; s *= 1 + t * (y.s - 1); op *= 1 + t * (y.o - 1); }
    }
    if (L.hover) { op *= L.hover.on; }
    if (L.dust && !reduce) op *= dust(S, F, L);
    L.el.style.transform = 'translate3d(' + tx.toFixed(2) + 'px,' + ty.toFixed(2) + 'px,0)' + (rot ? ' rotate(' + rot.toFixed(2) + 'deg)' : '') + (s !== 1 ? ' scale(' + s.toFixed(4) + ')' : '');
    if (L.fly || L.hover || L.dust) L.el.style.opacity = op.toFixed(3);
  }

  // The picture in crumbs: each piece of it knows its place and comes from its own side. Answers the img's opacity.
  function dust(S, F, L) {
    var D = L.dust, n = L.el, b = L.box, a = D.at[0] || 0, z = D.at.length > 1 ? D.at[1] : a + 0.5;
    var t = clamp((S.p - a) / ((z - a) || 0.001), 0, 1);
    if (t >= 1 || !n.complete || !n.naturalWidth) { if (D.cv) D.cv.style.display = 'none'; return t >= 1 ? 1 : 0; }
    if (!D.cv) { D.cv = document.createElement('canvas'); D.cv.className = 'ol-dust'; D.cv.setAttribute('aria-hidden', 'true'); n.parentNode.insertBefore(D.cv, n.nextSibling); }
    if (!D.parts) {
      var cols = 64, step = n.naturalWidth / cols, rows = Math.ceil(n.naturalHeight / step), probe = document.createElement('canvas');
      probe.width = cols; probe.height = rows;
      var px = probe.getContext('2d', { willReadFrequently: true }); px.drawImage(n, 0, 0, cols, rows);
      var data = px.getImageData(0, 0, cols, rows).data; D.parts = []; D.step = step; D.cols = cols;
      for (var r = 0; r < rows; r++) for (var q = 0; q < cols; q++) {
        if (data[(r * cols + q) * 4 + 3] < 24) continue;
        var an = Math.random() * 6.283, far = 0.15 + Math.random() * 0.75;
        D.parts.push([q, r, Math.cos(an) * far, Math.sin(an) * far * 0.8, Math.random() * 0.45, Math.random() * 6.283]);
      }
    }
    var dpr = Math.min(devicePixelRatio || 1, 1.5), W = Math.round(F.w * dpr), H = Math.round(F.h * dpr);
    if (D.cv.width !== W || D.cv.height !== H) { D.cv.width = W; D.cv.height = H; }
    D.cv.style.display = '';
    var g = D.cv.getContext('2d'), u = b.w / D.cols * dpr; g.clearRect(0, 0, W, H);
    for (var i = 0; i < D.parts.length; i++) {
      var e = D.parts[i], k = 1 - ease((t - e[4]) / 0.55), m = u * (1.08 - 0.62 * k);
      var x = b.x * dpr + (e[0] + 0.5) * u + e[2] * k * W * 0.5 + Math.sin(e[5] + t * 5) * k * u * 3, y = b.y * dpr + (e[1] + 0.5) * u + e[3] * k * H * 0.5;
      g.globalAlpha = clamp(1.25 - k, 0.15, 1);
      g.drawImage(n, e[0] * D.step, e[1] * D.step, D.step, D.step, x - m / 2, y - m / 2, m, m);
    }
    return 0;
  }

  // Which state is seen, and how: the scroll, a click, a press or the lens.
  function states(S, F, dt) {
    var top = F.sets[0].name;
    F.sets.forEach(function (s) {
      if (!s.i) return;
      var op = 0, r = 0, cx = 0, cy = 0, whole = false;
      if (s.at) op = ease((S.p - s.at[0]) / ((s.at[1] - s.at[0]) || 0.001));
      s.click = clamp((s.click || 0) + (S.shown === s.name ? dt / 0.45 : -dt / 0.45), 0, 1);
      op = Math.max(op, ease(s.click));
      if (s.name === S.hold || s.name === S.lens) {
        cx = S.x - F.x; cy = S.y - F.y;
        var full = Math.hypot(Math.max(S.x, S.w - S.x), Math.max(S.y, S.h - S.y)) * 1.12, small = S.size * Math.min(S.w, S.h) / 2;
        if (s.name === S.lens) r = small * ease(S.open);
        if (s.name === S.hold) {
          if (reduce) op = Math.max(op, ease(S.held));
          else { r = Math.max(r, small * 0.8 * ease(S.peek), r + (full - r) * ease(S.held)); whole = S.held >= 1; }
        }
      }
      var css = s.el.style, vis = op > 0.002 || r > 0.5;
      css.visibility = vis ? 'visible' : 'hidden';
      if (vis) {
        if (op >= 0.998 || whole || r < 0.5) { css.webkitMaskImage = css.maskImage = 'none'; css.opacity = whole ? '1' : op.toFixed(3); }
        else {
          // the seen part is the round opening; where a fade is under way too, it wins once it is nearly there
          var m = 'radial-gradient(circle ' + r.toFixed(1) + 'px at ' + cx.toFixed(1) + 'px ' + cy.toFixed(1) + 'px,#000 88%,rgba(0,0,0,' + op.toFixed(3) + ') 100%)';
          css.webkitMaskImage = css.maskImage = m; css.opacity = '1';
        }
      }
      s.vis = Math.max(op, whole ? 1 : S.hold === s.name ? ease(S.held) : 0);
      if (s.vis > 0.5) top = s.name;
    });
    if (top !== S.now) {
      S.now = top; S.el.setAttribute('data-ol-now', top);
      S.el.dispatchEvent(new CustomEvent('ol:state', { bubbles: true, detail: { state: top } }));
    }
  }

  function loupe(S, F) {
    if (!S.zoom) return;
    if (S.loupe < 0.01) { if (F.loupe) F.loupe.el.style.opacity = '0'; return; }
    if (!F.loupe) {
      var box = document.createElement('div'), view = document.createElement('div'), copy = F.el.cloneNode(true);
      box.className = 'ol-loupe'; view.className = 'ol-loupe__view'; box.setAttribute('aria-hidden', 'true');
      list(copy.querySelectorAll('*')).concat(copy).forEach(function (n) { ['id', 'data-slot', 'data-usage', 'data-editable'].forEach(function (a) { n.removeAttribute(a); }); if (n.tagName === 'IMG') { n.alt = ''; n.loading = 'eager'; } });
      view.appendChild(copy); box.appendChild(view); S.el.appendChild(box);
      var from = list(F.el.querySelectorAll('img,.ol-set')), to = list(copy.querySelectorAll('img,.ol-set'));
      F.loupe = { el: box, view: view, copy: copy, pairs: from.map(function (n, i) { return [n, to[i]]; }) };
    }
    var d = Math.round(S.size * Math.min(S.w, S.h)), Z = S.zoom, G = F.loupe;
    G.el.style.width = G.el.style.height = d + 'px';
    G.el.style.opacity = ease(S.loupe).toFixed(3);
    G.el.style.transform = 'translate3d(' + (S.x - d / 2).toFixed(1) + 'px,' + (S.y - d / 2).toFixed(1) + 'px,0) scale(' + (0.7 + 0.3 * ease(S.loupe)).toFixed(3) + ')';
    G.copy.style.cssText = F.el.style.cssText + ';left:' + F.x + 'px;top:' + F.y + 'px;width:' + F.w + 'px;height:' + F.h + 'px';
    G.view.style.transform = 'translate(' + (d / 2 - S.x * Z).toFixed(1) + 'px,' + (d / 2 - S.y * Z).toFixed(1) + 'px) scale(' + Z + ')';
    G.pairs.forEach(function (p) { if (!p[1]) return; ['transform', 'opacity', 'visibility', 'maskImage', 'webkitMaskImage'].forEach(function (k) { p[1].style[k] = p[0].style[k]; }); });
  }

  function mount(root) {
    root = root || document;
    var scenes = list(root.querySelectorAll('[data-ol-scene]')).map(Scene);
    if (!scenes.length) return null;
    var dead = false, frame = 0, last = 0, off = [];
    var on = function (t, type, fn, o) { t.addEventListener(type, fn, o); off.push(function () { t.removeEventListener(type, fn, o); }); };

    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { var S = scenes.filter(function (s) { return s.el === e.target; })[0]; S.live = e.isIntersecting; S.el.classList.toggle('ol-live', S.live); if (S.live) wake(); });
    }, { rootMargin: '25% 0px' });
    var ro = new ResizeObserver(function (es) { es.forEach(function (e) { scenes.forEach(function (S) { if (S.el === e.target) { S.sized = false; } }); }); wake(); });

    scenes.forEach(function (S) {
      io.observe(S.el); ro.observe(S.el);
      list(S.el.querySelectorAll('img')).forEach(function (i) { if (!i.complete) on(i, 'load', function () { S.sized = false; wake(); }); });
      var at = function (e) { var r = S.el.getBoundingClientRect(); S.tx = e.clientX - r.left; S.ty = e.clientY - r.top; S.tmx = clamp(S.tx / r.width * 2 - 1, -1, 1); S.tmy = clamp(S.ty / r.height * 2 - 1, -1, 1); };
      var jump = function () { S.x = S.tx; S.y = S.ty; };
      on(S.el, 'pointerenter', function (e) { at(e); if (S.open < 0.05 && S.held < 0.02 && S.loupe < 0.05) jump(); S.over = e.pointerType !== 'touch'; wake(); });
      on(S.el, 'pointermove', function (e) { at(e); if (S.open < 0.02 && S.held < 0.02 && S.loupe < 0.02) jump(); if (e.pointerType !== 'touch') S.over = true; S.keys = false; wake(); });
      on(S.el, 'pointerleave', function () { S.over = false; S.tmx = S.tmy = 0; wake(); });
      if (!(S.hold || S.lens || S.zoom)) return;
      // A finger that rests opens; one that moves at once scrolls the page.
      var timer = 0, finger = false;
      var end = function () { clearTimeout(timer); S.down = false; if (finger) { S.over = false; finger = false; } wake(); };
      on(S.el, 'pointerdown', function (e) {
        if (e.button || e.target.closest('a,button,input,select,textarea,label')) return;
        at(e); S.touched = true;
        if (e.pointerType === 'touch') { timer = setTimeout(function () { finger = true; S.over = true; S.down = !!S.hold; jump(); wake(); }, 160); }
        else { if (S.held < 0.02 && S.open < 0.02) jump(); S.down = !!S.hold; }
        wake();
      });
      on(global, 'pointerup', end); on(global, 'pointercancel', function (e) { if (!finger) end(); }); on(global, 'blur', end);
      on(S.el, 'touchmove', function (e) { if (finger) { e.preventDefault(); at(e.touches[0]); wake(); } else clearTimeout(timer); }, { passive: false });
      on(S.el, 'touchend', end); on(S.el, 'touchcancel', end);
      on(S.el, 'contextmenu', function (e) { if (S.down || finger) e.preventDefault(); });
      on(S.el, 'dragstart', function (e) { e.preventDefault(); });
      on(S.el, 'keydown', function (e) {
        if (e.target !== S.el) return;
        var go = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
        if ((e.key === ' ' || e.key === 'Enter') && S.hold) { if (!S.down) { if (!S.keys && !S.over) { S.tx = S.x = S.w / 2; S.ty = S.y = S.h / 2; } S.down = S.touched = true; } }
        else if (go && (S.lens || S.zoom)) { if (!S.keys) { S.tx = S.x = S.w / 2; S.ty = S.y = S.h / 2; } S.keys = S.over = S.touched = true; S.tx = clamp(S.tx + go[0] * S.w * 0.05, 0, S.w); S.ty = clamp(S.ty + go[1] * S.h * 0.05, 0, S.h); }
        else return;
        e.preventDefault(); wake();
      });
      on(S.el, 'keyup', function (e) { if (e.key === ' ' || e.key === 'Enter') end(); });
      on(S.el, 'blur', function () { S.keys = false; S.over = false; end(); });
    });

    var buttons = list(root.querySelectorAll('[data-ol-show]'));
    var target = function (b) { var q = b.getAttribute('data-ol-scene-is'), el = q ? root.querySelector(q) : b.closest('[data-ol-scene]') || root.querySelector('[data-ol-scene]'); return scenes.filter(function (s) { return s.el === el; })[0]; };
    buttons.forEach(function (b) {
      on(b, 'click', function () {
        var S = target(b), want = b.getAttribute('data-ol-show'); if (!S) return;
        S.shown = want === S.frames[0].sets[0].name ? null : want;
        buttons.forEach(function (o) { if (target(o) === S) o.setAttribute('aria-pressed', String(o === b)); });
        wake();
      });
    });
    scenes.forEach(function (S) {
      S.frames.forEach(function (F) { F.sets.forEach(function (s) { s.layers.forEach(function (L) {
        if (!L.hover) return;
        var t = L.hover.sel ? root.querySelector(L.hover.sel) : S.el; if (!t) return;
        on(t, 'pointerenter', function () { L.hover.t = 1; wake(); }); on(t, 'pointerleave', function () { L.hover.t = 0; wake(); });
        if (matchMedia('(hover: none)').matches) L.hover.t = 1;
      }); }); });
    });

    function wake() { if (!frame && !dead) { last = performance.now(); frame = requestAnimationFrame(tick); } }
    function step(v, want, sec, dt) { return want ? Math.min(1, v + dt / sec) : Math.max(0, v - dt / sec); }
    function tick(now) {
      frame = 0; if (dead) return;
      var dt = Math.min((now - last) / 1000, 0.05), any = false; last = now;
      scenes.forEach(function (S) {
        if (!S.live) return;
        any = true;
        if (!S.sized) measure(S);
        if (!S.w || !S.h) return;
        var p = progress(S), k = reduce ? 1 : 1 - Math.exp(-dt / 0.09), c = 1 - Math.exp(-dt / 0.16), l = reduce ? 1 : 1 - Math.exp(-dt / 0.05);
        S.p = S.p === null ? p : S.p + (p - S.p) * k; if (Math.abs(p - S.p) < 0.0004) S.p = p;
        S.mx += (S.tmx - S.mx) * c; S.my += (S.tmy - S.my) * c;
        S.x += (S.tx - S.x) * l; S.y += (S.ty - S.y) * l;
        S.held = step(S.held, S.down, S.down ? 0.95 : 0.6, dt);
        S.open = step(S.open, S.lens && S.over, 0.28, dt);
        S.loupe = step(S.loupe, S.zoom && S.over, 0.22, dt);
        // The first time it rests in view, the opening shows itself once.
        if ((S.hold || S.lens) && !S.touched && !reduce && S.el.getAttribute('data-ol-peek') !== 'off') {
          var r = S.el.getBoundingClientRect(), inView = r.top < innerHeight * 0.25 && r.bottom > innerHeight * 0.75;
          S.rest = inView ? S.rest + dt : 0;
          if (S.rest > 0.7) { var q = (S.rest - 0.7) / 1.8; if (!S.over && S.peek === 0 && q < 0.1) { S.tx = S.x = S.w * 0.5; S.ty = S.y = S.h * 0.5; } S.peek = q < 1 ? Math.sin(q * Math.PI) : 0; if (q >= 1) S.touched = true; if (S.lens) S.open = Math.max(S.open, S.peek * 0.8); }
        } else S.peek = 0;
        S.frames.forEach(function (F) {
          if (!F.on) return;
          F.sets.forEach(function (s) {
            s.layers.forEach(function (L) { if (L.hover) L.hover.on = step(L.hover.on, L.hover.t, 0.6, dt); if (s.i === 0 || s.vis > 0.001 || S.open || S.held || S.peek || s.at) place(S, F, L, now); });
          });
          states(S, F, dt); loupe(S, F);
        });
      });
      if (any) frame = requestAnimationFrame(tick);
    }
    wake();
    return { scenes: scenes, destroy: function () { dead = true; cancelAnimationFrame(frame); io.disconnect(); ro.disconnect(); off.forEach(function (f) { f(); }); } };
  }

  global.OskarLayers = { mount: mount };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { global.OskarLayers.page = mount(document); });
  else global.OskarLayers.page = mount(document);
})(window);
