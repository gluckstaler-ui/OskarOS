#!/bin/bash
# Builds Oskar's craft modules — on every machine of Oskar, each its own (Ralph, 1 Dec 2026; craft/update.sh).
#   craft/build.sh design   → scripts/craft/craft_design.js + craft_design_bg.wasm (Node, the canvas worker)
#   craft/build.sh editor   → public/__figcraft__/ (FigCraft's editor for the canvas page, with .br copies)
#   craft/build.sh image    → public/__craft_image__/ + scripts/craft-image/ + image/target/release/craft-image
#                             (PhotoCraft's Camera Raw filter: the preview worker, Node, the MacBook's native saves)
# The upstream checkouts in .upstream/ are recreated at the pins in UPSTREAM.md, with Oskar's patches.
set -euo pipefail
cd "$(dirname "$0")"
export PATH=/opt/homebrew/opt/rustup/bin:$HOME/.cargo/bin:$PATH   # rustup's toolchain, never Homebrew's cargo
# This machine's build settings, from its own .env.local at every run (no server restart): the hub's account
# has 2 GB for everything, so it sets CARGO_BUILD_JOBS and CARGO_PROFILE_* lines there (craft/UPSTREAM.md)
while IFS= read -r line; do export "$line"; done < <(grep -E '^CARGO_(BUILD_JOBS|PROFILE_[A-Z_]+)=[A-Za-z0-9_"-]+$' ../.env.local 2>/dev/null || true)

# SHA-1 on macOS (shasum) and Linux (sha1sum): the same VERSION stamps on every machine
sha1() { if command -v shasum >/dev/null 2>&1; then shasum; else sha1sum; fi; }
FIGCRAFT_PIN=4b31bcb
PHOTOCRAFT_PIN=4e8c36a
CRAFT_FONTS_PIN=a47c57f   # storytold/craft-fonts: the editor's UI font (Inter) and built-in faces; FigCraft's .cargo/config.toml reads ../craft-fonts

checkout() { # name pin
  local dir=".upstream/$1"
  if [ ! -d "$dir/.git" ]; then git clone -q "https://github.com/storytold/$1" "$dir"; fi
  git -C "$dir" cat-file -e "$2^{commit}" 2>/dev/null || git -C "$dir" fetch -q origin   # a pin newer than this clone
  if [ "$(git -C "$dir" rev-parse --short=7 HEAD)" != "$2" ]; then git -C "$dir" checkout -q "$2"; fi
}
patch_figcraft() { # all of Oskar's patches on a clean tree, in order; a tree that has exactly these stays (cargo goes by file times)
  local up=.upstream/figcraft p want
  want="$FIGCRAFT_PIN $(cat figcraft-web/patches/*.patch | sha1 | cut -c1-40)"
  if [ "$(cat "$up/.git/oskar-patched" 2>/dev/null)" = "$want" ] && ! git -C "$up" diff --quiet; then echo "already patched"; return; fi
  rm -f "$up/.git/oskar-patched"; git -C "$up" reset -q --hard; git -C "$up" clean -fdq
  for p in figcraft-web/patches/*.patch; do
    git -C "$up" apply "../../$p" || { echo "error: $p does not apply to figcraft@$FIGCRAFT_PIN" >&2; exit 1; }
    echo "patched: $p"
  done
  echo "$want" > "$up/.git/oskar-patched"
}
check_bindgen() { # the CLI must equal the lockfile's wasm-bindgen exactly, or it aborts
  local want have
  want=$(awk '/^name = "wasm-bindgen"$/{getline; gsub(/version = |"/, ""); print; exit}' Cargo.lock)
  have=$(wasm-bindgen --version | awk '{print $2}')
  if [ "$want" != "$have" ]; then echo "error: wasm-bindgen-cli $have, Cargo.lock wants $want (cargo install wasm-bindgen-cli --version $want --locked)" >&2; exit 1; fi
}

build_design() {
  checkout figcraft "$FIGCRAFT_PIN"; patch_figcraft; checkout craft-fonts "$CRAFT_FONTS_PIN"
  FIGCRAFT_COMMIT=$FIGCRAFT_PIN cargo build --release --target wasm32-unknown-unknown -p craft-design   # version() reports it
  check_bindgen
  rm -rf target/node && mkdir -p target/node
  wasm-bindgen --target nodejs --out-dir target/node target/wasm32-unknown-unknown/release/craft_design.wasm
  wasm-opt -Oz --enable-bulk-memory --enable-bulk-memory-opt --enable-nontrapping-float-to-int --enable-sign-ext \
    --enable-reference-types --enable-multivalue --enable-simd target/node/craft_design_bg.wasm -o target/node/opt.wasm
  mv target/node/opt.wasm target/node/craft_design_bg.wasm
  mkdir -p ../scripts/craft
  cp target/node/craft_design.js target/node/craft_design_bg.wasm ../scripts/craft/
  echo "design: $(wc -c < ../scripts/craft/craft_design_bg.wasm) bytes → scripts/craft/"
}

# FigCraft's editor for the canvas page (F1.1): the patched figcraft-web, built by trunk without file
# hashes (the page loads it with ?v=<VERSION>), Brotli copies beside each file, into public/__figcraft__/.
build_editor() {
  checkout figcraft "$FIGCRAFT_PIN"; patch_figcraft; checkout craft-fonts "$CRAFT_FONTS_PIN"
  local stage="$PWD/target/editor" out="$PWD/../public/__figcraft__"
  rm -rf "$stage"
  (cd .upstream/figcraft/apps/figcraft-web && trunk build --release --filehash=false --public-url /__figcraft__/ --dist "$stage")
  rm -f "$stage/.trunk-lock"
  find "$stage" \( -name '*.wasm' -o -name '*.js' \) -exec node ../ops/brotli.cjs {} +
  echo "$(git -C .upstream/figcraft rev-parse --short=7 HEAD)-$(cat figcraft-web/patches/*.patch | sha1 | cut -c1-7)" > "$stage/VERSION"
  cp figcraft-web/htaccess "$stage/.htaccess"   # LiteSpeed on the hub: wasm type, the .br copies, caching
  rm -rf "$out.new" && cp -R "$stage" "$out.new" && rm -rf "$out" && mv "$out.new" "$out"
  local wasm="$out/figcraft-web_bg.wasm"
  echo "editor $(cat "$out/VERSION"): $(wc -c < "$wasm") bytes, Brotli $(wc -c < "$wasm.br") → public/__figcraft__/"
}

# PhotoCraft's Camera Raw filter (work package CR): craft/image, its own workspace at PhotoCraft's craft-libs pin.
#   public/__craft_image__/  the browser's module and the preview worker (web/worker.js), with .br copies
#   scripts/craft-image/     the same module for Node (the hub's saves, CD's image_inspect)
#   image/target/release/craft-image  the native program the MacBook saves with (all cores)
build_image() {
  local stage="$PWD/image/target/out" out="$PWD/../public/__craft_image__" node="$PWD/../scripts/craft-image"
  local wasm="image/target/wasm32-unknown-unknown/release/craft_image.wasm"
  (cd image && cargo build --release --target wasm32-unknown-unknown && cargo build --release --bin craft-image)
  check_bindgen_image
  rm -rf "$stage" && mkdir -p "$stage/web" "$stage/node"
  wasm-bindgen --target web --out-dir "$stage/web" "$wasm"
  wasm-bindgen --target nodejs --out-dir "$stage/node" "$wasm"
  for d in web node; do
    wasm-opt -O3 --enable-bulk-memory --enable-bulk-memory-opt --enable-nontrapping-float-to-int --enable-sign-ext \
      --enable-reference-types --enable-multivalue --enable-simd "$stage/$d/craft_image_bg.wasm" -o "$stage/$d/opt.wasm"
    mv "$stage/$d/opt.wasm" "$stage/$d/craft_image_bg.wasm"
  done
  cp image/web/worker.js "$stage/web/"
  rm -f "$stage/web/"*.d.ts
  find "$stage/web" \( -name '*.wasm' -o -name '*.js' \) -exec node ../ops/brotli.cjs {} +
  echo "$(cat image/web/worker.js image/src/*.rs image/Cargo.lock | sha1 | cut -c1-7)" > "$stage/web/VERSION"
  cp figcraft-web/htaccess "$stage/web/.htaccess"
  rm -rf "$out.new" && cp -R "$stage/web" "$out.new" && rm -rf "$out" && mv "$out.new" "$out"
  mkdir -p "$node" && cp "$stage/node/craft_image.js" "$stage/node/craft_image_bg.wasm" image/node/develop.cjs "$node/"
  echo "image $(cat "$out/VERSION"): $(wc -c < "$out/craft_image_bg.wasm") bytes, Brotli $(wc -c < "$out/craft_image_bg.wasm.br") → public/__craft_image__/, scripts/craft-image/; native: $(image/target/release/craft-image version)"
}
check_bindgen_image() {
  local want have
  want=$(awk '/^name = "wasm-bindgen"$/{getline; gsub(/version = |"/, ""); print; exit}' image/Cargo.lock)
  have=$(wasm-bindgen --version | awk '{print $2}')
  if [ "$want" != "$have" ]; then echo "error: wasm-bindgen-cli $have, image/Cargo.lock wants $want" >&2; exit 1; fi
}

case "${1:-design}" in
  design) build_design ;;
  editor) build_editor ;;
  image) build_image ;;
  *) echo "usage: craft/build.sh design|editor|image" >&2; exit 2 ;;
esac
