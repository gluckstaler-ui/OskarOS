> **WITHDRAWN 2026-11-15.** Ralph: this review proposes removal or new machinery in almost every section (a clock route, deleting timers and guards, dropping `server.js`, ending agent processes, reloading tabs). Do not implement it. The proposal that replaces it is `NO-RESTART-PROPOSAL-2026-11-15.md`.

# Code review: every line that needs a server restart

2026-11-15. Scope: this MacBook's `oskar-prototype` (app, lib, components, scripts, server.js,
instrumentation.ts, next.config.js) and the installed Next.js 16.2.6 source. Nothing was changed; these are
proposals. The practice mini's fork was unreachable and is covered only in section H.

**How I checked.** Reading the code, plus the Next.js source in `node_modules/next/dist` for what its dev
server does and does not reload. I did not run a server. Items I could not confirm are marked "to test".

## The short version

React components and pages (`components/**`, `app/**/page.tsx`) do not need a restart in dev: the browser and
the server pick up the change. The restarts come from server-side code of seven kinds:

| | Cause | Places | Fix |
|---|---|---|---|
| A | Work that is started once at boot and then keeps running the code it was started with | 24 | Keep only a clock at boot; put the work in a route |
| B | Settings that are read once and kept | 15 | Read the file at the moment of use |
| C | Files Next.js only loads at start | 3 files | Cannot be fixed in code; keep them free of anything that changes |
| D | Files that are compiled only when the server starts | 6 | Import the sources, or compile on request |
| E | Agent processes that keep the prompt they were started with | 4 | Compare file dates per turn, resume with the new prompt |
| F | Browser tabs that keep old code | 2 | Allow the real host names; reload on version change |
| G | Production build (awesome-ux.ch) | by design | No code change removes it |

---

## A. Started once at boot, old code forever

**Why.** `instrumentation.ts` runs once per server start. Next.js hot-updates pages and route handlers in
place, and its own source says the boot hook is excluded (`hot-reloader-turbopack.js`: "Server HMR applies to
App Router entries … middleware/instrumentation … are excluded"). A timer or an object created there keeps
calling the code that existed at boot. The code says so itself: `lib/wa-runtime.ts:510-512` and
`app/api/admin/crm/activities/wa-outbound/route.ts:111` ("not available until server restart").

### A1. Timers

| Line | What it holds | Proposed change |
|---|---|---|
| `instrumentation.ts:65-66` | starts the scheduled-send ticker | replace all three starts with one clock, see below |
| `instrumentation.ts:75-76` | starts the auto-respond heartbeat | same |
| `lib/scheduled-sends.ts:218-220` | `setInterval` → `tick()` of the boot copy | `tick()` stays, called from the tick route |
| `lib/scheduled-sends.ts:216-217, 221-222` | the guard and start function | delete with the timer |
| `lib/auto-respond.ts:189-191` | `setInterval` → `heartbeat()` of the boot copy | `heartbeat()` stays, called from the tick route when 15 min have passed |
| `lib/auto-respond.ts:187-188, 192-193` | guard and start function | delete with the timer |
| `lib/auto-respond.ts:154-158` | per-prospect debounce timer; holds `runAutoRespond` of whichever copy armed it | store "answer after <time>" per prospect (the watermark is already on disk); the tick route runs those that are due |
| `lib/wa-runtime.ts:389-394` | 5-minute reconnect timer inside the pinned object | the tick route calls `getRuntime().reconnectIfDue()` |
| `lib/bridge-process-manager.ts:255` | 5-minute idle-kill timer created in the constructor | the tick route calls `bridgeManager.killIdle(...)` |
| `lib/webdev.ts:406-407` | comment: "requires Next.js dev server restart … in-flight queue closures hold the old timeout" | read `TIMEOUT_MS` inside the closure when it fires, not when it is queued |

**The one clock.** `instrumentation.ts` keeps a single timer that does nothing but
`fetch('http://127.0.0.1:<port>/api/internal/tick')` every 20 seconds. The route handler decides what is due
and calls the functions above. A route handler is hot-updated, so a change to any of that work, or a new
periodic job, is live on the next tick. The clock itself never needs to change again.

### A2. Objects that are pinned for the life of the process

| Line | What it holds | Proposed change |
|---|---|---|
| `lib/wa-runtime.ts:788-791` | the one `WaRuntime` object; its methods are those of the boot copy | on every load of the module: `Object.setPrototypeOf(globalThis.__waRuntime, WaRuntime.prototype)`. The socket and state stay, the methods become the current ones |
| `lib/wa-runtime.ts:606, 614, 707, 754` | four socket event handlers written inline in `wireSocketEvents` | move each body into a method (`onCredsUpdate`, `onConnectionUpdate`, `onMessagesUpsert`, `onMessagesUpdate`); the listener is one line that calls the method, so the swap above reaches it |
| `lib/wa-runtime.ts:146` | logger level from `OSKAR_WA_DEBUG`, fixed when the object is built | read the level when logging |
| `lib/wa-runtime.ts:510-512` | comment documenting the restart | delete once the swap is in |
| `app/api/admin/crm/activities/wa-outbound/route.ts:83-87` | `typeof wa.checkWhatsApp === 'function'` guard | delete |
| `app/api/admin/crm/activities/wa-outbound/route.ts:108-113` | 501 `restart_required` | delete |
| `app/api/admin/crm/wa-check/route.ts:27` | same guard | delete |
| `lib/bridge-process-manager.ts:1083-1087` | the one bridge manager object, methods of the boot copy | same prototype swap |
| `instrumentation.ts:55-56` | boots the WhatsApp runtime | stays (a socket has to be opened once) |

One rule comes with the swap: a new field must not rely on the constructor, because the existing object was
built by the old one. Give new fields their value where they are first used.

### A3. Database: schema and replay run once

| Line | What it holds | Proposed change |
|---|---|---|
| `lib/crm-boot.ts:45, 50` | `ensureSchema` runs only when the handle is first opened | keep a schema number next to the DDL; `getDb()` runs `ensureSchema` again when the number changed. `lib/scheduled-sends.ts:53-60` already works around this by hand |
| `lib/crm-boot.ts:60-61` | replay of the event log runs once per start | export it through a route, `POST /api/admin/crm/replay` (the import route already applies events to the live database: `app/api/admin/crm/xlsx-import/route.ts:8`) |
| `scripts/sync-crm.sh:59-65` | kills the hub's workers so the replay runs | call the replay route instead |
| `scripts/backfill-from-xlsx.mjs:29, 190` | "restart Next.js to trigger boot replay" | call the replay route |
| `instrumentation.ts:48-49` | `bootCrm()` | stays |

## B. Settings that are read once and kept

**Why.** In dev, Next.js reloads `.env.local` when it changes (`setup-dev-bundler.js`, `envChange` →
`loadEnvConfig`). In production it does not, and each worker has its own copy. `lib/mail-config.ts:62-64`
already shows the fix: read `.env.local` first, then `process.env`.

| Line | What it holds | Proposed change |
|---|---|---|
| `app/api/admin/settings/keys/route.ts:12-14` | comment "Restart … is required" | delete |
| `app/api/admin/settings/keys/route.ts:288-292` | returns `restartRequired: true` | also set `process.env[key]` for this process; return `restartRequired: false` |
| `app/api/admin/settings/mail/route.ts:8-10, 107-111` | same; already untrue, since the mail config reads the file | return `false` |
| `public/admin.html:2016` | shows "saved — restart dev server" | "saved" |
| `app/api/chat/route.ts` (2×), `lib/claude-api-loop.ts` | `process.env.ANTHROPIC_API_KEY` | `readEnvFile(ENV_FILE)` first, as the mail config does |
| `lib/bridge-process-manager.ts` (2×), `lib/webdev.ts` | `process.env.CLAUDE_CODE_OAUTH_TOKEN` | same |
| `lib/consular/pagespeed.ts`, `lib/gemini-loop.ts` | `process.env.GOOGLE_API_KEY` | same |
| `lib/gemini.ts:6, 9` | image and text model ids, fixed when the module loads | read inside the call |
| `lib/omni.ts:29` | video model id | same |
| `lib/vertex.ts:14, 16-29` | key file path and the service account, "Read once" | keep the account together with the key file's date; build it again when the date changed |
| `lib/gemini.ts:23-37` | the Vertex URL, built once from that account | build it per call from `vertexAccount()` |
| `lib/event-log.ts:33` | node id | read per event |
| `app/api/admin/sync/status/route.ts:22` | sync hub address | read per request |
| `app/api/silke-contact/route.ts:45-46`, `feyer-contact:50`, `paradiso-contact:48`, `barbazza-contact:63` | the mail connection is kept after the first success; changed mail settings are not used | keep it together with the settings it was built from; build again when they differ |
| `lib/scrapers/fsp.ts:585-588` | the sitemap list, kept for the life of the process | keep it with a time; fetch again after a day |

## C. Files Next.js loads only at start

No code change makes these hot. Under `node server.js` nothing even watches them: the watcher that makes
`next dev` restart itself lives in Next's own `start-server.js`, which a custom server does not use.

| File | Lines | Proposal |
|---|---|---|
| `next.config.js` | 5, 7-13, 21-38 (all of it) | treat as frozen. A new package that must be loaded natively (the list at 21-38) is the one case that still needs a restart |
| `server.js` | 33-35 (port, host, mode), 49-51 (timeouts) | the file exists only for the three timeout lines. Its own header (23-26) names the real fix: move `/api/edit-image` to the job pattern `/api/mcp/generate-image` already uses. After that the timeouts are not needed |
| `instrumentation.ts` | all | after section A it holds one clock and two boots and has no reason to change |

## D. Compiled only when the server starts

`package.json` runs `predev` = `build:mcp` + `build:admin-topbar` before `node server.js`. Between starts,
nothing rebuilds them.

| Line | What it holds | Proposed change |
|---|---|---|
| `app/api/mcp/server/route.ts:47` | imports `@/mcp-server/dist/server-factory.js` | import `@/mcp-server/server-factory` (the TypeScript source); then a changed tool is compiled like any other file |
| `lib/api-mcp-bridge.ts:18-21` | imports `@/mcp-server/dist/tools.js` | import `@/mcp-server/tools`; the hand-written types at 23 ff. can go |
| `mcp-server/tools.ts:16-20` and siblings | import each other as `./x.js` | **to test:** whether the bundler resolves `./x.js` to `./x.ts`; if not, drop the `.js` |
| `package.json` `predev` / `prebuild` | `build:mcp` | remove once nothing imports `dist` (I found no other user) |
| `app/api/mcp/server/route.ts:135-175` | a built MCP server per agent connection, tool list fixed when built | note the tool files' date in the entry; when it changed, take the existing `forceRebuild` path (`:150`) |
| `public/admin-topbar.js` ← `components/TopBar.tsx` and others, via `scripts/build-admin-topbar.mjs` | bundle built at start | serve it from a route that runs the same esbuild call when a source is newer than the bundle |

## E. Agent processes keep what they were started with

Not a server restart, but the same effect: a changed agent file does nothing for a running agent.

| Line | What it holds | Proposed change |
|---|---|---|
| `lib/bridge-process-manager.ts:407-408, 419` | worker: system prompt written to a temp file at spawn | — |
| `lib/bridge-process-manager.ts:554-555, 579` | main bridge: same | remember the newest date of the agent files the prompt was built from; at the start of a turn, if a file is newer, end the process and start it with `--resume` (the mapping for that exists, `:14`) |
| `lib/bridge-process-manager.ts:417, 576` | `--model` fixed at spawn | already handled by the model switch |
| `lib/bridge-process-manager.ts:420, 580` | MCP config fixed at spawn | same date check |

## F. Browser tabs

| Line | What it holds | Proposed change |
|---|---|---|
| `next.config.js` (no `allowedDevOrigins`) | Next's dev server refuses its update channel to any host name other than localhost (`block-cross-site-dev.js`). A tab opened under another name never updates itself | list the names the server is opened under. This is a config line: it needs the one restart it is meant to end. Not needed on this MacBook (localhost) |
| `app/crm/crm-data.ts:77-81` | the 15-second poll | in production a tab keeps its code until reloaded: send the deploy version with the poll answer and reload the tab when it changes |

## G. Production (awesome-ux.ch)

`scripts/deploy-server.sh:154-170` and `scripts/pull-codebase.sh:81-87` swap the built `.next` and restart
the workers. A production build is fixed code; no change to the app removes this. What reduces how often it
is needed: behaviour that lives in files read at the moment of use (agent files, templates, settings) instead
of code.

## H. The practice mini (not re-read today)

- The fork has more boot-started work than this copy (the 01:00 audit ticker in `lib/nightly-audit.ts`, mail
  sweeps). Section A applies to each of them.
- On 11 November a newly created route file answered 404 there until restart. Nothing in A–F explains that:
  a healthy dev server compiles new routes. Either its compiler was stuck after long uptime (known here:
  memory note "dev server wedge", 6 days), or it does not see file changes. For the second case Next has a
  setting, `watchOptions.pollIntervalMs` in `next.config.js`. This needs a look on the mini first.
- Its browsers reach it as `praxis-oppliger.ch:2000`, so section F's first row applies there.

## Not restart causes (checked, left alone)

The other process-wide registries only hold data, not code: `lib/event-bus.ts:130`,
`lib/ask-user-bus.ts:52`, `lib/agent-inbox-bus.ts:220`, `lib/build-escrow.ts:110`,
`lib/scout-backfill-progress.ts:48`, `lib/scout-discover-progress.ts:57`, `lib/scrapers/http.ts:50`,
`lib/thumbnail-generator.ts:47`, `lib/screenshot.ts:116`. A change to the shape of what they store still
needs a new key name (as `agent-inbox-bus.ts:219` does with `state-v4`).

## Order I would do it in

1. A1 + A2 (the clock route, the prototype swap). Removes the largest group and the three "until restart" guards.
2. B (settings). Small, removes the "restart dev server" message.
3. D (MCP sources). One test decides whether it is a two-line change.
4. A3, E, F.
