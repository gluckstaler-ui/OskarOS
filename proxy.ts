// ============================================================================
// proxy.ts — the login gate (refactor Step 2.4). Next 16 runs it on Node for
// every request; the rules are in lib/auth-gate.ts. Off on a machine without
// OSKAR_AUTH_SECRET in its .env.local. A refusal is the browser's own login
// popup (HTTP Basic, realm "Restricted"), the same one LiteSpeed shows for
// admin.html and crm.html — one login for both, from one password file.
// ============================================================================
import { NextResponse, type NextRequest } from 'next/server'
import { gate } from './lib/auth-gate'
import { REALM } from './lib/auth'

export function proxy(request: NextRequest) {
  const d = gate({
    method: request.method,
    pathname: request.nextUrl.pathname,
    header: n => request.headers.get(n),
  })
  if (d.pass) return NextResponse.next()
  const headers = { 'WWW-Authenticate': `Basic realm="${REALM}", charset="UTF-8"` }
  if (d.api) return NextResponse.json({ ok: false, error: d.why }, { status: 401, headers })
  return new NextResponse(`<!doctype html><meta charset="utf-8"><title>Login</title><p>${d.why === 'login required' ? 'Login required.' : 'Wrong name or password.'} Reload the page to try again.</p>`, {
    status: 401, headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' },
  })
}

export const config = {
  // Next hands a route behind this file only the first 10 MB of a request (proxyClientMaxBodySize): a Photoshop file, a
  // large photo or a video never arrived, nor the pixels of a Camera Raw save. The four that take files are open in lib/auth-gate.ts anyway, so they go
  // around it (18 Dec 2026).
  matcher: ['/((?!_next/static|_next/image|favicon.ico|api/upload$|api/edit-image$|api/generate-image$|api/mcp/image-ops$).*)'],
}
