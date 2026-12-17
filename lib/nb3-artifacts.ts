/**
 * lib/nb3-artifacts.ts — Persists Nano Banana 3 multi-part outputs cleanly:
 *   • Single raster (JPEG / RGBA PNG / WebP) with real MIME extension + optional PhotoCraft alpha defringe
 *   • Editable Layered SVG (`SVG_LAYERING`): saves `<base>.svg` + `<base>.png` preview
 *   • Raster Layer Decomposition: saves `<base>-layer-1..N.png` + composited `<base>.png` + PhotoCraft `<base>.psd`
 */
import { inlineSvgFonts } from './svg-fonts'
import { nameLayers } from './layers'
import { access, writeFile } from 'fs/promises'
import path from 'path'
import sharp from 'sharp'
import type { GeminiOutputPart, ImageBackground, ImageTask, ThinkingLevel } from './gemini'
import { IMAGE_MODEL } from './gemini'
import { defringeImage, packLayersToPsd } from './craft/psd-pack'
import type { Nb3Lineage } from './types'

async function exists(p: string): Promise<boolean> {
  try {
    await access(p)
    return true
  } catch {
    return false
  }
}

export async function uniqueStem(dir: string, base: string, ext: string): Promise<{ stem: string; filename: string }> {
  const first = `${base}.${ext}`
  if (!(await exists(path.join(dir, first)))) return { stem: base, filename: first }
  for (let i = 2; i < 200; i++) {
    const stem = `${base}-${i}`
    const filename = `${stem}.${ext}`
    if (!(await exists(path.join(dir, filename)))) return { stem, filename }
  }
  const stem = `${base}-${Date.now()}`
  return { stem, filename: `${stem}.${ext}` }
}

function decodeDataUrl(dataUrl: string): Buffer {
  const idx = dataUrl.indexOf(';base64,')
  const raw = idx >= 0 ? dataUrl.slice(idx + ';base64,'.length) : dataUrl
  return Buffer.from(raw, 'base64')
}

export interface PersistNb3Options {
  outputDir: string
  baseName: string
  outputs: GeminiOutputPart[]
  task?: ImageTask
  background?: ImageBackground
  thinkingLevel?: ThinkingLevel
  packPsd?: boolean
  defringe?: boolean
  maskUsed?: boolean
  /** The model that made it (the answer's own: the fallback when Nano Banana 3 was busy). */
  model?: string
  /** Relative prefix for `nb3.layers` / `nb3.psdFile` / `nb3.svgFile` when saving in a subdir like `brand/`. */
  relPrefix?: string
}

export interface PersistNb3Result {
  /** Primary display file (PNG/JPG/WebP) registered as `resultImage`. */
  filename: string
  /** All filenames created (for reporting / snackbars). */
  createdFiles: string[]
  nb3: Nb3Lineage
  /** The answer's other pictures (an answer may hold more than one): each its own file, recorded by the caller like
   *  `filename` — never thrown away, never taken for layers (B, 17 Dec 2026). */
  extraFiles: string[]
}

export async function persistNb3Outputs(opts: PersistNb3Options): Promise<PersistNb3Result> {
  const {
    outputDir,
    baseName,
    outputs,
    task = 'generate',
    background,
    thinkingLevel,
    packPsd,
    defringe,
    maskUsed,
    relPrefix = '',
  } = opts
  const rel = (f: string) => (relPrefix ? `${relPrefix}${f}` : f)
  const createdFiles: string[] = []

  const svgPart = outputs.find((o) => o.ext === 'svg')
  const rasterParts = outputs.filter((o) => o.ext !== 'svg')

  // ── Case 1: Editable Layered SVG (`SVG_LAYERING`) ─────────────────────────
  if (svgPart) {
    const { stem, filename: svgName } = await uniqueStem(outputDir, baseName, 'svg')
    // its web fonts written into the file: an SVG shown as <img> loads nothing external (lib/svg-fonts.ts)
    const { svg: selfContained, inlined } = await inlineSvgFonts(decodeDataUrl(svgPart.dataUrl).toString('utf8'))
    if (inlined.length) console.log(`[nb3] ${svgName}: fonts written in from ${inlined.join(', ')}`)
    const svgBuf = Buffer.from(selfContained, 'utf8')
    await writeFile(path.join(outputDir, svgName), svgBuf)
    createdFiles.push(rel(svgName))

    // Also write PNG preview beside the SVG so thumbnails, Image Studio, and legacy viewers render crisply.
    const pngName = `${stem}.png`
    const pngPath = path.join(outputDir, pngName)
    if (rasterParts[0]) {
      const rBuf = decodeDataUrl(rasterParts[0].dataUrl)
      if (rasterParts[0].ext === 'png') {
        await writeFile(pngPath, rBuf)
      } else {
        await sharp(rBuf).png().toFile(pngPath)
      }
    } else {
      await sharp(svgBuf).png().toFile(pngPath)
    }
    createdFiles.push(rel(pngName))

    return {
      filename: pngName,
      createdFiles,
      nb3: {
        model: opts.model || IMAGE_MODEL,
        task: 'svg-layering',
        background,
        thinkingLevel,
        svgFile: rel(svgName),
        maskUsed: maskUsed || undefined,
      },
      extraFiles: [],
    }
  }

  // ── Case 2: Multi-Layer Decomposition (2+ RGBA raster layers → PNGs + composite + PhotoCraft PSD) ──
  // Only a split is layers: two pictures in any other answer are two pictures (Case 3).
  if (task === 'layer-decomposition') {
    const { stem, filename: compName } = await uniqueStem(outputDir, baseName, 'png')
    const layerFiles: string[] = []
    const layerAbsPaths: string[] = []
    const layerNames: string[] = []

    for (let i = 0; i < rasterParts.length; i++) {
      const lBuf = decodeDataUrl(rasterParts[i].dataUrl)
      const lname = `${stem}-layer-${i + 1}.png`
      const labs = path.join(outputDir, lname)
      // Always normalize decomposed layers to lossless PNG so alpha is preserved on disk.
      if (rasterParts[i].ext === 'png') await writeFile(labs, lBuf)
      else await sharp(lBuf).png().toFile(labs)

      if (defringe && i > 0) {
        try {
          await defringeImage(labs, labs, { mode: 'decontaminate', radius: 3, amount: 0.8 })
        } catch (err) {
          console.warn(`[nb3] defringe layer ${i + 1} skipped:`, err)
        }
      }

      layerFiles.push(rel(lname))
      layerAbsPaths.push(labs)
      layerNames.push(i === 0 ? 'Layer 1 · Background Plate' : `Layer ${i + 1}`)
      createdFiles.push(rel(lname))
    }

    // Build flattened composite preview PNG from bottom-to-top layers via Sharp.
    if (layerAbsPaths.length === 1) {
      await sharp(layerAbsPaths[0]).png().toFile(path.join(outputDir, compName))
    } else if (layerAbsPaths.length > 1) {
      const baseMeta = await sharp(layerAbsPaths[0]).metadata()
      const w = baseMeta.width || 1024
      const h = baseMeta.height || 1024
      const overlays = await Promise.all(
        layerAbsPaths.slice(1).map(async (p) => ({
          input: await sharp(p).resize(w, h, { fit: 'fill' }).png().toBuffer(),
        })),
      )
      await sharp(layerAbsPaths[0]).ensureAlpha().composite(overlays).png().toFile(path.join(outputDir, compName))
    }
    createdFiles.unshift(rel(compName))

    // Names, not numbers: the model sends none, so Oskar's text model looks at the layers and names them (~13 s).
    let layerState = layerFiles.map((file, i) => ({ file, name: i === 0 ? 'Background' : `Layer ${i + 1}` }))
    try {
      const meta = await sharp(layerAbsPaths[0]).metadata()
      const names = await nameLayers(outputDir, layerState.map((l, i) => ({ ...l, file: path.basename(layerAbsPaths[i]) })), meta.width!, meta.height!)
      layerState = layerState.map((l, i) => ({ ...l, name: names[i] || l.name }))
    } catch (err) {
      console.warn('[nb3] naming the layers failed; they keep plain names:', err)
    }
    // The Photoshop file when it was asked for ("Decompose to PSD", the PSD output, Layered PSD): with the layers' names.
    // A plain split (Layers › Decompose Scene) writes none; Download writes it from the layers as they are then.
    let psdFile: string | undefined
    if (packPsd === true && layerAbsPaths.length > 0) {
      const psdName = `${stem}.psd`
      await packLayersToPsd(layerAbsPaths.map((p, i) => ({ path: p, name: layerState[i].name })), path.join(outputDir, psdName))
      psdFile = rel(psdName)
      createdFiles.push(psdFile)
    }

    return {
      filename: compName,
      createdFiles,
      nb3: {
        model: opts.model || IMAGE_MODEL,
        task: 'layer-decomposition',
        background: background || 'auto',
        thinkingLevel,
        layers: layerFiles,
        layerState,
        psdFile,
        maskUsed: maskUsed || undefined,
        defringed: Boolean(defringe && rasterParts.length > 1) || undefined,
      },
      extraFiles: [],
    }
  }

  // ── Case 3: the picture(s): each raster part its own file (PNG when the background is clear), the first one primary ──
  if (!rasterParts.length) throw new Error('Nano Banana 3 returned no image data')
  const saveOne = async (part: GeminiOutputPart) => {
    const wantPng = background === 'transparent' || part.ext === 'png'
    const ext = wantPng ? 'png' : part.ext
    const { stem, filename } = await uniqueStem(outputDir, baseName, ext)
    const absPath = path.join(outputDir, filename)
    const buf = decodeDataUrl(part.dataUrl)
    if (wantPng && part.ext !== 'png') await sharp(buf).png().toFile(absPath)
    else await writeFile(absPath, buf)
    let defringed = false
    if (defringe && ext === 'png') {
      try {
        await defringeImage(absPath, absPath, { mode: 'decontaminate', radius: 3, amount: 0.85 })
        defringed = true
      } catch (err) {
        console.warn('[nb3] defringe skipped:', err)
      }
    }
    createdFiles.push(rel(filename))
    return { stem, filename, absPath, defringed }
  }
  const first = await saveOne(rasterParts[0])
  const extraFiles: string[] = []
  for (const part of rasterParts.slice(1)) extraFiles.push(rel((await saveOne(part)).filename))
  if (extraFiles.length) console.log(`[nb3] the answer held ${rasterParts.length} pictures: all kept (${[first.filename, ...extraFiles].join(', ')})`)

  // Optional single-layer PSD export when user explicitly requests Save to PSD
  let psdFile: string | undefined
  if (packPsd) {
    const psdName = `${first.stem}.psd`
    try {
      await packLayersToPsd([{ path: first.absPath, name: first.stem }], path.join(outputDir, psdName))
      psdFile = rel(psdName)
      createdFiles.push(psdFile)
    } catch (err) {
      console.warn('[nb3] single-layer PSD packing skipped:', err)
    }
  }

  return {
    filename: first.filename,
    createdFiles,
    nb3: {
      model: opts.model || IMAGE_MODEL,
      task,
      background,
      thinkingLevel,
      psdFile,
      maskUsed: maskUsed || undefined,
      defringed: first.defringed || undefined,
    },
    extraFiles,
  }
}
