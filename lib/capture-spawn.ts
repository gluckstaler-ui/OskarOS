// ============================================================================
// lib/capture-spawn.ts — every puppeteer job, run in a CHILD process.
//
// The Next server must NOT import lib/screenshot directly: turbopack
// (externalImport) and webpack both throw `open EEXIST` loading puppeteer in the
// long-running server. A fresh node process loads it cleanly (proven on the box),
// so we spawn scripts/capture-worker.cjs and read back the result: Scout captures
// (captureUrl) and rendered HTML (fetchRenderedHtml) of other sites, and the agents' screenshot tool
// (shootOwnPage). The canvas measures pages in Ralph's browser; vibe thumbnails are files.
// Same signatures as lib/screenshot, so callers only change the import.
// ============================================================================
import { execFile } from 'node:child_process'
import { readFileSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { ScoutCaptureCtx, CaptureResult } from './screenshot'
import { withChromeLock } from './chrome-lock'
import { nodeBin } from '@/lib/cli-paths'

// re-export the types so callers import everything from here (NOT from screenshot,
// which would pull puppeteer back into the bundle). Type-only → erased at build.
export type { ScoutCaptureCtx, CaptureResult } from './screenshot'

const WORKER = join(process.cwd(), 'scripts', 'capture-worker.cjs')

export function captureUrl(rawUrl: string, ctx: ScoutCaptureCtx): Promise<CaptureResult> {
  return runJob<CaptureResult>({ rawUrl, ctx }, 150_000)
}

/** The page's DOM after its scripts ran (an SPA's cookie banner), or null. */
export async function fetchRenderedHtml(rawUrl: string): Promise<string | null> {
  try {
    return (await runJob<{ html: string | null }>({ rendered: rawUrl }, 60_000)).html
  } catch { return null }
}

/** The agents' screenshot tool: one of Oskar's own pages, full page, PNG to `out`. Answers the HTTP status. */
export async function shootOwnPage(url: string, out: string, viewport: { width: number; height: number }, headers: Record<string, string>, scroll?: number[], pointer?: { x: number; y: number; press?: boolean }): Promise<{ status: number; shots?: string[]; wider?: number; widest?: string }> {
  return runJob<{ status: number; shots?: string[]; wider?: number; widest?: string }>({ shot: { url, out, viewport, headers, scroll, pointer } }, 90_000 + (scroll?.length || 0) * (pointer ? 5_000 : 3_000))
}

// every job starts Chrome: one at a time on the machine (lib/chrome-lock.ts)
function runJob<T>(job: object, timeout: number): Promise<T> {
  return withChromeLock(() => runNow<T>(job, timeout))
}

function runNow<T>(job: object, timeout: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const resultPath = join(tmpdir(), `scout-capture-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.json`)
    const env = {
      ...process.env,
      // Chrome's vendored .so live in ~/lib on the server; the Next process env
      // doesn't carry LD_LIBRARY_PATH, so set it for the worker. Harmless on macOS.
      LD_LIBRARY_PATH: [join(process.env.HOME || '', 'lib'), process.env.LD_LIBRARY_PATH].filter(Boolean).join(':'),
    }
    execFile(nodeBin(), [WORKER, JSON.stringify({ ...job, resultPath })],
      { cwd: process.cwd(), env, timeout, maxBuffer: 16 * 1024 * 1024 },
      (err, _stdout, stderr) => {
        try {
          const data = readFileSync(resultPath, 'utf8')
          try { unlinkSync(resultPath) } catch { /* best-effort */ }
          resolve(JSON.parse(data) as T)
        } catch {
          reject(new Error('capture-worker produced no result (' + (err ? err.message : 'exit') + '): ' + String(stderr || '').slice(-600)))
        }
      })
  })
}
