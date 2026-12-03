import { mkdtempSync, readdirSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { hasEdits, wholeLayers, type CopyDoc } from './copy'
import { keepEdits } from './open'

const doc = (nodes: Record<string, object>, more: object = {}) => ({ name: 'd', pages: [1], nodes, ...more }) as unknown as CopyDoc

describe('wholeLayers: FigCraft files that keep only what differs from a component', () => {
  it('leaves a file written before as it is', () => {
    const nodes = { 1: { id: 1, name: 'Page', type: 'page', children: [2] }, 2: { id: 2, name: 'A', type: 'rectangle', parent: 1, width: 4, height: 5 } }
    expect(wholeLayers(doc(structuredClone(nodes))).nodes).toEqual(nodes)
  })

  it('fills a layer from its source, through a chain, with its own place in the tree', () => {
    const n = wholeLayers(doc({
      2: { mirror: true, id: 2, source: 3, parent: 20, children: [9], opacity: 0.5 },
      3: { mirror: true, id: 3, source: 4, parent: 30, name: 'Renamed' },
      4: { id: 4, name: 'Title', type: 'text', parent: 40, characters: 'Hello', style: { font_family: 'Inter' }, plugin_data: { 'oskar.id': 'x' }, width: 10, height: 2 },
    })).nodes as unknown as Record<string, Record<string, unknown>>
    expect(n[2]).toMatchObject({ id: 2, source: 3, parent: 20, children: [9], opacity: 0.5, name: 'Renamed', type: 'text', characters: 'Hello', style: { font_family: 'Inter' }, plugin_data: { 'oskar.id': 'x' }, width: 10 })
    expect(n[2].mirror).toBeUndefined()
    expect(n[3].children).toBeUndefined()
    expect(n[3].opacity).toBeUndefined()
  })

  it('takes a changed kind whole: nothing of the source\'s text stays', () => {
    const n = wholeLayers(doc({
      4: { id: 4, name: 'T', type: 'text', characters: 'old', runs: [1], width: 1, height: 1 },
      5: { mirror: true, id: 5, source: 4, kind: { type: 'text', characters: 'new' } },
    })).nodes as unknown as Record<string, Record<string, unknown>>
    expect(n[5]).toEqual({ id: 5, source: 4, name: 'T', type: 'text', characters: 'new', width: 1, height: 1 })
  })

  it('puts shared vector shapes back on their layers', () => {
    const d = wholeLayers(doc({
      4: { id: 4, name: 'V', type: 'vector', vectorRef: 1, width: 1, height: 1 },
      5: { mirror: true, id: 5, source: 4 },
      6: { mirror: true, id: 6, source: 4, vectorRef: 0 },
    }, { vectors: [{ a: 1 }, { b: 2 }] }) as never)
    const n = d.nodes as unknown as Record<string, Record<string, unknown>>
    expect([n[4].network, n[5].network, n[6].network]).toEqual([{ b: 2 }, { b: 2 }, { a: 1 }])
    expect('vectorRef' in n[4] || 'vectorRef' in n[5] || 'vectorRef' in n[6] || 'vectors' in d).toBe(false)
  })
})

describe('edits in a copy are never lost', () => {
  const built = Date.parse('2026-12-03T10:00:00.000Z')
  const copyDoc = doc({ 1: { id: 1, name: 'P', type: 'page', children: [2] }, 2: { id: 2, name: 'F', type: 'frame', plugin_data: { 'oskar.syncedAt': new Date(built).toISOString() } } })
  const at = (savedAfterMs: number) => {
    const dir = mkdtempSync(join(tmpdir(), 'copy-')), file = join(dir, 'a.figcraft')
    writeFileSync(file, 'x')
    const t = new Date(built + savedAfterMs)
    utimesSync(file, t, t)
    return { dir, file }
  }

  it('a copy the walk made has none; a later save has', () => {
    expect(hasEdits(at(0).file, copyDoc)).toBe(false)
    expect(hasEdits(at(60_000).file, copyDoc)).toBe(true)
  })

  it('keeps every edited copy under its own name', () => {
    const { dir, file } = at(60_000)
    expect(keepEdits(file, copyDoc, 'a.html')).toMatch(/^a\.edited-2026-12-0\d-\d{4}00\.figcraft$/)
    writeFileSync(file, 'y')
    utimesSync(file, new Date(built + 120_000), new Date(built + 120_000))
    expect(keepEdits(file, copyDoc, 'a.html')).toMatch(/^a\.edited-2026-12-0\d-\d{4}00\.figcraft$/)
    expect(readdirSync(dir)).toHaveLength(2)
  })

  it('edits BUILD HTML took go to .prev; a copy without edits stays where it is', () => {
    const { dir, file } = at(60_000)
    writeFileSync(join(dir, 'a.sync-diff.json'), JSON.stringify({ htmlFile: 'other/a.html' }))
    expect(keepEdits(file, copyDoc, 'a.html')).toMatch(/edited/) // another folder's a.html was handed over, not this one
    const b = at(60_000)
    writeFileSync(join(b.dir, 'a.sync-diff.json'), JSON.stringify({ htmlFile: 'a.html' }))
    expect(keepEdits(b.file, copyDoc, 'a.html')).toBe('a.prev.figcraft')
    expect(keepEdits(at(0).file, copyDoc, 'a.html')).toBeUndefined()
  })
})
