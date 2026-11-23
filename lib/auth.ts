// ============================================================================
// lib/auth.ts — the two-account login (refactor Step 2.4, 2026-11-23)
//
// Who: Ralph and Fil, nobody else (WP-39 multi-client access is Part 3).
// Where: on any machine whose .env.local holds OSKAR_AUTH_SECRET. Without it
// the gate is off (the MacBook binds 127.0.0.1 and needs none).
//
// Everything lives in that machine's .env.local, read fresh when it changes:
// switching the gate on, adding Fil or changing a password takes effect on the
// next request — no restart (`node scripts/auth-user.mjs <name>` writes it).
//
//   OSKAR_AUTH_SECRET   signs the login cookie; also derives the internal
//                       token the server's own callers send (agents' MCP
//                       calls, screenshots, its own API fetches)
//   OSKAR_AUTH_USERS    name:hash,name:hash — hash = argon2id via Node's
//                       built-in crypto.argon2 (no native addon; el8-safe)
//   OSKAR_SYNC_TOKEN    the spoke's key for /api/admin/sync/{state,apply}
//
// Node runtime only (proxy.ts runs on Node in Next 16).
// ============================================================================

import { createHmac, randomBytes, timingSafeEqual, argon2Sync } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'

export const SESSION_COOKIE = 'oskar_session'
export const INTERNAL_HEADER = 'x-oskar-internal'
export const SYNC_HEADER = 'x-oskar-sync-token'
const SESSION_DAYS = 30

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
  return authSecret().length >= 32
}

// ─── passwords: argon2id ────────────────────────────────────────────────────
const ARGON = { memory: 19456, passes: 2, parallelism: 1, tagLength: 32 } // OWASP minimum for argon2id

export function hashPassword(password: string): string {
  const nonce = randomBytes(16)
  const tag = argon2Sync('argon2id', { message: password, nonce, ...ARGON })
  return ['argon2id', ARGON.memory, ARGON.passes, ARGON.parallelism, nonce.toString('base64url'), tag.toString('base64url')].join('.')
}

export function verifyPassword(password: string, stored: string): boolean {
  const [alg, m, t, p, salt, hash] = stored.split('.')
  if (alg !== 'argon2id' || !salt || !hash) return false
  const want = Buffer.from(hash, 'base64url')
  const got = argon2Sync('argon2id', {
    message: password, nonce: Buffer.from(salt, 'base64url'),
    memory: Number(m), passes: Number(t), parallelism: Number(p), tagLength: want.length,
  })
  return got.length === want.length && timingSafeEqual(got, want)
}

/** name → stored hash, from OSKAR_AUTH_USERS. */
export function users(): Map<string, string> {
  const out = new Map<string, string>()
  for (const entry of setting('OSKAR_AUTH_USERS').split(',')) {
    const i = entry.indexOf(':')
    if (i > 0) out.set(entry.slice(0, i).trim().toLowerCase(), entry.slice(i + 1).trim())
  }
  return out
}

/** The user's name when name + password are right, else null. */
export function checkLogin(name: string, password: string): string | null {
  const key = name.trim().toLowerCase()
  const stored = users().get(key)
  if (!stored || !password) return null
  return verifyPassword(password, stored) ? key : null
}

// ─── the login cookie: <payload>.<HMAC>, both base64url ─────────────────────
const sign = (data: string) => createHmac('sha256', authSecret()).update(data).digest('base64url')

function same(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

export function makeSessionCookie(user: string, now = Date.now()): { value: string; maxAge: number } {
  const maxAge = SESSION_DAYS * 86400
  const payload = Buffer.from(JSON.stringify({ u: user, exp: now + maxAge * 1000 })).toString('base64url')
  return { value: `${payload}.${sign(payload)}`, maxAge }
}

/** The logged-in user, or null (missing, forged, expired, or user removed). */
export function readSessionCookie(value: string | undefined, now = Date.now()): string | null {
  if (!value || !authEnabled()) return null
  const [payload, mac] = value.split('.')
  if (!payload || !mac || !same(mac, sign(payload))) return null
  try {
    const { u, exp } = JSON.parse(Buffer.from(payload, 'base64url').toString()) as { u: string; exp: number }
    return exp > now && users().has(u) ? u : null
  } catch { return null }
}

// ─── the server's own callers ───────────────────────────────────────────────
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
