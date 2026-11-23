// ============================================================================
// scripts/merge-crm.ts — the one-time merge of the MacBook and hub CRMs
// (refactor Step 2.2, Ralph's decisions of 2026-11-22 in
// docs/REFACTOR-STEP-2.1-DECISION.md).
//
// Reads two snapshots and each machine's own change log; writes ONE new
// database file and a report. It never opens a live crm.db for writing.
//
//   npx tsx scripts/merge-crm.ts [dir]      (dir defaults to db/snapshots-2026-11-22/)
//
// The dir holds crm-ralph-mac.db + crm-hub.db (scripts/crm-snapshot.mjs) and
// each side's own logs as mac-events-*.jsonl / hub-events-*.jsonl.
//
// Rules:
//  · The MacBook's rows keep their numbers. Its orphans are dropped.
//  · Leads are matched by company / e-mail / phone, never by id (the two
//    machines gave the same ids to different records).
//  · Hub-only leads: KEEP_HUB keep their hub number where it is free here,
//    else get the next hub-range number (P500…); DROP_HUB stay out.
//    Activities of hub P014 older than that lead (the deleted Atelier
//    Bellucci lead's history) stay out.
//  · Shared leads: where a field differs, the side that changed it last (its
//    own log; for the stage also its latest stage-change activity) wins; no
//    entry on either side → the MacBook's value. The hub's log holds no line
//    from July to October (each sync pushed the MacBook's events-unknown.jsonl
//    over the hub's own file of that name), so the report lists those fields.
//  · Hub activities / contacts not already here come in with hub-range numbers
//    (A50000…, C5000…). "Already here": same WhatsApp id, same Message-ID, or
//    the same lead + type + non-empty text within 15 minutes (the same message
//    or Scout note stored on both machines), or the same media file (paths are
//    content hashes) / same name + e-mail + phone.
//  · email_headers: union. Node-local tables (scheduled_sends,
//    auto_respond_state) and events_seen are left out of the merge.
//  · Then every record is numbered once, by date (Ralph, 23 Nov: one unique
//    id per record): leads P001…, activities A0001…, contacts C0001…. No
//    machine's old numbers survive; merge_map says what each old lead became.
//  · The merged file is brought to schema version 1 (lib/crm-schema-v1.ts)
//    and records, for the go-live (scripts/crm-apply-merge.mjs), each
//    snapshot's fingerprint (merge_meta) and which lead number each side's
//    leads now have (merge_map).
// ============================================================================

import { copyFileSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join, resolve } from 'path'
import { migrateToV1 } from '../lib/crm-schema-v1'
import { fingerprint } from './crm-fingerprint.mjs'

const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite')

const DIR = process.argv[2] ? resolve(process.argv[2]) : join(process.cwd(), 'db', 'snapshots-2026-11-22')
const MAC = join(DIR, 'crm-ralph-mac.db')
const HUB = join(DIR, 'crm-hub.db')
const logs = (side: string) => readdirSync(DIR).filter(f => f.startsWith(`${side}-events-`) && f.endsWith('.jsonl')).map(f => join(DIR, f))
const MAC_LOGS = logs('mac')
const HUB_LOGS = logs('hub')
const OUT = join(DIR, 'crm-merged.db')
const REPORT = join(DIR, 'merge-report.md')

// Ralph, 2026-11-22 (docs/REFACTOR-STEP-2.1-DECISION.md, decision 2).
const KEEP_HUB = ['P014', 'P015', 'P016', 'P035', 'P036']
const DROP_HUB = ['P001', 'P002', 'P006', 'P028']
const HUB_START = { A: 50000, C: 5000, P: 500 }

for (const live of [join(process.cwd(), 'db', 'crm.db')]) {
  if (resolve(OUT) === resolve(live)) throw new Error('refusing to write the merge into a live crm.db')
}
for (const f of [MAC, HUB]) if (!existsSync(f)) throw new Error(`missing ${f}`)
if (!MAC_LOGS.length || !HUB_LOGS.length) throw new Error(`need mac-events-*.jsonl and hub-events-*.jsonl in ${DIR}`)

type Row = Record<string, unknown>
const report: string[] = []
const say = (s = '') => report.push(s)

// ── start from a copy of the MacBook snapshot ──────────────────────────────
if (existsSync(OUT)) rmSync(OUT)
copyFileSync(MAC, OUT)
const db = new DatabaseSync(OUT)
db.exec(`PRAGMA foreign_keys = ON`)
db.exec(`ATTACH '${HUB}' AS h`)
const all = (sql: string, ...a: unknown[]) => db.prepare(sql).all(...(a as never[])) as Row[]
const one = (sql: string, ...a: unknown[]) => db.prepare(sql).get(...(a as never[])) as Row | undefined
const cols = (schema: string, table: string) =>
  (db.prepare(`PRAGMA ${schema}.table_info(${table})`).all() as Array<{ name: string }>).map(c => c.name)

// ── each side's own change log: the time of the latest change per lead field ─
function lastChanges(paths: string[]): Map<string, string> {
  const m = new Map<string, string>()
  for (const text of paths.flatMap(p => readFileSync(p, 'utf8').split('\n'))) {
    if (!text) continue
    let e: Row
    try { e = JSON.parse(text) } catch { continue }
    if (e.entity !== 'prospect') continue
    const key = `${e.entity_id}|${e.op === 'update' ? e.field : '*'}`
    if (String(m.get(key) ?? '') < String(e.ts)) m.set(key, String(e.ts))
  }
  return m
}
const macChanges = lastChanges(MAC_LOGS)
const hubChanges = lastChanges(HUB_LOGS)
const changedAt = (m: Map<string, string>, id: string, field: string) =>
  [m.get(`${id}|${field}`) ?? '', m.get(`${id}|*`) ?? ''].sort().at(-1) ?? ''
/** The stage also changes with a stage_changed activity on that machine. */
const stageChangedAt = (schema: string, id: string) =>
  String((db.prepare(`SELECT MAX(timestamp) AS t FROM ${schema}.activities WHERE prospect_id = ? AND type = 'stage_changed'`).get(id) as Row | undefined)?.t ?? '')

db.exec('BEGIN')

// ── 1. the MacBook's orphans ────────────────────────────────────────────────
say('## 1. Orphans removed from the MacBook side')
for (const t of ['activities', 'contacts', 'suggestions']) {
  const gone = all(`SELECT prospect_id, COUNT(*) AS n FROM main.${t} WHERE prospect_id NOT IN (SELECT id FROM main.prospects) GROUP BY prospect_id`)
  db.exec(`DELETE FROM main.${t} WHERE prospect_id NOT IN (SELECT id FROM main.prospects)`)
  if (gone.length) say(`- ${t}: ${gone.map(g => `${g.prospect_id} ×${g.n}`).join(', ')}`)
}

// ── 2. match leads by content ──────────────────────────────────────────────
const norm = (s: unknown) => String(s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
const digits = (s: unknown) => { const d = String(s ?? '').replace(/\D/g, ''); return d.length >= 9 ? d.slice(-9) : '' }
const macLeads = all(`SELECT * FROM main.prospects`)
const macIds = macLeads.map(m => String(m.id))
const hubLeads = all(`SELECT * FROM h.prospects`)
function findMac(h: Row): Row | undefined {
  return macLeads.find(m => norm(m.company) && norm(m.company) === norm(h.company))
    ?? macLeads.find(m => (h.email && String(m.email).toLowerCase() === String(h.email).toLowerCase())
      || (digits(h.phone) && digits(m.phone) === digits(h.phone)))
}
const leadMap = new Map<string, string>()        // hub id → merged id
const hubOnly: string[] = []
for (const h of hubLeads) {
  const m = findMac(h)
  if (m) leadMap.set(String(h.id), String(m.id))
  else hubOnly.push(String(h.id))
}
const expected = [...KEEP_HUB, ...DROP_HUB].sort().join(',')
if (hubOnly.sort().join(',') !== expected) {
  throw new Error(`hub-only leads are now ${hubOnly.join(',')} — not the set Ralph decided on (${expected}); stop and ask`)
}

// ── 3. carry the kept hub-only leads ───────────────────────────────────────
say('\n## 2. Hub-only leads')
const usedP = new Set(all(`
  SELECT id FROM main.prospects UNION SELECT prospect_id FROM main.activities
  UNION SELECT prospect_id FROM main.contacts UNION SELECT promoted_to FROM main.raw_prospects WHERE promoted_to IS NOT NULL`).map(r => String(r.id)))
let nextP = HUB_START.P
const pCols = cols('main', 'prospects').filter(c => cols('h', 'prospects').includes(c))
for (const hid of KEEP_HUB) {
  const newId = usedP.has(hid) ? `P${nextP++}` : hid
  usedP.add(newId)
  leadMap.set(hid, newId)
  const h = one(`SELECT * FROM h.prospects WHERE id = ?`, hid)!
  db.prepare(`INSERT INTO main.prospects (${pCols.join(',')}) VALUES (${pCols.map(() => '?').join(',')})`)
    .run(...(pCols.map(c => (c === 'id' ? newId : h[c] ?? null)) as never[]))
  say(`- kept: **${h.company}** (hub ${hid})`)
}
for (const hid of DROP_HUB) say(`- left out: ${one(`SELECT company FROM h.prospects WHERE id = ?`, hid)?.company} (hub ${hid})`)

// ── 4. shared leads: field conflicts, the later change wins ─────────────────
say('\n## 3. Shared leads — fields that differ')
for (const [hid, mid] of leadMap) {
  if (KEEP_HUB.includes(hid)) continue
  const m = one(`SELECT * FROM main.prospects WHERE id = ?`, mid)!
  const h = one(`SELECT * FROM h.prospects WHERE id = ?`, hid)!
  for (const f of pCols) {
    if (f === 'id' || String(m[f] ?? '') === String(h[f] ?? '')) continue
    let mt = changedAt(macChanges, mid, f), ht = changedAt(hubChanges, hid, f)
    if (f === 'stage') {
      mt = [mt, stageChangedAt('main', mid)].sort().at(-1)!
      ht = [ht, stageChangedAt('h', hid)].sort().at(-1)!
    }
    const hubWins = ht > mt
    if (hubWins) db.prepare(`UPDATE main.prospects SET ${f} = ? WHERE id = ?`).run(h[f] as never, mid)
    const show = (v: unknown) => { const s = String(v ?? ''); return s.length > 40 ? s.slice(0, 40) + '…' : s }
    say(`- ${m.company} (${mid}${hid !== mid ? ` = hub ${hid}` : ''}) · ${f}: MacBook "${show(m[f])}" (${mt.slice(0, 10) || 'no log entry'}) vs hub "${show(h[f])}" (${ht.slice(0, 10) || 'no log entry'}) → **${hubWins ? 'hub' : 'MacBook'}**`)
  }
}

// ── 5. hub activities that are not here yet ─────────────────────────────────
say('\n## 4. Activities brought in from the hub')
const aKey = (a: Row) => a.wa_message_id ? `wa:${a.wa_message_id}` : a.email_message_id ? `em:${a.email_message_id}`
  : `${a.prospect_id}|${a.timestamp}|${a.type}|${a.notes ?? ''}`
const have = new Set(all(`SELECT * FROM main.activities`).map(aKey))
const nearDuplicate = db.prepare(`
  SELECT 1 FROM main.activities WHERE prospect_id = ? AND type = ? AND notes = ? AND notes != ''
    AND abs(julianday(timestamp) - julianday(?)) * 86400 < 900 LIMIT 1`)
const sameMedia = db.prepare(`
  SELECT 1 FROM main.activities WHERE prospect_id = ? AND media_path = ? AND media_path != '' LIMIT 1`)
let nearDupes = 0
const aCols = cols('main', 'activities').filter(c => cols('h', 'activities').includes(c))
let nextA = HUB_START.A
const perLead = new Map<string, number>()
let bellucci = 0
for (const a of all(`SELECT * FROM h.activities ORDER BY timestamp`)) {
  const mid = leadMap.get(String(a.prospect_id))
  if (!mid) continue
  if (a.prospect_id === 'P014') {
    const created = String(one(`SELECT created_at FROM h.prospects WHERE id = 'P014'`)?.created_at ?? '')
    if (String(a.timestamp) < created) { bellucci++; continue }
  }
  const mapped = { ...a, prospect_id: mid }
  if (have.has(aKey(mapped))) continue
  if (nearDuplicate.get(mid as never, a.type as never, (a.notes ?? '') as never, a.timestamp as never)
    || sameMedia.get(mid as never, (a.media_path ?? '') as never)) { nearDupes++; continue }
  have.add(aKey(mapped))
  const id = `A${nextA++}`
  db.prepare(`INSERT INTO main.activities (${aCols.join(',')}) VALUES (${aCols.map(() => '?').join(',')})`)
    .run(...(aCols.map(c => (c === 'id' ? id : c === 'prospect_id' ? mid : a[c] ?? null)) as never[]))
  perLead.set(mid, (perLead.get(mid) ?? 0) + 1)
}
for (const [mid, n] of perLead) say(`- ${one(`SELECT company FROM main.prospects WHERE id = ?`, mid)?.company}: ${n}`)
say(`- left out: ${bellucci} activities of hub P014 older than that lead (the deleted Atelier Bellucci lead's history)`)
say(`- left out: ${nearDupes} hub activities already here (same lead, type and text within 15 minutes, or the same media file)`)

// ── 6. hub contacts that are not here yet ───────────────────────────────────
say('\n## 5. Contacts brought in from the hub')
const cKey = (c: Row) => `${c.prospect_id}|${norm(c.name)}|${String(c.email ?? '').toLowerCase()}|${digits(c.phone)}`
const haveC = new Set(all(`SELECT * FROM main.contacts`).map(cKey))
const cCols = cols('main', 'contacts').filter(c => cols('h', 'contacts').includes(c))
let nextC = HUB_START.C
for (const c of all(`SELECT * FROM h.contacts ORDER BY created_at`)) {
  const mid = leadMap.get(String(c.prospect_id))
  if (!mid || haveC.has(cKey({ ...c, prospect_id: mid }))) continue
  haveC.add(cKey({ ...c, prospect_id: mid }))
  const id = `C${nextC++}`
  db.prepare(`INSERT INTO main.contacts (${cCols.join(',')}) VALUES (${cCols.map(() => '?').join(',')})`)
    .run(...(cCols.map(k => (k === 'id' ? id : k === 'prospect_id' ? mid : c[k] ?? null)) as never[]))
  say(`- ${c.name || '(no name)'} → ${one(`SELECT company FROM main.prospects WHERE id = ?`, mid)?.company}`)
}

// ── 7. Scout pool: same rows on both; take the hub's promote/reject stamps the MacBook lacks
say('\n## 6. Scout pool')
let stamped = 0
for (const r of all(`SELECT m.id, h.promoted_at, h.promoted_to, h.rejected_at, h.rejected_reason FROM main.raw_prospects m JOIN h.raw_prospects h ON h.id = m.id
                      WHERE (m.promoted_at IS NULL AND h.promoted_at IS NOT NULL) OR (m.rejected_at IS NULL AND h.rejected_at IS NOT NULL)`)) {
  const to = r.promoted_to ? leadMap.get(String(r.promoted_to)) ?? null : null
  db.prepare(`UPDATE main.raw_prospects SET promoted_at = COALESCE(promoted_at, ?), promoted_to = COALESCE(promoted_to, ?),
              rejected_at = COALESCE(rejected_at, ?), rejected_reason = COALESCE(rejected_reason, ?) WHERE id = ?`)
    .run((to ? r.promoted_at : null) as never, to as never, r.rejected_at as never, r.rejected_reason as never, r.id as never)
  stamped++
}
const onlyHubR = one(`SELECT COUNT(*) AS n FROM h.raw_prospects WHERE id NOT IN (SELECT id FROM main.raw_prospects)`)!.n
say(`- rows only on the hub: ${onlyHubR}; promote/reject stamps taken from the hub: ${stamped}`)

// ── 8. e-mail header cache: union ───────────────────────────────────────────
const eCols = cols('main', 'email_headers').filter(c => cols('h', 'email_headers').includes(c))
const eBefore = Number(one(`SELECT COUNT(*) AS n FROM main.email_headers`)!.n)
for (const e of all(`SELECT * FROM h.email_headers WHERE id NOT IN (SELECT id FROM main.email_headers)`)) {
  const pid = e.prospect_id ? leadMap.get(String(e.prospect_id)) ?? null : null
  db.prepare(`INSERT OR IGNORE INTO main.email_headers (${eCols.join(',')}) VALUES (${eCols.map(() => '?').join(',')})`)
    .run(...(eCols.map(c => (c === 'prospect_id' ? pid : e[c] ?? null)) as never[]))
}
say(`- e-mail header cache: ${eBefore} → ${one(`SELECT COUNT(*) AS n FROM main.email_headers`)!.n} rows (union)`)

db.exec(`DELETE FROM main.events_seen`)
db.exec('COMMIT')
db.exec('DETACH h')

// ── normalize: one id per record, numbered once (Ralph, 23 Nov) ────────────
// Neither machine's numbers survive: every lead, activity and contact gets a
// fresh number in date order, and both machines receive the same set.
const pad = (prefix: string, n: number, width: number) => `${prefix}${String(n).padStart(width, '0')}`
const pNorm = new Map<string, string>()
db.exec('PRAGMA foreign_keys = OFF')
db.exec('BEGIN')
// Each machine keeps its own scheduled sends + auto-respond marks (the go-live
// carries them over from the live db, renumbered): none in the merged file.
db.exec(`DELETE FROM main.scheduled_sends; DELETE FROM main.auto_respond_state`)
db.exec(`CREATE TEMP TABLE idmap (tbl TEXT, old TEXT, new TEXT, PRIMARY KEY (tbl, old))`)
const putMap = db.prepare(`INSERT INTO temp.idmap (tbl, old, new) VALUES (?, ?, ?)`)
const renumber = (table: string, order: string, prefix: string, width: number) => {
  all(`SELECT id FROM main.${table} ORDER BY ${order}`).forEach((r, i) => putMap.run(table, String(r.id), pad(prefix, i + 1, width)))
  db.exec(`UPDATE main.${table} SET id = '~' || id`)
  db.exec(`UPDATE main.${table} SET id = (SELECT new FROM temp.idmap WHERE tbl = '${table}' AND old = substr(main.${table}.id, 2))`)
}
renumber('prospects', 'created_at, id', 'P', 3)
renumber('activities', 'timestamp, id', 'A', 4)
renumber('contacts', 'created_at, id', 'C', 4)
const lead = `(SELECT new FROM temp.idmap WHERE tbl = 'prospects' AND old = %s)`
for (const t of ['activities', 'contacts', 'suggestions']) db.exec(`UPDATE main.${t} SET prospect_id = ${lead.replace('%s', `main.${t}.prospect_id`)}`)
db.exec(`UPDATE main.raw_prospects SET promoted_to = ${lead.replace('%s', 'main.raw_prospects.promoted_to')} WHERE promoted_to IS NOT NULL`)
db.exec(`UPDATE main.email_headers SET prospect_id = ${lead.replace('%s', 'main.email_headers.prospect_id')} WHERE prospect_id IS NOT NULL`)
for (const r of all(`SELECT old, new FROM temp.idmap WHERE tbl = 'prospects'`)) pNorm.set(String(r.old), String(r.new))
db.exec('COMMIT')
db.exec('PRAGMA foreign_keys = ON')

// ── schema version 1 + what the go-live needs ──────────────────────────────
db.exec('BEGIN')
const v1 = migrateToV1(db)
db.exec(`
  CREATE TABLE merge_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE merge_map (side TEXT NOT NULL, old_id TEXT NOT NULL, new_id TEXT NOT NULL, PRIMARY KEY (side, old_id));
`)
const snapshotFingerprint = (path: string) => { const d = new DatabaseSync(path, { readOnly: true }); const f = fingerprint(d); d.close(); return JSON.stringify(f) }
const meta = db.prepare(`INSERT INTO merge_meta (key, value) VALUES (?, ?)`)
meta.run('fingerprint:mac', snapshotFingerprint(MAC))
meta.run('fingerprint:hub', snapshotFingerprint(HUB))
meta.run('merged_at', new Date().toISOString())
const map = db.prepare(`INSERT INTO merge_map (side, old_id, new_id) VALUES (?, ?, ?)`)
for (const id of macIds) map.run('mac', id, pNorm.get(id)!)
for (const [hid, mid] of leadMap) map.run('hub', hid, pNorm.get(mid)!)
db.exec('COMMIT')
const mapRows = all(`SELECT side, old_id, new_id FROM merge_map`)
const oldOn = (side: string, id: string) => mapRows.filter(r => r.side === side && r.new_id === id).map(r => r.old_id).join(', ') || '—'
const firstTopLine = report.length
say('## Every lead, one number (normalized)')
say('| new | company | stage | was on the MacBook | was on the hub |')
say('|---|---|---|---|---|')
for (const p of all(`SELECT id, company, stage FROM prospects ORDER BY id`)) say(`| ${p.id} | ${p.company} | ${p.stage} | ${oldOn('mac', String(p.id))} | ${oldOn('hub', String(p.id))} |`)
say(`\nActivities A0001–${pad('A', Number(one('SELECT COUNT(*) AS n FROM activities')!.n), 4)} and contacts C0001–${pad('C', Number(one('SELECT COUNT(*) AS n FROM contacts')!.n), 4)} are numbered by date. Sections 1–6 below name leads by their numbers from before.\n`)
const top = report.splice(firstTopLine)
say('\n## 7. Schema version 1')
say(`- empty WhatsApp ids → NULL: ${v1.emptyWaIds}; empty Message-IDs → NULL: ${v1.emptyEmailIds}`)
say(`- rows pointing at a missing lead, cleared: ${Object.entries(v1.danglingCleared).map(([t, k]) => `${t} ${k}`).join(', ') || 'none'}`)
say('- WhatsApp id and Message-ID now UNIQUE; raw_prospects / email_headers → SET NULL, scheduled_sends / auto_respond_state → CASCADE')

// ── checks ─────────────────────────────────────────────────────────────────
const integrity = (db.prepare('PRAGMA integrity_check').all() as Row[]).map(r => r.integrity_check).join('; ')
const fk = db.prepare('PRAGMA foreign_key_check').all() as Row[]
const count = (t: string) => one(`SELECT COUNT(*) AS n FROM ${t}`)!.n
const head = [
  `# CRM merge — dry run (${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC)`,
  '',
  `Written: \`${OUT.replace(process.cwd() + '/', '')}\` — a new file. Neither live crm.db was opened for writing.`,
  '',
  `| | MacBook snapshot | hub snapshot | merged |`,
  `|---|---|---|---|`,
  ...['prospects', 'activities', 'contacts', 'raw_prospects', 'suggestions', 'email_headers'].map(t => {
    const s = (path: string) => { const d = new DatabaseSync(path, { readOnly: true }); const n = (d.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as Row).n; d.close(); return n }
    return `| ${t} | ${s(MAC)} | ${s(HUB)} | ${count(t)} |`
  }),
  '',
  `integrity_check: **${integrity}** · foreign_key_check: **${fk.length} broken** · schema version **${one('PRAGMA user_version')!.user_version}**`,
  '',
  'Not merged on purpose: `scheduled_sends`, `auto_respond_state` (each machine keeps its own) and `events_seen` (reset at go-live).',
  '',
]
db.close()
writeFileSync(REPORT, [...head, ...top, ...report].join('\n') + '\n')
console.log(readFileSync(REPORT, 'utf8'))
