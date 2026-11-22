// ============================================================================
// lib/crm-store.ts — CRM persistence (SQLite + append-only event log)
// WP-CRM-F22 (Ralph 2026-05-25)
//
// Replaces the prior xlsx-as-database model. After F22:
//   - Reads come from a local SQLite projection (db/crm.db). Indexed,
//     microsecond-fast.
//   - Writes follow the [SYNC-L] invariant: append event to the JSONL FIRST,
//     then update SQLite. If the SQLite write fails (process kill, disk
//     full), next boot's replay re-derives the row. Log is upstream of cache.
//
// All exported function signatures match the prior xlsx-backed surface so
// existing callers (API routes, wa-runtime.ts, wa-inbound-dispatch.ts)
// don't need to change.
//
// The xlsx file at docs/crm-feature/prospects.xlsx is no longer touched by
// this module. It exists only as a one-shot bootstrap source (lib/crm-boot.ts
// reads it on first boot to seed the event log). After F24 ships properly,
// the xlsx becomes import/export only via WP-CRM-F25.
// ============================================================================

import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { join } from 'path'
import { deriveSessionPhase } from './session-phase'
import { readSessionCostSync } from './usage-tracker'
import { appendEvent, makeEvent, type Event } from './event-log'
import { getDb } from './crm-boot'

// ─── Legacy exports kept for back-compat (not used as truth anymore) ────────

export const XLSX_PATH = join(process.cwd(), 'docs', 'crm-feature', 'prospects.xlsx')
export const PUBLIC_DIR = join(process.cwd(), 'public')

// ─── Types (unchanged) ──────────────────────────────────────────────────────

export type ProspectStage = 'Incoming' | 'Contacted' | 'Demo done' | 'Closing'
export type ProspectStatus = 'To do' | 'Standby' | 'Awaiting reply' | 'Won' | 'Lost' | 'Cancelled'

export interface Prospect {
  id: string
  company: string
  contact_name: string
  phone: string
  email: string
  website: string
  address_strasse: string
  address_plz: string
  address_ort: string
  uid_number: string
  /** WP-122 — opportunity dashboard data as a JSON blob. Keys: verdict_tag,
   *  verdict_subline, verdict_prose, verdict_chf_est, verdict_close_pct,
   *  verdict_budget, verdict_buying, lamp_<X>_state/sub/tone (X ∈
   *  age|hosting|stack|photo|design|performance|seo), strip_<X>_state/tone
   *  (X ∈ traffic|analytics|marketing|saas|booking), strip_lang,
   *  prose_design, prose_seo, keywords, facts_reviews_state/sub/tone,
   *  facts_employees, intel_scan_at. TASTED redesign (Ralph 2026-06-10)
   *  added: who (the portrait), switching_pain; verdict_budget is now 0–5
   *  (legacy LOW/MID/HIGH read-maps via lib/verdict legacyBudgetTo5);
   *  verdict_tag/tone/buying/chf_est/budget + the design/photo lamps are
   *  seeded from Scout at promote; pitch travels from Scout too. pain is
   *  RETIRED (switching_pain carries the pain read; legacy values stay on
   *  disk, unrendered). prose_design is no longer written (legacy stays
   *  readable). Stored as JSON string to keep schema flat — UI parses on
   *  read, serializes on write. */
  intel_json: string
  stage: ProspectStage
  status: ProspectStatus
  amount_chf: number
  confidence_pct: number
  next_action_date: string
  next_action_label: string
  tags: string
  starred: boolean
  owner: string
  notes: string
  created_at: string
  standby_plan: string
  lost_reason: string
  sub_stage: string
  /** Consular auto-respond (Ralph 2026-08-22): when true, new inbound on this
   *  prospect is handed to the Consular to answer directly, guided by
   *  auto_respond_goals (free-text communication goals Filippo writes). */
  auto_respond: boolean
  auto_respond_goals: string
}

export type LostReason =
  | 'Price'
  | 'Competitor'
  | 'Timing'
  | 'No budget'
  | 'No response'
  | string

// Ralph 2026-05-25 · #8 · 'Documents' added (replaces manual 'Proposal' entry
// in the picker; old 'Proposal' rows still render via existing icon logic).
// 'Qualification Call' and 'Zoom Call' were removed from the picker but kept
// in the union so historical activities still type-check.
export type ActivityType =
  | 'Call'
  | 'Qualification Call'
  | 'Meeting'
  | 'Zoom Call'
  | 'Onsite Visit'
  | 'E-mail Out'
  | 'E-mail In'
  | 'WhatsApp Out'
  | 'WhatsApp In'
  | 'Proposal'
  | 'Documents'
  | 'Started Discovery Session'
  | 'stage_changed'
  | 'status_changed'
  | 'delivery_started'
  | 'session_archived'
  | 'Note'

export interface Activity {
  id: string
  prospect_id: string
  timestamp: string
  type: ActivityType
  icon: string
  color: string
  duration_min: number
  notes: string
  session_id: string
  user_id: string
  subject: string
  wa_message_id: string
  wa_status: string
  media_path: string
  media_mime: string
  email_message_id: string
  email_thread_id: string
}

// ─── Row → Prospect / Activity coercion ─────────────────────────────────────

function rowToProspect(r: Record<string, unknown>): Prospect {
  return {
    id: String(r.id ?? ''),
    company: String(r.company ?? ''),
    contact_name: String(r.contact_name ?? ''),
    phone: String(r.phone ?? ''),
    email: String(r.email ?? ''),
    website: String(r.website ?? ''),
    address_strasse: String(r.address_strasse ?? ''),
    address_plz: String(r.address_plz ?? ''),
    address_ort: String(r.address_ort ?? ''),
    uid_number: String(r.uid_number ?? ''),
    intel_json: String(r.intel_json ?? '{}'),
    stage: String(r.stage ?? 'Incoming') as ProspectStage,
    status: String(r.status ?? 'To do') as ProspectStatus,
    amount_chf: Number(r.amount_chf ?? 0),
    confidence_pct: Number(r.confidence_pct ?? 0),
    next_action_date: String(r.next_action_date ?? ''),
    next_action_label: String(r.next_action_label ?? ''),
    tags: String(r.tags ?? ''),
    starred: r.starred === 1 || r.starred === true,
    owner: String(r.owner ?? 'Filippo'),
    notes: String(r.notes ?? ''),
    created_at: String(r.created_at ?? ''),
    standby_plan: String(r.standby_plan ?? ''),
    lost_reason: String(r.lost_reason ?? ''),
    sub_stage: String(r.sub_stage ?? ''),
    auto_respond: r.auto_respond === 1 || r.auto_respond === true,
    auto_respond_goals: String(r.auto_respond_goals ?? ''),
  }
}

function rowToActivity(r: Record<string, unknown>): Activity {
  return {
    id: String(r.id ?? ''),
    prospect_id: String(r.prospect_id ?? ''),
    timestamp: String(r.timestamp ?? ''),
    type: String(r.type ?? 'Note') as ActivityType,
    icon: String(r.icon ?? ''),
    color: String(r.color ?? ''),
    duration_min: Number(r.duration_min ?? 0),
    notes: String(r.notes ?? ''),
    session_id: String(r.session_id ?? ''),
    user_id: String(r.user_id ?? 'Filippo'),
    subject: String(r.subject ?? ''),
    wa_message_id: String(r.wa_message_id ?? ''),
    wa_status: String(r.wa_status ?? ''),
    media_path: String(r.media_path ?? ''),
    media_mime: String(r.media_mime ?? ''),
    email_message_id: String(r.email_message_id ?? ''),
    email_thread_id: String(r.email_thread_id ?? ''),
  }
}

// ─── Numeric ids: A0001 · C0001 · P001 · R001 (Step 1.1, 2026-11-22) ────────
// The next id is the highest number already in crm.db + 1, read in the SAME
// synchronous transaction as the insert, so two writers can never mint the
// same id (the old code read the highest id, awaited the event-log lock, then
// inserted: two requests in that gap got one id and the second row was lost).
// Numbers, not text: as text 'A10000' sorts below 'A9999', so a 4-digit GLOB
// stopped seeing new rows at A10000. Only ids that are the prefix followed by
// digits count; 'P008:primary' and 'A-3c4a2371' are skipped.
type IdPrefix = 'A' | 'C' | 'P' | 'R'

const ID_SOURCES: Record<IdPrefix, string> = {
  A: 'SELECT id FROM activities',
  C: 'SELECT id FROM contacts',
  // Every column that names a lead, so the number of a deleted lead that rows
  // elsewhere still point at (P018) is never handed to a new lead.
  P: `SELECT id FROM prospects
      UNION ALL SELECT prospect_id FROM activities
      UNION ALL SELECT prospect_id FROM contacts
      UNION ALL SELECT prospect_id FROM suggestions
      UNION ALL SELECT promoted_to FROM raw_prospects`,
  // The whole table: promoted and rejected rows keep their numbers too.
  R: 'SELECT id FROM raw_prospects',
}
const ID_PAD: Record<IdPrefix, number> = { A: 4, C: 4, P: 3, R: 3 }

function nextNumericId(db: ReturnType<typeof getDb>, prefix: IdPrefix): string {
  const row = db.prepare(`
    SELECT COALESCE(MAX(CAST(substr(id, 2) AS INTEGER)), 0) AS n
    FROM (${ID_SOURCES[prefix]}) AS ids
    WHERE id GLOB '${prefix}[0-9]*' AND id NOT GLOB '${prefix}*[^0-9]*'
  `).get() as { n: number }
  return `${prefix}${String(Number(row.n) + 1).padStart(ID_PAD[prefix], '0')}`
}

/** Run `fn` as one write transaction (BEGIN IMMEDIATE); returns what `fn` returns. */
function inWriteTx<T>(db: ReturnType<typeof getDb>, fn: () => T): T {
  return (db.transaction(fn) as unknown as { immediate: () => T }).immediate()
}

// ─── Prospects: reads ───────────────────────────────────────────────────────

export function readSheet(): Prospect[] {
  const db = getDb()
  const rows = db.prepare('SELECT * FROM prospects ORDER BY id').all() as Record<string, unknown>[]
  return rows.map(rowToProspect)
}

/**
 * Compute stage-age in days for each prospect by scanning Activities for
 * the latest `stage_changed` row per prospect. Falls back to `created_at`
 * when a lead has never been moved.
 */
export function computeStageAgeMap(): Record<string, number> {
  const db = getDb()
  const out: Record<string, number> = {}
  const stageChanges = db.prepare(`
    SELECT prospect_id, MAX(timestamp) AS latest_ts
    FROM activities
    WHERE type = 'stage_changed' AND soft_deleted = 0
    GROUP BY prospect_id
  `).all() as Array<{ prospect_id: string; latest_ts: string }>
  const latestChange = new Map(stageChanges.map(r => [r.prospect_id, r.latest_ts]))

  const prospects = db.prepare('SELECT id, created_at FROM prospects').all() as Array<{
    id: string; created_at: string | null
  }>
  const now = Date.now()
  for (const p of prospects) {
    const anchor = latestChange.get(p.id) || p.created_at
    if (!anchor) { out[p.id] = 0; continue }
    const t = new Date(anchor).getTime()
    if (!Number.isFinite(t)) { out[p.id] = 0; continue }
    out[p.id] = Math.max(0, Math.floor((now - t) / 86_400_000))
  }
  return out
}

// ─── Prospects: writes (event-first, SQLite-second) ─────────────────────────

const PROSPECT_FIELDS = [
  'company', 'contact_name', 'phone', 'email', 'website',
  'address_strasse', 'address_plz', 'address_ort', 'uid_number',
  'intel_json',
  'stage', 'status', 'amount_chf', 'confidence_pct',
  'next_action_date', 'next_action_label', 'tags', 'starred', 'owner',
  'notes', 'created_at', 'standby_plan', 'lost_reason',
  'sub_stage', 'auto_respond', 'auto_respond_goals',
] as const

/**
 * Create one lead. The id (P041, …) is allocated and the row written in one
 * transaction; `build` receives that id and returns the full row. The event
 * line follows the committed row.
 */
export async function createProspect(build: (id: string) => Prospect): Promise<Prospect> {
  const db = getDb()
  const p = inWriteTx(db, () => {
    const id = nextNumericId(db, 'P')
    const row = { ...build(id), id }
    writeProspectToDb(db, row)
    return row
  })
  await appendEvent(makeEvent({
    actor: 'system',
    entity: 'prospect',
    entity_id: p.id,
    op: 'insert',
    payload: { ...p, historical_created_at: p.created_at || null },
  }))
  return p
}

/**
 * `writeSheet` replaces the entire Prospects table with `rows`. Implemented
 * as a diff against current SQLite state — emits insert events for new
 * rows, update events for each changed field, delete events for rows
 * dropped from `rows`. This way the event log stays append-only and the
 * sync layer (Feature-X WP-106) can replicate the changes correctly.
 */
export async function writeSheet(rows: Prospect[]): Promise<void> {
  const db = getDb()
  const existing = readSheet()
  const existingById = new Map(existing.map(p => [p.id, p]))
  const incomingById = new Map(rows.map(p => [p.id, p]))

  // Inserts + updates
  for (const p of rows) {
    const prev = existingById.get(p.id)
    if (!prev) {
      // Insert
      const event = makeEvent({
        actor: 'system',
        entity: 'prospect',
        entity_id: p.id,
        op: 'insert',
        payload: { ...p, historical_created_at: p.created_at || null },
      })
      await appendEvent(event)
      writeProspectToDb(db, p)
    } else {
      // Update — emit one event per changed field
      for (const field of PROSPECT_FIELDS) {
        const before = (prev as unknown as Record<string, unknown>)[field]
        const after = (p as unknown as Record<string, unknown>)[field]
        if (eqField(field, before, after)) continue
        const event = makeEvent({
          actor: 'system',
          entity: 'prospect',
          entity_id: p.id,
          op: 'update',
          field,
          prev: before,
          next: after,
        })
        await appendEvent(event)
        updateProspectField(db, p.id, field, after)
      }
    }
  }

  // Deletes
  for (const prev of existing) {
    if (incomingById.has(prev.id)) continue
    const event = makeEvent({
      actor: 'system',
      entity: 'prospect',
      entity_id: prev.id,
      op: 'delete',
      prev,
    })
    await appendEvent(event)
    try {
      db.prepare('DELETE FROM prospects WHERE id = ?').run(prev.id)
    } catch (err) {
      console.warn('[crm-store] SQLite prospect delete failed; will recover on next boot replay:', err)
    }
  }
}

function eqField(field: string, a: unknown, b: unknown): boolean {
  if (field === 'starred') return Boolean(a) === Boolean(b)
  if (field === 'amount_chf' || field === 'confidence_pct') return Number(a ?? 0) === Number(b ?? 0)
  return String(a ?? '') === String(b ?? '')
}

function writeProspectToDb(db: ReturnType<typeof getDb>, p: Prospect): void {
  try {
    db.prepare(`
      INSERT OR REPLACE INTO prospects (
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
    `).run({
      ...p,
      starred: p.starred ? 1 : 0,
      auto_respond: p.auto_respond ? 1 : 0,
      auto_respond_goals: p.auto_respond_goals ?? '',
      created_at: p.created_at || null,
      intel_json: p.intel_json || '{}',
      // Default the address/UID named params so an incomplete Prospect (e.g. from
      // the create-lead POST or bulk import, which historically omitted these)
      // never throws "Missing named parameter" — which the catch below would
      // SWALLOW, returning 200 while persisting nothing. The DB columns already
      // default to '' and the replay path (crm-replay) defaults via str(); this
      // makes the live write path consistent. Ralph 2026-05-31.
      address_strasse: p.address_strasse ?? '',
      address_plz: p.address_plz ?? '',
      address_ort: p.address_ort ?? '',
      uid_number: p.uid_number ?? '',
    })
  } catch (err) {
    console.warn('[crm-store] SQLite prospect insert/replace failed; will recover on next boot replay:', err)
  }
}

function updateProspectField(db: ReturnType<typeof getDb>, id: string, field: string, value: unknown): void {
  try {
    const coerced = (field === 'starred' || field === 'auto_respond')
      ? (value ? 1 : 0)
      : (field === 'amount_chf' || field === 'confidence_pct')
        ? Number(value ?? 0)
        : (value === null || value === undefined ? null : String(value))
    db.prepare(`UPDATE prospects SET ${field} = ? WHERE id = ?`).run(coerced, id)
  } catch (err) {
    console.warn(`[crm-store] SQLite prospect field update failed (${field}); will recover on next boot replay:`, err)
  }
}

// ─── Raw prospects: the Scout pre-Kanban pool (Scout v1, Ralph 2026-06-03) ───

export interface RawProspect {
  id: string
  source: string
  scraped_at: string
  raw_payload: string
  name: string
  company: string
  phone: string
  email: string
  website: string
  country: string
  industry: string
  promoted_at: string | null
  promoted_to: string | null
  rejected_at: string | null
  rejected_reason: string | null
  /** Prescreen blob, '{}' until tasted. Shape:
   *  { scanned_at, taste:{palate,execution,gap,heat,palate_choice,verdict,photos},
   *    queried:{age,stack,hosting,performance,seo,traffic,trackers,booking,languages},
   *    failed, fail_reason }. */
  scout_json: string
}

function rowToRawProspect(r: Record<string, unknown>): RawProspect {
  const nullable = (v: unknown): string | null => (v === null || v === undefined ? null : String(v))
  return {
    id: String(r.id ?? ''),
    source: String(r.source ?? ''),
    scraped_at: String(r.scraped_at ?? ''),
    raw_payload: String(r.raw_payload ?? '{}'),
    name: String(r.name ?? ''),
    company: String(r.company ?? ''),
    phone: String(r.phone ?? ''),
    email: String(r.email ?? ''),
    website: String(r.website ?? ''),
    country: String(r.country ?? ''),
    industry: String(r.industry ?? ''),
    promoted_at: nullable(r.promoted_at),
    promoted_to: nullable(r.promoted_to),
    rejected_at: nullable(r.rejected_at),
    rejected_reason: nullable(r.rejected_reason),
    scout_json: String(r.scout_json ?? '{}'),
  }
}

/** Live pool only — promoted/rejected rows stay in the table (audit) but drop out. */
export function readRawProspects(): RawProspect[] {
  const db = getDb()
  const rows = db.prepare(
    `SELECT * FROM raw_prospects WHERE promoted_at IS NULL AND rejected_at IS NULL ORDER BY scraped_at DESC, id`,
  ).all() as Record<string, unknown>[]
  return rows.map(rowToRawProspect)
}

/** Any row by id (incl. promoted/rejected) — promote/discard read the full row. */
export function readRawProspect(id: string): RawProspect | null {
  const db = getDb()
  const row = db.prepare('SELECT * FROM raw_prospects WHERE id = ?').get(id) as Record<string, unknown> | undefined
  return row ? rowToRawProspect(row) : null
}

const RAW_PROSPECT_FIELDS = [
  'source', 'scraped_at', 'raw_payload',
  'name', 'company', 'phone', 'email', 'website', 'country', 'industry',
  'promoted_at', 'promoted_to', 'rejected_at', 'rejected_reason', 'scout_json',
] as const

function writeRawProspectToDb(db: ReturnType<typeof getDb>, p: RawProspect): void {
  try {
    db.prepare(`
      INSERT OR REPLACE INTO raw_prospects (
        id, source, scraped_at, raw_payload,
        name, company, phone, email, website, country, industry,
        promoted_at, promoted_to, rejected_at, rejected_reason, scout_json
      ) VALUES (
        @id, @source, @scraped_at, @raw_payload,
        @name, @company, @phone, @email, @website, @country, @industry,
        @promoted_at, @promoted_to, @rejected_at, @rejected_reason, @scout_json
      )
    `).run({
      id: p.id,
      source: p.source ?? '',
      scraped_at: p.scraped_at || new Date().toISOString(),
      raw_payload: p.raw_payload ?? '{}',
      name: p.name ?? null,
      company: p.company ?? null,
      phone: p.phone ?? null,
      email: p.email ?? null,
      website: p.website ?? null,
      country: p.country ?? null,
      industry: p.industry ?? null,
      promoted_at: p.promoted_at ?? null,
      promoted_to: p.promoted_to ?? null,
      rejected_at: p.rejected_at ?? null,
      rejected_reason: p.rejected_reason ?? null,
      scout_json: p.scout_json ?? '{}',
    })
  } catch (err) {
    console.warn('[crm-store] SQLite raw_prospect insert/replace failed; will recover on next boot replay:', err)
  }
}

/** Add a lead to the pool. Without an `id` the next free R-number is allocated
 *  in the same transaction as the write; with an `id` (a seed re-run with
 *  stable ids) that row is overwritten rather than duplicated. The event line
 *  follows the committed row. Cross-domain dedup vs the pipeline is
 *  WP-SCOUT-6's ingest concern. */
export async function ingestRawProspect(
  p: Partial<RawProspect> & { source: string },
): Promise<RawProspect> {
  const db = getDb()
  const row = inWriteTx(db, () => {
    const r = buildRawProspect({ ...p, id: p.id || nextNumericId(db, 'R') })
    writeRawProspectToDb(db, r)
    return r
  })
  await appendEvent(makeEvent({
    actor: 'system', entity: 'raw_prospect', entity_id: row.id, op: 'insert', payload: { ...row },
  }))
  return row
}

function buildRawProspect(p: Partial<RawProspect> & { id: string; source: string }): RawProspect {
  return {
    id: p.id,
    source: p.source,
    scraped_at: p.scraped_at || new Date().toISOString(),
    raw_payload: p.raw_payload ?? '{}',
    name: p.name ?? '',
    company: p.company ?? '',
    phone: p.phone ?? '',
    email: p.email ?? '',
    website: p.website ?? '',
    country: p.country ?? '',
    industry: p.industry ?? '',
    promoted_at: p.promoted_at ?? null,
    promoted_to: p.promoted_to ?? null,
    rejected_at: p.rejected_at ?? null,
    rejected_reason: p.rejected_reason ?? null,
    scout_json: p.scout_json ?? '{}',
  }
}

/** Patch pool-row fields (event-first, one update event per field). Used by
 *  Taste (scout_json), Promote (promoted_at/promoted_to), Discard (rejected_*). */
export async function patchRawProspect(id: string, patch: Partial<RawProspect>): Promise<void> {
  const db = getDb()
  for (const [field, value] of Object.entries(patch)) {
    if (field === 'id') continue
    if (!(RAW_PROSPECT_FIELDS as readonly string[]).includes(field)) continue
    await appendEvent(makeEvent({
      actor: 'system', entity: 'raw_prospect', entity_id: id, op: 'update', field, next: value ?? null,
    }))
    try {
      db.prepare(`UPDATE raw_prospects SET ${field} = ? WHERE id = ?`)
        .run(value === null || value === undefined ? null : String(value), id)
    } catch (err) {
      console.warn(`[crm-store] SQLite raw_prospect field update failed (${field}); will recover on next boot replay:`, err)
    }
  }
}

// ─── Activities: reads ──────────────────────────────────────────────────────

export function readActivities(prospect_id?: string): Activity[] {
  const db = getDb()
  const stmt = prospect_id
    ? db.prepare(`
        SELECT * FROM activities
        WHERE prospect_id = ? AND soft_deleted = 0
        ORDER BY timestamp DESC
      `)
    : db.prepare(`
        SELECT * FROM activities
        WHERE soft_deleted = 0
        ORDER BY timestamp DESC
      `)
  const rows = prospect_id
    ? stmt.all(prospect_id) as Record<string, unknown>[]
    : stmt.all() as Record<string, unknown>[]
  return rows.map(rowToActivity)
}

// ─── Activities: writes ─────────────────────────────────────────────────────


export async function appendActivity(input: {
  prospect_id: string
  type: ActivityType
  icon?: string
  color?: string
  duration_min?: number
  notes?: string
  session_id?: string
  timestamp?: string
  user_id?: string
  subject?: string
  wa_message_id?: string
  wa_status?: string
  media_path?: string
  media_mime?: string
  email_message_id?: string
  email_thread_id?: string
}): Promise<Activity> {
  const db = getDb()

  // Dedup, id and insert run as ONE synchronous transaction: between reading
  // the highest id (or the dedup key) and writing the row nothing else runs.
  const written = inWriteTx(db, (): { row: Activity; isNew: boolean } => {
    // F19 dedup: if a row with this wa_message_id already exists for this
    // prospect, return it instead of creating a duplicate.
    if (input.wa_message_id) {
      const existing = db.prepare(`
        SELECT * FROM activities
        WHERE wa_message_id = ? AND prospect_id = ? AND soft_deleted = 0
        LIMIT 1
      `).get(input.wa_message_id, input.prospect_id) as Record<string, unknown> | undefined
      if (existing) return { row: rowToActivity(existing), isNew: false }
    }

    // POSTMASTER PM-9 dedup (spec §11): the RFC 5322 Message-ID is the GLOBAL
    // dedup key — a mail already filed is never re-filed, which is what makes
    // sweeps idempotent (crash-resume, UIDVALIDITY resets, self-CC in two folders).
    if (input.email_message_id) {
      const existing = db.prepare(`
        SELECT * FROM activities
        WHERE email_message_id = ? AND soft_deleted = 0
        LIMIT 1
      `).get(input.email_message_id) as Record<string, unknown> | undefined
      if (existing) return { row: rowToActivity(existing), isNew: false }
    }

    const row = buildActivity(nextNumericId(db, 'A'), input)
    try {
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
      `).run({
        ...row,
        // No id = NULL, never '': '' rows (170 of them by 2026-11-22) fill the
        // partial wa_message_id index and would break a UNIQUE one (Step 1.5).
        wa_message_id: row.wa_message_id || null,
        email_message_id: row.email_message_id || null,
        email_thread_id: row.email_thread_id || null,
      })
    } catch (err) {
      console.warn('[crm-store] SQLite activity insert failed; will recover on next boot replay:', err)
    }
    return { row, isNew: true }
  })
  if (!written.isNew) return written.row
  const row = written.row

  // The event line follows the committed row.
  await appendEvent(makeEvent({
    actor: row.user_id || 'system',
    entity: 'activity',
    entity_id: row.id,
    op: 'insert',
    payload: row as unknown as Record<string, unknown>,
  }))
  return row
}

function buildActivity(id: string, input: Parameters<typeof appendActivity>[0]): Activity {
  return {
    id,
    prospect_id: input.prospect_id,
    timestamp: input.timestamp || new Date().toISOString(),
    type: input.type,
    icon: input.icon || '',
    color: input.color || '',
    duration_min: input.duration_min || 0,
    notes: input.notes || '',
    session_id: input.session_id || '',
    user_id: input.user_id || 'Filippo',
    subject: input.subject || '',
    wa_message_id: input.wa_message_id || '',
    wa_status: input.wa_status || '',
    media_path: input.media_path || '',
    media_mime: input.media_mime || '',
    email_message_id: input.email_message_id || '',
    email_thread_id: input.email_thread_id || '',
  }
}

// ─── Suggestions (POSTMASTER PM-9, spec §11) ────────────────────────────────
// Consular reply drafts. One pending draft per prospect per channel (PK).
// Log-first like everything else: suggestion.upsert / suggestion.delete events
// through the append-only log, then a best-effort cache write mirroring
// applySuggestionEvent — replay rebuilds drafts, Button-A sync carries them.

export interface Suggestion {
  prospect_id: string
  channel: 'email' | 'whatsapp'
  body: string
  subject: string | null
  in_reply_to: string | null
  created_at: string
}

export async function upsertSuggestion(input: {
  prospect_id: string
  channel: 'email' | 'whatsapp'
  body: string
  subject?: string | null
  in_reply_to?: string | null
  actor?: string
}): Promise<Suggestion> {
  const db = getDb()
  const row: Suggestion = {
    prospect_id: input.prospect_id,
    channel: input.channel,
    body: input.body,
    subject: input.subject ?? null,
    in_reply_to: input.in_reply_to ?? null,
    created_at: new Date().toISOString(),
  }
  await appendEvent(makeEvent({
    actor: input.actor || 'consular',
    entity: 'suggestion',
    entity_id: row.prospect_id,
    op: 'upsert',
    payload: row as unknown as Record<string, unknown>,
  }))
  try {
    db.prepare(`
      INSERT INTO suggestions (prospect_id, channel, body, subject, in_reply_to, created_at)
      VALUES (@prospect_id, @channel, @body, @subject, @in_reply_to, @created_at)
      ON CONFLICT(prospect_id, channel) DO UPDATE SET
        body = excluded.body, subject = excluded.subject,
        in_reply_to = excluded.in_reply_to, created_at = excluded.created_at
    `).run(row as unknown as Record<string, unknown>)
  } catch (err) {
    console.warn('[crm-store] SQLite suggestion upsert failed; will recover on next boot replay:', err)
  }
  return row
}

export async function deleteSuggestion(
  prospect_id: string,
  channel: 'email' | 'whatsapp',
  actor?: string,
): Promise<void> {
  const db = getDb()
  await appendEvent(makeEvent({
    actor: actor || 'Filippo',
    entity: 'suggestion',
    entity_id: prospect_id,
    op: 'delete',
    payload: { channel },
  }))
  try {
    db.prepare(`DELETE FROM suggestions WHERE prospect_id = ? AND channel = ?`).run(prospect_id, channel)
  } catch (err) {
    console.warn('[crm-store] SQLite suggestion delete failed; will recover on next boot replay:', err)
  }
}

export function readSuggestion(prospect_id: string, channel: 'email' | 'whatsapp'): Suggestion | null {
  const r = getDb().prepare(
    `SELECT * FROM suggestions WHERE prospect_id = ? AND channel = ?`,
  ).get(prospect_id, channel) as Record<string, unknown> | undefined
  return r ? rowToSuggestion(r) : null
}

export function readSuggestions(channel?: 'email' | 'whatsapp'): Suggestion[] {
  const rows = (channel
    ? getDb().prepare(`SELECT * FROM suggestions WHERE channel = ? ORDER BY created_at DESC`).all(channel)
    : getDb().prepare(`SELECT * FROM suggestions ORDER BY created_at DESC`).all()) as Array<Record<string, unknown>>
  return rows.map(rowToSuggestion)
}

function rowToSuggestion(r: Record<string, unknown>): Suggestion {
  return {
    prospect_id: String(r.prospect_id ?? ''),
    channel: (String(r.channel ?? 'email') === 'whatsapp' ? 'whatsapp' : 'email'),
    body: String(r.body ?? ''),
    subject: r.subject == null ? null : String(r.subject),
    in_reply_to: r.in_reply_to == null ? null : String(r.in_reply_to),
    created_at: String(r.created_at ?? ''),
  }
}

/**
 * F19 · Server-side phone normalizer. Pure function; no DB touch.
 */
export function normalizeWhatsAppNumber(phone: string | undefined | null): string | null {
  let digits = String(phone ?? '').replace(/\D+/g, '')
  if (!digits) return null
  if (digits.startsWith('00')) digits = digits.slice(2)
  else if (digits.startsWith('0') && digits.length === 10) digits = '41' + digits.slice(1)
  if (digits.length < 8) return null
  return digits
}

/**
 * F19 · Patch wa_status by wa_message_id. Never downgrades.
 */
export async function updateWaStatusByMessageId(
  wa_message_id: string,
  status: string,
): Promise<Activity | null> {
  if (!wa_message_id) return null
  const db = getDb()
  const existing = db.prepare(`
    SELECT * FROM activities
    WHERE wa_message_id = ? AND soft_deleted = 0
    LIMIT 1
  `).get(wa_message_id) as Record<string, unknown> | undefined
  if (!existing) return null

  const current = String(existing.wa_status ?? '')
  const order: Record<string, number> = { '': 0, sent: 1, delivered: 2, read: 3, failed: 99 }
  if ((order[status] ?? 0) < (order[current] ?? 0)) {
    return rowToActivity(existing)
  }

  const event = makeEvent({
    actor: 'system',
    entity: 'activity',
    entity_id: String(existing.id),
    op: 'update',
    field: 'wa_status',
    prev: current,
    next: status,
  })
  await appendEvent(event)
  try {
    db.prepare('UPDATE activities SET wa_status = ? WHERE id = ?').run(status, String(existing.id))
  } catch (err) {
    console.warn('[crm-store] SQLite wa_status update failed; will recover on next boot replay:', err)
  }
  return rowToActivity({ ...existing, wa_status: status })
}

/**
 * F19 · Patch media_path + media_mime by wa_message_id.
 */
export async function updateMediaByMessageId(
  wa_message_id: string,
  media_path: string,
  media_mime: string,
): Promise<Activity | null> {
  if (!wa_message_id) return null
  const db = getDb()
  const existing = db.prepare(`
    SELECT * FROM activities
    WHERE wa_message_id = ? AND soft_deleted = 0
    LIMIT 1
  `).get(wa_message_id) as Record<string, unknown> | undefined
  if (!existing) return null

  const id = String(existing.id)
  const nextPath = media_path || String(existing.media_path ?? '')
  const nextMime = media_mime || String(existing.media_mime ?? '')

  if (media_path) {
    const event = makeEvent({
      actor: 'system',
      entity: 'activity',
      entity_id: id,
      op: 'update',
      field: 'media_path',
      prev: existing.media_path,
      next: nextPath,
    })
    await appendEvent(event)
  }
  if (media_mime) {
    const event = makeEvent({
      actor: 'system',
      entity: 'activity',
      entity_id: id,
      op: 'update',
      field: 'media_mime',
      prev: existing.media_mime,
      next: nextMime,
    })
    await appendEvent(event)
  }

  try {
    db.prepare('UPDATE activities SET media_path = ?, media_mime = ? WHERE id = ?')
      .run(nextPath, nextMime, id)
  } catch (err) {
    console.warn('[crm-store] SQLite media update failed; will recover on next boot replay:', err)
  }

  return rowToActivity({ ...existing, media_path: nextPath, media_mime: nextMime })
}

export async function updateActivity(
  id: string,
  patch: Pick<Partial<Activity>, 'duration_min' | 'notes' | 'subject' | 'wa_status'>,
): Promise<Activity | null> {
  const db = getDb()
  const existing = db.prepare(`
    SELECT * FROM activities WHERE id = ? AND soft_deleted = 0 LIMIT 1
  `).get(id) as Record<string, unknown> | undefined
  if (!existing) return null

  const updates: Array<{ field: string; prev: unknown; next: unknown }> = []
  for (const field of ['duration_min', 'notes', 'subject', 'wa_status'] as const) {
    if (patch[field] === undefined) continue
    const prev = existing[field]
    const next = patch[field]
    if (String(prev ?? '') === String(next ?? '')) continue
    updates.push({ field, prev, next })
  }

  for (const u of updates) {
    const event = makeEvent({
      actor: 'system',
      entity: 'activity',
      entity_id: id,
      op: 'update',
      field: u.field,
      prev: u.prev,
      next: u.next,
    })
    await appendEvent(event)
  }

  if (updates.length > 0) {
    const setClause = updates.map(u => `${u.field} = ?`).join(', ')
    const values = updates.map(u => u.next === null || u.next === undefined ? null : (u.field === 'duration_min' ? Number(u.next) : String(u.next)))
    try {
      db.prepare(`UPDATE activities SET ${setClause} WHERE id = ?`).run(...values, id)
    } catch (err) {
      console.warn('[crm-store] SQLite activity update failed; will recover on next boot replay:', err)
    }
  }

  const merged = { ...existing }
  for (const u of updates) merged[u.field] = u.next as never
  return rowToActivity(merged)
}

export async function removeActivity(id: string): Promise<Activity | null> {
  const db = getDb()
  const existing = db.prepare('SELECT * FROM activities WHERE id = ?').get(id) as Record<string, unknown> | undefined
  if (!existing) return null

  // Hard delete (matches prior behavior). soft_delete is reserved for sync.
  const event = makeEvent({
    actor: 'system',
    entity: 'activity',
    entity_id: id,
    op: 'delete',
    prev: existing,
  })
  await appendEvent(event)
  try {
    db.prepare('DELETE FROM activities WHERE id = ?').run(id)
  } catch (err) {
    console.warn('[crm-store] SQLite activity delete failed; will recover on next boot replay:', err)
  }
  return rowToActivity(existing)
}

export async function removeProspect(id: string): Promise<{
  prospect: Prospect | null
  activitiesRemoved: number
  sessionsUnlinked: string[]
}> {
  const db = getDb()
  const existing = db.prepare('SELECT * FROM prospects WHERE id = ?').get(id) as Record<string, unknown> | undefined
  if (!existing) return { prospect: null, activitiesRemoved: 0, sessionsUnlinked: [] }

  // Count activities about to cascade-delete (for the return shape).
  const activityCountRow = db.prepare(
    'SELECT COUNT(*) AS n FROM activities WHERE prospect_id = ?',
  ).get(id) as { n: number }
  const activitiesRemoved = activityCountRow.n

  // 1. Emit delete event for prospect (cascade in SQLite handles activities).
  const prospectEvent = makeEvent({
    actor: 'system',
    entity: 'prospect',
    entity_id: id,
    op: 'delete',
    prev: existing,
  })
  await appendEvent(prospectEvent)

  // 2. Emit delete events for each cascaded activity (so replay matches state).
  const acts = db.prepare('SELECT id FROM activities WHERE prospect_id = ?').all(id) as Array<{ id: string }>
  for (const a of acts) {
    const ev = makeEvent({
      actor: 'system',
      entity: 'activity',
      entity_id: a.id,
      op: 'delete',
    })
    await appendEvent(ev)
  }

  // 3. Apply to SQLite (cascade handles activities via FK ON DELETE CASCADE).
  try {
    db.prepare('DELETE FROM prospects WHERE id = ?').run(id)
  } catch (err) {
    console.warn('[crm-store] SQLite prospect delete failed; will recover on next boot replay:', err)
  }

  // 4. Unlink session configs (clear prospect_id, keep folder + content)
  const links = scanProspectSessions({ force: true })
  const sessionsUnlinked: string[] = []
  const linkedSessions = links[id] || []
  for (const link of linkedSessions) {
    try {
      const { readSessionConfig: readCfg, writeSessionConfig: writeCfg } = await import('./session-config')
      const cfg = readCfg(link.sessionId)
      if (cfg && cfg.prospect_id === id) {
        const { prospect_id: _drop, ...rest } = cfg
        await writeCfg(link.sessionId, rest)
        sessionsUnlinked.push(link.sessionId)
      }
    } catch (err) {
      console.warn(`[CRM] failed to unlink session ${link.sessionId} from prospect ${id}:`, err)
    }
  }

  invalidateLinksCache()

  return { prospect: rowToProspect(existing), activitiesRemoved, sessionsUnlinked }
}

// ─── Contacts: types ────────────────────────────────────────────────────────
// WP-121 People. 1:many per prospect. Supersedes prospects.contact_*
// (kept readable for back-compat; this is the source of truth).

export type ContactRole =
  | 'decision_maker'
  | 'economic_buyer'
  | 'owner'
  | 'ceo'
  | 'cfo'
  | 'champion'
  | 'influencer'
  | 'technical_buyer'
  | 'end_user'
  | 'gatekeeper'
  | 'blocker'
  | 'assistant'
  | 'other'

export interface Contact {
  id: string
  prospect_id: string
  name: string
  role: ContactRole | ''
  phone: string
  email: string
  linkedin: string
  notes: string
  title: string
  is_decisive: boolean
  created_at: string
}

function rowToContact(r: Record<string, unknown>): Contact {
  return {
    id: String(r.id ?? ''),
    prospect_id: String(r.prospect_id ?? ''),
    name: String(r.name ?? ''),
    role: String(r.role ?? '') as Contact['role'],
    phone: String(r.phone ?? ''),
    email: String(r.email ?? ''),
    linkedin: String(r.linkedin ?? ''),
    notes: String(r.notes ?? ''),
    title: String(r.title ?? ''),
    is_decisive: r.is_decisive === 1 || r.is_decisive === true,
    created_at: String(r.created_at ?? ''),
  }
}

// ─── Contacts: reads ────────────────────────────────────────────────────────

export function readContacts(prospect_id: string): Contact[] {
  const db = getDb()
  const rows = db.prepare(`
    SELECT * FROM contacts
    WHERE prospect_id = ?
    ORDER BY is_decisive DESC, created_at ASC
  `).all(prospect_id) as Record<string, unknown>[]
  return rows.map(rowToContact)
}

export function readContact(id: string): Contact | null {
  const db = getDb()
  const row = db.prepare('SELECT * FROM contacts WHERE id = ?').get(id) as Record<string, unknown> | undefined
  return row ? rowToContact(row) : null
}

// ─── Contacts: writes (event-first, SQLite-second) ──────────────────────────

const CONTACT_FIELDS = [
  'name', 'role', 'phone', 'email', 'linkedin', 'notes', 'title', 'is_decisive',
] as const

export async function addContact(input: {
  prospect_id: string
  name?: string
  role?: ContactRole | ''
  phone?: string
  email?: string
  linkedin?: string
  notes?: string
  title?: string
  is_decisive?: boolean
}): Promise<Contact> {
  const db = getDb()
  // Id and insert in one synchronous transaction (see nextNumericId).
  const row = inWriteTx(db, (): Contact => {
    const r: Contact = {
      id: nextNumericId(db, 'C'),
      prospect_id: input.prospect_id,
      name: input.name ?? '',
      role: input.role ?? '',
      phone: input.phone ?? '',
      email: input.email ?? '',
      linkedin: input.linkedin ?? '',
      notes: input.notes ?? '',
      title: input.title ?? '',
      is_decisive: input.is_decisive ?? false,
      created_at: new Date().toISOString(),
    }
    try {
      db.prepare(`
        INSERT INTO contacts (
          id, prospect_id, name, role, phone, email, linkedin,
          notes, title, is_decisive, created_at
        ) VALUES (
          @id, @prospect_id, @name, @role, @phone, @email, @linkedin,
          @notes, @title, @is_decisive, @created_at
        )
      `).run({ ...r, is_decisive: r.is_decisive ? 1 : 0 })
    } catch (err) {
      console.warn('[crm-store] SQLite contact insert failed; will recover on next boot replay:', err)
    }
    return r
  })

  // The event line follows the committed row.
  await appendEvent(makeEvent({
    actor: 'Filippo',
    entity: 'contact',
    entity_id: row.id,
    op: 'insert',
    payload: { ...row, is_decisive: row.is_decisive },
  }))
  return row
}

export async function updateContactField(
  id: string,
  field: typeof CONTACT_FIELDS[number],
  next: unknown,
): Promise<Contact | null> {
  if (!CONTACT_FIELDS.includes(field)) {
    console.warn(`[crm-store] updateContactField rejected unknown field "${field}"`)
    return null
  }
  const db = getDb()
  const prev = readContact(id)
  if (!prev) return null
  const prevValue = (prev as unknown as Record<string, unknown>)[field]

  // Skip no-op writes.
  if (field === 'is_decisive') {
    if (Boolean(prevValue) === Boolean(next)) return prev
  } else if (String(prevValue ?? '') === String(next ?? '')) {
    return prev
  }

  const event = makeEvent({
    actor: 'Filippo',
    entity: 'contact',
    entity_id: id,
    op: 'update',
    field,
    prev: prevValue,
    next,
  })
  await appendEvent(event)

  try {
    const coerced = field === 'is_decisive'
      ? (next ? 1 : 0)
      : (next === null || next === undefined ? null : String(next))
    db.prepare(`UPDATE contacts SET ${field} = ? WHERE id = ?`).run(coerced, id)
  } catch (err) {
    console.warn(`[crm-store] SQLite contact field update failed (${field}); will recover on next boot replay:`, err)
  }
  return readContact(id)
}

export async function removeContact(id: string): Promise<Contact | null> {
  const db = getDb()
  const existing = readContact(id)
  if (!existing) return null

  const event = makeEvent({
    actor: 'Filippo',
    entity: 'contact',
    entity_id: id,
    op: 'delete',
    prev: existing,
  })
  await appendEvent(event)

  try {
    db.prepare('DELETE FROM contacts WHERE id = ?').run(id)
  } catch (err) {
    console.warn('[crm-store] SQLite contact delete failed; will recover on next boot replay:', err)
  }
  return existing
}

// ============================================================================
// FILE-SYSTEM SESSION SCAN (unchanged from xlsx-era — does not touch the DB)
// ============================================================================

export interface SessionLink {
  sessionId: string
  createdAt: string
  outcome: 'won' | 'lost' | 'abandoned' | null
  phase?: number
  phaseName?: string
  staleDays?: number
  tokenBurn?: number
}

export type LinksMap = Record<string, SessionLink[]>

interface SessionConfig {
  prospect_id?: string
  createdAt?: string
  outcome?: 'won' | 'lost' | 'abandoned' | null
}

let linksCache: LinksMap | null = null
let lastScanAt = 0
const CACHE_TTL_MS = 5_000

export function invalidateLinksCache(): void {
  linksCache = null
  lastScanAt = 0
}

const CONFIG_RELATIVE_PATHS = ['logs/_session-config.json', '_session-config.json'] as const

function configFilePath(folderPath: string): string | null {
  for (const rel of CONFIG_RELATIVE_PATHS) {
    const p = join(folderPath, rel)
    if (existsSync(p)) return p
  }
  return null
}

function isSessionFolder(folderPath: string): boolean {
  try {
    return statSync(folderPath).isDirectory() && configFilePath(folderPath) !== null
  } catch {
    return false
  }
}

function readSessionConfig(folderPath: string): SessionConfig | null {
  const p = configFilePath(folderPath)
  if (!p) return null
  try {
    const buf = readFileSync(p, 'utf8')
    return JSON.parse(buf) as SessionConfig
  } catch {
    return null
  }
}

export function scanProspectSessions(opts?: { force?: boolean }): LinksMap {
  const now = Date.now()
  if (!opts?.force && linksCache && now - lastScanAt < CACHE_TTL_MS) {
    return linksCache
  }

  const out: LinksMap = {}
  if (!existsSync(PUBLIC_DIR)) {
    linksCache = out
    lastScanAt = now
    return out
  }

  try {
    const entries = readdirSync(PUBLIC_DIR)
    for (const entry of entries) {
      if (entry.startsWith('.') || entry.startsWith('_')) continue
      const fullPath = join(PUBLIC_DIR, entry)
      if (!isSessionFolder(fullPath)) continue
      const cfg = readSessionConfig(fullPath)
      if (!cfg?.prospect_id) continue
      const phaseInfo = deriveSessionPhase(fullPath)
      const sessionCost = readSessionCostSync(entry)
      const link: SessionLink = {
        sessionId: entry,
        createdAt: cfg.createdAt || '',
        outcome: cfg.outcome ?? null,
        phase: phaseInfo.phase,
        phaseName: phaseInfo.phaseName,
        staleDays: phaseInfo.staleDays,
        tokenBurn: sessionCost,
      }
      const list = out[cfg.prospect_id] ?? []
      list.push(link)
      out[cfg.prospect_id] = list
    }
    for (const pid of Object.keys(out)) {
      out[pid].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
    }
  } catch (err) {
    console.error('[crm-store] scanProspectSessions failed:', err)
  }

  linksCache = out
  lastScanAt = now
  return out
}

// ============================================================================
// SLUGIFY (unchanged)
// ============================================================================

export function slugify(input: string): string {
  return (input || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}.\-]+/gu, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 50)
    || 'untitled'
}

// ─── Re-export types from event-log for callers that want them ──────────────

export type { Event }
