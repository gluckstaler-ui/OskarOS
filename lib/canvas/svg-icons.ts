// ============================================================================
// lib/canvas/svg-icons.ts — SVG → editable vector icons for the Design System's
// Icons page. Two sources:
//   • page icons — <svg>/<img *.svg> found small on the production pages
//   • base set   — a functional set drawn from lucide (ISC, already a repo dep:
//                  node_modules/lucide-react/dist/esm/icons/<name>.mjs)
// Each element becomes path data + stroke|fill mode, imported by FigCraft as a
// VECTOR (`fillGeometry` + strokes) so the icon stays editable and recolourable.
// ============================================================================
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { M3Icon } from './m3-types'

/** The functional base set — the jobs a booking / editorial site needs, nothing decorative. */
export const BASE_ICON_SET = [
  'menu', 'x', 'search', 'arrow-right', 'arrow-left', 'arrow-up-right', 'chevron-down', 'chevron-right',
  'external-link', 'plus', 'minus', 'check', 'info', 'calendar', 'clock', 'map-pin',
  'phone', 'mail', 'globe', 'user', 'download', 'share-2', 'heart', 'star',
]

type Attrs = Record<string, string>

const num = (v: string | undefined, d = 0) => {
  const n = parseFloat(v ?? '')
  return Number.isFinite(n) ? n : d
}

/** One SVG shape element → path data (absolute coordinates in the viewBox). */
export function elementToPath(tag: string, a: Attrs): string | null {
  switch (tag) {
    case 'path':
      return a.d || null
    case 'line':
      return `M${num(a.x1)} ${num(a.y1)}L${num(a.x2)} ${num(a.y2)}`
    case 'polyline':
    case 'polygon': {
      const pts = (a.points || '').trim().split(/[\s,]+/).map(Number)
      if (pts.length < 4) return null
      let d = `M${pts[0]} ${pts[1]}`
      for (let i = 2; i + 1 < pts.length; i += 2) d += `L${pts[i]} ${pts[i + 1]}`
      return tag === 'polygon' ? d + 'Z' : d
    }
    case 'circle':
    case 'ellipse': {
      const cx = num(a.cx)
      const cy = num(a.cy)
      const rx = tag === 'circle' ? num(a.r) : num(a.rx)
      const ry = tag === 'circle' ? num(a.r) : num(a.ry)
      if (rx <= 0 || ry <= 0) return null
      return `M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`
    }
    case 'rect': {
      const x = num(a.x)
      const y = num(a.y)
      const w = num(a.width)
      const h = num(a.height)
      if (w <= 0 || h <= 0) return null
      const r = Math.min(num(a.rx, num(a.ry)), w / 2, h / 2)
      if (r <= 0) return `M${x} ${y}H${x + w}V${y + h}H${x}Z`
      return (
        `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}` +
        `A${r} ${r} 0 0 1 ${x + w - r} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}` +
        `V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`
      )
    }
    default:
      return null
  }
}

function parseAttrs(src: string): Attrs {
  const out: Attrs = {}
  for (const m of src.matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
    out[m[1]] = m[3] ?? m[4] ?? ''
  }
  return out
}

/**
 * Parse SVG markup into an icon. Stroke vs fill per element follows the SVG
 * cascade (element attr → <svg> attr → SVG default fill). Returns null when the
 * markup holds no drawable shape (raster-in-svg, text-only, empty).
 */
export function svgToIcon(svg: string, name: string, set: M3Icon['set'], foundOn?: string[]): M3Icon | null {
  const root = svg.match(/<svg\b([^>]*)>/i)
  if (!root) return null
  const ra = parseAttrs(root[1])
  const vb = (ra.viewBox || ra.viewbox || '').trim().split(/[\s,]+/).map(Number)
  const viewBox =
    vb.length === 4 && vb.every(Number.isFinite) && vb[2] > 0 && vb[3] > 0
      ? { x: vb[0], y: vb[1], w: vb[2], h: vb[3] }
      : { x: 0, y: 0, w: num(ra.width, 24), h: num(ra.height, 24) }
  const rootFill = ra.fill
  const rootStroke = ra.stroke
  const rootSw = num(ra['stroke-width'], 1)

  const paths: M3Icon['paths'] = []
  for (const m of svg.matchAll(/<(path|circle|ellipse|rect|line|polyline|polygon)\b([^>]*?)\/?>/gi)) {
    const tag = m[1].toLowerCase()
    const a = parseAttrs(m[2])
    if (a.display === 'none' || a.visibility === 'hidden') continue
    const d = elementToPath(tag, a)
    if (!d) continue
    const fill = a.fill ?? rootFill
    const stroke = a.stroke ?? rootStroke
    const stroked = !!stroke && stroke !== 'none'
    // open shapes and fill="none" + a stroke draw as a line; everything else fills (SVG default fill is black)
    const mode: 'stroke' | 'fill' = tag === 'line' || tag === 'polyline' || (fill === 'none' && stroked) ? 'stroke' : 'fill'
    paths.push({ d, mode, strokeWidth: num(a['stroke-width'], rootSw) })
  }
  if (!paths.length) return null
  return { name, set, viewBox, paths, foundOn }
}

/** Lucide icon (by kebab name) → SVG markup, read from the installed package. */
export function lucideSvg(cwd: string, name: string): string | null {
  const file = join(cwd, 'node_modules', 'lucide-react', 'dist', 'esm', 'icons', `${name}.mjs`)
  if (!existsSync(file)) return null
  const src = readFileSync(file, 'utf8')
  const m = src.match(/const __iconNode = (\[[\s\S]*?\]);\s*\n/)
  if (!m) return null
  let nodes: [string, Attrs][]
  try {
    // The array is a plain JS literal of [tag, {attrs}] pairs from our own node_modules.
    nodes = new Function(`return ${m[1]}`)() as [string, Attrs][]
  } catch {
    return null
  }
  const body = nodes
    .map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).filter(([k]) => k !== 'key').map(([k, v]) => `${k}="${v}"`).join(' ')}/>`)
    .join('')
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`
}

export function baseIconSet(cwd: string): M3Icon[] {
  const out: M3Icon[] = []
  for (const name of BASE_ICON_SET) {
    const svg = lucideSvg(cwd, name)
    const icon = svg && svgToIcon(svg, name, 'base')
    if (icon) out.push(icon)
  }
  return out
}

/**
 * Uniformly scale + translate SVG path data (absolute and relative commands,
 * including arcs) — icons live in their own viewBox; the canvas wants them at
 * 20/24/40/48px in node-local coordinates.
 */
export function transformPath(d: string, scale: number, dx: number, dy: number): string {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) || []
  const out: string[] = []
  let cmd = ''
  let i = 0
  const n = () => parseFloat(tokens[i++])
  const f = (v: number) => String(Math.round(v * 1000) / 1000)
  const arity: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 }
  while (i < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[i])) {
      cmd = tokens[i++]
      out.push(cmd)
      if (cmd.toLowerCase() === 'z') continue
    } else if (!cmd) {
      i++
      continue
    }
    const lc = cmd.toLowerCase()
    const abs = cmd !== lc
    const k = arity[lc]
    if (k === undefined || k === 0) continue
    if (i + k > tokens.length) break
    const args: number[] = []
    for (let j = 0; j < k; j++) args.push(n())
    if (lc === 'h') out.push(f(args[0] * scale + (abs ? dx : 0)))
    else if (lc === 'v') out.push(f(args[0] * scale + (abs ? dy : 0)))
    else if (lc === 'a') {
      out.push(f(args[0] * scale), f(args[1] * scale), f(args[2]), f(args[3]), f(args[4]), f(args[5] * scale + (abs ? dx : 0)), f(args[6] * scale + (abs ? dy : 0)))
    } else {
      for (let j = 0; j < k; j += 2) out.push(f(args[j] * scale + (abs ? dx : 0)), f(args[j + 1] * scale + (abs ? dy : 0)))
    }
    // implicit repeats: after M, further pairs are L
    if (lc === 'm') cmd = abs ? 'L' : 'l'
  }
  return out.join(' ')
}
