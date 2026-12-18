import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtemp, rm, readFile, writeFile, stat } from 'fs/promises'
import { tmpdir } from 'os'
import path from 'path'
import sharp from 'sharp'
import { packLayersToPsd, defringeImage, refineMaskBuffer } from './psd-pack'
import { runImageOp } from '../image-ops'
import { persistNb3Outputs } from '../nb3-artifacts'
import { getPresetsForMode } from '../image-presets'
import { findDeliverable } from '../brand-deliverables'

// the text model names a split's layers: no network call in a test
vi.mock('../layers', async (orig) => ({ ...(await orig<typeof import('../layers')>()), nameLayers: async () => ['Sky', 'Sun'] }))

async function makeRgbaPng(
  width: number,
  height: number,
  pixelFn: (x: number, y: number) => [number, number, number, number],
): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = pixelFn(x, y)
      const i = (y * width + x) * 4
      raw[i] = r
      raw[i + 1] = g
      raw[i + 2] = b
      raw[i + 3] = a
    }
  }
  return sharp(raw, { raw: { width, height, channels: 4 } }).png().toBuffer()
}

describe('PhotoCraft PSD / Defringe / Mask + Nano Banana 3 Pipeline', () => {
  let dir: string

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'oskar-nb3-test-'))
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('packs multi-layer RGBA PNGs into a valid Photoshop 8BPS PSD', async () => {
    const bgPath = path.join(dir, 'bg.png')
    const fgPath = path.join(dir, 'fg.png')
    const outPsd = path.join(dir, 'scene.psd')

    await writeFile(bgPath, await makeRgbaPng(64, 48, () => [30, 60, 120, 255]))
    await writeFile(
      fgPath,
      await makeRgbaPng(64, 48, (x, y) =>
        x >= 16 && x < 48 && y >= 12 && y < 36 ? [240, 180, 40, 255] : [0, 0, 0, 0],
      ),
    )

    const res = await packLayersToPsd(
      [
        { path: bgPath, name: 'Background Plate' },
        { path: fgPath, name: 'Golden Emblem', opacity: 255, blendMode: 'normal' },
      ],
      outPsd,
    )

    expect(res.width).toBe(64)
    expect(res.height).toBe(48)
    expect(res.layerCount).toBe(2)

    const bytes = await readFile(outPsd)
    // PSD magic header: "8BPS", version 1 (PSD), channels 3/4, height (48), width (64)
    expect(bytes.subarray(0, 4).toString('ascii')).toBe('8BPS')
    expect(bytes.readUInt16BE(4)).toBe(1)
    expect(bytes.readUInt32BE(14)).toBe(48)
    expect(bytes.readUInt32BE(18)).toBe(64)
  })

  it('defringes RGBA cutout halo via PhotoCraft matting decontamination', async () => {
    const inPng = path.join(dir, 'cutout.png')
    const outPng = path.join(dir, 'cutout-clean.png')

    // Red circle with semi-transparent bright-green chroma fringe on its rim
    const buf = await makeRgbaPng(40, 40, (x, y) => {
      const d = Math.hypot(x - 20, y - 20)
      if (d < 10) return [220, 30, 30, 255]
      if (d < 13) return [40, 230, 40, 120] // green spill rim
      return [0, 0, 0, 0]
    })
    await writeFile(inPng, buf)

    await defringeImage(inPng, outPng, { mode: 'decontaminate', radius: 4, amount: 0.9 })

    const meta = await sharp(outPng).metadata()
    expect(meta.width).toBe(40)
    expect(meta.height).toBe(40)
    expect(meta.channels).toBe(4)

    // Verify red jumped significantly (40 → >100) and green spill dropped sharply (230 → <160)
    const { data } = await sharp(outPng).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const rimIdx = (20 * 40 + 31) * 4 // d = 11 (inside rim, originally [40, 230, 40, 120])
    expect(data[rimIdx]).toBeGreaterThan(100)
    expect(data[rimIdx + 1]).toBeLessThan(160)
    expect(data[rimIdx + 3]).toBeGreaterThan(50)
  })

  it('refines hard binary masks to match target dimensions with expand + feather', async () => {
    const maskIn = await makeRgbaPng(32, 32, (x, y) =>
      x >= 10 && x < 22 && y >= 10 && y < 22 ? [255, 255, 255, 255] : [0, 0, 0, 255],
    )
    const refined = await refineMaskBuffer(maskIn, 64, 48, 2, 1)
    const meta = await sharp(refined).metadata()
    expect(meta.width).toBe(64)
    expect(meta.height).toBe(48)
  })

  it('runs image_ops pack-psd, defringe, and svg-edit-text cleanly', async () => {
    const pngPath = path.join(dir, 'icon.png')
    await writeFile(
      pngPath,
      await makeRgbaPng(32, 32, (x, y) => (x > 8 && x < 24 && y > 8 && y < 24 ? [20, 180, 120, 255] : [0, 0, 0, 0])),
    )

    const psdRes = await runImageOp(dir, 'icon.png', { operation: 'pack-psd', params: {} })
    expect(psdRes.ok).toBe(true)
    expect(psdRes.outputs[0]).toMatch(/\.psd$/)
    const psdBytes = await readFile(path.join(dir, psdRes.outputs[0]))
    expect(psdBytes.subarray(0, 4).toString('ascii')).toBe('8BPS')

    const defringeRes = await runImageOp(dir, 'icon.png', {
      operation: 'defringe',
      params: { mode: 'decontaminate', radius: 3, amount: 0.85 },
    })
    expect(defringeRes.ok).toBe(true)
    expect(defringeRes.outputs[0]).toContain('-defringe.png')

    // Live zero-cost SVG <text> + <textPath> editing
    const svgSample = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100">
      <defs><path id="arc" d="M 10 80 Q 100 10 190 80"/></defs>
      <g id="layer-text">
        <text><textPath href="#arc">FALCAMEL CAFE</textPath></text>
        <text x="100" y="90">DUBAI 2026</text>
      </g>
    </svg>`
    await writeFile(path.join(dir, 'badge.svg'), svgSample)
    await writeFile(path.join(dir, 'badge.png'), await sharp(Buffer.from(svgSample)).png().toBuffer())

    const svgRes = await runImageOp(dir, 'badge.svg', {
      operation: 'svg-edit-text',
      params: {
        replacements: [
          { index: 0, text: 'FALCAMEL ROASTERY' },
          { index: 1, text: 'ZURICH & DUBAI' },
        ],
        previewFilename: 'badge.png',
      },
    })
    expect(svgRes.ok).toBe(true)
    const updatedSvg = await readFile(path.join(dir, 'badge.svg'), 'utf8')
    expect(updatedSvg).toContain('FALCAMEL ROASTERY')
    expect(updatedSvg).toContain('ZURICH &amp; DUBAI')
    expect((await stat(path.join(dir, 'badge.png'))).size).toBeGreaterThan(100)
  })

  it.each([true, undefined])('persists a split into PNGs + composite + named layers; the Photoshop file when asked (packPsd: %s)', async (packPsd) => {
    const l1 = await makeRgbaPng(48, 36, () => [20, 30, 50, 255])
    const l2 = await makeRgbaPng(48, 36, (x, y) => (x > 12 && x < 36 && y > 8 && y < 28 ? [245, 158, 11, 255] : [0, 0, 0, 0]))

    const res = await persistNb3Outputs({
      outputDir: dir,
      baseName: 'hero-cliff',
      task: 'layer-decomposition',
      thinkingLevel: 'HIGH',
      packPsd,
      outputs: [
        { role: 'layer', mimeType: 'image/png', ext: 'png', dataUrl: `data:image/png;base64,${l1.toString('base64')}` },
        { role: 'layer', mimeType: 'image/png', ext: 'png', dataUrl: `data:image/png;base64,${l2.toString('base64')}` },
      ],
    })

    expect(res.filename).toBe('hero-cliff.png')
    expect(res.nb3.layers).toEqual(['hero-cliff-layer-1.png', 'hero-cliff-layer-2.png'])
    // named by the text model (mocked here)
    expect(res.nb3.layerState).toEqual([{ file: 'hero-cliff-layer-1.png', name: 'Sky' }, { file: 'hero-cliff-layer-2.png', name: 'Sun' }])
    if (!packPsd) {
      expect(res.nb3.psdFile).toBeUndefined()
      await expect(readFile(path.join(dir, 'hero-cliff.psd'))).rejects.toThrow()
      return
    }
    expect(res.nb3.psdFile).toBe('hero-cliff.psd')
    const psd = await readFile(path.join(dir, 'hero-cliff.psd'))
    expect(psd.subarray(0, 4).toString('ascii')).toBe('8BPS')
    // named as in the Layers tab, not "Layer 1…N"
    for (const name of ['Sky', 'Sun']) expect(psd.includes(Buffer.from(name, 'utf16le').swap16())).toBe(true)
  })

  it('keeps every picture of an ordinary answer as its own file, never as layers (B, 17 Dec 2026)', async () => {
    const a = await makeRgbaPng(40, 30, () => [200, 40, 40, 255])
    const b = await makeRgbaPng(40, 30, () => [40, 40, 200, 255])
    const res = await persistNb3Outputs({
      outputDir: dir,
      baseName: 'two-cups',
      task: 'generate',
      outputs: [
        { role: 'composite', mimeType: 'image/png', ext: 'png', dataUrl: `data:image/png;base64,${a.toString('base64')}` },
        { role: 'composite', mimeType: 'image/png', ext: 'png', dataUrl: `data:image/png;base64,${b.toString('base64')}` },
      ],
    })
    expect(res.filename).toBe('two-cups.png')
    expect(res.extraFiles).toEqual(['two-cups-2.png'])
    expect(res.nb3.layers).toBeUndefined()
    expect(res.nb3.psdFile).toBeUndefined()
    const [pa, pb] = await Promise.all([sharp(path.join(dir, 'two-cups.png')).raw().toBuffer(), sharp(path.join(dir, 'two-cups-2.png')).raw().toBuffer()])
    expect([pa[0], pb[2]]).toEqual([200, 200]) // each file is its own picture, not a composite
  })

  it('persists NB3 SVG_LAYERING outputs as paired .svg + .png preview', async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><circle cx="60" cy="60" r="50" fill="#10B981"/><text x="60" y="65">OSKAR</text></svg>`
    const png = await sharp(Buffer.from(svg)).png().toBuffer()

    const res = await persistNb3Outputs({
      outputDir: dir,
      baseName: 'brand-mark',
      task: 'svg-layering',
      thinkingLevel: 'HIGH',
      outputs: [
        { role: 'svg', mimeType: 'image/svg+xml', ext: 'svg', dataUrl: `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}` },
        { role: 'composite', mimeType: 'image/png', ext: 'png', dataUrl: `data:image/png;base64,${png.toString('base64')}` },
      ],
    })

    expect(res.filename).toBe('brand-mark.png')
    expect(res.nb3.svgFile).toBe('brand-mark.svg')
    expect(await readFile(path.join(dir, 'brand-mark.svg'), 'utf8')).toContain('OSKAR')
  })

  it('declares valid NB3 preset categories and brand deliverable defaults', () => {
    const genWebReady = getPresetsForMode('generate').find((c) => c.label.includes('Web-Ready'))
    expect(genWebReady?.presets.length).toBeGreaterThanOrEqual(3)
    // what is a tool of the picture editor (split, cut out, vector, remove, another camera) is no preset (18 Dec 2026)
    for (const c of getPresetsForMode('edit')) for (const p of c.presets) expect([p.label, p.nb3]).toEqual([p.label, undefined])
    expect(findDeliverable('logo')?.nb3?.task).toBe('svg-layering')
    expect(findDeliverable('website-hero')?.nb3?.thinkingLevel).toBe('HIGH')
  })
})
