// ============================================================================
// lib/canvas/ds-runner.ts — Spawns scripts/ds-worker.cjs in a fresh Node
// process for Design System generation, publishing, and canvas-to-HTML diff.
// ============================================================================
import { readSessionConfig } from '@/lib/session-config'
import { execFile } from 'node:child_process'
import { readdirSync, readFileSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { CanvasSyncDiff, DesignSystemMeta } from './m3-types'
import { measurePages } from './measure-jobs'
import type { MeasureRequest } from './measure-types'
import { ownUrl } from '@/lib/own-url'
import { nodeBin } from '@/lib/cli-paths'

const WORKER = join(process.cwd(), 'scripts', 'ds-worker.cjs')
const inFlightGen = new Map<string, Promise<{ ok: boolean; ms: number; bytes: number; meta: DesignSystemMeta }>>()

export function sessionFontUrls(sessionId: string, sessionDir: string): string[] {
  try {
    return readdirSync(join(sessionDir, 'figma', 'fonts'))
      .filter((f) => /\.(ttf|otf|ttc|otc)$/i.test(f))
      .sort()
      .map((f) => `/${sessionId}/figma/fonts/${encodeURIComponent(f)}`)
  } catch {
    return []
  }
}

function runWorker<T>(payload: Record<string, unknown>, timeout = 180_000): Promise<T> {
  return new Promise((resolve, reject) => {
    const resultPath = join(tmpdir(), `ds-worker-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.json`)
    const env = {
      ...process.env,
      LD_LIBRARY_PATH: [join(process.env.HOME || '', 'lib'), process.env.LD_LIBRARY_PATH].filter(Boolean).join(':'),
    }
    execFile(
      nodeBin(),
      [WORKER, JSON.stringify({ ...payload, resultPath })],
      { cwd: process.cwd(), env, timeout, maxBuffer: 16 * 1024 * 1024 },
      (err, _stdout, stderr) => {
        try {
          const raw = readFileSync(resultPath, 'utf8')
          try {
            unlinkSync(resultPath)
          } catch {
            /* best-effort */
          }
          resolve(JSON.parse(raw) as T)
        } catch {
          reject(new Error('ds-worker produced no result (' + (err ? err.message : 'exit') + '): ' + String(stderr || '').slice(-800)))
        }
      },
    )
  })
}

/** A production session's shipped pages (session config `production`), or null. */
export function productionPages(sessionId: string): { name: string; pages: string[] } | null {
  const prod = readSessionConfig(sessionId).production
  return prod && Array.isArray(prod.pages) && prod.pages.length ? prod : null
}


export async function generateDesignSystem(params: {
  sessionId: string
  sessionDir: string
  /** Ignored for a production session — the system is measured from ALL its production pages. */
  sourcePage?: string
  baseUrl?: string
  /** a click in Studio gets the measuring request back; a server job waits for the session's tabs */
  initiator: 'click' | 'server'
  jobId?: string
}): Promise<{ ok: boolean; ms: number; bytes: number; meta: DesignSystemMeta; fonts: string[] } | { measure: MeasureRequest }> {
  const base = params.baseUrl || ownUrl()
  const prod = productionPages(params.sessionId)
  const sourcePage = prod ? prod.pages[0] : params.sourcePage
  if (!sourcePage) throw new Error('sourcePage is required for a session that is not in production')
  const key = `${params.sessionId}:${prod ? 'production' : sourcePage}`
  let job = inFlightGen.get(key)
  if (!job) {
    // the pages as Ralph's browser draws them (lib/canvas/measure-jobs.ts): the source page first
    const pages = (prod ? prod.pages : [sourcePage]).map((page) => ({ page, pageFile: page.startsWith('/') ? null : join(params.sessionDir, page) }))
    const got = await measurePages({
      sessionId: params.sessionId, base, pages,
      label: `Building the design system from ${prod ? prod.name : sourcePage}`,
      initiator: params.initiator, jobId: params.jobId,
    })
    if ('measure' in got) return got
    job = runWorker<{ ok: boolean; ms: number; bytes: number; meta: DesignSystemMeta }>({
      action: 'generate',
      sessionId: params.sessionId,
      sessionDir: params.sessionDir,
      publicRoot: join(process.cwd(), 'public'),
      sourcePage,
      measures: got.measured.map((m) => m.path),
      ...(prod ? { pages: prod.pages, productionName: prod.name } : {}),
    }, prod ? 180_000 + prod.pages.length * 30_000 : 180_000).finally(() => inFlightGen.delete(key))
    inFlightGen.set(key, job)
  }
  const res = await job
  return { ...res, fonts: sessionFontUrls(params.sessionId, params.sessionDir) }
}

export async function publishDesignSystem(params: {
  sessionId: string
  sessionDir: string
}): Promise<{ ok: boolean; ms: number; version: number; variableCount: number; driftedPages: string[]; meta: DesignSystemMeta }> {
  return runWorker({
    action: 'publish',
    sessionId: params.sessionId,
    sessionDir: params.sessionDir,
  })
}

export async function diffCanvasWorkingCopy(params: {
  sessionId: string
  sessionDir: string
  page: string
  workingCopyPath: string
}): Promise<CanvasSyncDiff> {
  return runWorker({
    action: 'diff',
    sessionId: params.sessionId,
    sessionDir: params.sessionDir,
    page: params.page,
    workingCopyPath: params.workingCopyPath,
  })
}
