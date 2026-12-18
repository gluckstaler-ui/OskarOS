// ============================================================================
// lib/canvas/agent.ts — the canvas as the agents read it (F3.4), and their way to put a file on it.
//
//   design_changes  what Ralph changed on the canvas since the page was walked (FigCraft's change list
//                   with each layer's page selector) — the same list BUILD HTML hands to WebDev
//   design_context  FigCraft's description of layers (sizes, layout, text, styles) for building them
//   design_compare  the page as the browser draws it NOW against the canvas copy, section by section at
//                   each width, minus what the walk itself left (the baseline), plus every canvas text
//                   checked at its element: WebDev's check after it writes, until it's clean
//   design_audit    FigCraft's design audit of the copy
//   canvas_open     the user's open canvas loads a page (or the design system) in place
// ============================================================================
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { svgFontFaces } from '../svg-fonts'
import { runLayersAction, shown as layersShown } from '../layers'
import { resolveInside, resolveSessionDir, resolveSessionFile } from '../session-paths'
import { publish } from '../event-bus'
import { openWorkingCopy, runWorker, workingCopyPath } from './open'
import { diffCanvasWorkingCopy, publishDesignSystem } from './ds-runner'
import { measurePages } from './measure-jobs'
import type { CompareResult } from '../../scripts/canvas-worker-entry'
import { ownUrl } from '@/lib/own-url'

function paths(sessionId: string, page: string, opts?: { allowMissingCopy?: boolean }) {
  const dir = resolveSessionDir(sessionId)
  if (!dir || !existsSync(dir)) throw new Error('no such session')
  const clean = page.replace(/^\/+/, '')
  if (clean === 'design-system' || clean === 'figma/design-system.figcraft') {
    const copy = join(dir, 'figma', 'design-system.figcraft')
    if (!existsSync(copy)) throw new Error('this session has no design system yet')
    return { dir, file: null, copy, isDesignSystem: true, normalizedPage: 'design-system' }
  }
  // Support direct standalone `.figcraft` files in `<session>/figma/`
  if (/\.figcraft$/i.test(clean)) {
    const name = basename(clean)
    const copy = resolveInside(join(dir, 'figma'), name)
    if (!copy || !existsSync(copy)) throw new Error(`no figma file ${name} in this session`)
    return { dir, file: null, copy, isDesignSystem: name.toLowerCase() === 'design-system.figcraft', normalizedPage: `figma/${name}` }
  }
  const file = resolveSessionFile(sessionId, clean)
  if (!file || !/\.html?$/i.test(file) || !existsSync(file)) throw new Error(`no page ${clean} in the session`)
  const copy = workingCopyPath(dir, file)
  if (!existsSync(copy) && !opts?.allowMissingCopy) {
    throw new Error(`${clean} has no working copy: it hasn't been opened on the canvas`)
  }
  return { dir, file, copy, isDesignSystem: false, normalizedPage: clean }
}

async function ensureCopy(sessionId: string, page: string) {
  const p = paths(sessionId, page, { allowMissingCopy: true })
  if (!existsSync(p.copy) && p.file) {
    await openWorkingCopy(sessionId, p.dir, p.file, { initiator: 'server' })
  }
  if (!existsSync(p.copy)) throw new Error(`working copy missing for ${page}`)
  return p
}

export async function designChanges(sessionId: string, page: string) {
  const { dir, copy } = paths(sessionId, page)
  return diffCanvasWorkingCopy({ sessionId, sessionDir: dir, page, workingCopyPath: copy })
}

export async function designContext(sessionId: string, page: string, selectors?: string[], ids?: number[]) {
  const { copy } = paths(sessionId, page)
  return runWorker<unknown>({ mode: 'context', copy, selectors, ids })
}

export async function designAudit(sessionId: string, page: string) {
  const { copy } = paths(sessionId, page)
  return runWorker<unknown>({ mode: 'audit', copy })
}

export async function designCompare(sessionId: string, page: string) {
  const { copy, file } = paths(sessionId, page)
  if (!file) throw new Error('design_compare compares a page with its canvas copy: name a page of the session')
  // the page as it is NOW, measured in Ralph's browser (its stamp changed with WebDev's edit, so the
  // measurement is fresh; an unchanged page reuses its last one)
  const got = await measurePages({
    sessionId,
    base: ownUrl(),
    pages: [{ page, pageFile: file }],
    label: `Comparing ${page} with its canvas`,
    initiator: 'server',
  })
  if ('measure' in got) throw new Error('the page was not measured')
  return runWorker<CompareResult>({ mode: 'compare', copy, measure: got.measured[0].path, page })
}

/** Inspect pages, frames, components, styles, variable collections/tokens, anchors, and libraries on any canvas file. */
export async function canvasInspectAssets(sessionId: string, page: string) {
  const { copy } = await ensureCopy(sessionId, page)
  return runWorker<unknown>({ mode: 'inspect_assets', copy })
}

/** Execute one or more FigCraft engine mutations on a canvas file, save atomically, and push live reload to the open editor. */
export async function canvasEdit(
  sessionId: string,
  page: string,
  commands: Array<{ command: string; params?: Record<string, unknown> }>,
  opts?: { reload?: boolean; publish?: boolean; description?: string },
) {
  if (!Array.isArray(commands) || commands.length === 0) throw new Error('commands must be a non-empty array')
  const { dir, copy, isDesignSystem, normalizedPage } = await ensureCopy(sessionId, page)
  const res = await runWorker<Record<string, unknown>>({
    mode: 'edit',
    copy,
    sessionDir: dir,
    commands,
    publishLibrary: Boolean(opts?.publish && isDesignSystem),
    libraryDescription: opts?.description,
  })
  let publishedTokens: unknown = undefined
  if (isDesignSystem && opts?.publish) {
    publishedTokens = await publishDesignSystem({ sessionId, sessionDir: dir })
  }
  if (opts?.reload !== false) {
    publish(sessionId, { type: 'canvas_reload', page: normalizedPage })
  }
  return { ...res, page: normalizedPage, publishedTokens }
}

/** Place or swap a session image directly onto a canvas layer (by node id or CSS selector), save atomically, and reload live. */
export async function canvasPlaceImage(
  sessionId: string,
  page: string,
  opts: {
    imageFile: string
    target?: number
    selector?: string
    mode?: string
    x?: number
    y?: number
    width?: number
    height?: number
    replace?: boolean
    reload?: boolean
  },
) {
  const { dir, copy, normalizedPage } = await ensureCopy(sessionId, page)
  const cleanImg = String(opts.imageFile || '').trim().replace(/^\/+/, '')
  const imagePath = resolveInside(dir, cleanImg)
  if (!imagePath || !existsSync(imagePath)) throw new Error(`Session image not found: ${opts.imageFile}`)
  // an SVG comes in as vector layers (craft/design place_image); the fonts written into it (lib/svg-fonts.ts) go to
  // figma/fonts/ first, so its text is set in its own face on the canvas — the worker loads that folder (F, 17 Dec 2026)
  if (/\.svg$/i.test(imagePath)) {
    const fontDir = join(dirname(copy), 'fonts')
    for (const f of svgFontFaces(readFileSync(imagePath, 'utf8'))) {
      if (f.ext !== 'ttf' && f.ext !== 'otf') continue
      const name = `${f.family.replace(/[^A-Za-z0-9]+/g, '-')}-${createHash('sha256').update(f.bytes).digest('hex').slice(0, 12)}.${f.ext}`
      if (!existsSync(join(fontDir, name))) { mkdirSync(fontDir, { recursive: true }); writeFileSync(join(fontDir, name), f.bytes) }
    }
  }
  const res = await runWorker<Record<string, unknown>>({
    mode: 'place_image',
    copy,
    imagePath,
    imageName: basename(imagePath),
    target: opts.target,
    selector: opts.selector,
    modeFit: opts.mode || 'fill',
    x: opts.x,
    y: opts.y,
    width: opts.width,
    height: opts.height,
    replace: opts.replace,
  })
  if (opts.reload !== false) {
    publish(sessionId, { type: 'canvas_reload', page: normalizedPage })
  }
  return { ...res, page: normalizedPage }
}

/**
 * A layered picture onto the canvas as ONE group of its layers (G, Nano Banana 3 plan, 17 Dec 2026): each layer that
 * is on, cut to what it holds (its web export, lib/layers.ts), at its place in the picture — scaled to `width` when
 * given — then grouped and named after the picture, so the layers can be moved apart on the canvas.
 */
export async function canvasPlaceLayers(sessionId: string, page: string, picture: string, opts: { x?: number; y?: number; width?: number; reload?: boolean } = {}) {
  const dir = resolveSessionDir(sessionId)
  if (!dir || !existsSync(dir)) throw new Error('no such session')
  const made = await runLayersAction(dir, picture, { action: 'web' }, async () => {})
  const k = opts.width ? opts.width / made.width : 1
  const ox = opts.x ?? 0, oy = opts.y ?? 0
  const shown = layersShown(made.layers).filter((l) => l.web)
  if (!shown.length) throw new Error(`${picture} has no layer that is on`)
  const placed = await canvasEdit(sessionId, page, shown.map((l) => ({
    command: 'image.place',
    params: { imageFile: l.web!.file, name: l.name, x: ox + l.web!.x * k, y: oy + l.web!.y * k, width: l.web!.w * k, height: l.web!.h * k },
  })), { reload: false })
  const ids = ((placed as { results?: Array<{ result?: { id?: number } }> }).results || []).map((r) => r.result?.id).filter((id): id is number => typeof id === 'number')
  if (ids.length !== shown.length) throw new Error(`placed ${ids.length} of ${shown.length} layers`)
  const name = basename(picture).replace(/\.[^.]+$/, '')
  const grouped = await canvasEdit(sessionId, page, [{ command: 'object.group', params: { ids, name } }], { reload: opts.reload })
  const group = (grouped as { results?: Array<{ result?: { id?: number } }> }).results?.[0]?.result?.id
  return { group, layers: ids.map((id, i) => ({ id, name: shown[i].name })), page: (grouped as { page?: string }).page }
}

/** Publish the session Design System as a FigCraft Library (+ tokens.css & DESIGN-SYSTEM.md), or link/accept updates on a vibe page. */
export async function canvasLibrarySync(
  sessionId: string,
  opts: {
    action: 'publish' | 'link' | 'update'
    page?: string
    libraryFile?: string
    description?: string
    reload?: boolean
  },
) {
  const dir = resolveSessionDir(sessionId)
  if (!dir || !existsSync(dir)) throw new Error('no such session')
  if (opts.action === 'publish') {
    const pub = await publishDesignSystem({ sessionId, sessionDir: dir })
    if (opts.reload !== false) {
      publish(sessionId, { type: 'canvas_reload', page: 'design-system' })
    }
    return { action: 'publish', ...pub }
  }
  if (!opts.page) throw new Error(`page is required for canvas_library_sync action "${opts.action}"`)
  const { copy, normalizedPage } = await ensureCopy(sessionId, opts.page)
  const libName = basename(opts.libraryFile || 'design-system.figcraft')
  const libraryCopy = resolveInside(join(dir, 'figma'), libName)
  if (!libraryCopy || !existsSync(libraryCopy)) throw new Error(`Session library not found: figma/${libName}`)
  const res = await runWorker<Record<string, unknown>>({
    mode: 'library_sync',
    copy,
    subaction: opts.action,
    libraryCopy,
    libraryPath: `session://${libName}`,
    description: opts.description,
  })
  if (opts.reload !== false) {
    publish(sessionId, { type: 'canvas_reload', page: normalizedPage })
  }
  return { ...res, page: normalizedPage, library: `session://${libName}` }
}

/** The user's open canvas switches to this page (or the design system), as if picked in the switcher.
 *  `reload` re-reads it from disk (after the file changed). */
export function canvasOpen(sessionId: string, page: string, reload = false) {
  const clean = page.replace(/^\/+/, '')
  if (clean !== 'design-system' && !/\.figcraft$/i.test(clean)) paths(sessionId, clean)
  publish(sessionId, { type: reload ? 'canvas_reload' : 'canvas_open', page: clean })
  return { ok: true }
}
