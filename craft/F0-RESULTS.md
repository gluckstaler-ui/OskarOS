# F0 · the Figma gate — results (29 November 2026, MacBook)

Everything here ran on this MacBook; nothing has run on the hub yet. Scripts: `craft/spike/` (walk, compare,
harnesses), `craft/design/` (the module), the spike page `public/proposals/spike/f02.html` (not deployed).

## F0.1 · FigCraft's editor, built unchanged (6aa490a = FigCraft 0.18.1)
- `trunk build --release` from `craft/.upstream/figcraft/apps/figcraft-web`: 6 min 47 s cold.
- Size: **30.1 MiB raw · 11.8 MiB gzip · 8.6 MiB Brotli** (21.8 MiB code + 8.2 MiB data). wasm-opt had
  already run (by hand: 31.59 → 31.56 MB). The plan's "4.4 MiB Brotli" is upstream's 0.1.0 figure; their
  own profile note says 22.2 MiB at 0.11.1. Upstream's packaging refuses over 24 MiB; this build is 30.1.
  Not a blocker (one download, cached), but section 04 row 1 must carry the real number.

## F0.2 · The editor in an Oskar page, in the page's own document
- `data-host="page"`, `data-save="managed"`, `?control`, listeners before `init`: works.
- Start on localhost: 2.6 s to `figcraft:ready` (app 0.18.1); WebGPU available; `window.figcraft` installed.
- Open a walked working copy (FalCaMel 1.1 MB) by `figcraft:open {name, bytes}`: shown at once.
- Save: an edit → `dirty: true`; ⌘S → `figcraft:save` (save-1, 1.2 MB, `saveAs: false`); Oskar answers
  `figcraft:saved` → `dirty: false` 2 ms later. Sursee (30.3 MB working copy): ⌘S to save event 2.5 s.
- `file.save` through the control channel needs a disk path; in the browser, Save is the app's own ⌘S.
- Chat beside the canvas (one column, same document): with focus in the chat, typing v f x, ⌫, ⌘Z and ⌘S
  reach only the chat (canvas undo and save untouched); a pasted PNG stays out of the canvas (5 → 5 images).
  Positive check: the same paste with the canvas focused adds the image (5 → 6, one undo step).
  → FigCraft's own focus flag isolates the chat; no guard needed in `CanvasHost`.
- NOT RUN: a forced panic and its recovery. The browser build has no command that panics on purpose;
  F1.6 needs a test command in our patched build.

## F0.3 · Level two: containers as auto layout, FigCraft's layout places the boxes
Walk with `level 2` (`craft/spike/walk.cjs`): flex → auto layout, grid → FigCraft grid (resolved tracks,
cell anchors), block flow → vertical stack (gaps from the measured boxes; a child whose gap or offset
differs gets a wrapper frame carrying it as padding), absolutely placed children keep their place,
content-driven vertical stacks hug, the page frame hugs the body. Then `figcraft_layout::layout_page`.

Differing pixels (tolerance 24) · areas wider than 4 px, level 1 → level 2 (fixed-size containers):

| Vibe | 1440 | 768 | 390 |
|---|---|---|---|
| FalCaMel | 1.08 → 1.11 % · 0 → 0 | 1.77 → 1.83 % · 0 → 0 | 3.32 → 3.31 % · 0 → 0.01 |
| Silke Lengler | 1.05 → 0.95 % · 0 → 0 | 1.59 → 1.99 % · 0 → 0 | 4.77 → 5.46 % · 2.07 → 2.07 |
| Sursee | 8.38 → 8.63 % · 2.37 → 2.43 | 4.73 → 5.11 % · 0.53 → 0.56 | 7.51 → 7.89 % · 0.24 → 0.26 |

With hugging stacks (needed so the canvas grows like the page, see F0.7), at 1440: FalCaMel 1.10 %,
Silke 1.39 %, Sursee 11.30 % with solid areas unchanged (2.41 %): fractions of a pixel spread over all
letter edges, total height change 1.3 px. Sursee's and Silke-390's solid areas are level one's walk gaps
(object-position etc., F2.5).

Reflow (FigCraft re-lays out after a change; every container on every page, all widths):
rows 47/47, stacks 53/53, grids 47/47 at 1440 (same at 768 and 390).
Mapped: block 390 · flex 56 · grid 47 containers; unmapped 10 (Silke: 8 grids with non-px tracks or
children off the cells, 1 flex; FalCaMel: 1 wrapping flex). Wrapper frames: 59.

→ **Level two: go.** FigCraft's layout places the vibes' boxes where the browser does.

## F0.4 · A walked vibe in the browser editor
- Sursee's five Inter TTFs through `text.loadFont` (base64): 362 ms, 213 text layers refitted.
- `node.reorder` (the drag) on a space-between row: the two items trade places, the row re-spaces.

## F0.5 · `craft/design` for WebAssembly, run in Node (MacBook; the hub run is not done)
- Builds for `wasm32` in 2 min 9 s with the engine's `wasmi` and the `krilla` patch line: no switch-off needed.
- Size after wasm-opt: **26.8 MiB raw · 9.5 MiB gzip · 6.4 MiB Brotli**.
- Node 26, Sursee (the heaviest test page): start 28 ms · fonts 7 ms · `import_page` 207 ms (29 MB copy) ·
  `open` 102 ms · `context` (whole page) 12 ms, 242 KB · `save` 18 ms · `audit` 8 ms ·
  `render` (whole 12,099 px page) 3.5 s · `compare` (whole page) 4.9 s.
- Peak memory: whole-page render + compare 945 MB, never returned (WebAssembly memory only grows).
  Per step, fresh process: FalCaMel import 121 MB, open 130 MB, per-section compare 313 MB (6 sections,
  0.5 s); Sursee import 450 MB, open ~400 MB, per-section compare 670 MB (22 sections, 4.3 s).
- → A worker per job (start 28 ms makes it free; ending the worker is the only way memory comes back).
- → On photo-heavy pages the module is over the plan's 300 MB. The hub run decides what that means there.
- WAITS: the run on the hub (`~/oskar-spike`), which Ralph deploys.

## F0.7 · One exit by hand (FalCaMel), and F0.9's planted miss
- Open: page frame marked ready for dev; baseline = compare of each section against its own crop of
  the page as it is: 6 sections, full size, 0.5 s.
- Canvas edits: CTA text "Claim Your Spot" → "Reserve Your Cushion"; CTA section gap 16 → 40.
  `dev.compare` (1.35 ms) lists both, plus the layers that move.
- WebDev (played by hand) writes `exit-good.html`: heading margin 2.5rem, line margin 4rem, the text.
- Check: per-section compare against the new page, baseline subtracted (id, kind; percent jump > 10):
  **nothing new outside the changed layers**; exact check of the changed text from the page: passes.
- Found on the way: with fixed-size containers the canvas did not grow when the gap grew (page +48 px).
  Fixed: content-driven vertical stacks and the page frame hug.
- F0.9 planted miss (`exit-forgot.html`, text change left out): the pixel compare finds nothing new
  (it would have accepted the page); the exact check fails it. → The exit check must be both.

## F0.8 · Ralph's half hour on the unthemed editor — WAITS
`http://localhost:3000/proposals/spike/f02.html?control` (buttons open FalCaMel or Sursee).

## Gate
Go for the Figma track on everything measured on the MacBook. Open: the hub run (F0.5), Ralph's half
hour (F0.8), the forced panic (→ F1.6). Plan corrections to carry into the page: editor size, design
module size and memory, worker per job, hugging stacks, exit check = per-section compare + exact checks.

---

# F2 · the walk into Oskar — results (29 November 2026, MacBook, Ralph's :3000)

Code: `lib/canvas/walk.ts` (the walk, in the page), `lib/canvas/font-match.ts` (CSS font matching),
`scripts/canvas-worker-entry.ts` → `scripts/canvas-worker.cjs` (`npm run build:canvas-worker`, in `prebuild`),
`lib/canvas/open.ts` + `POST /api/canvas/open {sessionId, page}` → `<session>/figma/<page>.figcraft`
(kept between edits, D1; a second open returns it). Design module (`craft/build.sh design`) gained
`face(postscript)`, `anchors(handle)` and SVG import in `import_page`. Check: `node craft/design/test/f2-check.cjs
<file.figcraft> <shots-dir> <url>` (PASS/FAIL); drag test: `craft/spike/spike-canvas/target/release/level2 <file.figcraft> x <fonts> x`.

| Vibe | working copy, time | anchors read back | selectors → one element | overlay: solid areas 1440 / 768 / 390 | drag test |
|---|---|---|---|---|---|
| FalCaMel | 1.2 MB, 12 s | 351 | 116/116, tags 74/74 | 0.00 / 0.00 / 0.01 % | rows 10/10, stacks 13/13 per width |
| Silke | 3.1 MB, 15 s | 966 | 321/321, tags 225/225 | 0.00 / 0.00 / 0.00 % (was 2.07 at 390) | 9/9, 17/17, grids 37/37 |
| Sursee | 30.3 MB, 25 s | 1,177 | 397/397, tags 267/267 | 0.02 / 0.04 / 0.04 % (was 2.41 / 0.57 / 0.26) | 27/27, 23/23, 10/10 |

Every text carries `oskar.selector`, `oskar.font` and `oskar.fontFile`; root frames carry `oskar.viewport`.
Worker peak memory (Node): 270 / 315 / 677 MB.

- **Fonts by file:** Chrome's own report per element (CDP `CSS.getPlatformFontsForNode`) decides installed vs web
  font. Installed fonts: the Mac's file (Palatino.ttc, HelveticaNeue.ttc), and FigCraft is told the exact face
  Chrome drew (Silke's weight 300 is HelveticaNeue-**Thin**). Web fonts: the page's `@font-face` rules matched as
  CSS does; a same-origin WOFF2 → its OTF/TTF twin on disk; Google's CSS fetched with a plain agent gives the full
  TTF per weight (no per-script cuts) → copied once into `<session>/figma/fonts/`, the text points at that copy.
  WOFF2 with no twin: listed as missing (wawoff2 not added — none of the three vibes needs it).
- **F2.5 done:** `object-position`/`object-fit` and `background-position`/`-size` as exact crops (STRETCH +
  imageTransform; backgrounds' natural sizes measured first, so `walkPage` is async); CSS filters on images →
  FigCraft's saturation/contrast, brightness overlay, layer blur; SVGs (inline and `<img src=*.svg>`) through
  FigCraft's SVG reader as layers (inline markup gets each shape's computed paint and outside `<use>` targets).
- **Not done in F2:** F2.3 (`:root` variables bound to the Design System File's variables — the file comes with
  F4/F5); in-flow pseudo-elements with text (absolute ones are drawn); the "fluid value" anchor (authored
  `clamp()`, F4.3's pass reads it).

Facts that bit:
1. Sursee's logo is an SVG `<img>` with `margin-left: -430px`: as an element screenshot it captured the nav text
   under its box (the "doubled nav"), and a negative offset can't be padding → a container whose ELEMENT child is
   pulled past its start stays unmapped (children at measured places). Text doesn't count: line boxes stick out
   past a tight line-height by 0.6–4.5 px (Silke) — counting them unmapped 48 containers.
2. Google's font server once didn't answer (`fetch failed`): the worker wrote a working copy whose text had no
   face and FigCraft drew NO text — and the solid-area measure didn't see it (letter strokes < 4 px). Now: three
   tries, the session copy, and the check FAILS when a text has no font file. Read the font report, always.
3. Silke's page builds its content by script (`#dc-root`): anything that resolves anchors (the check, F3's exit
   check) must settle the page as the worker does (scroll, `document.fonts.ready`, 1.5 s) or 0 elements match.

---

# F1 · the editor in Oskar — results (29 November 2026, MacBook, Ralph's :3000)

Code: `craft/build.sh editor` (F1.1: patched figcraft-web, `trunk --filehash=false`, Brotli copies, VERSION,
`.htaccess` → `public/__figcraft__/`); patches in `craft/figcraft-web/patches/` (`rest-plugin-data`,
`panic-test`, `oskar-theme`); craft-fonts pinned beside FigCraft (`.upstream/craft-fonts` @ baf0f2c, FigCraft's own
`.cargo/config.toml` reads it: the editor's UI font Inter and built-in faces). Canvas page
`app/canvas/[sessionId]/[[...vibe]]/page.tsx` + `components/canvas/CanvasHost.tsx`; save route
`app/api/canvas/save/route.ts`; STUDIO pill → `/canvas/<session>/<vibe>?control` (full page load, `app/page.tsx`).

- **F1.3 canvas page:** Oskar's TopBar (STUDIO lit, other tabs leave by full page load), chat at 2 of 12 columns on
  the left as in Fig. 4 (expandable to 6, the Image chat panel without its Preview toggle, through `/api/ask-cd`
  with `page`), FigCraft in the other 10 in the page's own document. Editor starts in 2–3 s; FalCaMel opens at
  once (working copy kept, D1), Sursee walks on first open (~25 s) then opens.
- **F1.4 save:** ⌘S → `figcraft:save {id}` → `/api/canvas/save` (zip check, temp + rename) → `figcraft:saved`;
  FigCraft's toast "Saved vibe-2-majlis-landing.figcraft". All 351 `oskar.*` anchors survive FigCraft's save.
  Copies/exports (no id) become browser downloads. Unsaved changes guard the tab (beforeunload).
- **F1.5 fonts:** the session's `figma/fonts/` folder is the list (the worker keeps every face a page uses there,
  same-origin twins copied, Google's full TTF fetched once); the page loads each via `text.loadFont` before the
  copy opens. Sursee in the editor: FigCraft's font report "Inter available, 0 missing", the headline Inter
  Light 56. Installed Mac fonts (FalCaMel's Palatino) come through FigCraft's Local Font Access on a click in
  Chrome (permission once per site) — not tested here (Ralph's click); Safari has no such API → fallback.
- **F1.6 recovery:** `?control&panic-test` → `figcraft.panicForTest()` → wasm aborts, FigCraft keeps the unsaved
  file (1.55 MB in localStorage), Oskar says so and reloads; FigCraft reopens it (edit present, unsaved), Oskar
  doesn't send the working copy again; ⌘S stores it in the working copy. PASS.
- **F1.7:** with D9 the STUDIO tab IS the entry (the Director button lived in the old 3-panel Studio, no longer
  reached; a remembered `3-panel` opens as BRIEF); ← EXIT in the canvas bar goes to the Gallery (the picker).
- **F1.8 deploy:** `scripts/deploy-server.sh` ships `public/__figcraft__/` by server-side `cat` when the hub's
  VERSION differs (VERSION last), plus `scripts/canvas-worker.cjs` and `scripts/craft/*` (checksum-gated);
  `.htaccess` for `application/wasm` + `.br` — written, NOT run (Ralph deploys). `*.figcraft` out of session sync
  (`scripts/sync-session.sh` + `lib/sync/state.ts`, lock-step).
- **Top bar at 1440:** TopBar's own right group (~1,000 px) overlaps the tabs at 1440 on the main page too
  (measured); the canvas keeps its slots as narrow as the main page's.

Facts that bit:
1. FigCraft removes the element with id `figcraft_loading` when it starts: a React-owned element must not carry it.
2. Editing `craft/build.sh` while bash runs it garbles the run (bash reads the file as it goes).
3. The editor needs `?control` for `text.loadFont`; the canvas route adds it when missing.

# Font features in the walk — results (30 November 2026, MacBook, Ralph's :3000; Fable 5.2)

The walk wrote no small caps and no OpenType features. Now (`lib/canvas/walk.ts`): `textCase` on every
text style (`SMALL_CAPS`, `SMALL_CAPS_FORCED`, `ORIGINAL`; per run), and `openTypeFlags` on the layer's
style from `font-variant-numeric`, `-ligatures`, `-caps`, `-position`, `-alternates`, `font-kerning` and
`font-feature-settings` (which wins). FigCraft keeps features per layer: runs that all ask for the same
set give that set, runs that differ leave the element's own (`stats.mixedFeatures` counts those texts).
Key spelling: `openTypeFlags` is what the reader takes at 6aa490a; v0.19.0 reads `opentypeFlags` first
and still takes this one.

Check: `node craft/design/test/features-check.cjs` (fixture `craft/spike/fixtures/features/index.html`,
23 lines, one feature each; ink width and differing pixels against the browser's line).

| | lines within 2 px and under 35 % differing |
|---|---|
| before | 5 of 23 |
| after | 20 of 23 |

The three left, each listed in the check with its cause:
- Synthesised small caps (a font without `smcp`): FigCraft draws them at 0.72 of the size
  (`crates/text/src/layout.rs:1674`), Chrome at exactly 0.70 (measured: small-caps `cellar` at 200 px is as
  wide as `CELLAR` at 140 px, in Inter and in Founders Caslon 42 SC). Lines come out 1.5–3 % longer.
- An italic or bold run draws in the layer's own face unless another text uses that face as its
  base: the worker resolves a font file per text layer (`keyInfo`, canvas-worker-entry.ts:551), not per run.
- A text that is one `<span>` sits 2 px lower than in the browser. Was there before.

(The last two are fixed: see "Whole families, fonts per run, inline frames" below.)

Real pages, f2-check, differing pixels at 1440 / 768 / 390, before → after:

| Vibe | before | after |
|---|---|---|
| FalCaMel | 1.86 / 1.91 / 3.03 % | the same |
| Silke | 1.28 / 2.12 / 3.19 % | the same |
| Sursee | 5.86 / 4.86 / 8.29 % | the same |
| Barbazza vibe-21 | 5.96 / 6.25 / 6.19 % | 6.10 / 6.24 / 6.21 % |

Barbazza's vibe-21 sets three headlines in small caps with a small-caps font that has no `smcp`
(Founders Caslon 42 SC). Before, FigCraft drew the font's own glyphs and the italic words in lower case;
now the shapes are the browser's (italic small capitals), 0.72 against 0.70 in size: masthead ink width
314 px in the browser, 326 → 321 on the canvas; the second headline 1,009 px, 1,020 → 1,039.

Seen on the way, not touched: Bureau Paradiso's fonts are WOFF2 only with no OTF/TTF twin, so every text
on its canvas is drawn in Arial; f2-check on Barbazza's `index.html` (22,678 px tall at 1440) stops at
`render` with "nothing to draw".

# Whole families, fonts per run, inline frames — results (1 December 2026, MacBook, engine e75a954; Fable 5.2)

Ralph's rule (1 Dec): **FigCraft gets the whole family, not the faces one drawing happened to use.**
`figma/fonts/` is the canvas's font list (the editor, the agents' reads and both checks load the folder).

What changed, `lib/canvas/walk.ts` and `scripts/canvas-worker-entry.ts`:
- **Whole family.** For every web family a text uses, every `@font-face` the page declares under that
  name is loaded and copied to `figma/fonts/` (`loadFamily`; the result lists `families: {name: {faces,
  loaded}}`). Installed families already came whole. FalCaMel: 4 files → 12 (Adobe Garamond Pro 6 of 6,
  Adobe Caslon Pro 6 of 6). Sursee: Inter 5 of 5. Bureau Paradiso 0 of 7 and Barbazza's Google families
  0 of 10: WOFF2 with no twin, still no converter.
- **Fonts per run.** The walk records the font of every run set in another face than its text
  (`runFonts`, with the run's element); the worker asks Chrome about that element and names the run by
  the exact face (`faceOf`), as it does for the text's own.
- **The question to Chrome.** `CSS.getPlatformFontsForNode` on an element counts the text of the tags
  inside it too, and the worker took the most-used face: FalCaMel's bold headlines, mostly an italic
  `<em>`, came back as Bold Italic. It went unnoticed only because that face wasn't loaded. The worker
  now asks about the element's own text node.
- **Inline frames.** A `<span>` that holds a whole text became a frame as tall as its glyphs, with the
  text's line box sticking out above: the walk wrote a negative top padding, FigCraft takes none, the
  text sat that much too low (2 px at 32/48; up to 4.5 px on the real pages). An inline frame with
  nothing painted on it now takes the line box's height, limited to its parent's inner box
  (`stats.inlineGrown`: FalCaMel 13, Silke 17, Barbazza vibe-21 8, Bureau 2, Sursee 1). Containers
  without auto layout: unchanged on all five pages (3, 9, 17, 2, 4).
- **Letter-spacing switches ligatures off.** Chrome drops `liga`, `clig` and `calt` as soon as a text
  has letter-spacing, whatever `font-variant-ligatures` says; only `font-feature-settings` brings one back
  (measured: "office fluffy" 505.6 px joined, 526.1 px with 1 px spacing taken off; "12:30 -> 3x4" in
  Inter 588.0 → 604.7). FigCraft keeps them, so tracked headlines showed fi, fl and Th joined. The walk
  writes them off.

`features-check.cjs` (28 lines now): 25 pass, 3 listed as known (two for the 0.72 small-caps scale; one
for a ligature forced by `font-feature-settings` in a spaced text, which Chrome spaces once and FigCraft
once per letter).

f2-check, differing pixels at 1440 / 768 / 390, yesterday's worker → today's, both on engine e75a954:

| Vibe | before | after |
|---|---|---|
| FalCaMel | 1.88 / 2.14 / 3.00 % | 1.82 / 2.06 / 2.83 % |
| Silke | 1.33 / 3.31 / 3.53 % | 1.32 / 3.28 / 3.44 % |
| Sursee | 4.86 / 4.87 / 8.70 % | 4.86 / 4.86 / 8.70 % |
| Bureau Paradiso | 5.50 / 6.07 / 25.84 % | 5.49 / 6.07 / 25.84 % |
| Barbazza vibe-21 | 7.13 / 7.51 / 5.87 % | 7.14 / 7.51 / 5.91 % |

Left open:
- An inline element that paints its own box (a link with a border under it) keeps its glyph-high frame;
  a text inside it still sits low (Silke: up to 3.7 px).
- Where an inline frame grew, the container now hugs the text's line box like any block does: on
  Barbazza vibe-21 at 390 one caption box's bottom border moved by 1 px (a 13.6 px line height rounds up).
- The design-system worker loads three faces, not three families (`scripts/ds-worker-entry.ts`
  `ensureFontLoaded`: heading weight, body 400, mono 500; normal style only; a TTF/OTF address only, no
  twin lookup). Not changed: the file was under another agent's edit while this ran.
- Bureau Paradiso at 390: 25.84 % differing, 18.61 % in solid areas. Not looked into.
