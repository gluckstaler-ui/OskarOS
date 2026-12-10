# WP — HTML prototypes into interactive FigCraft prototypes

Ralph, 1 Dec 2026: "The figcraft converter you've built is not good. It needs to also have all interactivities
in there and should play when I click the prototype button." Done = every HTML file in
`public/2026-01-27-Oskar/CRMxTerritoryXfathom/` and `…/territoryXfathom/` converts into a FigCraft file whose
prototype (Present) shows every interactivity of the original. Then the root folder's sound-and-motion pages and
the slide decks. Method (Ralph): research how Figma does it → convert three exemplars by hand → write the
converter from what that taught → run it on everything → done only when all convert nicely.

## Ralph's decisions (1 Dec 2026)
- Drag and drop: extend FigCraft's player with real drop targets (beyond Figma's one-transition "On drag").
- Text fields: real typing in the player (beyond Figma, which can't type).
- Interactive components live in the project's design system (`figma/design-system.figcraft`, the library);
  prototype screens use instances.
- Breakpoints: 1440, 768 and 390 — each width on its own canvas page with its own flow.
- Player features (drop targets, typing, later media) are Oskar patches only (`craft/figcraft-web/patches/`),
  no upstream PR. Each nightly FigCraft update re-applies them.

## How Figma does it (help.figma.com, read 1 Dec 2026)
- Interaction = trigger → one or more actions (run in order; Conditional = if/else on variables) → transition
  (Instant, Dissolve, Smart animate, Move/Push/Slide in/out; easing incl. custom bezier; duration).
  Triggers: On click, While hovering, While pressing, Mouse enter/leave/down/up (with delay), On drag, After
  delay, Key/gamepad. Actions: Navigate to, Back, Scroll to, Open/Swap/Close overlay, Open link, Change to
  (variant), Set variable (+ expressions), Set variable mode, Conditional; video: play/pause/mute/seek.
- Smart animate matches layers by NAME and HIERARCHY across the two frames; animates position, size,
  opacity, rotation, fills (solid/gradient/image). New layers dissolve in. Shadows don't smart-animate
  (fall back to dissolve). → the converter names every layer by a stable identity, never "div".
- Interactive components: interactions between variants of ONE component set (Change to). Instances carry
  them everywhere. Nested interactive components run independently (a shimmer inside a hover card).
- Variables: string / number / boolean / color, in collections with modes; bound to text content, size,
  radius, auto-layout numbers, visibility, fills, variant properties of instances, component properties.
  Set variable mode switches e.g. a theme. Expressions: + − × ÷, comparisons, AND/OR/NOT, string +.
- Scrolling: frame overflow (none/horizontal/vertical/both); children Scroll with parent / Fixed / Sticky.
- Sound: Figma has NO audio action; designers use a VIDEO fill with an audio track + Play/Pause/Mute actions
  (autoplay, loop, playback controls). Motion: smart animate between variants, after-delay loops, video.

## FigCraft (storytold/figcraft @ the pin) — what already exists
- Doc model `crates/doc/src/proto.rs`: the whole Figma model above (triggers, actions incl. Conditional,
  SetVariable with `Expr`, SetVariableMode, transitions, easing), `Overflow`, `ScrollPosition`, flows.
  Present mode `crates/ui-egui/src/present*`. No video, no audio, no drop targets, no text input.
- Import `crates/format/src/rest.rs` + `rest/proto.rs` + `rest/variables.rs`: Figma REST file JSON with
  interactions, conditionals, expressions, variables (embedded local-variables response), boundVariables,
  explicitVariableModes, COMPONENT / COMPONENT_SET / INSTANCE with componentProperties, scrolling.
- Oskar's walk (`lib/canvas/walk.ts`, in the page) already emits REST JSON; `design.import_page` imports it.
→ The converter's output is a Figma REST file — exactly what Figma's API returns for a prototyped file.

## Architecture since 10 Dec 2026 — design + screens, measured once (converter 39)
Ralph, 10 Dec: "the whole figma importer is a mess … This whole I have to measure everything doesn't work, it's not
user friendly and takes too much time." His decisions: **design + screens** (no hovers, drag & drop, live data, state
machinery), **measured once** ("the measuring can only be done once. otherwise it will get unwieldy"), **desktop only**.
Measured on the kanban before: 4 min 30 s (52 s measuring in a popup, 3 min building), 2,257 frames (907 + 674 + 676:
763 component sets, a frame per lead, every width). After: 20 s, 2 frames (the board, the lead detail).
1. **Measure, once** — the first open of a page measures it in a hidden frame of the Oskar tab (lib/canvas/measure-client.ts),
   exactly 1440 wide and as tall as its screen: no window, no click, no Measure button. `measure.js` runs the walk and
   `interact/capture.ts` `captureScreens`: the page at rest; from it everything clickable (React onClick, links) is
   clicked; a click that changes much of the page is a SCREEN (walked once), a small change is left out; a link is
   noted, never followed. An item of a list drawn from data (React keys) that led to a screen: its list's other items
   lead there too (all lead cards → the lead detail). Screens with the same elements are one. From a screen, what it
   adds, two deep, 12 screens at most. A deck (`<deck-stage>`): its slides, each as it stands once it has come in.
2. **Build** (`interact/build.ts`, in the worker): a frame per screen side by side, the page at rest first; clicks
   NAVIGATE, links open their page; on a screen, what it shows of the page at rest clicks as at rest. A deck: one
   frame per slide, its keys, zones and buttons. No components, variants, variables, hovers, animations.
3. **Open** (`lib/canvas/open.ts`): a copy that exists opens AS IT IS — no stamp, version or edit check, never made
   again (a changed page or a new converter doesn't touch it). To import a page anew, its copy is removed first.
4. Removed: the popup window + Measure button (askForClick, MeasureBlocked), `interact/pack.ts`, hovers, animations,
   React-state regions → component sets/variables, drag/counts/inputs, cinematic timelines + their soundtrack,
   tablet/phone widths, keepEdits (a copy is never replaced, so nothing to keep beside it).

## Architecture as built 2 Dec — "frames first" (REPLACED on 10 Dec, kept for the record)
1. **Measure** (the page in its own window, `lib/canvas/measure-entry.ts`): `interact/hook.ts` runs before the page's
   scripts (listeners, a virtual clock, sound); `walk.ts` turns what the browser shows into layers; `interact/capture.ts`
   finds out what the page does. One width for a deck and for a page with a fixed viewport width, else 1440/768/390.
2. **What a page does** (capture.ts):
   - clicks: from rest everything clickable is clicked; React's state is saved and put back through its own setters.
     A change of much of the page is a SCREEN, a small one a state within its screen. What follows from React's state
     (which hooks a click sets) is worked out instead of clicked. Nothing behind a modal is live.
   - hovers, endless and entry animations, alert/confirm/links, scroll boxes;
   - live data: what can be dragged where (and in which order the page keeps its lists), counts and sums, text fields,
     what a search filters, what an empty list shows;
   - a deck (`<deck-stage>`): every slide as it stands once it has come in (its entry run to its end), what stands over
     the slides, and its keys, click zones and buttons — found by pressing them from two slides.
   - `interact/pack.ts`: all walks share one table of layers; an entry's number is the look.
3. **Build** (`interact/build.ts`, in the worker): every screen a frame, side by side, clicks NAVIGATE; a small change is a
   component set bound to a string variable; a change inside an opened state is a part inside that state's variant; hovers
   and loops are interactive components shared wherever they look the same. A deck: ONE frame per slide, in one row
   (Ralph, 10 Dec: the moments of each entrance as frames under it — 16 slides, 181 frames — were "completely bananas";
   removed, converter 38).
4. **Player**: FigCraft's own, with Oskar's patch (`craft/figcraft-web/patches/z-proto-player.patch`, dev branch `oskar-port`):
   per-instance animation, live data over whatever shows (`present/data.rs`), soundtracks, chains that keep their time.
   Run its tests after every change: `cargo test -p figcraft-ui-egui --lib present` (148).

## Exemplars (hand conversion first)
1. `territoryXfathom/flight-deck-demo.html` — hover cards, click → alert, slot buttons, infinite shimmer and
   blink, staggered rise-in. (interactive components, nested animation loops, overlays)
2. `territoryXfathom/index.html` (v3-minimal) — overview: lead list, open lead detail, Onyx/Polar theme,
   search and filter dropdown, Consular chat input, live clock. (frames, modes, typing)
3. `territoryXfathom/kanban.html` — columns, drag and drop between columns, density switch, search,
   add-lead fields. (drop targets, typing, variants)
Everything else in both folders is these apps in other packagings, themes or versions, plus
`Explorations.html` (a board holding three directions).

## Progress log
- 1 Dec: research done (above); exemplars chosen.
- 2 Dec 00:00 — stage 1 (9490d3b): capture + builder + worker path; flight deck builds (78 component sets,
  567 interactions over 3 widths). FigCraft's player played ONE transition at a time for the whole screen
  (proved with two-box test files: entries ran one after the other) → player patch
  `craft/figcraft-web/wip/z-proto-player.patch` (per-instance Change to, per-instance hover revert, gradient
  smart animate); with it the flight deck plays (staggered entry, shimmer, pulses, click → alert overlay).
  Local FigCraft branch `oskar-dev-base` in craft/.upstream/figcraft (07d6e9dd = the 5 patches, then WIP
  commits); dev editor build: scratchpad `ix/dev-editor.sh` (fast profile, own target dir) served to the test
  browser only (`ix/devserve.cjs`, DEV=1) — Ralph's public/__figcraft__ untouched.
- 2 Dec 00:30–01:20 — stage 2/3 (16a1d1d, b218a2f): clicks explore a STATE GRAPH (BFS depth 3, 150 states; React state set back
  through its own setters; clock frozen; no rAF waits: 80 s → 2.5 s per width; measuring window at the device's
  height per width, lib/canvas/interact/screen.ts, so 100vh apps lay out as they play). Model: ONE screen per
  width; every element a state changes on its own is a REGION (nested allowed; an outer region's variants are
  told apart by what its inner regions don't cover) = component set with a variant per look, its instance's
  State bound to a string variable; a click = Set variable for each region whose variant differs between the
  state it was captured in and the one it leads to (works from any state); whole-page changes stay frames.
  Overview: 1 screen + 40 regions/variables per width; rows, triage cards, OPEN verified side by side.
- Player patch additions: Set variable animates the instances it re-variants (per instance); interaction-level
  `transition` read by the REST importer (Figma's format has none for Set variable); a variant-only hover no
  longer swallows a click in the same frame.
- FigCraft port (2 Dec 01:40, 0810a3e): all Oskar patches rebased onto upstream 4281078 (z-host-libraries-catalog
  had 2 conflicts: library.add's doc string; relate_links now writes `path` itself → the virtual-path exclusion
  moved into the new logic), player patch → patches/z-proto-player.patch; krilla rev → d45308b; update-check.cjs
  finds the browser like lib/cli-paths.ts (puppeteer 25.19's Chrome 158 isn't in the Mac's cache), counts each
  width's screen across canvas pages (document.inspect allPages) and no longer clicks the removed font gate.
  `craft/update.sh figcraft 4281078` → 9/9, kept.
- Live data (2 Dec 02:00–, PROTO_VERSION 10): the capture records the kanban's data — 20 draggable cards, 4
  drop lists (verified by one real drop), the order the page keeps its lists in (every card dropped on every
  other list once; ranks = a topological order of what sorts before what — the kanban sorts by due date),
  counts and sums of the lists (and whether each follows the search filter: column headers do, the top totals
  don't), the text fields (placeholder, colour, which items the search filters). The builder marks them as
  pluginData `oskar.drag` (rank) / `dropList` / `computed` / `input` / `filter`. Player module
  `present/data.rs` (in z-proto-player): lift on press+move (ghost under the pointer, the card faded in place),
  drop by rank (else before the card below the pointer), typing with caret, filter, counts/sums recomputed.
  The board is one component with a variant per opened card, so a card lives once per variant: every edit goes
  to the layers that are the document's own in every variant and on the screen (never instance copies), then
  instances sync — the dropped card stays dropped whichever variant shows next.
- Harness trap: headless Chromium's measuring popup must have NO emulated viewport (puppeteer
  `defaultViewport: null`), else `resizeTo` is pinned and only one width is measured; a measurement with the
  current PROTO_VERSION is reused even if it has one width (delete its cache file to measure again).
- Nightly 2 Dec: hub — FigCraft failed on the old z-host patch (now ported), PhotoCraft → 3f695b6; Mac — the
  Consular (agy) couldn't reach 127.0.0.1:3000 or ~/backups/crm from its sandbox, so no update ran.
- Known gaps: emoji (FigCraft can draw sbix/COLR via fallback faces; needs a subset of Apple Color Emoji
  in figma/fonts — no font subsetter in Node yet); kanban drag/drop + typing (player features to build);
  lead-detail variants differ only in text (merge into one variant with text variables to shrink files);
  links (<a href>) to the other pages aren't captured yet.
- Decks (2 Dec 03:00–03:50, Ralph: "the slide deck is an absolute must … in figma interactivities are delivered with
  frames and jumping from one frame to the next"): a page with a <deck-stage> becomes ONE canvas page "Deck" with a
  frame per slide at the deck's authored size (1920×1080, `noscale`), side by side, named "NN <data-label>"; every
  frame has the deck's own keys (→ Space PageDown next, ← PageUp back, Home, End, 1–9) and a click to advance.
  Capture: the deck's own goTo(i), the slide's entry run on the virtual clock (4 s), finite animations finished, the
  slide walked. vibe-9 (16), vibe-10 (18), vibe-11 (19), vibe-12 (19 frames) convert; keys verified in Present.
  Walk fixes found on the way: repeating-linear-gradient (hatches) unrolled into stops; <video> by its own MP4
  (FigCraft plays it); the DRAWN weight (font-variation-settings "wght" beats font-weight: the deck's headings
  settle to 900 while font-weight says 600); the page background laid over white (rgba body ≠ grey canvas);
  a system-UI stack named by its first family the server has. FigCraft patch: key codes 33–36 (PageUp/Down,
  End, Home) in the REST importer.
- Hook (lib/canvas/interact/hook.ts → public/__canvas__/hook.js): measured pages open through
  /api/canvas/serve/<path> with the hook first in <head> — plain addEventListener listeners, a virtual clock
  (timers, rAF, performance.now, Date), the page's AudioContext redirected into an OfflineAudioContext and
  <audio> play/pause noted → one WAV. Cinematic timelines (compaction.html: 402 beats over 53.6 s + 54.6 s of
  sound) capture and build as beat frames chained by After delay; parked as nice-to-have (Ralph) — the beat
  frames are too many (40 MB), canvas particles not yet a video, the copy didn't start from the Intro.
- Big measurements upload in ≤ 8 MB parts (proxy.ts buffers request bodies only up to 10 MB).
- Not deployed to the hub yet.

## Progress log, 2 Dec (day) — every HTML file of both folders, the decks for real
- **Correction:** the night entry above says the decks matched. They did not: line drawings were broken (vibe-12's chart and
  road, vibe-10's icons, vibe-9's masterplan and timeline), and the keys were only tried on one deck. Fixed and checked
  since: every slide of all four compared with the page in real Chrome (Chromium has no H.264: a slide with a video shows
  the picture under it there), and every key, zone and button pressed in Present.
- **All 13 files** of territoryXfathom and CRMxTerritoryXfathom convert. Explorations: one width (its viewport says 1600);
  its states nest (918,000 component layers → 177,000), and its links that stop their clicks are held on the way down.
- **The walk draws more of CSS:** radial and tiled gradients, dashed and mixed-colour borders, clip-path and mask-image (mask
  layers), scaled and turned elements, grid and flex alignment only where it reproduces the measured places, select
  chevrons, list markers, ::before/::after with text or in the flow, repeated pictures, halos behind SVG labels, drawings
  past their box, a line drawing itself in as the piece that shows (FigCraft lays dashes out from both ends).
- **Fonts:** single characters borrowed from an installed font get that font's run; the colour emoji used become a small
  font of their own (`glyph-fonts.ts`); italic text in a family without an italic gets a slanted face made from the page's
  own file, as the browser draws it (`oblique-font.ts`).
- **Not there yet:** a moved kanban card opens over its old column; a kanban's screens beyond 120 per width aren't reached;
  the sound of the decks; endless loops on a slide stand still once it has come in; the calendar of vibe-11 slide 16;
  components into the project's design system library; nothing of this is deployed to the hub.
- **FigCraft's reader stopped at 200,000 layers without a word** (found 2 Dec 20:50 — the kanbans had only their desktop
  page, the overviews' phone page was cut): the limit is 600,000 in z-proto-player, and the worker throws when a built frame
  isn't in the file. A change of many small things is parts now, tablet and phone get 60 screens, the desktop 120. A kanban
  is about 420,000 layers, 48 MB, and opens in about 9 seconds.
- **Checked on the final files (version 36):** all 13 files complete (built frames = frames in the file); every click of every
  screen at every width against the capture (about 41,000, none wrong); real clicks with picture pairs on a sample of every
  page type at 1440/768/390; 363 key presses, clicks and buttons in the four decks; dragging, typing and search on the kanban.

## Progress log, 3 Dec — on FigCraft ff74c0b, converter version 37
- **FigCraft 4281078 → ff74c0b** (140 commits). Two patches had to be ported; how updates work now is in `craft/UPSTREAM.md`
  (patches fit themselves where only their surroundings moved, the check plays two pages in Present, an update leaves every
  copy alone, edits are never replaced).
- **Found by the new check's fresh pages** — the 17 files alone didn't show it: hovers written in CSS were not captured (every
  `:hover` rule gets a copy with a class in its place; things larger than 40 % of the window are left out), a drag on a page
  that keeps what is dragged in React's state did nothing, and a deck under seven slides lost Home and End.
- **Not captured yet:** hovers on a deck's slides (vibe-11's tiles); clicks of pages without React (menus, tabs and dialogs by
  plain script) — such a page gets its links, its hovers and its timelines.
- **Copies aren't linked to their components** (`source`): the reader leaves that to the engine's `link_instances`
  (crates/engine/src/cmd/file/load.rs), which our `import_page` doesn't call. With it a changed component would change its
  copies, and half of a kanban's 416,000 layers would be saved as differences. It also makes overrides, which travel from one
  variant to the next: every click has to be checked again when it is done.
- **Checked:** every built frame of the 13 files is in the file; every click against the capture (about 41,000, none wrong); 363 of
  363 key presses, clicks and buttons in the four decks; dragging, typing and search on two kanbans. A lid that closes during
  a run looks like a crash of the player (`pmset -g log`).
