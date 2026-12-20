# Upstream pins

| Upstream | Commit | Checkout |
|---|---|---|
| storytold/figcraft | `f533b99` (19 Dec 2026) | `.upstream/figcraft` |
| storytold/photocraft | `553f034` (19 Dec 2026) | `.upstream/photocraft` |
| storytold/craft-fonts | `a47c57f` (8 Dec 2026) | `.upstream/craft-fonts` — the editor's built-in faces and UI font (Inter); FigCraft's `.cargo/config.toml` reads `../craft-fonts` |
| storytold/craft-libs | as each upstream's Cargo.lock pins it (FigCraft `6086036b`, PhotoCraft `ed96b7f9`; Camera Raw's rev in `image/Cargo.toml` follows PhotoCraft's) | via cargo |

`.upstream/` is a working checkout, not tracked by git: `build.sh` recreates it at the pins above.
Patches Oskar carries live in `figcraft-web/patches/` and are re-applied on every update.

Rules:
- Photos are always rendered by PhotoCraft's pin. `craft-develop` and `craft-develop-model` exist at both
  craft-libs pins in this workspace; a recipe's result depends on which one renders it.
- The two modules never hand a Rust type to each other: bytes and JSON only. 13 craft-libs crates exist
  in two versions here, and that rule is what makes one workspace possible.
- Toolchain: `rust-toolchain.toml` (1.100.0 + wasm32). `wasm-bindgen-cli` must equal the lockfile's
  `wasm-bindgen` exactly: FigCraft's lock has 0.2.129 (trunk fetches its own), ours resolves 0.2.130.
- Every machine builds its own (Ralph, 1 Dec 2026; the Consular's nightly audit). Tools: rustup with
  wasm32, `wasm-bindgen` 0.2.130, `wasm-opt` 133, `trunk` 0.22.2 (the hub: `~/.cargo/bin`). A machine's
  build settings are `CARGO_BUILD_JOBS` / `CARGO_PROFILE_*` lines in its own `.env.local`; `build.sh`
  reads them at every run. Peak memory of the largest process, one job, measured on the MacBook 1 Dec 2026
  (the hub's account has 2 GB for everything, Oskar's server ≈ 0.25 GB of it):

  | build | setting | largest step | peak |
  |---|---|---|---|
  | design module | ours (`codegen-units = 1`, thin LTO) | rustc figcraft_engine | 2.1 GB |
  | design module | `CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16` | rustc figcraft_engine | 1.5 GB |
  | editor | FigCraft's `web-release` (fat LTO, 1 unit) | rustc figcraft_web | 4.6 GB |
  | editor | `…WEB_RELEASE_LTO=off`, `…_CODEGEN_UNITS=16` | wasm-bindgen | 2.0 GB (wasm-opt 1.5 GB, wasm 30.5 MB instead of 26.1) |

Taking an update is a work item, started from the Settings card that lists what changed on `main`:
rebuild, re-apply the patches, run the tests, compare sizes, re-read stored recipes, then change the pin here.

The card's **Update** button runs `craft/update.sh <figcraft|photocraft> <sha>` (by hand works too):
it fetches, fits Oskar's patches to the new version, moves the pin in `build.sh`, rebuilds the editor and the
design module, runs `design/test/update-check.cjs`, and keeps the new build only if that passes. Otherwise the
old pin, patches and build come back from `.prev/`. On success this table's row is rewritten and the previous
build stays in `.prev/` until the next update.

- **Patches.** A patch whose surroundings moved is merged and written back (`fitted:` in the log). Where FigCraft
  rewrote the lines a patch changes, the update stops and names the file (`doesn't fit:`); porting it is the work:
  a checkout of the new version, `git apply --3way`, solve, run `cargo test -p figcraft-ui-egui --lib present` and
  `cargo test -p figcraft-format --lib`, write the patch back, start the update again. To keep that rare: our lines
  go around FigCraft's code, never in place of it; what is ours alone goes into files of its own
  (`present/data.rs`, `host_catalog.rs`); nothing next to a line FigCraft changes often; no `Cargo.lock` in a patch.
- **The check.** The design module opens the test session's working copies; the editor starts on the canvas page;
  `present-board.html` and `present-deck.html` are converted on the new engine and played in Present beside the
  page itself: a click that opens a dialog and back, a hover, typing that filters, a card dragged to another list,
  a deck's keys, with the pictures compared after every step.
- **Working copies stay as they are** (3 Dec 2026). FigCraft's version is not part of a copy's stamp: the new editor
  opens what the old one saved. A copy is made again when its page or Oskar's converter (`PROTO_VERSION`) changed, and
  one with edits is never lost (`lib/canvas/open.ts` keepEdits).
- **The file format.** Since 3 Dec 2026 a layer inside a component's copy is saved as what differs from the component.
  Oskar reads `.figcraft` files itself (stamps, marks, fonts) in one place only: `lib/canvas/copy.ts` wholeLayers. An older FigCraft doesn't
  open a file saved that way: a machine that gets such files needs this version or a later one.

PhotoCraft's button only moves the pin. Camera Raw (`craft/image`, work package CR) is built from craft-libs
at PhotoCraft's pin, written in `craft/image/Cargo.toml`: after a PhotoCraft update, move that rev to the one in
`.upstream/photocraft/Cargo.lock`, re-read `crates/imaging/src/ui/raw_develop/controls.rs` and `mixer.rs` against
`lib/craft/camera-raw.ts` (the slider table is copied by hand), then `craft/build.sh image` and its tests
(`npx vitest run lib/craft`, `node craft/image/test/save-check.cjs`).

Camera Raw's live stage (`craft/image-gpu`, 18 Dec 2026) is PhotoCraft's own GPU develop (`crates/gpu`) at PhotoCraft's
pin: the photo at full size, every slider on every pixel, never a smaller copy (Ralph, 1 and 18 Dec 2026). Its patch
`image-gpu/patches/01` puts Calibration on the GPU, measures Dehaze from a table and keeps Shadows and Highlights'
result while later sliders move. After a PhotoCraft update: the craft-develop rev in `image-gpu/Cargo.toml` too, then
`craft/build.sh image-gpu` (it stops when the patch doesn't fit) and `image-gpu/test/` (`reference.cjs` renders on the
CPU, `against-cpu.js` compares in the browser: at most 1 of 255 off, 18 with Shadows and Highlights, whose CPU develop
filters a smaller copy; `timing.js`: at 5504 × 3072 a move takes 5 to 16 ms, Shadows and Highlights 260 ms).

The editor's selections (`craft/image-select`, 18 Dec 2026) are PhotoCraft's Object Selection and Quick Selection
(`crates/algo`, `segment`): IMAGE › EDIT outlines what lies under the pointer with them, in a worker. Plain GrabCut in a box
lost multicoloured things (a man without his head); so Oskar's text model draws a rough line round each thing in a crop
of its own (`outlinesIn`), well inside it is certain, far outside not, and the colours decide in between. After a
PhotoCraft update: `craft/build.sh image-select`, then look at a picture in `/test-ui/editor`. Natively:
`cargo build --release --bin select-test` (a thing in 5440 × 3060 takes 30 to 160 ms).
