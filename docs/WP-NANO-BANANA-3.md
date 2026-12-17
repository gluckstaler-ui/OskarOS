# WP — Nano Banana 3 in Oskar's IMAGE tab: implementation plan

Written 17 Dec 2026 (Opus 5.5) on Ralph's question "have you made an implementation plan on how to implement nano banana 3?"
— there was none. This plan turns the study of 10 Dec into work packages. Estimates are agent hours including tests and fixes.

## Sources (read these, not this summary, before building)
- **The target screen:** `public/proposals/nano-banana-3/prototype.html` — the whole IMAGE tab, clickable, 11 subtabs incl. the new
  **Layers**, real model answers per preset (fictional winery). Data: `proto-data.js` (subtabs, presets, old → new per preset).
- **The study:** `public/proposals/nano-banana-3/index.html` — rules for layers (section 01), presets (05), prompting (06).
  Section 07 ("already live", "822/822 tests") was written by another agent about code that was never committed or deployed — ignore it.
- **The prompting guide:** `public/proposals/nano-banana-3/prompting-guide-nb3.md`.
- **What Vertex really does** (measured 10 Dec): memory `oskar-nano-banana-3.md` and RESURRECTION 10 Dec, three passes.
  Working fields: `imageConfig.background: 'TRANSPARENT'`, `imageConfig.task: 'UPSCALE' | 'SVG_LAYERING'`, `imageConfig.imageSize`,
  `imageOutputOptions.mimeType`, `thinkingConfig.thinkingLevel`, mask edit with `imageMetadata.referenceType BASE_IMAGE | MASK`.
  More than 2 image calls at once → 429 (52 × "busy" around 21 successes). Mask base ≤ 2048 px a side. Upscale INVENTS (changed a
  real portrait's eye colour; further from the photo than a plain enlargement, 0.653 vs 0.809). Splitting a photo: 113 s, $0.23, no
  names, order not kept, `imageSize` must be named or layers come at 1K. Two layers + the whole photo in → two layers out in place.

## Where we stand (17 Dec, measured)
About 1,700 lines of NB3 code have been in the working tree **uncommitted since 10 Dec 16:54–17:17** (another agent, written
before the study's second and third pass, i.e. before the prototype and the preset lists existed). The Mac's dev server runs it:
Oskar on the Mac already calls `gemini-nano-banana-3` (`lib/gemini.ts:8`, `IMAGE_MODEL`). Not in git, not on the hub.
`tsc` passes with it; `lib/craft` 13/13 tests pass.

| Part | Files | Matches the prototype? |
|---|---|---|
| NB3 client: transparent, SVG_LAYERING, UPSCALE (image-only, MINIMAL thinking), masks, thinking level | `lib/gemini.ts` | yes, the base |
| Saving multi-part answers: raster, layered SVG + preview, layers `-layer-N.png` + composite + **PSD on arrival** | `lib/nb3-artifacts.ts` | PSD on arrival: no (16 MB each, outdated by the next layer change) |
| PSD writer + defringe (native + WASM, 36 MP cap on the hub) | `craft/image/src/psd.rs`, `lib/craft/psd-pack.ts` (+ test) | yes |
| Mask painting 1:1 | `components/image-mode/MaskOverlay.tsx` | yes, as "Paint area" |
| Bar under the picture: alpha checker, PSD download, Defringe button, Layer solo L1…LN, SVG text editor | `components/image-mode/Nb3ArtifactBar.tsx` | no: the prototype has named layer tiles, multi-pick, a Layers subtab, Download › three files, defringe always |
| Switches Out: Raster·PSD·SVG·Upscale, BG: Auto·Opaque·Alpha, Think: Fast·Std·Deep | `components/advanced/PromptEditor.tsx` | no: Result Picture·Layers·Vector, Background Solid·Clear, no Think switch |
| Preset badges, Brand SVG/PSD defaults | `lib/image-presets.ts`, `lib/brand-deliverables.ts`, `BrandingPanel.tsx` | partly; presets not yet cut to the prototype's lists |
| Routes | `app/api/generate-image`, `edit-image`, `mcp/generate-image`, `brand/generate` | yes, the base |

The same working tree also holds OTHER sessions' uncommitted work (canvas: `CanvasHost.tsx`, `lib/canvas/*`, `scripts/*-worker*`;
`agents/CD-MEMORY.md`, `docs/INSTITUTIONAL-MEMORY.md`, `craft/image-gpu/`, `scripts/deck-sheet.cjs`). P0 commits only the NB3 files.

## Decisions that are Ralph's (needed before P3)
- **D1 — the target screen:** `prototype.html` as it stands (Layers subtab, stack lower left, named tiles, click / ⌘-click picks,
  eye, Sends / Comes back line), or what changes.
- **D2 — the presets:** the prototype's lists — Generate 6, Edit 7, Layers 3, Compose 3, Brand 7 + Branded Mockup, Camera Raw
  6 looks, Layout 5 grids; Upscale and vector editing in View; Home Staging word for word.
- **D3 — PSD only at Download** (not written on arrival, as the uncommitted code does).
- **D4 — where a picture comes from:** every picture marked client or generated; the model may redraw its own pictures, never a
  client's (Upscale only on generated; a client photo gets a plain enlargement and edits only inside a painted area).
- **D5 — the prompting guide into `agents/CD-PROMPTING.md`**, and the "Nano outputs JPG only" rule
  (`agents/creative-director-agent.md:709`) rewritten.
- **D6 — 429s:** for a plain picture fall back to `gemini-nano-banana-2.1` after sustained "busy"; NB3-only tasks (clear
  background, layers, vector, mask) wait and say so.

## Work packages
| # | What | Done when | Agent h |
|---|---|---|---|
| P0 | **Secure what runs.** Review the NB3 diff, split it from the other sessions' work, smoke-test on Vertex (generate, clear background, vector, layers, mask edit, upscale), commit + push the NB3 files only. | the code the Mac runs is in git; each smoke call's result saved | 1.5 |
| P1 | **Reliability.** At most 2 image calls in flight (a queue, all routes and the MCP tool); jittered backoff ~90 s; D6 fallback; mask base scaled to ≤ 2048 px and the patch set back into the full photo (PhotoCraft); the `** 16:9` ratio records (`chat-stream/route.ts:93`); thinking level set by the preset. | 6 calls at once finish without a failed card; a 24 MP mask edit returns at 24 MP | 3 |
| P2 | **Client or generated** (D4). A mark per picture in the session's image record (the existing manifest, no new store); tile corner shows it; Upscale offered only on generated; enlargement for client photos. | a client photo never goes to `UPSCALE`; test on both kinds | 2 |
| P3 | **A layered picture** (D3). One record entry: names, order, switched-off; one PNG per layer at full frame; the flat picture recomposited locally on any change; layers named by the text model (≥ 2,000 output tokens, ~13 s); `imageSize` always named; PSD written at Download only (`craft-image pack-psd`, 38 ms); delete removes the whole bundle. | split → named layers on disk + one record entry; switching a layer off rewrites the flat PNG without a model call | 4 |
| P4 | **The Layers subtab** (D1), as in the prototype: stack lower left, click / ⌘-click / Shift-click picks, dim / hide / show the rest, eye, drag + arrow-nudge, fade, merge, duplicate, delete, save as picture — all local; recolour / replace / add go to the model with the "Sends … Comes back …" line (replace sends the whole picture along); Camera Raw shows the same stack; a layer fills Compose / Layout / Video slots; library: one tile + count. | every action of the prototype's Layers subtab works on a real split photo, local ones without a call | 8 |
| P5 | **Plain switches.** Result Picture·Layers·Vector, Background Solid·Clear, Paint area; Think switch removed; defringe after every clear result; Download › picture · Photoshop file · layers; the L1…LN bar replaced by P4's tiles. | the IMAGE tab's controls read as the prototype's | 1.5 |
| P6 | **Presets** (D2). Cut `lib/image-presets.ts` to the prototype's lists with its texts (`proto-data.js`); the six tone presets become Camera Raw looks (slider settings); grids in Layout; Branded Mockup new; Home Staging unchanged. | each preset of the prototype produces its kind of answer on Vertex once | 4 |
| P7 | **View.** A vector logo shows its words, colours and groups as fields (retype a word without the model — the uncommitted SVG text editor moves here); Upscale to 4K for generated pictures only. | retype a word in a logo SVG, saved, no call | 3 |
| P8 | **The Creative Director** (D5). Guide into `CD-PROMPTING.md`; `creative-director-agent.md:709` rewritten (clear background and vector are native now, no slice-key-crop chains); CD names the things to split. | a CD turn asks for a transparent logo and gets one in one call | 1.5 |
| P9 | **Proof and ship.** Run Ralph's real top jobs (study section "Your Use") end to end; screenshot every subtab in real Chrome against the prototype; hub: PSD WASM cap, 8K written to disk in a stream; deploy when the hub is free to deploy to. | screenshots side by side; hub serves it | 3 |
| | | | **≈ 31.5** |

Order: P0 → P1 → P2 now (no decision needed beyond D4/D6, and P0 makes what already runs safe); P3 → P7 after D1–D3;
P8 after D5; P9 last.

## Risks
- Google's launch-week 429s may last; P1 is what makes NB3 usable at all.
- Splitting is slow (113 s per photo) and costs $0.23: the Layers subtab must show progress and never split without being asked.
- Upscale and whole-picture edits redraw: D4 is the guard for client photos.
- The hub has 2 GB: PSD packing stays capped (36 MP on WASM), 8K answers (~60 MB JSON) go to disk without copies in memory.
