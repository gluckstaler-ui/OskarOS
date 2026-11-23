// ============================================================================
// Step 2.3: the sync applies the other machine's log inside the running
// server (no restart), and the SYNC panel compares the two DATABASES.
// ============================================================================

import { afterAll, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const ROOT = mkdtempSync(join(tmpdir(), 'sync-apply-test-'))
vi.spyOn(process, 'cwd').mockReturnValue(ROOT)
process.env.OSKAR_NODE_ID = 'ralph-mac'
afterAll(() => { globalThis.__crmDb?.close(); globalThis.__crmDb = undefined; rmSync(ROOT, { recursive: true, force: true }) })

const post = (target = 'crm') => new Request(`http://t/api/admin/sync/apply?target=${target}`, { method: 'POST' })
const hubLine = (id: string, n: number) => JSON.stringify({
  schema_version: 1, id: `evt_hub_${n}`, ts: '2026-11-23T09:00:00.000Z', lamport: n, node: 'hub', actor: 'system', source: 'live',
  entity: 'prospect', entity_id: id, op: 'insert', payload: { company: `Hub lead ${id}`, created_at: '2026-11-23' },
}) + '\n'

describe('POST /api/admin/sync/apply', () => {
  it('applies the hub\'s new lines once; a second call applies nothing', async () => {
    const { POST } = await import('./route')
    const { getDb } = await import('@/lib/crm-boot')
    getDb()
    writeFileSync(join(ROOT, 'db', 'events', 'events-hub.jsonl'), hubLine('P500', 1) + hubLine('P501', 2))
    const first = await (await POST(post() as never)).json()
    expect(first).toMatchObject({ ok: true, node: 'ralph-mac', applied: 2, refusedSkipped: 0 })
    expect((await (await POST(post() as never)).json()).applied).toBe(0)
    expect(getDb().prepare(`SELECT company FROM prospects WHERE id = 'P501'`).get()).toEqual({ company: 'Hub lead P501' })
  })

  it('refuses any other target', async () => {
    const { POST } = await import('./route')
    expect((await POST(post('session') as never)).status).toBe(400)
  })
})

describe('diffCrm compares the databases', () => {
  const state = (tables: Record<string, string>, logLines: Record<string, number>, node: string) =>
    ({ kind: 'crm' as const, node, schemaVersion: 1, tables, logLines, screenshots: 0 })

  it('same rows on both → in sync', async () => {
    const { diffCrm } = await import('@/lib/sync/state')
    const t = { prospects: '19:aa', activities: '2268:bb' }
    expect(diffCrm(state(t, { 'ralph-mac': 4, hub: 2 }, 'ralph-mac'), state(t, { 'ralph-mac': 4, hub: 2 }, 'hub')).inSync).toBe(true)
  })

  it('names what differs and which side has changes to bring', async () => {
    const { diffCrm } = await import('@/lib/sync/state')
    const d = diffCrm(
      state({ prospects: '19:aa', activities: '2268:bb' }, { 'ralph-mac': 6, hub: 2 }, 'ralph-mac'),
      state({ prospects: '19:aa', activities: '2270:cc' }, { 'ralph-mac': 4, hub: 5 }, 'hub'))
    expect(d.inSync).toBe(false)
    expect(d.sentence).toBe('Activities: 2,268 here, 2,270 on the hub; 3 change(s) on the hub to bring here; 2 change(s) here to bring to the hub')
    expect(d.direction).toBe('both')
  })

  it('a hub still on the old code says so', async () => {
    const { diffCrm } = await import('@/lib/sync/state')
    const old = { kind: 'crm', perNode: { unknown: 5 }, total: 9, screenshots: 0 } as never
    expect(diffCrm(state({}, {}, 'ralph-mac'), old).sentence).toMatch(/deploy main/)
  })
})
