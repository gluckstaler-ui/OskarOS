// ============================================================================
// lib/crm-store.test.ts — the CRM store against a real crm.db
// Refactor Part 1 (2026-11-22). The store runs unmocked: crm-boot.ts builds
// its own schema in a temp folder (process.cwd() points there before the
// modules load), so these tests see exactly the tables production sees.
// ============================================================================

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const ROOT = mkdtempSync(join(tmpdir(), 'crm-store-test-'))
vi.spyOn(process, 'cwd').mockReturnValue(ROOT)
process.env.OSKAR_NODE_ID = 'test-node'

type Store = typeof import('./crm-store')
type Boot = typeof import('./crm-boot')
let store: Store
let boot: Boot

beforeAll(async () => {
  boot = await import('./crm-boot')
  store = await import('./crm-store')
})

afterAll(() => {
  try { boot.getDb().close() } catch { /* already closed */ }
  globalThis.__crmDb = undefined
  rmSync(ROOT, { recursive: true, force: true })
})

/** Empty every CRM table between tests (children first). */
function wipe(): void {
  const db = boot.getDb()
  db.pragma('foreign_keys = OFF')
  for (const t of ['suggestions', 'contacts', 'activities', 'raw_prospects', 'prospects']) {
    db.exec(`DELETE FROM ${t}`)
  }
  db.pragma('foreign_keys = ON')
}

function prospectRow(id: string): import('./crm-store').Prospect {
  return {
    id, company: `Co ${id}`, contact_name: '', phone: '', email: '', website: '',
    address_strasse: '', address_plz: '', address_ort: '', uid_number: '',
    intel_json: '{}', stage: 'Incoming', status: 'To do', amount_chf: 0,
    confidence_pct: 0, next_action_date: '', next_action_label: '', tags: '',
    starred: false, owner: 'Filippo', notes: '', created_at: '2026-11-22T00:00:00.000Z',
    standby_plan: '', lost_reason: '', sub_stage: '', auto_respond: false, auto_respond_goals: '',
  }
}

/** Insert a prospect straight into SQLite (test fixture, no event). */
function seedProspect(id: string): void {
  boot.getDb().prepare(`INSERT INTO prospects (id, company, created_at) VALUES (?, ?, ?)`)
    .run(id, `Co ${id}`, '2026-11-22T00:00:00.000Z')
}

function seedActivity(id: string, prospectId: string): void {
  boot.getDb().prepare(`
    INSERT INTO activities (id, prospect_id, timestamp, type) VALUES (?, ?, ?, 'Note')
  `).run(id, prospectId, '2026-11-22T00:00:00.000Z')
}

describe('Step 1.1 — numeric ids from crm.db', () => {
  beforeEach(wipe)

  it('activities count past A9999: A10000, then A10001', async () => {
    seedProspect('P001')
    seedActivity('A9999', 'P001')
    seedActivity('A-3c4a2371', 'P001')      // legacy hash id: ignored
    const a = await store.appendActivity({ prospect_id: 'P001', type: 'Note', notes: 'one' })
    const b = await store.appendActivity({ prospect_id: 'P001', type: 'Note', notes: 'two' })
    expect(a.id).toBe('A10000')
    expect(b.id).toBe('A10001')
    expect(store.readActivities('P001').map(x => x.id)).toEqual(expect.arrayContaining(['A10000', 'A10001']))
  })

  it('two activities written at the same moment get two ids, both stored', async () => {
    seedProspect('P001')
    seedActivity('A0041', 'P001')
    const [a, b] = await Promise.all([
      store.appendActivity({ prospect_id: 'P001', type: 'Note', notes: 'a' }),
      store.appendActivity({ prospect_id: 'P001', type: 'Note', notes: 'b' }),
    ])
    expect(new Set([a.id, b.id])).toEqual(new Set(['A0042', 'A0043']))
    expect(store.readActivities('P001')).toHaveLength(3)
  })

  it('the same WhatsApp message twice at the same moment is stored once', async () => {
    seedProspect('P001')
    const [a, b] = await Promise.all([
      store.appendActivity({ prospect_id: 'P001', type: 'WhatsApp In', wa_message_id: 'WAMID1' }),
      store.appendActivity({ prospect_id: 'P001', type: 'WhatsApp In', wa_message_id: 'WAMID1' }),
    ])
    expect(a.id).toBe(b.id)
    expect(store.readActivities('P001')).toHaveLength(1)
  })

  it('contacts count past C9999 and skip the seeded "P008:primary" ids', async () => {
    seedProspect('P008')
    const db = boot.getDb()
    db.prepare(`INSERT INTO contacts (id, prospect_id, name, created_at) VALUES ('P008:primary', 'P008', 'Seed', '2026')`).run()
    db.prepare(`INSERT INTO contacts (id, prospect_id, name, created_at) VALUES ('C9999', 'P008', 'Last', '2026')`).run()
    const c = await store.addContact({ prospect_id: 'P008', name: 'New' })
    expect(c.id).toBe('C10000')
  })

  it('14 live leads with max P040 → the next lead is P041, never P015 or P018', async () => {
    for (let n = 27; n <= 40; n++) seedProspect(`P0${n}`)
    expect(store.readSheet()).toHaveLength(14)
    const p = await store.createProspect(id => prospectRow(id))
    expect(p.id).toBe('P041')
    expect(store.readSheet().map(x => x.id)).toContain('P041')
  })

  it('a deleted lead whose rows still point at it keeps its number (P018 orphan)', async () => {
    seedProspect('P017')
    const db = boot.getDb()
    db.pragma('foreign_keys = OFF')
    seedActivity('A0001', 'P018')            // orphan: P018 itself was deleted
    db.pragma('foreign_keys = ON')
    const p = await store.createProspect(id => prospectRow(id))
    expect(p.id).toBe('P019')
  })

  it('pool rows: the next R-number counts promoted and rejected rows too', async () => {
    seedProspect('P001')
    const db = boot.getDb()
    db.prepare(`INSERT INTO raw_prospects (id, source, scraped_at, raw_payload) VALUES ('R005', 's', '2026', '{}')`).run()
    db.prepare(`INSERT INTO raw_prospects (id, source, scraped_at, raw_payload, promoted_at, promoted_to) VALUES ('R009', 's', '2026', '{}', '2026', 'P001')`).run()
    db.prepare(`INSERT INTO raw_prospects (id, source, scraped_at, raw_payload) VALUES ('R-aargau-193', 's', '2026', '{}')`).run()
    const r = await store.ingestRawProspect({ source: 'test', name: 'Pool' })
    expect(r.id).toBe('R010')
    expect(store.readRawProspect('R009')?.promoted_to).toBe('P001')   // untouched
  })
})

describe('Step 1.3 — an emptied Composer box deletes the draft', () => {
  beforeEach(wipe)

  it('DELETE /api/admin/crm/suggestions removes the draft and logs no "verworfen" note', async () => {
    seedProspect('P001')
    await store.upsertSuggestion({ prospect_id: 'P001', channel: 'email', body: 'Hallo', actor: 'filippo' })
    const { DELETE } = await import('../app/api/admin/crm/suggestions/route')
    const call = () => DELETE(new Request('http://t/api/admin/crm/suggestions', {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prospect_id: 'P001', channel: 'email' }),
    }) as never)
    const res = await call()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, deleted: true })
    expect(store.readSuggestion('P001', 'email')).toBeNull()
    expect(store.readActivities('P001')).toHaveLength(0)
    // A second clear finds nothing and writes nothing.
    expect(await (await call()).json()).toEqual({ ok: true, deleted: false })
  })
})

describe('Step 1.5 — scheduled sends stuck in "sending"', () => {
  beforeEach(() => { boot.getDb().exec('DELETE FROM scheduled_sends') })

  it('a row claimed over 5 minutes ago goes to failed (never back to pending); a fresh claim is left alone', async () => {
    const db = boot.getDb()
    const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString()
    const ins = db.prepare(`
      INSERT INTO scheduled_sends (prospect_id, channel, body, send_at, status, created_at, claimed_at)
      VALUES ('P001', 'whatsapp', ?, ?, 'sending', ?, ?)
    `)
    ins.run('stale', ago(30), ago(30), ago(10))
    ins.run('fresh', ago(2), ago(2), ago(1))
    ins.run('legacy-no-claim', ago(30), ago(30), null)
    const { tick } = await import('./scheduled-sends')
    await tick()
    const rows = db.prepare(`SELECT body, status, error FROM scheduled_sends ORDER BY id`).all() as Array<{ body: string; status: string; error: string | null }>
    expect(rows.map(r => [r.body, r.status])).toEqual([
      ['stale', 'failed'], ['fresh', 'sending'], ['legacy-no-claim', 'failed'],
    ])
    expect(rows[0].error).toMatch(/check whether it went out/)
  })
})

describe('Step 1.6 — every writer writes crm.db first and throws when it refuses', () => {
  beforeEach(wipe)

  /** Make every INSERT/UPDATE/DELETE on `table` fail, as a full disk or a lock would. */
  function refuse(table: string): () => void {
    const db = boot.getDb()
    for (const op of ['INSERT', 'UPDATE', 'DELETE']) {
      db.exec(`CREATE TRIGGER refuse_${table}_${op} BEFORE ${op} ON ${table} BEGIN SELECT RAISE(ABORT, 'disk full'); END`)
    }
    return () => { for (const op of ['INSERT', 'UPDATE', 'DELETE']) db.exec(`DROP TRIGGER refuse_${table}_${op}`) }
  }

  it('updateProspect writes only the changed fields and returns the stored row', async () => {
    const p = await store.createProspect(id => prospectRow(id))
    const out = await store.updateProspect(p.id, { stage: 'Closing', company: p.company, ...({ stage_age_days: 9 } as object) })
    expect(out?.stage).toBe('Closing')
    expect(store.readSheet().find(x => x.id === p.id)?.stage).toBe('Closing')
    expect(await store.updateProspect('P999', { stage: 'Closing' })).toBeNull()
  })

  it('a refused write throws instead of answering as if it had been stored', async () => {
    seedProspect('P001')
    const undo = refuse('activities')
    try {
      await expect(store.appendActivity({ prospect_id: 'P001', type: 'Note', notes: 'x' })).rejects.toThrow('disk full')
    } finally { undo() }
    expect(store.readActivities('P001')).toHaveLength(0)

    const undoP = refuse('prospects')
    try {
      await expect(store.updateProspect('P001', { stage: 'Closing' })).rejects.toThrow('disk full')
      await expect(store.createProspect(id => prospectRow(id))).rejects.toThrow('disk full')
    } finally { undoP() }
  })

  it('the pool, activity, contact and delete writers all reach crm.db', async () => {
    seedProspect('P001')
    const r = await store.ingestRawProspect({ source: 't', name: 'Pool' })
    await store.patchRawProspect(r.id, { rejected_at: '2026-11-22', rejected_reason: 'dup' })
    expect(store.readRawProspect(r.id)?.rejected_reason).toBe('dup')

    const a = await store.appendActivity({ prospect_id: 'P001', type: 'WhatsApp Out', wa_message_id: 'W9', notes: 'hi' })
    await store.updateActivity(a.id, { notes: 'edited' })
    await store.updateWaStatusByMessageId('W9', 'read')
    const got = store.readActivities('P001').find(x => x.id === a.id)
    expect([got?.notes, got?.wa_status]).toEqual(['edited', 'read'])

    const c = await store.addContact({ prospect_id: 'P001', name: 'Anna' })
    await store.updateContactField(c.id, 'title', 'Dr.')
    expect(store.readContact(c.id)?.title).toBe('Dr.')
    await store.removeContact(c.id)
    expect(store.readContact(c.id)).toBeNull()

    const gone = await store.removeProspect('P001')
    expect(gone.activitiesRemoved).toBe(1)
    expect(store.readSheet()).toHaveLength(0)
    expect(store.readActivities('P001')).toHaveLength(0)
  })

  it('an activity without a WhatsApp id stores NULL, not an empty string', async () => {
    seedProspect('P001')
    const a = await store.appendActivity({ prospect_id: 'P001', type: 'Note', notes: 'x' })
    const raw = boot.getDb().prepare('SELECT wa_message_id FROM activities WHERE id = ?').get(a.id) as { wa_message_id: unknown }
    expect(raw.wa_message_id).toBeNull()
  })
})

describe('Step 1.6 — inbound WhatsApp that crm.db refuses is parked, not lost', () => {
  beforeEach(wipe)

  it('parks the message in unmatched.jsonl (tmp+rename) and files it later', async () => {
    const db = boot.getDb()
    db.prepare(`INSERT INTO prospects (id, company, phone, created_at) VALUES ('P001', 'Praxis', '0791234567', '2026')`).run()
    const wa = await import('./wa-inbound-dispatch')
    db.exec(`CREATE TRIGGER refuse_wa BEFORE INSERT ON activities BEGIN SELECT RAISE(ABORT, 'disk full'); END`)
    const res = await wa.dispatchInboundToCrm({ phone: '41791234567', body: 'Termin?', wa_message_id: 'WIN-1', timestamp: '2026-11-22T10:00:00Z' })
    db.exec('DROP TRIGGER refuse_wa')
    expect(res).toMatchObject({ matched: true, stashed: true, prospect_id: 'P001' })
    const { readFileSync, existsSync } = await import('fs')
    const buf = join(ROOT, 'public', '_whatsapp', 'unmatched.jsonl')
    expect(readFileSync(buf, 'utf8')).toContain('"wa_message_id":"WIN-1"')
    expect(existsSync(buf + '.tmp')).toBe(false)

    const promoted = await wa.promoteUnmatchedForPhone('0791234567', 'P001')
    expect(promoted.promoted).toBe(1)
    expect(store.readActivities('P001').map(x => x.notes)).toEqual(['Termin?'])
    expect(readFileSync(buf, 'utf8')).not.toContain('WIN-1')
  })
})
