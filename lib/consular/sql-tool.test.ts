// Tests for WP-110 — the Consular SQL tool. Seatbelts + read/write routing.
// Hermetic: getDb + crm-store writers are mocked, so no real DB is touched.
// Step 1.6 (2026-11-22): prospects writes go through createProspect /
// updateProspect (the whole-table writeSheet is gone); the write perimeter is
// exactly prospects, activities, contacts.

import { describe, it, expect, vi, beforeEach } from 'vitest'

const prepareMock = vi.fn()
vi.mock('../crm-boot', () => ({ getDb: () => ({ prepare: prepareMock }) }))

type Row = Record<string, unknown>
const updateProspect = vi.fn(async (id: string, _patch: Row): Promise<Row | null> => (id === 'P1' ? { id: 'P1' } : null))
const createProspect = vi.fn(async (build: (id: string) => Row): Promise<Row> => build('P041'))
const appendActivity = vi.fn(async (_input: Row) => ({ id: 'A1' }))
const updateActivity = vi.fn(async (_id: string, _patch: Row) => ({ id: 'A1' }))
const removeProspect = vi.fn(async (_id: string) => ({ prospect: { id: 'P1' } }))
const addContact = vi.fn(async (_input: Row) => ({ id: 'C1' }))
const updateContactField = vi.fn(async (_id: string, _col: string, _val: unknown) => ({ id: 'C1' }))
vi.mock('../crm-store', () => ({
  updateProspect: (id: string, patch: Row) => updateProspect(id, patch),
  createProspect: (build: (id: string) => Row) => createProspect(build),
  appendActivity: (input: Row) => appendActivity(input),
  updateActivity: (id: string, patch: Row) => updateActivity(id, patch),
  removeProspect: (id: string) => removeProspect(id),
  addContact: (input: Row) => addContact(input),
  updateContactField: (id: string, col: string, val: unknown) => updateContactField(id, col, val),
}))

/** Every crm-store writer the SQL tool could reach. */
const anyWrite = () =>
  updateProspect.mock.calls.length + createProspect.mock.calls.length + appendActivity.mock.calls.length +
  updateActivity.mock.calls.length + removeProspect.mock.calls.length + addContact.mock.calls.length +
  updateContactField.mock.calls.length

const { consularSql } = await import('./sql-tool')

beforeEach(() => {
  vi.clearAllMocks()
})

describe('seatbelts (rejected before any DB/write call)', () => {
  it('rejects an empty statement', async () => {
    const r = await consularSql('   ')
    expect(r.kind).toBe('rejected')
  })

  it('rejects multiple statements', async () => {
    const r = await consularSql("SELECT id FROM prospects; DROP TABLE prospects")
    expect(r.kind).toBe('rejected')
    expect(r.statementType).toBe('MULTI')
    expect(anyWrite()).toBe(0)
  })

  it('rejects DDL', async () => {
    for (const sql of ['DROP TABLE prospects', 'ALTER TABLE prospects ADD COLUMN x TEXT', 'CREATE TABLE t (a)', 'PRAGMA table_info(prospects)']) {
      const r = await consularSql(sql)
      expect(r.kind, sql).toBe('rejected')
    }
    expect(prepareMock).not.toHaveBeenCalled()
  })

  it('rejects SELECT *', async () => {
    const r = await consularSql('SELECT * FROM prospects')
    expect(r.kind).toBe('rejected')
    expect(prepareMock).not.toHaveBeenCalled()
  })

  it('rejects UPDATE without WHERE', async () => {
    const r = await consularSql("UPDATE prospects SET stage = 'Closing'")
    expect(r.kind).toBe('rejected')
    expect(anyWrite()).toBe(0)
  })

  it('rejects DELETE without WHERE', async () => {
    const r = await consularSql('DELETE FROM prospects')
    expect(r.kind).toBe('rejected')
    expect(removeProspect).not.toHaveBeenCalled()
  })

  it('rejects non-literal values in a write', async () => {
    const r = await consularSql("UPDATE prospects SET next_action_date = date('now') WHERE id = 'P1'")
    expect(r.kind).toBe('rejected')
    expect(anyWrite()).toBe(0)
  })

  it('rejects an unknown/forbidden prospects column', async () => {
    const r = await consularSql("UPDATE prospects SET soft_deleted = 1 WHERE id = 'P1'")
    expect(r.kind).toBe('rejected')
    expect(anyWrite()).toBe(0)
  })

  it('rejects a WHERE that does not target the primary key', async () => {
    const r = await consularSql("UPDATE prospects SET stage = 'Closing' WHERE stage = 'Incoming'")
    expect(r.kind).toBe('rejected')
    expect(anyWrite()).toBe(0)
  })

  it('rejects writes to a non-whitelisted table', async () => {
    const r = await consularSql("UPDATE events SET x = 1 WHERE id = 'e1'")
    expect(r.kind).toBe('rejected')
  })

  it('rejects every write to email_headers (outside the 3-table perimeter)', async () => {
    for (const sql of [
      "UPDATE email_headers SET hidden = 1 WHERE id = 'INBOX:1:2'",
      "INSERT INTO email_headers (id, folder) VALUES ('x', 'INBOX')",
      "DELETE FROM email_headers WHERE id = 'INBOX:1:2'",
    ]) {
      const r = await consularSql(sql)
      expect(r.kind, sql).toBe('rejected')
    }
    expect(anyWrite()).toBe(0)
  })

  it('the HTTP route answers a rejected email_headers write with 400', async () => {
    const { POST } = await import('../../app/api/admin/crm/consular/sql/route')
    const res = await POST(new Request('http://t/api/admin/crm/consular/sql', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sql: "UPDATE email_headers SET hidden = 1 WHERE id = 'INBOX:1:2'" }),
    }) as never)
    expect(res.status).toBe(400)
    expect(anyWrite()).toBe(0)
  })
})

describe('read path', () => {
  it('runs an explicit-column SELECT and returns rows', async () => {
    prepareMock.mockReturnValue({ reader: true, all: () => [{ id: 'P1', company: 'Acme' }] })
    const r = await consularSql('SELECT id, company FROM prospects WHERE id = \'P1\'')
    expect(r.ok).toBe(true)
    expect(r.kind).toBe('read')
    expect(r.rows).toEqual([{ id: 'P1', company: 'Acme' }])
    expect(r.rowCount).toBe(1)
  })

  it('rejects a non-reader statement that slipped past the keyword check', async () => {
    prepareMock.mockReturnValue({ reader: false, all: () => [] })
    const r = await consularSql('WITH x AS (SELECT 1) UPDATE prospects SET stage = 1')
    // multi-ish / non-reader → rejected, never .all()
    expect(r.kind).toBe('rejected')
  })
})

describe('write path → crm-store writers', () => {
  it('UPDATE prospects routes through updateProspect (never raw exec)', async () => {
    const r = await consularSql("UPDATE prospects SET stage = 'Closing' WHERE id = 'P1'")
    expect(r.ok).toBe(true)
    expect(r.kind).toBe('write')
    expect(r.changes).toBe(1)
    expect(r.affectedIds).toEqual(['P1'])
    expect(updateProspect).toHaveBeenCalledTimes(1)
    expect(updateProspect.mock.calls[0]).toEqual(['P1', { stage: 'Closing' }])
  })

  it('UPDATE matching no lead changes nothing', async () => {
    const r = await consularSql("UPDATE prospects SET stage = 'Closing' WHERE id = 'P999'")
    expect(r.ok).toBe(true)
    expect(r.changes).toBe(0)
  })

  it('INSERT INTO prospects goes through createProspect; the CRM allocates the id', async () => {
    const r = await consularSql("INSERT INTO prospects (company, stage) VALUES ('Neue Praxis', 'Incoming')")
    expect(r.ok).toBe(true)
    expect(r.affectedIds).toEqual(['P041'])
    expect(createProspect).toHaveBeenCalledTimes(1)
  })

  it('INSERT INTO prospects with a chosen id is rejected (it could re-use a deleted lead\'s number)', async () => {
    const r = await consularSql("INSERT INTO prospects (id, company) VALUES ('P018', 'X')")
    expect(r.kind).toBe('rejected')
    expect(anyWrite()).toBe(0)
  })

  it('INSERT INTO activities routes through appendActivity', async () => {
    const r = await consularSql("INSERT INTO activities (prospect_id, type, notes) VALUES ('P1', 'note', 'lore')")
    expect(r.ok).toBe(true)
    expect(r.kind).toBe('write')
    expect(appendActivity).toHaveBeenCalledTimes(1)
    expect(appendActivity.mock.calls[0][0]).toMatchObject({ prospect_id: 'P1', type: 'note', notes: 'lore' })
  })

  it('UPDATE activities only allows its writable fields', async () => {
    const r = await consularSql("UPDATE activities SET notes = 'edited' WHERE id = 'A1'")
    expect(r.ok).toBe(true)
    expect(updateActivity).toHaveBeenCalledWith('A1', { notes: 'edited' })
  })

  it('DELETE prospects routes through removeProspect', async () => {
    const r = await consularSql("DELETE FROM prospects WHERE id = 'P1'")
    expect(r.ok).toBe(true)
    expect(removeProspect).toHaveBeenCalledWith('P1')
  })

  it('does not mistake a "where" inside a string value for the WHERE clause', async () => {
    const r = await consularSql("UPDATE prospects SET notes = 'meet them where they work' WHERE id = 'P1'")
    expect(r.ok).toBe(true)
    expect(r.affectedIds).toEqual(['P1'])
    expect(updateProspect.mock.calls[0]).toEqual(['P1', { notes: 'meet them where they work' }])
  })

  it('escaped quotes inside a string literal survive', async () => {
    const r = await consularSql("UPDATE prospects SET notes = 'it''s fine' WHERE id = 'P1'")
    expect(r.ok).toBe(true)
    expect(updateProspect.mock.calls[0]).toEqual(['P1', { notes: "it's fine" }])
  })
})
