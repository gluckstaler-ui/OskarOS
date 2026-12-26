#!/bin/bash
# Oskar helper: started at boot by cron (@reboot). Starts the Node server and
# restarts it when it exits (crash) or stops answering (hang: 3 failed asks; it asks every 5 minutes).
# One file for every machine (2026-11-15): it runs in the folder it lies in (the
# one above ops/), as the user whose crontab starts it, and watches the port
# server.js listens on (PORT, else server.js's own default).
: "${HOME:=$(eval echo "~$(id -un)")}"; export HOME
export PATH="/opt/homebrew/bin:$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
cd "$(dirname "$0")/.." || exit 1
PORT="${PORT:-$(sed -n "s/.*process\.env\.PORT || '\([0-9]*\)'.*/\1/p" server.js | head -1)}"
PORT="${PORT:-3000}"
mkdir -p logs
LOG=logs/server.log
stop_server() { kill -9 $(lsof -nP -t -iTCP:"$PORT" -sTCP:LISTEN) "$1" 2>/dev/null; }
# Seconds since the Mac last woke from sleep (dark wakes too); nothing where the kernel keeps no such number (the hub).
since_wake() { local w; w=$(sysctl -n kern.waketime 2>/dev/null | sed -n 's/.*sec = \([0-9]*\),.*/\1/p'); [ -n "$w" ] && echo $(( $(date +%s) - w )); }
while true; do
  stop_server
  echo "$(date '+%F %T') [oskar.sh] starting npm run dev (port $PORT)" >> "$LOG"
  npm run dev >> "$LOG" 2>&1 &
  pid=$!
  # first compile is slow: no asks for 180 s — but a server that ends meanwhile is noticed within 5 s
  for _ in $(seq 36); do kill -0 "$pid" 2>/dev/null || break; sleep 5; done
  # Asks once every 5 minutes, like ops/oskar-check.sh on awesome-ux.ch (Ralph 2026-11-15).
  # Only when that one ask fails does it ask twice more, 10 s apart; three failures → restart.
  # It asks an API route AND the start page: a dev server whose compiler is wedged still answers /api/dream in
  # 0.7 s while every page takes 30–40 s or times out (10 Dec 2026, 18 h old, 5.7 GB): only the page shows it.
  while kill -0 "$pid" 2>/dev/null; do
    fails=0
    for try in 1 2 3; do
      began=$(date +%s)
      curl -s -o /dev/null -m 30 "http://localhost:$PORT/api/dream" && curl -s -o /dev/null -m 20 "http://localhost:$PORT/" && break
      # An ask the Mac slept through, or made in the first minute after a wake, says nothing about the server: on
      # 25 Dec 2026, lid closed, the mouse woke the Mac for 10 to 40 s again and again, three asks ran out across
      # those sleeps and a healthy server was restarted. Such an ask is not counted; the next round asks again.
      w=$(since_wake); { [ -n "$w" ] && [ "$w" -lt $(( $(date +%s) - began + 60 )) ]; } || fails=$((fails+1))
      sleep 10
    done
    if [ "$fails" -ge 3 ]; then
      echo "$(date '+%F %T') [oskar.sh] no answer (or the start page slower than 20 s) 3x — restarting" >> "$LOG"
      stop_server "$pid"; break
    fi
    # 5 minutes to the next ask, but a server that ends (Restart Server, a crash) is noticed within 5 s:
    # kill -0 costs nothing (Ralph 2026-11-29: the button sat on its picture until the 5-minute sleep ran out)
    for _ in $(seq 60); do kill -0 "$pid" 2>/dev/null || break; sleep 5; done
  done
  echo "$(date '+%F %T') [oskar.sh] server stopped — restart in 10 s" >> "$LOG"
  sleep 10
done
