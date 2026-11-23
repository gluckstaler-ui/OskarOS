// ============================================================================
// lib/auth.ts — one login for the static files and for Node (refactor Step 2.4,
// Ralph 2026-11-23: "the same user and login for both … we don't do two databases")
//
// The users are the password file LiteSpeed already uses for admin.html,
// crm.html and the session state files (.htaccess AuthUserFile): on the hub
// ~/.htpasswds/webbuilder/public/passwd, Ralph and Fil, Apache's $apr1$ format.
// Node reads the same file and the same browser popup (HTTP Basic, realm
// "Restricted") signs you in to both. Users are added or changed in that file
// (cPanel → Directory Privacy, or `htpasswd -m`), nowhere else.
//
// This machine's .env.local, read fresh when it changes (no restart):
//   OSKAR_AUTH_HTPASSWD  path of that password file
//   OSKAR_AUTH_SECRET    switches the gate on; also derives the internal token
//                        the server's own callers send (agents' MCP calls,
//                        screenshots, its own API fetches)
//   OSKAR_SYNC_TOKEN     the spoke's key for /api/admin/sync/*
// The gate is on only when the secret is set AND the file has at least one
// user — a missing file never locks anyone out.
//
// Back in, always without a password: delete the OSKAR_AUTH_SECRET line and the
// gate is off on the next request (ssh, or cPanel's File Manager).
//
// Node runtime only (proxy.ts runs on Node in Next 16).
// ============================================================================

import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'

export const INTERNAL_HEADER = 'x-oskar-internal'
export const SYNC_HEADER = 'x-oskar-sync-token'
export const REALM = 'Restricted'   // the same AuthName as the .htaccess blocks → the browser reuses one login

// ─── .env.local, re-read when it changes ────────────────────────────────────
let cached: { mtimeMs: number; env: Record<string, string> } | null = null

function envFile(): Record<string, string> {
  const path = join(process.cwd(), '.env.local')
  let mtimeMs = -1
  try { mtimeMs = statSync(path).mtimeMs } catch { /* no file */ }
  if (cached && cached.mtimeMs === mtimeMs) return cached.env
  let env: Record<string, string> = {}
  try { env = parseEnv(readFileSync(path, 'utf8')) as Record<string, string> } catch { /* no file */ }
  cached = { mtimeMs, env }
  return env
}

/** The file wins over process.env: process.env is what the file said at boot. */
function setting(key: string): string {
  return envFile()[key] ?? process.env[key] ?? ''
}

export function authSecret(): string {
  return setting('OSKAR_AUTH_SECRET')
}

export function authEnabled(): boolean {
  return authSecret().length >= 32 && users().size > 0
}

// ─── the users: the htpasswd file, re-read when it changes ──────────────────
let htCache: { path: string; mtimeMs: number; text: string } | null = null
function htpasswdText(): string {
  const path = setting('OSKAR_AUTH_HTPASSWD')
  if (!path) return ''
  let mtimeMs = -1
  try { mtimeMs = statSync(path).mtimeMs } catch { /* no file */ }
  if (htCache && htCache.path === path && htCache.mtimeMs === mtimeMs) return htCache.text
  let text = ''
  try { text = readFileSync(path, 'utf8') } catch { /* no file */ }
  htCache = { path, mtimeMs, text }
  return text
}

/** name (lower case) → stored hash, from the password file. */
export function users(): Map<string, string> {
  const out = new Map<string, string>()
  for (const line of htpasswdText().split('\n')) {
    const i = line.indexOf(':')
    if (i > 0) out.set(line.slice(0, i).trim().toLowerCase(), line.slice(i + 1).trim())
  }
  return out
}

// ─── Apache's $apr1$ (MD5-crypt), the file's format ─────────────────────────
const ITOA64 = './0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
const md5 = (...parts: Buffer[]) => createHash('md5').update(Buffer.concat(parts)).digest()

export function apr1(password: string, salt: string): string {
  const pw = Buffer.from(password), s = Buffer.from(salt.slice(0, 8)), magic = Buffer.from('$apr1$')
  let fin = md5(pw, s, pw)
  const ctx: Buffer[] = [pw, magic, s]
  for (let n = pw.length; n > 0; n -= 16) ctx.push(fin.subarray(0, Math.min(n, 16)))
  for (let i = pw.length; i; i >>= 1) ctx.push(i & 1 ? Buffer.from([0]) : pw.subarray(0, 1))
  fin = md5(...ctx)
  for (let i = 0; i < 1000; i++) {
    const c: Buffer[] = [i & 1 ? pw : fin]
    if (i % 3) c.push(s)
    if (i % 7) c.push(pw)
    c.push(i & 1 ? fin : pw)
    fin = md5(...c)
  }
  let out = ''
  const enc = (v: number, n: number) => { for (; n > 0; n--, v >>= 6) out += ITOA64[v & 0x3f] }
  for (const [a, b, c] of [[0, 6, 12], [1, 7, 13], [2, 8, 14], [3, 9, 15], [4, 10, 5]]) enc((fin[a] << 16) | (fin[b] << 8) | fin[c], 4)
  enc(fin[11], 2)
  return `$apr1$${s.toString()}$${out}`
}

function same(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/** The user's name when name + password match the file, else null.
 *  Only $apr1$ entries are read — the format the file has (2026-11-23). */
export function checkLogin(name: string, password: string): string | null {
  const key = name.trim().toLowerCase()
  const stored = users().get(key)
  if (!stored || !password || !stored.startsWith('$apr1$')) return null
  return same(apr1(password, stored.split('$')[2] ?? ''), stored) ? key : null
}

/** The user behind an `Authorization: Basic …` header (the browser popup), else null. */
export function checkBasic(header: string | null): string | null {
  const m = /^Basic\s+([A-Za-z0-9+/=]+)\s*$/i.exec(header ?? '')
  if (!m) return null
  const pair = Buffer.from(m[1], 'base64').toString('utf8')
  const i = pair.indexOf(':')
  return i > 0 ? checkLogin(pair.slice(0, i), pair.slice(i + 1)) : null
}

// ─── the server's own callers ───────────────────────────────────────────────
const sign = (data: string) => createHmac('sha256', authSecret()).update(data).digest('base64url')

/** What the server's own callers send in X-Oskar-Internal. '' when the gate is off. */
export function internalToken(): string {
  return authEnabled() ? sign('oskar-internal-v1') : ''
}

/** Headers for a fetch from this server to its own API (empty when the gate is off). */
export function internalHeaders(): Record<string, string> {
  const t = internalToken()
  return t ? { 'X-Oskar-Internal': t } : {}
}

export function isInternal(header: string | null): boolean {
  const t = internalToken()
  return !!t && !!header && same(header, t)
}

/** The spoke's key for the hub's sync routes (the same value on both machines). */
export function syncToken(): string {
  return setting('OSKAR_SYNC_TOKEN')
}

export function isSyncCaller(header: string | null): boolean {
  const t = syncToken()
  return t.length >= 32 && !!header && same(header, t)
}
