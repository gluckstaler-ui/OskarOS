// ============================================================================
// lib/crm-replay.ts — rebuild SQLite projection from the event log
// WP-CRM-F22 (Ralph 2026-05-25)
//
// Single code path used by:
//   - Boot (lib/crm-boot.ts) — incremental: the lines each log file gained
//     since the last replay (events_seen.applied_lines, Step 2.2).
//   - Manual recovery — `coldReplay()` wipes SQLite and replays from scratch.
//   - Test suite (F23) — same `applyEventsToDb` reducer, hand-built fixtures.
//
// The reducer's job is mechanical: dispatch on (entity, op), call the right
// INSERT / UPDATE / DELETE. NO derived field computation here — derived
// fields belong in the live-write path (crm-store.ts) AND must be re-emitted
// as events so replay sees them. F23's test 4 ("live writes converge to
// cold replay") enforces this.
// ============================================================================

import { existsSync, readFileSync, readdirSync } from 'fs'
import { join } from 'path'
import type Database from './sqlite'
import type { Event } from './event-log'
import { getEventsDir, setLamportFromReplay } from './event-log'

export interface ReplayResult {
  appliedEventCount: number
  highestLamportPerNode: Record<string, number>
  malformedLineCount: number
  /** Incremental replay only: lines skipped because the same field already
   *  holds a later change, and lines SQLite refused on a constraint. */
  olderSkipped?: number
  refusedSkipped?: number
}

// ─── Public entry points ────────────────────────────────────────────────────

/**
 * Drop ALL rows in the projection and rebuild from every event in the log.
 * Used by manual recovery and by the test suite. The boot path uses
 * `incrementalReplay` instead — same result, faster on large logs.
 */
export function coldReplay(db: Database): ReplayResult {
  // FKs OFF during a full rebuild (Ralph 2026-06-03): the event log is the
  // source of truth, but replaying the *entire* history in lamport order can
  // transiently reference a not-yet-inserted / since-deleted / id-reused parent
  // (e.g. a contact whose prospect was deleted-then-recreated, or a reused
  // prospect id). The NET projection is consistent; enforcing per-statement FKs
  // mid-replay would crash recovery. Re-enabled after. Live writes keep FKs ON.
  db.pragma('foreign_keys = OFF')
  try {
    truncateProjection(db)
    const { events, malformedLineCount } = readAllEvents()
    const result = applyEventsToDb(db, events)
    baselineLogCursors(db)
    return { ...result, malformedLineCount }
  } finally {
    db.pragma('foreign_keys = ON')
  }
}

/**
 * Apply the log lines that arrived since the last replay (Step 2.2, Ralph
 * 2026-11-22: the log is the two-way sync channel; this is its repair).
 *
 *  · Progress per file = how many complete lines of `events-<node>.jsonl`
 *    are applied (events_seen.applied_lines). The files are append-only, so
 *    the count is exact. Progress used to be the Lamport number, which reset
 *    to 0 on boots without new events and on hot reloads: every line written
 *    after a reset sat below the cursor and was skipped (3,810 by Nov 2026).
 *  · A file whose first line changed was replaced (the new log after the
 *    merge): it is read again from line 1.
 *  · When two machines changed the same field, the later change wins (event
 *    time; the node name breaks a tie). A delete always applies, so a row
 *    whose lead was deleted on the other machine is not brought back.
 *  · A line SQLite refuses on a constraint (its lead is gone, a required
 *    field is empty) is skipped and counted, never retried forever.
 * Already-applied lines are re-applied harmlessly: inserts never overwrite,
 * updates follow the same later-change-wins rule.
 */
export function incrementalReplay(db: Database): ReplayResult {
  const files = readLogFiles()
  const cursors = new Map(
    (db.prepare('SELECT node, applied_lines, first_event_id FROM events_seen').all() as Array<{
      node: string; applied_lines: number | null; first_event_id: string | null
    }>).map(c => [c.node, c]),
  )
  const latest = new Map<string, string>()
  const pending: LogLine[] = []
  let malformed = 0
  let maxLamport = 0
  for (const f of files) {
    const c = cursors.get(f.node)
    let from = Number(c?.applied_lines ?? 0)
    if (c?.first_event_id && f.firstEventId && c.first_event_id !== f.firstEventId) from = 0
    if (from > f.lines.length) from = 0
    for (const l of f.lines) {
      if (!l.event) { if (l.index >= from) malformed += l.malformed ? 1 : 0; continue }
      maxLamport = Math.max(maxLamport, Number(l.event.lamport) || 0)
      if (l.index < from) remember(latest, l.event)
      else pending.push(l)
    }
  }
  pending.sort((x, y) =>
    x.event!.ts.localeCompare(y.event!.ts) || x.node.localeCompare(y.node) || x.index - y.index)

  let applied = 0, older = 0, refused = 0
  db.transaction(() => {
    for (const l of pending) {
      const e = l.event!
      if (isOlderThanApplied(latest, e)) { older++; continue }
      try {
        applyOne(db, e)
        applied++
      } catch (err) {
        if (!isConstraintError(err)) throw err
        refused++
        console.warn(`[crm-replay] ${l.node} line ${l.index + 1} (${e.entity} ${e.op} ${e.entity_id}) refused by SQLite, skipped: ${(err as Error).message}`)
      }
      remember(latest, e)
    }
    writeLineCursors(db, files)
  }).immediate()   // runs beside live writes now (the sync applies while the server runs): take the write lock first

  setLamportFromReplay(maxLamport)
  if (older || refused) console.log(`[crm-replay] skipped ${older} older change(s), ${refused} refused line(s)`)
  return { appliedEventCount: applied, highestLamportPerNode: {}, malformedLineCount: malformed, olderSkipped: older, refusedSkipped: refused }
}

/**
 * Mark every line now in the log as applied, without applying anything. Run
 * once when an existing crm.db first gets line cursors (lib/crm-boot.ts) —
 * that database already holds what its old replay could apply, and replaying
 * the old files again would carry over rows from before the merge whose ids
 * collide — and after a cold replay.
 */
export function baselineLogCursors(db: Database): void {
  writeLineCursors(db, readLogFiles())
}

function writeLineCursors(db: Database, files: LogFile[]): void {
  const up = db.prepare(`
    INSERT INTO events_seen (node, highest_lamport, highest_event_id, applied_at, applied_lines, first_event_id)
    VALUES (?, 0, '', ?, ?, ?)
    ON CONFLICT(node) DO UPDATE SET
      applied_at = excluded.applied_at,
      applied_lines = excluded.applied_lines,
      first_event_id = excluded.first_event_id
  `)
  const now = new Date().toISOString()
  for (const f of files) up.run(f.node, now, f.lines.length, f.firstEventId)
}

// ─── Later-change-wins bookkeeping ──────────────────────────────────────────

/** The keys a line changes: a field, a whole row (insert), or a draft slot. */
function changeKeys(e: Event): string[] {
  if (e.entity === 'suggestion') {
    const channel = String((e.payload as Record<string, unknown> | undefined)?.channel ?? '')
    return [`suggestion|${e.entity_id}|${channel}`]
  }
  if (e.op === 'update') return [`${e.entity}|${e.entity_id}|${e.field}`]
  if (e.op === 'soft_delete') return [`${e.entity}|${e.entity_id}|soft_deleted`]
  if (e.op === 'insert') return [`${e.entity}|${e.entity_id}|*`]
  return []
}

function remember(latest: Map<string, string>, e: Event): void {
  for (const k of changeKeys(e)) if ((latest.get(k) ?? '') < e.ts) latest.set(k, e.ts)
}

function isOlderThanApplied(latest: Map<string, string>, e: Event): boolean {
  if (e.op === 'delete' && e.entity !== 'suggestion') return false
  if (e.op === 'insert') return false              // ON CONFLICT DO NOTHING keeps what is there
  const keys = changeKeys(e)
  if (e.op === 'update' || e.op === 'soft_delete') keys.push(`${e.entity}|${e.entity_id}|*`)
  return keys.some(k => (latest.get(k) ?? '') > e.ts)
}

function isConstraintError(err: unknown): boolean {
  const code = (err as { errcode?: number } | null)?.errcode
  if (typeof code === 'number') return (code & 0xff) === 19
  return /constraint failed/i.test(String((err as Error)?.message ?? ''))
}

/**
 * Apply a known set of events to SQLite. Sorts by (time, node, position in the
 * input = line in its node's file) before applying — the order incremental
 * replay uses (above); the Lamport number decides nothing, it resets per
 * process (WP-MAIN-REFACTOR-001 item 3). Wraps the whole sequence in a single
 * transaction — if any event fails, the entire batch rolls back.
 *
 * Exported so the test suite (F23) can call it directly with hand-built
 * fixtures without needing the JSONL files on disk.
 */
export function applyEventsToDb(
  db: Database,
  events: Event[],
): ReplayResult {
  const sorted = events
    .map((e, i) => ({ e, i }))
    .sort((x, y) => x.e.ts.localeCompare(y.e.ts) || x.e.node.localeCompare(y.e.node) || x.i - y.i)
    .map((x) => x.e)

  let applied = 0
  const maxLamportPerNode: Record<string, number> = {}
  const lastEventIdPerNode: Record<string, string> = {}

  const tx = db.transaction(() => {
    for (const event of sorted) {
      applyOne(db, event)
      applied++
      maxLamportPerNode[event.node] = Math.max(maxLamportPerNode[event.node] ?? 0, event.lamport)
      lastEventIdPerNode[event.node] = event.id
    }
  })
  tx()

  // Update cursors. One row per node with highest_lamport seen so far.
  const cursorStmt = db.prepare(`
    INSERT INTO events_seen (node, highest_lamport, highest_event_id, applied_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(node) DO UPDATE SET
      highest_lamport = excluded.highest_lamport,
      highest_event_id = excluded.highest_event_id,
      applied_at = excluded.applied_at
  `)
  const now = new Date().toISOString()
  for (const [node, lamport] of Object.entries(maxLamportPerNode)) {
    cursorStmt.run(node, lamport, lastEventIdPerNode[node], now)
  }

  // Seed the in-memory lamport counter to the highest seen overall, so the
  // next live write gets a strictly-greater value.
  const overallMax = Math.max(0, ...Object.values(maxLamportPerNode))
  setLamportFromReplay(overallMax)

  return { appliedEventCount: applied, highestLamportPerNode: maxLamportPerNode, malformedLineCount: 0 }
}

// ─── Reducer (the only code that knows how to apply an event) ───────────────

function applyOne(db: Database, e: Event): void {
  if (e.entity === 'prospect') {
    applyProspectEvent(db, e)
  } else if (e.entity === 'activity') {
    applyActivityEvent(db, e)
  } else if (e.entity === 'contact') {
    applyContactEvent(db, e)
  } else if (e.entity === 'raw_prospect') {
    applyRawProspectEvent(db, e)
  } else if (e.entity === 'merge_conflict') {
    applyMergeConflictEvent(db, e)
  } else if (e.entity === 'suggestion') {
    applySuggestionEvent(db, e)
  }
  // Unknown entities silently skipped — forward-compat with future event types.
}

function applyProspectEvent(db: Database, e: Event): void {
  if (e.op === 'insert') {
    const p = (e.payload ?? {}) as Record<string, unknown>
    db.prepare(`
      INSERT INTO prospects (
        id, company, contact_name, phone, email, website,
        address_strasse, address_plz, address_ort, uid_number,
        stage, status, amount_chf, confidence_pct,
        next_action_date, next_action_label, tags, starred, owner,
        notes, created_at, standby_plan, lost_reason,
        sub_stage, intel_json, auto_respond, auto_respond_goals
      ) VALUES (
        @id, @company, @contact_name, @phone, @email, @website,
        @address_strasse, @address_plz, @address_ort, @uid_number,
        @stage, @status, @amount_chf, @confidence_pct,
        @next_action_date, @next_action_label, @tags, @starred, @owner,
        @notes, @created_at, @standby_plan, @lost_reason,
        @sub_stage, @intel_json, @auto_respond, @auto_respond_goals
      )
      ON CONFLICT(id) DO NOTHING
    `).run({
      id: e.entity_id,
      company: str(p.company),
      contact_name: str(p.contact_name),
      phone: str(p.phone),
      email: str(p.email),
      website: str(p.website),
      address_strasse: str(p.address_strasse),
      address_plz: str(p.address_plz),
      address_ort: str(p.address_ort),
      uid_number: str(p.uid_number),
      intel_json: str(p.intel_json) || '{}',
      stage: str(p.stage) || 'Incoming',
      status: str(p.status) || 'To do',
      amount_chf: num(p.amount_chf),
      confidence_pct: num(p.confidence_pct),
      next_action_date: str(p.next_action_date),
      next_action_label: str(p.next_action_label),
      tags: str(p.tags),
      starred: bool(p.starred) ? 1 : 0,
      owner: str(p.owner),
      notes: str(p.notes),
      created_at:
        str(p.historical_created_at) ||
        str(p.created_at) ||
        null,
      standby_plan: str(p.standby_plan),
      lost_reason: str(p.lost_reason),
      sub_stage: str(p.sub_stage),
      auto_respond: bool(p.auto_respond) ? 1 : 0,
      auto_respond_goals: str(p.auto_respond_goals),
    })
  } else if (e.op === 'update') {
    if (!e.field) return
    const allowed = ALLOWED_PROSPECT_UPDATE_FIELDS
    if (!allowed.has(e.field)) {
      console.warn(`[crm-replay] ignoring update to unknown prospect field "${e.field}"`)
      return
    }
    // Each field has its own typed column; use a parameterized stmt per field.
    const value = (e.field === 'starred' || e.field === 'auto_respond')
      ? (bool(e.next) ? 1 : 0)
      : (e.field === 'amount_chf' || e.field === 'confidence_pct')
        ? num(e.next)
        : (e.next === null || e.next === undefined ? null : String(e.next))
    db.prepare(`UPDATE prospects SET ${e.field} = ? WHERE id = ?`).run(value, e.entity_id)
  } else if (e.op === 'delete') {
    db.prepare(`DELETE FROM prospects WHERE id = ?`).run(e.entity_id)
  }
}

function applyActivityEvent(db: Database, e: Event): void {
  if (e.op === 'insert') {
    const a = (e.payload ?? {}) as Record<string, unknown>
    db.prepare(`
      INSERT INTO activities (
        id, prospect_id, timestamp, type, icon, color,
        duration_min, notes, session_id, user_id, subject,
        wa_message_id, wa_status, media_path, media_mime,
        email_message_id, email_thread_id,
        soft_deleted
      ) VALUES (
        @id, @prospect_id, @timestamp, @type, @icon, @color,
        @duration_min, @notes, @session_id, @user_id, @subject,
        @wa_message_id, @wa_status, @media_path, @media_mime,
        @email_message_id, @email_thread_id,
        0
      )
      ON CONFLICT(id) DO NOTHING
    `).run({
      id: e.entity_id,
      prospect_id: str(a.prospect_id),
      timestamp: str(a.timestamp) || e.ts,
      type: str(a.type),
      icon: str(a.icon),
      color: str(a.color),
      duration_min: a.duration_min == null ? null : num(a.duration_min),
      notes: str(a.notes),
      session_id: str(a.session_id),
      user_id: str(a.user_id),
      subject: str(a.subject),
      // NULL (not '') like the live path (crm-store appendActivity, Step 1.5): '' rows break the UNIQUE index
      wa_message_id: str(a.wa_message_id) || null,
      wa_status: str(a.wa_status),
      media_path: str(a.media_path),
      media_mime: str(a.media_mime),
      // NULL (not '') when absent — the partial index + Message-ID dedup
      // SELECTs depend on non-email activities staying out of the index.
      // '' also maps to NULL: live-path payloads carry '' for absent fields.
      email_message_id: str(a.email_message_id) || null,
      email_thread_id: str(a.email_thread_id) || null,
    })
  } else if (e.op === 'update') {
    if (!e.field) return
    const allowed = ALLOWED_ACTIVITY_UPDATE_FIELDS
    if (!allowed.has(e.field)) {
      console.warn(`[crm-replay] ignoring update to unknown activity field "${e.field}"`)
      return
    }
    const value = e.field === 'duration_min'
      ? (e.next == null ? null : num(e.next))
      : (e.next === null || e.next === undefined ? null : String(e.next))
    // the message-id fields are NULL when empty, as the live path writes them (UNIQUE indexes)
    const stored = ['wa_message_id', 'email_message_id', 'email_thread_id'].includes(e.field) && value === '' ? null : value
    db.prepare(`UPDATE activities SET ${e.field} = ? WHERE id = ?`).run(stored, e.entity_id)
  } else if (e.op === 'soft_delete') {
    db.prepare(`UPDATE activities SET soft_deleted = 1 WHERE id = ?`).run(e.entity_id)
  } else if (e.op === 'delete') {
    db.prepare(`DELETE FROM activities WHERE id = ?`).run(e.entity_id)
  }
}

function applyContactEvent(db: Database, e: Event): void {
  if (e.op === 'insert') {
    const c = (e.payload ?? {}) as Record<string, unknown>
    db.prepare(`
      INSERT INTO contacts (
        id, prospect_id, name, role, phone, email, linkedin,
        notes, title, is_decisive, created_at
      ) VALUES (
        @id, @prospect_id, @name, @role, @phone, @email, @linkedin,
        @notes, @title, @is_decisive, @created_at
      )
      ON CONFLICT(id) DO NOTHING
    `).run({
      id: e.entity_id,
      prospect_id: str(c.prospect_id),
      name: str(c.name),
      role: str(c.role),
      phone: str(c.phone),
      email: str(c.email),
      linkedin: str(c.linkedin),
      notes: str(c.notes),
      title: str(c.title),
      is_decisive: bool(c.is_decisive) ? 1 : 0,
      created_at: str(c.created_at) || e.ts,
    })
  } else if (e.op === 'update') {
    if (!e.field) return
    const allowed = ALLOWED_CONTACT_UPDATE_FIELDS
    if (!allowed.has(e.field)) {
      console.warn(`[crm-replay] ignoring update to unknown contact field "${e.field}"`)
      return
    }
    const value = e.field === 'is_decisive'
      ? (bool(e.next) ? 1 : 0)
      : (e.next === null || e.next === undefined ? null : String(e.next))
    db.prepare(`UPDATE contacts SET ${e.field} = ? WHERE id = ?`).run(value, e.entity_id)
  } else if (e.op === 'delete') {
    db.prepare(`DELETE FROM contacts WHERE id = ?`).run(e.entity_id)
  }
}

function applyRawProspectEvent(db: Database, e: Event): void {
  // Scout v1 (Ralph 2026-06-03): the pre-Kanban pool. Mirrors applyProspectEvent.
  if (e.op === 'insert') {
    const p = (e.payload ?? {}) as Record<string, unknown>
    db.prepare(`
      INSERT INTO raw_prospects (
        id, source, scraped_at, raw_payload,
        name, company, phone, email, website, country, industry,
        promoted_at, promoted_to, rejected_at, rejected_reason, scout_json
      ) VALUES (
        @id, @source, @scraped_at, @raw_payload,
        @name, @company, @phone, @email, @website, @country, @industry,
        @promoted_at, @promoted_to, @rejected_at, @rejected_reason, @scout_json
      )
      ON CONFLICT(id) DO NOTHING
    `).run({
      id: e.entity_id,
      source: str(p.source),
      scraped_at: str(p.scraped_at) || new Date(e.ts ?? Date.now()).toISOString(),
      raw_payload: str(p.raw_payload) || '{}',
      name: nul(p.name),
      company: nul(p.company),
      phone: nul(p.phone),
      email: nul(p.email),
      website: nul(p.website),
      country: nul(p.country),
      industry: nul(p.industry),
      // NULL (not '') preserved on the stamps — readRawProspects filters on IS NULL.
      promoted_at: nul(p.promoted_at),
      promoted_to: nul(p.promoted_to),
      rejected_at: nul(p.rejected_at),
      rejected_reason: nul(p.rejected_reason),
      scout_json: str(p.scout_json) || '{}',
    })
  } else if (e.op === 'update') {
    if (!e.field) return
    if (!ALLOWED_RAW_PROSPECT_UPDATE_FIELDS.has(e.field)) {
      console.warn(`[crm-replay] ignoring update to unknown raw_prospect field "${e.field}"`)
      return
    }
    const value = e.next === null || e.next === undefined ? null : String(e.next)
    db.prepare(`UPDATE raw_prospects SET ${e.field} = ? WHERE id = ?`).run(value, e.entity_id)
  } else if (e.op === 'delete') {
    db.prepare(`DELETE FROM raw_prospects WHERE id = ?`).run(e.entity_id)
  }
}

function applyMergeConflictEvent(_db: Database, _e: Event): void {
  // Populated by Feature-X WP-106 sync. Schema present, replay stub.
}

function applySuggestionEvent(db: Database, e: Event): void {
  // POSTMASTER PM-9 (spec §11): Consular reply drafts. entity_id = prospect_id.
  // The (prospect_id, channel) primary key makes upsert the natural op — one
  // pending draft per prospect per channel; send/discard emit the delete.
  const s = (e.payload ?? {}) as Record<string, unknown>
  const channel = str(s.channel)
  if (e.op === 'upsert') {
    if (!channel) return
    db.prepare(`
      INSERT INTO suggestions (prospect_id, channel, body, subject, in_reply_to, created_at)
      VALUES (@prospect_id, @channel, @body, @subject, @in_reply_to, @created_at)
      ON CONFLICT(prospect_id, channel) DO UPDATE SET
        body = excluded.body, subject = excluded.subject,
        in_reply_to = excluded.in_reply_to, created_at = excluded.created_at
    `).run({
      prospect_id: e.entity_id,
      channel,
      body: str(s.body),
      subject: nul(s.subject),
      in_reply_to: nul(s.in_reply_to),
      created_at: str(s.created_at) || e.ts,
    })
  } else if (e.op === 'delete') {
    if (channel) {
      db.prepare(`DELETE FROM suggestions WHERE prospect_id = ? AND channel = ?`).run(e.entity_id, channel)
    } else {
      db.prepare(`DELETE FROM suggestions WHERE prospect_id = ?`).run(e.entity_id)
    }
  }
}

// ─── Allowed update field whitelists (defense against malformed events) ─────

const ALLOWED_PROSPECT_UPDATE_FIELDS = new Set<string>([
  'intel_json',
  'company', 'contact_name', 'phone', 'email', 'website',
  'address_strasse', 'address_plz', 'address_ort', 'uid_number',
  'stage', 'status', 'amount_chf', 'confidence_pct',
  'next_action_date', 'next_action_label', 'tags', 'starred', 'owner',
  'notes', 'created_at', 'standby_plan', 'lost_reason',
  'sub_stage', 'auto_respond', 'auto_respond_goals',
])

const ALLOWED_ACTIVITY_UPDATE_FIELDS = new Set<string>([
  'timestamp', 'type', 'icon', 'color', 'duration_min', 'notes',
  'session_id', 'user_id', 'subject', 'wa_message_id', 'wa_status',
  'media_path', 'media_mime', 'email_message_id', 'email_thread_id',
])

const ALLOWED_CONTACT_UPDATE_FIELDS = new Set<string>([
  'name', 'role', 'phone', 'email', 'linkedin', 'notes', 'title', 'is_decisive',
])

const ALLOWED_RAW_PROSPECT_UPDATE_FIELDS = new Set<string>([
  'name', 'company', 'phone', 'email', 'website', 'country', 'industry',
  'scout_json', 'promoted_at', 'promoted_to', 'rejected_at', 'rejected_reason',
])

// ─── Log reading helpers ────────────────────────────────────────────────────

function readAllEvents(): { events: Event[]; malformedLineCount: number } {
  const dir = getEventsDir()
  if (!existsSync(dir)) return { events: [], malformedLineCount: 0 }
  const events: Event[] = []
  let malformed = 0
  for (const filename of readdirSync(dir)) {
    if (!filename.startsWith('events-') || !filename.endsWith('.jsonl')) continue
    const raw = readFileSync(join(dir, filename), 'utf-8')
    for (const line of raw.split('\n')) {
      if (!line) continue
      try {
        events.push(JSON.parse(line) as Event)
      } catch {
        malformed++
        console.warn(`[crm-replay] malformed line in ${filename} (truncated tail?): ${line.slice(0, 80)}…`)
      }
    }
  }
  if (malformed > 0) console.warn(`[crm-replay] skipped ${malformed} malformed line(s) total`)
  return { events, malformedLineCount: malformed }
}

interface LogLine { node: string; index: number; event: Event | null; malformed?: boolean }
interface LogFile { node: string; lines: LogLine[]; firstEventId: string | null }

/** Every current log file (`events-<node>.jsonl` directly in db/events/ —
 *  files moved into a subfolder are history and never replayed). Only
 *  complete lines count: a line still being written has no newline yet. */
function readLogFiles(): LogFile[] {
  const dir = getEventsDir()
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter(name => /^events-.+\.jsonl$/.test(name))
    .sort()
    .map(name => {
      const node = name.slice('events-'.length, -'.jsonl'.length)
      const raw = readFileSync(join(dir, name), 'utf-8')
      const end = raw.lastIndexOf('\n')
      const texts = end < 0 ? [] : raw.slice(0, end).split('\n')
      const lines: LogLine[] = texts.map((text, index) => {
        if (!text.trim()) return { node, index, event: null }
        try {
          return { node, index, event: JSON.parse(text) as Event }
        } catch {
          return { node, index, event: null, malformed: true }
        }
      })
      return { node, lines, firstEventId: lines.find(l => l.event)?.event?.id ?? null }
    })
}

// ─── Projection truncation (for cold replay + tests) ────────────────────────

export function truncateProjection(db: Database): void {
  db.exec(`
    DELETE FROM merge_conflicts;
    DELETE FROM activities;
    DELETE FROM contacts;
    DELETE FROM raw_prospects;
    DELETE FROM prospects;
    DELETE FROM events_seen;
  `)
}

// ─── Type coercion helpers ──────────────────────────────────────────────────

function str(v: unknown): string {
  if (v === null || v === undefined) return ''
  return String(v)
}
function num(v: unknown): number {
  if (v === null || v === undefined || v === '') return 0
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
function bool(v: unknown): boolean {
  if (typeof v === 'boolean') return v
  if (typeof v === 'number') return v !== 0
  if (typeof v === 'string') return v === 'true' || v === '1' || v.toLowerCase() === 'yes'
  return false
}
/** Null-preserving string coercion — for nullable raw_prospects columns where
 *  IS NULL matters (promoted_at / rejected_at drive the live-pool filter). */
function nul(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null
  return String(v)
}
