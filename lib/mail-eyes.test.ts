// ============================================================================
// lib/mail-eyes.test.ts — the mail cursor (Refactor Part 1, Step 1.5)
// The .eml filename IS the sweep cursor. It may only appear once the activity
// row is committed; when filing throws, nothing that looks like an .eml stays.
// Real crm.db in a temp folder (process.cwd() points there before the modules
// load); only appendActivity is swapped, to make filing fail on demand.
// ============================================================================

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const ROOT = mkdtempSync(join(tmpdir(), 'mail-eyes-test-'))
vi.spyOn(process, 'cwd').mockReturnValue(ROOT)
process.env.OSKAR_NODE_ID = 'test-node'

const fileFails = { on: false }
vi.mock('./crm-store', async (importOriginal) => {
  const real = await importOriginal<typeof import('./crm-store')>()
  return {
    ...real,
    appendActivity: async (input: Parameters<typeof real.appendActivity>[0]) => {
      if (fileFails.on) throw new Error('disk full')
      return real.appendActivity(input)
    },
  }
})

let mail: typeof import('./mail-eyes')
let boot: typeof import('./crm-boot')

beforeAll(async () => {
  boot = await import('./crm-boot')
  mail = await import('./mail-eyes')
  boot.getDb().prepare(`INSERT INTO prospects (id, company, email, created_at) VALUES ('P001', 'Praxis Test', 'kunde@example.ch', '2026')`).run()
})

afterAll(() => {
  try { boot.getDb().close() } catch { /* closed */ }
  globalThis.__crmDb = undefined
  rmSync(ROOT, { recursive: true, force: true })
})

beforeEach(() => { fileFails.on = false })

function rawMail(uid: number): Buffer {
  return Buffer.from([
    'From: Kunde <kunde@example.ch>',
    'To: filippo@example.ch',
    `Subject: Anfrage ${uid}`,
    `Message-ID: <m${uid}@example.ch>`,
    'Date: Sun, 22 Nov 2026 10:00:00 +0100',
    '',
    'Guten Tag, eine Frage.',
    '',
  ].join('\r\n'))
}

const emlDir = () => join(ROOT, 'media', 'praxis-test', 'eml')
const files = () => (existsSync(emlDir()) ? readdirSync(emlDir()) : [])

describe('mail-eyes cursor', () => {
  it('a filed mail leaves INBOX-1-<uid>.eml and no .tmp', async () => {
    const res = await mail.processFetchedMessage('INBOX', 41, 1, rawMail(41))
    expect(res.filed).toBe(true)
    expect(files()).toContain('INBOX-1-41.eml')
    expect(files().filter(f => f.endsWith('.tmp'))).toEqual([])
  })

  it('when filing throws, neither the .eml nor its .tmp is left (the mail is fetched again)', async () => {
    fileFails.on = true
    await expect(mail.processFetchedMessage('INBOX', 42, 1, rawMail(42))).rejects.toThrow('disk full')
    expect(files().some(f => f.startsWith('INBOX-1-42'))).toBe(false)
    // …and the retry, once filing works again, files it.
    fileFails.on = false
    const res = await mail.processFetchedMessage('INBOX', 42, 1, rawMail(42))
    expect(res.filed).toBe(true)
    expect(files()).toContain('INBOX-1-42.eml')
  })
})
