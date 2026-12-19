#!/bin/bash
# Takes an upstream update (decision D6). Started by admin › Settings › Upstream › Update, or by hand;
# runs on every machine of Oskar — the MacBook, the hub, the mini — each updating its own build in its nightly
# audit under its agent's eye (Ralph, 1 Dec 2026); the tools and each machine's build settings are in craft/UPSTREAM.md.
#   craft/update.sh figcraft <sha>    fetch → new pin → rebuild the editor and the design module →
#                                     craft/design/test/update-check.cjs → keep it, or put the old pin and
#                                     the old build back
#   craft/update.sh photocraft <sha>  fetch → new pin (Camera Raw's craft-libs rev moves by hand, see UPSTREAM.md)
# The admin route writes the output to craft/.update.log; craft/.update.lock/ exists while a run lasts.
# The last line is always `__UPDATE_DONE__ <code>` (0 = kept).
set -uo pipefail
cd "$(dirname "$0")"

repo="${1:-}"; new="${2:-}"
case "$repo" in
  figcraft) var=FIGCRAFT_PIN; name=FigCraft ;;
  photocraft) var=PHOTOCRAFT_PIN; name=PhotoCraft ;;
  *) echo "usage: craft/update.sh figcraft|photocraft <sha>"; echo "__UPDATE_DONE__ 2"; exit 2 ;;
esac
if ! [[ "$new" =~ ^[0-9a-f]{7}$ ]]; then echo "error: the new pin is 7 hex digits"; echo "__UPDATE_DONE__ 2"; exit 2; fi
# a lock whose run is gone (killed: no EXIT trap ran) is taken over, or no update would ever run again
if [ -d .update.lock ] && ! kill -0 "$(cat .update.lock/pid 2>/dev/null || echo 0)" 2>/dev/null; then echo "taking over the lock of a run that is gone (pid $(cat .update.lock/pid 2>/dev/null))"; rm -rf .update.lock; fi
if ! mkdir .update.lock 2>/dev/null; then echo "error: an update is already running (craft/.update.lock)"; echo "__UPDATE_DONE__ 3"; exit 3; fi
echo $$ > .update.lock/pid
# The app that started us must stay up while we build: on the hub LiteSpeed ends an app 300 s after its last
# request, and with it everything it started — this run too (12 Dec: killed mid-compile, no rollback, pin moved).
( while sleep 60; do curl -s -o /dev/null -m 20 "${OSKAR_BASE:-http://localhost:${PORT:-3000}}/api/dream"; done ) &
keepalive=$!
trap 'kill $keepalive 2>/dev/null; rm -rf .update.lock' EXIT
# A Mac stays awake for as long as this run lasts, display included (the test below needs it).
command -v caffeinate >/dev/null 2>&1 && caffeinate -dims -w $$ &
# The build gives way to whoever is at the machine: on 16 Dec 2026 it ran at load 350 beside a game in front.
# Everything this run starts (cargo, rustc, wasm-opt, Chrome) takes the lowered priority with it.
renice 10 -p $$ >/dev/null 2>&1 || true

old=$(sed -n "s/^$var=\([0-9a-f]\{7\}\).*/\1/p" build.sh)
echo "UPDATE $repo $old $new $(date -u +%Y-%m-%dT%H:%M:%SZ)"
if [ -z "$old" ]; then echo "FAILED: no $var in craft/build.sh"; echo "__UPDATE_DONE__ 1"; exit 1; fi
if [ "$old" = "$new" ]; then echo "$name is already at $new."; echo "__UPDATE_DONE__ 0"; exit 0; fi

phase() { echo; echo "=== $* ==="; }
mib() { if [ -f "$1" ]; then awk -v b="$(wc -c < "$1")" 'BEGIN { printf "%.1f MiB", b / 1048576 }'; else echo "—"; fi; }
# GNU sed (Linux: the hub, the mini) and BSD sed (macOS) take -i differently
sedi() { if sed --version >/dev/null 2>&1; then sed -i "$@"; else sed -i '' "$@"; fi; }
set_pin() { sedi "s/^$var=$1/$var=$2/" build.sh; }
upstream_md() { # the pin's row in UPSTREAM.md: commit and its date
  local d; d=$(LC_ALL=C git -C ".upstream/$repo" log -1 --format=%cd --date=format:'%-d %b %Y' "$1")
  sedi "s#^| storytold/$repo | \`[0-9a-f]*\` ([^)]*)#| storytold/$repo | \`$1\` ($d)#" UPSTREAM.md
}
stand_on() { # drop our patches (build.sh puts them back), fetch main, check out $1
  if [ ! -d ".upstream/$repo/.git" ]; then git clone -q "https://github.com/storytold/$repo" ".upstream/$repo" || return 1; fi
  git -C ".upstream/$repo" reset -q --hard && git -C ".upstream/$repo" clean -fdq \
    && git -C ".upstream/$repo" fetch -q origin main && git -C ".upstream/$repo" checkout -q "$1"
}

fit_patches() { # Oskar's patches on FigCraft $1: one whose surroundings moved is merged and written back; the same lines rewritten on both sides stop the update
  local up=.upstream/figcraft p before
  # the old pin's patched files into git's store first: the merge starts from them (patches already written for $1 by hand need none)
  git -C "$up" checkout -q "$old" && for p in figcraft-web/patches/*.patch; do git -C "$up" apply --index "../../$p" 2>/dev/null || break; done
  git -C "$up" reset -q --hard && git -C "$up" checkout -q "$1" || return 1
  for p in figcraft-web/patches/*.patch; do
    before=$(git -C "$up" write-tree)
    if git -C "$up" apply --index "../../$p" 2>/dev/null; then echo "fits: $p"
    elif git -C "$up" apply --3way "../../$p" >/dev/null 2>&1; then git -C "$up" diff "$before" "$(git -C "$up" write-tree)" > "$p"; echo "fitted: $p (its surroundings moved)"
    else echo "doesn't fit: $p — FigCraft rewrote the same lines in:"; git -C "$up" diff --name-only --diff-filter=U; return 1; fi
  done
  # a key Oskar's patches add that FigCraft now has too: the build only warns, and English is left out (19 Dec 2026, "Library")
  local twice; twice=$(awk '/^\[/{t=$0} /^"/{k=$0; sub(/" = .*/,"\"",k); if(seen[t k]++) print k}' "$up/crates/ui-egui/locales/en.toml")
  if [ -n "$twice" ]; then echo "doesn't fit: locales/en.toml has these keys twice, take Oskar's line out of its patch: $twice"; return 1; fi
  git -C "$up" reset -q --hard
}

if [ "$repo" = photocraft ]; then
  phase "fetch PhotoCraft $new"
  stand_on "$new" || { echo "FAILED: git could not reach PhotoCraft $new"; echo "__UPDATE_DONE__ 1"; exit 1; }
  phase "new pin"
  set_pin "$old" "$new"; upstream_md "$new"
  echo "PhotoCraft $old → $new in craft/build.sh and craft/UPSTREAM.md."
  echo "Camera Raw (craft/image) stays on craft-libs $(sed -n 's/.*rev = "\([0-9a-f]\{7\}\).*/\1/p' image/Cargo.toml | head -1) until its rev in craft/image/Cargo.toml is moved to the one in .upstream/photocraft/Cargo.lock, then craft/build.sh image and craft/image/test/."
  echo "__UPDATE_DONE__ 0"; exit 0
fi

ed_before=$(mib ../public/__figcraft__/figcraft-web_bg.wasm.br)
de_before=$(mib ../scripts/craft/craft_design_bg.wasm)

phase "keep the current build aside"
rm -rf .prev && mkdir -p .prev \
  && cp -R ../public/__figcraft__ .prev/__figcraft__ && cp -R ../scripts/craft .prev/craft && cp -R figcraft-web/patches .prev/patches && cp Cargo.toml Cargo.lock .prev/ \
  || { echo "FAILED: could not copy the current build to craft/.prev/"; echo "__UPDATE_DONE__ 1"; exit 1; }
echo "editor, design module and patches copied to craft/.prev/"

restore() {
  phase "put FigCraft $old back"
  set_pin "$new" "$old"
  rm -rf ../public/__figcraft__ && cp -R .prev/__figcraft__ ../public/__figcraft__
  rm -rf ../scripts/craft && cp -R .prev/craft ../scripts/craft
  rm -rf figcraft-web/patches && cp -R .prev/patches figcraft-web/patches
  cp .prev/Cargo.toml .prev/Cargo.lock .
  git -C .upstream/figcraft reset -q --hard; git -C .upstream/figcraft clean -fdq; git -C .upstream/figcraft checkout -q "$old"
  echo "pin, patches, editor and design module are back at $old"
}
fail() { echo; echo "FAILED: $*"; restore; echo "__UPDATE_DONE__ 1"; exit 1; }

phase "fetch FigCraft $new"
stand_on "$new" || fail "git could not reach FigCraft $new"
phase "Oskar's patches on $new"
fit_patches "$new" || fail "a patch of Oskar's doesn't fit FigCraft $new"
set_pin "$old" "$new"

phase "build the editor (several minutes)"
bash build.sh editor || fail "the editor didn't build at $new (a patch that no longer applies is named above)"

phase "build the design module"
# the library versions FigCraft itself is built and tested with, its own krilla among them; cargo drops what the module doesn't use
cp .upstream/figcraft/Cargo.lock Cargo.lock
krilla=$(sed -n 's/^krilla = { git.*rev = "\([0-9a-f]*\)".*/\1/p' .upstream/figcraft/Cargo.toml)
[ -n "$krilla" ] && sedi "s/^\(krilla = { git.*rev = \"\)[0-9a-f]*/\1$krilla/" Cargo.toml
bash build.sh design || fail "the design module didn't build at $new"

phase "test"
# Headless Chrome draws no frame while the Mac's display sleeps, and the editor answers only between frames: on
# 15 Dec 2026 the check stood at «Loading fonts…» for five minutes on a build that was fine. -u wakes the display.
command -v caffeinate >/dev/null 2>&1 && caffeinate -u -t 2
node design/test/update-check.cjs --base="${OSKAR_BASE:-http://localhost:${PORT:-3000}}" || fail "the update check failed (see above)"

phase "keep"
upstream_md "$new"
echo "FigCraft $old → $new"
echo "editor (Brotli): $ed_before → $(mib ../public/__figcraft__/figcraft-web_bg.wasm.br)"
echo "design module: $de_before → $(mib ../scripts/craft/craft_design_bg.wasm)"
echo "Working copies stay as they are (lib/canvas/stamp.ts)."
echo "The previous build stays in craft/.prev/ until the next update. Not deployed."
echo "__UPDATE_DONE__ 0"
