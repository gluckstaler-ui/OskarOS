// WP-MAIN-REFACTOR-001 item 2 (1 Dec 2026): a mail deleted on one machine is deleted on the other too.
// mail-eyes used to hide the activity with a direct UPDATE — the event log never heard of it, so the other
// machine kept showing the mail. Now it goes through crm-store's softDeleteActivity: this test deletes a mail
// in one database, replays that machine's log into a second, fresh one, and finds the activity hidden there.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const ROOT = mkdtempSync(join(tmpdir(), 'mail-delete-sync-'))
vi.spyOn(process, 'cwd').mockReturnValue(ROOT)
process.env.OSKAR_NODE_ID = 'ralph-mac'

let store: typeof import('./crm-store')
let boot: typeof import('./crm-boot')
let replay: typeof import('./crm-replay')
let helpers: typeof import('./test-helpers')

beforeAll(async () => {
  boot = await import('./crm-boot')
  store = await import('./crm-store')
  replay = await import('./crm-replay')
  helpers = await import('./test-helpers')
})
afterAll(() => {
  try { boot.getDb().close() } catch { /* closed */ }
  globalThis.__crmDb = undefined
  rmSync(ROOT, { recursive: true, force: true })
})

describe('a deleted mail reaches the other machine', () => {
  it('soft delete on machine A → replay of A\'s log on machine B → hidden on B', async () => {
    const lead = await store.createProspect((id) => ({
      id, company: 'Mail Co', contact_name: '', phone: '', email: 'a@mail.co', website: '',
      address_strasse: '', address_plz: '', address_ort: '', uid_number: '',
      intel_json: '{}', stage: 'Incoming', status: 'To do', amount_chf: 0,
      confidence_pct: 0, next_action_date: '', next_action_label: '', tags: '',
      starred: false, owner: 'Filippo', notes: '', created_at: '2026-12-01T00:00:00.000Z',
      standby_plan: '', lost_reason: '', sub_stage: '', auto_respond: false, auto_respond_goals: '',
    }))
    const mail = await store.appendActivity({ prospect_id: lead.id, type: 'E-mail In', subject: 'Hallo', notes: 'Hallo Filippo', email_message_id: 'msg-1@mail.co' })

    expect(await store.softDeleteActivity(mail.id)).toBe(true)
    expect(await store.softDeleteActivity(mail.id)).toBe(false) // already hidden: no second line

    const lines = readFileSync(join(ROOT, 'db', 'events', 'events-ralph-mac.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
    expect(lines.filter((e) => e.entity === 'activity' && e.op === 'soft_delete' && e.entity_id === mail.id)).toHaveLength(1)

    const b = helpers.makeMemoryDb()
    replay.applyEventsToDb(b, lines)
    const onB = b.prepare('SELECT soft_deleted FROM activities WHERE id = ?').get(mail.id) as { soft_deleted: number } | undefined
    expect(onB?.soft_deleted).toBe(1)
  })
})
