#!/usr/bin/env python3
"""The nightly audit's check of the `[stall]` lines (agents/CONSULAR-NIGHTLY-AUDIT.md § 0).

    python3 ops/stall-check.py [byte offset in logs/server.log]

Every `[stall] <time> the server stood still for <n> s` line since the offset is laid beside the Mac's own
power log (`pmset -g log`). A line is explained when the Mac slept inside its length, woke up to 30 s before
it, or was in a dark wake at that moment (the system's own maintenance, up to half an hour). What is left is
printed with the battery's charge at that minute: under 6 % the Mac throttles everything, and that is the
charger, not our code. A line that is left over at a full battery is the one to look at.
"""
import datetime as dt
import re
import subprocess
import sys

offset = int(sys.argv[1]) if len(sys.argv) > 1 else 0
events, charge = [], []          # (epoch, kind, seconds it lasted or None), (epoch, 'AC'|'BATT', percent)
for line in subprocess.run(['pmset', '-g', 'log'], capture_output=True, text=True, errors='replace').stdout.splitlines():
    m = re.match(r'(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d) ([+-]\d{4})\s+(\S+)', line)
    if not m:
        continue
    t = dt.datetime.strptime(m.group(1) + ' ' + m.group(2), '%Y-%m-%d %H:%M:%S %z').timestamp()
    if m.group(3) in ('Sleep', 'Wake', 'DarkWake'):
        secs = re.search(r'(\d+) secs\s*$', line)
        events.append((t, m.group(3), int(secs.group(1)) if secs else None))
    c = re.search(r'Using (AC|Batt|BATT) ?\(Charge: ?(\d+)', line)
    if c:
        charge.append((t, c.group(1).upper(), int(c.group(2))))

with open('logs/server.log', 'rb') as f:
    f.seek(offset)
    log = f.read().decode('utf8', errors='replace')
stalls = re.findall(r'\[stall\] (\S+) the server stood still for (\d+) s \(load ([\d.]+), free memory ([\d.]+) GB', log)

left = []
for stamp, n, load, free in stalls:
    t = dt.datetime.strptime(stamp[:19] + '+0000', '%Y-%m-%dT%H:%M:%S%z').timestamp()
    n = int(n)
    explained = any(
        (kind == 'Sleep' and t - n - 20 <= e <= t)
        or (kind != 'Sleep' and t - n - 30 <= e <= t)
        or (kind == 'DarkWake' and secs and e <= t <= e + secs + 30)
        for e, kind, secs in events)
    if not explained:
        near = min(charge, key=lambda c: abs(c[0] - t)) if charge else None
        left.append((stamp, n, load, free, f'{near[1]} {near[2]} %' if near else 'charge unknown'))

print(f'{len(stalls)} stall lines, {len(stalls) - len(left)} beside a sleep, a wake or inside a dark wake, {len(left)} left')
for stamp, n, load, free, batt in left:
    print(f'  {stamp}  {n:>4} s  load {load:>6}  free {free} GB  {batt}')
