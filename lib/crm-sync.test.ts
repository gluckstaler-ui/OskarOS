// ============================================================================
// lib/crm-sync.test.ts — the repaired event-log replay (Step 2.2, 2026-11-22)
// The log is the two-way sync channel between the MacBook and the hub. This
// machine is 'ralph-mac'; the hub's lines are written by hand into
// db/events/events-hub.jsonl, as a sync would bring them. Real crm-boot
// schema in a temp folder (process.cwd() points there before modules load).
// ============================================================================

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { appendFileSync, mkdtempSync, readdirSync, rmSync, unlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const ROOT = mkdtempSync(join(tmpdir(), 'crm-sync-test-'))
vi.spyOn(process, 'cwd').mockReturnValue(ROOT)
process.env.OSKAR_NODE_ID = 'ralph-mac'

let store: typeof import('./crm-store')
let boot: typeof import('./crm-boot')
let replay: typeof import('./crm-replay')
const EVENTS = join(ROOT, 'db', 'events')
const HUB = join(EVENTS, 'events-hub.jsonl')

beforeAll(async () => {
  boot = await import('./crm-boot')
  store = await import('./crm-store')
  replay = await import('./crm-replay')
})
afterAll(() => {
  try { boot.getDb().close() } catch { /* closed */ }
  globalThis.__crmDb = undefined
  rmSync(ROOT, { recursive: true, force: true })
})
beforeEach(() => {
  const db = boot.getDb()
  db.pragma('foreign_keys = OFF')
  for (const t of ['suggestions', 'contacts', 'activities', 'raw_prospects', 'prospects', 'events_seen']) db.exec(`DELETE FROM ${t}`)
  db.pragma('foreign_keys = ON')
  for (const f of readdirSync(EVENTS)) unlinkSync(join(EVENTS, f))
})

let n = 0
function line(e: Record<string, unknown>): string {
  n++
  return JSON.stringify({
    schema_version: 1, id: `evt_hub_${n}`, ts: '2026-11-22T10:00:00.000Z', lamport: n, node: 'hub',
    actor: 'system', source: 'live', ...e,
  }) + '\n'
}
const hubLead = (id: string, extra: Record<string, unknown> = {}) =>
  line({ entity: 'prospect', entity_id: id, op: 'insert', payload: { company: `Hub ${id}`, created_at: '2026-11-22' }, ...extra })
const lead = (id: string) => store.readSheet().find(p => p.id === id)

describe('replay by line, not by Lamport number', () => {
  it('a Lamport number that reset to a small value no longer hides the line', () => {
    writeFileSync(HUB, hubLead('P500', { lamport: 900 })
      + line({ entity: 'prospect', entity_id: 'P500', op: 'update', field: 'stage', next: 'Closing', lamport: 3, ts: '2026-11-22T11:00:00.000Z' }))
    const r = replay.incrementalReplay(boot.getDb())
    expect(r.appliedEventCount).toBe(2)
    expect(lead('P500')?.stage).toBe('Closing')
  })

  it('applies only new lines, and a half-written last line waits for its newline', () => {
    writeFileSync(HUB, hubLead('P500'))
    expect(replay.incrementalReplay(boot.getDb()).appliedEventCount).toBe(1)
    expect(replay.incrementalReplay(boot.getDb()).appliedEventCount).toBe(0)
    const next = hubLead('P501')
    appendFileSync(HUB, next.slice(0, 20))                   // still being written
    expect(replay.incrementalReplay(boot.getDb()).appliedEventCount).toBe(0)
    appendFileSync(HUB, next.slice(20))
    expect(replay.incrementalReplay(boot.getDb()).appliedEventCount).toBe(1)
    expect(lead('P501')).toBeTruthy()
  })

  it('a replaced file (new log after the merge) is read again from line 1', () => {
    writeFileSync(HUB, hubLead('P500') + hubLead('P501'))
    replay.incrementalReplay(boot.getDb())
    writeFileSync(HUB, hubLead('P502'))                      // fewer lines, new first line
    expect(replay.incrementalReplay(boot.getDb()).appliedEventCount).toBe(1)
    expect(lead('P502')).toBeTruthy()
  })

  it('the baseline counts every existing line as applied; later lines still arrive', () => {
    writeFileSync(HUB, hubLead('P500') + hubLead('P501'))
    replay.baselineLogCursors(boot.getDb())
    expect(replay.incrementalReplay(boot.getDb()).appliedEventCount).toBe(0)
    expect(lead('P500')).toBeUndefined()
    appendFileSync(HUB, hubLead('P502'))
    expect(replay.incrementalReplay(boot.getDb()).appliedEventCount).toBe(1)
  })
})

describe('conflicts between the two machines', () => {
  it('the later change to the same field wins, whichever machine made it', async () => {
    const p = await store.createProspect(id => ({ ...store.readSheet()[0], ...blank(id) }))
    await store.updateProspect(p.id, { stage: 'Demo done' })   // this machine, now
    replay.incrementalReplay(boot.getDb())                       // own lines applied, harmlessly
    writeFileSync(HUB,
      line({ entity: 'prospect', entity_id: p.id, op: 'update', field: 'stage', next: 'Lost', ts: '2026-01-01T00:00:00.000Z' }))
    const older = replay.incrementalReplay(boot.getDb())
    expect(older.olderSkipped).toBe(1)
    expect(lead(p.id)?.stage).toBe('Demo done')
    appendFileSync(HUB,
      line({ entity: 'prospect', entity_id: p.id, op: 'update', field: 'stage', next: 'Closing', ts: '2099-01-01T00:00:00.000Z' }))
    replay.incrementalReplay(boot.getDb())
    expect(lead(p.id)?.stage).toBe('Closing')
  })

  it('a delete wins: the hub\'s activity for a lead deleted here is skipped, not retried forever', async () => {
    const p = await store.createProspect(id => blank(id))
    await store.removeProspect(p.id)
    writeFileSync(HUB, line({ entity: 'activity', entity_id: 'A50001', op: 'insert',
      payload: { prospect_id: p.id, timestamp: '2099-01-01T00:00:00.000Z', type: 'Note', notes: 'late' }, ts: '2099-01-01T00:00:00.000Z' }))
    const r = replay.incrementalReplay(boot.getDb())
    expect(r.refusedSkipped).toBe(1)
    expect(boot.getDb().prepare(`SELECT COUNT(*) AS n FROM activities WHERE id = 'A50001'`).get()).toEqual({ n: 0 })
    expect(replay.incrementalReplay(boot.getDb()).refusedSkipped).toBe(0)
  })

  it('an insert line for a lead that already exists never wipes it or its activities', async () => {
    const p = await store.createProspect(id => blank(id))
    await store.appendActivity({ prospect_id: p.id, type: 'Note', notes: 'keep' })
    writeFileSync(HUB, line({ entity: 'prospect', entity_id: p.id, op: 'insert', payload: { company: 'Overwritten?' } }))
    replay.incrementalReplay(boot.getDb())
    expect(lead(p.id)?.company).toBe(`Co ${p.id}`)
    expect(store.readActivities(p.id)).toHaveLength(1)
  })
})

describe('schema version 1 (Step 2.2)', () => {
  it('a new crm.db starts on version 1: one activity per WhatsApp id', () => {
    const db = boot.getDb()
    expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 1 })
    const idx = db.prepare(`SELECT sql FROM sqlite_master WHERE name = 'idx_activities_wa_message_id'`).get() as { sql: string }
    expect(idx.sql).toMatch(/^CREATE UNIQUE INDEX/)
  })

  it('both machines got the same WhatsApp message: the hub\'s copy is refused, it shows once', async () => {
    const p = await store.createProspect(id => blank(id))
    await store.appendActivity({ prospect_id: p.id, type: 'WhatsApp In', notes: 'Ciao', wa_message_id: 'WA-1' })
    writeFileSync(HUB, line({ entity: 'activity', entity_id: 'A50001', op: 'insert',
      payload: { prospect_id: p.id, timestamp: '2026-11-22T10:00:00.000Z', type: 'WhatsApp In', notes: 'Ciao', wa_message_id: 'WA-1' } }))
    expect(replay.incrementalReplay(boot.getDb()).refusedSkipped).toBe(1)
    expect(store.readActivities(p.id)).toHaveLength(1)
  })

  it('migrateToV1 on an old crm.db: empty ids → NULL, pointers to gone leads cleared, FKs + UNIQUE in place', async () => {
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite')
    const { migrateToV1 } = await import('./crm-schema-v1')
    const d = new DatabaseSync(':memory:')
    d.exec(`PRAGMA foreign_keys = OFF;                                 -- how the old dbs got their orphans
      CREATE TABLE prospects (id TEXT PRIMARY KEY, company TEXT);
      CREATE TABLE activities (id TEXT PRIMARY KEY, prospect_id TEXT NOT NULL REFERENCES prospects(id) ON DELETE CASCADE,
        timestamp TEXT NOT NULL, type TEXT NOT NULL, wa_message_id TEXT, email_message_id TEXT);
      CREATE INDEX idx_activities_wa_message_id ON activities(wa_message_id) WHERE wa_message_id IS NOT NULL;
      CREATE TABLE raw_prospects (id TEXT PRIMARY KEY, source TEXT NOT NULL, scraped_at TEXT NOT NULL, raw_payload TEXT NOT NULL,
        promoted_at TEXT, promoted_to TEXT REFERENCES prospects(id), scout_json TEXT DEFAULT '{}');
      CREATE TABLE email_headers (id TEXT PRIMARY KEY, folder TEXT NOT NULL, uid_validity INTEGER NOT NULL, uid INTEGER NOT NULL,
        date TEXT NOT NULL, bucket TEXT NOT NULL, prospect_id TEXT, hidden INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
      CREATE TABLE scheduled_sends (id INTEGER PRIMARY KEY AUTOINCREMENT, prospect_id TEXT NOT NULL, channel TEXT NOT NULL,
        body TEXT NOT NULL, send_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL);
      CREATE TABLE auto_respond_state (prospect_id TEXT PRIMARY KEY, processed_until TEXT NOT NULL);
      INSERT INTO prospects VALUES ('P001', 'Kept');
      INSERT INTO activities VALUES ('A0001', 'P001', 't', 'Note', '', NULL), ('A0002', 'P001', 't', 'Note', '', NULL);
      INSERT INTO raw_prospects (id, source, scraped_at, raw_payload, promoted_to) VALUES ('R001', 's', 't', '{}', 'P099');
      INSERT INTO email_headers VALUES ('INBOX:1:1', 'INBOX', 1, 1, 'd', 'client', 'P099', 0, 'c');
      INSERT INTO scheduled_sends (prospect_id, channel, body, send_at, created_at) VALUES ('P001', 'email', 'x', 's', 'c'), ('P099', 'email', 'y', 's', 'c');
      INSERT INTO auto_respond_state VALUES ('P099', 't');
      PRAGMA foreign_keys = ON;`)
    d.exec('BEGIN')
    const r = migrateToV1(d)
    d.exec('COMMIT')
    expect(r.emptyWaIds).toBe(2)
    expect(r.danglingCleared).toEqual({ raw_prospects: 1, email_headers: 1, scheduled_sends: 1, auto_respond_state: 1 })
    expect(d.prepare('PRAGMA user_version').get()).toEqual({ user_version: 1 })
    expect(d.prepare(`SELECT COUNT(*) AS n FROM scheduled_sends`).get()).toEqual({ n: 1 })
    d.exec(`DELETE FROM prospects WHERE id = 'P001'`)                 // the lead goes → its send goes with it
    expect(d.prepare(`SELECT COUNT(*) AS n FROM scheduled_sends`).get()).toEqual({ n: 0 })
    expect(() => d.exec(`INSERT INTO prospects VALUES ('P002', 'x');
      INSERT INTO activities VALUES ('A0003', 'P002', 't', 'WA', 'W1', NULL), ('A0004', 'P002', 't', 'WA', 'W1', NULL)`)).toThrow(/UNIQUE/)
    expect(migrateToV1(d)).toEqual({ emptyWaIds: 0, emptyEmailIds: 0, danglingCleared: {} })   // idempotent
  })
})

function blank(id: string): import('./crm-store').Prospect {
  return {
    id, company: `Co ${id}`, contact_name: '', phone: '', email: '', website: '',
    address_strasse: '', address_plz: '', address_ort: '', uid_number: '',
    intel_json: '{}', stage: 'Incoming', status: 'To do', amount_chf: 0,
    confidence_pct: 0, next_action_date: '', next_action_label: '', tags: '',
    starred: false, owner: 'Filippo', notes: '', created_at: '2026-11-22T00:00:00.000Z',
    standby_plan: '', lost_reason: '', sub_stage: '', auto_respond: false, auto_respond_goals: '',
  }
}
