#!/usr/bin/env bash
# ============================================================================
# scripts/sync-crm.sh — sync the CRM (+ Scout screenshots) spoke ↔ hub, both
# ways, while both servers keep running. (WP-28 · Button A · Step 2.3)
#
# Each machine writes ONE log file, events-<its node>.jsonl, and only it does.
# So the sync is:
#   1. PUSH this machine's own file to the hub        (only that file)
#   2. PUSH Scout captures                           (additive)
#   3. PULL the hub's own file, events-hub.jsonl      (only that file)
#   4. the hub applies the lines it got               (POST /api/admin/sync/apply)
#   5. this machine applies the lines it got          (same route, here)
# Applying runs inside each server: no restart, no kill. Later change wins per
# field; a delete always applies; a second copy of the same WhatsApp message or
# mail is refused (schema v1) — see lib/crm-replay.ts incrementalReplay.
#
# Before 2026-11-23 this pushed the whole db/events/ folder and so overwrote
# the hub's own events-unknown.jsonl with the MacBook's file of that name (the
# hub's July–October changes exist only in its database), then kill -9'd the
# hub workers to make them replay.
#
# Runs only after the merge went live on BOTH machines (the old logs moved to
# db/events/before-merge-2026-11-22/): before it, the two CRMs give the same
# numbers to different leads, and applying the other side's log would write
# into the wrong ones. docs/REFACTOR-STEP-2.1-DECISION.md, go-live.
#
# WHAT NEVER SYNCS: public/_whatsapp/ (messages + media) and anything email.
# Usage:  bash scripts/sync-crm.sh     (the SYNC panel's CRM button runs it)
# ============================================================================
set -euo pipefail

KEY="${OSKAR_DEPLOY_KEY:-$HOME/.ssh/oskar_key}"
SSH_PORT="${OSKAR_DEPLOY_PORT:-21098}"
HOST="${OSKAR_DEPLOY_HOST:-aweseybn@198.177.120.118}"
REMOTE_ROOT="${OSKAR_DEPLOY_ROOT:-webbuilder}"
MAIN="$(cd "$(dirname "$0")/.." && pwd)"
SSH=(ssh -i "$KEY" -p "$SSH_PORT" -o BatchMode=yes -o ServerAliveInterval=30 -o LogLevel=ERROR)
RSH="ssh -i $KEY -p $SSH_PORT -o BatchMode=yes -o ServerAliveInterval=30 -o LogLevel=ERROR"
say() { printf '\n\033[1;36m=== %s\033[0m\n' "$*"; }
envval() { sed -n "s/^$1=//p" "$MAIN/.env.local" 2>/dev/null | tail -n 1 | tr -d '"'"'"; }

cd "$MAIN"
NODE="${OSKAR_NODE_ID:-$(envval OSKAR_NODE_ID)}"
HUB_NODE="${OSKAR_HUB_NODE_ID:-hub}"
HUB_URL="${OSKAR_SYNC_HUB:-$(envval OSKAR_SYNC_HUB)}"
HUB_URL="${HUB_URL%/}"
LOCAL_URL="http://127.0.0.1:${PORT:-3000}"
TOKEN="${OSKAR_SYNC_TOKEN:-$(envval OSKAR_SYNC_TOKEN)}"
ARCHIVE="db/events/before-merge-2026-11-22"

[ -n "$NODE" ] || { echo "OSKAR_NODE_ID is not set in .env.local — the sync carries events-<node>.jsonl, so this machine needs its name"; exit 1; }
[ "$NODE" != "$HUB_NODE" ] || { echo "This machine is the hub — the sync runs from the spoke"; exit 1; }
[ -n "$HUB_URL" ] || { echo "OSKAR_SYNC_HUB is not set in .env.local"; exit 1; }
[ -d "$ARCHIVE" ] || { echo "The CRM merge has not gone live on this machine yet ($ARCHIVE missing) — the sync waits for it (docs/REFACTOR-STEP-2.1-DECISION.md)"; exit 1; }
"${SSH[@]}" "$HOST" "test -d $REMOTE_ROOT/$ARCHIVE" || { echo "The CRM merge has not gone live on the hub yet — the sync waits for it"; exit 1; }

RFLAGS=(-tz --no-perms)
apply() {  # $1 = base URL, $2 = where
  local out
  if ! out=$(curl -fsS --max-time 120 -X POST -H 'Content-Type: application/json' ${TOKEN:+-H "X-Oskar-Sync-Token: $TOKEN"} -d '{}' "$1/api/admin/sync/apply?target=crm" 2>&1); then
    echo "  apply on $2 failed: $out"; return 1
  fi
  echo "  $2: $out"
}

"${SSH[@]}" "$HOST" "mkdir -p $REMOTE_ROOT/db/events $REMOTE_ROOT/public/__scout__"

# --- 1. PUSH this machine's own log -----------------------------------------
say "push this machine's changes (events-$NODE.jsonl) → hub"
if [ -f "db/events/events-$NODE.jsonl" ]; then
  rsync "${RFLAGS[@]}" --progress --out-format='SYNC_FILE %n' -e "$RSH" "db/events/events-$NODE.jsonl" "$HOST:$REMOTE_ROOT/db/events/"
else
  echo "  (no changes written here since the merge)"
fi

# --- 2. PUSH Scout captures (additive; NEVER public/_whatsapp) ---------------
if [ -d public/__scout__ ]; then
  say "push Scout captures → hub"
  rsync -rltz --no-perms --omit-dir-times --exclude='.DS_Store' --progress --out-format='SYNC_FILE %n' -e "$RSH" public/__scout__/ "$HOST:$REMOTE_ROOT/public/__scout__/"
fi

# --- 3. PULL the hub's own log ----------------------------------------------
say "pull the hub's changes (events-$HUB_NODE.jsonl)"
if "${SSH[@]}" "$HOST" "test -f $REMOTE_ROOT/db/events/events-$HUB_NODE.jsonl"; then
  rsync "${RFLAGS[@]}" --progress --out-format='SYNC_FILE %n' -e "$RSH" "$HOST:$REMOTE_ROOT/db/events/events-$HUB_NODE.jsonl" db/events/
else
  echo "  (no changes written on the hub since the merge)"
fi

# --- 4 + 5. each server applies what it got, while running -------------------
say "apply — hub and this machine (no restart)"
apply "$HUB_URL" "hub"
apply "$LOCAL_URL" "this machine"

say "CRM sync done — both ways (WhatsApp/email untouched)"
