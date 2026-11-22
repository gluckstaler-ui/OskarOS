// ============================================================================
// Outbound sends: a failed timeline write after the message went out
// (Refactor Part 1, Step 1.5). The route must answer 200 { ok: true,
// recorded: false } — an HTTP 500 there makes the client, or a person, send
// the same message again. Transports are stubbed and count every send; the
// timeline write (appendActivity) throws.
// ============================================================================

import { beforeEach, describe, expect, it, vi } from 'vitest'

const sends = vi.hoisted(() => ({ wa: 0, mail: 0 }))

vi.mock('@/lib/crm-store', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/crm-store')>()
  return {
    ...real,
    readSheet: () => [{ id: 'P001', phone: '079 123 45 67', company: 'Praxis Test' }],
    readSuggestion: () => ({ prospect_id: 'P001', channel: 'email', body: 'draft', subject: null, in_reply_to: null, created_at: '' }),
    deleteSuggestion: async () => { throw new Error('database is locked') },
    appendActivity: async () => { throw new Error('database is locked') },
  }
})
vi.mock('@/lib/wa-runtime', () => ({
  getRuntime: () => ({
    checkWhatsApp: async () => true,
    sendMessage: async () => { sends.wa++; return { ok: true, wa_message_id: 'WAMID-1' } },
  }),
}))
vi.mock('@/lib/crm-boot', () => ({
  getDb: () => ({ prepare: () => ({ get: () => ({ id: 'P001', company: 'Praxis Test' }) }) }),
}))
vi.mock('@/lib/mail-config', () => ({
  readMailConfig: () => ({ configured: true, smtpHost: 'smtp.test', smtpPort: 465, user: 'filippo@test.ch', pass: 'x' }),
}))
vi.mock('nodemailer', () => ({
  default: {
    createTransport: () => ({
      sendMail: async () => { sends.mail++; return { messageId: '<m1@test.ch>' } },
      close: () => {},
    }),
  },
}))
vi.mock('@/lib/consular-bridge-call', () => ({ callConsularBridge: async () => ({ text: '', toolCalls: [] }) }))

function post(url: string, payload: unknown): Request {
  return new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
}

beforeEach(() => { sends.wa = 0; sends.mail = 0 })

describe('sent, but the timeline write failed', () => {
  it('wa-outbound: 200 { ok: true, recorded: false }, one send', async () => {
    const { POST } = await import('./wa-outbound/route')
    const res = await POST(post('http://t/api/admin/crm/activities/wa-outbound', { prospect_id: 'P001', body: 'Hallo' }) as never)
    expect(res.status).toBe(200)
    const data = await res.json()
    expect(data).toMatchObject({ ok: true, recorded: false, wa_message_id: 'WAMID-1' })
    expect(sends.wa).toBe(1)
  })

  it('email-outbound: 200 { ok: true, recorded: false }, one send, even when the draft cannot be consumed', async () => {
    const { POST } = await import('./email-outbound/route')
    const res = await POST(post('http://t/api/admin/crm/activities/email-outbound', {
      prospect_id: 'P001', to: 'kunde@example.ch', subject: 'Offerte', body: 'Guten Tag',
    }) as never)
    expect(res.status).toBe(200)
    const data = await res.json()
    expect(data).toMatchObject({ ok: true, recorded: false, email_message_id: '<m1@test.ch>' })
    expect(sends.mail).toBe(1)
  })
})
