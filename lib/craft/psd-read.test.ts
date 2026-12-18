import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterAll, describe, expect, it } from 'vitest'
import { openPsd, runLayersAction } from '../layers'
import { packLayersToPsd } from './psd-pack'
import { readPsd } from './psd-read'

const native = existsSync(join(process.cwd(), 'craft/image/target/release/craft-image')) || existsSync(join(process.cwd(), 'scripts/craft-image/develop.cjs'))
// a session of its own in public/, as openPsd writes the session's LINEAGE.json
const session = `zz-psd-read-test-${process.pid}`, dir = join(process.cwd(), 'public', session)
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const png = (w: number, h: number, c: string, box?: [number, number, number, number]) => {
  const [x, y, bw, bh] = box || [0, 0, w, h]
  return sharp({ create: { width: w, height: h, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: { create: { width: bw, height: bh, channels: 4, background: c } }, left: x, top: y }]).png().toBuffer()
}

describe.skipIf(!native)('a Photoshop file becomes a layered picture', () => {
  it('keeps names, order, places, eye and opacity, and never writes over the file', async () => {
    mkdirSync(dir, { recursive: true })
    const file = join(dir, 'kunde.psd')
    await packLayersToPsd([
      { buffer: await png(40, 30, '#203040'), name: 'Hintergrund' },
      { buffer: await png(40, 30, '#ff0000', [5, 6, 10, 8]), name: 'Glas', opacity: 128 },
      { buffer: await png(40, 30, '#00ff00', [20, 10, 4, 4]), name: 'Löffel', visible: false },
    ], file)
    const before = readFileSync(file)
    const read = await readPsd(file)
    expect([read.width, read.height, read.layers.map((l) => l.name)]).toEqual([40, 30, ['Hintergrund', 'Glas', 'Löffel']])

    const o = await openPsd(dir, 'kunde.psd')
    expect(o.picture).toBe('kunde.png')
    expect(o.layers.map((l) => [l.name, !!l.hidden, l.opacity ?? 1])).toEqual([['Hintergrund', false, 1], ['Glas', false, 0.502], ['Löffel', true, 1]])
    const glass = await sharp(join(dir, o.layers[1].file)).raw().toBuffer({ resolveWithObject: true })
    expect([glass.info.width, glass.info.height]).toEqual([40, 30])
    expect([...glass.data.subarray((6 * 40 + 5) * 4, (6 * 40 + 5) * 4 + 4)]).toEqual([255, 0, 0, 255])
    expect(glass.data[(5 * 40 + 5) * 4 + 3]).toBe(0)

    // it is a layered picture like a split one: state, web markup, and a .psd of its own beside the client's
    const noEntry = async () => {}
    expect((await runLayersAction(dir, 'kunde.png', { action: 'state' }, noEntry)).layers).toHaveLength(3)
    const web = await runLayersAction(dir, 'kunde.png', { action: 'web' }, noEntry)
    expect(web.markup).toContain('--ol-w:40;--ol-h:30')
    expect(web.markup).toContain('left:12.5%;top:20%;width:25%')
    expect(web.markup).not.toContain('ffel') // the spoon is off
    expect((await runLayersAction(dir, 'kunde.png', { action: 'psd' }, noEntry)).files).toEqual(['kunde-oskar.psd'])
    expect(readFileSync(file).equals(before)).toBe(true)
  })

  it('says what is wrong with a file that is none', async () => {
    const bad = join(mkdtempSync(join(tmpdir(), 'psd-bad-')), 'x.psd')
    const { writeFileSync } = await import('node:fs')
    writeFileSync(bad, 'not a psd')
    await expect(readPsd(bad)).rejects.toThrow(/not a Photoshop file/)
  })
})
