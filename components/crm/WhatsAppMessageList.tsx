'use client'

// ============================================================================
// WhatsAppMessageList — middle-column view under the triage "WhatsApp" filter.
//
// Ralph 2026-06-01 — renders messages BUNDLED BY SENDER (prospect/company)
// with collapsible groups. Was: flat one-row-per-message timeline that buried
// the second sender under 268 rows of the chattiest one. Now: each prospect
// is one collapsible block; click the header to expand/collapse; click any
// inner message to open that prospect's detail panel.
//
// Default state: all groups collapsed. The header shows count + latest snippet
// so triage is one-glance. Expanding shows every message from that sender,
// newest first.
// ============================================================================

import { useMemo, useState, useCallback, type ReactNode } from 'react'
import { MessageCircle, ChevronRight, ChevronDown, Clock, X } from 'lucide-react'
import { useScheduledSends, nextFullHour, localStamp } from './useScheduledSends'
import type { Prospect } from '@/lib/crm-store'
import type { CrmActivity } from '@/app/crm/crm-data'

// Render message text with clickable hyperlinks — split on http(s) URLs, wrap
// each in an <a>; stopPropagation so a link click doesn't open the lead detail.
const URL_RE = /(https?:\/\/[^\s]+)/g
function linkify(text: string): ReactNode {
  return text.split(URL_RE).map((part, i) =>
    /^https?:\/\//.test(part) ? (
      <a
        key={i}
        href={part}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => e.stopPropagation()}
        style={{ color: '#25D366', textDecoration: 'underline', wordBreak: 'break-all' }}
      >
        {part}
      </a>
    ) : (
      part
    ),
  )
}

interface Props {
  activities: CrmActivity[]
  prospects: Prospect[]
  onSelectProspect: (id: string) => void
  loading?: boolean
}

function timeAgo(ts: string | null | undefined): string {
  if (!ts) return ''
  const then = new Date(ts).getTime()
  if (!Number.isFinite(then)) return ''
  const mins = Math.max(0, Math.round((Date.now() - then) / 60_000))
  if (mins < 60) return `${mins}m`
  const hrs = Math.round(mins / 60)
  if (hrs < 24) return `${hrs}h`
  return `${Math.round(hrs / 24)}d`
}

interface SenderGroup {
  prospectId: string
  company: string
  messages: CrmActivity[]   // newest first
  latestTs: string
}

export function WhatsAppMessageList({ activities, prospects, onSelectProspect, loading }: Props) {
  const byId = useMemo(() => {
    const m = new Map<string, Prospect>()
    for (const p of prospects) m.set(p.id, p)
    return m
  }, [prospects])

  // Group WhatsApp In/Out messages by prospect_id. Sort messages within each
  // group newest-first; then sort groups by their newest-message timestamp.
  const groups = useMemo<SenderGroup[]>(() => {
    const map = new Map<string, SenderGroup>()
    for (const a of activities || []) {
      if (a.type !== 'WhatsApp In' && a.type !== 'WhatsApp Out') continue
      let g = map.get(a.prospect_id)
      if (!g) {
        g = {
          prospectId: a.prospect_id,
          company: byId.get(a.prospect_id)?.company || a.prospect_id,
          messages: [],
          latestTs: '',
        }
        map.set(a.prospect_id, g)
      }
      g.messages.push(a)
    }
    const arr = Array.from(map.values()).map((g) => {
      const sorted = g.messages.slice().sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''))
      return { ...g, messages: sorted, latestTs: sorted[0]?.timestamp || '' }
    })
    arr.sort((a, b) => b.latestTs.localeCompare(a.latestTs))
    return arr
  }, [activities, byId])

  const totalMessages = useMemo(() => groups.reduce((s, g) => s + g.messages.length, 0), [groups])

  // expandedSenders is a Set of prospect_ids currently expanded.
  // Default: all collapsed (user clicks to drill in).
  const [expandedSenders, setExpandedSenders] = useState<Set<string>>(() => new Set())

  const toggle = useCallback((prospectId: string) => {
    setExpandedSenders((prev) => {
      const next = new Set(prev)
      if (next.has(prospectId)) next.delete(prospectId)
      else next.add(prospectId)
      return next
    })
  }, [])

  const expandAll = useCallback(() => {
    setExpandedSenders(new Set(groups.map((g) => g.prospectId)))
  }, [groups])

  const collapseAll = useCallback(() => {
    setExpandedSenders(new Set())
  }, [])

  // Reply box state, keyed by prospect_id. These are known leads, so the reply
  // POSTs with prospect_id — the route sends via WhatsApp AND logs a
  // `WhatsApp Out` activity (shows in-thread on the next data refresh).
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({})
  const [replyBusy, setReplyBusy] = useState<Record<string, 'sending' | 'sent' | 'error'>>({})

  // Scheduled sends (Ralph 2026-08-22): the time picker + SCHEDULE button are
  // ALWAYS visible under the reply box; SCHEDULE is a toggle (pending → cancel).
  // Fires later through the same wa-outbound route (node-local).
  const { scheduled, schedule, cancel } = useScheduledSends('whatsapp')
  const [schedTimes, setSchedTimes] = useState<Record<string, string>>({}) // prospect_id → datetime-local value

  const scheduleReply = useCallback(async (prospectId: string) => {
    const text = (replyDrafts[prospectId] || '').trim()
    const sendAt = schedTimes[prospectId] || nextFullHour()
    if (!text) return
    try {
      await schedule({ prospect_id: prospectId, body: text, send_at: sendAt })
      setReplyDrafts((prev) => ({ ...prev, [prospectId]: '' }))
    } catch (err) {
      alert('Schedule failed: ' + (err instanceof Error ? err.message : String(err)))
    }
  }, [replyDrafts, schedTimes, schedule])

  const sendReply = useCallback(async (prospectId: string) => {
    const text = (replyDrafts[prospectId] || '').trim()
    if (!text || replyBusy[prospectId] === 'sending') return
    setReplyBusy((prev) => ({ ...prev, [prospectId]: 'sending' }))
    try {
      const res = await fetch('/api/admin/crm/activities/wa-outbound', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prospect_id: prospectId, body: text }),
      })
      const sent = (await res.json().catch(() => ({}))) as { error?: string; recorded?: boolean }
      if (!res.ok) throw new Error(sent.error || `HTTP ${res.status}`)
      // Sent, but its timeline row failed (Step 1.5): tell, never resend.
      if (sent.recorded === false) alert('WhatsApp sent — but not recorded in the timeline.')
      setReplyDrafts((prev) => ({ ...prev, [prospectId]: '' }))
      setReplyBusy((prev) => ({ ...prev, [prospectId]: 'sent' }))
    } catch (err) {
      setReplyBusy((prev) => ({ ...prev, [prospectId]: 'error' }))
      alert('WhatsApp reply failed: ' + (err instanceof Error ? err.message : String(err)))
    }
  }, [replyDrafts, replyBusy])

  return (
    <div className="fp-list-card" aria-busy={loading}>
      {/* Filippo 2026-07-13: buttons RIGHT of the title, one line — polar's
          `.title { flex: 1 0 100% }` would wrap them below; inline overrides. */}
      <div className="fp-list-head" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'nowrap' }}>
        <div className="title" style={{ flex: '0 1 auto' }}>
          <MessageCircle width={14} height={14} style={{ verticalAlign: '-2px', marginRight: 6, color: '#25D366' }} />
          WhatsApp · {groups.length} {groups.length === 1 ? 'sender' : 'senders'} · {totalMessages} {totalMessages === 1 ? 'message' : 'messages'}
        </div>
        {/* Bulk expand/collapse toggle */}
        {groups.length > 1 && (
          <button
            type="button"
            onClick={expandedSenders.size === groups.length ? collapseAll : expandAll}
            style={{
              background: 'transparent',
              border: '1px solid var(--border-card)',
              color: 'var(--text-muted)',
              padding: '3px 10px',
              borderRadius: 6,
              fontSize: 10,
              fontFamily: "'JetBrains Mono', monospace",
              textTransform: 'uppercase',
              letterSpacing: '0.06em',
              cursor: 'pointer',
            }}
            title={expandedSenders.size === groups.length ? 'Collapse all senders' : 'Expand all senders'}
          >
            {expandedSenders.size === groups.length ? 'Collapse all' : 'Expand all'}
          </button>
        )}
      </div>
      <div className="fp-list-scroll">
        {groups.length === 0 && (
          <div style={{ padding: '32px 18px', color: 'var(--text-muted)', fontSize: 13, textAlign: 'center' }}>
            No WhatsApp messages yet.
          </div>
        )}
        {groups.map((g) => {
          const isExpanded = expandedSenders.has(g.prospectId)
          const draft = replyDrafts[g.prospectId] || ''
          const busy = replyBusy[g.prospectId]
          const canSend = !!draft.trim() && busy !== 'sending'
          const latest = g.messages[0]
          const latestIsInbound = latest?.type === 'WhatsApp In'
          const latestBody = (latest?.notes || latest?.subject || '').trim() || '(empty)'

          return (
            <div key={g.prospectId} style={{ borderBottom: '1px solid var(--border-card)' }}>
              {/* Group header — click to toggle collapse */}
              <button
                type="button"
                onClick={() => toggle(g.prospectId)}
                style={{
                  display: 'grid',
                  gridTemplateColumns: '20px 1fr auto',
                  gap: 12,
                  alignItems: 'center',
                  width: '100%',
                  padding: '12px 18px',
                  background: isExpanded ? 'color-mix(in srgb, var(--brand-amber, #e89e16) 6%, transparent)' : 'transparent',
                  border: 'none',
                  textAlign: 'left',
                  cursor: 'pointer',
                  color: 'var(--text-main)',
                  fontFamily: 'inherit',
                  transition: 'background 0.12s ease',
                }}
              >
                {/* Disclosure arrow */}
                <span style={{ display: 'inline-flex', justifyContent: 'center', alignItems: 'center', color: 'var(--text-muted)' }}>
                  {isExpanded
                    ? <ChevronDown width={14} height={14} />
                    : <ChevronRight width={14} height={14} />}
                </span>

                {/* Sender name + meta */}
                <div style={{ minWidth: 0 }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      fontSize: 13,
                      fontWeight: 600,
                      color: 'var(--text-main)',
                      marginBottom: 2,
                    }}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{g.company}</span>
                    {prospects.find((p) => p.id === g.prospectId)?.auto_respond && (
                      <span title="Consular Autopilot — antwortet selbstständig" style={{ flexShrink: 0 }}>✨</span>
                    )}
                    <span
                      style={{
                        fontFamily: "'JetBrains Mono', monospace",
                        fontSize: 9,
                        fontWeight: 700,
                        letterSpacing: '0.06em',
                        textTransform: 'uppercase',
                        color: '#25D366',
                        background: 'rgba(37,211,102,0.10)',
                        padding: '1px 6px',
                        borderRadius: 4,
                      }}
                    >
                      {g.messages.length}×
                    </span>
                  </div>
                  {/* Show latest snippet only when collapsed — once expanded, the
                      first row below IS the latest, so this would be duplication. */}
                  {!isExpanded && (
                    <div
                      style={{
                        fontSize: 12,
                        color: 'var(--text-muted)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        fontStyle: latestBody === '[empty message]' || latestBody === '(empty)' ? 'italic' : 'normal',
                      }}
                    >
                      <span style={{ color: latestIsInbound ? '#25D366' : 'var(--text-dim)', marginRight: 6 }}>
                        {latestIsInbound ? '←' : '→'}
                      </span>
                      {latestBody}
                    </div>
                  )}
                </div>

                {/* Time of latest message */}
                <span
                  style={{
                    fontFamily: "'JetBrains Mono', monospace",
                    fontSize: 11,
                    color: 'var(--text-dim)',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {timeAgo(g.latestTs)}
                </span>
              </button>

              {/* Reply box — pinned to the top of the expanded conversation.
                  Sends a WhatsApp to this lead and logs a WhatsApp Out activity. */}
              {isExpanded && (
                <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', padding: '10px 18px 10px 38px', borderTop: '1px solid color-mix(in srgb, var(--border-card) 50%, transparent)' }}>
                  <textarea
                    value={draft}
                    onChange={(e) => setReplyDrafts((prev) => ({ ...prev, [g.prospectId]: e.target.value }))}
                    // Enter sends on a keyboard only: on a phone, Return IS Enter
                    // and would fire a half-typed message (Ralph 2026-11-04).
                    onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !window.matchMedia('(pointer: coarse)').matches) { e.preventDefault(); void sendReply(g.prospectId) } }}
                    placeholder={`Reply to ${g.company} on WhatsApp…`}
                    rows={4}
                    style={{
                      flex: 1, resize: 'vertical', minHeight: 88, maxHeight: 220,
                      padding: '8px 10px', fontSize: 12, lineHeight: 1.4, fontFamily: 'inherit',
                      color: 'var(--text-main)', background: 'var(--bg-app)',
                      border: '1px solid var(--border-card)', borderRadius: 8, outline: 'none',
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => { void sendReply(g.prospectId) }}
                    disabled={!canSend}
                    style={{
                      flexShrink: 0, padding: '8px 14px', borderRadius: 8, border: 'none',
                      background: '#25D366', color: '#06281a', fontSize: 11, fontWeight: 800,
                      letterSpacing: '0.04em', textTransform: 'uppercase',
                      cursor: canSend ? 'pointer' : 'default', opacity: canSend ? 1 : 0.5,
                    }}
                  >
                    {busy === 'sending' ? 'Sending…' : 'Send'}
                  </button>
                  {busy === 'sent' && !draft.trim() && (
                    <span style={{ alignSelf: 'center', fontSize: 11, color: '#25D366', fontWeight: 700 }}>✓ Sent</span>
                  )}
                </div>
              )}
              {isExpanded && (() => {
                const pendingMine = scheduled.find((s) => s.prospect_id === g.prospectId && s.status === 'pending')
                return (
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '0 18px 10px 38px' }}>
                    <input
                      type="datetime-local"
                      value={schedTimes[g.prospectId] || nextFullHour()}
                      min={localStamp(new Date())}
                      disabled={!!pendingMine}
                      onChange={(e) => setSchedTimes((prev) => ({ ...prev, [g.prospectId]: e.target.value }))}
                      style={{
                        padding: '6px 10px', fontSize: 12, fontFamily: "'JetBrains Mono', monospace",
                        color: 'var(--text-main)', background: 'var(--bg-app)',
                        border: '1px solid var(--border-card)', borderRadius: 8, outline: 'none',
                        opacity: pendingMine ? 0.5 : 1,
                      }}
                    />
                    {pendingMine ? (
                      <button
                        type="button"
                        onClick={() => { void cancel(pendingMine.id) }}
                        title="Cancel scheduled send"
                        style={{
                          padding: '7px 14px', borderRadius: 8, border: '1px solid #e8331c',
                          background: 'transparent', color: 'var(--text-main)', fontSize: 11, fontWeight: 800,
                          letterSpacing: '0.04em', textTransform: 'uppercase', cursor: 'pointer',
                          display: 'inline-flex', alignItems: 'center', gap: 5,
                        }}
                      >
                        <Clock width={12} height={12} /> {new Date(pendingMine.send_at).toLocaleString('de-CH', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} — Cancel
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => { void scheduleReply(g.prospectId) }}
                        disabled={!draft.trim()}
                        title="Sends automatically at the chosen time — from this machine"
                        style={{
                          padding: '7px 14px', borderRadius: 8, border: 'none',
                          background: '#25D366', color: '#06281a', fontSize: 11, fontWeight: 800,
                          letterSpacing: '0.04em', textTransform: 'uppercase',
                          cursor: draft.trim() ? 'pointer' : 'default', opacity: draft.trim() ? 1 : 0.5,
                          display: 'inline-flex', alignItems: 'center', gap: 5,
                        }}
                      >
                        <Clock width={12} height={12} /> WhatsApp planen
                      </button>
                    )}
                  </div>
                )
              })()}
              {isExpanded && scheduled.filter((s) => s.prospect_id === g.prospectId && s.status !== 'pending').map((s) => (
                <div key={s.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '0 18px 8px 38px', fontSize: 11.5, color: 'var(--text-muted)' }}>
                  <span style={{ color: s.status === 'failed' ? '#e8331c' : s.status === 'sent' ? '#25D366' : 'var(--brand-amber, #e89e16)' }}>
                    {s.status === 'failed' ? '✗' : s.status === 'sent' ? '✓' : '⏱'}
                  </span>
                  <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 10.5, whiteSpace: 'nowrap' }}>
                    {new Date(s.send_at).toLocaleString('de-CH', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                  </span>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>{s.body}</span>
                  {s.status === 'failed' && <span style={{ color: '#e8331c', whiteSpace: 'nowrap' }}>{s.error}</span>}
                  {s.status !== 'sending' && (
                    <button
                      type="button"
                      onClick={() => { void cancel(s.id) }}
                      title={s.status === 'pending' ? 'Cancel scheduled send' : 'Dismiss'}
                      style={{ marginLeft: 'auto', flexShrink: 0, background: 'transparent', border: '1px solid var(--border-card)', color: 'var(--text-muted)', borderRadius: 4, width: 20, height: 20, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', padding: 0 }}
                    >
                      <X width={11} height={11} />
                    </button>
                  )}
                </div>
              ))}

              {/* Expanded message rows — click any to open that prospect detail. */}
              {isExpanded && g.messages.map((m) => {
                const isInbound = m.type === 'WhatsApp In'
                const body = (m.notes || m.subject || '').trim() || '(empty)'
                return (
                  <div
                    key={m.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => onSelectProspect(m.prospect_id || g.prospectId)}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '20px 32px 1fr auto',
                      gap: 12,
                      alignItems: 'start',
                      width: '100%',
                      padding: '10px 18px 10px 18px',
                      paddingLeft: 38,  // indent under the group's chevron
                      background: 'transparent',
                      border: 'none',
                      borderTop: '1px solid color-mix(in srgb, var(--border-card) 50%, transparent)',
                      textAlign: 'left',
                      cursor: 'pointer',
                      color: 'var(--text-main)',
                      fontFamily: 'inherit',
                    }}
                  >
                    <span></span>
                    <span
                      style={{
                        fontFamily: "'JetBrains Mono', monospace",
                        fontSize: 14,
                        fontWeight: 700,
                        color: isInbound ? '#25D366' : 'var(--text-dim)',
                        textAlign: 'center',
                        lineHeight: 1.3,
                      }}
                      title={isInbound ? 'Inbound' : 'Outbound'}
                    >
                      {isInbound ? '←' : '→'}
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: 12,
                          color: 'var(--text-main)',
                          lineHeight: 1.4,
                          whiteSpace: 'pre-wrap',
                          wordBreak: 'break-word',
                          fontStyle: body === '[empty message]' || body === '(empty)' ? 'italic' : 'normal',
                        }}
                      >
                        {linkify(body)}
                      </div>
                    </div>
                    <span
                      style={{
                        fontFamily: "'JetBrains Mono', monospace",
                        fontSize: 11,
                        color: 'var(--text-dim)',
                        fontVariantNumeric: 'tabular-nums',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {timeAgo(m.timestamp)}
                    </span>
                  </div>
                )
              })}
            </div>
          )
        })}
      </div>
    </div>
  )
}
