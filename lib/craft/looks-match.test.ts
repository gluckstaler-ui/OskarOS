import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { fromJson, nonDefaults } from './camera-raw'
import { LOOKS, lookByName } from './looks'
import { matchColor } from './match-color'

describe('looks (H)', () => {
  it('every look is valid Camera Raw settings that change something', () => {
    for (const l of LOOKS) expect(Object.keys(nonDefaults(fromJson(l.settings))).length, l.name).toBeGreaterThan(2)
  })
  it('finds a look by its name, any case, or its start', () => {
    expect(lookByName('vintage film')?.name).toBe('Vintage Film')
    expect(lookByName('Golden')?.name).toBe('Golden Hour Warmth')
    expect(lookByName('nope')).toBeUndefined()
  })
  it('the five Edit tone presets are looks now', () => {
    expect(LOOKS.filter((l) => l.replaces).map((l) => l.replaces)).toEqual(['Vibrant', 'Brighten', 'Dramatic Contrast', 'Vintage Film', 'Color Grade'])
  })
})

describe('matchColor (H: one look for a set)', () => {
  it('moves a photo toward the reference colour, at strength', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'match-'))
    const noisy = (r: number, g: number, b: number) => {
      const W = 64, H = 64, buf = Buffer.alloc(W * H * 3)
      for (let i = 0; i < W * H; i++) { const d = ((i * 7919) % 41) - 20; buf[i * 3] = r + d; buf[i * 3 + 1] = g + d; buf[i * 3 + 2] = b + d }
      return sharp(buf, { raw: { width: W, height: H, channels: 3 } })
    }
    await noisy(170, 110, 60).png().toFile(join(dir, 'warm.png'))
    await noisy(60, 90, 160).png().toFile(join(dir, 'cool.png'))
    await matchColor(join(dir, 'warm.png'), join(dir, 'cool.png'), join(dir, 'full.png'), 1)
    await matchColor(join(dir, 'warm.png'), join(dir, 'cool.png'), join(dir, 'half.png'), 0.5)
    const mean = async (f: string) => (await sharp(join(dir, f)).stats()).channels.slice(0, 3).map((c) => c.mean)
    const [full, half] = [await mean('full.png'), await mean('half.png')]
    // at full strength it lands on the reference's colour (within a few levels), half way at 0.5
    expect(Math.abs(full[0] - 60)).toBeLessThan(6)
    expect(Math.abs(full[2] - 160)).toBeLessThan(6)
    expect(half[0]).toBeGreaterThan(full[0] + 20)
    expect(half[2]).toBeLessThan(full[2] - 20)
  })
})
