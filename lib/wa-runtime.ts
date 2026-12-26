// ============================================================================
// lib/wa-runtime.ts — WhatsApp Multi-Device runtime, embedded in Next.js
// WP-CRM-F19 (Ralph 2026-05-25)
//
// Replaces the standalone oskar-wa-bridge.mjs subprocess. The Baileys socket
// now lives as a singleton inside the Next.js server process, initialized
// via instrumentation.ts on server boot.
//
// Why merge: the previous architecture had two Node processes (Next.js +
// bridge) coupled via HTTP loopback. Every inbound message round-tripped
// `bridge → fetch(localhost:3000/api/...) → Next.js → Excel`. The HTTP layer
// added latency, a failure mode (one process up, other down), a dedup-lost-
// on-POST-failure race, and a security surface (open localhost endpoints
// for sending WhatsApp). All of that is gone now — the runtime calls
// crm-store functions directly.
//
// HMR safety: the singleton is parked on globalThis so module hot-reloads
// in dev don't tear down the live WhatsApp connection. Only a full Next.js
// server restart (Ctrl-C → npm run dev) re-creates it; saved creds make
// that a silent reconnect, not a re-pair.
// ============================================================================
import { join, dirname } from 'path'
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, readdirSync } from 'fs'
import QRCode from 'qrcode'
import pino from 'pino'
import type { WAMessage, WASocket, AuthenticationState } from 'baileys'
import {
  dispatchInboundMessage,
  lidBase,
  mediaInfoFromMessage,
  skipReason,
  textFromMessage,
} from './wa-routing.mjs'
// The two CRM handlers are imported on each call, not at the top (Step 1.4,
// 2026-11-22): the socket's listeners are closures made once at boot, so a
// top-level import kept the boot-time copy of these modules for the life of
// the process and later edits to them never reached inbound WhatsApp.
import type { InboundPayload } from './wa-inbound-dispatch'

// Baileys 7 (10 Dec 2026; 6.17.16 was a year old, WhatsApp closed its stream on the acks it sent — "stream errored
// out", closes as badSession/timedOut all day — and 7.x no longer sends them). 7.x is ESM-only: Node loads it at
// first use, the bundler leaves this import alone. A new package name, so a running server takes it without a restart.
type Baileys = typeof import('baileys')
const baileys = (): Promise<Baileys> => import(/* webpackIgnore: true */ 'baileys')

// ─── Paths ──────────────────────────────────────────────────────────────────
//
// Post WP-CRM-F20: all WhatsApp state lives at db/whatsapp/* (outside
// public/, never statically served). Media is content-hashed at media/
// (sibling of db/, also outside public/). Auth-gated /api/admin/media/[hash]
// route is the only way to fetch media from the UI.

const PROJECT_ROOT = process.cwd()
const AUTH_DIR     = join(PROJECT_ROOT, 'db', 'whatsapp', 'auth')
const META_PATH    = join(PROJECT_ROOT, 'db', 'whatsapp', 'auth', 'meta.json')
const MEDIA_DIR    = join(PROJECT_ROOT, 'media')                              // content-hashed, flat
const MESSAGES_DIR = join(PROJECT_ROOT, 'db', 'whatsapp', 'messages')
const MESSAGES_TTL_DAYS = 30

// Semi-automatic reconnect cadence (Ralph 2026-06-19). A dropped link is NOT
// retried immediately — a single timer attempts a silent reconnect this often
// if we're paired-but-down. Replaces the old per-drop 2s reconnect that flooded
// the log and never let an unstable link (e.g. the el8 server's) settle.
const RECONNECT_EVERY_MS = 5 * 60_000

mkdirSync(AUTH_DIR, { recursive: true })

// ─── MIME → file extension ──────────────────────────────────────────────────
const MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'audio/ogg': 'ogg',
  'audio/ogg; codecs=opus': 'ogg',
  'audio/mp4': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/3gpp': '3gp',
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/zip': 'zip',
}
function extFromMime(mime: string | undefined): string | null {
  if (!mime) return null
  return MIME_EXT[mime] || MIME_EXT[mime.split(';')[0].trim()] || null
}
function extFromFilename(name: string | null | undefined): string | null {
  if (!name || typeof name !== 'string') return null
  const m = name.match(/\.([A-Za-z0-9]{2,5})$/)
  return m ? m[1].toLowerCase() : null
}
function safeWaId(id: string | undefined | null): string {
  return String(id ?? '').replace(/[^A-Za-z0-9_.-]/g, '_')
}

// ─── Status types ───────────────────────────────────────────────────────────
export type ConnState = 'idle' | 'pairing' | 'connected' | 'error'

export type RuntimeStatusPayload =
  | { status: 'installed-not-paired'; logs?: string[] }
  | { status: 'pairing'; qr: string }
  | {
      status: 'connected'
      phone: string
      deviceId: string
      linkedSince: string | null
      lastActivityAt: string | null
      inboundToday: number
      outboundToday: number
    }
  | { status: 'error'; reason: string; logs: string[] }

// ─── The runtime ────────────────────────────────────────────────────────────
class WaRuntime {
  private sock: WASocket | null = null
  private latestQr: string | null = null
  private latestQrDataUrl: string | null = null
  private connState: ConnState = 'idle'
  private lastError: string | null = null
  private recentLogs: string[] = []
  private dedupSet: Set<string> = new Set()
  private lidPhoneMap: Map<string, string> = new Map()
  // Retry-counter cache for failed decrypts (Baileys CacheStore shape).
  // Map-backed — bounded by WhatsApp's own retry limit (≤5 per message),
  // entries are tiny counters; flushAll on reconnect keeps it from growing.
  private msgRetryCache = (() => {
    const m = new Map<string, unknown>()
    return {
      get<T>(key: string): T | undefined { return m.get(key) as T | undefined },
      set<T>(key: string, value: T): void { m.set(key, value) },
      del(key: string): void { m.delete(key) },
      flushAll(): void { m.clear() },
    }
  })()
  private starting: Promise<void> | null = null   // ensures concurrent start() calls coalesce
  private booted = false
  private reconnectTimer: ReturnType<typeof setInterval> | null = null  // single semi-auto reconnect timer

  private logger = pino({ level: process.env.OSKAR_WA_DEBUG ? 'debug' : 'warn' })

  // ─── Logging ──────────────────────────────────────────────────────────
  private pushLog(level: string, msg: string) {
    const entry = `[${new Date().toISOString().slice(11, 19)}] ${level.toUpperCase()} ${msg}`
    this.recentLogs.push(entry)
    if (this.recentLogs.length > 100) this.recentLogs.shift()
    // In dev we also dump to stdout so the npm-run-dev terminal shows it.
    console.log(`[wa-runtime] ${entry}`)
  }

  getLogs(): string[] {
    return this.recentLogs.slice(-100)
  }

  // ─── Meta (linked-since / counters) ───────────────────────────────────
  private readMeta(): Record<string, unknown> {
    if (!existsSync(META_PATH)) return {}
    try { return JSON.parse(readFileSync(META_PATH, 'utf-8')) } catch { return {} }
  }
  private writeMeta(patch: Record<string, unknown>) {
    const current = this.readMeta()
    const merged = { ...current, ...patch }
    mkdirSync(dirname(META_PATH), { recursive: true })
    writeFileSync(META_PATH, JSON.stringify(merged, null, 2), 'utf-8')
  }

  // ─── Envelope persistence (BufferJSON round-trip) ─────────────────────
  private async persistMessage(m: WAMessage) {
    try {
      const { BufferJSON } = await baileys()
      const waId = m?.key?.id
      if (!waId) return
      const safeId = safeWaId(waId)
      const day = new Date().toISOString().slice(0, 10)
      const dirAbs = join(MESSAGES_DIR, day)
      const fileAbs = join(dirAbs, `${safeId}.json`)
      // Kept as first written, except the stub of a failed decrypt: the retry's real envelope replaces it.
      if (existsSync(fileAbs) && !(m.message && /"messageStubType": 2\b/.test(readFileSync(fileAbs, 'utf-8')))) return
      mkdirSync(dirAbs, { recursive: true })
      writeFileSync(fileAbs, JSON.stringify(m, BufferJSON.replacer, 2), 'utf-8')
    } catch (err) {
      this.pushLog('warn', `persistMessage(${m?.key?.id ?? '?'}) failed: ${String((err as Error)?.message ?? err)}`)
    }
  }

  private async loadPersistedMessage(waId: string): Promise<WAMessage | null> {
    try {
      const { BufferJSON } = await baileys()
      if (!existsSync(MESSAGES_DIR)) return null
      const safeId = safeWaId(waId)
      const dates = readdirSync(MESSAGES_DIR).sort().reverse()
      for (const day of dates) {
        const fileAbs = join(MESSAGES_DIR, day, `${safeId}.json`)
        if (existsSync(fileAbs)) {
          const raw = readFileSync(fileAbs, 'utf-8')
          return JSON.parse(raw, BufferJSON.reviver) as WAMessage
        }
      }
    } catch (err) {
      this.pushLog('warn', `loadPersistedMessage(${waId}) failed: ${String((err as Error)?.message ?? err)}`)
    }
    return null
  }

  private pruneOldMessages() {
    try {
      if (!existsSync(MESSAGES_DIR)) return
      const cutoff = Date.now() - MESSAGES_TTL_DAYS * 24 * 60 * 60 * 1000
      const days = readdirSync(MESSAGES_DIR)
      let dropped = 0
      for (const day of days) {
        const dayMs = Date.parse(`${day}T00:00:00Z`)
        if (!Number.isFinite(dayMs)) continue
        if (dayMs < cutoff) {
          rmSync(join(MESSAGES_DIR, day), { recursive: true, force: true })
          dropped++
        }
      }
      if (dropped > 0) this.pushLog('info', `pruned ${dropped} envelope day-dirs older than ${MESSAGES_TTL_DAYS}d`)
    } catch (err) {
      this.pushLog('warn', `pruneOldMessages failed: ${String((err as Error)?.message ?? err)}`)
    }
  }

  // ─── Media download (used by both receive path and recovery path) ─────
  private async maybeDownloadMedia(m: WAMessage): Promise<{ mediaPath: string; mediaMime: string } | null> {
    const info = mediaInfoFromMessage(m)
    if (!info) return null
    if (!this.sock) {
      this.pushLog('warn', 'maybeDownloadMedia: no socket — cannot reupload via WA')
      return null
    }
    const waId = m.key?.id || `unknown_${Date.now()}`
    const ext = extFromMime(info.mime) || extFromFilename(info.fileName) || 'bin'
    try {
      const { downloadMediaMessage } = await baileys()
      const buf = await downloadMediaMessage(
        m,
        'buffer',
        {},
        { logger: this.logger, reuploadRequest: this.sock.updateMediaMessage },
      )
      if (!buf || !buf.length) {
        this.pushLog('warn', `media download empty for ${waId}`)
        return null
      }
      // F20: content-hashed media. The URL the UI uses to fetch this is
      // the auth-gated /api/admin/media/<hash> route, NOT a direct static
      // URL. media/<sha256>.<ext> lives outside public/.
      //
      // Bucket-on-landing per WP-133 (Ralph 2026-06-05). The previous bucket
      // was just `<digits>` (or `unmatched/<digits>`) — readable as a phone
      // only if you squinted. New scheme via lib/wa-bucketing.ts:
      //   matched     → media/<digits>-<slug>/             (slug = prospect.company || contact_name)
      //   phone JID,
      //   no prospect → media/unmatched/<digits>-<slug>/   (slug = pushName)
      //   @lid/@g.us  → media/_non_phone/<digits>-<slug>/  (linked-device / group — quarantined)
      //   unparsed    → media/_invalid_phone/<safe>/
      // The serve route (resolveMediaFile) is bucket-agnostic — no DB rewrites.
      let bucket: string | undefined
      try {
        const jid = m.key?.remoteJid || ''
        const pushName = m.pushName || ''
        const { normalizeWhatsAppNumber, readSheet } = await import('./crm-store')
        const { bucketFor, parseJid } = await import('./wa-bucketing')
        // Look up the matched prospect (if any) so the bucket carries their label.
        let matchedProspect: { company?: string | null; contact_name?: string | null } | null = null
        const parts = parseJid(jid)
        if (parts.kind === 'phone') {
          const phone = normalizeWhatsAppNumber(parts.digits)
          if (phone) {
            const found = readSheet().find((p) => normalizeWhatsAppNumber(p.phone) === phone)
            if (found) matchedProspect = { company: found.company, contact_name: found.contact_name }
          }
        }
        bucket = bucketFor(jid, pushName, matchedProspect).dir
      } catch (e) {
        this.pushLog('warn', `media bucket resolve failed (filing flat): ${String((e as Error)?.message ?? e)}`)
      }
      const { writeRuntimeMedia } = await import('./media-store')
      const { hash, url, stored } = writeRuntimeMedia(buf, ext, bucket)
      this.pushLog('info',
        `media ${stored ? 'saved' : 'dedup'}: ${url} (${buf.length} bytes, ${info.mime}, wa_id=${waId})`,
      )
      return { mediaPath: url, mediaMime: info.mime }
    } catch (err) {
      this.pushLog('warn', `media download failed for ${waId}: ${String((err as Error)?.message ?? err)}`)
      return null
    }
  }

  // ─── Lifecycle ────────────────────────────────────────────────────────
  /**
   * Boot the runtime. Idempotent + concurrent-safe: parallel calls share
   * the same in-flight startup promise. Called on every server start by
   * instrumentation.ts; also called explicitly when the user hits
   * "Generate QR code" (forceQr=true wipes creds first).
   */
  async start(opts: { forceQr?: boolean } = {}): Promise<void> {
    const forceQr = !!opts.forceQr

    if (this.sock && !forceQr) {
      if (this.connState === 'connected' || this.connState === 'pairing') {
        this.pushLog('debug', 'start(): socket already up — skipping')
        return
      }
      // A socket that never opened: its WebSocket died before Baileys could report 'close' ("WebSocket was
      // closed before the connection was established" — Baileys' end() throws, no close event reaches us),
      // so this.sock stayed set and every start() — the 5-min loop's too — skipped: WhatsApp stayed down
      // after a restart until someone pressed Wake (hub, 1 Dec 2026). Drop it and open a fresh one.
      this.pushLog('warn', 'start(): the previous socket never opened — replacing it')
      try { (this.sock as unknown as { end?: (e?: Error) => void })?.end?.(undefined) } catch { /* its WebSocket is already gone */ }
      this.sock = null
    }
    if (this.starting && !forceQr) {
      return this.starting
    }

    this.starting = (async () => {
      try {
        if (forceQr) {
          this.pushLog('info', 'force-QR requested — clearing existing creds')
          if (this.sock) {
            // Ralph 2026-06-03 · cast via unknown — Baileys' real `end`
            // signature `(error: Error) => void` doesn't overlap with the
            // lazy `() => void` we use here, so a direct `as` cast is
            // rejected. We only need to nullable-call it on force-QR.
            try { (this.sock as unknown as { end?: () => void })?.end?.() } catch { /* ignore */ }
            this.sock = null
          }
          rmSync(AUTH_DIR, { recursive: true, force: true })
          mkdirSync(AUTH_DIR, { recursive: true })
        }

        const { makeWASocket, useMultiFileAuthState, Browsers, fetchLatestBaileysVersion, fetchLatestWaWebVersion } = await baileys()
        const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR) as {
          state: AuthenticationState
          saveCreds: () => Promise<void>
        }

        // Nightly audit, 13 Dec 2026 · `decryptPreKey failed: unknown prekey`, six since Baileys 7.2.0 (10 Dec):
        // a sender encrypts for a one-time key this device no longer has. The log named neither the id nor
        // how far it is from the newest one, so nobody could tell a key already used from one never stored.
        // This line says which id was asked for.
        const readKeys = state.keys.get.bind(state.keys) as (type: string, ids: string[]) => Promise<Record<string, unknown>>
        ;(state.keys as { get: unknown }).get = async (type: string, ids: string[]) => {
          const found = await readKeys(type, ids)
          if (type === 'pre-key') {
            for (const id of ids) {
              if (!found[id]) this.pushLog('warn', `prekey ${id} asked for and not in db/whatsapp/auth (next new id: ${state.creds.nextPreKeyId})`)
            }
          }
          return found
        }

        // 2026-12-01 · WhatsApp refused Baileys' published version (2.3000.1043857760) with 405 "client_too_old"
        // from ~00:20 UTC while WhatsApp Web itself was at 2.3000.1056633114 (Baileys issue #2733). So: the live
        // version from web.whatsapp.com/sw.js first, the version Baileys' repo publishes when that read fails.
        let waVersion: [number, number, number] | undefined
        try {
          const live = await fetchLatestWaWebVersion({})
          if (live.isLatest) {
            waVersion = live.version as [number, number, number]
            this.pushLog('info', `using WhatsApp Web v${waVersion.join('.')} (live from web.whatsapp.com)`)
          } else {
            const { version, isLatest } = await fetchLatestBaileysVersion()
            waVersion = version
            this.pushLog('info', `using WhatsApp Web v${version.join('.')} (Baileys repo, latest: ${isLatest})`)
          }
        } catch (err) {
          this.pushLog('warn', `version fetch failed (${String((err as Error)?.message ?? err)}) — using Baileys default`)
        }

        this.sock = makeWASocket({
          version: waVersion,
          auth: state,
          logger: this.logger,
          browser: Browsers.appropriate('Oskar CRM'),
          printQRInTerminal: false,
          syncFullHistory: false,
          // Ralph 2026-11-08 — Beppe stub incident. Without a retry-counter
          // cache Baileys never answers a failed decrypt ("No matching
          // sessions found for message", messageStubType 2) with a retry
          // receipt, so the sender's phone never re-encrypts + re-delivers
          // and the plaintext is lost for good. With the cache, WhatsApp's
          // built-in retry loop recovers the message seconds later.
          msgRetryCounterCache: this.msgRetryCache,
          // Lets Baileys serve the PEER's retry requests for our own
          // outbound: re-reads the persisted envelope from db/whatsapp/
          // messages/ (already written by persistMessage for every send).
          getMessage: async (key) => {
            const waId = key?.id
            if (!waId) return undefined
            const stored = await this.loadPersistedMessage(waId)
            return stored?.message ?? undefined
          },
        })

        this.latestQr = null
        this.latestQrDataUrl = null

        this.wireSocketEvents(state, saveCreds)
      } finally {
        this.starting = null
      }
    })()

    return this.starting
  }

  /**
   * The ONE automatic reconnect path (Ralph 2026-06-19). A single 5-min timer
   * that, if we're paired but not currently connected/pairing/starting, fires a
   * silent reconnect. Idempotent. This replaces the old per-drop 2s reconnect —
   * a healthy link never triggers it (the connected check returns early), and an
   * unstable link (the el8 server's) retries on a calm cadence instead of a
   * storm. `/api/admin/whatsapp/connect` triggers the same path on demand.
   */
  private ensureReconnectLoop(): void {
    if (this.reconnectTimer) return
    this.reconnectTimer = setInterval(() => {
      if (this.connState === 'connected' || this.connState === 'pairing' || this.starting) return
      if (!existsSync(join(AUTH_DIR, 'creds.json'))) return  // not paired → nothing to reconnect
      this.pushLog('info', 'semi-auto reconnect (5-min cycle) → attempting')
      this.start().catch(err => this.pushLog('error', `reconnect failed: ${String((err as Error)?.message ?? err)}`))
    }, RECONNECT_EVERY_MS)
  }

  /**
   * Boot-time call from instrumentation.ts. Prunes expired envelopes and
   * silently reconnects if saved creds exist. Never throws.
   */
  async boot(): Promise<void> {
    if (this.booted) return
    this.booted = true
    this.pushLog('info', 'wa-runtime boot')
    this.ensureReconnectLoop()
    this.pruneOldMessages()
    if (existsSync(join(AUTH_DIR, 'creds.json'))) {
      this.pushLog('info', 'found saved creds → attempting silent reconnect')
      try { await this.start() } catch (err) {
        this.pushLog('error', `boot socket failed: ${String((err as Error)?.message ?? err)}`)
      }
    } else {
      this.pushLog('info', 'no saved creds — runtime idle until /pair is called')
    }
  }

  /**
   * Disconnect + wipe creds. Re-pair required after this.
   */
  async disconnect(): Promise<void> {
    if (this.sock) {
      try { await this.sock.logout() } catch (err) {
        this.pushLog('warn', `logout error (proceeding): ${String((err as Error)?.message ?? err)}`)
      }
      this.sock = null
    }
    rmSync(AUTH_DIR, { recursive: true, force: true })
    mkdirSync(AUTH_DIR, { recursive: true })
    this.writeMeta({ linkedSince: null })
    this.connState = 'idle'
    this.latestQr = null
    this.latestQrDataUrl = null
    this.pushLog('info', 'disconnected by user')
  }

  // ─── Status (consumed by /api/admin/whatsapp/status) ──────────────────
  getStatus(): RuntimeStatusPayload {
    const meta = this.readMeta() as {
      linkedSince?: string
      lastActivityAt?: string
      inboundToday?: number
      outboundToday?: number
    }

    if (this.connState === 'error') {
      return { status: 'error', reason: this.lastError ?? 'unknown', logs: this.recentLogs.slice(-20) }
    }

    if (this.connState === 'connected' && this.sock?.user) {
      const fullJid = this.sock.user.id
      const phone = fullJid.split('@')[0].split(':')[0]
      return {
        status: 'connected',
        phone,
        deviceId: fullJid,
        linkedSince: meta.linkedSince ?? null,
        lastActivityAt: meta.lastActivityAt ?? null,
        inboundToday: meta.inboundToday ?? 0,
        outboundToday: meta.outboundToday ?? 0,
      }
    }

    if (this.connState === 'pairing' && this.latestQrDataUrl) {
      return { status: 'pairing', qr: this.latestQrDataUrl }
    }

    // the runtime's own lines: on the hub its console output goes nowhere, so a stalled link explains itself here
    return { status: 'installed-not-paired', logs: this.recentLogs.slice(-15) }
  }

  isConnected(): boolean {
    return this.connState === 'connected' && !!this.sock
  }

  // ─── Outbound send ────────────────────────────────────────────────────
  async sendMessage(phone: string, text: string): Promise<{ ok: boolean; wa_message_id?: string; error?: string }> {
    if (!this.sock || !this.isConnected()) {
      return { ok: false, error: 'bridge not connected' }
    }
    const cleanPhone = String(phone ?? '').replace(/\D+/g, '')
    const cleanText = String(text ?? '').trim()
    if (!cleanPhone || !cleanText) {
      return { ok: false, error: 'phone and body required' }
    }
    const jid = `${cleanPhone}@s.whatsapp.net`
    try {
      const result = await this.sock.sendMessage(jid, { text: cleanText })
      const wa_message_id = result?.key?.id ?? undefined
      const today = new Date().toISOString().slice(0, 10)
      const meta = this.readMeta() as { outboundDate?: string; outboundToday?: number }
      const last = meta.outboundDate === today ? (meta.outboundToday ?? 0) : 0
      this.writeMeta({
        outboundDate: today,
        outboundToday: last + 1,
        lastActivityAt: new Date().toISOString(),
      })
      this.pushLog('info', `outbound → ${cleanPhone}: ${cleanText.slice(0, 60)}`)
      return { ok: true, wa_message_id }
    } catch (err) {
      const msg = String((err as Error)?.message ?? err)
      this.pushLog('error', `send failed: ${msg}`)
      return { ok: false, error: msg }
    }
  }

  /**
   * Send a document attachment (PDF, HTML, any file) with an optional caption.
   * Mirrors sendMessage; the caller (wa-outbound route) is responsible for
   * path-fencing — this method trusts absPath. Added by Consular 2026-08-13
   * (Filippo: "mandami il PDF via WhatsApp"). NOTE: because the runtime
   * singleton is HMR-pinned (globalThis.__waRuntime), this method reaches the
   * live instance only after a server restart — the route guards with
   * `typeof wa.sendDocument === 'function'` exactly like checkWhatsApp does.
   */
  async sendDocument(
    phone: string,
    absPath: string,
    fileName: string,
    mimetype: string,
    caption?: string,
  ): Promise<{ ok: boolean; wa_message_id?: string; error?: string }> {
    if (!this.sock || !this.isConnected()) {
      return { ok: false, error: 'bridge not connected' }
    }
    const cleanPhone = String(phone ?? '').replace(/\D+/g, '')
    if (!cleanPhone) return { ok: false, error: 'phone required' }
    if (!existsSync(absPath)) return { ok: false, error: `file not found: ${absPath}` }
    const jid = `${cleanPhone}@s.whatsapp.net`
    try {
      const document = readFileSync(absPath)
      const result = await this.sock.sendMessage(jid, {
        document,
        mimetype: mimetype || 'application/octet-stream',
        fileName: fileName || 'document',
        ...(caption?.trim() ? { caption: caption.trim() } : {}),
      })
      const wa_message_id = result?.key?.id ?? undefined
      this.writeMeta({ lastActivityAt: new Date().toISOString() })
      this.pushLog('info', `outbound document → ${cleanPhone}: ${fileName} (${document.length} bytes)`)
      return { ok: true, wa_message_id }
    } catch (err) {
      const msg = String((err as Error)?.message ?? err)
      this.pushLog('error', `document send failed: ${msg}`)
      return { ok: false, error: msg }
    }
  }

  // ─── WhatsApp-account check ───────────────────────────────────────────
  /**
   * Does this phone number have a WhatsApp account? Authoritative — asks
   * WhatsApp itself via Baileys `onWhatsApp`. This is NOT a landline/mobile
   * prefix guess: a mobile number may have no WhatsApp, and a landline may run
   * WhatsApp Business — only the server knows. Returns:
   *   true  → registered on WhatsApp
   *   false → no WhatsApp account on this number (e.g. a plain landline)
   *   null  → couldn't verify (bridge down, empty/bad number, or query error)
   * Ralph 2026-06-16.
   */
  async checkWhatsApp(phone: string): Promise<boolean | null> {
    if (!this.sock || !this.isConnected()) return null
    const cleanPhone = String(phone ?? '').replace(/\D+/g, '')
    if (!cleanPhone) return null
    try {
      const results = await this.sock.onWhatsApp(cleanPhone)
      const hit = results?.find((r) => (r?.jid ?? '').startsWith(cleanPhone)) ?? results?.[0]
      if (!hit) return false
      return !!hit.exists
    } catch (err) {
      this.pushLog('warn', `onWhatsApp check failed for ${cleanPhone}: ${String((err as Error)?.message ?? err)}`)
      return null
    }
  }

  // ─── Re-download (recover lost media) ─────────────────────────────────
  async redownloadMedia(waMessageId: string): Promise<
    | { ok: true; media_path: string; media_mime: string }
    | { ok: false; error: string; status: number }
  > {
    if (!this.sock || !this.isConnected()) {
      return { ok: false, error: 'bridge not connected', status: 503 }
    }
    const m = await this.loadPersistedMessage(waMessageId)
    if (!m) {
      this.pushLog('warn', `redownload: no envelope found for ${waMessageId}`)
      return {
        ok: false,
        error: 'no persisted envelope for this message (likely older than the envelope store)',
        status: 404,
      }
    }
    const media = await this.maybeDownloadMedia(m)
    if (!media) {
      return {
        ok: false,
        error: 'media download failed (CDN may have expired the blob)',
        status: 502,
      }
    }
    this.pushLog('info', `redownloaded media for ${waMessageId}: ${media.mediaPath}`)
    return { ok: true, media_path: media.mediaPath, media_mime: media.mediaMime }
  }

  // ─── Socket event wiring (extracted for readability) ──────────────────
  private wireSocketEvents(state: AuthenticationState, saveCreds: () => Promise<void>) {
    if (!this.sock) return
    // events of a socket that start() has since replaced must not touch the new one
    const own = this.sock
    const current = () => this.sock === own

    this.sock.ev.on('creds.update', async (update: Record<string, unknown>) => {
      Object.assign(state.creds as object, update)
      const updMe = (update as { me?: { id?: string } }).me?.id ?? 'null'
      const stMe = state.creds.me?.id ?? 'null'
      this.pushLog('info', `creds.update — update.me=${updMe}, state.me=${stMe}, registered=${state.creds.registered}`)
      await saveCreds()
    })

    this.sock.ev.on('connection.update', async (update: {
      connection?: 'connecting' | 'open' | 'close'
      qr?: string
      lastDisconnect?: { error?: { output?: { statusCode?: number }, data?: unknown, message?: string } }
    }) => {
      if (!current()) return // a replaced socket's late event
      const { connection, qr, lastDisconnect } = update

      if (qr) {
        this.connState = 'pairing'
        this.latestQr = qr
        try {
          this.latestQrDataUrl = await QRCode.toDataURL(qr, {
            margin: 1,
            width: 280,
            color: { dark: '#000000', light: '#ffffff' },
          })
          this.pushLog('info', 'new QR generated')
        } catch (err) {
          this.pushLog('error', `QR render failed: ${String((err as Error)?.message ?? err)}`)
        }
      }

      if (connection === 'connecting') this.pushLog('info', 'connecting…')

      if (connection === 'open') {
        this.connState = 'connected'
        this.latestQr = null
        this.latestQrDataUrl = null
        this.lastError = null
        const meta = this.readMeta() as { linkedSince?: string }
        if (!meta.linkedSince) this.writeMeta({ linkedSince: new Date().toISOString() })
        const me = this.sock?.user
        this.pushLog('info', `connected as ${me?.id ?? '(unknown)'}`)
      }

      if (connection === 'close') {
        const { DisconnectReason } = await baileys()
        const statusCode = lastDisconnect?.error?.output?.statusCode
        const reason = statusCode
          ? (DisconnectReason as Record<number, string>)[statusCode] || `code ${statusCode}`
          : 'unknown'
        this.lastError = reason

        if (statusCode === DisconnectReason.loggedOut) {
          this.pushLog('warn', `socket closed: ${reason} — wiping creds, re-pair required`)
          this.connState = 'error'
          this.sock = null
          rmSync(AUTH_DIR, { recursive: true, force: true })
          mkdirSync(AUTH_DIR, { recursive: true })
          this.writeMeta({ linkedSince: null })
          return
        }

        this.connState = 'idle'
        this.sock = null

        if (statusCode === DisconnectReason.restartRequired) {
          // Normal post-pair handshake step — reconnect right away so pairing
          // finishes without waiting for the 5-min cycle.
          this.pushLog('info', 'pair handshake complete (restartRequired) — reconnecting now')
          setTimeout(() => {
            this.start().catch(err => this.pushLog('error', `reconnect failed: ${String((err as Error)?.message ?? err)}`))
          }, 2000)
        } else {
          // Any other drop (408 timeout / 428 connection-closed / network blip):
          // do NOT hammer. Go idle; the single 5-min semi-auto loop (or a manual
          // /connect) brings it back. Ralph 2026-06-19 — kills the constant
          // reconnect storm that flooded the log and never let the link settle.
          this.pushLog('warn', `socket closed: ${reason} — retry on 5-min cycle or /connect`)
        }
      }
    })

    // Raw protocol-frame tap to learn LID→phone mappings before Baileys
    // emits messages.upsert. Pattern explained at length in lib/wa-routing.mjs.
    type RawNode = { attrs?: { from?: string; sender_pn?: string } }
    ;(this.sock as unknown as { ws: { prependListener: (event: string, cb: (node: RawNode) => void) => void } })
      .ws.prependListener('CB:message', (node) => {
        try {
          const from = node?.attrs?.from
          const senderPn = node?.attrs?.sender_pn
          if (!from || !senderPn) return
          if (typeof from !== 'string' || !from.endsWith('@lid')) return
          const lid = lidBase(from)
          if (!lid) return
          if (!this.lidPhoneMap.has(lid)) {
            this.pushLog('info', `LID→phone learned: ${lid}@lid → ${senderPn}`)
          }
          this.lidPhoneMap.set(lid, senderPn)
        } catch (err) {
          this.pushLog('warn', `CB:message tap failed: ${String((err as Error)?.message ?? err)}`)
        }
      })

    this.sock.ev.on('messages.upsert', async ({ messages, type }: { messages: WAMessage[]; type: string }) => {
      this.pushLog('info', `messages.upsert · type=${type} · count=${messages.length}`)
      for (const m of messages) {
        // Always persist the envelope — even for messages we'll skip below.
        // Replay-from-envelope (redownloadMedia, future schema migrations)
        // depends on having every received envelope on disk.
        this.persistMessage(m)
        // Ralph 2026-05-26 · skip-check runs BEFORE maybeDownloadMedia so we
        // don't waste bandwidth + disk decrypting media for messages that
        // dispatchInboundMessage will reject anyway. The skip cases are
        // status@broadcast (WhatsApp Stories), groups, broadcasts, and
        // fromMe. Without this gate, every story image with a media node
        // got downloaded to /media/<hash>.jpg then orphaned (4 such files
        // accumulated on May 25 before this fix). The envelope is still
        // persisted above, so if we ever decide the skip-rule is wrong,
        // backfill is possible by re-running dispatch over the day's dir.
        const skip = skipReason(m)
        let media: { mediaPath: string; mediaMime: string } | null = null
        if (!skip && !m.key?.fromMe) {
          media = await this.maybeDownloadMedia(m)
        }
        // dispatchInboundMessage handles skip-rules + dedup + LID resolution.
        // We inject a `dispatcher` callback so it calls dispatchInboundToCrm
        // directly instead of round-tripping through HTTP. The HTTP path
        // still exists at /api/admin/crm/activities/wa-inbound for the
        // e2e test suite (scripts/test-wa-routing.mjs).
        const result = await dispatchInboundMessage(m, {
          logger: (level: string, msg: string) => this.pushLog(level, msg),
          dedup: this.dedupSet,
          lidLookup: (jid: string) => this.lidPhoneMap.get(lidBase(jid) ?? ''),
          mediaPath: media?.mediaPath,
          mediaMime: media?.mediaMime,
          dispatcher: async (payload: InboundPayload) =>
            (await import('./wa-inbound-dispatch')).dispatchInboundToCrm(payload),
        })
        if (result.outcome === 'matched') {
          const today = new Date().toISOString().slice(0, 10)
          const meta = this.readMeta() as { inboundDate?: string; inboundToday?: number }
          const last = meta.inboundDate === today ? (meta.inboundToday ?? 0) : 0
          this.writeMeta({
            inboundDate: today,
            inboundToday: last + 1,
            lastActivityAt: new Date().toISOString(),
          })
        }
      }
    })

    this.sock.ev.on('messages.update', async (updates: Array<{
      key?: { id?: string }
      update?: { status?: number; message?: { editedMessage?: { message?: unknown } } }
    }>) => {
      for (const u of updates) {
        const wa_message_id = u.key?.id
        if (!wa_message_id) continue
        // The sender edited a message: Baileys hands the new content over under the id of the message it replaces.
        const edited = u.update?.message?.editedMessage?.message
        if (edited) {
          try {
            const text = textFromMessage({ message: edited })
            const where = await (await import('./wa-inbound-dispatch')).applyMessageEdit(wa_message_id, text)
            this.pushLog('info', `edit of ${wa_message_id} → ${where ?? (text ? 'no row and no unmatched line with that id' : 'no text in it')}`)
          } catch (err) {
            this.pushLog('warn', `edit of ${wa_message_id} could not be stored: ${String((err as Error)?.message ?? err)}`)
          }
        }
        const statusInt = u.update?.status
        if (statusInt === undefined || statusInt === null) continue
        // Status enum: 0 ERROR | 1 PENDING | 2 SERVER_ACK | 3 DELIVERY_ACK | 4 READ | 5 PLAYED
        const status =
          statusInt === 0 ? 'failed'
          : statusInt === 2 ? 'sent'
          : statusInt === 3 ? 'delivered'
          : statusInt === 4 || statusInt === 5 ? 'read'
          : null
        if (!status) continue
        try {
          await (await import('./crm-store')).updateWaStatusByMessageId(wa_message_id, status)
        } catch (err) {
          this.pushLog('warn', `wa-status update failed: ${String((err as Error)?.message ?? err)}`)
        }
      }
    })
  }
}

// ─── Singleton (HMR-safe via globalThis) ────────────────────────────────────
declare global {
  // eslint-disable-next-line no-var
  var __waRuntime: WaRuntime | undefined
}

// A later load of this file gives the live object the current methods; the socket and its
// state stay (2026-11-15, same as lib/bridge-process-manager.ts). A new field must get its
// value where it is first used: the live object was built by the earlier constructor.
if (globalThis.__waRuntime) Object.setPrototypeOf(globalThis.__waRuntime, WaRuntime.prototype)

export function getRuntime(): WaRuntime {
  if (!globalThis.__waRuntime) {
    globalThis.__waRuntime = new WaRuntime()
  }
  return globalThis.__waRuntime
}
