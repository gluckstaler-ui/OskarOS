import { NextRequest, NextResponse } from 'next/server'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
// nodemailer ships no bundled TypeScript declarations; import it untyped so the
// strict production build doesn't fail type-checking (we only use a couple of methods).
// @ts-ignore
import nodemailer from 'nodemailer'

/*
 * Contact handler for the Eliana Feyer practice site (public/2026-08-11-eliana-elsa-maria-feyer).
 * The static vibes POST their form here; we send via authenticated SMTP to the fixed
 * recipient. The recipient lives HERE, server-side — the browser never carries a
 * To: address, so this can't be an open relay.
 *
 * Same project pattern as app/api/silke-contact + app/api/barbazza-contact (Node +
 * nodemailer — NO PHP). SMTP credentials come from `.feyer-mail.env` at the project
 * root (gitignored, outside the web root) or real env vars in production. They never
 * reach the browser.
 *
 * Her booking philosophy [call 2026-08-25, 20:28]: «preferisco che ci sia quanto meno
 * un messaggio a cui segue una chiamata» — this endpoint carries the MESSAGE. The call
 * back is hers, by hand. No calendar, ever.
 */

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const RECIPIENT = 'elianafeyer@gmail.com'   // fixed, server-side — never from the browser

async function loadCfg() {
  const fromFile: Record<string, string> = {}
  try {
    const txt = await readFile(path.join(process.cwd(), '.feyer-mail.env'), 'utf8')
    for (const line of txt.split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/)
      if (m) fromFile[m[1]] = m[2]
    }
  } catch { /* fall back to env */ }
  const pick = (k: string) => fromFile[k] ?? process.env[k]
  return {
    host: pick('SMTP_HOST'),
    user: pick('SMTP_USER'),
    pass: pick('SMTP_PASS'),
    from: pick('MAIL_FROM') ?? pick('SMTP_USER'),
    bcc: pick('MAIL_ARCHIVE_BCC') || undefined,
    ports: pick('SMTP_PORTS') ?? '465:true,587:false,26:false',
  }
}

let cachedTx: any = null
async function getTransport(c: Awaited<ReturnType<typeof loadCfg>>) {
  if (cachedTx) return cachedTx
  const ports = c.ports!.split(',').map((seg) => {
    const [p, sec] = seg.split(':')
    return { port: Number(p), secure: sec === 'true' }
  })
  let lastErr: unknown
  for (const { port, secure } of ports) {
    for (const strict of [true, false]) {   // cPanel presents a hostname-mismatched cert; retry unpinned
      const t = nodemailer.createTransport({
        host: c.host, port, secure,
        auth: { user: c.user, pass: c.pass },
        requireTLS: !secure,
        tls: { rejectUnauthorized: strict, servername: c.host, minVersion: 'TLSv1.2' },
        connectionTimeout: 12000, greetingTimeout: 12000, socketTimeout: 20000,
      })
      try { await t.verify(); cachedTx = t; return t } catch (e) { lastErr = e }
    }
  }
  throw lastErr ?? new Error('No SMTP submission port was reachable.')
}

const stripCRLF = (s: string) => s.replace(/[\r\n]+/g, ' ').trim()

export async function POST(req: NextRequest) {
  let form: FormData
  try {
    form = await req.formData()
  } catch {
    return NextResponse.json({ ok: false, error: 'Richiesta non valida.' }, { status: 400 })
  }
  const get = (k: string) => (form.get(k) ?? '').toString().trim()

  // Honeypot: bots fill the hidden "azienda" field. Pretend success, send nothing.
  if (get('azienda')) return NextResponse.json({ ok: true })

  const nome = stripCRLF(get('nome'))
  const telefono = stripCRLF(get('telefono'))
  const messaggio = get('messaggio')
  const consenso = get('consenso')

  const emailRe = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
  const email = get('email').replace(/\s+/g, '')
  const contatto = email || telefono
  const replyEmail = emailRe.test(email) ? email : ''

  if (!nome || !messaggio || !contatto) {
    return NextResponse.json(
      { ok: false, error: 'Servono il nome, un recapito e il messaggio.' },
      { status: 400 },
    )
  }
  if (!consenso) {
    return NextResponse.json(
      { ok: false, error: 'Confermi il consenso al trattamento dei dati, per favore.' },
      { status: 400 },
    )
  }

  const text =
    'Nuovo messaggio dal modulo di contatto — elianafeyer\n' +
    '----------------------------------------\n' +
    `Nome:      ${nome}\n` +
    `Email:     ${email || '—'}\n` +
    `Telefono:  ${telefono || '—'}\n` +
    '----------------------------------------\n\n' +
    `${messaggio}\n\n` +
    '— Consenso al trattamento dei dati confermato dal mittente.\n'

  try {
    const c = await loadCfg()
    if (!c.host || !c.user || !c.pass) throw new Error('SMTP credentials are not configured')
    const t = await getTransport(c)
    const info = await t.sendMail({
      from: `Modulo di contatto <${c.from}>`,
      to: RECIPIENT,
      bcc: c.bcc,
      ...(replyEmail ? { replyTo: `${nome} <${replyEmail}>` } : {}),
      subject: `Messaggio dal sito — ${nome}`,
      text,
    })
    console.log('[feyer-contact] sent', info.messageId, '->', RECIPIENT, '| accepted', JSON.stringify(info.accepted), '| rejected', JSON.stringify(info.rejected))
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('[feyer-contact] send failed:', e)
    return NextResponse.json(
      { ok: false, error: 'Il messaggio non è stato inviato.' },
      { status: 500 },
    )
  }
}
