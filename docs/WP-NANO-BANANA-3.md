# WP — Nano Banana 3 in Oskar: implementation plan

17 Dec 2026 (Opus 5.5). Ralph: "Do A, B, C, E, F, G, H, J, K and L" — the work packages of the study's section 06
(`public/proposals/nano-banana-3/page.js:268`), not D (presets 87 → 29) and not I (remove and fill). Plus: a prompting guide for
the Creative Director that stresses **layers as website material**, informed by three videos he sent (below); scroll-craft
(github.com/nateherkai/scroll-craft) brought in as a skill CD knows exists, after research, because it predates Nano Banana 3;
the nightly run told what it now has to keep current; everything tested. Estimates are agent hours with tests and fixes.

## Audit against the vision, 18 Dec 2026 — NOT done (Ralph: "check if all of the vision was implemented")
Read from his full message of 17 Dec (48,661 characters, three video transcripts), not from this plan. The packages below
landed as tools; what they are for did not:
1. **No website was ever built with it.** The videos: one sentence to the agent → a finished scroll page of layers, states
   and film. In Oskar: text in three agent files, zero pages, zero layered pictures outside the test session `canvas-e2e`.
2. **The effects the videos are about have no code:** press and hold → the whole picture changes state, let go → back; a lens
   that shows the other state or layer under the cursor; a magnifier. `scrollcraft.js` has scrub, pin, pan, reveal,
   parallax, count, tilt, magnet, spotlight — none of these three.
3. **WebDev cannot get at the layers:** no `image_ops`; `list_assets`/`find_assets` say nothing of layers, names, places.
4. **PSD in:** no upload takes a `.psd`. PhotoCraft's `craft-psd` reads them (`PsdFile::from_bytes`); Oskar only writes.
5. **Layers, missing:** Split further, Cut one more out, Light & colour on the pick (Camera Raw with the stack), split by
   depth (Google's reel: "by object or by depth"), the count and named layers in BRIEF and STUDIO, no button to the canvas.
6. **Two layer surfaces:** the preview's old L1…LN bar beside IMAGE › Layers. Deleting a layered picture leaves its layer
   files on disk, hidden from the library.
7. **PSD out** was broken by G and repaired 18 Dec: "Decompose to PSD", the PSD output and "Layered PSD" wrote none; the
   preview's "Save PSD" wrote "Layer 1…N" without eye and moves over the good file.

## Packages landed, 17 Dec 2026 (each commit says how it was tested, with real Vertex calls where the model is in it)
| # | Commit | What landed |
|---|---|---|
| A | 16c21ef | two image calls at once, 90 s jittered wait on 429s, plain pictures fall back to 2.1 with a notice; the `** 16:9` ratio fixed |
| B | 9d7a96e | background, size, thinking, task, mask from Studio and the agent tool to the model; every picture of an answer kept and recorded |
| L | 004d934, b049a5d | CD-PROMPTING rewritten (Nano Banana 3, client photos stay real, layers are website material), scroll-craft skill + Oskar overlay; `origin` client/generated on every record; presets by name in `generate_image`, looks in `image_camera_raw` |
| N | 004d934 + this commit | nightly § 6: model ids and fallbacks, scroll-craft vs its pin, the screenshot tool, the craft tests, the canvas SVG check |
| C | bd6466f | Cut out (the model finds the outline, the pixels stay) and Upscale (generated: the model, 8K streamed to disk; client: plain enlargement) |
| E | fb3ef1f | Pick: a mask by naming the thing; a masked edit is a state (`variantOf`) |
| J | 4d36c0a | a mask edit of a photo over 2048 px: cut out, edited, laid back with a membrane blend, full size kept |
| F | b627b0f | the logo SVG self-contained (its web font written in), vectors only, into slots, onto the canvas as vector layers |
| G | e13ae06, 10a75cc, af7ebce | layers on the server (one record, eleven actions), IMAGE › Layers as the study laid it out, one tile with its count, the canvas group; no PSD on arrival |
| H | 3f0a5f6 | the five tone presets are Camera Raw looks (+ Golden Hour Warmth); Match Color |
| K | dda30f0 | Straighten and Scan; Sharpen and Denoise are Camera Raw's Detail (not doubled); the Workshop's tool row scrolls at Ralph's width |

Not done, named: Layers › "Split further" and "Cut one more out" (the study's prototype shows them; not in G's list);
the Brand Logo's quadrants as separate logo files (the SVG carries them as named groups); the hub gets the rebuilt
FigCraft design module (`scripts/craft/`, not in git) with the next deploy, not with `hub-build.sh`.

## Sources
- The study: `public/proposals/nano-banana-3/index.html` (rules for layers, section 01), `prototype.html` (the IMAGE tab
  clickable), `prompting-guide-nb3.md`. Measured Vertex facts: memory `oskar-nano-banana-3.md`, RESURRECTION 10 Dec.
  The study's section 07 ("already live", "822/822 tests") describes code that was never committed — ignore it.
- What runs: ~1,700 lines of NB3 code uncommitted since 10 Dec (`lib/gemini.ts`, `lib/nb3-artifacts.ts`, `lib/craft/psd-pack.ts`,
  `craft/image/src/psd.rs`, `components/image-mode/{MaskOverlay,Nb3ArtifactBar}.tsx`, the image routes, `PromptEditor`,
  `BrandingPanel`, `lib/types.ts` `Nb3Lineage`). The Mac's dev server runs it. `tsc` clean, `lib/craft` 13/13.
- The record of every picture is `public/<session>/LINEAGE.json` (append-only, `lib/lineage-store.ts`); NB3 data goes there
  (`Nb3Lineage`), no new store. IMAGES.md stays CD's text view.

## What the three videos say (Ralph, 17 Dec) — and what follows for Oskar
1. **Google's launch reel.** Sketch → product render → part sheets; blocks → building in 24 styles, placed into a site photo,
   relit day → night, built floor by floor, *split into layers selectable by object or by depth*; an interior tool that
   separates a room's objects into layers to recolour and move each "while maintaining consistency elsewhere".
2. **Websites with layers (Claude + Higgsfield).** Clouds and stones moving in front of a hero, scroll scenes "vielschichtig";
   what makes it work: NB3 *moves an object* without touching the rest, *splits into layers from background to each object*,
   and *fills what was hidden* ("the grid goes on behind my face"); a face stays the same through edits. Warnings from the
   same video: an interior "without a reference is invented" (looks right, is not the real building); low-res screenshots
   show when blown up; check every picture of a real product before it sells.
3. **Scroll-film shop sites with a skill ("wowsites").** Bee → hive → honey → jar scrubbed by scroll (video); *the jar stays
   pixel-identical while its contents change per variety*; summer ↔ winter on press; a lens that looks inside through the
   layers; gin bottle and branches reused exactly between sections; watch movement and chocolate decomposed. Image-only pages
   cost ~10× less than video pages and work "komplett ohne Videomodell, weil Nano Banana die Segmentierung so gut hinbekommt".
   Brief needs: what is sold, the one action, real facts (prices, hours), the client's own photos and logo in a folder, the
   look, the language, film or pictures; desktop 16:9 and phone 9:16 versions; label AI pictures of real-looking people.

**Consequences for the packages below:**
- **G** makes layers *web material*, not just a PSD: full-frame aligned PNGs, plus a web export per layer (WebP with alpha,
  trimmed box + its offset, so CSS can place it) and names a page can use (`hero-layer-sky.webp`).
- **E** and G's pick edits produce **states**: same picture, one thing changed, pixel-aligned with the original. LINEAGE
  records `variantOf` so CD/WebDev know which files are states of one scene (cross-fade, scroll swap, hover).
- **L**'s guide teaches CD the website uses: hero planes, states, moves, exploded products, vectors for logos, desktop +
  phone crops, and the honesty rules (client photos stay real; reference photos for real places; label generated people).
- **scroll-craft** supplies the *page craft* (engine, devices, taste, feel, verification); Oskar supplies the *pictures*
  through Nano Banana 3 instead of scroll-craft's kie.ai (Seedream 5 + Kling 2.1) and its by-hand plates and cutouts.

## scroll-craft, researched (v0.3.1, 30 Sep 2026 — before Nano Banana 3, 8 Dec)
MIT. A Claude skill: interview → journey → grammar (8) → fingerprint gate → feeling curve with one peak → device score
(`scrub`, `pin`, `reveal`, `parallax`, `count`, …) → assets → one real HTML page on its engine (`scrollcraft.js` 1,283 lines,
`scrollcraft.css`, driven by `data-sc-*`) → verified by scrolling (`shoot.mjs`, Playwright, contact sheet). Its standing rule:
*dimensional layering is the baseline of a premium hero* — background, subject, foreground, atmosphere as separate planes.
What is pre-NB3 and what Oskar does instead:
| scroll-craft | Oskar with Nano Banana 3 |
|---|---|
| Stills: Seedream 5 Pro via kie.ai (`scripts/kie.mjs`, `KIE_AI_API_KEY`) | Oskar's image tools (Vertex `gemini-nano-banana-3`) |
| Plates and cutouts made one by one; "separately generated layers often need measured alignment"; "a generated checkerboard is not transparency" | **Split layers** from ONE picture: aligned by construction, hidden areas filled, real alpha; **clear background** natively |
| Product drifts between shots → pass `--ref` every time | Edit the same picture: the product stays pixel-identical (states) |
| Clips: Kling 2.1 via kie.ai, 5 s | Oskar's video: Gemini Omni Flash (3–10 s, first/last frame, extend to 40 s) — `CD-VIDEO-PROMPTING.md` |
| Text never baked into a picture | Stays: real markup. NB3 text edits are for logos and mockups, not page copy |
Kept as is: the engine, devices, taste, feel, uniqueness, verify, hero-depth's choreography and mobile art direction.
In Oskar: `skills/scroll-craft/` (upstream, untouched, pinned) + `skills/references/scroll-craft-oskar.md` (the overlay:
read first; replaces the asset pipeline, keeps everything else). CD and WebDev get one entry each in their SKILLS LIBRARY.

## The packages (Ralph's selection), with what already exists
| # | Package | Exists (uncommitted, 10 Dec) | To do | h |
|---|---|---|---|---|
| A | **Switch, safely**: model name, longer wait with fallback to the old model, file type from the answer, the ratio bug | model name, file type | at most 2 image calls in flight (queue); 429 backoff ~90 s jittered; plain pictures fall back to `gemini-nano-banana-2.1` after sustained 429s (NB3-only tasks wait and say so); the `** 16:9` ratio records (`chat-stream/route.ts:93`) | 2 |
| B | **Options through the whole path**: background, size, thinking, task, mask from workshop and agent tool to the request; every picture of an answer kept and recorded | client + routes mostly | MCP `generate_image`/`edit` tools take the options; every output part recorded in LINEAGE; `imageSize` always named for splits | 5 |
| C | **Cut out and Upscale** in IMAGE, with lineage; 8K to disk as it arrives | upscale task in client | two actions in the workshop; Upscale only on *generated* pictures (client photos: plain enlargement — L's mark); streaming write | 4 |
| E | **Edit inside a mask**: paint or pick; the model's cut-out as mask | MaskOverlay (paint) | "pick": mask from words / from a layer's alpha; base ≤ 2048 px a side; result recorded as a state (`variantOf`) | 6 |
| F | **Vector logo**: SVG stored, previewed, placed; Brand tab's Logo System uses it | SVG_LAYERING, preview, text editor | library tile + preview for .svg; Brand Logo System takes the SVG; place into canvas/pages | 3 |
| G | **Layers** as in section 01 + web export | split, storing, PSD writer, L1…LN solo bar | one tile + count; named tiles row; pick several; eye; edits on the pick; naming by the text model; a layer into any slot; Download › picture · PSD (written then) · layers; web export per layer; layers onto the canvas as a group | 10 |
| H | **Tone presets as Camera Raw recipes; one look for a set** | Camera Raw tool | the tone presets as recipes; Match Color across a page's photos | 5 |
| J | **Lay a model edit back into a large photo** (needs E) | — | crop around the mask → edit at ≤ 2048 → membrane (Laplace) blend back into the full photo (craft/image, PhotoCraft's inpaint idea) | 5 |
| K | **Sharpen, denoise, straighten, scans** — no model call | PhotoCraft develop has denoise + sharpen; crop-geom homography | four actions in the workshop through craft-image | 6 |
| L | **The prompting guide for CD** + website layers + scroll-craft reference; presets and looks callable by the agent; every picture marked client or generated | — | `CD-PROMPTING.md` image part replaced; new section "Layers are website material"; CD/WebDev skill entries; `creative-director-agent.md:709` ("Nano outputs JPG only") rewritten; `origin: client | generated` in LINEAGE | 5 |
| N | **Nightly run** | — | `agents/CONSULAR-NIGHTLY-AUDIT.md`: scroll-craft upstream vs its pin; the image model ids answer; after a PhotoCraft update the K/J/H actions still run | 1 |
| | | | | **≈ 52** |

Order: A → B → L (the guide and the mark, so CD can use what lands) → C → E → J → F → G → H → K → N. Commit after each,
only own files by name (other sessions' work sits in the same tree). Every package: `tsc`, vitest, a real Vertex call where
the model is involved, the screen in real Chrome where the UI changes.

## Risks
- Google's 429s (52 busy around 21 successes on 10 Dec): A first, or nothing else is testable.
- Splitting costs 113 s and $0.23: never automatic; progress shown.
- Upscale and whole-picture edits redraw: client photos are protected by the mark (L) and C's rule.
- Hub 2 GB: PSD WASM cap 36 MP, 8K streamed to disk.
