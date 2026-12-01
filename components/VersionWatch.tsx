'use client'
// ============================================================================
// components/VersionWatch.tsx — an open tab updates itself after a deploy.
//
// Tabs loaded before a deploy kept calling the old build's server actions ("Failed to find Server
// Action", 1 Dec 2026). This remembers the build the tab loaded with (GET /api/version: the deploy's
// stamp), checks again when the tab comes back into view or gets focus, and every 5 minutes. A new build:
// the tab reloads itself — unless there is unsaved text in the composer or any field, then one line at
// the top offers the reload instead, so a draft is never lost. A server action that fails with "Failed to
// find Server Action" runs the same check at once. Mounted once, in the root layout (Studio, CRM, canvas).
// ============================================================================
import { useEffect, useRef, useState } from 'react'

const EVERY_MS = 5 * 60_000
const buildOf = (v: { version: string | null; builtAt: string | null }) => (v.version ? `${v.version}@${v.builtAt ?? ''}` : null)

async function currentBuild(): Promise<string | null> {
  try {
    const r = await fetch('/api/version', { cache: 'no-store' })
    return r.ok ? buildOf(await r.json()) : null
  } catch { return null } // offline / server restarting: try again on the next check
}

/** Text the person typed and hasn't sent or saved: a textarea or text field changed from its starting
 *  value, or an editable element with focus. */
function unsavedText(): boolean {
  for (const el of Array.from(document.querySelectorAll('textarea'))) if (el.value.trim() && el.value !== el.defaultValue) return true
  for (const el of Array.from(document.querySelectorAll('input'))) {
    if (!/^(text|search|email|url|tel|number|)$/i.test(el.type)) continue
    if (el.value !== el.defaultValue && el.value.trim()) return true
  }
  const active = document.activeElement as HTMLElement | null
  return !!active?.isContentEditable && !!active.textContent?.trim()
}

export function VersionWatch() {
  const loaded = useRef<string | null | undefined>(undefined)
  const [offer, setOffer] = useState(false)

  useEffect(() => {
    let stopped = false
    const check = async () => {
      const now = await currentBuild()
      if (stopped || !now) return
      if (loaded.current === undefined) { loaded.current = now; return } // the build this tab loaded with
      if (!loaded.current) { loaded.current = now; return }
      if (now === loaded.current) return
      if (unsavedText()) setOffer(true)
      else window.location.reload()
    }
    void check()
    const onVisible = () => { if (document.visibilityState === 'visible') void check() }
    const onFocus = () => void check()
    // safety net: an old build's server action the new server doesn't have
    const stale = (msg: unknown) => /Failed to find Server Action|Server Action .* was not found/i.test(String(msg ?? ''))
    const onError = (e: ErrorEvent) => { if (stale(e.message) || stale(e.error?.message)) void check() }
    const onRejection = (e: PromiseRejectionEvent) => { if (stale((e.reason as Error)?.message ?? e.reason)) void check() }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onFocus)
    window.addEventListener('error', onError)
    window.addEventListener('unhandledrejection', onRejection)
    const timer = setInterval(() => void check(), EVERY_MS)
    return () => {
      stopped = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('error', onError)
      window.removeEventListener('unhandledrejection', onRejection)
    }
  }, [])

  if (!offer) return null
  return (
    <div
      role="status"
      style={{
        position: 'fixed', top: 0, left: 0, right: 0, zIndex: 2147483000,
        display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 12, padding: '8px 12px',
        background: '#111', color: '#fff', font: '13px/1.4 Inter, system-ui, sans-serif',
      }}
    >
      <span>New version</span>
      <button
        onClick={() => window.location.reload()}
        style={{ background: '#fff', color: '#111', border: 0, borderRadius: 6, padding: '4px 10px', font: 'inherit', fontWeight: 600, cursor: 'pointer' }}
      >
        Reload
      </button>
    </div>
  )
}
