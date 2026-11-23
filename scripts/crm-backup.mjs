// ============================================================================
// scripts/crm-backup.mjs — tonight's copy of crm.db, the last 14 kept
// (refactor Step 2.5). VACUUM INTO on a read-only connection: consistent while
// the server writes. Plain Node, so the hub's cron runs it:
//
//   node scripts/crm-backup.mjs                 → db/backups/crm-<Zurich date>.db
//   options: --db db/crm.db  --dir db/backups  --keep 14
//
// Prints one JSON line; exit 2 when the copy fails integrity_check.
// ============================================================================

import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d }
const src = resolve(arg('db', 'db/crm.db'))
const dir = resolve(arg('dir', 'db/backups'))
const keep = Number(arg('keep', '14'))

const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' }).format(new Date())  // YYYY-MM-DD
const file = join(dir, `crm-${day}.db`)
const tmp = `${file}.tmp`
mkdirSync(dir, { recursive: true })
if (existsSync(tmp)) rmSync(tmp)

const live = new DatabaseSync(src, { readOnly: true })
live.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`)
live.close()

const copy = new DatabaseSync(tmp, { readOnly: true })
const integrity = copy.prepare('PRAGMA integrity_check').all().map(r => r.integrity_check).join('; ')
const rows = Object.fromEntries(['prospects', 'activities', 'contacts'].map(t => [t, copy.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n]))
copy.close()
if (integrity !== 'ok') {
  console.log(JSON.stringify({ ok: false, file: tmp, integrity, rows }))
  process.exit(2)
}
renameSync(tmp, file)

const all = readdirSync(dir).filter(f => /^crm-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort()
const removed = all.slice(0, Math.max(0, all.length - keep))
for (const f of removed) rmSync(join(dir, f))
console.log(JSON.stringify({ ok: true, file, integrity, rows, kept: all.length - removed.length, removed }))
