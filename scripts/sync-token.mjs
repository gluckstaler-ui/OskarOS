// ============================================================================
// scripts/sync-token.mjs — the spoke's key for the hub's sync routes (Step 2.4).
// Plain Node (runs on the hub: /opt/alt/alt-nodejs24/root/usr/bin/node).
//
//   node scripts/sync-token.mjs     prints OSKAR_SYNC_TOKEN=…; creates it in this
//                                   folder's .env.local first if it is not there
//
// Put the printed line into the spoke's .env.local (the MacBook). The server
// reads .env.local on the next request — no restart.
// Logins are not set here: Node and LiteSpeed share one password file
// (OSKAR_AUTH_HTPASSWD, lib/auth.ts).
// ============================================================================

import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'

const ENV = join(process.cwd(), '.env.local')
const text = existsSync(ENV) ? readFileSync(ENV, 'utf8') : ''
let token = parseEnv(text).OSKAR_SYNC_TOKEN
if (!token) {
  token = randomBytes(32).toString('base64url')
  const lines = text.split('\n')
  if (lines.at(-1) === '') lines.pop()
  lines.push(`OSKAR_SYNC_TOKEN=${token}`, '')
  writeFileSync(`${ENV}.tmp`, lines.join('\n'), { mode: 0o600 })
  renameSync(`${ENV}.tmp`, ENV)
  chmodSync(ENV, 0o600)
}
console.log(`OSKAR_SYNC_TOKEN=${token}\n→ put this same line into the spoke's .env.local (the MacBook) so its sync reaches this machine.`)
