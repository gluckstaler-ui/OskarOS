// ============================================================================
// Step 2.4 — the two-account login gate. A temp folder stands in for the
// machine: its .env.local switches the gate on, and changes to it apply on the
// next request (no restart). Test passwords are made up here.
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
let tick = 1
function writeEnv(lines: string[]) {
  writeFileSync(ENV, lines.join('\n') + '\n')
  utimesSync(ENV, new Date(), new Date(Date.now() + tick++ * 1000))   // a new mtime → re-read
}
const PW = 'test-only-' + Math.random().toString(36).slice(2)
const SECRET = 'x'.repeat(48)
const SYNC = 's'.repeat(40)
const req = (pathname: string, o: { method?: string; headers?: Record<string, string>; cookie?: string } = {}) => ({
  method: o.method ?? 'GET', pathname, cookie: o.cookie,
  header: (n: string) => Object.entries(o.headers ?? {}).find(([k]) => k.toLowerCase() === n)?.[1] ?? null,
})

beforeEach(() => writeEnv([`OSKAR_AUTH_SECRET=${SECRET}`, `OSKAR_AUTH_USERS=ralph:${auth.hashPassword(PW)}`, `OSKAR_SYNC_TOKEN=${SYNC}`]))

describe('passwords and the login cookie', () => {
  it('argon2id: the right password passes, a wrong one does not', () => {
    expect(auth.checkLogin('Ralph', PW)).toBe('ralph')
    expect(auth.checkLogin('ralph', PW + 'x')).toBeNull()
    expect(auth.checkLogin('fil', PW)).toBeNull()
  })

  it('a cookie is good until it expires, is changed, or its user is removed', () => {
    const { value, maxAge } = auth.makeSessionCookie('ralph')
    expect(auth.readSessionCookie(value)).toBe('ralph')
    expect(auth.readSessionCookie(value, Date.now() + maxAge * 1000 + 1)).toBeNull()
    const [payload, mac] = value.split('.')
    const forged = Buffer.from(JSON.stringify({ u: 'ralph', exp: Date.now() + 9e12 })).toString('base64url')
    expect(auth.readSessionCookie(`${forged}.${mac}`)).toBeNull()
    expect(auth.readSessionCookie(`${payload}.${mac.slice(0, -2)}xx`)).toBeNull()
    writeEnv([`OSKAR_AUTH_SECRET=${SECRET}`, 'OSKAR_AUTH_USERS='])
    expect(auth.readSessionCookie(value)).toBeNull()
  })

  it('$apr1$ (the admin.html password file) gives what openssl passwd -apr1 gives', () => {
    expect(auth.apr1('test-only-pw', 'Tq8xZr0b')).toBe('$apr1$Tq8xZr0b$TUhV04FX/0iXe57ZTdL3u.')
    expect(auth.apr1('a-much-longer-test-password-over-16', 'Tq8xZr0b')).toBe('$apr1$Tq8xZr0b$Ymg1EcuGbhSD7OW./Ip.C.')
    expect(auth.apr1('x', 'Tq8xZr0b')).toBe('$apr1$Tq8xZr0b$RLNDxJUvSwoKyamDEsURM1')
    expect(auth.apr1('short-salt-test', 'ab')).toBe('$apr1$ab$acjpK4YBnFaYfIWZrEkVc1')
  })

  it('OSKAR_AUTH_HTPASSWD: Ralph and Fil sign in with the password file\'s passwords; the file is re-read when it changes', () => {
    const file = join(ROOT, 'passwd')
    writeFileSync(file, 'Ralph:$apr1$Tq8xZr0b$TUhV04FX/0iXe57ZTdL3u.\nFil:$apr1$Tq8xZr0b$RLNDxJUvSwoKyamDEsURM1\n')
    writeEnv([`OSKAR_AUTH_SECRET=${SECRET}`, `OSKAR_AUTH_HTPASSWD=${file}`])
    expect(auth.checkLogin('ralph', 'test-only-pw')).toBe('ralph')
    expect(auth.checkLogin('Fil', 'x')).toBe('fil')
    expect(auth.checkLogin('ralph', 'x')).toBeNull()
    const { value } = auth.makeSessionCookie('fil')
    expect(auth.readSessionCookie(value)).toBe('fil')
    writeFileSync(file, 'Ralph:$apr1$Tq8xZr0b$TUhV04FX/0iXe57ZTdL3u.\n')
    utimesSync(file, new Date(), new Date(Date.now() + tick++ * 1000))
    expect(auth.checkLogin('fil', 'x')).toBeNull()
    expect(auth.readSessionCookie(value)).toBeNull()
    // a name in OSKAR_AUTH_USERS wins over the file
    writeEnv([`OSKAR_AUTH_SECRET=${SECRET}`, `OSKAR_AUTH_HTPASSWD=${file}`, `OSKAR_AUTH_USERS=ralph:${auth.hashPassword(PW)}`])
    expect(auth.checkLogin('ralph', PW)).toBe('ralph')
    expect(auth.checkLogin('ralph', 'test-only-pw')).toBeNull()
  })

  it('back in without a password: no OSKAR_AUTH_SECRET → the gate is off', () => {
    writeEnv([`OSKAR_AUTH_USERS=ralph:${auth.hashPassword(PW)}`])
    expect(auth.authEnabled()).toBe(false)
    expect(gate(req('/api/admin/crm/prospects')).pass).toBe(true)
  })
})

describe('who passes the gate', () => {
  it('everything, while this machine has no OSKAR_AUTH_SECRET (the MacBook)', () => {
    writeEnv(['OSKAR_NODE_ID=ralph-mac'])
    expect(gate(req('/api/admin/settings/keys'))).toEqual({ pass: true, why: 'gate off' })
  })

  it('without a login: 401 for the API, the login page for pages', () => {
    for (const p of ['/api/admin/crm/prospects', '/api/admin/settings/keys', '/api/admin/settings/mail', '/api/mcp/server'])
      expect(gate(req(p))).toEqual({ pass: false, why: 'no login', api: true })
    expect(gate(req('/crm'))).toEqual({ pass: false, why: 'no login', api: false })
    expect(gate(req('/'))).toEqual({ pass: false, why: 'no login', api: false })
  })

  it('the watchdog, client contact forms, cron, static files and the login itself pass', () => {
    expect(gate(req('/api/dream')).pass).toBe(true)
    expect(gate(req('/api/dream', { method: 'POST' })).pass).toBe(false)
    for (const p of ['/api/barbazza-contact', '/api/silke-contact', '/api/feyer-contact', '/api/paradiso-contact', '/api/barbazza-fb-latest', '/api/cron/sage-all', '/login', '/api/auth/login'])
      expect(gate(req(p, { method: 'POST' })).pass, p).toBe(true)
    expect(gate(req('/2026-05-31-weingut-barbazza/index.html')).pass).toBe(true)
    expect(gate(req('/api/admin/thumbnail/s/vibe.html')).pass).toBe(false)   // an extension under /api is not a static file
  })

  it('agents and the server\'s own callers pass on the internal token; a wrong one does not', () => {
    expect(gate(req('/api/mcp/server', { method: 'POST', headers: auth.internalHeaders() }))).toEqual({ pass: true, why: 'internal' })
    expect(gate(req('/api/mcp/server', { method: 'POST', headers: { 'X-Oskar-Internal': 'nope' } })).pass).toBe(false)
  })

  it('the spoke\'s sync token opens the two sync routes, nothing else', () => {
    const h = { 'X-Oskar-Sync-Token': SYNC }
    expect(gate(req('/api/admin/sync/apply', { method: 'POST', headers: h }))).toEqual({ pass: true, why: 'sync' })
    expect(gate(req('/api/admin/sync/state', { headers: h })).pass).toBe(true)
    expect(gate(req('/api/admin/crm/prospects', { headers: h })).pass).toBe(false)
  })

  it('a login cookie passes everything', () => {
    expect(gate(req('/api/admin/settings/keys', { cookie: auth.makeSessionCookie('ralph').value })).pass).toBe(true)
  })
})

describe('proxy.ts', () => {
  it('answers 401 JSON for the API and sends pages to /login?next=…', async () => {
    const api = proxy(new NextRequest('https://awesome-ux.ch/api/admin/crm/prospects'))
    expect(api.status).toBe(401)
    expect(await api.json()).toEqual({ ok: false, error: 'login required' })
    const page = proxy(new NextRequest('https://awesome-ux.ch/crm?view=overview'))
    expect(page.status).toBe(307)
    expect(page.headers.get('location')).toBe('https://awesome-ux.ch/login?next=%2Fcrm%3Fview%3Doverview')
  })

  it('the login route sets a cookie that then opens the gate', async () => {
    const { POST } = await import('../app/api/auth/login/route')
    const bad = await POST(new NextRequest('https://awesome-ux.ch/api/auth/login', { method: 'POST', body: JSON.stringify({ name: 'ralph', password: 'wrong-one' }) }))
    expect(bad.status).toBe(401)
    const ok = await POST(new NextRequest('https://awesome-ux.ch/api/auth/login', { method: 'POST', body: JSON.stringify({ name: 'ralph', password: PW }) }))
    expect(ok.status).toBe(200)
    const set = ok.headers.get('set-cookie') ?? ''
    expect(set).toMatch(/oskar_session=[^;]+; .*HttpOnly/i)
    expect(set).toMatch(/Secure/i)
    const value = /oskar_session=([^;]+)/.exec(set)![1]
    const res = proxy(new NextRequest('https://awesome-ux.ch/api/admin/settings/keys', { headers: { cookie: `oskar_session=${value}` } }))
    expect(res.status).toBe(200)
  })
})

describe('scripts/auth-user.mjs', () => {
  it('sets a password (asked twice), switches the gate on, and the server reads it without a restart', () => {
    const dir = mkdtempSync(join(tmpdir(), 'auth-script-'))
    writeFileSync(join(dir, '.env.local'), 'OSKAR_NODE_ID=hub\n')
    const out = execFileSync(process.execPath, [join(__dirname, '..', 'scripts', 'auth-user.mjs'), 'fil'], { cwd: dir, input: `${PW}\n${PW}\n` }).toString()
    expect(out).toMatch(/gate is ON/)
    const written = readFileSync(join(dir, '.env.local'), 'utf8')
    expect(written).toMatch(/^OSKAR_NODE_ID=hub$/m)
    expect(written).toMatch(/^OSKAR_AUTH_SECRET=.{60,}$/m)
    writeEnv(written.trim().split('\n'))
    expect(auth.checkLogin('fil', PW)).toBe('fil')
    rmSync(dir, { recursive: true, force: true })
  })
})
