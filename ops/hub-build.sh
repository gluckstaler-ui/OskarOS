#!/usr/bin/env bash
# ============================================================================
# ops/hub-build.sh — the hub builds its own code (10 Dec 2026).
#
# The hub runs a build (.next). Its source is the git checkout this script is in (~/oskar-src); the running
# app is ~/webbuilder. A change in the source goes live in two steps:
#
#   bash ops/hub-build.sh         type check, build, checks; the new build is staged beside the live one
#   bash ops/hub-build.sh swap    the staged build goes live with a new worker; the home page must answer,
#                                 or the old build is back before this command ends
#
# `swap` ends every process of the running app, a Consular turn included. In the nightly audit the Consular
# runs the first step and ends its turn; ops/nightly-audit.sh runs `swap` and wakes the Consular again.
#
# Measured on the hub, which has 2 GB for everything and shows 24 cores: `tsc` alone 14 s, 1.3 GB; `next build`
# on two cores with one page-data worker 35 s, peak 1.7 GB. Next's own type check beside its compiler does
# not fit, so the check runs first and the build is told it has been done (next.config.js reads the three
# OSKAR_BUILD_* settings).
# ============================================================================
set -uo pipefail

SRC="$(cd "$(dirname "$0")/.." && pwd)"
LIVE="${OSKAR_APP_DIR:-$HOME/webbuilder}"
URL="${OSKAR_PUBLIC_URL:-https://awesome-ux.ch}"
NODE_BIN="${OSKAR_NODE_BIN:-/opt/alt/alt-nodejs24/root/usr/bin/node}"
export PATH="$(dirname "$NODE_BIN"):$PATH"
LOCK="$LIVE/.deploy.lock"          # the lock a deploy from the MacBook takes: one at a time
say() { printf '=== %s\n' "$*"; }

take_lock() {
  [ -d "$LOCK" ] && [ -n "$(find "$LOCK" -maxdepth 0 -mmin +60)" ] && rm -rf "$LOCK"   # older than an hour: a dead run's
  mkdir "$LOCK" 2>/dev/null || { echo "A deploy or another build is running ($LOCK). Wait for it."; exit 1; }
  trap 'rm -rf "$LOCK"' EXIT
}

build() {
  cd "$SRC" || exit 1
  [ -d node_modules ] || { echo "No node_modules in $SRC. Run: npm install --legacy-peer-deps"; exit 1; }
  take_lock

  say "type check"
  NODE_OPTIONS=--max-old-space-size=1400 nice -n 15 taskset -c 0-1 node node_modules/typescript/bin/tsc --noEmit -p . \
    || { echo "TYPE CHECK FAILED. Nothing was built."; exit 1; }

  say "build"
  commit="$(git rev-parse --short HEAD 2>/dev/null || echo unknown)"
  id="$commit-$(date -u +%Y%m%d%H%M%S)"
  ( unset NODE_ENV
    NODE_ENV=production OSKAR_DEPLOYMENT_ID="$id" OSKAR_BUILD_TYPECHECKED=1 OSKAR_BUILD_CPUS=1 OSKAR_BUILD_TURBO_MB=512 \
      nice -n 15 taskset -c 0-1 npm run build ) || { echo "BUILD FAILED. Nothing was staged."; exit 1; }

  # the version the hub reports: the release number stays, the commit is this checkout's
  release="$(node -e 'try{process.stdout.write(String(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).release||""))}catch{}' "$LIVE/.next/DEPLOY_VERSION")"
  dirty=false; [ -n "$(git status --porcelain -- . ':!next-env.d.ts' 2>/dev/null)" ] && dirty=true   # the build itself rewrites next-env.d.ts
  printf '{"release":"%s","version":"%s","dirty":%s,"builtAt":"%s"}\n' "${release:-0.0.0}" "$commit" "$dirty" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > .next/DEPLOY_VERSION

  say "every route of the source is in the build"
  missing=0
  while IFS= read -r src; do
    rel="${src#"$SRC"/app/}"; rel="${rel%/route.ts}"
    [ -f "$SRC/.next/server/app/$rel/route.js" ] || { echo "  missing in the build: app/$rel/route.ts"; missing=$((missing+1)); }
  done < <(find "$SRC/app" -name route.ts)
  [ "$missing" -gt 0 ] && { echo "$missing route(s) are not in the build. Nothing was staged."; exit 1; }

  # Staged into a hard-linked copy of the live build: files that changed land as new files, so the running
  # worker keeps a whole build until the swap (the method of scripts/deploy-server.sh).
  say "stage beside the live build"
  rm -rf "$LIVE/.next.incoming"
  cp -al "$LIVE/.next" "$LIVE/.next.incoming" 2>/dev/null || mkdir -p "$LIVE/.next.incoming"
  rsync -rlt --checksum --no-perms --omit-dir-times --delete --exclude='cache/' "$SRC/.next/" "$LIVE/.next.incoming/" \
    || { echo "STAGING FAILED."; rm -rf "$LIVE/.next.incoming"; exit 1; }
  mkdir -p "$LIVE/tmp"; echo "$id" > "$LIVE/tmp/build-ready"
  echo "Build $id is staged. It goes live with: bash $SRC/ops/hub-build.sh swap"
}

# put one file of the checkout into the running app, as a new file (a script that is running keeps its old one)
place() {
  [ -f "$SRC/$1" ] || return 0
  mkdir -p "$(dirname "$LIVE/$1")"
  cp -p "$SRC/$1" "$LIVE/$1.new.$$" && chmod a+r "$LIVE/$1.new.$$" && mv -f "$LIVE/$1.new.$$" "$LIVE/$1"
}

restart() {
  mkdir -p "$LIVE/tmp"; touch "$LIVE/tmp/restart.txt"
  # every process whose folder is the app's, except this script and what started it
  keep=" $$ "; p=$$
  while [ "$p" -gt 1 ]; do p="$(awk '{print $4}' "/proc/$p/stat" 2>/dev/null || echo 1)"; keep="$keep$p "; done
  pids=""
  for pid in $(ls /proc | grep -E '^[0-9]+$'); do
    case "$keep" in *" $pid "*) continue ;; esac
    [ "$(readlink "/proc/$pid/cwd" 2>/dev/null)" = "$LIVE" ] && pids="$pids $pid"
  done
  for pid in $pids; do kill -TERM "$pid" 2>/dev/null; done
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    left=""; for pid in $pids; do kill -0 "$pid" 2>/dev/null && left="$left $pid"; done
    [ -z "$left" ] && break; sleep 1
  done
  for pid in ${left:-}; do kill -9 "$pid" 2>/dev/null; done
}

answers() {   # the home page, three tries (the first one starts the new worker)
  for _ in 1 2 3; do
    [ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 60 "$URL/")" = "200" ] && return 0
    sleep 3
  done
  return 1
}

swap() {
  cd "$HOME" || exit 1             # never inside $LIVE: the restart ends every process whose folder is $LIVE
  [ -d "$LIVE/.next.incoming" ] && [ -f "$LIVE/tmp/build-ready" ] || { echo "No build is staged."; exit 0; }
  take_lock
  id="$(cat "$LIVE/tmp/build-ready")"

  say "files outside the build"
  for f in scripts/capture-worker.cjs scripts/canvas-worker.cjs scripts/ds-worker.cjs public/__canvas__/measure.js public/__canvas__/hook.js \
           scripts/crm-fingerprint.mjs scripts/crm-snapshot.mjs scripts/crm-apply-merge.mjs scripts/crm-backup.mjs scripts/sync-token.mjs \
           ops/nightly-audit.sh ops/hub-chrome-check.sh ops/oskar-check.sh ops/brotli.cjs; do place "$f"; done
  for f in $(cd "$SRC" && git ls-files public); do place "$f"; done

  say "swap and restart"
  rm -rf "$LIVE/.next.prev"
  mv "$LIVE/.next" "$LIVE/.next.prev" && mv "$LIVE/.next.incoming" "$LIVE/.next" || { echo "SWAP FAILED."; exit 1; }
  rm -f "$LIVE/tmp/build-ready"
  restart

  if answers; then echo "Build $id is live: $URL answers 200."; exit 0; fi

  say "the home page does not answer: the old build comes back"
  rm -rf "$LIVE/.next.broken"
  mv "$LIVE/.next" "$LIVE/.next.broken" && mv "$LIVE/.next.prev" "$LIVE/.next"
  restart
  if answers; then echo "Build $id did NOT go live (the home page gave no 200). The old build is back and answers. The failed build is in $LIVE/.next.broken, the server's errors in $LIVE/stderr.log."
  else echo "Build $id did NOT go live and the old build does not answer either. Look at $LIVE/stderr.log now."; fi
  exit 1
}

case "${1:-build}" in
  build) build ;;
  swap)  swap ;;
  *) echo "usage: bash ops/hub-build.sh [swap]"; exit 2 ;;
esac
