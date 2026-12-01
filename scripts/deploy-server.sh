#!/usr/bin/env bash
# ============================================================================
# scripts/deploy-server.sh — reliable codebase deploy to awesome-ux.ch.
# (WP-28 "Sync Codebase" / the fix for WP-BUG-BUILD-SKEW.)
#
# WHY THIS EXISTS — two brittleness bugs this session, both fixed here:
#
#  1. THE TRANSPORT IS rsync, INCREMENTAL — only content-changed files move.
#     History: an early attempt blamed rsync for "dropping new files", switched
#     to tar, then tar's single stream DIED on big payloads (and re-shipped the
#     WHOLE .next every deploy). The real culprit was never rsync — it was macOS
#     bsdtar's *pax* format mangling turbopack's `[root-of-the-server]__hash._.js`
#     bracket names. rsync copies by EXACT name and lands new files fine (proven
#     on this box; the cPanel/Imunify scanner does NOT eat rsync'd files).
#     We use `--checksum` (compare by content hash, NOT mtime — a fresh build has
#     all-new mtimes, which would otherwise re-send everything) so ONLY genuinely
#     changed files transfer. NOTE: macOS ships `openrsync`; it supports
#     -rltz/--checksum/--partial/--out-format but NOT `--info=progress2` (use
#     `--progress`).
#
#  2. BUILDING IN THE LIVE DEV DIR clobbers the running `next dev`'s `.next`
#     AND re-hammers Google Fonts (rate-limit). FIX: build in an ISOLATED copy,
#     never the working dir.
#
# Plus a route-PARITY gate: every source route must be present in the artifact
# before we ship — fail loudly on drift (the old `/api/claude-code` 404 skew).
#
# Usage:  bash scripts/deploy-server.sh
# ============================================================================
set -euo pipefail

# --- config -----------------------------------------------------------------
KEY="${OSKAR_DEPLOY_KEY:-$HOME/.ssh/oskar_key}"
SSH_PORT="${OSKAR_DEPLOY_PORT:-21098}"
HOST="${OSKAR_DEPLOY_HOST:-aweseybn@198.177.120.118}"
REMOTE_ROOT="${OSKAR_DEPLOY_ROOT:-webbuilder}"        # ~/webbuilder on the box
PUBLIC_URL="${OSKAR_DEPLOY_URL:-https://awesome-ux.ch}"
MAIN="$(cd "$(dirname "$0")/.." && pwd)"             # the live working copy
SSH=(ssh -i "$KEY" -p "$SSH_PORT" -o BatchMode=yes -o ServerAliveInterval=30 -o LogLevel=ERROR)

say() { printf '\n\033[1;36m=== %s\033[0m\n' "$*"; }

# --- 1. isolated build copy (NEVER build in the live dir) --------------------
# Copy the WORKING TREE (incl. uncommitted changes — so we deploy exactly what's
# on disk, not just HEAD) into a temp dir, minus the heavy/generated dirs. Link
# node_modules in so the build resolves. The live `.next` is never touched →
# your running `next dev` keeps its build + font cache.
WT="$(mktemp -d "${TMPDIR:-/tmp}/oskar-deploy.XXXXXX")"
# One deploy at a time, from any machine (2026-12-01: a SYNC-panel run and a terminal run overlapped; both
# staged into the hub's .next.incoming → a mixed build served 500, then the second swap left the hub with
# no .next). The lock is a folder on the hub; a lock older than an hour is a dead run's and is taken over.
LOCK="$REMOTE_ROOT/.deploy.lock"
locked=false
cleanup() {
  rm -rf "$WT"
  if $locked; then "${SSH[@]}" "$HOST" "rm -rf ~/$LOCK" </dev/null || true; fi
}
trap cleanup EXIT
if ! "${SSH[@]}" "$HOST" "cd ~ && { [ -d $LOCK ] && [ -n \"\$(find $LOCK -maxdepth 0 -mmin +60)\" ] && rm -rf $LOCK; mkdir $LOCK 2>/dev/null; }" </dev/null; then
  echo "DEPLOY ALREADY RUNNING: ~/$LOCK exists on the hub (since $("${SSH[@]}" "$HOST" "stat -c %y ~/$LOCK 2>/dev/null | cut -c1-19" </dev/null)). Wait for it to finish."
  exit 1
fi
locked=true

# --- version: a number WE set; the deploy only READS it ---------------------
# The version lives in db/version.json (gitignored runtime state) — NOT package.json.
# It is DELIBERATE: we set the number, the deploy reads it and ships it, and it
# NEVER auto-bumps. To release a new version, set the number in db/version.json
# first; otherwise every deploy ships the same one (e.g. stays at 1.0.2).
say "read version (db/version.json — set by hand, never auto-bumped)"
release="$(node -p "require('$MAIN/db/version.json').version" 2>/dev/null || echo 0.0.0)"
echo "  version → v$release"

say "stage working tree → $WT"
# Respect .gitignore (skips node_modules/.next/Winery/Fonts/media/… without a
# brittle blocklist) + drop the few non-source things the build doesn't need.
rsync -a --filter=':- .gitignore' \
  --exclude='.git' --exclude='node_modules' --exclude='.next' \
  --exclude='public' --exclude='db' \
  --exclude='118bbuilder' --exclude='CRMxterritoryxfathom' \
  "$MAIN/" "$WT/"
# node_modules: turbopack REJECTS a symlink that points out of the build root, so
# clone it (APFS copy-on-write → fast, and real files). Fall back to a full copy.
say "clone node_modules into the copy"
cp -Rc "$MAIN/node_modules" "$WT/node_modules" 2>/dev/null || cp -R "$MAIN/node_modules" "$WT/node_modules"

say "npm run build (in the copy — your dev server's .next + font cache are untouched)"
# Force NODE_ENV=production. When this script is spawned by the admin SYNC panel,
# the parent is `next dev` (NODE_ENV=development) and the child inherits that env.
# `next build` then runs production static-gen code against dev-mode React, which
# makes `useContext` return null on /_global-error and aborts the build. `unset`
# first so the `env` assignment isn't shadowed by an inherited value.
( cd "$WT" && unset NODE_ENV && NODE_ENV=production npm run build )

# stamp the deployed version → lands at ~/webbuilder/.next/DEPLOY_VERSION on the
# hub so the SYNC-panel "Codebase" indicator can report it (WP-28). The spoke
# never has this file (only the deploy writes it, into the copy) → spoke uses
# live git, hub uses the stamp; the indicator diffs the two.
ver="$(git -C "$MAIN" rev-parse --short HEAD 2>/dev/null || echo unknown)"
dirty=false; [ -n "$(git -C "$MAIN" status --porcelain 2>/dev/null)" ] && dirty=true
# $release was read from db/version.json above. db/ isn't shipped to the hub, so
# stamp it here → the hub reports the version, not just the commit.
printf '{"release":"%s","version":"%s","dirty":%s,"builtAt":"%s"}\n' "$release" "$ver" "$dirty" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$WT/.next/DEPLOY_VERSION"
echo "  stamped DEPLOY_VERSION: v$release ($ver, dirty=$dirty)"

# --- 2. route-parity gate (source routes must all be in the artifact) -------
say "route-parity gate"
missing=0
while IFS= read -r src; do
  rel="${src#"$WT"/app/}"; rel="${rel%/route.ts}"
  built="$WT/.next/server/app/${rel}/route.js"
  if [ ! -f "$built" ]; then echo "  MISSING in artifact: app/${rel}/route.ts"; missing=$((missing+1)); fi
done < <(find "$WT/app" -name route.ts)
if [ "$missing" -gt 0 ]; then echo "PARITY FAIL: $missing source route(s) not in the build — aborting."; exit 1; fi
echo "  ok — every source route is in the build"

# --- 3. ship .next via rsync — INCREMENTAL (only content-changed files) ------
# --checksum, not mtime: a fresh build re-stamps every mtime, so without it
# rsync would re-send the whole .next. With it, ONLY files whose CONTENT changed
# since the last deploy go over the wire — and the panel's SYNC_FILE stream then
# shows exactly what changed, nothing more.
RSH="ssh -i $KEY -p $SSH_PORT -o BatchMode=yes -o ServerAliveInterval=30 -o LogLevel=ERROR"
# Stage into a hardlink-CLONE of the live build, NEVER the live .next itself.
# `cp -al` clones it instantly (same fs, shared inodes, ~no extra disk); rsync
# then writes only changed content into the clone via temp+rename, so changed
# files land on FRESH inodes and the live .next is never mutated. The running
# worker keeps a complete, consistent build for the whole transfer — no more
# mid-flight "Cannot find module" from chunks added/deleted under it.
say "ship .next → staging clone (live build untouched during transfer)"
"${SSH[@]}" "$HOST" "cd $REMOTE_ROOT && rm -rf .next.incoming && { cp -al .next .next.incoming 2>/dev/null || mkdir -p .next.incoming; }"
rsync -rltz --checksum --no-perms --omit-dir-times --partial --exclude='cache/' \
  --delete \
  --progress --out-format='SYNC_FILE %n' \
  -e "$RSH" "$WT/.next/" "$HOST:$REMOTE_ROOT/.next.incoming/"
echo extract-done

# ship the Scout-capture worker (esbuild bundle, built by prebuild in $WT). It
# lives in scripts/, NOT .next, so the rsync above doesn't carry it. The Next
# server spawns it (lib/capture-spawn) to run puppeteer out of the bundler's reach.
if [ -f "$WT/scripts/capture-worker.cjs" ]; then
  "${SSH[@]}" "$HOST" "mkdir -p $REMOTE_ROOT/scripts" 2>/dev/null || true
  < "$WT/scripts/capture-worker.cjs" "${SSH[@]}" "$HOST" "cat > ~/$REMOTE_ROOT/scripts/capture-worker.cjs"
  echo "shipped scripts/capture-worker.cjs"
fi

# the canvas worker (F2: esbuild bundle from prebuild in $WT) and the design module it loads
# (scripts/craft/, built on the MacBook by `craft/build.sh design` — the hub has no Rust). The
# 28 MB module goes only when its checksum differs.
for w in canvas-worker.cjs ds-worker.cjs; do   # ds-worker: the design-system file worker (lib/canvas/ds-runner.ts)
  [ -f "$WT/scripts/$w" ] || continue
  < "$WT/scripts/$w" "${SSH[@]}" "$HOST" "cat > ~/$REMOTE_ROOT/scripts/$w"
  echo "shipped scripts/$w"
done
if [ -f "$MAIN/scripts/craft/craft_design_bg.wasm" ]; then
  "${SSH[@]}" "$HOST" "mkdir -p $REMOTE_ROOT/scripts/craft" </dev/null
  for f in craft_design.js craft_design_bg.wasm; do
    want="$(shasum -a 256 < "$MAIN/scripts/craft/$f" | cut -c1-64)"
    have="$("${SSH[@]}" "$HOST" "sha256sum ~/$REMOTE_ROOT/scripts/craft/$f 2>/dev/null | cut -c1-64" </dev/null || true)"
    if [ "$want" != "$have" ]; then
      < "$MAIN/scripts/craft/$f" "${SSH[@]}" "$HOST" "cat > ~/$REMOTE_ROOT/scripts/craft/$f"
      echo "shipped scripts/craft/$f"
    fi
  done
fi
# Camera Raw for Node (work package CR): scripts/craft-image/, built by `craft/build.sh image`. The hub
# saves with it (one thread, photos up to 12 MP; the MacBook saves natively). Only files that differ go.
if [ -f "$MAIN/scripts/craft-image/craft_image_bg.wasm" ]; then
  "${SSH[@]}" "$HOST" "mkdir -p $REMOTE_ROOT/scripts/craft-image" </dev/null
  for f in craft_image.js craft_image_bg.wasm develop.cjs; do
    want="$(shasum -a 256 < "$MAIN/scripts/craft-image/$f" | cut -c1-64)"
    have="$("${SSH[@]}" "$HOST" "sha256sum ~/$REMOTE_ROOT/scripts/craft-image/$f 2>/dev/null | cut -c1-64" </dev/null || true)"
    if [ "$want" != "$have" ]; then
      < "$MAIN/scripts/craft-image/$f" "${SSH[@]}" "$HOST" "cat > ~/$REMOTE_ROOT/scripts/craft-image/$f"
      echo "shipped scripts/craft-image/$f"
    fi
  done
fi

# ship the plain-Node CRM + ops tools the hub runs outside Next (refactor
# Part 2, 2026-11-23): its cron (ops/nightly-audit.sh → crm-backup.mjs), the
# merge go-live (crm-snapshot / crm-fingerprint / crm-apply-merge) and the
# sync key (sync-token.mjs). The hub has no tsx; these need only node.
"${SSH[@]}" "$HOST" "mkdir -p $REMOTE_ROOT/scripts $REMOTE_ROOT/ops" 2>/dev/null || true
for f in scripts/crm-fingerprint.mjs scripts/crm-snapshot.mjs scripts/crm-apply-merge.mjs scripts/crm-backup.mjs scripts/sync-token.mjs ops/nightly-audit.sh ops/hub-chrome-check.sh ops/oskar-check.sh; do
  [ -f "$WT/$f" ] || continue
  < "$WT/$f" "${SSH[@]}" "$HOST" "cat > ~/$REMOTE_ROOT/$f"
  echo "shipped $f"
done

# The agents' instructions (agents/*.md, WP-MAIN-REFACTOR-001 item 9): until 1 Dec 2026 no deploy shipped
# them, so the hub's CD and WebDev worked from May/June texts and its CONSULAR-agent.md was a hand-edited
# copy. Every tracked agents/*.md now ships — but a hub copy is overwritten only when it is a version the
# repository once had (merely stale). A copy edited ON the hub (the Consular keeps its own file) is kept
# and named in capitals: merge it into the repository first, then deploy.
say "agents/*.md (the agents' instructions)"
"${SSH[@]}" "$HOST" "mkdir -p ~/$REMOTE_ROOT/agents" </dev/null
hub_agents="$("${SSH[@]}" "$HOST" "cd ~/$REMOTE_ROOT/agents && sha256sum *.md 2>/dev/null" </dev/null || true)"
for f in $(cd "$MAIN" && git ls-files agents | grep -E '^agents/[^/]+\.md$'); do
  name="$(basename "$f")"
  want="$(shasum -a 256 < "$MAIN/$f" | cut -c1-64)"
  have="$(printf '%s\n' "$hub_agents" | awk -v n="$name" '$2==n {print $1}')"
  [ "$want" = "$have" ] && continue
  if [ -n "$have" ]; then
    known=""
    for rev in $(cd "$MAIN" && git rev-list HEAD -- "$f"); do
      [ "$(cd "$MAIN" && git show "$rev:$f" 2>/dev/null | shasum -a 256 | cut -c1-64)" = "$have" ] && { known=1; break; }
    done
    if [ -z "$known" ]; then echo "  AGENT FILE EDITED ON THE HUB: $f — kept there; merge it into the repository, then deploy"; continue; fi
  fi
  < "$MAIN/$f" "${SSH[@]}" "$HOST" "cat > ~/$REMOTE_ROOT/$f"
  echo "  shipped $f"
done

# Chrome's two missing system libraries (ops/hub-lib/README.md): the hub has no at-spi2 and a user can't
# install it. Until 1 Dec 2026 a hand copy in ~/lib, undocumented. Every deploy now puts them there when
# missing or different, sets the sonames, and checks that the Chrome puppeteer uses (Scout's captures)
# finds every library and starts. A failure is printed in capitals; Oskar itself still deploys.
say "Chrome's libraries in ~/lib (Scout's captures)"
"${SSH[@]}" "$HOST" "mkdir -p ~/lib" </dev/null
for f in libatk-bridge-2.0.so.0.0.0 libatspi.so.0.0.1; do
  want="$(shasum -a 256 < "$MAIN/ops/hub-lib/$f" | cut -c1-64)"
  have="$("${SSH[@]}" "$HOST" "sha256sum ~/lib/$f 2>/dev/null | cut -c1-64" </dev/null || true)"
  if [ "$want" != "$have" ]; then
    < "$MAIN/ops/hub-lib/$f" "${SSH[@]}" "$HOST" "cat > ~/lib/$f && chmod 755 ~/lib/$f"
    echo "  shipped ~/lib/$f"
  fi
done
"${SSH[@]}" "$HOST" "cd ~/lib && ln -sfn libatk-bridge-2.0.so.0.0.0 libatk-bridge-2.0.so.0 && ln -sfn libatspi.so.0.0.1 libatspi.so.0" </dev/null
"${SSH[@]}" "$HOST" "bash ~/$REMOTE_ROOT/ops/hub-chrome-check.sh" </dev/null | sed 's/^/  /' || true

# ship the top-level public/ static assets (admin-topbar.js, crm.html, admin.html,
# _shell.{js,css}, overlays, source maps, etc.). Until 2026-06-25 the deploy only
# rsync'd .next/ and one specific flight-deck.jsx — every other top-level public
# file drifted on the server until manually patched. -d/--dirs copies the dir
# entries themselves WITHOUT recursing, which is exactly what we want: top-level
# files transfer, session/test/upload subdirs (2026-*, generated*, uploads/,
# vibes/, __studio-save-e2e__/, _diag_/, _probe/, test-session-*, etc.) are
# untouched. Server-side session data is therefore safe from this rsync.
say "ship public/ top-level files (no recursion into session dirs)"
"${SSH[@]}" "$HOST" "mkdir -p $REMOTE_ROOT/public"
rsync -ltz --checksum --no-perms --omit-dir-times --partial \
  --dirs --exclude='.DS_Store' \
  --progress --out-format='SYNC_FILE %n' \
  -e "$RSH" "$MAIN/public/" "$HOST:$REMOTE_ROOT/public/"

# also carry the runtime session asset that lives in the docroot (server-side cp, scanner-safe)
if [ -f "$MAIN/public/__crm__/flight-deck.jsx" ]; then
  "${SSH[@]}" "$HOST" "mkdir -p ~/$REMOTE_ROOT/public/__crm__" 2>/dev/null || true
  < "$MAIN/public/__crm__/flight-deck.jsx" "${SSH[@]}" "$HOST" "cat > ~/$REMOTE_ROOT/public/__crm__/flight-deck.jsx"
fi

# Tracked files in public/ SUBFOLDERS (public/favicons/*.svg). The rsync above copies a subfolder's
# entry but not its files (--dirs), so from 23 Nov to 1 Dec the hub had an EMPTY favicons/ and every
# tab of awesome-ux.ch showed no icon. .gitignore keeps public/* out except hand-written assets, so a
# tracked file in a subfolder is an app asset by definition; each lands by a server-side write.
# (one line, space-separated: a newline inside an ssh command string runs as a second command on the hub)
pub_sub="$(cd "$MAIN" && git ls-files 'public/*/*' | sed 's|^public/||' | tr '\n' ' ')"
pub_dirs="$(for f in $pub_sub; do dirname "$f"; done | sort -u | tr '\n' ' ')"
if [ -n "$pub_sub" ]; then
  say "ship tracked files in public/ subfolders"
  "${SSH[@]}" "$HOST" "cd ~/$REMOTE_ROOT/public && mkdir -p $pub_dirs" </dev/null
  for f in $pub_sub; do
    < "$MAIN/public/$f" "${SSH[@]}" "$HOST" "cat > ~/$REMOTE_ROOT/public/$f"
    echo "  $f"
  done
fi
# A file that is 0600 on the Mac lands 0600 (rsync --no-perms keeps the sender's mode for a NEW file),
# and LiteSpeed answers 403 for it: compaction-overlay.html and rejuvenation-overlay.html did until
# 1 Dec. Everything the deploy put in public/ is made world-readable.
"${SSH[@]}" "$HOST" "cd ~/$REMOTE_ROOT/public && find . -maxdepth 1 -type f ! -perm -o=r -exec chmod a+r {} + && chmod a+rX $pub_dirs $pub_sub" </dev/null

# FigCraft's editor for the canvas page (F1.8): public/__figcraft__/, built on the MacBook by
# `craft/build.sh editor`. Landed by server-side writes (the scanner eats rsync into the docroot),
# only when the hub's VERSION differs; VERSION goes last, so an interrupted deploy ships it again.
if [ -f "$MAIN/public/__figcraft__/VERSION" ]; then
  FC="$MAIN/public/__figcraft__"; FC_REMOTE="$REMOTE_ROOT/public/__figcraft__"
  fc_want="$(cat "$FC/VERSION")"
  fc_have="$("${SSH[@]}" "$HOST" "cat ~/$FC_REMOTE/VERSION 2>/dev/null" </dev/null || true)"
  if [ "$fc_want" != "$fc_have" ]; then
    say "ship public/__figcraft__/ ($fc_want)"
    fc_dirs="$(cd "$FC" && find . -type d | sed "s|^\.|$FC_REMOTE|" | tr '\n' ' ')"
    "${SSH[@]}" "$HOST" "cd ~ && mkdir -p $fc_dirs" </dev/null
    for f in $(cd "$FC" && find . -type f ! -name VERSION ! -name '.DS_Store' | sed 's|^\./||'); do
      < "$FC/$f" "${SSH[@]}" "$HOST" "cat > ~/$FC_REMOTE/$f"
      echo "  $f"
    done
    < "$FC/VERSION" "${SSH[@]}" "$HOST" "cat > ~/$FC_REMOTE/VERSION && chmod -R a+rX ~/$FC_REMOTE"
  else
    echo "  __figcraft__ $fc_want is already on the hub"
  fi
fi

# Camera Raw's preview module and worker (work package CR): public/__craft_image__/, built by
# `craft/build.sh image`; landed like __figcraft__ (server-side writes, VERSION last).
if [ -f "$MAIN/public/__craft_image__/VERSION" ]; then
  CI="$MAIN/public/__craft_image__"; CI_REMOTE="$REMOTE_ROOT/public/__craft_image__"
  ci_want="$(cat "$CI/VERSION")"
  ci_have="$("${SSH[@]}" "$HOST" "cat ~/$CI_REMOTE/VERSION 2>/dev/null" </dev/null || true)"
  if [ "$ci_want" != "$ci_have" ]; then
    say "ship public/__craft_image__/ ($ci_want)"
    "${SSH[@]}" "$HOST" "mkdir -p ~/$CI_REMOTE" </dev/null
    for f in $(cd "$CI" && find . -type f ! -name VERSION ! -name '.DS_Store' | sed 's|^\./||'); do
      < "$CI/$f" "${SSH[@]}" "$HOST" "cat > ~/$CI_REMOTE/$f"
      echo "  $f"
    done
    < "$CI/VERSION" "${SSH[@]}" "$HOST" "cat > ~/$CI_REMOTE/VERSION && chmod -R a+rX ~/$CI_REMOTE"
  else
    echo "  __craft_image__ $ci_want is already on the hub"
  fi
fi

# --- 4. ATOMIC swap, THEN restart (never edit the live .next in place) -------
# Swap the staged clone in with two renames, then restart. A running worker holds
# open fds to the old inodes (they survive the rename), so it never sees a partial
# build; the NEW worker boots instrumentation (crm-boot, wa-runtime) against a
# COMPLETE .next — the exact thing that failed when we rsync'd in place.
# .next.prev is kept as an instant rollback:
#   ssh … 'cd ~/REMOTE_ROOT && mv .next .next.broken && mv .next.prev .next && touch tmp/restart.txt'
say "atomic swap .next + restart workers"
# NEVER `cd` into $REMOTE_ROOT here: the restart loop kills every process whose
# cwd IS $REMOTE_ROOT, so cd-ing makes THIS ssh shell a kill target → the deploy
# kills itself mid-swap. Stay in $HOME, use absolute paths, and skip our own PID.
"${SSH[@]}" "$HOST" '
  R="$HOME/'"$REMOTE_ROOT"'"
  rm -rf "$R/.next.prev"
  [ -d "$R/.next" ] && mv "$R/.next" "$R/.next.prev"
  mv "$R/.next.incoming" "$R/.next" || { echo "ATOMIC SWAP FAILED: $R/.next.incoming missing"; exit 1; }
  mkdir -p "$R/tmp"; touch "$R/tmp/restart.txt"
  # SIGTERM first, so work in progress can end (a WhatsApp send gets recorded, a write finishes);
  # kill -9 only what still runs after 10 s (WP-MAIN-REFACTOR-001 item 4)
  pids=""; for pid in $(ls /proc 2>/dev/null | grep -E "^[0-9]+$"); do
    [ "$pid" = "$$" ] && continue
    [ "$(readlink /proc/$pid/cwd 2>/dev/null)" = "$R" ] && pids="$pids $pid"
  done
  t=0; for pid in $pids; do kill -TERM "$pid" 2>/dev/null && t=$((t+1)); done
  for i in 1 2 3 4 5 6 7 8 9 10; do
    left=""; for pid in $pids; do kill -0 "$pid" 2>/dev/null && left="$left $pid"; done
    [ -z "$left" ] && break; sleep 1
  done
  k=0; for pid in $left; do kill -9 "$pid" 2>/dev/null && k=$((k+1)); done
  echo "ended $t processes (SIGTERM), $k still running after 10 s got kill -9"'

# --- 5. warm up + smoke check ----------------------------------------------
say "smoke check"
code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 60 "$PUBLIC_URL/") || code=000
echo "  $PUBLIC_URL/ → HTTP $code"
[ "$code" = "200" ] && echo "  ✅ deploy live" || { echo "  ⚠️  homepage not 200 — check the server"; exit 1; }
