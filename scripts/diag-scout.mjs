import Database from 'better-sqlite3'
const db = new Database('db/crm.db', { readonly: true })
// Sample 5 scouted rows
const rows = db.prepare(`
  SELECT id, website, length(scout_json) AS sj_len,
         substr(scout_json, 1, 80) AS sj_head
  FROM raw_prospects
  WHERE promoted_at IS NULL AND rejected_at IS NULL
    AND scout_json LIKE '%"scanned_at"%'
  ORDER BY id DESC LIMIT 5
`).all()
console.log('Recent scouted rows:')
for (const r of rows) console.log(`  ${r.id} | ${r.website?.slice(0,30) || '—'} | sj_len=${r.sj_len} | ${r.sj_head}`)

// Also check for any UNDOCUMENTED scout_json shapes (e.g. short but not '{}')
const oddities = db.prepare(`
  SELECT id, website, scout_json
  FROM raw_prospects
  WHERE promoted_at IS NULL AND rejected_at IS NULL
    AND website IS NOT NULL AND website != ''
    AND scout_json IS NOT NULL
    AND scout_json != '{}'
    AND scout_json != ''
    AND scout_json NOT LIKE '%"scanned_at"%'
`).all()
console.log(`\nRows with website + non-empty scout_json but NO scanned_at: ${oddities.length}`)
for (const r of oddities.slice(0, 5)) console.log(`  ${r.id} | ${r.website} | ${r.scout_json.slice(0, 100)}`)
