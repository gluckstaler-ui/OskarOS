// ============================================================================
// proxy.ts — the login gate (refactor Step 2.4). Next 16 runs it on Node for
// every request; the rules are in lib/auth-gate.ts. Off on a machine without
// OSKAR_AUTH_SECRET in its .env.local.
// ============================================================================
import { NextResponse, type NextRequest } from 'next/server'
import { gate } from './lib/auth-gate'
import { SESSION_COOKIE } from './lib/auth'

export function proxy(request: NextRequest) {
  const d = gate({
    method: request.method,
    pathname: request.nextUrl.pathname,
    header: n => request.headers.get(n),
    cookie: request.cookies.get(SESSION_COOKIE)?.value,
  })
  if (d.pass) return NextResponse.next()
  if (d.api) return NextResponse.json({ ok: false, error: 'login required' }, { status: 401 })
  const login = new URL('/login', request.url)
  login.searchParams.set('next', request.nextUrl.pathname + request.nextUrl.search)
  return NextResponse.redirect(login)
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
}
