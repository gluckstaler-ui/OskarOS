// lib/picture-origin.ts — where a picture comes from, read from its generation records (no disk access: the browser
// uses it too). The record store (lib/lineage-store.ts) re-exports it.
import type { GenerationRecord } from './types'

/**
 * Where a picture comes from (L, 17 Dec 2026). A picture without a generation record was supplied — uploaded, the
 * client's own: 'client'. A record's own `origin` decides; an older record is judged by what it was made from: any
 * client source makes it 'client', a picture made from nothing is 'generated'. Names compare with or without folder.
 */
export function originIn(records: GenerationRecord[], filename: string, seen: Set<string> = new Set()): 'client' | 'generated' {
  const name = filename.replace(/^\/+/, '')
  const base = name.split('/').pop()!
  if (seen.has(base)) return 'client' // a loop in old records: the safe answer
  seen.add(base)
  let rec: GenerationRecord | undefined
  for (const r of records) if (r.resultImage === name || r.resultImage.split('/').pop() === base) rec = r // the latest wins
  if (!rec) return 'client'
  if (rec.origin) return rec.origin
  return originFrom(records, [rec.parentImage, ...(rec.sourceImages || [])].filter(Boolean) as string[], seen)
}

/** The origin of a picture made from `sources`: 'client' if any of them is, 'generated' when there are none. */
export function originFrom(records: GenerationRecord[], sources: string[], seen: Set<string> = new Set()): 'client' | 'generated' {
  return sources.some((s) => originIn(records, s, new Set(seen)) === 'client') ? 'client' : 'generated'
}
