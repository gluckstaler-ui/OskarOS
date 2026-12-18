/**
 * lib/long-post.ts — a JSON POST to one of Oskar's own routes that may take many minutes (18 Dec 2026).
 *
 * Node's fetch gives up after 300 s without an answer ("fetch failed"): with Google's picture model busy, a job's
 * picture was made and paid for, and the job said it had failed. Plain http has no such limit; `signal` still ends it.
 */
import http from 'node:http'
import https from 'node:https'

export function longPost<T = Record<string, unknown>>(url: string, body: unknown, opts: { headers?: Record<string, string>; signal?: AbortSignal } = {}): Promise<{ ok: boolean; status: number; data: T }> {
  return new Promise((resolve, reject) => {
    const u = new URL(url), payload = Buffer.from(JSON.stringify(body))
    const req = (u.protocol === 'https:' ? https : http).request(u, {
      method: 'POST', signal: opts.signal, agent: false,
      headers: { 'Content-Type': 'application/json', 'Content-Length': payload.length, ...opts.headers },
    }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        let data = {} as T
        try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { /* not JSON: the status says it */ }
        resolve({ ok: (res.statusCode || 0) >= 200 && (res.statusCode || 0) < 300, status: res.statusCode || 0, data })
      })
      res.on('error', reject)
    })
    req.on('error', reject)
    req.end(payload)
  })
}
