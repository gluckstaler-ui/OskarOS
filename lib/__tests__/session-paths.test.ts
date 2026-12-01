// @vitest-environment node
import { describe, it, expect } from 'vitest'
import path from 'path'
import { resolveSessionDir, resolveSessionFile, resolveSessionUrlFile, resolvePublicFile } from '../session-paths'

const PUB = path.resolve(process.cwd(), 'public')

describe('sessionDir', () => {
  it('accepts a plain session folder name', () => {
    expect(resolveSessionDir('2026-04-08-4')).toBe(path.join(PUB, '2026-04-08-4'))
    expect(resolveSessionDir('2026-01-26-whiskers-and-wookies')).toBe(path.join(PUB, '2026-01-26-whiskers-and-wookies'))
  })
  it.each([
    ['..'], ['.'], [''], ['../db'], ['a/b'], ['a\\b'], ['/etc'], ['x\0y'],
  ])('refuses %j', (id) => {
    expect(resolveSessionDir(id)).toBeNull()
  })
  it('refuses non-strings', () => {
    expect(resolveSessionDir(undefined)).toBeNull()
    expect(resolveSessionDir(null)).toBeNull()
    expect(resolveSessionDir(42)).toBeNull()
    expect(resolveSessionDir(['..'])).toBeNull()
  })
})

describe('sessionFile', () => {
  const S = '2026-04-08-4'
  it('accepts files and subfolder files inside the session', () => {
    expect(resolveSessionFile(S, 'vibe-1.html')).toBe(path.join(PUB, S, 'vibe-1.html'))
    expect(resolveSessionFile(S, 'Old_Vibes/vibe-11.html')).toBe(path.join(PUB, S, 'Old_Vibes', 'vibe-11.html'))
    expect(resolveSessionFile(S, 'Silke Lengler/Foo.dc.html')).toBe(path.join(PUB, S, 'Silke Lengler', 'Foo.dc.html'))
    expect(resolveSessionFile(S, 'a/../vibe-2.html')).toBe(path.join(PUB, S, 'vibe-2.html'))
  })
  it.each([
    ['../crm.html'],
    ['../../db/crm.db'],
    ['../../.env.local'],
    ['sub/../../other/vibe.html'],
    ['/etc/passwd'],
    ['..'],
    ['.'],
    [''],
    ['x\0.html'],
  ])('refuses %j', (file) => {
    expect(resolveSessionFile(S, file)).toBeNull()
  })
  it('refuses a traversing session id even with a harmless file', () => {
    expect(resolveSessionFile('..', 'admin.html')).toBeNull()
    expect(resolveSessionFile('', '.htaccess')).toBeNull()
  })
  it('does not treat a sibling folder with the same prefix as inside', () => {
    // public/2026-04-08-4 vs public/2026-04-08-4-evil
    expect(resolveSessionFile(S, '../2026-04-08-4-evil/x.html')).toBeNull()
  })
})

describe('resolveSessionUrlFile', () => {
  it('splits /<session>/<file>', () => {
    expect(resolveSessionUrlFile('/2026-04-08-4/index.html')).toBe(path.join(PUB, '2026-04-08-4', 'index.html'))
    expect(resolveSessionUrlFile('/2026-04-08-4/sub/page.html')).toBe(path.join(PUB, '2026-04-08-4', 'sub', 'page.html'))
  })
  it.each([
    ['/../db/crm.db'],
    ['/2026-04-08-4/../../.env.local'],
    ['/index.html'],
    ['/'],
    [''],
  ])('refuses %j', (p) => {
    expect(resolveSessionUrlFile(p)).toBeNull()
  })
  it('keeps a doubled leading slash inside public/', () => {
    expect(resolveSessionUrlFile('//etc/passwd')).toBe(path.join(PUB, 'etc', 'passwd'))
  })
})

describe('resolvePublicFile', () => {
  it('accepts any file under public/', () => {
    expect(resolvePublicFile('/uploads/hero.jpg')).toBe(path.join(PUB, 'uploads', 'hero.jpg'))
    expect(resolvePublicFile('generated-images/x.png')).toBe(path.join(PUB, 'generated-images', 'x.png'))
    expect(resolvePublicFile('/2026-04-08-4/a.jpg')).toBe(path.join(PUB, '2026-04-08-4', 'a.jpg'))
  })
  it.each([
    ['/../.env.local'],
    ['../db/crm.db'],
    ['/uploads/../../package.json'],
    ['/'],
    [''],
  ])('refuses %j', (p) => {
    expect(resolvePublicFile(p)).toBeNull()
  })
})
