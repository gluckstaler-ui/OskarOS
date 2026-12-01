#!/bin/bash
# Oskar helper for awesome-ux.ch, run by cron every 5 minutes (2026-11-15).
#
# The practice and the MacBook use ops/oskar.sh, which starts `npm run dev` and watches it.
# On awesome-ux.ch the web server (LiteSpeed) starts Oskar's worker itself, so this helper
# only ends a hung one: when Oskar gives no answer three times in a row while the web server
# itself still answers, it ends the worker the same way scripts/deploy-server.sh does. The
# web server starts a fresh worker on the next request, which this helper sends.
#
# It writes one line to logs/oskar-check.log each time it acted, and nothing otherwise.
# Never `cd` into $R here: the loop below ends every process whose folder is $R.
R="$HOME/webbuilder"
APP="https://awesome-ux.ch/api/dream"            # answered by Oskar
STATIC="https://awesome-ux.ch/admin-topbar.js"   # answered by the web server alone
LOG="$R/logs/oskar-check.log"
ask() { curl -s -o /dev/null -m "$2" -w '%{http_code}' "$1" 2>/dev/null; }

for try in 1 2 3; do
  [ "$(ask "$APP" 30)" = "200" ] && exit 0
  sleep 10
done
# Web server or network down: ending the worker would not help.
[ "$(ask "$STATIC" 30)" = "200" ] || exit 0

# SIGTERM first, so work in progress can end; kill -9 only what still runs after 10 s
# (WP-MAIN-REFACTOR-001 item 4 — a hung worker ignores SIGTERM, and then it gets the -9)
pids=""
for pid in $(ls /proc 2>/dev/null | grep -E '^[0-9]+$'); do
  [ "$pid" = "$$" ] && continue
  [ "$(readlink "/proc/$pid/cwd" 2>/dev/null)" = "$R" ] && pids="$pids $pid"
done
t=0; for pid in $pids; do kill -TERM "$pid" 2>/dev/null && t=$((t+1)); done
left=""
for i in 1 2 3 4 5 6 7 8 9 10; do
  left=""; for pid in $pids; do kill -0 "$pid" 2>/dev/null && left="$left $pid"; done
  [ -z "$left" ] && break; sleep 1
done
k=0; for pid in $left; do kill -9 "$pid" 2>/dev/null && k=$((k+1)); done
mkdir -p "$R/tmp"; touch "$R/tmp/restart.txt"
code=$(ask "$APP" 120)
echo "$(date '+%F %T') Oskar gave no answer 3x - ended $t processes (SIGTERM; $k needed kill -9), new answer: HTTP $code" >> "$LOG"
