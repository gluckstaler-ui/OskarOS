'use client'
// ============================================================================
// components/canvas/MeasureRequests.tsx — measuring pages for the server, from this tab.
//
// A server job (an agent's canvas_open, design_compare, a design system built after a card answer)
// publishes `canvas_measure_request` on the session bus (lib/canvas/measure-jobs.ts). The first Oskar tab
// to claim it opens the page in its measuring window (lib/canvas/measure-client.ts). When the browser
// refuses a window no click asked for, this bar asks for the click. It also shows the measuring as it goes.
// Mounted once per tab: Studio (app/page.tsx) and the canvas (CanvasHost).
// ============================================================================
import { useEffect, useState } from 'react'
import { subscribeApiEvents } from '@/lib/api-events-bus'
import { MeasureBlocked, askForClick, onMeasureAsk, runMeasure, type MeasureAsk } from '@/lib/canvas/measure-client'
import type { MeasureRequest } from '@/lib/canvas/measure-types'

export function MeasureRequests({ sessionId }: { sessionId: string }) {
  const [ask, setAsk] = useState<MeasureAsk | null>(null)
  const [line, setLine] = useState('')

  useEffect(() => onMeasureAsk(setAsk), [])

  useEffect(
    () =>
      subscribeApiEvents(sessionId, (ev) => {
        let d: Record<string, unknown>
        try { d = JSON.parse(ev.data) } catch { return }
        if (d.type !== 'canvas_measure_request') return
        const req = d as unknown as MeasureRequest
        void (async () => {
          const r = await fetch('/api/canvas/measure', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ claim: req.jobId }) })
          const { claimed } = (await r.json().catch(() => ({}))) as { claimed?: boolean }
          if (!claimed) return // another tab measures it
          try {
            setLine(req.label)
            await runMeasure(req, setLine).catch((e) => (e instanceof MeasureBlocked ? askForClick(req, setLine) : Promise.reject(e)))
            setLine('')
          } catch (e) {
            setLine(`Couldn't measure: ${e instanceof Error ? e.message : String(e)}`)
            setTimeout(() => setLine(''), 8000)
          }
        })()
      }),
    [sessionId],
  )

  if (!ask && !line) return null
  return (
    <div
      role="status"
      style={{
        position: 'fixed', left: '50%', bottom: 24, transform: 'translateX(-50%)', zIndex: 2147483000,
        display: 'flex', alignItems: 'center', gap: 12, padding: '10px 12px 10px 16px',
        background: '#111', color: '#fff', borderRadius: 8, font: '13px/1.4 Inter, system-ui, sans-serif',
        boxShadow: '0 6px 24px rgba(0,0,0,.25)', maxWidth: 'min(720px, calc(100vw - 32px))',
      }}
    >
      <span>{ask ? `${ask.req.label}: the page measures itself in its own window. Your browser needs a click to open it.` : line}</span>
      {ask && (
        <button
          onClick={() => void ask.run().catch((e) => setLine(`Couldn't measure: ${e instanceof Error ? e.message : String(e)}`))}
          style={{ background: '#fff', color: '#111', border: 0, borderRadius: 6, padding: '6px 12px', font: 'inherit', fontWeight: 600, cursor: 'pointer' }}
        >
          Measure
        </button>
      )}
    </div>
  )
}
