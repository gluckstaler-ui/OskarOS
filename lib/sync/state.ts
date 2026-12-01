// ============================================================================
// lib/sync/state.ts — read-only "what is my state for this sync target".
//
// Drives the SYNC-panel indicators (WP-28). THREE targets, each compared
// machine ↔ hub to show in-sync / a 1-sentence diff:
//   A) crm      — the event-log (DB) summary + Scout-screenshot count
//   B) session  — one session folder's file manifest (public/<id>/)
//   C) codebase — a version stamp (git on the spoke, VERSION file on the hub)
//
// NOTHING here mutates anything. The actual sync (apply/push/deploy) lives in
// the per-target sync routes. This module is the eyes, not the hands.
// ============================================================================
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { getEventsDir, getNodeId } from '../event-log'
import { getDb } from '../crm-boot'
import { fingerprint } from '../../scripts/crm-fingerprint.mjs'

const PROJECT_ROOT = process.cwd()
const PUBLIC_DIR = join(PROJECT_ROOT, 'public')
const VERSION_FILE = join(PROJECT_ROOT, '.next', 'DEPLOY_VERSION') // written by scripts/deploy-server.sh
// Archives are NEVER synced (Ralph: individual files only) — keep this in lock-step
// with the rsync --exclude set in scripts/sync-session.sh + sync-crm.sh, else the
// indicator would count an excluded Archive.zip as perpetual drift.
const ARCHIVE_RE = /(\.(zip|tar|tgz|7z|rar)|\.tar\.(gz|bz2|xz))$/i

export type SyncTarget = 'crm' | 'session' | 'codebase'

// ─── A) CRM: what each database holds + how far each log has come ───────────
// Step 2.3 (2026-11-23): compared by the DATABASES (row count + a hash of every
// row per table, scripts/crm-fingerprint.mjs), not by the log — the log said
// "in sync" while the two CRMs held different leads. logLines says how many
// lines of each machine's events-<node>.jsonl this machine has: the other
// side's file growing is what the next sync brings over.
export interface CrmState {
  kind: 'crm'
  node: string
  schemaVersion: number
  tables: Record<string, string>   // table → "rows:hash"
  logLines: Record<string, number> // node → complete lines of events-<node>.jsonl here
  screenshots: number              // Scout capture count (synced WITH crm; never WhatsApp/email)
}

export function crmState(): CrmState {
  const db = getDb()
  const dir = getEventsDir()
  const logLines: Record<string, number> = {}
  if (existsSync(dir)) {
    for (const f of readdirSync(dir)) {
      const m = /^events-(.+)\.jsonl$/.exec(f)
      if (!m) continue
      const buf = readFileSync(join(dir, f))
      let n = 0
      for (let i = buf.indexOf(10); i !== -1; i = buf.indexOf(10, i + 1)) n++
      logLines[m[1]] = n
    }
  }
  return {
    kind: 'crm',
    node: getNodeId(),
    schemaVersion: Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version),
    tables: fingerprint(db),
    logLines,
    screenshots: countScoutScreenshots(),
  }
}

function countScoutScreenshots(): number {
  // Scout team-page captures live under public/__scout__ (created on demand by
  // the scout taste route). Count *.jpg/*.png/*.webp, best-effort. NOTE: this
  // deliberately does NOT walk public/_whatsapp — WhatsApp/email media is never
  // part of a CRM sync.
  const root = join(PUBLIC_DIR, '__scout__')
  let n = 0
  const walk = (d: string, depth: number) => {
    if (depth > 4 || !existsSync(d)) return
    for (const f of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, f.name)
      if (f.isDirectory()) walk(p, depth + 1)
      else if (/\.(jpe?g|png|webp)$/i.test(f.name)) n++
    }
  }
  try { walk(root, 0) } catch { /* ignore */ }
  return n
}

// ─── B) session folder: file manifest (relative path → size+mtime) ───────────
export interface SessionState {
  kind: 'session'
  id: string
  files: Record<string, { size: number; mtime: number }>
  count: number
  bytes: number
}

export function sessionState(id: string): SessionState {
  if (id.includes('/') || id.includes('..')) throw new Error('bad session id')
  const root = join(PUBLIC_DIR, id)
  const files: Record<string, { size: number; mtime: number }> = {}
  let bytes = 0
  const walk = (d: string, rel: string) => {
    if (!existsSync(d)) return
    for (const f of readdirSync(d, { withFileTypes: true })) {
      if (f.name === '.DS_Store' || f.name === 'logs') continue
      if (!rel && f.name === 'figma') continue // the canvas folder isn't synced (lock-step with sync-session.sh)
      const p = join(d, f.name)
      const r = rel ? `${rel}/${f.name}` : f.name
      if (f.isDirectory()) walk(p, r)
      else if (!ARCHIVE_RE.test(f.name)) { const s = statSync(p); files[r] = { size: s.size, mtime: Math.floor(s.mtimeMs) }; bytes += s.size }
    }
  }
  try { walk(root, '') } catch { /* ignore */ }
  return { kind: 'session', id, files, count: Object.keys(files).length, bytes }
}

export function listSessions(): string[] {
  if (!existsSync(PUBLIC_DIR)) return []
  return readdirSync(PUBLIC_DIR, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !e.name.startsWith('_'))
    .map((e) => e.name)
    .sort()
}

// ─── C) codebase: version stamp ──────────────────────────────────────────────
export interface CodebaseState {
  kind: 'codebase'
  release: string        // human semver (package.json on a spoke, deploy stamp on the hub)
  version: string        // git short commit, or the deployed commit on the hub
  dirty: boolean         // uncommitted/working-tree changes present
  builtAt: string | null // deploy timestamp (hub only)
  node: string           // which machine reported this (OSKAR_NODE_ID)
  role: 'hub' | 'spoke'  // hub = the server, spoke = a workstation pointing at it
}

// Spokes point at a hub via OSKAR_SYNC_HUB; the hub itself leaves it unset.
function nodeRole(): 'hub' | 'spoke' { return process.env.OSKAR_SYNC_HUB ? 'spoke' : 'hub' }

// The app version is a DEPLOY COUNTER in db/version.json (bumped by
// scripts/bump-version.mjs on each deploy) — NOT package.json, which is
// deliberate npm metadata and must never be auto-mutated. db/ is gitignored
// runtime state, so the counter never churns a tracked file.
function localVersion(): string {
  try { return (JSON.parse(readFileSync(join(PROJECT_ROOT, 'db', 'version.json'), 'utf8')) as { version?: string }).version ?? '0.0.0' }
  catch { return '0.0.0' }
}

/** Compact one-line label for a node's build: `v1.0.0 · c8f6661+` (+ = dirty).
 *  `release` may be absent when diffing against a hub still on the pre-version
 *  build → fall back to `?` rather than printing "undefined". */
export function codebaseLabel(s: Partial<CodebaseState>): string {
  return `v${s.release || '?'} · ${s.version ?? 'unknown'}${s.dirty ? '+' : ''}`
}

export function codebaseState(): CodebaseState {
  const node = getNodeId(), role = nodeRole()
  // Hub: a DEPLOY_VERSION file the deploy stamped. Spoke: live git + db/version.json.
  if (existsSync(VERSION_FILE)) {
    try {
      const v = JSON.parse(readFileSync(VERSION_FILE, 'utf8')) as { release?: string; version?: string; builtAt?: string; dirty?: boolean }
      const release = role === 'spoke' ? localVersion() : (v.release ?? localVersion())
      return { kind: 'codebase', release, version: v.version ?? 'unknown', dirty: !!v.dirty, builtAt: v.builtAt ?? null, node, role }
    } catch { /* fall through to git */ }
  }
  let version = 'unknown'
  let dirty = false
  try {
    version = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: PROJECT_ROOT, timeout: 3000 }).toString().trim()
    dirty = execFileSync('git', ['status', '--porcelain'], { cwd: PROJECT_ROOT, timeout: 3000 }).toString().trim().length > 0
  } catch { /* no git */ }
  return { kind: 'codebase', release: localVersion(), version, dirty, builtAt: null, node, role }
}

// ─── diff: local vs remote → { inSync, sentence } for the indicator ──────────
// `direction` tells the panel WHICH button to highlight so you can't click the
// wrong way: 'up' = you're ahead → push (Deploy/↑); 'down' = server ahead →
// pull (Get/↓); 'both' = each side has something; 'none' = in sync.
export type SyncDirection = 'up' | 'down' | 'both' | 'none'
export interface SyncDiff { inSync: boolean; sentence: string; localVersion?: string; remoteVersion?: string; direction?: SyncDirection }

// compare "1.0.5" vs "1.0.3" → +1 / 0 / -1 (major.minor.patch)
function cmpSemver(a: string, b: string): number {
  const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0)
  const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0)
  for (let i = 0; i < 3; i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d < 0 ? -1 : 1 }
  return 0
}
function pickDir(wantUp: boolean, wantDown: boolean): SyncDirection {
  return wantUp && wantDown ? 'both' : wantUp ? 'up' : wantDown ? 'down' : 'none'
}

export function diffCrm(local: CrmState, remote: CrmState): SyncDiff {
  if (!remote.tables) {
    return { inSync: false, sentence: 'The hub runs code from before the CRM merge — deploy main to it first', direction: 'none' }
  }
  const rows = (v?: string) => Number(String(v ?? '0').split(':')[0])
  const parts: string[] = []
  for (const t of Object.keys({ ...local.tables, ...remote.tables })) {
    const l = local.tables[t], r = remote.tables[t]
    if (l === r) continue
    const label = TABLE_LABEL[t] ?? t
    parts.push(rows(l) === rows(r)
      ? `${label}: ${rows(l).toLocaleString('en')} on both, not the same`
      : `${label}: ${rows(l).toLocaleString('en')} here, ${rows(r).toLocaleString('en')} on the hub`)
  }
  // Lines the other side wrote that have not come over yet.
  const fromHub = (remote.logLines[remote.node] ?? 0) - (local.logLines[remote.node] ?? 0)
  const toHub = (local.logLines[local.node] ?? 0) - (remote.logLines[local.node] ?? 0)
  if (fromHub > 0) parts.push(`${fromHub} change(s) on the hub to bring here`)
  if (toHub > 0) parts.push(`${toHub} change(s) here to bring to the hub`)
  const shots = remote.screenshots - local.screenshots
  if (shots) parts.push(`${Math.abs(shots)} screenshot(s) ${shots > 0 ? 'on the hub' : 'only here'}`)
  if (local.schemaVersion !== remote.schemaVersion) parts.push(`schema v${local.schemaVersion} here, v${remote.schemaVersion} on the hub`)
  if (!parts.length) return { inSync: true, sentence: 'In sync — same leads, activities and contacts on both', direction: 'none' }
  return { inSync: false, sentence: parts.join('; '), direction: pickDir(toHub > 0 || shots < 0, fromHub > 0 || shots > 0) }
}

const TABLE_LABEL: Record<string, string> = {
  prospects: 'Leads', activities: 'Activities', contacts: 'Contacts', raw_prospects: 'Scout pool', suggestions: 'Drafts',
}

export function diffSession(local: SessionState, remote: SessionState): SyncDiff {
  let onlyLocal = 0, onlyRemote = 0, differ = 0, newerRemote = 0
  const keys = new Set([...Object.keys(local.files), ...Object.keys(remote.files)])
  for (const k of keys) {
    const l = local.files[k], r = remote.files[k]
    if (l && !r) onlyLocal++
    else if (!l && r) onlyRemote++
    // Compare by SIZE only. mtime is NOT preserved across the SSH+tar transport
    // (sub-second precision is lost on extract) → comparing it gives a false
    // "differ" for every transferred file. Size is the reliable cross-machine
    // signal; a real content edit to a build artifact virtually always changes it.
    else if (l && r && l.size !== r.size) { differ++; if (r.mtime > l.mtime) newerRemote++ }
  }
  if (!onlyLocal && !onlyRemote && !differ) return { inSync: true, sentence: 'In sync', direction: 'none' }
  const parts: string[] = []
  if (onlyRemote) parts.push(`${onlyRemote} only on server`)
  if (onlyLocal) parts.push(`${onlyLocal} only local`)
  if (differ) parts.push(`${differ} differ (${newerRemote} newer on server)`)
  const wantUp = onlyLocal > 0 || (differ - newerRemote) > 0   // local has files/edits to push
  const wantDown = onlyRemote > 0 || newerRemote > 0            // server has files/edits to pull
  return { inSync: false, sentence: parts.join('; '), direction: pickDir(wantUp, wantDown) }
}

export function diffCodebase(local: CodebaseState, remote: CodebaseState): SyncDiff {
  const l = codebaseLabel(local)
  const r = codebaseLabel(remote)
  const inSync = local.version === remote.version && local.release === remote.release && !local.dirty
  const deployedAt = remote.builtAt ? new Date(remote.builtAt).toISOString().slice(0, 16).replace('T', ' ') : null
  let sentence: string
  if (inSync) sentence = `In sync · server ${r}${deployedAt ? `, deployed ${deployedAt}` : ''}`
  else if (local.dirty && local.version === remote.version) {
    // same commit on both sides, but the working tree has uncommitted edits.
    // We deploy dirty trees, so the hub MAY already have them — git can't tell.
    sentence = deployedAt
      ? `You ${l} · hub built from ${r} at ${deployedAt}`
      : `You ${l} · uncommitted, not yet on server (${r})`
  } else sentence = `You ${l} · server ${r}${deployedAt ? `, deployed ${deployedAt}` : ''}`
  // direction: local version newer → deploy up; hub version newer → get down;
  // same version but not in sync (local dirty) → deploy up.
  let direction: SyncDirection = 'none'
  if (!inSync) { const c = cmpSemver(local.release, remote.release); direction = c < 0 ? 'down' : 'up' }
  return { inSync, sentence, localVersion: l, remoteVersion: r, direction }
}
