// ============================================================================
// lib/auth-gate.ts — who gets through without logging in (Step 2.4). proxy.ts
// asks this for every request; kept here so the rules are tested directly.
//
// Through without a login:
//  · everything, while the gate is off (no OSKAR_AUTH_SECRET on this machine)
//  · static files (a path with an extension outside /api/): client previews,
//    scripts, images. On the hub LiteSpeed serves public/ before Node anyway;
//    its .htaccess guards admin.html, crm.html and the session state files.
//  · /login and /api/auth/* (the login itself)
//  · GET /api/dream — ops/oskar-check.sh restarts Oskar when it is not 200
//  · the public contact forms of client sites (/api/<site>-contact) and the
//    Barbazza feed (/api/barbazza-fb-latest)
//  · /api/cron/* — guarded by its own CRON_SECRET bearer
//  · the server's own callers: X-Oskar-Internal (agents' MCP calls carry it
//    from lib/mcp-config.ts; screenshots and the server's own fetches too)
//  · the spoke's sync calls: X-Oskar-Sync-Token on /api/admin/sync/{state,apply}
//  · a valid login cookie
// Everything else: an API call gets 401, a page goes to /login?next=…
// ============================================================================

import { authEnabled, isInternal, isSyncCaller, readSessionCookie, INTERNAL_HEADER, SYNC_HEADER } from './auth'

export interface GateDecision { pass: boolean; why: string; api?: boolean }

const PUBLIC_API = [
  /^\/api\/auth\//,
  /^\/api\/[a-z0-9-]+-contact(\/|$)/,
  /^\/api\/barbazza-fb-latest(\/|$)/,
  /^\/api\/cron\//,
]

export function gate(req: { method: string; pathname: string; header(name: string): string | null; cookie: string | undefined }): GateDecision {
  if (!authEnabled()) return { pass: true, why: 'gate off' }
  const p = req.pathname
  const api = p.startsWith('/api/')
  if (p.startsWith('/_next/') || (!api && /\/[^/]+\.[a-z0-9]{1,8}$/i.test(p))) return { pass: true, why: 'static' }
  if (p === '/login') return { pass: true, why: 'login page' }
  if (p === '/api/dream' && (req.method === 'GET' || req.method === 'HEAD')) return { pass: true, why: 'watchdog' }
  if (PUBLIC_API.some(r => r.test(p))) return { pass: true, why: 'public' }
  if (isInternal(req.header(INTERNAL_HEADER))) return { pass: true, why: 'internal' }
  if (/^\/api\/admin\/sync\/(state|apply)$/.test(p) && isSyncCaller(req.header(SYNC_HEADER))) return { pass: true, why: 'sync' }
  if (readSessionCookie(req.cookie)) return { pass: true, why: 'login' }
  return { pass: false, why: 'no login', api }
}
