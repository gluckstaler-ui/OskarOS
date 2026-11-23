// ============================================================================
// scripts/auth-user.mjs — set the login of Ralph or Fil (refactor Step 2.4).
// Plain Node (runs on the hub: /opt/alt/alt-nodejs24/root/usr/bin/node).
// Writes this folder's .env.local; the server reads it on the next request,
// so no restart:
//
//   node scripts/auth-user.mjs ralph            set ralph's password (asked twice, not shown)
//   node scripts/auth-user.mjs --remove fil     remove fil's login
//   node scripts/auth-user.mjs --sync-token     create the sync token (copy it into the spoke's .env.local)
//
// The first user also creates OSKAR_AUTH_SECRET: from that moment the login
// gate is ON for this machine (lib/auth.ts, proxy.ts).
// ============================================================================

import { argon2Sync, randomBytes } from 'node:crypto'
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { createInterface } from 'node:readline'

const ENV = join(process.cwd(), '.env.local')
const ARGON = { memory: 19456, passes: 2, parallelism: 1, tagLength: 32 }   // same as lib/auth.ts

const hash = (password) => {
  const nonce = randomBytes(16)
  const tag = argon2Sync('argon2id', { message: password, nonce, ...ARGON })
  return ['argon2id', ARGON.memory, ARGON.passes, ARGON.parallelism, nonce.toString('base64url'), tag.toString('base64url')].join('.')
}

const text = existsSync(ENV) ? readFileSync(ENV, 'utf8') : ''
const env = parseEnv(text)
function setKeys(values) {
  let lines = text.split('\n')
  for (const [k, v] of Object.entries(values)) {
    const i = lines.findIndex(l => l.startsWith(`${k}=`))
    if (v === null) { if (i >= 0) lines.splice(i, 1); continue }
    if (i >= 0) lines[i] = `${k}=${v}`
    else { if (lines.at(-1) === '') lines.pop(); lines.push(`${k}=${v}`, '') }
  }
  writeFileSync(`${ENV}.tmp`, lines.join('\n'), { mode: 0o600 })
  renameSync(`${ENV}.tmp`, ENV)
  chmodSync(ENV, 0o600)
}
const usersOf = (s = '') => new Map(s.split(',').filter(e => e.includes(':')).map(e => [e.slice(0, e.indexOf(':')).trim().toLowerCase(), e.slice(e.indexOf(':') + 1).trim()]))
const joinUsers = (m) => [...m].map(([n, h]) => `${n}:${h}`).join(',')

/** Hidden prompt on a terminal; a piped stdin (tests) is read line by line. */
async function ask(question) {
  if (!process.stdin.isTTY) {
    ask.lines ??= readFileSync(0, 'utf8').split('\n')
    return ask.lines.shift() ?? ''
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true })
  rl._writeToOutput = (s) => { if (s.includes(question)) process.stdout.write(question) }
  const answer = await new Promise(res => rl.question(question, res))
  rl.close()
  process.stdout.write('\n')
  return answer
}

const [a, b] = process.argv.slice(2)
if (a === '--sync-token') {
  const token = env.OSKAR_SYNC_TOKEN || randomBytes(32).toString('base64url')
  if (!env.OSKAR_SYNC_TOKEN) setKeys({ OSKAR_SYNC_TOKEN: token })
  console.log(`OSKAR_SYNC_TOKEN=${token}\n→ put this same line into the spoke's .env.local (the MacBook) so its sync reaches this machine.`)
} else if (a === '--remove' && b) {
  const users = usersOf(env.OSKAR_AUTH_USERS)
  if (!users.delete(b.toLowerCase())) { console.error(`no login named ${b}`); process.exit(1) }
  setKeys({ OSKAR_AUTH_USERS: joinUsers(users) })
  console.log(`${b} removed. Left: ${[...users.keys()].join(', ') || 'nobody (the gate is still on — add a user)'}`)
} else if (a && !a.startsWith('--') && /^[a-z0-9._-]{2,32}$/i.test(a)) {
  const p1 = await ask(`New password for ${a}: `)
  const p2 = await ask('Again: ')
  if (p1 !== p2) { console.error('The two passwords differ — nothing changed.'); process.exit(1) }
  if (p1.length < 10) { console.error('At least 10 characters — nothing changed.'); process.exit(1) }
  const users = usersOf(env.OSKAR_AUTH_USERS)
  users.set(a.toLowerCase(), hash(p1))
  const first = !env.OSKAR_AUTH_SECRET
  setKeys({ OSKAR_AUTH_USERS: joinUsers(users), ...(first ? { OSKAR_AUTH_SECRET: randomBytes(48).toString('base64url') } : {}) })
  console.log(`${a}'s password is set. Logins: ${[...users.keys()].join(', ')}.`)
  if (first) console.log('The login gate is ON for this machine from now on (OSKAR_AUTH_SECRET written). Sign in at /login.')
} else {
  console.error('usage: node scripts/auth-user.mjs <name> | --remove <name> | --sync-token')
  process.exit(1)
}
