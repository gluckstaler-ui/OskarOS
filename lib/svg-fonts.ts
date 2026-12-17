/**
 * F (Nano Banana 3 plan, 17 Dec 2026): a model-made SVG loads its web font with `@import url(https://fonts.googleapis.com/…)`.
 * A browser loads nothing external for an SVG shown as <img> (a page's logo, a library tile), so the wordmark would fall
 * back to a default sans. Here the stylesheet and its font files go INTO the SVG as data: URLs — one self-contained file,
 * as WebDev's pages are. A stylesheet that can't be fetched stays as it was.
 * TrueType, not woff2: asked without a browser's agent string, Google Fonts serves one .ttf per weight, which a browser
 * draws and the canvas loads too (its fonts are TTF/OTF files in figma/fonts/, svgFontFaces below).
 */

async function inlineCss(cssUrl: string): Promise<string | null> {
  const r = await fetch(cssUrl)
  if (!r.ok) return null
  let css = await r.text()
  const urls = [...new Set([...css.matchAll(/url\((['"]?)(https:[^)'"]+)\1\)/g)].map((m) => m[2]))]
  for (const u of urls) {
    const f = await fetch(u)
    if (!f.ok) return null
    const mime = /\.woff2(\?|$)/.test(u) ? 'font/woff2' : /\.woff(\?|$)/.test(u) ? 'font/woff' : /\.ttf(\?|$)/.test(u) ? 'font/ttf' : f.headers.get('content-type') || 'application/octet-stream'
    const data = Buffer.from(await f.arrayBuffer()).toString('base64')
    css = css.split(u).join(`data:${mime};base64,${data}`)
  }
  return css
}

/** The SVG with every `@import url(https://…)` stylesheet written in, its fonts as data: URLs. */
export async function inlineSvgFonts(svg: string): Promise<{ svg: string; inlined: string[] }> {
  const imports = [...svg.matchAll(/@import\s+url\((['"]?)(https:[^)'"]+)\1\)\s*;?/g)]
  const inlined: string[] = []
  for (const m of imports) {
    // the URL as it sits in the markup may carry &amp;
    const url = m[2].replace(/&amp;/g, '&')
    const css = await inlineCss(url).catch(() => null)
    if (!css) continue
    svg = svg.replace(m[0], css.replace(/<\/style/gi, '<\\/style'))
    inlined.push(url)
  }
  return { svg, inlined }
}

/** The fonts written into an SVG (its @font-face rules with data: sources): family, weight, style and the file's bytes. */
export function svgFontFaces(svg: string): { family: string; weight: string; style: string; ext: string; bytes: Buffer }[] {
  const out: { family: string; weight: string; style: string; ext: string; bytes: Buffer }[] = []
  for (const m of svg.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
    const rule = m[1]
    const src = rule.match(/url\((['"]?)data:([^;,]+);base64,([A-Za-z0-9+/=]+)\1\)/)
    if (!src) continue
    const family = (rule.match(/font-family:\s*([^;]+);/)?.[1] || '').trim().replace(/^['"]|['"]$/g, '')
    out.push({
      family,
      weight: (rule.match(/font-weight:\s*([^;]+);/)?.[1] || '400').trim(),
      style: (rule.match(/font-style:\s*([^;]+);/)?.[1] || 'normal').trim(),
      ext: /otf|opentype/i.test(src[2]) ? 'otf' : /woff2/i.test(src[2]) ? 'woff2' : /woff/i.test(src[2]) ? 'woff' : 'ttf',
      bytes: Buffer.from(src[3], 'base64'),
    })
  }
  return out
}
