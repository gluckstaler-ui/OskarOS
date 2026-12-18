import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { layersMarkup } from './layers'
import { longPost } from './long-post'

describe('layers on a page (skills/scroll-layers)', () => {
  it('a split picture becomes one frame, every layer at its place, switched-off ones left out', () => {
    const web = (file: string, x: number, y: number, w: number, h: number) => ({ file, x, y, w, h })
    const html = layersMarkup('hero.png', [
      { file: 'a.png', name: 'Himmel', web: web('hero-web/01-himmel.webp', 0, 0, 2000, 1000) },
      { file: 'b.png', name: 'Kuh "Elsa"', web: web('hero-web/02-kuh.webp', 500, 250, 400, 300) },
      { file: 'c.png', name: 'Zaun', hidden: true, web: web('hero-web/03-zaun.webp', 0, 900, 2000, 100) },
    ], 2000, 1000)
    expect(html).toContain('style="--ol-w:2000;--ol-h:1000"')
    expect(html).toContain('style="left:25%;top:25%;width:20%" data-ol-depth="1" data-slot="hero-kuh-elsa" data-usage="layer"')
    expect(html.match(/<img/g)).toHaveLength(2)
  })

  it('the engines go into the page by script, and go in again after an edit', () => {
    const page = join(mkdtempSync(join(tmpdir(), 'ol-')), 'p.html')
    writeFileSync(page, '<head><style data-engine="scroll-layers"></style></head><body><script data-engine="scroll-craft"></script><script>ScrollCraft.mount(document)</script><script data-engine="scroll-layers"></script></body>')
    const run = () => execFileSync(process.execPath, ['skills/scroll-layers/inline.mjs', page], { encoding: 'utf8' })
    expect(run()).toContain('scroll-layers style, scroll-craft script, scroll-layers script')
    const once = readFileSync(page, 'utf8')
    expect(once).toContain('global.OskarLayers'); expect(once).toContain('.ol-frame {')
    run()
    expect(readFileSync(page, 'utf8')).toBe(once)
  })
})

describe('a job waits for a slow answer', () => {
  it('posts JSON, hands back status and data, and ends when the job is cancelled', async () => {
    const server = http.createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { if (b.includes('never')) return; res.statusCode = b.includes('bad') ? 500 : 200; res.end(JSON.stringify({ got: JSON.parse(b) })) }) })
    await new Promise<void>((r) => server.listen(0, r))
    const url = `http://localhost:${(server.address() as AddressInfo).port}/`
    expect(await longPost(url, { a: 'ä' })).toEqual({ ok: true, status: 200, data: { got: { a: 'ä' } } })
    expect((await longPost(url, { a: 'bad' })).ok).toBe(false)
    const stop = new AbortController(), p = longPost(url, { a: 'never' }, { signal: stop.signal })
    stop.abort()
    await expect(p).rejects.toThrow()
    server.closeAllConnections(); server.close()
  })
})
