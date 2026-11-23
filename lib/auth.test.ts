// ============================================================================
// Step 2.4 — one login for Node and the static files, from one password file
// (Ralph 2026-11-23). A temp folder stands in for the machine: its .env.local
// switches the gate on and names the password file; changes to either apply
// on the next request (no restart). Test passwords are made up here; their
// $apr1$ hashes come from `openssl passwd -apr1 -salt Tq8xZr0b <password>`.
// ============================================================================

import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { execFileSync } from 'child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, utimesSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { NextRequest } from 'next/server'

const ROOT = mkdtempSync(join(tmpdir(), 'auth-test-'))
vi.spyOn(process, 'cwd').mockReturnValue(ROOT)
afterAll(() => rmSync(ROOT, { recursive: true, force: true }))

const auth = await import('./auth')
const { gate } = await import('./auth-gate')
const { proxy } = await import('../proxy')

const ENV = join(ROOT, '.env.local')
const PASSWD = join(ROOT, 'passwd')
let tick = 1
const touch = (f: string) => utimesSync(f, new Date(), new Date(Date.now() + tick++ * 1000))   // a new mtime → re-read
function writeEnv(lines: string[]) { writeFileSync(ENV, lines.join('\n') + '\n'); touch(ENV) }
function writePasswd(text: string) { writeFileSync(PASSWD, text); touch(PASSWD) }

const RALPH_PW = 'test-only-pw', FIL_PW = 'x'
const FILE = 'Ralph:$apr1$Tq8xZr0b$TUhV04FX/0iXe57ZTdL3u.\nFil:$apr1$Tq8xZr0b$RLNDxJUvSwoKyamDEsURM1\n'
const SECRET = 'x'.repeat(48)
const SYNC = 's'.repeat(40)
const basic = (name: string, pw: string) => ({ Authorization: `Basic ${Buffer.from(`${name}:${pw}`).toString('base64')}` })
const req = (pathname: string, o: { method?: string; headers?: Record<string, string> } = {}) => ({
  method: o.method ?? 'GET', pathname,
  header: (n: string) => Object.entries(o.headers ?? {}).find(([k]) => k.toLowerCase() === n)?.[1] ?? null,
})

beforeEach(() => {
  writePasswd(FILE)
  writeEnv([`OSKAR_AUTH_SECRET=${SECRET}`, `OSKAR_AUTH_HTPASSWD=${PASSWD}`, `OSKAR_SYNC_TOKEN=${SYNC}`])
})

describe('one password file', () => {
  it('$apr1$ gives what openssl passwd -apr1 gives', () => {
    expect(auth.apr1('test-only-pw', 'Tq8xZr0b')).toBe('$apr1$Tq8xZr0b$TUhV04FX/0iXe57ZTdL3u.')
    expect(auth.apr1('a-much-longer-test-password-over-16', 'Tq8xZr0b')).toBe('$apr1$Tq8xZr0b$Ymg1EcuGbhSD7OW./Ip.C.')
    expect(auth.apr1('x', 'Tq8xZr0b')).toBe('$apr1$Tq8xZr0b$RLNDxJUvSwoKyamDEsURM1')
    expect(auth.apr1('short-salt-test', 'ab')).toBe('$apr1$ab$acjpK4YBnFaYfIWZrEkVc1')
  })

  it('Ralph and Fil sign in with the file\'s passwords; names ignore case; a wrong password does not pass', () => {
    expect(auth.checkLogin('ralph', RALPH_PW)).toBe('ralph')
    expect(auth.checkLogin('Fil', FIL_PW)).toBe('fil')
    expect(auth.checkLogin('ralph', FIL_PW)).toBeNull()
    expect(auth.checkLogin('nobody', RALPH_PW)).toBeNull()
    expect(auth.checkBasic(basic('Ralph', RALPH_PW).Authorization)).toBe('ralph')
    expect(auth.checkBasic(basic('Ralph', 'nope').Authorization)).toBeNull()
    expect(auth.checkBasic('Bearer abc')).toBeNull()
  })

  it('a change to the file applies on the next request', () => {
    writePasswd('Ralph:$apr1$Tq8xZr0b$TUhV04FX/0iXe57ZTdL3u.\n')
    expect(auth.checkLogin('fil', FIL_PW)).toBeNull()
    expect(auth.checkLogin('ralph', RALPH_PW)).toBe('ralph')
  })

  it('never locked out: no secret, or no users in the file → the gate is off', () => {
    writeEnv([`OSKAR_AUTH_HTPASSWD=${PASSWD}`])
    expect(auth.authEnabled()).toBe(false)
    expect(gate(req('/api/admin/crm/prospects'))).toEqual({ pass: true, why: 'gate off' })
    writeEnv([`OSKAR_AUTH_SECRET=${SECRET}`, `OSKAR_AUTH_HTPASSWD=${join(ROOT, 'missing')}`])
    expect(auth.authEnabled()).toBe(false)
    writeEnv([`OSKAR_AUTH_SECRET=${SECRET}`])
    expect(auth.authEnabled()).toBe(false)
  })
})

describe('what needs the login', () => {
  it('awesome-ux.ch itself stays open: Studio, client pages, contact forms, agents, cron, the watchdog', () => {
    for (const p of ['/', '/2026-05-31-weingut-barbazza/index.html', '/api/barbazza-contact', '/api/silke-contact', '/api/mcp/server',
      '/api/cron/sage-all', '/api/dream', '/api/sessions/x/brain', '/api/claude-code', '/api/upload'])
      expect(gate(req(p, { method: 'POST' })), p).toEqual({ pass: true, why: 'open' })
  })

  it('the CRM and the admin API need it: the browser popup, 401', () => {
    for (const p of ['/api/admin/crm/prospects', '/api/admin/crm/activities', '/api/admin/sessions', '/api/admin/settings/keys', '/api/admin/settings/mail', '/api/admin/media/abc'])
      expect(gate(req(p))).toEqual({ pass: false, why: 'login required', api: true, triedLogin: false })
    expect(gate(req('/crm'))).toEqual({ pass: false, why: 'login required', api: false, triedLogin: false })
    expect(gate(req('/crm/anything')).pass).toBe(false)
    expect(gate(req('/api/admin/crm/prospects', { headers: basic('ralph', 'nope') }))).toEqual({ pass: false, why: 'wrong name or password', api: true, triedLogin: true })
  })

  it('the popup\'s name + password from the file open them', () => {
    expect(gate(req('/api/admin/settings/keys', { headers: basic('Ralph', RALPH_PW) }))).toEqual({ pass: true, why: 'login' })
    expect(gate(req('/crm', { headers: basic('fil', FIL_PW) })).pass).toBe(true)
  })

  it('Studio\'s two reads stay open; deleting a session does not', () => {
    expect(gate(req('/api/admin/sessions/2026-04-24-3'))).toEqual({ pass: true, why: 'studio read' })
    expect(gate(req('/api/admin/crm/sessions'))).toEqual({ pass: true, why: 'studio read' })
    expect(gate(req('/api/admin/sessions/2026-04-24-3', { method: 'DELETE' })).pass).toBe(false)
    expect(gate(req('/api/admin/sessions')).pass).toBe(false)
  })

  it('agents and the server\'s own callers pass on the internal token; a wrong one does not', () => {
    expect(gate(req('/api/admin/crm/consular/chat', { method: 'POST', headers: auth.internalHeaders() }))).toEqual({ pass: true, why: 'internal' })
    expect(gate(req('/api/admin/crm/consular/chat', { method: 'POST', headers: { 'X-Oskar-Internal': 'nope' } })).pass).toBe(false)
  })

  it('the spoke\'s sync token opens /api/admin/sync/*, nothing else', () => {
    const h = { 'X-Oskar-Sync-Token': SYNC }
    expect(gate(req('/api/admin/sync/apply', { method: 'POST', headers: h }))).toEqual({ pass: true, why: 'sync' })
    expect(gate(req('/api/admin/sync/state', { headers: h })).pass).toBe(true)
    expect(gate(req('/api/admin/sync/status', { headers: h })).pass).toBe(true)
    expect(gate(req('/api/admin/crm/prospects', { headers: h })).pass).toBe(false)
  })
})

describe('proxy.ts', () => {
  it('refuses with the browser popup (same realm as the .htaccess blocks), JSON for the API, a short page otherwise', async () => {
    const api = proxy(new NextRequest('https://awesome-ux.ch/api/admin/crm/prospects'))
    expect(api.status).toBe(401)
    expect(api.headers.get('www-authenticate')).toBe('Basic realm="Restricted", charset="UTF-8"')
    expect(await api.json()).toEqual({ ok: false, error: 'login required' })
    const page = proxy(new NextRequest('https://awesome-ux.ch/crm?view=overview'))
    expect(page.status).toBe(401)
    expect(page.headers.get('www-authenticate')).toMatch(/^Basic realm="Restricted"/)
  })

  it('lets the popup login through, and everything open stays open', () => {
    expect(proxy(new NextRequest('https://awesome-ux.ch/api/admin/crm/prospects', { headers: basic('ralph', RALPH_PW) })).status).toBe(200)
    expect(proxy(new NextRequest('https://awesome-ux.ch/')).status).toBe(200)
  })
})

describe('scripts/sync-token.mjs', () => {
  it('creates the token once, keeps the rest of .env.local, prints the line for the spoke', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sync-token-'))
    writeFileSync(join(dir, '.env.local'), 'OSKAR_NODE_ID=hub\n')
    const run = () => execFileSync(process.execPath, [join(__dirname, '..', 'scripts', 'sync-token.mjs')], { cwd: dir }).toString()
    const first = run(), second = run()
    const line = /^OSKAR_SYNC_TOKEN=.{40,}$/m.exec(first)![0]
    expect(second).toContain(line)
    const written = readFileSync(join(dir, '.env.local'), 'utf8')
    expect(written).toMatch(/^OSKAR_NODE_ID=hub$/m)
    expect(written.match(/^OSKAR_SYNC_TOKEN=/gm)).toHaveLength(1)
    rmSync(dir, { recursive: true, force: true })
  })
})
