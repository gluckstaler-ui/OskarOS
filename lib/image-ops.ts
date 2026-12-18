/**
 * image-ops.ts — Sharp pipeline for the `image_ops` MCP tool (Phase 2 Tier B, 2026-04-30).
 *
 * Eight operations: crop / slice / resize / rotate / mirror / chroma-key /
 * format-convert / composite.
 *
 * rotate + mirror (Ralph 2026-07-16): DEFAULT IS OVERWRITE. A rotation or
 * mirror is a correction to the SAME asset (wrong EXIF orientation, flipped
 * scan) — not a derivative. Omitting `overwrite` means `overwrite: true`;
 * pass `overwrite: false` explicitly (or an `outputName`) to fork a copy.
 * All other ops keep their derive-by-default behavior.
 *
 * Side effects: every op that produces a new file appends an entry to IMAGES.md
 * with status `B-ROLL` so CD can review.
 */

import sharp from 'sharp'
import { join, basename } from 'path'
import { existsSync } from 'fs'
import { readFile, writeFile, appendFile, rename, rm, mkdir } from 'fs/promises'
import { resolveInside } from './session-paths'
import { renderCameraRaw, saveDeveloped, stageModule, cameraRawExt } from './craft/camera-raw-render'
import { defringeImage, packLayersToPsd } from './craft/psd-pack'
import { cutOut, enlargePlainly, pickMask, upscaleWithModel } from './nb3-actions'
import { runLayersAction, type LayersAction, type LayersResult } from './layers'
import { fromJson, nonDefaults } from './craft/camera-raw'
import { LOOKS, lookByName } from './craft/looks'
import { matchColor } from './craft/match-color'
import { flattenScan, straighten } from './craft/finish'
import { appendLineageLocked, newGenerationId, originFrom, readLineage, withSessionLock } from './lineage-store'

/**
 * WP-IMG-1..4 (2026-05-06): every op now accepts optional `outputName` and
 * `overwrite`. When `overwrite` is true and `outputName` is omitted, the new
 * file CLOBBERS the source. `outputName` always wins when present (server
 * accepts an extension or strips it and applies its own).
 *
 * Slice's `namingPattern` supports `{stem}` (source basename, no ext),
 * `{n}` (1-based tile index), `{r}` (row), `{c}` (col), `{ext}` (source ext).
 * Default = `{stem}-tile-{n}` (mockup default). Backwards compat: omitting
 * the field falls back to the legacy `r{r}c{c}` suffix scheme.
 *
 * Resize's `kernel` maps to Sharp's kernel option (`lanczos3` is the Sharp
 * default; we accept `nearest`/`cubic`/`bilinear`/`lanczos3`).
 */
export type ImageOp =
  | { operation: 'crop'; params: ({ x: number; y: number; w: number; h: number } | { aspect: '16:9' | '4:3' | '1:1' | '9:16' | '3:4' | '21:9' }) & { outputName?: string; overwrite?: boolean } }
  | { operation: 'slice'; params: { rows: number; cols: number; namingPattern?: string } }
  | { operation: 'resize'; params: { w?: number; h?: number; fit?: 'cover' | 'contain'; kernel?: 'nearest' | 'cubic' | 'bilinear' | 'lanczos3'; outputName?: string; overwrite?: boolean } }
  /**
   * rotate / mirror (Ralph 2026-07-16). Angle is clockwise degrees.
   * `overwrite` DEFAULTS TO TRUE for both — see file header.
   */
  | { operation: 'rotate'; params: { angle: 90 | 180 | 270; outputName?: string; overwrite?: boolean } }
  | { operation: 'mirror'; params: { axis: 'horizontal' | 'vertical'; outputName?: string; overwrite?: boolean } }
  | { operation: 'chroma-key'; params: { color?: string; tolerance?: number; feather?: number } }
  /**
   * cutout / upscale (C, 17 Dec 2026, lib/nb3-actions.ts). cutout: Nano Banana 3 says where the thing is, its alpha
   * goes onto the original's pixels at full size (`subject`: what to keep, default the main subject). upscale: a
   * generated picture by the model, a client's picture enlarged plainly — by its record's origin, never by choice.
   */
  | { operation: 'cutout'; params: { subject?: string; outputName?: string } }
  | { operation: 'upscale'; params: { size?: '2K' | '4K' | '8K'; outputName?: string } }
  /** pick-mask (E): a black-and-white mask of `subject` (found by Nano Banana 3) or of the alpha of `from` (a cut-out
   *  or layer in the session), written to `masks/` — the `mask` an edit inside an area takes. Not a picture of the library. */
  | { operation: 'pick-mask'; params: { subject?: string; from?: string; grow?: number } }
  /**
   * WP-IMG-5 (2026-05-06): format-convert with quality, lossless, and two
   * optional add-ons.
   *
   *   to: 'png' | 'jpeg' | 'webp'   — output container
   *   quality: 1..100                — JPG always, WEBP when lossless=false
   *   lossless: boolean              — WEBP only (PNG is implicitly lossless)
   *   alphaMatte: { color: '#RRGGBB' }
   *                                  — JPG only (composite over flat color
   *                                    when source has alpha; default white).
   *                                    Server applies alphaMatte BEFORE
   *                                    encoding so the final JPG never has
   *                                    a black-fringe halo.
   *   chromaKey: { color, tolerance, feather }
   *                                  — PNG only (eyedropper-fed key + tol +
   *                                    feather). Generates an alpha channel
   *                                    keyed against `color` ± tolerance,
   *                                    feathered across `feather` px so the
   *                                    edge isn't aliased.
   */
  | {
      operation: 'format-convert'
      params: {
        to: 'png' | 'jpeg' | 'webp'
        quality?: number
        lossless?: boolean
        alphaMatte?: { color: string }
        chromaKey?: { color: string; tolerance?: number; feather?: number }
        outputName?: string
        overwrite?: boolean
      }
    }
  /**
   * camera-raw (work package CR, 2026-12-01): PhotoCraft's Camera Raw filter at full size. `settings` is
   * craft-develop's JSON (fields left out take their defaults). Saves `<stem>-cr.<ext>` beside the photo
   * (`-cr-2`, … when taken), never over it; `replace` names an earlier Camera Raw save of this photo to
   * render again (a re-edit), which keeps its name and its lineage record. `pixels`: the photo as Camera Raw's stage
   * developed it (the route's multipart save), written as it is.
   */
  | { operation: 'camera-raw'; params: { settings?: object; look?: string; replace?: string; pixels?: { w: number; h: number; rgba: Buffer } } }
  /**
   * layers (G, 17 Dec 2026): the Layers subtab's actions on a layered picture (lib/layers.ts) — state, set (names,
   * order, eye, move, fade), merge, duplicate, extract (save as picture), flatten, psd (written now), web (WebP per
   * layer + its place), name (the text model), edit (the picked layers, by Nano Banana 3), add (a new thing as a layer).
   */
  | { operation: 'layers'; params: LayersAction }
  /**
   * match-color (H, 17 Dec 2026): one look for a set — the photo (and `targets`, the rest of a page's photos) takes
   * the colour of `reference` (a hero photo): Lab statistics transfer at `strength` (0–1, default 0.8), the photos'
   * own pixels. Writes `<stem>-matched.<ext>` beside each.
   */
  | { operation: 'match-color'; params: { reference: string; strength?: number; targets?: string[]; outputName?: string } }
  /** straighten (K, 17 Dec 2026): a small angle in degrees (+ clockwise), cropped to the largest rectangle of the same
   *  proportions inside — lib/craft/finish.ts. Writes `<stem>-straight.<ext>`. */
  | { operation: 'straighten'; params: { angle: number; outputName?: string } }
  /** scan (K): a photographed page, print or photo flattened — four corners [x, y] in the photo's pixels (top-left,
   *  top-right, bottom-right, bottom-left) → a rectangle; `paper` makes the paper white. Writes `<stem>-scan.<ext>`. */
  | { operation: 'scan'; params: { corners: [number, number][]; paper?: boolean; outputName?: string } }
  /**
   * pack-psd (Nano Banana 3 + PhotoCraft craft-psd): pack one or more session images/layers
   * (bottom-to-top) into a Photoshop `.psd` with RLE compression, Unicode layer names, and a real
   * merged composite. When `layers` is omitted, packs `filename` as a single layer (or its lineage
   * `nb3.layers` if it is a decomposed composite!).
   */
  | {
      operation: 'pack-psd'
      params: {
        layers?: Array<{ file: string; name?: string; opacity?: number; blendMode?: string; visible?: boolean }>
        dpi?: number
        outputName?: string
      }
    }
  /**
   * defringe (PhotoCraft matting): alpha edge color decontamination or white/black matte removal
   * for transparent PNG cutouts and decomposed foreground layers.
   */
  | {
      operation: 'defringe'
      params: {
        mode?: 'decontaminate' | 'white' | 'black'
        radius?: number
        amount?: number
        outputName?: string
        overwrite?: boolean
      }
    }
  /**
   * svg-edit-text (Nano Banana 3 SVG_LAYERING): live in-place edits of `<text>` / `<textPath>`
   * strings inside an editable SVG without burning another model call, regenerating its PNG preview.
   */
  | {
      operation: 'svg-edit-text'
      params: {
        replacements: Array<{ index: number; text: string }>
        previewFilename?: string
      }
    }
  | {
      operation: 'composite'
      params: {
        source: string
        source_alpha?: boolean
        output: string
        position: { x: number; y: number } | { anchor: 'center' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' }
        scale?: number
        opacity?: number
      }
    }

export interface ImageOpResult {
  ok: boolean
  error?: string
  outputs: string[] // filenames written, in session-folder-relative form
  /** The `layers` operation: the picture's layers after the action, and its size. */
  layers?: LayersResult
}

const ASPECT_MAP: Record<string, [number, number]> = {
  '16:9': [16, 9],
  '4:3': [4, 3],
  '1:1': [1, 1],
  '9:16': [9, 16],
  '3:4': [3, 4],
  '21:9': [21, 9],
}

function withSuffix(filename: string, suffix: string, newExt?: string): string {
  const dot = filename.lastIndexOf('.')
  const base = dot >= 0 ? filename.slice(0, dot) : filename
  const ext = newExt || (dot >= 0 ? filename.slice(dot + 1) : 'jpg')
  return `${base}-${suffix}.${ext}`
}

/**
 * WP-IMG-1..4 (2026-05-06): resolve the final output name for single-output ops.
 *
 * Precedence:
 *   1. `outputName` explicit  → used as-is (extension preserved or appended from source)
 *   2. `overwrite === true`   → returns the source filename (caller will clobber)
 *   3. fallback               → `withSuffix(filename, defaultSuffix, defaultExt?)`
 *
 * Always returns a filename (no path, no slashes).
 */
function resolveOutputName(
  filename: string,
  defaultSuffix: string,
  opts: { outputName?: string; overwrite?: boolean } = {},
  defaultExt?: string,
): string {
  if (opts.outputName && opts.outputName.trim().length > 0) {
    const raw = opts.outputName.trim()
    // If the user-provided name has an extension, keep it; otherwise borrow from source.
    if (/\.[a-z0-9]+$/i.test(raw)) return raw
    const dot = filename.lastIndexOf('.')
    const ext = defaultExt || (dot >= 0 ? filename.slice(dot + 1) : 'jpg')
    return `${raw}.${ext}`
  }
  if (opts.overwrite) return filename
  return withSuffix(filename, defaultSuffix, defaultExt)
}

/**
 * 2026-07-16 (Ralph — rotate/mirror WP): write a Sharp pipeline to disk,
 * SAFELY handling the overwrite-in-place case.
 *
 * Sharp CANNOT `.toFile()` onto its own input path — it throws "Cannot use
 * same file for input and output". Every op that supports `overwrite: true`
 * therefore MUST route through this helper: same-path writes go through a
 * buffer round-trip (fully materialized before the file is replaced), and
 * distinct-path writes use the direct `.toFile()` fast path.
 *
 * This also fixed a latent bug: crop/resize/format-convert with the
 * overwrite checkbox had been calling `.toFile(srcPath)` directly and
 * erroring 100% of the time.
 */
async function writeOutput(
  pipeline: sharp.Sharp,
  srcPath: string,
  outPath: string,
): Promise<void> {
  if (outPath === srcPath) {
    const buf = await pipeline.toBuffer()
    await writeFile(outPath, buf)
    return
  }
  await pipeline.toFile(outPath)
}

/**
 * WP-IMG-3 (2026-05-06): slice naming-pattern interpolation.
 * Supported placeholders: {stem} {n} {r} {c} {ext}
 * `n` is 1-based across the whole grid (row-major). Falls back to the legacy
 * `r{r}c{c}` suffix when `pattern` is empty.
 */
function interpolateSlicePattern(
  filename: string,
  pattern: string | undefined,
  n: number,
  r: number,
  c: number,
): string {
  const dot = filename.lastIndexOf('.')
  const stem = dot >= 0 ? filename.slice(0, dot) : filename
  const ext = dot >= 0 ? filename.slice(dot + 1) : 'jpg'
  if (!pattern || pattern.trim().length === 0) {
    return `${stem}-r${r}c${c}.${ext}`
  }
  let out = pattern
    .replace(/\{stem\}/g, stem)
    .replace(/\{n\}/g, String(n))
    .replace(/\{r\}/g, String(r))
    .replace(/\{c\}/g, String(c))
    .replace(/\{ext\}/g, ext)
  if (!/\.[a-z0-9]+$/i.test(out)) out = `${out}.${ext}`
  return out
}

/**
 * WP-IMG-7 (2026-05-06): every image_ops output now writes a structured
 * `**Provenance:** image_ops:{operation}` field alongside the human-readable
 * `**Source:**` line. Parser (lib/session.ts → parseImagesMd) reads it into
 * `ParsedImageEntry.provenance`; find_assets filters on it; Sage uses it for
 * cross-session consolidation.
 *
 * `operation` is the typed op name: crop / slice / resize / chroma-key /
 * format-convert / composite. The colon-prefix convention `image_ops:`
 * keeps the namespace open for future tools (e.g. `nano:`, `gemini:`).
 *
 * `tag` is optional — when omitted, falls back to `B-ROLL` for parity with
 * existing behavior. WP-IMG-1's tag-chip footer threads the user's chosen
 * tag through here so the new output lands at the right status.
 */
async function appendImagesMdEntry(
  sessionDir: string,
  filename: string,
  opNote: string,
  operation: string,
  tag: string = 'B-ROLL',
) {
  const imagesPath = join(sessionDir, 'IMAGES.md')
  const ts = new Date().toISOString().slice(0, 19).replace('T', ' ')
  const entry = [
    '',
    `#### ${filename}`,
    `**Generated:** ${ts}`,
    `**Status:** ${tag}`,
    `**Source:** image_ops (${opNote})`,
    `**Provenance:** image_ops:${operation}`,
    '',
  ].join('\n')
  try {
    if (existsSync(imagesPath)) {
      await appendFile(imagesPath, entry, 'utf-8')
    } else {
      await writeFile(imagesPath, `# Image Registry\n\n## Manipulations\n${entry}`, 'utf-8')
    }
  } catch {
    // Best-effort — file write is the actual deliverable.
  }
}

/**
 * WP-IMG-7 (2026-05-06): `tag` lets the caller choose the IMAGES.md status
 * the output(s) land with (READY/APPROVED/HERO/B-ROLL/REDO/TRASH). Defaults
 * to `B-ROLL` for parity with pre-WP-7 behavior.
 */
export async function runImageOp(
  sessionDir: string,
  filename: string,
  op: ImageOp,
  tag: string = 'B-ROLL',
): Promise<ImageOpResult> {
  // filename, params.outputName and the composite source/output all come from
  // the request: each must stay inside the session folder, or an op could read
  // or write any file the server can reach (2026-11-29).
  const at = (name: string): string => {
    const p = resolveInside(sessionDir, name)
    if (!p) throw new Error(`not a file inside the session folder: ${name}`)
    return p
  }
  const srcPath = resolveInside(sessionDir, filename)
  if (!srcPath || !existsSync(srcPath)) {
    return { ok: false, error: `source not found: ${filename}`, outputs: [] }
  }

  try {
    switch (op.operation) {
      case 'crop': {
        const meta = await sharp(srcPath).metadata()
        const W = meta.width!
        const H = meta.height!
        let x: number, y: number, w: number, h: number
        if ('aspect' in op.params) {
          const [aw, ah] = ASPECT_MAP[op.params.aspect]
          // Center-crop to the target aspect
          const targetAspect = aw / ah
          const srcAspect = W / H
          if (srcAspect > targetAspect) {
            h = H
            w = Math.round(H * targetAspect)
            x = Math.round((W - w) / 2)
            y = 0
          } else {
            w = W
            h = Math.round(W / targetAspect)
            x = 0
            y = Math.round((H - h) / 2)
          }
        } else {
          ;({ x, y, w, h } = op.params)
        }
        // WP-IMG-2: outputName + overwrite. Overwrite is dangerous (clobbers
        // source on disk); the UI surfaces a confirm checkbox so user
        // explicitly opts in. We honor it as-is here.
        const out = resolveOutputName(filename, 'crop', op.params)
        await writeOutput(
          sharp(srcPath).extract({ left: x, top: y, width: w, height: h }),
          srcPath,
          at(out),
        )
        // Overwrite-in-place = same asset, not a new one. No duplicate
        // IMAGES.md block (the source's entry stays authoritative).
        if (out !== filename) {
          await appendImagesMdEntry(sessionDir, out, `crop from ${filename}`, 'crop', tag)
        }
        return { ok: true, outputs: [out] }
      }

      case 'slice': {
        const { rows, cols, namingPattern } = op.params
        if (rows < 1 || cols < 1 || rows > 10 || cols > 10) {
          return { ok: false, error: 'rows + cols must be 1..10', outputs: [] }
        }
        const meta = await sharp(srcPath).metadata()
        const W = meta.width!
        const H = meta.height!
        const tileW = Math.floor(W / cols)
        const tileH = Math.floor(H / rows)
        const outputs: string[] = []
        // WP-IMG-3: row-major 1-based tile index for `{n}` placeholder.
        let n = 1
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const out = interpolateSlicePattern(filename, namingPattern, n, r, c)
            await sharp(srcPath)
              .extract({ left: c * tileW, top: r * tileH, width: tileW, height: tileH })
              .toFile(at(out))
            outputs.push(out)
            await appendImagesMdEntry(sessionDir, out, `slice ${rows}×${cols} of ${filename}`, 'slice', tag)
            n++
          }
        }
        return { ok: true, outputs }
      }

      case 'resize': {
        const { w, h, fit, kernel } = op.params
        if (!w && !h) return { ok: false, error: 'resize requires w or h', outputs: [] }
        const out = resolveOutputName(filename, 'resize', op.params)
        const sharpFit = fit === 'cover' ? 'cover' : fit === 'contain' ? 'contain' : 'inside'
        // WP-IMG-4: kernel is optional. Sharp's `lanczos3` is the default
        // when omitted; the other named kernels map 1:1 to Sharp's enum.
        const sharpKernel = kernel
          ? (kernel === 'cubic' ? sharp.kernel.cubic
              : kernel === 'bilinear' ? sharp.kernel.linear // Sharp's `linear` IS bilinear
              : kernel === 'nearest' ? sharp.kernel.nearest
              : sharp.kernel.lanczos3)
          : undefined
        await writeOutput(
          sharp(srcPath).resize({ width: w, height: h, fit: sharpFit, withoutEnlargement: !fit, kernel: sharpKernel }),
          srcPath,
          at(out),
        )
        if (out !== filename) {
          await appendImagesMdEntry(sessionDir, out, `resize ${w || '?'}×${h || '?'}${kernel ? ` (${kernel})` : ''}`, 'resize', tag)
        }
        return { ok: true, outputs: [out] }
      }

      case 'rotate': {
        // Ralph 2026-07-16: DEFAULT IS OVERWRITE — a rotation corrects the
        // asset in place (wrong EXIF orientation from HEIC/phone uploads).
        // `overwrite: false` or an explicit outputName forks a copy instead.
        const { angle } = op.params
        if (![90, 180, 270].includes(angle)) {
          return { ok: false, error: 'rotate angle must be 90, 180 or 270', outputs: [] }
        }
        const overwrite = op.params.overwrite ?? true
        const out = resolveOutputName(filename, `rot${angle}`, { outputName: op.params.outputName, overwrite })
        // JPEG re-encode on rotate: hold quality high so repeated corrections
        // don't visibly degrade the asset.
        let pipeline = sharp(srcPath).rotate(angle)
        if (/\.jpe?g$/i.test(out)) pipeline = pipeline.jpeg({ quality: 92 })
        await writeOutput(pipeline, srcPath, at(out))
        if (out !== filename) {
          await appendImagesMdEntry(sessionDir, out, `rotate ${angle}° CW from ${filename}`, 'rotate', tag)
        }
        return { ok: true, outputs: [out] }
      }

      case 'mirror': {
        // Ralph 2026-07-16: DEFAULT IS OVERWRITE — same reasoning as rotate.
        const { axis } = op.params
        if (axis !== 'horizontal' && axis !== 'vertical') {
          return { ok: false, error: "mirror axis must be 'horizontal' or 'vertical'", outputs: [] }
        }
        const overwrite = op.params.overwrite ?? true
        const out = resolveOutputName(filename, axis === 'horizontal' ? 'mirror-h' : 'mirror-v', { outputName: op.params.outputName, overwrite })
        // Sharp semantics: flop() mirrors about the vertical axis (left↔right,
        // "horizontal mirror"); flip() mirrors about the horizontal axis
        // (top↕bottom, "vertical mirror").
        let pipeline = axis === 'horizontal' ? sharp(srcPath).flop() : sharp(srcPath).flip()
        if (/\.jpe?g$/i.test(out)) pipeline = pipeline.jpeg({ quality: 92 })
        await writeOutput(pipeline, srcPath, at(out))
        if (out !== filename) {
          await appendImagesMdEntry(sessionDir, out, `mirror ${axis} from ${filename}`, 'mirror', tag)
        }
        return { ok: true, outputs: [out] }
      }

      case 'chroma-key': {
        const colorHex = (op.params.color || '#ff00ff').replace('#', '')
        const targetR = parseInt(colorHex.slice(0, 2), 16)
        const targetG = parseInt(colorHex.slice(2, 4), 16)
        const targetB = parseInt(colorHex.slice(4, 6), 16)
        const tol = op.params.tolerance ?? 30
        const { data, info } = await sharp(srcPath)
          .ensureAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true })
        const { width, height, channels } = info
        const buf = Buffer.from(data)
        for (let i = 0; i < buf.length; i += channels) {
          const r = buf[i]
          const g = buf[i + 1]
          const b = buf[i + 2]
          const dr = r - targetR
          const dg = g - targetG
          const db = b - targetB
          const dist = Math.sqrt(dr * dr + dg * dg + db * db)
          if (dist <= tol) buf[i + 3] = 0
        }
        const out = withSuffix(filename, 'chroma', 'png')
        await sharp(buf, { raw: { width, height, channels } })
          .png()
          .toFile(at(out))
        await appendImagesMdEntry(sessionDir, out, `chroma-key #${colorHex} ±${tol}`, 'chroma-key', tag)
        return { ok: true, outputs: [out] }
      }

      case 'format-convert': {
        // WP-IMG-5 (rev 2026-05-06, Ralph): both add-ons available across
        // ALL output formats (JPG / PNG / WEBP). The pipeline is:
        //
        //   1. chroma-key      — RGBA buffer pass: pixels matching `color`
        //                        ± tolerance get alpha=0; pixels in
        //                        `tolerance + feather` window get linear
        //                        falloff. Result is RGBA.
        //   2. alpha-matte     — `flatten({background: color})` composites
        //                        the (possibly chroma-keyed) RGBA over a
        //                        flat color. Result is RGB. JPG output uses
        //                        this implicitly when source has alpha and
        //                        matte is enabled; PNG/WEBP can use it to
        //                        bake a colored backdrop into the image.
        //   3. encode          — PNG / JPEG / WEBP with quality / lossless.
        //
        // The two passes are ORTHOGONAL — chroma-key produces alpha,
        // alpha-matte consumes alpha (replaces with flat color). Combining
        // them in JPEG = "remove green screen, replace with white". In PNG
        // = "remove green screen, optionally fill bg with brand color".
        const { to, quality, lossless, alphaMatte, chromaKey } = op.params
        if (!['png', 'jpeg', 'webp'].includes(to)) {
          return { ok: false, error: 'format must be png|jpeg|webp', outputs: [] }
        }
        const out = resolveOutputName(filename, 'fmt', op.params, to === 'jpeg' ? 'jpg' : to)

        let pipeline = sharp(srcPath)

        // ── Stage 1: chroma-key (any format) ──
        // Operates on raw RGBA buffer; result is fed back into Sharp as a
        // raw input so subsequent stages can chain on top.
        if (chromaKey) {
          const hexColor = chromaKey.color.replace('#', '')
          const tR = parseInt(hexColor.slice(0, 2), 16)
          const tG = parseInt(hexColor.slice(2, 4), 16)
          const tB = parseInt(hexColor.slice(4, 6), 16)
          const tol = chromaKey.tolerance ?? 30
          const feather = chromaKey.feather ?? 0
          const { data, info } = await pipeline.ensureAlpha().raw().toBuffer({ resolveWithObject: true })
          const { width, height, channels } = info
          const buf = Buffer.from(data)
          for (let i = 0; i < buf.length; i += channels) {
            const dr = buf[i] - tR
            const dg = buf[i + 1] - tG
            const db = buf[i + 2] - tB
            const dist = Math.sqrt(dr * dr + dg * dg + db * db)
            if (dist <= tol) {
              buf[i + 3] = 0
            } else if (feather > 0 && dist <= tol + feather) {
              // Linear feather across the falloff window.
              const t = (dist - tol) / feather
              buf[i + 3] = Math.round(buf[i + 3] * Math.min(1, Math.max(0, t)))
            }
          }
          pipeline = sharp(buf, { raw: { width, height, channels } })
        }

        // ── Stage 2: alpha-matte (any format) ──
        // Composite over flat color. For JPEG this is mandatory when there's
        // alpha (otherwise Sharp fills with black on encode). For PNG/WEBP
        // it's optional — useful for "bake the chosen background INTO the
        // image" workflows.
        if (alphaMatte) {
          pipeline = pipeline.ensureAlpha().flatten({ background: alphaMatte.color || '#FFFFFF' })
        }

        // ── Stage 3: encode ──
        if (to === 'png') {
          pipeline = pipeline.png()
        } else if (to === 'jpeg') {
          // Defensive: even without alphaMatte, JPEG can't keep alpha.
          // Sharp's jpeg() handles this by calling its own background fill;
          // setting `background` explicitly avoids surprises with libvips
          // versions that default to black.
          if (!alphaMatte) {
            pipeline = pipeline.flatten({ background: '#FFFFFF' })
          }
          pipeline = pipeline.jpeg({
            quality: typeof quality === 'number' ? Math.max(1, Math.min(100, quality)) : 90,
          })
        } else if (to === 'webp') {
          if (lossless) {
            pipeline = pipeline.webp({ lossless: true })
          } else {
            pipeline = pipeline.webp({
              quality: typeof quality === 'number' ? Math.max(1, Math.min(100, quality)) : 80,
            })
          }
        }

        await writeOutput(pipeline, srcPath, at(out))
        const noteParts = [`format → ${to}`]
        if (chromaKey) noteParts.push(`+ chroma-key ${chromaKey.color}`)
        if (alphaMatte) noteParts.push(`+ alpha-matte ${alphaMatte.color}`)
        if (to === 'webp' && lossless) noteParts.push('+ lossless')
        if (out !== filename) {
          await appendImagesMdEntry(sessionDir, out, noteParts.join(' '), 'format-convert', tag)
        }
        return { ok: true, outputs: [out] }
      }

      case 'composite': {
        const { source, output, position, scale, opacity, source_alpha } = op.params
        const sourcePath = at(source)
        if (!existsSync(sourcePath)) {
          return { ok: false, error: `composite source not found: ${source}`, outputs: [] }
        }
        const baseMeta = await sharp(srcPath).metadata()
        const ovMeta = await sharp(sourcePath).metadata()
        let ovBuf: Buffer
        if (scale && scale !== 1.0) {
          const newW = Math.round(ovMeta.width! * scale)
          const newH = Math.round(ovMeta.height! * scale)
          ovBuf = await sharp(sourcePath).resize(newW, newH).toBuffer()
        } else {
          ovBuf = await readFile(sourcePath)
        }
        // Apply opacity by manipulating alpha channel.
        if (typeof opacity === 'number' && opacity < 1.0) {
          ovBuf = await sharp(ovBuf)
            .ensureAlpha()
            .composite([
              {
                input: Buffer.from([255, 255, 255, Math.round(opacity * 255)]),
                raw: { width: 1, height: 1, channels: 4 },
                tile: true,
                blend: 'dest-in',
              },
            ])
            .toBuffer()
        }
        const ovAfterMeta = await sharp(ovBuf).metadata()
        const ovW = ovAfterMeta.width!
        const ovH = ovAfterMeta.height!
        const baseW = baseMeta.width!
        const baseH = baseMeta.height!
        let left = 0
        let top = 0
        if ('x' in position) {
          left = position.x
          top = position.y
        } else {
          switch (position.anchor) {
            case 'center':
              left = Math.round((baseW - ovW) / 2)
              top = Math.round((baseH - ovH) / 2)
              break
            case 'top-left':
              left = 0; top = 0
              break
            case 'top-right':
              left = baseW - ovW; top = 0
              break
            case 'bottom-left':
              left = 0; top = baseH - ovH
              break
            case 'bottom-right':
              left = baseW - ovW; top = baseH - ovH
              break
          }
        }
        await sharp(srcPath)
          .composite([{ input: ovBuf, left, top }])
          .toFile(at(output))
        // Honor source_alpha is implicit in Sharp (PNG transparency preserved).
        await appendImagesMdEntry(sessionDir, output, `composite ${source} on ${filename}`, 'composite', tag)
        return { ok: true, outputs: [output] }
      }

      case 'camera-raw': {
        const sessionId = basename(sessionDir)
        // a look (H, lib/craft/looks.ts) is a set of slider values; `settings` given with it win over the look's
        const look = op.params?.look ? lookByName(String(op.params.look)) : undefined
        if (op.params?.look && !look) return { ok: false, error: `no look "${op.params.look}" (looks: ${LOOKS.map((l) => l.name).join(', ')})`, outputs: [] }
        const settings = fromJson({ ...(look?.settings || {}), ...((op.params?.settings as object) || {}) })
        const replace = op.params?.replace ? String(op.params.replace) : undefined
        const lineage = await readLineage(sessionId)
        const earlier = replace ? lineage.find((r) => r.mode === 'camera-raw' && r.resultImage === replace) : undefined
        if (replace && (!earlier || earlier.parentImage !== filename)) {
          return { ok: false, error: `${replace} is not a Camera Raw save of ${filename}`, outputs: [] }
        }
        const ext = cameraRawExt(filename)
        const tmp = at(`.camera-raw-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`)
        let rendered
        try {
          const px = op.params?.pixels
          if (px?.rgba) {
            await saveDeveloped(srcPath, tmp, px.rgba, px.w, px.h)
            rendered = { renderer: 'gpu' as const, module: await stageModule() }
          } else rendered = await renderCameraRaw(srcPath, tmp, settings)
        } catch (e) {
          await rm(tmp, { force: true })
          const stderr = (e as { stderr?: string }).stderr?.trim()
          throw new Error(stderr || (e as Error).message)
        }
        // One writer per session: the name is picked, the file renamed onto it and the record written as one step.
        return await withSessionLock(sessionId, async () => {
          let out = replace
          if (!out) {
            const stem = filename.replace(/\.[^.]+$/, '')
            out = `${stem}-cr.${ext}`
            for (let n = 2; existsSync(at(out)); n++) out = `${stem}-cr-${n}.${ext}`
          }
          await rename(tmp, at(out))
          const stored = nonDefaults(settings)
          if (!replace) {
            await appendImagesMdEntry(sessionDir, out, `camera raw from ${filename}: ${Object.keys(stored).join(', ') || 'no changes'}`, 'camera-raw', tag)
          }
          await appendLineageLocked(sessionId, {
            id: earlier?.id ?? newGenerationId(),
            parentImage: filename,
            sourceImages: [filename],
            preset: '',
            userPrompt: '',
            actualPromptSent: '',
            resultImage: out,
            timestamp: new Date().toISOString(),
            mode: 'camera-raw',
            cameraRaw: { settings: stored, seed: 1, module: rendered.module, renderer: rendered.renderer },
            // a grade of a client photo is still the client's photo (L)
            origin: originFrom(await readLineage(sessionId), [filename]),
          })
          return { ok: true, outputs: [out] }
        })
      }

      case 'pack-psd': {
        let layerSpecs = op.params?.layers
        if (!layerSpecs || layerSpecs.length === 0) {
          // A layered picture has ONE Photoshop file, written by lib/layers.ts with its names, eye, positions and opacity.
          // This op used to write its own, "Layer 1…N" as first split, over the same file name (18 Dec 2026).
          const lineage = await readLineage(basename(sessionDir))
          if (lineage.some((r) => r.resultImage === filename && (r.nb3?.layerState?.length || r.nb3?.layers?.length))) {
            const r = await runLayersAction(sessionDir, filename, { action: 'psd' }, async () => {})
            return { ok: true, outputs: r.files, layers: r }
          }
          layerSpecs = [{ file: filename, name: filename.replace(/\.[^.]+$/, '') }]
        }
        const inputs = layerSpecs.map((l, i) => {
          const p = at(l.file)
          if (!existsSync(p)) throw new Error(`PSD layer file not found: ${l.file}`)
          return {
            path: p,
            name: l.name || `Layer ${i + 1}`,
            opacity: l.opacity ?? 255,
            blendMode: l.blendMode || 'normal',
            visible: l.visible !== false,
          }
        })
        const rawOut = op.params?.outputName?.trim()
        const out = rawOut
          ? (/\.ps[db]$/i.test(rawOut) ? rawOut : `${rawOut.replace(/\.[^.]+$/, '')}.psd`)
          : `${filename.replace(/\.[^.]+$/, '')}.psd`
        const packed = await packLayersToPsd(inputs, at(out), { dpi: op.params?.dpi ?? 72 })
        return {
          ok: true,
          outputs: [out],
          ...({ meta: packed } as Record<string, unknown>),
        }
      }

      case 'cutout': {
        const sessionId = basename(sessionDir)
        const out = resolveOutputName(filename, 'cutout', { outputName: op.params?.outputName }, 'png')
        const made = await cutOut(srcPath, at(out), op.params?.subject)
        await appendImagesMdEntry(sessionDir, out, `cut out (${op.params?.subject?.trim() || 'the main subject'}) from ${filename}: its own pixels, the outline from Nano Banana 3`, 'cutout', tag)
        await withSessionLock(sessionId, async () => appendLineageLocked(sessionId, {
          id: newGenerationId(), parentImage: filename, sourceImages: [filename], preset: 'Cut out',
          userPrompt: op.params?.subject || '', actualPromptSent: op.params?.subject || '', resultImage: out,
          timestamp: new Date().toISOString(), mode: 'edit',
          nb3: { model: made.model, background: 'transparent', defringed: true },
          origin: originFrom(await readLineage(sessionId), [filename]), // the original's pixels: its origin
        }))
        return { ok: true, outputs: [out] }
      }

      case 'straighten':
      case 'scan': {
        const sessionId = basename(sessionDir)
        const out = resolveOutputName(filename, op.operation === 'scan' ? 'scan' : 'straight', { outputName: op.params?.outputName })
        let note: string
        if (op.operation === 'straighten') {
          const angle = Number(op.params?.angle)
          if (!Number.isFinite(angle) || Math.abs(angle) > 45) return { ok: false, error: 'angle: degrees between -45 and 45', outputs: [] }
          await straighten(srcPath, at(out), angle)
          note = `straightened ${angle > 0 ? '+' : ''}${angle}° from ${filename}`
        } else {
          await flattenScan(srcPath, at(out), op.params?.corners as [number, number][], !!op.params?.paper)
          note = `flattened scan of ${filename}${op.params?.paper ? ', white paper' : ''}`
        }
        await appendImagesMdEntry(sessionDir, out, note, op.operation, tag)
        await withSessionLock(sessionId, async () => appendLineageLocked(sessionId, {
          id: newGenerationId(), parentImage: filename, sourceImages: [filename], preset: op.operation === 'scan' ? 'Scan' : 'Straighten',
          userPrompt: note, actualPromptSent: '', resultImage: out, timestamp: new Date().toISOString(), mode: 'edit',
          origin: originFrom(await readLineage(sessionId), [filename]), // its own pixels, only moved
        }))
        return { ok: true, outputs: [out] }
      }

      case 'match-color': {
        const sessionId = basename(sessionDir)
        const refPath = op.params?.reference ? at(op.params.reference) : null
        if (!refPath || !existsSync(refPath)) return { ok: false, error: `reference not found: ${op.params?.reference}`, outputs: [] }
        const files = [filename, ...(op.params?.targets || []).filter((t) => t && t !== filename)]
        const outs: string[] = []
        for (const f of files) {
          const src = at(f)
          if (!existsSync(src)) return { ok: false, error: `not found: ${f}`, outputs: outs }
          const out = f === filename && op.params?.outputName ? op.params.outputName : resolveOutputName(f, 'matched', {})
          await matchColor(src, refPath, at(out), op.params?.strength ?? 0.8)
          await appendImagesMdEntry(sessionDir, out, `colour of ${op.params.reference} put on ${f} (strength ${op.params?.strength ?? 0.8})`, 'match-color', tag)
          await withSessionLock(sessionId, async () => appendLineageLocked(sessionId, {
            id: newGenerationId(), parentImage: f, sourceImages: [f, op.params.reference], preset: 'Match Color',
            userPrompt: `match ${op.params.reference}`, actualPromptSent: '', resultImage: out,
            timestamp: new Date().toISOString(), mode: 'edit',
            origin: originFrom(await readLineage(sessionId), [f]), // the photo's own pixels, only their colour moved
          }))
          outs.push(out)
        }
        return { ok: true, outputs: outs }
      }

      case 'layers': {
        const r = await runLayersAction(sessionDir, filename, op.params, (f, note, operation) => appendImagesMdEntry(sessionDir, f, note, operation, tag))
        return { ok: true, outputs: r.files, layers: r }
      }

      case 'pick-mask': {
        const fromPath = op.params?.from ? at(op.params.from) : undefined
        if (!fromPath && !op.params?.subject?.trim()) return { ok: false, error: 'pick-mask needs a subject (what to pick) or from (a cut-out or layer)', outputs: [] }
        const slug = (op.params?.subject || basename(op.params?.from || 'layer').replace(/\.[^.]+$/, '')).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) || 'area'
        const stem = basename(filename).replace(/\.[^.]+$/, '')
        const out = `masks/${stem}-${slug}.png`
        await mkdir(join(sessionDir, 'masks'), { recursive: true })
        const made = await pickMask(srcPath, at(out), { subject: op.params?.subject, fromPath, grow: op.params?.grow })
        if (made.coverage < 0.0005) return { ok: false, error: `nothing found for "${op.params?.subject || op.params?.from}" in ${filename}`, outputs: [] }
        return { ok: true, outputs: [out] }
      }

      case 'upscale': {
        const sessionId = basename(sessionDir)
        const size = op.params?.size || '4K'
        const origin = originFrom(await readLineage(sessionId), [filename])
        let out: string
        let how: string
        let model: string | undefined
        if (origin === 'generated') {
          const stemName = resolveOutputName(filename, `up-${size.toLowerCase()}`, { outputName: op.params?.outputName }).replace(/\.[^.]+$/, '')
          const made = await upscaleWithModel(srcPath, at(stemName), size)
          out = basename(made.file) === made.file ? made.file : made.file.slice(sessionDir.length + 1)
          model = made.model
          how = `upscaled to ${size} by Nano Banana 3`
        } else {
          // a client's picture is never redrawn: the model invents detail (study, 10 Dec 2026)
          out = resolveOutputName(filename, `up-${size.toLowerCase()}`, { outputName: op.params?.outputName })
          await enlargePlainly(srcPath, at(out), size)
          how = `enlarged plainly to ${size} (a client's picture is never redrawn)`
        }
        await appendImagesMdEntry(sessionDir, out, `${how} from ${filename}`, 'upscale', tag)
        await withSessionLock(sessionId, async () => appendLineageLocked(sessionId, {
          id: newGenerationId(), parentImage: filename, sourceImages: [filename], preset: origin === 'generated' ? 'Upscale' : 'Plain enlargement',
          userPrompt: '', actualPromptSent: '', resultImage: out, timestamp: new Date().toISOString(), mode: 'upscale',
          resolution: size, ...(model ? { nb3: { model, task: 'upscale' } } : {}), origin,
        }))
        return { ok: true, outputs: [out] }
      }

      case 'defringe': {
        const mode = op.params?.mode || 'decontaminate'
        const out = resolveOutputName(filename, 'defringe', { outputName: op.params?.outputName, overwrite: op.params?.overwrite }, 'png')
        const outPath = at(out)
        await defringeImage(srcPath, outPath, {
          mode,
          radius: op.params?.radius ?? 4,
          amount: op.params?.amount ?? 0.85,
        })
        if (out !== filename) {
          await appendImagesMdEntry(sessionDir, out, `defringe (${mode}) from ${filename}`, 'defringe', tag)
        }
        return { ok: true, outputs: [out] }
      }

      case 'svg-edit-text': {
        if (!/\.svg$/i.test(filename)) {
          return { ok: false, error: 'svg-edit-text requires an .svg file', outputs: [] }
        }
        const replacements = op.params?.replacements || []
        if (!replacements.length) {
          return { ok: false, error: 'replacements array is required', outputs: [] }
        }
        const repMap = new Map(replacements.map((r) => [r.index, r.text]))
        const xmlEscape = (s: string) =>
          s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        const original = await readFile(srcPath, 'utf-8')
        let idx = 0
        // Match leaf text inside <textPath ...>...</textPath>, <tspan ...>...</tspan>, or direct <text ...>...</text>
        const updated = original.replace(
          /(<(?:textPath|tspan|text)\b[^>]*>)([^<>]+)(<\/(?:textPath|tspan|text)>)/gi,
          (full, open: string, inner: string, close: string) => {
            if (!inner.trim()) return full
            const cur = idx++
            if (!repMap.has(cur)) return full
            return `${open}${xmlEscape(repMap.get(cur)!)}${close}`
          },
        )
        await writeFile(srcPath, updated, 'utf-8')
        const outputs = [filename]
        const previewName = op.params?.previewFilename || `${filename.replace(/\.svg$/i, '')}.png`
        if (previewName) {
          try {
            await sharp(Buffer.from(updated, 'utf-8')).png().toFile(at(previewName))
            outputs.push(previewName)
          } catch {
            /* best effort preview refresh */
          }
        }
        return { ok: true, outputs }
      }

      default:
        // @ts-expect-error exhaustive
        return { ok: false, error: `unknown op: ${op.operation}`, outputs: [] }
    }
  } catch (err) {
    return { ok: false, error: (err as Error).message, outputs: [] }
  }
}
