// ============================================================================
// lib/event-log.ts — append-only event log, single source of truth
// WP-CRM-F22 (Ralph 2026-05-25)
//
// Every state mutation in the CRM goes through `appendEvent` BEFORE touching
// SQLite. If the SQLite write fails after a successful event append, the
// next boot's replay re-derives the row. Log is upstream of cache. See
// docs/Feature-X.md §15 [SYNC-L] for the invariant.
//
// Durability properties:
//   1. Atomicity — single appendFileSync writeSync call. On Linux, O_APPEND
//      writes ≤ ~4 KB to regular files are atomic in practice (artifact of
//      kernel page-cache implementation, NOT POSIX-mandated). Events stay
//      <4 KB by convention; appendEvent asserts on serialize.
//   2. Durability — fsync after every write. Cost ~5–10 ms on SSD.
//      Without this, kernel writeback delay (~30 s) would let "successful"
//      events vanish on power loss.
//   3. Multi-process safety — proper-lockfile around the entire open-write-
//      fsync-close sequence. Prevents log corruption when `npm run sync` or
//      `npm run backfill` runs concurrently with `next dev`.
//   4. Truncated-line tolerance — replay reads JSONL line-by-line; on a
//      malformed terminal line (typically a partial write from a process
//      kill mid-append), logs a warning and skips. Earlier lines are intact.
// ============================================================================

import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, writeSync } from 'fs'
import { join } from 'path'
import { parseEnv } from 'util'
import * as lockfile from 'proper-lockfile'
import { ulid } from 'ulid'

const PROJECT_ROOT = process.cwd()
const EVENTS_DIR = join(PROJECT_ROOT, 'db', 'events')

// The machine's name lives in its .env.local (Step 2.2). The Next server loads
// that file; a script started with `npx tsx` does not, so it used to write
// events-unknown.jsonl (which the sync never carries) and, on the hub, number
// from the MacBook's range (crm-store.ts idRange reads OSKAR_NODE_ID). Every
// process in this folder now takes the same name from the same file.
if (!process.env.OSKAR_NODE_ID) {
  try {
    const fromFile = parseEnv(readFileSync(join(PROJECT_ROOT, '.env.local'), 'utf8')).OSKAR_NODE_ID
    if (fromFile) process.env.OSKAR_NODE_ID = fromFile
  } catch { /* no .env.local in this folder: the name stays unset */ }
}
const NODE_ID = process.env.OSKAR_NODE_ID || 'unknown'
const LOG_PATH = join(EVENTS_DIR, `events-${NODE_ID}.jsonl`)

mkdirSync(EVENTS_DIR, { recursive: true })

// ─── Event envelope (locked in WP-CRM-F21) ──────────────────────────────────

export type EventEntity = 'prospect' | 'activity' | 'contact' | 'raw_prospect' | 'merge_conflict' | 'suggestion'
export type EventOp = 'insert' | 'update' | 'delete' | 'soft_delete' | 'upsert'
export type EventSource = 'live' | 'backfill' | 'sync' | 'manual_import' | 'wp-121-seed'

export interface Event {
  schema_version: 1
  id: string                         // 'evt_<ulid>'
  ts: string                         // ISO 8601, event-creation time (always known)
  lamport: number
  node: string                       // 'ralph-mac' | 'filippo-mac' | 'server'
  actor: string                      // 'ralph' | 'filippo' | 'scraper' | 'system' | 'import'
  entity: EventEntity
  entity_id: string
  op: EventOp
  field?: string                     // present iff op === 'update'
  prev?: unknown
  next?: unknown
  payload?: Record<string, unknown>  // for op === 'insert' carries the full row
  source: EventSource
}

// Ralph 2026-06-11: the byte-size cap is GONE — no event is "too big" to write.
// It claimed to "preserve append atomicity," but atomicity is already guaranteed
// by proper-lockfile (appends are serialized) + crm-replay's torn-tail skip on
// boot. So the cap was belt-and-suspenders that only ever did harm: the
// TASTED-redesign blobs (who portrait · pitch rows · cites · queried + capture;
// `prev` AND `next` both ride the UPDATE envelope, doubling the weight) crossed
// 4 KB and the throw stamped good verdicts FAILED
// (R868/R1039/R1100/R1107/R1118/R1082, 2026-06-10). An event is whatever the
// agent needs to write. The Consular's SQL authority writes home unobstructed.

function assertEnvelopeShape(event: Event): void {
  if (event.schema_version !== 1) {
    throw new Error(`event-log: invalid schema_version ${event.schema_version}`)
  }
  if (typeof event.id !== 'string' || !event.id.startsWith('evt_')) {
    throw new Error(`event-log: invalid id "${event.id}"`)
  }
  if (typeof event.ts !== 'string' || !event.ts) {
    throw new Error('event-log: event.ts required')
  }
  if (typeof event.lamport !== 'number' || !Number.isFinite(event.lamport)) {
    throw new Error('event-log: event.lamport required')
  }
  if (!event.node || !event.entity || !event.entity_id || !event.op) {
    throw new Error('event-log: node/entity/entity_id/op required')
  }
  if (event.op === 'update' && !event.field) {
    throw new Error(`event-log: op=update requires field (event ${event.id})`)
  }
}

// ─── Append (the only write path) ───────────────────────────────────────────

/**
 * Append a single event to the local log. Log-first, then caller updates
 * SQLite. If SQLite write fails after this returns, the next boot's
 * replay re-derives the row from the log.
 *
 * Async because of proper-lockfile.
 */
// One append at a time inside this process (Step 1.7, 2026-11-22). The file
// lock (proper-lockfile: 5 retries over about a second) is there for OTHER
// processes; 50 writers inside this one fought over it and some failed with
// "Lock file is already being held". Queued on globalThis so a dev hot
// reload keeps one queue.
const appendQueueHolder = globalThis as typeof globalThis & { __oskarEventAppendQueue?: Promise<unknown> }

export function appendEvent(event: Event): Promise<void> {
  const run = (appendQueueHolder.__oskarEventAppendQueue ?? Promise.resolve()).then(() => appendEventLocked(event))
  appendQueueHolder.__oskarEventAppendQueue = run.catch(() => { /* the caller gets the error */ })
  return run
}

async function appendEventLocked(event: Event): Promise<void> {
  assertEnvelopeShape(event)
  const line = JSON.stringify(event) + '\n'
  // Ensure the file exists before locking (lockfile.lock on a non-existent
  // path can fail under some implementations).
  if (!existsSync(LOG_PATH)) {
    const fd = openSync(LOG_PATH, 'a')
    closeSync(fd)
  }
  const release = await lockfile.lock(LOG_PATH, {
    retries: { retries: 5, minTimeout: 50, maxTimeout: 250 },
    stale: 5_000,
  })
  try {
    const fd = openSync(LOG_PATH, 'a')
    try {
      writeSync(fd, line)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
  } finally {
    await release()
  }
}

// ─── Convenience: build a fresh event with sensible defaults ────────────────

export function makeEvent(
  partial: Omit<Event, 'schema_version' | 'id' | 'ts' | 'lamport' | 'node' | 'source'> &
    Partial<Pick<Event, 'source'>>,
): Event {
  return {
    schema_version: 1,
    id: `evt_${ulid()}`,
    ts: new Date().toISOString(),
    lamport: nextLamport(),
    node: NODE_ID,
    source: partial.source ?? 'live',
    actor: partial.actor,
    entity: partial.entity,
    entity_id: partial.entity_id,
    op: partial.op,
    field: partial.field,
    prev: partial.prev,
    next: partial.next,
    payload: partial.payload,
  }
}

// ─── Lamport counter ────────────────────────────────────────────────────────
//
// In-memory only. No separate persistence file — the log itself is the
// source of truth. At boot, lib/crm-replay.ts walks all log files, finds
// max(lamport), and calls setLamportFromReplay(maxSeen). Subsequent
// nextLamport() calls return monotonically-increasing values from there.

let _lamport = 0

export function nextLamport(): number {
  return ++_lamport
}

/** Bump on receipt of a sync-pulled event (Group A, Feature-X WP-106). */
export function bumpLamport(received: number): void {
  _lamport = Math.max(_lamport, received) + 1
}

/** Called by replay at boot to seed the counter from the log. */
export function setLamportFromReplay(maxSeen: number): void {
  _lamport = maxSeen
}

export function currentLamport(): number {
  return _lamport
}

// ─── Path accessors (for replay + diagnostics) ──────────────────────────────

export function getLogPath(): string {
  return LOG_PATH
}

export function getEventsDir(): string {
  return EVENTS_DIR
}

export function getNodeId(): string {
  return NODE_ID
}
