// ============================================================================
// lib/wa-inbound-dispatch.ts — inbound-message → CRM activity row
// WP-CRM-F19 (Ralph 2026-05-25)
//
// Extracted from app/api/admin/crm/activities/wa-inbound/route.ts during the
// bridge→runtime merge. Both the HTTP route (kept for e2e tests) and the
// in-process WhatsApp runtime call this function directly, so there's only
// one code path for "decide which lead an incoming WhatsApp message belongs
// to and write its activity row."
//
// Unmatched senders (phone not in CRM) are stashed in
// public/_whatsapp/unmatched.jsonl for later triage. We do NOT auto-create
// prospect rows from unknown senders — that's a manual call.
// ============================================================================
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { join } from 'path'
import { readSheet, updateProspect, appendActivity, updateActivity, updateMediaByMessageId, normalizeWhatsAppNumber } from './crm-store'
import { UNDECRYPTED_PLACEHOLDER } from './wa-routing.mjs'

export interface InboundPayload {
  phone?: string
  body?: string
  wa_message_id?: string
  timestamp?: string | number
  push_name?: string
  media_path?: string
  media_mime?: string
}

export interface InboundResult {
  matched: boolean
  stashed?: boolean
  prospect_id?: string
  activity_id?: string
  error?: string
}

const UNMATCHED_DIR = join(process.cwd(), 'public', '_whatsapp')
const UNMATCHED_PATH = join(UNMATCHED_DIR, 'unmatched.jsonl')

// ─── The unmatched buffer: every write is read → .tmp → rename (Step 1.6) ────
// Synchronous end to end, so nothing else in this process writes between the
// read and the rename, and a crash leaves the old file or the new one, never
// half of either. (Before, a rewrite that awaited between its read and its
// write could drop a message that was stashed in between.)

function writeUnmatchedAtomically(content: string): void {
  if (!existsSync(UNMATCHED_DIR)) mkdirSync(UNMATCHED_DIR, { recursive: true })
  const tmp = `${UNMATCHED_PATH}.tmp`
  writeFileSync(tmp, content, 'utf8')
  renameSync(tmp, UNMATCHED_PATH)
}

/** Add one message to public/_whatsapp/unmatched.jsonl. */
export function appendUnmatched(entry: Record<string, unknown>): void {
  const current = existsSync(UNMATCHED_PATH) ? readFileSync(UNMATCHED_PATH, 'utf8') : ''
  const sep = current && !current.endsWith('\n') ? '\n' : ''
  writeUnmatchedAtomically(current + sep + JSON.stringify(entry) + '\n')
}

/** Rewrite the buffer keeping the lines `keep` says yes to. Unparseable lines
 *  are always kept. Returns how many lines were dropped. */
export function rewriteUnmatched(keep: (entry: Record<string, unknown>) => boolean): number {
  if (!existsSync(UNMATCHED_PATH)) return 0
  const lines = readFileSync(UNMATCHED_PATH, 'utf8').split('\n').filter(l => l.trim())
  const kept = lines.filter(line => {
    try { return keep(JSON.parse(line) as Record<string, unknown>) } catch { return true }
  })
  if (kept.length === lines.length) return 0
  writeUnmatchedAtomically(kept.length ? kept.join('\n') + '\n' : '')
  return lines.length - kept.length
}

/** The sender edited a message: the row with that id, or its line in unmatched.jsonl, takes the new text. */
export async function applyMessageEdit(wa_message_id: string, text: string): Promise<'row' | 'unmatched' | null> {
  if (!wa_message_id || !text) return null
  const row = await updateMediaByMessageId(wa_message_id, '', '')   // no media given: it only finds the row
  if (row) {
    if (row.notes !== text) await updateActivity(row.id, { notes: text })
    return 'row'
  }
  if (!existsSync(UNMATCHED_PATH)) return null
  let found = false
  const lines = readFileSync(UNMATCHED_PATH, 'utf8').split('\n').filter(l => l.trim()).map(line => {
    try {
      const e = JSON.parse(line) as Record<string, unknown>
      if (e.wa_message_id !== wa_message_id) return line
      found = true
      return JSON.stringify({ ...e, body: text })
    } catch { return line }
  })
  if (!found) return null
  writeUnmatchedAtomically(lines.join('\n') + '\n')
  return 'unmatched'
}

function isoFromTs(ts: string | number | undefined): string {
  if (!ts) return new Date().toISOString()
  if (typeof ts === 'number') return new Date(ts * 1000).toISOString()
  const n = Number(ts)
  if (Number.isFinite(n) && n > 1_000_000_000) return new Date(n * 1000).toISOString()
  return ts
}

export async function dispatchInboundToCrm(payload: InboundPayload): Promise<InboundResult> {
  const incomingPhone = normalizeWhatsAppNumber(payload.phone)
  if (!incomingPhone) {
    return { matched: false, error: 'phone required' }
  }

  // O(N) prospect scan. Fine for 30–50 leads; would be a hash lookup at
  // 1000+ scale. Indexing belongs in a future crm-store refactor, not here.
  const prospects = readSheet()
  let matched: { id: string } | null = null
  for (const p of prospects) {
    if (normalizeWhatsAppNumber(p.phone) === incomingPhone) {
      matched = { id: p.id }
      break
    }
  }

  const timestamp = isoFromTs(payload.timestamp)
  const hasMedia = !!payload.media_path
  const hasMime = !!payload.media_mime
  const rawText = (payload.body ?? '').trim()
  // Caption present → use it. Otherwise:
  //  - Media downloaded → empty text; UI renders thumbnail/audio/etc.
  //  - Media node present but download failed/skipped → '[Media — not imported]'
  //  - No media node and no text → '[empty message]'.
  const text =
    rawText  ? rawText
    : hasMedia ? ''
    : hasMime  ? '[Media — not imported]'
    :            '[empty message]'

  if (!matched) {
    try {
      // The real message after a failed decrypt takes the place of its placeholder.
      if (payload.wa_message_id && text !== UNDECRYPTED_PLACEHOLDER) {
        rewriteUnmatched(e => !(e.wa_message_id === payload.wa_message_id && e.body === UNDECRYPTED_PLACEHOLDER))
      }
      appendUnmatched({
        phone: incomingPhone,
        push_name: payload.push_name ?? null,
        body: text,
        wa_message_id: payload.wa_message_id ?? null,
        media_path: payload.media_path ?? null,
        media_mime: payload.media_mime ?? null,
        timestamp,
      })
    } catch (err) {
      console.warn('[wa-inbound-dispatch] unmatched.jsonl write failed:', err)
    }
    return { matched: false, stashed: true }
  }

  // Ralph 2026-05-25 · #1 · reply-based snooze auto-promote.
  // If the matched prospect is in 'Awaiting reply' state, an inbound message
  // means "they replied" — flip the status back to 'To do' and write a
  // status_changed audit row so the timeline shows the transition. The
  // existing prospects array is already loaded above.
  const fullProspect = prospects.find(p => p.id === matched.id)
  if (fullProspect && fullProspect.status === 'Awaiting reply') {
    const prevStatus = fullProspect.status
    try {
      await updateProspect(matched.id, { status: 'To do' })
      await appendActivity({
        prospect_id: matched.id,
        type: 'status_changed',
        icon: 'message-circle',
        color: '#25D366',
        notes: `${prevStatus} → To do (they replied)`,
        timestamp,
      })
    } catch (err) {
      // Non-fatal — log + continue. The WhatsApp In activity below still lands.
      console.warn('[wa-inbound-dispatch] reply-snooze auto-promote failed:', err)
    }
  }

  // Matched — write WhatsApp In activity. appendActivity dedups on
  // (wa_message_id, prospect_id) so bridge replays are safe.
  // If crm.db refuses the row (Step 1.6: writes throw now), the message is
  // PARKED in the unmatched buffer instead of lost: it shows in the unmatched
  // banner, and promoteUnmatchedForPhone files it onto the lead later.
  let activity: Awaited<ReturnType<typeof appendActivity>>
  try {
    activity = await appendActivity({
      prospect_id: matched.id,
      type: 'WhatsApp In',
      icon: 'message-circle',
      color: '#25D366',
      notes: text,
      wa_message_id: payload.wa_message_id ?? '',
      media_path: payload.media_path ?? '',
      media_mime: payload.media_mime ?? '',
      timestamp,
    })
    // appendActivity returned the row that was already there for this id. When that row is the placeholder of a
    // failed decrypt and this is the real message (the sender's phone sent it again), the row takes the real content.
    if (activity.notes === UNDECRYPTED_PLACEHOLDER && text !== UNDECRYPTED_PLACEHOLDER) {
      activity = (await updateActivity(activity.id, { notes: text })) ?? activity
      if (payload.media_path && payload.wa_message_id) {
        activity = (await updateMediaByMessageId(payload.wa_message_id, payload.media_path, payload.media_mime ?? '')) ?? activity
      }
    }
  } catch (err) {
    console.error(`[wa-inbound-dispatch] WhatsApp In for ${matched.id} could not be written — parked in unmatched.jsonl:`, err)
    appendUnmatched({
      phone: incomingPhone,
      push_name: payload.push_name ?? null,
      body: text,
      wa_message_id: payload.wa_message_id ?? null,
      media_path: payload.media_path ?? null,
      media_mime: payload.media_mime ?? null,
      timestamp,
      parked_for: matched.id,
      parked_reason: String(err instanceof Error ? err.message : err),
    })
    return { matched: true, stashed: true, prospect_id: matched.id, error: 'activity write failed — parked in unmatched.jsonl' }
  }

  // Auto-respond hook (Ralph 2026-08-22): fresh inbound on a flagged prospect
  // arms the Consular's quiet-window timer. No-op when unflagged.
  try {
    const { maybeAutoRespond } = await import('./auto-respond')
    maybeAutoRespond(matched.id)
  } catch (err) {
    console.warn('[wa-inbound-dispatch] auto-respond hook failed (non-fatal):', err)
  }

  // crm.db took this message, so it takes writes again: file the messages it
  // refused earlier (parked_for) onto their leads now.
  await retryParked()

  return { matched: true, prospect_id: matched.id, activity_id: activity.id }
}

/**
 * Messages parked because crm.db refused their row (`parked_for` = the lead
 * they belong to) go onto that lead the next time a WhatsApp In lands (Step
 * 2.5, 2026-11-23). No timer: the next inbound message is the retry, and the
 * dedup on wa_message_id makes a second try safe. A lead deleted since keeps
 * its messages in the buffer (the unmatched banner shows them).
 */
async function retryParked(): Promise<void> {
  if (!existsSync(UNMATCHED_PATH)) return
  const parked = new Map<string, string>()          // lead → phone
  for (const line of readFileSync(UNMATCHED_PATH, 'utf8').split('\n')) {
    if (!line.includes('"parked_for"')) continue
    try {
      const e = JSON.parse(line) as { parked_for?: string; phone?: string }
      if (e.parked_for && e.phone) parked.set(e.parked_for, e.phone)
    } catch { /* unparseable lines stay as they are */ }
  }
  for (const [prospectId, phone] of parked) {
    try {
      const r = await promoteUnmatchedForPhone(phone, prospectId)
      if (r.promoted) console.log(`[wa-inbound-dispatch] ${r.promoted} parked WhatsApp message(s) filed onto ${prospectId}`)
    } catch (err) {
      console.warn(`[wa-inbound-dispatch] parked messages for ${prospectId} still refused (they stay parked):`, err)
    }
  }
}

// ============================================================================
// Promote unmatched WAs for a phone (called when a contact is created/edited)
// ----------------------------------------------------------------------------
// Ralph 2026-05-31 · Marin-Tomasic regression.
// `dispatchInboundToCrm` only scans `prospects.phone` to decide where a new WA
// lands. It does NOT scan `contacts.phone`. So when a WA arrives from a number
// that belongs to a contact (e.g. an employee's mobile, not the company's main
// phone on the prospect row), it gets stashed in unmatched.jsonl — and stays
// there forever, even after the user later creates the contact with that
// phone, because nothing rescans the buffer.
//
// This function is the missing rescan: given a phone + prospect_id, it finds
// every buffered message whose sender phone normalizes to the same number,
// promotes each into a `WhatsApp In` activity on that prospect (via
// `appendActivity`, which dedupes on wa_message_id+prospect_id so reruns are
// safe), and rewrites the buffer with the promoted entries removed.
//
// Call sites:
//  - POST /api/admin/crm/prospects/[id]/contacts (after addContact)  ← create
//  - one-off backfill scripts                                        ← cleanup
// Future: hook into the contact-PATCH `phone` field too if the phone-edit
// case becomes a real pattern. Not added today — Ralph asked for create only.
// ============================================================================

export interface PromoteResult {
  promoted: number          // # of activities created/deduped
  activity_ids: string[]    // their ids (in unmatched-buffer order)
  prospect_id: string
}

export async function promoteUnmatchedForPhone(
  rawPhone: string | undefined | null,
  prospect_id: string,
): Promise<PromoteResult> {
  const normalized = normalizeWhatsAppNumber(rawPhone)
  if (!normalized || !prospect_id) {
    return { promoted: 0, activity_ids: [], prospect_id }
  }
  if (!existsSync(UNMATCHED_PATH)) {
    return { promoted: 0, activity_ids: [], prospect_id }
  }

  const matches: Array<Record<string, unknown>> = []
  for (const line of readFileSync(UNMATCHED_PATH, 'utf8').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    let parsed: Record<string, unknown>
    // Corrupted lines stay on disk untouched (rewriteUnmatched keeps them).
    try { parsed = JSON.parse(trimmed) } catch { continue }
    if (normalizeWhatsAppNumber(parsed.phone as string | undefined) === normalized) matches.push(parsed)
  }

  if (matches.length === 0) {
    // No matches → don't rewrite the file (avoids spurious mtime bumps and
    // dodges the unlikely-but-possible concurrent-append race).
    return { promoted: 0, activity_ids: [], prospect_id }
  }

  const activity_ids: string[] = []
  // Each message leaves the buffer only once its activity row is written; if
  // one write throws, the ones already filed are removed and the rest stay.
  const filed = new Set<Record<string, unknown>>()
  const sameEntry = (a: Record<string, unknown>, b: Record<string, unknown>) =>
    JSON.stringify(a) === JSON.stringify(b)
  try {
  for (const m of matches) {
    const activity = await appendActivity({
      prospect_id,
      type: 'WhatsApp In',
      icon: 'message-circle',
      color: '#25D366',
      notes: typeof m.body === 'string' ? m.body : '',
      wa_message_id: (m.wa_message_id as string | null) ?? '',
      media_path: (m.media_path as string | null) ?? '',
      media_mime: (m.media_mime as string | null) ?? '',
      timestamp: (m.timestamp as string | undefined) ?? new Date().toISOString(),
    })
    activity_ids.push(activity.id)
    filed.add(m)
  }
  } finally {
    // Re-read at write time and drop only what was filed, so a message
    // stashed while the loop awaited stays in the buffer.
    try {
      rewriteUnmatched(e => ![...filed].some(f => sameEntry(f, e)))
    } catch (err) {
      // Activities already wrote (and dedupe on wa_message_id): the promoted
      // entries may reappear in the unmatched view until the next rewrite;
      // a retry will not double-post.
      console.warn('[wa-inbound-dispatch] promote: unmatched.jsonl rewrite failed:', err)
    }
  }

  // Auto-respond hook — promoted backlog counts as fresh inbound too.
  try {
    const { maybeAutoRespond } = await import('./auto-respond')
    maybeAutoRespond(prospect_id)
  } catch (err) {
    console.warn('[wa-inbound-dispatch] auto-respond hook failed (non-fatal):', err)
  }

  // Move this number's media into media/<phone>/ now that it's matched (Ralph
  // 2026-05-31). Moves by content-hash so it relocates files wherever they
  // currently live (unmatched/…, _non_phone/…, flat root). Best-effort —
  // media_path URLs are content-hash-only and the serve route walks every
  // bucket, so the stored URL needs no rewrite when the file moves.
  //
  // WP-133 (Ralph 2026-06-05): bucket name is now <digits>-<slug> where slug
  // is the prospect's company || contact_name. The previous digits-only
  // bucket ("41791234567") didn't read as a phone at a glance; the new form
  // ("41791234567-filomax-wolf") tells you who it is just from the path.
  try {
    const hashes = matches
      .map((m) => (typeof m.media_path === 'string' ? m.media_path : ''))
      .filter((p) => p.startsWith('/api/admin/media/'))
      .map((p) => p.slice('/api/admin/media/'.length))
    if (hashes.length > 0) {
      const { moveMediaByHashes } = await import('./media-store')
      const { bucketFor } = await import('./wa-bucketing')
      // Re-derive the bucket from the now-matched prospect. The activity
      // row doesn't carry the original WA remoteJid, but the prospect's
      // normalized phone is enough — we synthesise a phone-shaped JID so
      // bucketFor's phone branch fires.
      const prospect = readSheet().find((p) => p.id === prospect_id)
      const matchedCtx = prospect
        ? { company: prospect.company, contact_name: prospect.contact_name }
        : null
      const bucket = bucketFor(`${normalized}@s.whatsapp.net`, '', matchedCtx)
      const moved = moveMediaByHashes(hashes, bucket.dir)
      if (moved > 0) console.log(`[wa-inbound-dispatch] promote: moved ${moved} media file(s) → media/${bucket.dir}/`)
    }
  } catch (err) {
    console.warn('[wa-inbound-dispatch] promote: media move failed (non-fatal):', err)
  }

  return { promoted: matches.length, activity_ids, prospect_id }
}
