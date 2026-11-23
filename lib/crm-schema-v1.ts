// ============================================================================
// lib/crm-schema-v1.ts — CRM schema version 1 (refactor Step 2.2, 2026-11-22)
//
// What version 1 adds to a crm.db:
//  · Every table that names a lead points at it with a foreign key, so
//    deleting a lead takes its rows along (or clears the pointer):
//      raw_prospects.promoted_to    → ON DELETE SET NULL   (the pool row stays)
//      email_headers.prospect_id    → ON DELETE SET NULL   (the header stays)
//      scheduled_sends.prospect_id  → ON DELETE CASCADE
//      auto_respond_state           → ON DELETE CASCADE
//    (activities, contacts, suggestions already cascade.)
//  · One activity per WhatsApp message id and per e-mail Message-ID: both
//    lookup indexes become UNIQUE. Both machines receive the same WhatsApp
//    message and the same mail; the sync's second copy is now refused by the
//    database instead of showing twice. Empty ids become NULL first (170 rows
//    on the MacBook stored '' instead of NULL before ed492d3).
//  · PRAGMA user_version = 1.
//
// Run by scripts/merge-crm.ts on the merged file (offline), whose schema the
// go-live (scripts/crm-apply-merge.mjs) then carries into each live crm.db,
// and by lib/crm-boot.ts on a new, empty crm.db. It never runs by itself on
// a crm.db that holds data: that is the go-live, on Ralph's word.
//
// No transaction here: the caller wraps it. Uses only exec/prepare, so it
// takes both node:sqlite's DatabaseSync and lib/sqlite.ts's Database.
// ============================================================================

interface Db {
  exec(sql: string): unknown
  prepare(sql: string): { all(...a: never[]): unknown[]; get(...a: never[]): unknown }
}

export const SCHEMA_VERSION = 1

export interface V1Result {
  emptyWaIds: number
  emptyEmailIds: number
  danglingCleared: Record<string, number>
}

const REBUILD: Array<{ table: string; ddl: string; dangling: string }> = [
  {
    table: 'raw_prospects',
    dangling: `UPDATE raw_prospects SET promoted_to = NULL WHERE promoted_to IS NOT NULL AND promoted_to NOT IN (SELECT id FROM prospects)`,
    ddl: `CREATE TABLE raw_prospects (
      id              TEXT PRIMARY KEY,
      source          TEXT NOT NULL,
      scraped_at      TEXT NOT NULL,
      raw_payload     TEXT NOT NULL,
      name            TEXT,
      company         TEXT,
      phone           TEXT,
      email           TEXT,
      website         TEXT,
      country         TEXT,
      industry        TEXT,
      promoted_at     TEXT,
      promoted_to     TEXT REFERENCES prospects(id) ON DELETE SET NULL,
      rejected_at     TEXT,
      rejected_reason TEXT,
      scout_json      TEXT DEFAULT '{}'
    )`,
  },
  {
    table: 'email_headers',
    dangling: `UPDATE email_headers SET prospect_id = NULL WHERE prospect_id IS NOT NULL AND prospect_id NOT IN (SELECT id FROM prospects)`,
    ddl: `CREATE TABLE email_headers (
      id                TEXT PRIMARY KEY,
      folder            TEXT NOT NULL,
      uid_validity      INTEGER NOT NULL,
      uid               INTEGER NOT NULL,
      message_id        TEXT,
      from_addr         TEXT,
      from_name         TEXT,
      to_addrs          TEXT,
      subject           TEXT,
      date              TEXT NOT NULL,
      bucket            TEXT NOT NULL,
      prospect_id       TEXT REFERENCES prospects(id) ON DELETE SET NULL,
      list_unsubscribe  TEXT,
      list_id           TEXT,
      feedback_id       TEXT,
      precedence        TEXT,
      auto_submitted    TEXT,
      x_mailer          TEXT,
      x_campaign        TEXT,
      return_path       TEXT,
      hidden            INTEGER NOT NULL DEFAULT 0,
      created_at        TEXT NOT NULL,
      UNIQUE(folder, uid_validity, uid)
    )`,
  },
  {
    table: 'scheduled_sends',
    dangling: `DELETE FROM scheduled_sends WHERE prospect_id NOT IN (SELECT id FROM prospects)`,
    ddl: `CREATE TABLE scheduled_sends (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      prospect_id TEXT NOT NULL REFERENCES prospects(id) ON DELETE CASCADE,
      channel     TEXT NOT NULL,
      to_addr     TEXT,
      subject     TEXT,
      body        TEXT NOT NULL,
      in_reply_to TEXT,
      attachments TEXT,
      send_at     TEXT NOT NULL,
      status      TEXT NOT NULL DEFAULT 'pending',
      error       TEXT,
      created_at  TEXT NOT NULL,
      sent_at     TEXT,
      claimed_at  TEXT
    )`,
  },
  {
    table: 'auto_respond_state',
    dangling: `DELETE FROM auto_respond_state WHERE prospect_id NOT IN (SELECT id FROM prospects)`,
    ddl: `CREATE TABLE auto_respond_state (
      prospect_id     TEXT PRIMARY KEY REFERENCES prospects(id) ON DELETE CASCADE,
      processed_until TEXT NOT NULL
    )`,
  },
]

const cols = (db: Db, table: string) =>
  (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(c => c.name)
const n = (db: Db, sql: string) => Number((db.prepare(sql).get() as { n: number }).n)

export function schemaVersion(db: Db): number {
  return Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version)
}

/**
 * Bring a crm.db to version 1. Idempotent: a version-1 db is left as it is.
 * Throws (and the caller's transaction rolls back) when two activities share a
 * WhatsApp id or Message-ID, since the UNIQUE index cannot be built then.
 */
export function migrateToV1(db: Db): V1Result {
  const result: V1Result = { emptyWaIds: 0, emptyEmailIds: 0, danglingCleared: {} }
  if (schemaVersion(db) >= SCHEMA_VERSION) return result

  result.emptyWaIds = n(db, `SELECT COUNT(*) AS n FROM activities WHERE wa_message_id = ''`)
  result.emptyEmailIds = n(db, `SELECT COUNT(*) AS n FROM activities WHERE email_message_id = ''`)
  db.exec(`UPDATE activities SET wa_message_id = NULL WHERE wa_message_id = ''`)
  db.exec(`UPDATE activities SET email_message_id = NULL WHERE email_message_id = ''`)
  for (const [col, label] of [['wa_message_id', 'WhatsApp id'], ['email_message_id', 'Message-ID']] as const) {
    const dup = db.prepare(`SELECT ${col} AS v, COUNT(*) AS n FROM activities WHERE ${col} IS NOT NULL GROUP BY ${col} HAVING COUNT(*) > 1 LIMIT 3`).all() as Array<{ v: string; n: number }>
    if (dup.length) throw new Error(`schema v1: activities share a ${label} (${dup.map(d => `${d.v} ×${d.n}`).join(', ')}) — remove the copies first`)
  }

  for (const { table, ddl, dangling } of REBUILD) {
    const before = n(db, `SELECT total_changes() AS n`)
    db.exec(dangling)
    const cleared = n(db, `SELECT total_changes() AS n`) - before
    if (cleared) result.danglingCleared[table] = cleared
    const keep = cols(db, table)
    db.exec(`ALTER TABLE ${table} RENAME TO ${table}_v0`)
    db.exec(ddl)
    const shared = cols(db, table).filter(c => keep.includes(c))
    db.exec(`INSERT INTO ${table} (${shared.join(', ')}) SELECT ${shared.join(', ')} FROM ${table}_v0`)
    db.exec(`DROP TABLE ${table}_v0`)
  }

  db.exec(`
    DROP INDEX IF EXISTS idx_activities_wa_message_id;
    CREATE UNIQUE INDEX idx_activities_wa_message_id ON activities(wa_message_id) WHERE wa_message_id IS NOT NULL;
    DROP INDEX IF EXISTS idx_activities_email_message_id;
    CREATE UNIQUE INDEX idx_activities_email_message_id ON activities(email_message_id) WHERE email_message_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_raw_prospects_source_scraped_at ON raw_prospects(source, scraped_at DESC);
    CREATE INDEX IF NOT EXISTS idx_raw_prospects_phone ON raw_prospects(phone);
    CREATE INDEX IF NOT EXISTS idx_raw_prospects_unpromoted ON raw_prospects(promoted_at, rejected_at);
    CREATE INDEX IF NOT EXISTS idx_email_headers_bucket ON email_headers(bucket) WHERE hidden = 0;
    CREATE INDEX IF NOT EXISTS idx_email_headers_date ON email_headers(date DESC);
    CREATE INDEX IF NOT EXISTS idx_email_headers_from ON email_headers(from_addr);
  `)
  const broken = db.prepare('PRAGMA foreign_key_check').all()
  if (broken.length) throw new Error(`schema v1: ${broken.length} rows point at a lead that does not exist`)
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`)
  return result
}
