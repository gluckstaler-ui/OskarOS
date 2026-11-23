// POST /api/auth/login { name, password } → sets the login cookie (Step 2.4).
// Wrong name or password → 401 after the same argon2 work (no hint which).
import { NextRequest, NextResponse } from 'next/server'
import { authEnabled, checkLogin, makeSessionCookie, SESSION_COOKIE } from '@/lib/auth'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  if (!authEnabled()) return NextResponse.json({ ok: true, user: null, note: 'login is off on this machine' })
  const body = (await req.json().catch(() => null)) as { name?: string; password?: string } | null
  const user = checkLogin(String(body?.name ?? ''), String(body?.password ?? ''))
  if (!user) return NextResponse.json({ ok: false, error: 'Name or password is wrong' }, { status: 401 })
  const { value, maxAge } = makeSessionCookie(user)
  const res = NextResponse.json({ ok: true, user })
  res.cookies.set(SESSION_COOKIE, value, {
    httpOnly: true, sameSite: 'lax', path: '/', maxAge,
    secure: req.nextUrl.protocol === 'https:' || req.headers.get('x-forwarded-proto') === 'https',
  })
  return res
}
