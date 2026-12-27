#!/usr/bin/env bash
# ============================================================================
# ops/nightly-audit.sh — 01:00 Zurich on the hub (refactor Step 2.5); on the MacBook by launchd (ops/launchd/, 1 Dec 2026),
#   where its own nightly agent is Claude Code (OSKAR_NIGHTLY_AGENT=claude, 10 Dec 2026; see wake below).
#
#  1. (the backup is the Consular's: only when the database changed, scripts/crm-backup.mjs)
#  2. wakes the Consular for its nightly audit      (POST /api/admin/crm/consular/chat)
#     — what it checks, fixes and records is its duty in
#     agents/CONSULAR-agent.md § THE NIGHTLY AUDIT; it writes one line to
#     db/nightly-audit.jsonl, with "alert" set when a person must act.
#  3. mails OSKAR_ALERT_EMAIL when that line carries an alert, or when the
#     wake-up failed (then the Consular could not report it).
#     Through the CRM's own mail account (OSKAR_MAIL_* in .env.local), by curl.
#
# cron's environment has no node/npx on PATH: the full binary path is used.
# The crontab line is in ops/hub-crontab.txt.   --dry: print the mail, send nothing.
# ============================================================================
set -uo pipefail

APP="${OSKAR_APP_DIR:-$HOME/webbuilder}"
NODE="${OSKAR_NODE_BIN:-/opt/alt/alt-nodejs24/root/usr/bin/node}"
[ -x "$NODE" ] || NODE="$(command -v node)"
DRY=0; [ "${1:-}" = "--dry" ] && DRY=1
cd "$APP" || exit 1
LOG="logs/nightly-audit.log"
mkdir -p logs
envval() { sed -n "s/^$1=//p" .env.local 2>/dev/null | tail -n 1 | tr -d '"'"'"; }
BASE="$(envval NEXT_PUBLIC_BASE_URL)"; BASE="${BASE:-http://127.0.0.1:${PORT:-3000}}"
ALERT_TO="$(envval OSKAR_ALERT_EMAIL)"
stamp() { date -u +%Y-%m-%dT%H:%M:%SZ; }
problems=()

# The MacBook goes to idle sleep a minute after the last input (pmset sleep 1) and then wakes for a minute every
# quarter of an hour: on 15 Dec 2026 the audit and its FigCraft build ran only in those minutes, a 30-minute build
# took two hours. caffeinate holds the Mac awake until this script ends (-w: until that process exits).
#
# Before that, the agent needs the network. On 23, 24 and 25 Dec 2026 the Mac was away from home, lid closed, and had
# no network from the evening until a person opened it in the morning: Claude Code answered «Can't reach the API
# server (ENOTFOUND)» ten times and gave up, three nights without an audit. So the MacBook's agent waits here until
# its API answers, up to 12 hours, WITHOUT holding the Mac awake (a closed Mac sleeps through the wait and the audit
# runs when it is opened with a network; an open Mac on battery is not kept up all night for nothing). The message
# then carries the real time, and the agent weighs battery and the person at the Mac (CONSULAR-NIGHTLY-AUDIT.md § 0).
waited=0
if [ "${OSKAR_NIGHTLY_AGENT:-consular}" = claude ] && [ "$DRY" = 0 ]; then
  began=$(date +%s)
  until curl -s -o /dev/null -m 10 https://api.anthropic.com; do
    [ $(( $(date +%s) - began )) -ge 43200 ] && break
    sleep 60
  done
  waited=$(( $(date +%s) - began ))
  [ "$waited" -ge 60 ] && echo "$(stamp) waited $(( waited / 60 )) min for the network" >> "$LOG"
fi
command -v caffeinate >/dev/null 2>&1 && caffeinate -ims -w $$ &

# 1. (the backup is the Consular's since 10 Dec 2026: it compares the database with the newest copy in ~/backups/crm
#    and runs scripts/crm-backup.mjs only when something changed; agents/CONSULAR-NIGHTLY-AUDIT.md § 4)

# 2. the Consular's audit — the internal token lets it past the login gate
token="$("$NODE" -e '
  const { createHmac } = require("node:crypto"); const { parseEnv } = require("node:util")
  const s = parseEnv(require("node:fs").readFileSync(".env.local", "utf8")).OSKAR_AUTH_SECRET || ""
  process.stdout.write(s.length >= 32 ? createHmac("sha256", s).update("oskar-internal-v1").digest("base64url") : "")' 2>/dev/null)"
lines() { [ -f db/nightly-audit.jsonl ] && wc -l < db/nightly-audit.jsonl || echo 0; }
before="$(lines)"
last="$(tail -n 1 db/nightly-audit.jsonl 2>/dev/null)"
now_zh="$(TZ=Europe/Zurich date +%H:%M)"; late=""
[ "$waited" -ge 600 ] && late=" The audit was due at 01:00 and waited $(( waited / 60 )) minutes for the network."
msg="[OSKAR-SYSTEM NIGHTLY-AUDIT] It is ${now_zh} in Zurich.${late} Your last audit line: ${last:-none (first audit)}. Run your nightly audit (agents/CONSULAR-agent.md § THE NIGHTLY AUDIT, the details in agents/CONSULAR-NIGHTLY-AUDIT.md) and write its line to db/nightly-audit.jsonl. The upstream duty is part of it: \$OSKAR = ${BASE}, header X-Oskar-Internal: ${token:-nightly-audit}."
# The header ALWAYS goes: the edge gate in ~/public_html/.htaccess (Consular, 28 Nov) answers 403 to
# /api/admin/* without Authorization or X-Oskar-Internal, whether or not Oskar's own gate is on — the
# audits of 29 Nov, 30 Nov and 1 Dec got 403 because OSKAR_AUTH_SECRET is unset on the hub and no
# header was sent. The signed token when the secret is set; else the job's name (Oskar's gate is off).
# Who is woken. The hub: the Consular, through its chat route (its own brain and conversation there). The MacBook
# (OSKAR_NIGHTLY_AGENT=claude, set in ops/launchd/ch.oskar.nightly-audit.plist; Ralph, 10 Dec 2026): its own nightly
# agent, Claude Code started here in the app folder, a fresh conversation each night. On the Mac the Consular's brain is
# agy, signed out since 6 Dec and refusing commands headless, and the route wakes the conversation Ralph uses in the CRM.
AGENT="${OSKAR_NIGHTLY_AGENT:-consular}"
INTRO="You are Oskar's Consular on the MacBook, woken for the nightly audit. You run as Claude Code in the app folder ($APP): shell, git, curl. Your duty and how to do it are in agents/CONSULAR-agent.md § THE NIGHTLY AUDIT and agents/CONSULAR-NIGHTLY-AUDIT.md: read both first, then do it."
wake() {   # $1 = the message; prints the HTTP code (claude-exit-N when the agent ended badly), the reply lands in logs/nightly-audit-reply.json
  if [ "$AGENT" = claude ]; then
    local tok; tok="$(envval CLAUDE_CODE_OAUTH_TOKEN)"
    CLAUDE_CODE_OAUTH_TOKEN="${tok:-${CLAUDE_CODE_OAUTH_TOKEN:-}}" perl -e 'alarm 7200; exec @ARGV' \
      claude -p "$INTRO $1" --model "${OSKAR_NIGHTLY_MODEL:-claude-fable-5-2}" --permission-mode bypassPermissions \
      --output-format json > logs/nightly-audit-reply.json 2>> logs/nightly-audit.claude.log
    local rc=$?; if [ "$rc" = 0 ]; then echo 200; else echo "claude-exit-$rc"; fi
    return
  fi
  local body; body="$("$NODE" -e 'process.stdout.write(JSON.stringify({ message: process.argv[1] }))' "$1")"
  curl -s -o logs/nightly-audit-reply.json -w '%{http_code}' --max-time 7200 -X POST \
    -H 'Content-Type: application/json' -H "X-Oskar-Internal: ${token:-nightly-audit}" \
    -d "$body" "$BASE/api/admin/crm/consular/chat"
}
code="$(wake "$msg")"
echo "$(stamp) consular http $code" >> "$LOG"

# 2a. The hub builds its own code (10 Dec 2026). When the Consular staged a build (ops/hub-build.sh in ~/oskar-src),
#     it goes live here: the swap ends every process of the app, so it cannot run inside the Consular's turn. Then
#     the Consular is woken again to check its change. Three rounds at most. (No pipe on the swap line: a pipe's
#     other commands run in this folder and the restart would end them.)
SRC="${OSKAR_SRC_DIR:-$HOME/oskar-src}"
round=0
while [ -f tmp/build-ready ] && [ -f "$SRC/ops/hub-build.sh" ] && [ "$round" -lt 3 ]; do
  round=$((round+1))
  bash "$SRC/ops/hub-build.sh" swap > logs/hub-swap.log 2>&1
  swapped="$(tail -n 2 logs/hub-swap.log | tr '\n' ' ')"
  echo "$(stamp) swap $round: $swapped" >> "$LOG"
  code="$(wake "[OSKAR-SYSTEM NIGHTLY-AUDIT] Continued, round $round. The build you staged: ${swapped}Check what you changed and go on with the audit where you stopped. Keep ONE line for tonight in db/nightly-audit.jsonl: if you wrote one already, replace it.")"
  echo "$(stamp) consular http $code (round $round)" >> "$LOG"
done
# 2a'. A turn that ended without 200 AFTER it wrote tonight's line was cut off, not «not woken». On 27 Dec 2026 the
#      hub's Consular restarted the app inside its own turn (a Baileys update, `touch tmp/restart.txt`): the wake-up
#      request died with LiteSpeed's 500 «Request Timeout» and Ralph got «could not be woken, action needed» about a
#      night that had gone well. Wait until the app answers again, then wake the agent once more to check what the
#      restart was for and finish. Only when that turn fails too is it a problem.
if [ "$code" != "200" ] && [ "$(lines)" -gt "$before" ]; then
  for _ in $(seq 30); do curl -sf -o /dev/null -m 10 -H "X-Oskar-Internal: ${token:-nightly-audit}" "$BASE/api/version" && break; sleep 10; done
  cut="$code"
  code="$(wake "[OSKAR-SYSTEM NIGHTLY-AUDIT] Continued. Your turn ended with HTTP $cut after you had written tonight's line; a restart of the app inside a turn ends it. Check that what you restarted for is live, and go on with the audit where you stopped. Keep ONE line for tonight in db/nightly-audit.jsonl: replace the one you wrote.")"
  echo "$(stamp) consular http $code (woken again after $cut)" >> "$LOG"
fi
[ "$code" = "200" ] || problems+=("The Consular could not be woken (HTTP $code). Reply: $(head -c 400 logs/nightly-audit-reply.json 2>/dev/null)")
after="$(lines)"
if [ "$code" = "200" ] && [ "$after" -le "$before" ]; then
  problems+=("The Consular answered but wrote no audit line. Its reply: $(head -c 400 logs/nightly-audit-reply.json)")
fi
alert="$( [ "$after" -gt "$before" ] && tail -n 1 db/nightly-audit.jsonl | "$NODE" -e '
  let s = ""; process.stdin.on("data", d => s += d).on("end", () => { try { process.stdout.write(String(JSON.parse(s).alert || "")) } catch {} })' 2>/dev/null)"
[ -n "$alert" ] && problems+=("$alert")

# 2b. writes that are in crm.db but whose sync event line failed in the last 24 h (lib/crm-store.ts logEvent
#     keeps them in db/sync-event-failures.jsonl): those rows won't reach the other machine by event sync
unsynced="$("$NODE" -e '
  const fs = require("node:fs"); let lines = []
  try { lines = fs.readFileSync("db/sync-event-failures.jsonl", "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) } catch {}
  const day = lines.filter((x) => Date.now() - Date.parse(x.at) < 24 * 3600e3)
  if (day.length) process.stdout.write(day.length + " write(s) are in crm.db but their sync event line failed, so they will not reach the other machine: " + day.slice(0, 20).map((x) => x.entity + " " + x.entity_id + " (" + x.op + (x.field ? " " + x.field : "") + ": " + x.error + ")").join("; "))' 2>/dev/null)"
[ -n "$unsynced" ] && problems+=("$unsynced")
echo "$(stamp) unsynced writes (24 h): ${unsynced:-none}" >> "$LOG"

# 3. mail, only when someone must act
[ ${#problems[@]} -eq 0 ] && { echo "$(stamp) ok" >> "$LOG"; exit 0; }
subject="Oskar nightly audit $(TZ=Europe/Zurich date +%Y-%m-%d): action needed"
text="$(printf '%s\n\n' "${problems[@]}")"
from="$(envval OSKAR_MAIL_USER)"
mail="From: Oskar <$from>
To: ${ALERT_TO//,/, }
Subject: $subject
Content-Type: text/plain; charset=utf-8

$text
— ops/nightly-audit.sh on $(hostname), $(stamp). Log: $APP/$LOG"
if [ "$DRY" = 1 ] || [ -z "$ALERT_TO" ]; then
  why="dry run"; [ -z "$ALERT_TO" ] && why="OSKAR_ALERT_EMAIL unset"
  echo "$(stamp) alert (not mailed: $why): $text" >> "$LOG"
  [ "$DRY" = 1 ] && printf '%s\n' "$mail"
  exit 1
fi
rcpts=(); IFS=, read -ra _to <<< "$ALERT_TO"; for r in "${_to[@]}"; do rcpts+=(--mail-rcpt "${r// /}"); done   # OSKAR_ALERT_EMAIL: comma-separated
port="$(envval OSKAR_MAIL_SMTP_PORT)"; scheme=smtp; [ "$port" = "465" ] && scheme=smtps   # 465 = TLS from the start, 587 = STARTTLS
printf '%s\n' "$mail" | curl -s --ssl-reqd --max-time 60 \
  --url "$scheme://$(envval OSKAR_MAIL_SMTP_HOST):$port" \
  --user "$from:$(envval OSKAR_MAIL_PASS)" --mail-from "$from" "${rcpts[@]}" -T - \
  && echo "$(stamp) alert mailed to $ALERT_TO" >> "$LOG" \
  || echo "$(stamp) alert mail FAILED: $text" >> "$LOG"
exit 1
