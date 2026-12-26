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
    // C9999 lies in the hub's range since Step 2.2, so this runs as the hub.
    process.env.OSKAR_NODE_ID = 'hub'
    try {
      const c = await store.addContact({ prospect_id: 'P008', name: 'New' })
      expect(c.id).toBe('C10000')
    } finally { process.env.OSKAR_NODE_ID = 'test-node' }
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

  it('Step 2.5 — the next WhatsApp In that lands files the parked ones (no timer)', async () => {
    const db = boot.getDb()
    db.prepare(`INSERT INTO prospects (id, company, phone, created_at) VALUES ('P001', 'Praxis', '0791234567', '2026')`).run()
    const wa = await import('./wa-inbound-dispatch')
    db.exec(`CREATE TRIGGER refuse_wa BEFORE INSERT ON activities BEGIN SELECT RAISE(ABORT, 'disk full'); END`)
    await wa.dispatchInboundToCrm({ phone: '41791234567', body: 'first', wa_message_id: 'WIN-A', timestamp: '2026-11-22T10:00:00Z' })
    await wa.dispatchInboundToCrm({ phone: '41791234567', body: 'second', wa_message_id: 'WIN-B', timestamp: '2026-11-22T10:01:00Z' })
    db.exec('DROP TRIGGER refuse_wa')
    expect(store.readActivities('P001')).toHaveLength(0)
    await wa.dispatchInboundToCrm({ phone: '41791234567', body: 'third', wa_message_id: 'WIN-C', timestamp: '2026-11-22T10:02:00Z' })
    expect(store.readActivities('P001').map(x => x.notes).sort()).toEqual(['first', 'second', 'third'])
    const { readFileSync } = await import('fs')
    expect(readFileSync(join(ROOT, 'public', '_whatsapp', 'unmatched.jsonl'), 'utf8')).not.toContain('parked_for')
    await wa.dispatchInboundToCrm({ phone: '41791234567', body: 'third', wa_message_id: 'WIN-C', timestamp: '2026-11-22T10:02:00Z' })
    expect(store.readActivities('P001')).toHaveLength(3)                     // a replayed message stays one
  })
})

describe('a WhatsApp message that could not be decrypted at first (nightly audit, 11 Dec 2026)', () => {
  beforeEach(wipe)
  const stub = (id: string) => ({ key: { id, remoteJid: '41791234567@s.whatsapp.net', fromMe: false }, messageStubType: 2, messageStubParameters: ['decryptPreKey failed: unknown prekey'], messageTimestamp: 1796922957 })
  const real = (id: string, text: string) => ({ key: { id, remoteJid: '41791234567@s.whatsapp.net', fromMe: false }, message: { conversation: text }, messageTimestamp: 1796922957 })

  it('the retry with the real content replaces the placeholder, on a lead and in the unmatched buffer', async () => {
    const routing = await import('./wa-routing.mjs')
    const wa = await import('./wa-inbound-dispatch')
    const { readFileSync } = await import('fs')
    const buf = join(ROOT, 'public', '_whatsapp', 'unmatched.jsonl')
    const dedup = new Set<string>()
    const send = (m: unknown) => routing.dispatchInboundMessage(m, { dedup, dispatcher: wa.dispatchInboundToCrm })

    // no lead yet: the placeholder is stashed once, then the real message takes its place
    expect((await send(stub('RETRY-1'))).outcome).toBe('unmatched')
    expect((await send(stub('RETRY-1'))).outcome).toBe('deduped')
    expect(readFileSync(buf, 'utf8')).toContain(routing.UNDECRYPTED_PLACEHOLDER)
    expect((await send(real('RETRY-1', 'Hallo, geht Dienstag?'))).outcome).toBe('unmatched')
    const lines = readFileSync(buf, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))
    expect(lines.map(l => l.body)).toEqual(['Hallo, geht Dienstag?'])
    expect((await send(real('RETRY-1', 'Hallo, geht Dienstag?'))).outcome).toBe('deduped')

    // on a lead: one row, and it carries the real text
    boot.getDb().prepare(`INSERT INTO prospects (id, company, phone, created_at) VALUES ('P001', 'Praxis', '0791234567', '2026')`).run()
    expect((await send(stub('RETRY-2'))).outcome).toBe('matched')
    expect(store.readActivities('P001').filter(a => a.type === 'WhatsApp In').map(a => a.notes)).toEqual([routing.UNDECRYPTED_PLACEHOLDER])
    expect((await send(real('RETRY-2', 'Ja, 14 Uhr.'))).outcome).toBe('matched')
    expect(store.readActivities('P001').filter(a => a.type === 'WhatsApp In').map(a => a.notes)).toEqual(['Ja, 14 Uhr.'])
  })
})

describe('a WhatsApp message the sender edited (nightly audit, 26 Dec 2026)', () => {
  beforeEach(wipe)
  const env = (id: string, phone: string, message: unknown) => ({ key: { id, remoteJid: `${phone}@s.whatsapp.net`, fromMe: false }, message, messageTimestamp: 1798142462 })

  it('the encrypted envelope of the edit makes no row; the decrypted text replaces the message, on a lead and in the unmatched buffer', async () => {
    const routing = await import('./wa-routing.mjs')
    const wa = await import('./wa-inbound-dispatch')
    const { readFileSync } = await import('fs')
    boot.getDb().prepare(`INSERT INTO prospects (id, company, phone, created_at) VALUES ('P001', 'Praxis', '0791234567', '2026')`).run()
    const send = (m: unknown) => routing.dispatchInboundMessage(m, { dedup: new Set<string>(), dispatcher: wa.dispatchInboundToCrm })

    expect((await send(env('MSG-1', '41791234567', { conversation: 'Dienstag um 14' }))).outcome).toBe('matched')
    expect((await send(env('EDIT-1', '41791234567', { messageContextInfo: {}, secretEncryptedMessage: { targetMessageKey: { id: 'MSG-1' }, secretEncType: 'MESSAGE_EDIT' } }))).outcome).toBe('skipped')
    expect(await wa.applyMessageEdit('MSG-1', routing.textFromMessage({ message: { extendedTextMessage: { text: 'Dienstag um 15' } } }))).toBe('row')
    expect(store.readActivities('P001').map(a => a.notes)).toEqual(['Dienstag um 15'])

    expect((await send(env('MSG-2', '41790000000', { conversation: 'Guten Tag' }))).outcome).toBe('unmatched')
    expect(await wa.applyMessageEdit('MSG-2', 'Guten Abend')).toBe('unmatched')
    const lines = readFileSync(join(ROOT, 'public', '_whatsapp', 'unmatched.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))
    expect(lines.filter(l => l.wa_message_id === 'MSG-2').map(l => l.body)).toEqual(['Guten Abend'])
    expect(await wa.applyMessageEdit('NOT-THERE', 'x')).toBe(null)
  })
})

describe('WhatsApp envelopes that are not a message of their own (nightly audit, 18 Dec 2026)', () => {
  beforeEach(wipe)
  const env = (id: string, message: unknown) => ({ key: { id, remoteJid: '41791234567@s.whatsapp.net', fromMe: false }, message, messageTimestamp: 1797526583 })

  it('HD copies, album headers, deletions and withdrawn reactions make no row; a reaction and a shop template are read', async () => {
    const routing = await import('./wa-routing.mjs')
    const wa = await import('./wa-inbound-dispatch')
    boot.getDb().prepare(`INSERT INTO prospects (id, company, phone, created_at) VALUES ('P001', 'Praxis', '0791234567', '2026')`).run()
    const send = (m: unknown) => routing.dispatchInboundMessage(m, { dedup: new Set<string>(), dispatcher: wa.dispatchInboundToCrm })

    expect((await send(env('HD-1', { associatedChildMessage: { message: { imageMessage: { mimetype: 'image/jpeg' } } } }))).outcome).toBe('skipped')
    expect((await send(env('ALB-1', { albumMessage: { expectedImageCount: 12 } }))).outcome).toBe('skipped')
    expect((await send(env('DEL-1', { protocolMessage: { type: 0, key: { id: 'X' } } }))).outcome).toBe('skipped')
    expect((await send(env('DEL-2', { protocolMessage: { type: 'REVOKE', key: { id: 'X' } } }))).outcome).toBe('skipped')
    expect((await send(env('REA-0', { reactionMessage: { text: '', key: { id: 'X' } } }))).outcome).toBe('skipped')
    expect(store.readActivities('P001')).toHaveLength(0)

    expect((await send(env('REA-1', { reactionMessage: { text: '👍', key: { id: 'X' } } }))).outcome).toBe('matched')
    expect((await send(env('TPL-1', { templateMessage: { hydratedTemplate: { hydratedContentText: 'Neue Styles', imageMessage: { mimetype: 'image/jpeg' } } } }))).outcome).toBe('matched')
    expect((await send(env('TXT-1', { conversation: 'Hallo' }))).outcome).toBe('matched')
    expect(store.readActivities('P001').map(a => a.notes).sort()).toEqual(['Hallo', 'Neue Styles', '👍 [Reaktion]'])
    expect(routing.mediaInfoFromMessage(env('TPL-2', { templateMessage: { hydratedTemplate: { imageMessage: { mimetype: 'image/jpeg' } } } }))?.kind).toBe('image')
  })
})

describe('Step 1.7 — the store under real SQLite conditions', () => {
  beforeEach(wipe)

  it('updating a lead keeps its activities, contacts and draft (in place, never delete + insert)', async () => {
    const p = await store.createProspect(id => prospectRow(id))
    await store.appendActivity({ prospect_id: p.id, type: 'Note', notes: 'keep me' })
    await store.addContact({ prospect_id: p.id, name: 'Anna' })
    await store.upsertSuggestion({ prospect_id: p.id, channel: 'email', body: 'draft' })
    const rowid = (id: string) => (boot.getDb().prepare('SELECT rowid AS r FROM prospects WHERE id = ?').get(id) as { r: number }).r
    const before = rowid(p.id)
    await store.updateProspect(p.id, { stage: 'Closing', notes: 'moved' })
    expect(rowid(p.id)).toBe(before)
    expect(store.readActivities(p.id)).toHaveLength(1)
    expect(store.readContacts(p.id)).toHaveLength(1)
    expect(store.readSuggestion(p.id, 'email')?.body).toBe('draft')
  })

  it('re-ingesting a pool row by its stable id updates it in place', async () => {
    await store.ingestRawProspect({ id: 'R-seed-001', source: 'seed', name: 'First' })
    const rowid = () => (boot.getDb().prepare(`SELECT rowid AS r FROM raw_prospects WHERE id = 'R-seed-001'`).get() as { r: number }).r
    const before = rowid()
    await store.ingestRawProspect({ id: 'R-seed-001', source: 'seed', name: 'Second' })
    expect(rowid()).toBe(before)
    expect(store.readRawProspect('R-seed-001')?.name).toBe('Second')
  })

  it('.immediate() takes the write lock at BEGIN; a deferred read does not', async () => {
    const Database = (await import('./sqlite')).default
    const path = join(ROOT, 'db', 'crm.db')
    const a = new Database(path)
    const b = new Database(path)
    b.pragma('busy_timeout = 0')
    try {
      a.exec('BEGIN IMMEDIATE')
      // b can still read (WAL), but cannot even BEGIN a write transaction.
      expect(b.transaction(() => (b.prepare('SELECT COUNT(*) AS n FROM prospects').get() as { n: number }).n)()).toBe(0)
      expect(() => b.transaction(() => 1).immediate()).toThrow(/locked|busy/i)
      a.exec('ROLLBACK')
      expect(b.transaction(() => 1).immediate()).toBe(1)
    } finally { a.close(); b.close() }
  })

  it('busy_timeout: a write waits for another process holding the lock, then succeeds', async () => {
    seedProspect('P001')
    const { spawn } = await import('child_process')
    const { existsSync } = await import('fs')
    const path = join(ROOT, 'db', 'crm.db')
    const marker = join(ROOT, 'holder-has-lock')
    // A second PROCESS takes the write lock, says so through a file (written
    // synchronously — a pipe write on macOS is not), holds the lock ~800 ms,
    // writes a row, commits.
    const holder = spawn(process.execPath, ['-e', `
      const { DatabaseSync } = require('node:sqlite')
      const db = new DatabaseSync(${JSON.stringify(path)})
      db.exec('PRAGMA busy_timeout = 5000'); db.exec('BEGIN IMMEDIATE')
      require('fs').writeFileSync(${JSON.stringify(marker)}, '1')
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 800)
      db.exec("INSERT INTO activities (id, prospect_id, timestamp, type) VALUES ('A7000', 'P001', '2026', 'Note')")
      db.exec('COMMIT'); db.close()
    `])
    const closed = new Promise(r => holder.on('close', r))
    for (let i = 0; i < 300 && !existsSync(marker); i++) await new Promise(r => setTimeout(r, 10))
    expect(existsSync(marker)).toBe(true)
    const t0 = Date.now()
    const mine = await store.appendActivity({ prospect_id: 'P001', type: 'Note', notes: 'waited' })
    const waited = Date.now() - t0
    await closed
    expect(waited).toBeGreaterThan(300)          // it really waited for the lock…
    expect(mine.id).toBe('A7001')                // …and read the other process's row inside its own transaction
    expect(store.readActivities('P001').map(x => x.id).sort()).toEqual(['A7000', 'A7001'])
  }, 15_000)

  it('numbers: 50 writes at once never collide; a deleted middle number is never handed out again', async () => {
    seedProspect('P001')
    const made = await Promise.all(Array.from({ length: 50 }, (_, i) =>
      store.appendActivity({ prospect_id: 'P001', type: 'Note', notes: String(i) })))
    expect(new Set(made.map(a => a.id)).size).toBe(50)
    expect(store.readActivities('P001')).toHaveLength(50)

    const leads = []
    for (let i = 0; i < 3; i++) leads.push(await store.createProspect(id => prospectRow(id)))
    expect(leads.map(l => l.id)).toEqual(['P002', 'P003', 'P004'])
    await store.removeProspect('P003')
    expect((await store.createProspect(id => prospectRow(id))).id).toBe('P005')
  })
})

describe('Step 2.2 — one number range per machine', () => {
  beforeEach(wipe)
  const asNode = async <T>(node: string, fn: () => Promise<T>): Promise<T> => {
    const before = process.env.OSKAR_NODE_ID
    process.env.OSKAR_NODE_ID = node
    try { return await fn() } finally { process.env.OSKAR_NODE_ID = before }
  }

  it('the hub numbers from P500 / A50000 / C5000 / R50000, whatever the MacBook holds', async () => {
    seedProspect('P040')
    seedActivity('A19214', 'P040')
    const p = await asNode('hub', () => store.createProspect(id => prospectRow(id)))
    const a = await asNode('hub', () => store.appendActivity({ prospect_id: p.id, type: 'Note' }))
    const c = await asNode('hub', () => store.addContact({ prospect_id: p.id, name: 'X' }))
    const r = await asNode('hub', () => store.ingestRawProspect({ source: 't' }))
    expect([p.id, a.id, c.id, r.id]).toEqual(['P500', 'A50000', 'C5000', 'R50000'])
    expect((await asNode('hub', () => store.createProspect(id => prospectRow(id)))).id).toBe('P501')
  })

  it('the MacBook ignores the hub range: after merged hub rows it still counts on from its own highest', async () => {
    seedProspect('P040')
    seedProspect('P500')                       // a hub lead, merged in
    seedActivity('A50012', 'P500')             // a hub activity, merged in
    seedActivity('A0041', 'P040')
    const p = await asNode('ralph-mac', () => store.createProspect(id => prospectRow(id)))
    const a = await asNode('ralph-mac', () => store.appendActivity({ prospect_id: 'P040', type: 'Note' }))
    expect([p.id, a.id]).toEqual(['P041', 'A0042'])
  })

  it('a machine whose range is used up says so instead of taking a number from the other range', async () => {
    seedProspect('P499')
    await expect(asNode('ralph-mac', () => store.createProspect(id => prospectRow(id)))).rejects.toThrow(/used up/)
  })
})
