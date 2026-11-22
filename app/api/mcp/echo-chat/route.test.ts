// ============================================================================
// Agent-started turns reach SESSION.md on the server (Refactor Part 1, Step 1.8).
// No browser is involved: the route is called the way the orchestrator's
// send_user_input calls it, against a session folder in a temp directory.
// ============================================================================

import { afterAll, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const ROOT = mkdtempSync(join(tmpdir(), 'echo-chat-test-'))
vi.spyOn(process, 'cwd').mockReturnValue(ROOT)
const published = vi.hoisted(() => [] as unknown[])
vi.mock('@/lib/event-bus', () => ({ publish: (_id: string, e: unknown) => { published.push(e) } }))

const SID = 'test-session'
const md = () => readFileSync(join(ROOT, 'public', SID, 'SESSION.md'), 'utf8')
mkdirSync(join(ROOT, 'public', SID), { recursive: true })
writeFileSync(join(ROOT, 'public', SID, 'SESSION.md'), '# Session\n')

afterAll(() => rmSync(ROOT, { recursive: true, force: true }))

const post = (body: unknown) => new Request('http://t/api/mcp/echo-chat', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})

describe('agent-started turns → SESSION.md, server-side', () => {
  it('with no tab open, the turn is written once (User, then CD) and still published', async () => {
    const { POST } = await import('./route')
    const res = await POST(post({ sessionId: SID, userText: 'Make the hero darker', assistantText: 'Done — hero is #111.' }) as never)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, logged: true })
    const log = md()
    expect(log.match(/#### User \|/g)).toHaveLength(1)
    expect(log.match(/#### CD \|/g)).toHaveLength(1)
    expect(log.indexOf('Make the hero darker')).toBeLessThan(log.indexOf('Done — hero is #111.'))
    expect(published).toHaveLength(1)
  })

  it('20 appends at the same moment all land (no read-then-rewrite losing one)', async () => {
    const { appendToSessionLog } = await import('@/lib/session')
    await Promise.all(Array.from({ length: 20 }, (_, i) => appendToSessionLog(SID, 'CD', `parallel-${i}`)))
    const log = md()
    for (let i = 0; i < 20; i++) expect(log).toContain(`parallel-${i}`)
  })

  it('the page renders echoed turns but no longer writes them (one writer: the route)', () => {
    const page = readFileSync(join(__dirname, '..', '..', '..', 'page.tsx'), 'utf8')
    const start = page.indexOf("case 'mcp_chat_echo': {")
    const block = page.slice(start, page.indexOf("case '", start + 10))
    expect(start).toBeGreaterThan(0)
    expect(block).toContain('setMessages')                // it still renders…
    expect(block).not.toContain('appendToSessionLogAction') // …and writes nothing
  })

  it('a session id that climbs out of public/ is refused', async () => {
    const { POST } = await import('./route')
    const res = await POST(post({ sessionId: '../db', userText: 'x' }) as never)
    expect(res.status).toBe(400)
  })
})
