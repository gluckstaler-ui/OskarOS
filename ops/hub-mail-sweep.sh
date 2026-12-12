#!/usr/bin/env bash
# ============================================================================
# ops/hub-mail-sweep.sh — every 15 min on the hub: file new mail (POST /api/admin/mail/sweep).
#
# The app's own 15-minute heartbeat (lib/auto-respond.ts) never fires on the hub: LiteSpeed
# ends the app after 300 s without a request (`lsnode: no request in 300 seconds, exit`), and
# oskar-check.sh wakes it only every 5 min. So mail was filed only when someone pressed
# CHECK EMAIL. The sweep runs from cron instead, signed like ops/nightly-audit.sh.
# The crontab line is in ops/hub-crontab.txt.
# ============================================================================
NODE="${OSKAR_NODE_BIN:-/opt/alt/alt-nodejs24/root/usr/bin/node}"
cd "$HOME/webbuilder" || exit 1
token="$("$NODE" -e '
  const { createHmac } = require("node:crypto"); const { parseEnv } = require("node:util")
  const s = parseEnv(require("node:fs").readFileSync(".env.local", "utf8")).OSKAR_AUTH_SECRET || ""
  process.stdout.write(s.length >= 32 ? createHmac("sha256", s).update("oskar-internal-v1").digest("base64url") : "")' 2>/dev/null)"
token="${token:-mail-sweep}"   # always a header: the edge gate refuses /api/admin/* without one; no OSKAR_AUTH_SECRET on the hub = Oskar's own gate is off (as ops/nightly-audit.sh)
code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 600 -X POST -H "X-Oskar-Internal: $token" "https://awesome-ux.ch/api/admin/mail/sweep?wait=1")"
[ "$code" = "200" ] || echo "$(date -u +%FT%TZ) mail sweep HTTP $code" >> logs/mail-sweep.log
