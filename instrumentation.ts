// ============================================================================
// instrumentation.ts — Next.js server-boot hook
// WP-CRM-F19 (Ralph 2026-05-25)
//
// Next.js calls this `register()` function exactly once when a new server
// instance starts (cold start, full restart). It is NOT called during hot
// module replacement, so the WhatsApp runtime singleton it boots survives
// every code edit in dev mode.
//
// We only boot the runtime in the Node.js server runtime (not Edge runtime),
// since Baileys requires Node's native modules (`fs`, `net`, etc).
//
// If saved creds exist, the runtime reconnects silently. If not, it stays
// idle until the user hits "Generate QR code" in Settings → WhatsApp.
// Either way, /api/admin/whatsapp/status starts returning meaningful data
// the moment the Next.js server is up — no second process to start.
// ============================================================================

export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  // Build phase: Next.js runs instrumentation during the production build
  // step too (e.g. for prerender data collection). We don't want to open a
  // WhatsApp socket while compiling — skip unless we're actually serving.
  if (process.env.NEXT_PHASE === 'phase-production-build') return

  // Ralph 2026-06-05 — push the WHOLE dev server to the highest scheduling
  // priority the OS will grant. On systems with more Performance cores than
  // Efficiency cores (Apple Silicon, modern desktops, most CI runners), a
  // high-priority process biases toward the faster cores. Cross-platform
  // via Node's built-in os.setPriority — no shell-outs, no taskpolicy /
  // renice wrappers. Mac is not special-cased anywhere. Failures (e.g.
  // Linux without CAP_SYS_NICE rejecting negative nice) gracefully fall
  // back through priority tiers until one is accepted.
  try {
    const { elevateCurrentProcess } = await import('./lib/process-scheduling')
    elevateCurrentProcess()
  } catch (err) {
    console.warn('[instrumentation] priority elevation failed:', err)
  }

  // WP-CRM-F22 (2026-05-25): boot the CRM SQLite + event-log layer FIRST.
  // crm-boot opens db/crm.db, runs schema DDL, optionally bootstraps from
  // the legacy xlsx on first boot, and replays the event log to bring the
  // SQLite projection up to date. The WhatsApp runtime depends on it
  // (updateWaStatusByMessageId, appendActivity, etc. all read/write SQLite),
  // so the order matters.
  try {
    const { bootCrm } = await import('./lib/crm-boot')
    await bootCrm()
  } catch (err) {
    console.error('[instrumentation] crm-boot failed:', err)
  }

  // The background jobs — WhatsApp socket, scheduled sends, Consular autopilot — run in ONE process per
  // install (WP-MAIN-REFACTOR-001 item 1): the one holding db/.background-jobs.lock. Every worker boots the
  // CRM above (a second replay does no harm); a worker without the lock checks once a minute whether its
  // owner is gone and then takes the jobs over.
  const startJobs = async () => {
    try {
      const { getRuntime } = await import('./lib/wa-runtime')
      await getRuntime().boot()
    } catch (err) {
      console.error('[instrumentation] wa-runtime boot failed:', err)
    }

    // Scheduled sends (Ralph 2026-08-22): fire due WhatsApp/email schedules by
    // replaying the composer's payload into the same gated outbound routes.
    // Node-local by design — see lib/scheduled-sends.ts.
    try {
      const { startScheduledSendTicker } = await import('./lib/scheduled-sends')
      startScheduledSendTicker()
    } catch (err) {
      console.error('[instrumentation] scheduled-send ticker failed to start:', err)
    }

    // Consular auto-respond (Ralph 2026-08-22): every 15 min sweep mail and let
    // the Consular answer new inbound on auto_respond-flagged prospects directly.
    // No-op while no prospect carries the flag.
    try {
      const { startAutoRespondHeartbeat } = await import('./lib/auto-respond')
      startAutoRespondHeartbeat()
    } catch (err) {
      console.error('[instrumentation] auto-respond heartbeat failed to start:', err)
    }
  }
  const { ownsBackgroundJobs, backgroundOwner } = await import('./lib/background-owner')
  if (ownsBackgroundJobs()) {
    await startJobs()
  } else {
    console.log(`[instrumentation] background jobs run in process ${backgroundOwner()}; process ${process.pid} waits`)
    const wait = setInterval(() => {
      if (!ownsBackgroundJobs()) return
      clearInterval(wait)
      console.log(`[instrumentation] process ${process.pid} takes the background jobs over`)
      void startJobs()
    }, 60_000)
    wait.unref?.()
  }
}
