// ============================================================================
// lib/background-owner.ts — one process per install runs the background jobs.
//
// WP-MAIN-REFACTOR-001 item 1 (1 Dec 2026): instrumentation.ts runs in EVERY Node worker of an install.
// LiteSpeed decides how many workers the hub runs (the account has no setting for it; one was measured
// on 1 Dec), and a second worker would open a second WhatsApp socket on the same login, sweep the mail
// twice and let the Consular autopilot answer the same message twice. So the WhatsApp socket, the
// scheduled-send ticker and the autopilot run only in the process that holds db/.background-jobs.lock
// (its pid inside). A lock whose process is gone (a deploy or the watchdog ended it) is taken over.
// ============================================================================
import { mkdirSync, openSync, readFileSync, unlinkSync, writeSync, closeSync } from 'node:fs'
import { join } from 'node:path'

const LOCK = join(process.cwd(), 'db', '.background-jobs.lock')

const alive = (pid: number) => {
  try { process.kill(pid, 0); return true } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM' }
}

/** Whether THIS process runs the background jobs; takes the lock when it is free or its owner is gone. */
export function ownsBackgroundJobs(): boolean {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      mkdirSync(join(process.cwd(), 'db'), { recursive: true })
      const fd = openSync(LOCK, 'wx')
      writeSync(fd, String(process.pid))
      closeSync(fd)
      process.once('exit', () => { try { if (readFileSync(LOCK, 'utf8').trim() === String(process.pid)) unlinkSync(LOCK) } catch { /* gone */ } })
      return true
    } catch {
      const pid = Number(readFileSafe())
      if (pid === process.pid) return true
      if (pid && alive(pid)) return false
      try { unlinkSync(LOCK) } catch { /* another worker took it first */ }
    }
  }
  return false
}

/** The pid that runs the background jobs (for status lines), or null. */
export function backgroundOwner(): number | null {
  const pid = Number(readFileSafe())
  return pid && alive(pid) ? pid : null
}

function readFileSafe(): string {
  try { return readFileSync(LOCK, 'utf8').trim() } catch { return '' }
}
