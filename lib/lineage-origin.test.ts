import { describe, expect, it } from 'vitest'
import { originFrom, originIn } from './lineage-store'
import type { GenerationRecord } from './types'

const rec = (resultImage: string, sources: string[] = [], extra: Partial<GenerationRecord> = {}): GenerationRecord => ({
  id: resultImage, sourceImages: sources, parentImage: sources[0], preset: '', userPrompt: '', actualPromptSent: '',
  resultImage, timestamp: '2026-12-17T00:00:00Z', mode: sources.length ? 'edit' : 'generate', ...extra,
})

describe('where a picture comes from (L, 17 Dec 2026)', () => {
  const records = [
    rec('lemon-v1.png'),                                   // made from nothing
    rec('portrait-edit.jpg', ['portrait.jpg']),            // an edit of an uploaded photo (no record of its own)
    rec('portrait-edit-cr.jpg', ['portrait-edit.jpg'], { mode: 'camera-raw' }),
    rec('lemon-cr.png', ['lemon-v1.png'], { mode: 'camera-raw' }),
    rec('scene.png', ['lemon-v1.png', 'portrait.jpg'], { mode: 'compose' }),
    rec('brand/logo.png', [], { mode: 'brand' }),
    rec('marked.png', ['portrait.jpg'], { origin: 'generated' }), // a record's own mark wins
  ]
  it('a picture without a record was supplied: the client\'s', () => expect(originIn(records, 'portrait.jpg')).toBe('client'))
  it('a picture made from nothing is generated', () => expect(originIn(records, 'lemon-v1.png')).toBe('generated'))
  it('made from a client photo stays the client\'s, through every step', () => {
    expect(originIn(records, 'portrait-edit.jpg')).toBe('client')
    expect(originIn(records, 'portrait-edit-cr.jpg')).toBe('client')
  })
  it('a grade of a generated picture stays generated', () => expect(originIn(records, 'lemon-cr.png')).toBe('generated'))
  it('one client source is enough', () => expect(originIn(records, 'scene.png')).toBe('client'))
  it('names compare with or without folder', () => {
    expect(originIn(records, 'brand/logo.png')).toBe('generated')
    expect(originIn(records, 'logo.png')).toBe('generated')
  })
  it('a record\'s own origin decides', () => expect(originIn(records, 'marked.png')).toBe('generated'))
  it('a new picture: from nothing generated, from a client photo the client\'s', () => {
    expect(originFrom(records, [])).toBe('generated')
    expect(originFrom(records, ['lemon-cr.png', 'portrait-edit.jpg'])).toBe('client')
  })
  it('a loop in old records ends on the safe side', () => {
    expect(originIn([rec('a.png', ['b.png']), rec('b.png', ['a.png'])], 'a.png')).toBe('client')
  })
})
