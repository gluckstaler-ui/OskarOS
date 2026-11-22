// scripts/crm-doctor.ts — read-only health report on db/crm.db (Step 1.7, 2026-11-22).
// Opens the file READ-ONLY and changes nothing. Exit 1 when the file is damaged.
// Run: npx tsx scripts/crm-doctor.ts [path/to/crm.db]
import { existsSync, statSync } from 'fs'
import { join } from 'path'
import Database from '../lib/sqlite'

const path = process.argv[2] || join(process.cwd(), 'db', 'crm.db')
if (!existsSync(path)) { console.error(`no database at ${path}`); process.exit(2) }
const db = new Database(path, { readonly: true })
const one = <T>(sql: string) => db.prepare(sql).get() as T
const all = <T>(sql: string) => db.prepare(sql).all() as T[]
const hasTable = (t: string) => !!one<{ n: number } | undefined>(`SELECT 1 AS n FROM sqlite_master WHERE type = 'table' AND name = '${t}'`)
const mb = (p: string) => (existsSync(p) ? (statSync(p).size / 1048576).toFixed(2) + ' MB' : 'none')

const integrity = all<{ integrity_check: string }>('PRAGMA integrity_check').map(r => r.integrity_check)
const fk = all<{ table: string; parent: string }>('PRAGMA foreign_key_check')
const fkByTable = fk.reduce<Record<string, number>>((m, r) => ({ ...m, [`${r.table} → ${r.parent}`]: (m[`${r.table} → ${r.parent}`] ?? 0) + 1 }), {})
const staleBefore = new Date(Date.now() - 5 * 60_000).toISOString()
const hasClaim = hasTable('scheduled_sends') && all<{ name: string }>('PRAGMA table_info(scheduled_sends)').some(c => c.name === 'claimed_at')
const sends = hasTable('scheduled_sends')
  ? one<{ stuck: number; failed: number; pending: number }>(`
      SELECT SUM(status = 'sending' AND ${hasClaim ? 'COALESCE(claimed_at, send_at)' : 'send_at'} < '${staleBefore}') AS stuck,
             SUM(status = 'failed') AS failed, SUM(status = 'pending') AS pending FROM scheduled_sends`)
  : null
const emptyWa = one<{ n: number }>(`SELECT COUNT(*) AS n FROM activities WHERE wa_message_id = ''`).n

console.log(`crm.db            ${path}`)
console.log(`file / WAL        ${mb(path)} / ${mb(path + '-wal')}`)
console.log(`integrity_check   ${integrity.join('; ')}`)
console.log(`foreign keys      ${fk.length} broken${fk.length ? ': ' + Object.entries(fkByTable).map(([k, n]) => `${k} ${n}`).join(', ') : ''}`)
for (const t of ['prospects', 'activities', 'contacts', 'raw_prospects', 'suggestions']) {
  if (hasTable(t)) console.log(`rows ${t.padEnd(14)}${one<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t}`).n}`)
}
console.log(`scheduled_sends   ${sends ? `${sends.stuck ?? 0} stuck in 'sending' > 5 min, ${sends.failed ?? 0} failed, ${sends.pending ?? 0} pending` : 'no table'}`)
console.log(`wa_message_id ''  ${emptyWa} activities (should be NULL)`)
db.close()
process.exit(integrity.length === 1 && integrity[0] === 'ok' ? 0 : 1)
