// ============================================================================
// lib/auth-gate.ts — what needs the login (Step 2.4). proxy.ts asks this for
// every request; kept here so the rules are tested directly.
//
// awesome-ux.ch itself stays open (Ralph 2026-11-23): Studio, client pages,
// contact forms, agents, cron, the watchdog. Only the private parts need it:
//  · /crm — the CRM
//  · /api/admin/* — CRM data, mail, settings and keys, WhatsApp, Scout, media
//    except the two reads Studio makes for anyone who opens a session:
//    GET /api/admin/sessions/<id> and GET /api/admin/crm/sessions
// Through to those without the popup:
//  · everything, while the gate is off (lib/auth.ts authEnabled)
//  · the server's own callers: X-Oskar-Internal (agents' MCP calls, the
//    nightly audit, screenshots, the server's own fetches)
//  · the spoke: X-Oskar-Sync-Token on /api/admin/sync/*
// Everyone else answers the browser popup — the same login, from the same
// password file, as admin.html, crm.html and the session state files.
// ============================================================================

import { authEnabled, checkBasic, isInternal, isSyncCaller, INTERNAL_HEADER, SYNC_HEADER } from './auth'

export interface GateDecision { pass: boolean; why: string; api?: boolean; triedLogin?: boolean }

const PRIVATE = [/^\/crm(\/|$)/, /^\/api\/admin\//]
const STUDIO_READS = [/^\/api\/admin\/sessions\/[^/]+$/, /^\/api\/admin\/crm\/sessions$/]

export function gate(req: { method: string; pathname: string; header(name: string): string | null }): GateDecision {
  if (!authEnabled()) return { pass: true, why: 'gate off' }
  const p = req.pathname
  if (!PRIVATE.some(r => r.test(p))) return { pass: true, why: 'open' }
  if ((req.method === 'GET' || req.method === 'HEAD') && STUDIO_READS.some(r => r.test(p))) return { pass: true, why: 'studio read' }
  if (isInternal(req.header(INTERNAL_HEADER))) return { pass: true, why: 'internal' }
  if (p.startsWith('/api/admin/sync/') && isSyncCaller(req.header(SYNC_HEADER))) return { pass: true, why: 'sync' }
  const authorization = req.header('authorization')
  if (checkBasic(authorization)) return { pass: true, why: 'login' }
  return { pass: false, why: authorization ? 'wrong name or password' : 'login required', api: p.startsWith('/api/'), triedLogin: !!authorization }
}
