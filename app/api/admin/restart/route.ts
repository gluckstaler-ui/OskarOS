// «Restart Server» (Lotse · Overview rail; ported from the practice fork, Ralph 2026-11-15). The Order 66 cinematic
// posts here the moment its headline is on screen (public/compaction-overlay.html, RESTART). SIGTERM ends this process
// at once — server.js makes that unconditional — and ops/oskar.sh starts the next server (the hub: LiteSpeed starts a
// fresh worker on the next request). Under /api/admin: on awesome-ux.ch it sits behind the login.
export async function POST() {
  process.kill(process.pid, 'SIGTERM')
  return new Response(null, { status: 202 })
}
