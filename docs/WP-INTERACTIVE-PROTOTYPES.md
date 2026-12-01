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

## Architecture
1. Capture (in the page, the measuring window; `lib/canvas/interact-capture.ts` bundled into measure.js):
   per width — base walk, then discover behaviour: React fiber event props (onClick, onMouseEnter/Leave,
   onDrag*, onDrop, onChange/onInput, onKeyDown…), CSS :hover/:active/:focus rules, Web Animations
   (`document.getAnimations()`: keyframes, timing), CSS transitions (computed), autonomous changes (timers),
   alert/confirm/open calls (hooked). Explore: fire a trigger, let it settle, walk the changed region,
   diff, restore. Output: states + edges (trigger, hotspot identity, effect region, timing).
2. Model (worker): stable layer names (identity, not tag) → smart animate matches; each behaviour gets the
   Figma construct a designer would use:
   - behaviour confined to one element/component (hover, press, toggle, card open, animation) → an
     interactive component set with variants + Change to (nested components animate independently);
   - whole-view change → a top-level frame + Navigate (smart animate, CSS timing);
   - colour-only change of everything (theme) → variable collection with modes + Set variable mode;
   - infinite CSS animation → variants at keyframes + After delay loops (smart animate, its easing);
   - entry animation → "from"/"to" variants, After delay = its delay, its duration/easing;
   - alert(msg) → overlay; open/location → Open link; scrollable boxes → overflow + fixed/sticky;
   - typing and drag-drop → the patched player features.
3. Build: REST JSON per width page (1440 / 768 / 390), flows starting at the base state; components
   published into the project's design system library; `design.import_page` → `.figcraft`.
4. Verify: replay the same interaction script on the HTML and in FigCraft's Present mode (Mac harness),
   compare states (structure + screenshots).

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
- NEXT: patch → port to the pin the nightly moves to, then into patches/ + a real build; verification harness
  (same mouse script on the HTML and in Present, region screenshots compared); exemplar 2 (index.html: state
  changes need restore between captures), exemplar 3 (kanban: drop targets + typing patches).
- Not deployed to the hub yet (its player is unpatched).
