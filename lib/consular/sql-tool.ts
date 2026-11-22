// ============================================================================
// lib/consular/sql-tool.ts — WP-110 · the Consular's single CRM tool
// (Ralph + Jedi 2026-05-29)
//
// The Consular reaches the CRM through ONE tool with full read+write authority
// — SQL, no narrower (agents/CONSULAR-agent.md §YOUR TOOLS). The safety lives
// in the agent's judgment AND in the seatbelts here, NOT in a narrow tool
// surface that would shatter every schema change.
//
// READS and WRITES go different ways:
//   · READS  — raw `SELECT` on the SQLite handle. Fast, direct.
//   · WRITES — NEVER raw exec. Parsed into a structured mutation and routed
//              through crm-store's writers (createProspect / updateProspect /
//              appendActivity / updateActivity / addContact / …), which write
//              crm.db in a transaction, throw when it refuses, and then add
//              the event line for sync (Step 1.6, 2026-11-22).
//
// SEATBELTS (WP-110 spec + §16.12 risk note):
//   · single statement only (no multi-statement batches that half-apply)
//   · reject DDL (CREATE/ALTER/DROP/…) and transaction/PRAGMA control
//   · reject `SELECT *` — explicit columns only (notes-isolation; the envelope
//     must never accidentally carry notes/amount_chf/lost_reason)
//   · reject UPDATE/DELETE without a WHERE
//   · write values must be literals (string/number/NULL/bool) — reject SQL
//     functions/expressions; the agent computes the value and passes a literal
//
// QUERY LOG (diagnostics): statement type + latency per call → db/consular/
// query-log.jsonl. NOTE: the Order-66 gauge reads SESSION-LOG bloat, NOT this
// log (fixes the §16.5 "drives the gauge" wording).
// ============================================================================

import { appendFileSync, mkdirSync } from 'fs'
import { join } from 'path'
import { getDb } from '../crm-boot'
import {
  createProspect,
  updateProspect,
  appendActivity,
  updateActivity,
  removeProspect,
  addContact,
  updateContactField,
  type Prospect,
  type Activity,
  type ActivityType,
} from '../crm-store'

// ─── Result envelope ────────────────────────────────────────────────────────

export interface ConsularSqlResult {
  ok: boolean
  /** read = SELECT returned rows · write = mutation applied · rejected = seatbelt */
  kind: 'read' | 'write' | 'rejected'
  statementType: string // SELECT | UPDATE | INSERT | DELETE | (rejected keyword)
  rows?: Record<string, unknown>[]
  rowCount?: number
  changes?: number
  affectedIds?: string[]
  error?: string
  ms: number
}

// ─── Seatbelt constants ─────────────────────────────────────────────────────

// Anything that mutates schema or controls transactions/connection is out.
const FORBIDDEN_LEAD = new Set([
  'create', 'alter', 'drop', 'truncate', 'reindex', 'vacuum', 'analyze',
  'attach', 'detach', 'pragma', 'begin', 'commit', 'rollback', 'savepoint',
  'release', 'replace', 'grant', 'revoke',
])

// The write perimeter: the SQL tool writes exactly THREE tables — prospects,
// activities, contacts — each through its crm-store writer. Every other table
// (email_headers, suggestions, scheduled_sends, raw_prospects, events_seen, …)
// is rejected: fail-closed, whatever the reason the agent has.
const WRITABLE_TABLES = new Set(['prospects', 'activities', 'contacts'])

// Columns the prospects write path will accept (the event-logged surface).
const PROSPECT_WRITE_COLS = new Set([
  'id', 'company', 'contact_name', 'phone', 'email', 'website',
  'address_strasse', 'address_plz', 'address_ort', 'uid_number', 'intel_json',
  'stage', 'status', 'amount_chf', 'confidence_pct',
  'next_action_date', 'next_action_label', 'tags', 'starred', 'owner',
  'notes', 'created_at', 'standby_plan', 'lost_reason', 'sub_stage',
])
const PROSPECT_NUMERIC = new Set(['amount_chf', 'confidence_pct'])

const ACTIVITY_INSERT_COLS = new Set([
  'prospect_id', 'type', 'icon', 'color', 'duration_min', 'notes',
  'session_id', 'timestamp', 'user_id', 'subject', 'wa_message_id',
  'wa_status', 'media_path', 'media_mime',
])
// updateActivity only event-logs these fields.
const ACTIVITY_UPDATE_COLS = new Set(['duration_min', 'notes', 'subject', 'wa_status'])

const CONTACT_INSERT_COLS = new Set([
  'prospect_id', 'name', 'role', 'phone', 'email', 'linkedin', 'notes', 'title', 'is_decisive',
])

const QUERY_LOG_PATH = join(process.cwd(), 'db', 'consular', 'query-log.jsonl')

// ─── Tiny SQL value/clause parsing (literals only; fail-closed) ──────────────

/** Replace single-quoted string literals with a placeholder so structural
 *  scans (`;`, `,`, `=`) never trip over delimiters inside strings. */
function maskStrings(sql: string): string {
  return sql.replace(/'(?:[^']|'')*'/g, (m) => "'" + '\u0000'.repeat(Math.max(0, m.length - 2)) + "'")
}

/** Split on a top-level delimiter, ignoring delimiters inside single-quoted
 *  strings (with '' escapes) or inside parentheses. */
function splitTopLevel(s: string, delim: string): string[] {
  const out: string[] = []
  let buf = ''
  let inStr = false
  let depth = 0
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (inStr) {
      buf += c
      if (c === "'") {
        if (s[i + 1] === "'") { buf += s[++i] } // escaped quote
        else inStr = false
      }
      continue
    }
    if (c === "'") { inStr = true; buf += c; continue }
    if (c === '(') { depth++; buf += c; continue }
    if (c === ')') { depth--; buf += c; continue }
    if (c === delim && depth === 0) { out.push(buf); buf = ''; continue }
    buf += c
  }
  if (buf.trim() !== '' || out.length > 0) out.push(buf)
  return out
}

/** Parse a single SQL literal token → JS value. Throws on non-literals
 *  (functions, column refs, expressions) so writes stay fail-closed. */
function parseLiteral(tokenRaw: string): unknown {
  const token = tokenRaw.trim()
  if (token === '') throw new Error('empty value')
  if (/^null$/i.test(token)) return null
  if (/^true$/i.test(token)) return 1
  if (/^false$/i.test(token)) return 0
  if (token.startsWith("'") && token.endsWith("'") && token.length >= 2) {
    return token.slice(1, -1).replace(/''/g, "'") // unescape ''
  }
  if (/^-?\d+(\.\d+)?$/.test(token)) return Number(token)
  throw new Error(`unsupported value "${token.slice(0, 40)}" — pass a literal (string/number/NULL), not an expression`)
}

/** Parse `col = val, col2 = val2` → record. */
function parseAssignments(setClause: string): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const pair of splitTopLevel(setClause, ',')) {
    const eq = pair.indexOf('=')
    if (eq < 0) throw new Error(`malformed SET assignment "${pair.trim().slice(0, 40)}"`)
    const col = pair.slice(0, eq).trim().replace(/["`[\]]/g, '').toLowerCase()
    out[col] = parseLiteral(pair.slice(eq + 1))
  }
  return out
}

/** Parse a WHERE that targets the primary key: `id = 'X'` or `id IN ('X','Y')`.
 *  Anything else is rejected (the Consular targets rows by id). */
function parseWhereIds(whereClause: string): string[] {
  const w = whereClause.trim()
  const eqm = w.match(/^id\s*=\s*('(?:[^']|'')*'|\d+)$/i)
  if (eqm) return [String(parseLiteral(eqm[1]))]
  const inm = w.match(/^id\s+in\s*\((.+)\)$/i)
  if (inm) return splitTopLevel(inm[1], ',').map((t) => String(parseLiteral(t)))
  throw new Error('WHERE must target rows by primary key: `WHERE id = \'…\'` or `WHERE id IN (…)`')
}

function logQuery(entry: Record<string, unknown>): void {
  try {
    mkdirSync(join(process.cwd(), 'db', 'consular'), { recursive: true })
    appendFileSync(QUERY_LOG_PATH, JSON.stringify({ ts: new Date().toISOString(), ...entry }) + '\n')
  } catch {
    /* diagnostics only — never let the log break a query */
  }
}

// ─── The tool ────────────────────────────────────────────────────────────────

export async function consularSql(
  sqlRaw: string,
  opts: { actor?: string } = {},
): Promise<ConsularSqlResult> {
  const t0 = performance.now()
  const reject = (statementType: string, error: string): ConsularSqlResult => {
    const ms = Math.round((performance.now() - t0) * 100) / 100
    logQuery({ type: statementType, ok: false, rejected: true, ms, error })
    return { ok: false, kind: 'rejected', statementType, error, ms }
  }
  const done = (r: Omit<ConsularSqlResult, 'ms'>): ConsularSqlResult => {
    const ms = Math.round((performance.now() - t0) * 100) / 100
    logQuery({ type: r.statementType, ok: r.ok, ms, rows: r.rowCount, changes: r.changes })
    return { ...r, ms }
  }

  const sql = (sqlRaw || '').trim().replace(/;\s*$/, '') // tolerate one trailing ;
  if (!sql) return reject('EMPTY', 'empty statement')

  // ── Seatbelt: single statement ──
  if (maskStrings(sql).includes(';')) {
    return reject('MULTI', 'multiple statements are not allowed — write atomically, one statement per call')
  }

  const lead = (sql.match(/^\s*([a-z]+)/i)?.[1] || '').toLowerCase()

  // ── Seatbelt: no DDL / tx / pragma ──
  if (FORBIDDEN_LEAD.has(lead)) {
    return reject(lead.toUpperCase(), `"${lead.toUpperCase()}" is not permitted — schema/transaction control is out of bounds`)
  }

  try {
    // ── READ PATH ──────────────────────────────────────────────────────────
    if (lead === 'select' || lead === 'with') {
      if (/\bselect\s+\*/i.test(maskStrings(sql))) {
        return reject('SELECT', 'SELECT * is not allowed — name explicit columns (notes-isolation; keeps notes/amount_chf/lost_reason out of the envelope)')
      }
      const db = getDb()
      const stmt = db.prepare(sql) // throws on multi-statement / invalid SQL
      if (!stmt.reader) {
        return reject('SELECT', 'statement is not a read — use the write path for mutations')
      }
      const rows = stmt.all() as Record<string, unknown>[]
      return done({ ok: true, kind: 'read', statementType: 'SELECT', rows, rowCount: rows.length })
    }

    // ── WRITE PATH (routed through the event log) ────────────────────────────
    if (lead === 'update') {
      // Locate SET/WHERE on the STRING-MASKED sql so a "where" inside a quoted
      // value (e.g. a note) can't be mistaken for the WHERE keyword. Indices
      // align because maskStrings preserves length.
      const masked = maskStrings(sql)
      const head = masked.match(/^update\s+([a-z_]+)\s+set\s+/i)
      if (!head) return reject('UPDATE', 'could not parse UPDATE — shape: UPDATE <table> SET col = val[, …] WHERE id = \'…\'')
      const setStart = head[0].length
      const whereRel = masked.slice(setStart).search(/\bwhere\b/i)
      if (whereRel < 0) {
        return reject('UPDATE', 'UPDATE without a WHERE is rejected — scope the mutation (e.g. WHERE id = \'P012\')')
      }
      const whereStart = setStart + whereRel
      const table = head[1].toLowerCase()
      const patch = parseAssignments(sql.slice(setStart, whereStart))
      const ids = parseWhereIds(sql.slice(whereStart).replace(/^\s*where\s+/i, ''))
      const changes = await applyUpdate(table, ids, patch)
      return done({ ok: true, kind: 'write', statementType: 'UPDATE', changes, affectedIds: ids })
    }

    if (lead === 'insert') {
      const m = sql.match(/^insert\s+into\s+([a-z_]+)\s*\(([^)]+)\)\s*values\s*\(([\s\S]+)\)\s*$/i)
      if (!m) return reject('INSERT', 'could not parse INSERT — shape: INSERT INTO <table> (cols…) VALUES (vals…)')
      const table = m[1].toLowerCase()
      const cols = splitTopLevel(m[2], ',').map((c) => c.trim().replace(/["`[\]]/g, '').toLowerCase())
      const vals = splitTopLevel(m[3], ',').map(parseLiteral)
      if (cols.length !== vals.length) return reject('INSERT', `column/value count mismatch (${cols.length} cols, ${vals.length} vals)`)
      const row: Record<string, unknown> = {}
      cols.forEach((c, i) => { row[c] = vals[i] })
      const id = await applyInsert(table, row)
      return done({ ok: true, kind: 'write', statementType: 'INSERT', changes: 1, affectedIds: id ? [id] : [] })
    }

    if (lead === 'delete') {
      const masked = maskStrings(sql)
      const head = masked.match(/^delete\s+from\s+([a-z_]+)\b/i)
      const whereRel = masked.search(/\bwhere\b/i)
      if (!head || whereRel < 0) {
        return reject('DELETE', 'DELETE without a WHERE is rejected — scope it (e.g. WHERE id = \'P012\')')
      }
      const table = head[1].toLowerCase()
      const ids = parseWhereIds(sql.slice(whereRel).replace(/^\s*where\s+/i, ''))
      const changes = await applyDelete(table, ids)
      return done({ ok: true, kind: 'write', statementType: 'DELETE', changes, affectedIds: ids })
    }

    return reject(lead.toUpperCase() || 'UNKNOWN', `unsupported statement "${lead}"`)
  } catch (err) {
    return reject(lead.toUpperCase() || 'ERROR', err instanceof Error ? err.message : String(err))
  }
}

// ─── Write routers — each goes through an event-logged crm-store writer ──────

async function applyUpdate(table: string, ids: string[], patch: Record<string, unknown>): Promise<number> {
  if (!WRITABLE_TABLES.has(table)) throw new Error(`table "${table}" is not writable via the SQL tool`)

  if (table === 'prospects') {
    for (const col of Object.keys(patch)) {
      if (!PROSPECT_WRITE_COLS.has(col)) throw new Error(`unknown/forbidden prospects column "${col}"`)
    }
    const coerced: Record<string, unknown> = {}
    for (const [col, val] of Object.entries(patch)) coerced[col] = coerceProspect(col, val)
    let changed = 0
    for (const id of ids) {
      // One lead at a time; only fields that really change are written.
      if (await updateProspect(id, coerced as Partial<Prospect>)) changed++
    }
    return changed
  }

  if (table === 'activities') {
    for (const col of Object.keys(patch)) {
      if (!ACTIVITY_UPDATE_COLS.has(col)) {
        throw new Error(`activities UPDATE only supports ${[...ACTIVITY_UPDATE_COLS].join('/')} (got "${col}")`)
      }
    }
    let changed = 0
    for (const id of ids) {
      const res = await updateActivity(id, patch as Partial<Activity>)
      if (res) changed++
    }
    return changed
  }

  // contacts — one event-logged field write per (id, col)
  let changed = 0
  for (const id of ids) {
    let hit = false
    for (const [col, val] of Object.entries(patch)) {
      const res = await updateContactField(id, col as never, val)
      if (res) hit = true
    }
    if (hit) changed++
  }
  return changed
}

async function applyInsert(table: string, row: Record<string, unknown>): Promise<string | null> {
  if (!WRITABLE_TABLES.has(table)) throw new Error(`table "${table}" is not writable via the SQL tool`)

  if (table === 'prospects') {
    for (const col of Object.keys(row)) {
      if (!PROSPECT_WRITE_COLS.has(col)) throw new Error(`unknown/forbidden prospects column "${col}"`)
    }
    // The CRM allocates lead ids (the highest P-number already used anywhere
    // in crm.db + 1, in the insert's transaction — Step 1.1). A chosen id could
    // re-use a deleted lead's number that rows elsewhere still point at.
    if (row.id != null) {
      throw new Error('leave id out of INSERT INTO prospects — the CRM allocates it and returns it in affectedIds')
    }
    const created = await createProspect((id) => {
      const fresh = { ...blankProspect(), ...row, id } as unknown as Record<string, unknown>
      for (const c of PROSPECT_NUMERIC) fresh[c] = Number(fresh[c] ?? 0)
      fresh.starred = fresh.starred ? true : false
      return fresh as unknown as Prospect
    })
    return created.id
  }

  if (table === 'activities') {
    if (!row.prospect_id || !row.type) throw new Error('activities INSERT requires at least prospect_id and type')
    for (const col of Object.keys(row)) {
      if (!ACTIVITY_INSERT_COLS.has(col)) throw new Error(`unknown activities column "${col}"`)
    }
    const a = await appendActivity({
      prospect_id: String(row.prospect_id),
      type: String(row.type) as ActivityType,
      icon: row.icon != null ? String(row.icon) : undefined,
      color: row.color != null ? String(row.color) : undefined,
      duration_min: row.duration_min != null ? Number(row.duration_min) : undefined,
      notes: row.notes != null ? String(row.notes) : undefined,
      session_id: row.session_id != null ? String(row.session_id) : undefined,
      timestamp: row.timestamp != null ? String(row.timestamp) : undefined,
      user_id: row.user_id != null ? String(row.user_id) : undefined,
      subject: row.subject != null ? String(row.subject) : undefined,
      wa_message_id: row.wa_message_id != null ? String(row.wa_message_id) : undefined,
      wa_status: row.wa_status != null ? String(row.wa_status) : undefined,
      media_path: row.media_path != null ? String(row.media_path) : undefined,
      media_mime: row.media_mime != null ? String(row.media_mime) : undefined,
    })
    return a.id
  }

  // contacts
  if (!row.prospect_id) throw new Error('contacts INSERT requires prospect_id')
  for (const col of Object.keys(row)) {
    if (!CONTACT_INSERT_COLS.has(col)) throw new Error(`unknown contacts column "${col}"`)
  }
  const c = await addContact({
    prospect_id: String(row.prospect_id),
    name: row.name != null ? String(row.name) : undefined,
    role: row.role != null ? (String(row.role) as never) : undefined,
    phone: row.phone != null ? String(row.phone) : undefined,
    email: row.email != null ? String(row.email) : undefined,
    linkedin: row.linkedin != null ? String(row.linkedin) : undefined,
    notes: row.notes != null ? String(row.notes) : undefined,
    title: row.title != null ? String(row.title) : undefined,
    is_decisive: row.is_decisive != null ? Boolean(Number(row.is_decisive)) : undefined,
  })
  return c.id
}

async function applyDelete(table: string, ids: string[]): Promise<number> {
  // Only prospect deletion has an event-logged path (cascade, mirrors the
  // existing DELETE route). Activities/contacts: no honest delete path here —
  // soft-delete a note through the app, or retire a lead via status. Reject.
  if (table !== 'prospects') {
    throw new Error(`DELETE on "${table}" is not exposed — set status='Cancelled'/'Lost' on the lead, or remove the row through the app`)
  }
  let changed = 0
  for (const id of ids) {
    const res = await removeProspect(id)
    if (res?.prospect) changed++
  }
  return changed
}

// ─── Small helpers ───────────────────────────────────────────────────────────

function coerceProspect(col: string, val: unknown): unknown {
  if (col === 'starred') return Boolean(val)
  if (PROSPECT_NUMERIC.has(col)) return Number(val ?? 0)
  return val == null ? '' : String(val)
}

function blankProspect(): Prospect {
  return {
    id: '', company: '', contact_name: '', phone: '', email: '', website: '',
    address_strasse: '', address_plz: '', address_ort: '', uid_number: '', intel_json: '{}',
    stage: 'Incoming', status: 'To do', amount_chf: 0, confidence_pct: 0,
    next_action_date: '', next_action_label: '', tags: '', starred: false, owner: '',
    notes: '', created_at: new Date().toISOString(), standby_plan: '', lost_reason: '', sub_stage: '',
    auto_respond: false, auto_respond_goals: '',
  }
}
