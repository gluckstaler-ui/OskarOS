/**
 * Lineage Store (WP-1C / WP-2C — added 2026-04-17)
 *
 * Persistent record of every Nano Banana generation in a session.
 * Stored as a sidecar JSON at `public/{sessionId}/LINEAGE.json`.
 *
 * Why a sidecar instead of folding into IMAGES.md:
 *   - IMAGES.md is human-edited by CD (statuses, reprompts, analysis text).
 *     Forcing a machine-strict format there would conflict with CD edits.
 *   - LINEAGE.json is append-only, machine-only — safe to evolve.
 *   - On reload, we merge: source images come from disk + IMAGES.md;
 *     generation records come from LINEAGE.json. Same SourceImage[] shape.
 *
 * Schema:
 *   {
 *     version: 1,
 *     records: GenerationRecord[]    // chronological, append-only
 *   }
 */

import { readFile, writeFile, mkdir, rename } from 'fs/promises'
import path from 'path'
import type { GenerationRecord } from './types'

interface LineageFile {
  version: 1
  records: GenerationRecord[]
}

const EMPTY: LineageFile = { version: 1, records: [] }

function lineagePath(sessionId: string): string {
  return path.join(process.cwd(), 'public', sessionId, 'LINEAGE.json')
}

/**
 * Read all generation records for a session. Returns empty list if the
 * file is missing or unreadable — this is best-effort, never throws.
 */
export async function readLineage(sessionId: string): Promise<GenerationRecord[]> {
  try {
    const raw = await readFile(lineagePath(sessionId), 'utf-8')
    const parsed = JSON.parse(raw) as LineageFile
    if (parsed?.version === 1 && Array.isArray(parsed.records)) {
      return parsed.records
    }
    return []
  } catch {
    return []
  }
}

/**
 * One writer per session (CR.7, 2026-12-01): `fn` runs after every earlier call for the same session has
 * finished, in this process. appendLineage runs under it, so two saves at once keep both records (the
 * read-append-write used to interleave: the later write dropped the earlier record). Callers that must
 * pick a file name and record it as one step (Camera Raw's save) run that step under it too and call
 * `appendLineageLocked` inside.
 */
const chains = new Map<string, Promise<unknown>>()
export function withSessionLock<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
  const prev = chains.get(sessionId) ?? Promise.resolve()
  const next = prev.catch(() => {}).then(fn)
  const tail = next.catch(() => {})
  chains.set(sessionId, tail)
  void tail.then(() => { if (chains.get(sessionId) === tail) chains.delete(sessionId) })
  return next
}

/**
 * Append a single generation record (a record with the same id is replaced). Runs under the session's
 * lock and writes a temporary file, then renames it, so a reader never sees half a file.
 */
export async function appendLineage(
  sessionId: string,
  record: GenerationRecord
): Promise<void> {
  return withSessionLock(sessionId, () => appendLineageLocked(sessionId, record))
}

/** appendLineage for a caller already inside `withSessionLock(sessionId, …)`. */
export async function appendLineageLocked(
  sessionId: string,
  record: GenerationRecord
): Promise<void> {
  const file = lineagePath(sessionId)
  await mkdir(path.dirname(file), { recursive: true })
  const existing = await readLineage(sessionId)
  const filtered = existing.filter((r) => r.id !== record.id)
  filtered.push(record)
  const payload: LineageFile = { version: 1, records: filtered }
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tmp, JSON.stringify(payload, null, 2), 'utf-8')
  await rename(tmp, file)
}

/**
 * Build a stable id for a new generation. Unique within a session.
 */
export function newGenerationId(): string {
  const ts = Date.now().toString(36)
  const rnd = Math.random().toString(36).slice(2, 7)
  return `gen-${ts}-${rnd}`
}

/** The origin of a new picture made from `sources` in a session (reads LINEAGE.json). */
export { originFrom, originIn } from './picture-origin'
import { originFrom } from './picture-origin'

export async function originOfNew(sessionId: string, sources: string[]): Promise<'client' | 'generated'> {
  return sources.length ? originFrom(await readLineage(sessionId), sources) : 'generated'
}
