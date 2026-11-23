'use client'
// /login — Ralph and Fil sign in here (refactor Step 2.4). Plain on purpose:
// the app's own tokens (globals.css), one form, back to where you were going.
import { Suspense, useState } from 'react'
import { useSearchParams } from 'next/navigation'

function LoginForm() {
  const next = useSearchParams().get('next') || '/'
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    const r = await fetch('/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, password }),
    }).catch(() => null)
    if (r?.ok) { window.location.href = next.startsWith('/') && !next.startsWith('//') ? next : '/'; return }
    setError(r ? ((await r.json().catch(() => null))?.error ?? 'Login failed') : 'Oskar did not answer')
    setBusy(false)
  }

  const field: React.CSSProperties = {
    width: '100%', padding: '10px 12px', borderRadius: 8, fontSize: 14,
    background: 'var(--bg-app)', color: 'var(--text-main)', border: '1px solid var(--border-strong)', outline: 'none',
  }
  return (
    <form onSubmit={submit} style={{ width: 320, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ fontFamily: 'var(--font-display)', fontSize: 22, fontWeight: 600, color: 'var(--text-main)', marginBottom: 8 }}>Oskar</div>
      <label style={{ fontSize: 12, color: 'var(--text-muted)' }}>Name
        <input style={{ ...field, marginTop: 6 }} value={name} onChange={e => setName(e.target.value)} autoComplete="username" autoFocus required />
      </label>
      <label style={{ fontSize: 12, color: 'var(--text-muted)' }}>Password
        <input style={{ ...field, marginTop: 6 }} type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" required />
      </label>
      {error && <div role="alert" style={{ fontSize: 13, color: '#f87171' }}>{error}</div>}
      <button type="submit" disabled={busy} style={{
        marginTop: 4, padding: '10px 12px', borderRadius: 8, fontSize: 14, fontWeight: 600, cursor: busy ? 'default' : 'pointer',
        background: 'var(--accent)', color: 'var(--text-on-brand)', border: 'none', opacity: busy ? 0.6 : 1,
      }}>{busy ? 'Signing in…' : 'Sign in'}</button>
    </form>
  )
}

export default function LoginPage() {
  return (
    <main style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: 'var(--bg-app)', fontFamily: 'var(--font-sans)' }}>
      <Suspense><LoginForm /></Suspense>
    </main>
  )
}
