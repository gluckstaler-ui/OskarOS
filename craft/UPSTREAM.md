# Upstream pins

| Upstream | Commit | Checkout |
|---|---|---|
| storytold/figcraft | `e75a954` (1 Dec 2026) | `.upstream/figcraft` |
| storytold/photocraft | `e81eeb0` (1 Dec 2026) | `.upstream/photocraft` |
| storytold/craft-fonts | `16bbfc3` (30 Nov 2026) | `.upstream/craft-fonts` — the editor's built-in faces and UI font (Inter); FigCraft's `.cargo/config.toml` reads `../craft-fonts` |
| storytold/craft-libs | as each upstream's Cargo.lock pins it (FigCraft `d00725a7`, PhotoCraft `0b064039`; Camera Raw's rev in `image/Cargo.toml` follows PhotoCraft's) | via cargo |

`.upstream/` is a working checkout, not tracked by git: `build.sh` recreates it at the pins above.
Patches Oskar carries live in `figcraft-web/patches/` and are re-applied on every update.

Rules:
- Photos are always rendered by PhotoCraft's pin. `craft-develop` and `craft-develop-model` exist at both
  craft-libs pins in this workspace; a recipe's result depends on which one renders it.
- The two modules never hand a Rust type to each other: bytes and JSON only. 13 craft-libs crates exist
  in two versions here, and that rule is what makes one workspace possible.
- Toolchain: `rust-toolchain.toml` (1.100.0 + wasm32). `wasm-bindgen-cli` must equal the lockfile's
  `wasm-bindgen` exactly: FigCraft's lock has 0.2.129 (trunk fetches its own), ours resolves 0.2.130.

Taking an update is a work item, started from the Settings card that lists what changed on `main`:
rebuild, re-apply the patches, run the tests, compare sizes, walk and baseline open working copies
again, re-read stored recipes, then change the pin here.

The card's **Update** button runs `craft/update.sh <figcraft|photocraft> <sha>` (by hand works too):
it fetches, moves the pin in `build.sh`, rebuilds the editor and the design module, runs
`design/test/update-check.cjs` (the design module opens the test session's working copies, the editor
starts on the canvas page and shows the vibe at its widths, which walks it again), and keeps the new
build only if that passes. Otherwise the old pin and build come back from `.prev/`. On success this
table's row is rewritten and the previous build stays in `.prev/` until the next update. Working copies
walk again on their next open, because the editor's version is in their stamp. A patch that no longer
applies, or code that no longer compiles against it, stops the update; porting the patch is the work.
PhotoCraft's button only moves the pin. Camera Raw (`craft/image`, work package CR) is built from craft-libs
at PhotoCraft's pin, written in `craft/image/Cargo.toml`: after a PhotoCraft update, move that rev to the one in
`.upstream/photocraft/Cargo.lock`, re-read `crates/imaging/src/ui/raw_develop/controls.rs` and `mixer.rs` against
`lib/craft/camera-raw.ts` (the slider table is copied by hand), then `craft/build.sh image` and its tests
(`node craft/image/test/split-check.cjs <photo>`, `npx vitest run lib/craft`, `node craft/image/test/save-check.cjs`).
