// ============================================================================
// scripts/crm-snapshot.mjs — a consistent copy of a crm.db, taken while the
// server keeps running (VACUUM INTO on a read-only connection; never cp or mv
// of a live WAL database). Plain Node, so it runs on the hub as well:
//
//   node scripts/crm-snapshot.mjs <out.db> [db/crm.db]
//   hub: /opt/alt/alt-nodejs24/root/usr/bin/node scripts/crm-snapshot.mjs ~/oskar-snapshots/crm-hub.db
//
// Prints integrity_check and the fingerprint (scripts/crm-fingerprint.mjs).
// ============================================================================

import { existsSync } from 'node:fs'
import { fingerprint } from './crm-fingerprint.mjs'

const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
const [out, src = 'db/crm.db'] = process.argv.slice(2)
if (!out) { console.error('usage: node scripts/crm-snapshot.mjs <out.db> [db/crm.db]'); process.exit(1) }
if (existsSync(out)) { console.error(`${out} exists — pick a new name`); process.exit(1) }

const live = new DatabaseSync(src, { readOnly: true })
live.exec(`VACUUM INTO '${out.replace(/'/g, "''")}'`)
live.close()

const copy = new DatabaseSync(out, { readOnly: true })
const integrity = copy.prepare('PRAGMA integrity_check').all().map(r => r.integrity_check).join('; ')
console.log(JSON.stringify({ snapshot: out, from: src, integrity, fingerprint: fingerprint(copy) }, null, 2))
copy.close()
if (integrity !== 'ok') process.exit(2)
