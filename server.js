/**
 * Custom Next.js dev/prod server — exists for ONE reason: extend Node's
 * default HTTP `requestTimeout` (300_000ms / 5 min) so long-running Nano
 * Banana generations don't get their connection silently dropped.
 *
 * Symptom this fixes (Ralph 2026-06-28):
 *   - Panel "Generate" hits /api/edit-image directly (synchronous).
 *   - Nano returns in 60–250s normally, but slower prompts push past 300s.
 *   - Without this server, Node drops the connection at exactly 5min with
 *     an empty body → frontend's `await response.json()` throws
 *     `SyntaxError: Unexpected end of JSON input`.
 *   - `export const maxDuration` in the route is a Vercel adapter hint —
 *     it does nothing in `next dev` or `next start` locally.
 *
 * The fix: bump `server.requestTimeout` + `server.headersTimeout` to 15min
 * before listen(). Hot reload, server actions, middleware, etc. all keep
 * working — custom server only overrides the socket-level timeouts.
 *
 * To use:
 *   - dev:  `node server.js` (replace `next dev` in package.json scripts)
 *   - prod: `node server.js NODE_ENV=production`
 *
 * Long-term fix is to move /api/edit-image to the escrow pattern that
 * /api/mcp/generate-image already uses (return 202 + jobId immediately,
 * publish image_ready event when work completes). This server timeout is
 * the cheap unblock until that refactor lands.
 */

// Thread pool (nightly audit, 2026-12-12). Node resolves host names (getaddrinfo) and reads files on the
// same four threads. On 10 Dec 2026, twice, the network was half gone, and every request, even
// /api/version, answered after 34–37 s, all at the same moment, with mail `ENOTFOUND` and WhatsApp
// `timedOut` beside them: the picture of four name lookups waiting for their timeout while every file
// read queues behind them. Shown with a script (four held threads delay one readFile until they end;
// with 16 threads it does not wait); not caught live, so if the 34 s blocks come back with this in
// place, the cause is another one. Must be set before the pool's first use, so it sits at the top.
process.env.UV_THREADPOOL_SIZE ||= '16'

// Workers start the `node` on the PATH, not the versioned file behind it (nightly audit, 2026-12-26).
// `process.execPath` is the resolved file, /opt/homebrew/Cellar/node/<version>/bin/node. Homebrew replaces
// that folder at every Node upgrade (21 Dec and 25 Dec 2026, the second 43 minutes after a server start),
// and from then on everything forked from this process answers «spawn … ENOENT»: Next's own compile
// workers (a page not compiled since the start hangs for 60 s) and, before a9282b1, ours. The link on the
// PATH (/opt/homebrew/bin/node) is moved to the new version by the same upgrade, so naming the link
// instead keeps forks alive across it. Only when the link is this very program today.
{
  const fs = require('fs'), path = require('path')
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    const link = path.join(dir, 'node')
    try { if (link !== process.execPath && fs.realpathSync(link) === process.execPath) { process.execPath = link; break } } catch {}
  }
}

// Dev-mode heap leak (Step 1.2, 2026-11-22). React 19's Flight server, in
// DEV builds only, installs an async_hooks hook that records every promise in
// a `pendingOperations` map and chains them (.awaited / .previous), which
// keeps them alive: the MacBook dev server grew past 1.3 GB in 3 days while
// the production hub stays flat (facebook/react#38085, #38106; next 16.2.6 /
// react 19.2.6). This refuses ONLY that hook (its four callbacks and the
// `pendingOperations` name, checked against the installed build) and hands
// React an inert one. What is lost: React's dev-only async debug info.
// It must run before Next loads React, so it sits above require('next').
if (process.env.NODE_ENV !== 'production') {
  const ah = require('async_hooks'), orig = ah.createHook
  ah.createHook = function (cbs) {
    if (cbs?.init && cbs?.before && cbs?.promiseResolve && cbs?.destroy
        && String(cbs.init).includes('pendingOperations')) {
      return { enable() { return this }, disable() { return this } }
    }
    return orig.apply(this, arguments)
  }
}

const { createServer } = require('http')
const { parse } = require('url')
const next = require('next')

// SIGTERM always ends the server (Ralph 2026-11-15, the practice fork: "the sigterm should eat everything").
// A library's own SIGTERM handler keeps Node alive otherwise and «Restart Server» did nothing.
// ops/oskar.sh starts the next server (the hub: LiteSpeed starts a fresh worker on the next request).
process.on('SIGTERM', () => process.exit(143))

const dev = process.env.NODE_ENV !== 'production'
const port = parseInt(process.env.PORT || '3000', 10)
const hostname = process.env.HOSTNAME || 'localhost'

const app = next({ dev, hostname, port })
const handle = app.getRequestHandler()

app.prepare().then(() => {
  const server = createServer((req, res) => {
    const parsedUrl = parse(req.url, true)
    handle(req, res, parsedUrl)
  })

  // The actual fix. Node 18+ defaults: requestTimeout 300_000, headersTimeout
  // 60_000, keepAliveTimeout 5_000. We need request to be longer than the
  // worst-case Nano roundtrip (gen + describe + proofread ~250s + slack).
  server.requestTimeout = 900_000   // 15 min
  server.headersTimeout = 905_000   // must be ≥ requestTimeout per Node docs
  server.keepAliveTimeout = 65_000  // > typical LB idle to avoid 502s

  // Dev listens on 127.0.0.1 only (Step 1.2): on *:3000 every API route was
  // open to any network the MacBook joins. Production keeps Node's default
  // (all interfaces) for the hub's web server in front. BIND_HOST overrides
  // both, e.g. BIND_HOST=0.0.0.0 to reach a dev server from a phone on the LAN.
  const bindHost = process.env.BIND_HOST || (dev ? '127.0.0.1' : undefined)
  server.listen(port, bindHost, () => {
    console.log(
      `> Ready on http://${bindHost || hostname}:${port} ` +
      `(requestTimeout=${server.requestTimeout}ms — long-Nano-call safe)`
    )
  })

  // Stall watch (nightly audit, 2026-12-17). On 10 and 16 Dec 2026 every request, even
  // /api/version, took 10 to 75 s for minutes, with WhatsApp `timedOut` beside it and the Mac
  // awake: the whole process stood still, and the log could not say why. A one-second timer that
  // fires more than 5 s late writes how late, with the machine's load and free memory, so the next
  // block names its cause (load high: the Mac was starved; load low: something in this process
  // held the loop). After a sleep of the Mac the line appears once with the length of the sleep.
  const os = require('os')
  let lastTick = Date.now()
  setInterval(() => {
    const now = Date.now(), late = now - lastTick - 1000
    lastTick = now
    if (late > 5000) {
      console.warn(
        `[stall] ${new Date(now).toISOString()} the server stood still for ${Math.round(late / 1000)} s ` +
        `(load ${os.loadavg()[0].toFixed(1)}, free memory ${(os.freemem() / 2 ** 30).toFixed(1)} GB, ` +
        `rss ${(process.memoryUsage.rss() / 2 ** 30).toFixed(1)} GB)`
      )
    }
  }, 1000).unref()
})
