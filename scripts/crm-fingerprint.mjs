// ============================================================================
// scripts/crm-fingerprint.mjs — what a crm.db holds, as one short string per
// table (rows + a hash of every row). Plain Node, no TypeScript: it runs on
// the hub too (/opt/alt/alt-nodejs24/root/usr/bin/node has no tsx).
//
// Used by the CRM merge (Step 2.2): scripts/merge-crm.ts stores the
// fingerprint of each snapshot it merged; scripts/crm-apply-merge.mjs writes
// the merge into a live crm.db only while that db still has the same
// fingerprint — i.e. nothing was written there since its snapshot.
//
//   node scripts/crm-fingerprint.mjs db/crm.db     (prints it)
// ============================================================================

import { createHash } from 'node:crypto'

/** The tables the merge carries over. email_headers is a mail cache (the
 *  sweep adds rows every few minutes on both machines): the go-live unions it
 *  instead, so it is not part of the fingerprint. */
export const FINGERPRINT_TABLES = ['prospects', 'activities', 'contacts', 'raw_prospects', 'suggestions']

/**
 * @param {{ prepare(sql: string): { all(): any[]; iterate(): Iterable<any> } }} db  node:sqlite or lib/sqlite.ts
 * @returns {Record<string, string>}
 */
export function fingerprint(db) {
  /** @type {Record<string, string>} */
  const out = {}
  for (const t of FINGERPRINT_TABLES) {
    const info = db.prepare(`PRAGMA table_info(${t})`).all()
    const pk = info.filter(c => c.pk > 0).sort((a, b) => a.pk - b.pk).map(c => c.name)
    const names = info.map(c => c.name).sort()           // column order differs by ALTER history
    const h = createHash('sha256')
    let n = 0
    for (const r of db.prepare(`SELECT ${names.map(c => `"${c}"`).join(', ')} FROM ${t} ORDER BY ${pk.join(', ')}`).iterate()) {
      h.update(JSON.stringify(names.map(c => r[c])) + '\n')
      n++
    }
    out[t] = `${n}:${h.digest('hex').slice(0, 16)}`
  }
  return out
}

/** Tables whose fingerprint differs: [] when the two are the same. */
export function fingerprintDiff(a, b) {
  return FINGERPRINT_TABLES.filter(t => a[t] !== b[t]).map(t => `${t} ${a[t] ?? '–'} → ${b[t] ?? '–'}`)
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
  const db = new DatabaseSync(process.argv[2] ?? 'db/crm.db', { readOnly: true })
  console.log(JSON.stringify(fingerprint(db), null, 2))
  db.close()
}
