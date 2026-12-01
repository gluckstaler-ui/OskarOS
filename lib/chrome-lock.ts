// ============================================================================
// lib/chrome-lock.ts — one headless Chrome at a time on this machine.
//
// 2026-12-01, awesome-ux.ch: two canvas walks started together and the second Chrome died with
// "pthread_create: Resource temporarily unavailable" — the hosting account allows 200 processes
// (threads count), and two Chromes plus Oskar pass it; one Chrome starts in under half a second.
// So every job that starts Chrome (canvas walks and compares, Scout's screenshots) takes this lock.
// It is a folder in the temp dir, so it holds across the several Node workers LiteSpeed may run;
// a lock older than 4 minutes is a dead job's (walks time out at 3) and is taken over.
// ============================================================================
import { mkdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const LOCK = join(tmpdir(), 'oskar-chrome.lock')
const STALE_MS = 240_000
const GIVE_UP_MS = 600_000

export async function withChromeLock<T>(fn: () => Promise<T>): Promise<T> {
  const t0 = Date.now()
  for (;;) {
    try {
      mkdirSync(LOCK)
      break
    } catch {
      try {
        if (Date.now() - statSync(LOCK).mtimeMs > STALE_MS) { rmSync(LOCK, { recursive: true, force: true }); continue }
      } catch { continue }
      if (Date.now() - t0 > GIVE_UP_MS) throw new Error('another job has held the browser for 10 minutes')
      await new Promise((r) => setTimeout(r, 500))
    }
  }
  try {
    return await fn()
  } finally {
    rmSync(LOCK, { recursive: true, force: true })
  }
}
