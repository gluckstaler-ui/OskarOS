// ============================================================================
// scripts/crm-apply-merge.mjs — the go-live of the CRM merge (Step 2.2).
// Writes the merged CRM (scripts/merge-crm.ts → crm-merged.db) into ONE live
// crm.db, while its server keeps running. Plain Node: it runs on the hub too.
//
//   node scripts/crm-apply-merge.mjs --side mac --merged <crm-merged.db> [--dry]
//   hub: /opt/alt/alt-nodejs24/root/usr/bin/node scripts/crm-apply-merge.mjs --side hub --merged ~/crm-merged.db
//   options: --db db/crm.db  --events db/events
//
// In one BEGIN IMMEDIATE transaction (other writers wait, readers keep
// reading the old rows until it commits):
//  1. The live db must hold exactly what its snapshot held (fingerprint,
//     scripts/crm-fingerprint.mjs). Anything written since → nothing changes;
//     take a fresh snapshot and rerun the merge.
//  2. The shared tables (leads, activities, contacts, Scout pool, drafts) are
//     replaced by the merged ones, in the merged schema (version 1).
//  3. This machine's own tables stay its own: scheduled sends and the
//     auto-respond watermarks keep their rows, with lead numbers translated
//     (merge_map: on the hub P035 → P500 …); rows of a lead that was left out
//     go with it. The mail-header cache keeps its rows too (union).
//  4. Log cursors reset; the old log files move to
//     db/events/before-merge-2026-11-22/ — the new log starts empty, the same
//     on both machines.
//  5. foreign_key_check must be empty and quick_check ok, else it rolls back.
// --dry does all of it and rolls back (log files are left where they are).
// Run it at a quiet moment: a write that waits for the lock lands after it.
// ============================================================================

import { existsSync, mkdirSync, readdirSync, renameSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fingerprint, fingerprintDiff } from './crm-fingerprint.mjs'

const { DatabaseSync } = process.getBuiltinModule('node:sqlite')

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d }
const side = arg('side')
const mergedPath = arg('merged') && resolve(arg('merged'))
const dbPath = resolve(arg('db', 'db/crm.db'))
const eventsDir = resolve(arg('events', 'db/events'))
const dry = process.argv.includes('--dry')
if (!['mac', 'hub'].includes(side) || !mergedPath) {
  console.error('usage: node scripts/crm-apply-merge.mjs --side mac|hub --merged <crm-merged.db> [--db db/crm.db] [--events db/events] [--dry]')
  process.exit(1)
}
for (const f of [mergedPath, dbPath]) if (!existsSync(f)) { console.error(`missing ${f}`); process.exit(1) }

const SHARED = ['prospects', 'activities', 'contacts', 'raw_prospects', 'suggestions', 'email_headers']
const LOCAL = ['scheduled_sends', 'auto_respond_state']
const DROP_ORDER = ['suggestions', 'contacts', 'activities', 'raw_prospects', 'prospects'] // children first
const ARCHIVE = join(eventsDir, 'before-merge-2026-11-22')

const m = new DatabaseSync(mergedPath, { readOnly: true })
const metaRow = m.prepare('SELECT value FROM merge_meta WHERE key = ?').get(`fingerprint:${side}`)
if (!metaRow) { console.error(`${mergedPath} has no fingerprint for the ${side} side — not a merge file`); process.exit(1) }
const want = JSON.parse(metaRow.value)
const mergedVersion = m.prepare('PRAGMA user_version').get().user_version
m.close()

const db = new DatabaseSync(dbPath)
db.exec('PRAGMA busy_timeout = 5000')
db.exec('PRAGMA foreign_keys = OFF')               // per connection; checked by foreign_key_check below
db.exec(`ATTACH '${mergedPath.replace(/'/g, "''")}' AS m`)
const all = (sql) => db.prepare(sql).all()
const count = (schema, t) => db.prepare(`SELECT COUNT(*) AS n FROM ${schema}.${t}`).get().n
const cols = (schema, t) => db.prepare(`PRAGMA ${schema}.table_info(${t})`).all().map(c => c.name)

const before = Object.fromEntries([...SHARED, ...LOCAL].map(t => [t, count('main', t)]))
const kept = {}
const moved = []
let after = {}
db.exec('BEGIN IMMEDIATE')
try {
  // 1. nothing written here since the snapshot
  const diff = fingerprintDiff(want, fingerprint(db))
  if (diff.length) {
    const err = new Error(`this crm.db changed since its snapshot (${diff.join('; ')}) — take a fresh snapshot and rerun scripts/merge-crm.ts`)
    err.exitCode = 2
    throw err
  }

  // 2. this machine's own rows aside; shared tables out
  for (const t of [...LOCAL, 'email_headers']) db.exec(`ALTER TABLE main.${t} RENAME TO ${t}_premerge`)
  for (const t of DROP_ORDER) db.exec(`DROP TABLE main.${t}`)

  // 3. the merged schema and rows
  for (const r of all(`SELECT name, sql FROM m.sqlite_master WHERE type = 'table' AND name IN (${[...SHARED, ...LOCAL].map(t => `'${t}'`).join(',')})`)) db.exec(r.sql)
  for (const t of SHARED) db.exec(`INSERT INTO main.${t} SELECT * FROM m.${t}`)

  // 4. own rows back, lead numbers translated
  db.exec(`CREATE TEMP TABLE pmap (old_id TEXT PRIMARY KEY, new_id TEXT NOT NULL)`)
  db.prepare(`INSERT INTO temp.pmap SELECT old_id, new_id FROM m.merge_map WHERE side = ?`).run(side)
  for (const t of [...LOCAL, 'email_headers']) {
    const c = cols('main', t).filter(k => cols('main', `${t}_premerge`).includes(k))
    const sel = c.map(k => (k === 'prospect_id' ? 'p.new_id' : `x.${k}`)).join(', ')
    const join = t === 'email_headers' ? 'LEFT JOIN' : 'JOIN'      // a header of a left-out lead stays, unlinked
    const had = count('main', `${t}_premerge`)
    const n0 = count('main', t)
    db.exec(`INSERT OR IGNORE INTO main.${t} (${c.join(', ')}) SELECT ${sel} FROM main.${t}_premerge x ${join} temp.pmap p ON p.old_id = x.prospect_id`)
    kept[t] = { had, kept: count('main', t) - n0 }
    db.exec(`DROP TABLE main.${t}_premerge`)
  }
  db.exec(`DROP TABLE temp.pmap`)
  for (const r of all(`SELECT sql FROM m.sqlite_master WHERE type = 'index' AND sql IS NOT NULL AND tbl_name IN (${[...SHARED, ...LOCAL].map(t => `'${t}'`).join(',')})`)) db.exec(r.sql)

  // 5. log cursors reset, schema version, checks
  db.exec(`DELETE FROM main.events_seen`)
  db.exec(`PRAGMA main.user_version = ${Number(mergedVersion)}`)
  const broken = all('PRAGMA main.foreign_key_check')
  if (broken.length) throw new Error(`${broken.length} rows point at a missing lead (${JSON.stringify(broken.slice(0, 3))})`)
  const quick = all('PRAGMA main.quick_check').map(r => r.quick_check).join('; ')
  if (quick !== 'ok') throw new Error(`quick_check: ${quick}`)

  after = Object.fromEntries([...SHARED, ...LOCAL].map(t => [t, count('main', t)]))

  // 6. the old log out of the way (inside the lock: no writer can append now)
  if (dry) {
    db.exec('ROLLBACK')
  } else {
    if (existsSync(ARCHIVE) && readdirSync(ARCHIVE).length) throw new Error(`${ARCHIVE} already holds files — this machine was merged before`)
    mkdirSync(ARCHIVE, { recursive: true })
    for (const f of readdirSync(eventsDir).filter(f => /^events-.*\.jsonl$/.test(f))) {
      renameSync(join(eventsDir, f), join(ARCHIVE, f))
      moved.push(f)
    }
    db.exec('COMMIT')
  }
} catch (err) {
  try { db.exec('ROLLBACK') } catch { /* already rolled back */ }
  for (const f of moved) renameSync(join(ARCHIVE, f), join(eventsDir, f))
  console.error(`NOT APPLIED — nothing changed. ${err.message}`)
  process.exit(err.exitCode ?? 1)
} finally {
  try { db.exec('PRAGMA foreign_keys = ON') } catch { /* closed */ }
}

db.exec('DETACH m')
db.close()
console.log(JSON.stringify({
  applied: !dry, side, db: dbPath, schemaVersion: dry ? 'unchanged (dry run)' : mergedVersion,
  rows: Object.fromEntries([...SHARED, ...LOCAL].map(t => [t, `${before[t]} → ${after[t]}${dry ? ' (dry run: rolled back)' : ''}`])),
  ownRowsKept: kept,
  logFilesMoved: dry ? 'none (dry run)' : moved.map(f => `db/events/before-merge-2026-11-22/${f}`),
}, null, 2))
