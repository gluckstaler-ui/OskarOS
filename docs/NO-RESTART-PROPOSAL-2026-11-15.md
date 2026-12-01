# No-restart proposal

2026-11-15. Replaces `NO-RESTART-REVIEW-2026-11-15.md`, which is withdrawn.

**State, 2026-11-15 afternoon.** Parts 1 and 2 are applied on this MacBook, on the running server, without a restart
(`lib/scheduled-sends.ts`, `lib/auto-respond.ts`, `lib/wa-runtime.ts`, the comment line in the two top-bar files). Both
timers were re-armed in their new form on the running server (log: "ticker started", "heartbeat started" a second time,
same server process). awesome-ux.ch gets these edits with its next deploy; it runs a built copy, so they change nothing
there. The mini is not done. awesome-ux.ch has its own hang helper since today: `ops/oskar-check.sh`, cron every 5
minutes; the MacBook's `ops/oskar.sh` asks on the same rhythm.

**Correction to test 5, found on the live server.** "New code within a second of saving" holds only while a route that
uses the file was requested shortly before. After about 50 idle minutes two edits to `lib/scheduled-sends.ts` did NOT
arrive by themselves; the timer kept running the last loaded version. One request to a route that imports the file
(`/api/admin/crm/scheduled`) loaded the edit at once. So the working rule is: **save, then send one request to a route
that uses the file. Never a restart.** My reading, not measured: Next stops watching routes nobody has asked for in a
while. `lib/auto-respond.ts` is imported by no route directly; to load an edit to it, request `/api/admin/mail/status`
(it reaches the file through `lib/mail-eyes.ts`) — that path is not proven yet.

**Goal (Ralph).** A change takes effect when the file is saved. A React change never waits for a server
restart. No new heartbeats or polling. API keys are left alone.

**What this proposal does not do.** It removes nothing that works, adds no timer, no route, no store, and
changes no interval. Every change is a few lines in a file that already exists.

## What I tested

A throwaway Next 16.2.6 app in the scratchpad, started the way Oskar is (`node server.js`, dev mode), on its
own port. Three runs. Oskar's own server was not touched.

| # | Test | Result |
|---|---|---|
| 1 | React page edited while the server runs | the next request serves the new page |
| 2 | New route file created while the server runs | answers at once |
| 3 | Page resources asked for under a host name that is not in `allowedDevOrigins` | refused (403); such a tab never updates itself |
| 4 | Timer started at boot that calls its function directly (Oskar's pattern today) | keeps the code it was started with, whatever is saved afterwards |
| 5 | Timer whose callback loads its work at the moment it fires | new code within a second of saving; also when a file it imports is edited, and when the interval is edited |
| 6 | Change 5 written into the file while the server runs, then one request to a route that imports the file | live from that request on, no restart |
| 7 | Long-lived object with the swap line | takes the current methods each time its file is loaded again |
| 8 | A pointer or a re-arm line alone, without change 5 | does not work: saving a file does not make the server load it again by itself |

## Part 1. React and the frontend

| What | Today | Change |
|---|---|---|
| Studio and `/crm` (Next pages and components) | on the fly (tests 1, 2), provided the tab was opened under an allowed host name (test 3) | none. This MacBook allows `*.local` and `127.0.0.1` since today, and the running server was started after that. The mini has had its own names since 2026-11-01 |
| Admin top bar: `components/TopBar.tsx`, `components/admin/*`, `lib/models.ts` → `public/admin-topbar.js` | the bundle is built only when the server starts. **This is the one place where a React change waits for a restart** | whoever edits one of these files runs `npm run build:admin-topbar` as part of the change. The result is a plain file; the next page load has it. One comment line at the top of `components/TopBar.tsx` and `components/admin/admin-topbar-entry.tsx` says so |
| `public/admin.html` and the other files in `public/` | plain files, new on reload | none |
| awesome-ux.ch | a built copy. A change arrives with the deploy script, which swaps the build and restarts its own workers | none |

## Part 2. Server work that is started at boot

Cause (test 4): `instrumentation.ts` runs once. A timer started there keeps calling the function that existed
at boot. Fix (tests 5, 6): the timer loads its function when it fires.

**`lib/scheduled-sends.ts`**

```ts
-async function tick(): Promise<void> {
+export async function tick(): Promise<void> {

   g.__scheduledSendTicker = setInterval(() => {
-    void tick().catch((err) => console.warn('[scheduled-sends] tick failed:', err))
+    void import('./scheduled-sends').then((m) => m.tick())
+      .catch((err) => console.warn('[scheduled-sends] tick failed:', err))
   }, TICK_MS)

+// A later load of this file replaces the running timer with one from the current code.
+{
+  const g = globalThis as { __scheduledSendTicker?: ReturnType<typeof setInterval> }
+  if (g.__scheduledSendTicker) { clearInterval(g.__scheduledSendTicker); g.__scheduledSendTicker = undefined; startScheduledSendTicker() }
+}
```

**`lib/auto-respond.ts`** — the same three edits for `heartbeat()` and `__autoRespondHeartbeat`, and one
more for the per-prospect debounce timer:

```ts
-    void runAutoRespond(prospectId).catch((err) =>
+    void import('./auto-respond').then((m) => m.runAutoRespond(prospectId)).catch((err) =>
```

**`lib/wa-runtime.ts`** — one line after the class, the same swap the bridge manager has since today:

```ts
+if (globalThis.__waRuntime) Object.setPrototypeOf(globalThis.__waRuntime, WaRuntime.prototype)
```

The guards in `wa-outbound` and `wa-check` and the 501 answer stay as they are.

**`lib/bridge-process-manager.ts`** — nothing; the swap is in.

**The practice mini** — `lib/nightly-audit.ts` starts its ticker the same way as `scheduled-sends.ts`. The
same three edits apply there; that is done on the mini, not from here.

**Putting it in without a restart (test 6).** Save the files, then one request to a route that imports each:
`/api/admin/crm/scheduled`, `/api/admin/mail/status`, `/api/admin/whatsapp/status`. The agent who makes the
change sends those three requests.

**Limits of the WhatsApp line.** The object takes the new methods when its file is loaded again, which is
the next request to any WhatsApp route. The four socket listeners and the reconnect timer keep the body they
were created with until the next reconnect; the methods they call are the current ones. A new field must get
its value where it is first used, because the existing object was built by the old constructor.

## Part 3. What still needs a start, and what is open

- `next.config.js`, `server.js`, `instrumentation.ts`: Next reads them at start. After Part 2,
  `instrumentation.ts` has no reason to change.
- A dev server that has run for days can stop compiling changes (seen here once, after six days). A restart
  cures it; the cause is not known. Not solved by this proposal.
- On the mini a new route answered 404 until restart on 2026-11-11. In my test a new route answered at once
  (test 2), so that was a fault of that server at that time. It needs a look on the mini.

## Part 4. So the problem is not built again

New server work goes into a route or an agent file. Nothing new is started in `instrumentation.ts`.

## Left alone, as you said

API keys, including the "restart dev server" note after saving one. All existing timers keep their intervals.
