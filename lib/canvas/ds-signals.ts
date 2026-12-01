// ============================================================================
// lib/canvas/ds-signals.ts — what the design system reads off a page, read IN the page.
//
// Runs inside the page's own window (public/__canvas__/measure.js, lib/canvas/measure-entry.ts): until
// 1 Dec 2026 these three were page.evaluate() bodies in scripts/ds-worker-entry.ts, run by a headless
// Chrome on the server. Moved verbatim; the worker now reads their results from the page's measurement.
// ============================================================================
/* eslint-disable */
import type { FontFace } from './font-match'

export interface ExtractedDomData {
  title: string
  bodyBg: string
  bodyColor: string
  bodyFont: string
  bodySize: number
  headingFont: string
  headingWeight: number
  h1Size: number
  h2Size: number
  h3Size: number
  monoFont: string | null
  /** the full CSS stacks behind headingFont / bodyFont / monoFont: an installed face is resolved by the stack */
  headingStack: string
  bodyStack: string
  monoStack: string | null
  cssVars: Record<string, string>
  accentCandidates: { hex: string; score: number; role: string }[]
  surfaceCandidates: { hex: string; score: number }[]
  radii: number[]
  images: { src: string; alt: string; w: number; h: number }[]
  fontFaces: FontFace[]
  crossOriginSheets: string[]
  copy: {
    heroEyebrow: string
    heroHeadline: string
    heroSubhead: string
    primaryCta: string
    secondaryCta: string
    navItems: string[]
    pullQuote: string
    quoteAuthor: string
    cardEyebrow: string
    cardTitle: string
    cardBody: string
    cardMeta: string
    stats: { label: string; value: string }[]
    footerNote: string
  }
}

/** What every production page contributes to the system: its defined palette, how it uses it, its icons. */
export type PageSignalsRaw = Omit<PageSignals, 'page'>
export interface PageSignals {
  page: string
  /** `:root` custom properties whose value is a literal color: name, raw value, stylesheet basename */
  rootColors: { name: string; value: string; sheet: string; theme: string }[]
  /** custom-property names referenced through var(--x) anywhere in the page's CSS or inline styles */
  usedVars: string[]
  /** measured, strongest first (hex) */
  accents: { hex: string; score: number }[]
  grounds: { hex: string; score: number }[]
  borders: { hex: string; score: number }[]
  /** small inline <svg> markup and small <img *.svg> sources found on the page */
  inlineIcons: { name: string; svg: string }[]
  iconUrls: { name: string; url: string }[]
}

/** The source page at its widest width: title, colours, fonts, sizes, radii, images, brand copy. */
export function extractDesktop(): ExtractedDomData {
      const cleanFont = (f: string) =>
        (f || '')
          .split(',')[0]
          .replace(/['"]/g, '')
          .trim()

      const bodyCs = getComputedStyle(document.body)
      const rootCs = getComputedStyle(document.documentElement)
      const cssVars: Record<string, string> = {}
      const fontFaces: { family: string; weight: string; style: string; stretch: string; src: string; sheet: string }[] = []
      const crossOriginSheets: string[] = []

      for (const sheet of Array.from(document.styleSheets)) {
        try {
          for (const rule of Array.from(sheet.cssRules || [])) {
            if (rule instanceof CSSStyleRule && rule.selectorText === ':root') {
              for (const prop of Array.from(rule.style)) {
                if (prop.startsWith('--')) cssVars[prop] = rule.style.getPropertyValue(prop).trim()
              }
            } else if (rule instanceof CSSFontFaceRule) {
              const s = rule.style
              fontFaces.push({
                family: s.getPropertyValue('font-family').replace(/['"]/g, '').trim(),
                weight: s.getPropertyValue('font-weight') || '400',
                style: s.getPropertyValue('font-style') || 'normal',
                stretch: s.getPropertyValue('font-stretch') || 'normal',
                src: s.getPropertyValue('src') || '',
                sheet: sheet.href || location.href,
              })
            }
          }
        } catch {
          if (sheet.href) crossOriginSheets.push(sheet.href)
        }
      }

      const h1 = document.querySelector('h1')
      const h2 = document.querySelector('h2')
      const h3 = document.querySelector('h3')
      // body = the paragraph font that carries the MOST text (the first <p> is often a mono caption)
      const charsByFont = new Map<string, { n: number; el: Element }>()
      for (const el of Array.from(document.querySelectorAll('p'))) {
        const len = (el.textContent || '').trim().length
        if (len < 40) continue
        const fam = getComputedStyle(el).fontFamily
        const cur = charsByFont.get(fam) || { n: 0, el }
        cur.n += len
        charsByFont.set(fam, cur)
      }
      const pEl = Array.from(charsByFont.values()).sort((a, b) => b.n - a.n)[0]?.el || document.querySelector('main p, section p, p')
      const codeEl =
        Array.from(document.querySelectorAll('body *'))
          .slice(0, 3000)
          .find((el) => /mono|code|courier|consol/i.test(getComputedStyle(el).fontFamily) && (el.textContent || '').trim().length > 2) ||
        document.querySelector('code, pre, [class*="mono"], [class*="eyebrow"], [class*="label"]')
      const h1Cs = h1 ? getComputedStyle(h1) : bodyCs
      const h2Cs = h2 ? getComputedStyle(h2) : h1Cs
      const h3Cs = h3 ? getComputedStyle(h3) : h2Cs
      const pCs = pEl ? getComputedStyle(pEl) : bodyCs

      const accentMap = new Map<string, { score: number; role: string }>()
      const surfaceMap = new Map<string, number>()
      const radii: number[] = []

      const toHex = (raw: string): string | null => {
        const m = raw.match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:\s*[,/]\s*([\d.]+))?/)
        if (!m) return null
        if (m[4] !== undefined && parseFloat(m[4]) < 0.2) return null
        return '#' + [m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, '0')).join('').toUpperCase()
      }

      for (const el of Array.from(document.querySelectorAll('a, button, section, article, div, header, footer, blockquote')).slice(0, 300)) {
        const r = el.getBoundingClientRect()
        if (r.width < 12 || r.height < 12) continue
        const cs = getComputedStyle(el)
        const bg = toHex(cs.backgroundColor)
        const fg = toHex(cs.color)
        const rad = parseFloat(cs.borderTopLeftRadius) || 0
        if (rad > 0 && rad < 200) radii.push(Math.round(rad))

        const isBtn = el.tagName === 'BUTTON' || (el.tagName === 'A' && (r.height >= 32 || /btn|cta|button/i.test(el.className)))
        if (bg) {
          if (isBtn) {
            const cur = accentMap.get(bg) || { score: 0, role: 'button' }
            cur.score += 120
            accentMap.set(bg, cur)
          } else if (r.width * r.height > 20_000) {
            surfaceMap.set(bg, (surfaceMap.get(bg) || 0) + Math.min(r.width * r.height / 10_000, 80))
          }
        }
        if (fg && (el.tagName === 'H1' || el.tagName === 'H2' || isBtn)) {
          const cur = accentMap.get(fg) || { score: 0, role: 'text' }
          cur.score += 30
          accentMap.set(fg, cur)
        }
      }

      const images = Array.from(document.querySelectorAll('img'))
        .map((img) => {
          const r = img.getBoundingClientRect()
          return { src: img.currentSrc || img.getAttribute('src') || '', alt: img.alt || '', w: Math.round(r.width), h: Math.round(r.height) }
        })
        .filter((im) => im.src && im.w >= 120 && im.h >= 80)
        .sort((a, b) => b.w * b.h - a.w * a.h)
        .slice(0, 6)

      // Extract real brand copy samples from the vibe
      const txt = (el: Element | null) => (el?.textContent || '').replace(/\s+/g, ' ').trim()
      const btns = Array.from(document.querySelectorAll('a, button'))
        .filter((el) => {
          const t = txt(el)
          const r = el.getBoundingClientRect()
          return t.length >= 3 && t.length <= 28 && r.height >= 28 && (el.tagName === 'BUTTON' || /btn|cta|button/i.test(el.className))
        })
        .map(txt)
      const navItems = Array.from(document.querySelectorAll('nav a, header a'))
        .map(txt)
        .filter((t) => t.length >= 2 && t.length <= 20)
        .slice(0, 5)
      const quoteEl = document.querySelector('blockquote, [class*="quote"]')
      const cards = Array.from(document.querySelectorAll('article, [class*="card"], [class*="resident"], [class*="menu-item"]'))
      const firstCard = cards[0] || null
      const cardHeading = firstCard?.querySelector('h3, h4, h2, strong') || h3 || h2
      const cardPara = firstCard?.querySelector('p') || pEl

      const eyebrowCandidate = document.querySelector('[class*="eyebrow"], [class*="kicker"], [class*="tag"], [class*="badge"], small')
      const footerEl = document.querySelector('footer')

      return {
        title: document.title || '',
        bodyBg: toHex(bodyCs.backgroundColor) || toHex(rootCs.backgroundColor) || '#FFFFFF',
        bodyColor: toHex(bodyCs.color) || '#1A1A1A',
        bodyFont: cleanFont(pCs.fontFamily || bodyCs.fontFamily) || 'Inter',
        bodySize: Math.round(parseFloat(pCs.fontSize) || 16),
        headingFont: cleanFont(h1Cs.fontFamily || h2Cs.fontFamily) || cleanFont(bodyCs.fontFamily) || 'Inter',
        headingWeight: parseInt(h1Cs.fontWeight, 10) || 700,
        h1Size: Math.round(parseFloat(h1Cs.fontSize) || 56),
        h2Size: Math.round(parseFloat(h2Cs.fontSize) || 36),
        h3Size: Math.round(parseFloat(h3Cs.fontSize) || 24),
        monoFont: codeEl ? cleanFont(getComputedStyle(codeEl).fontFamily) : null,
        headingStack: h1Cs.fontFamily || h2Cs.fontFamily || bodyCs.fontFamily,
        bodyStack: pCs.fontFamily || bodyCs.fontFamily,
        monoStack: codeEl ? getComputedStyle(codeEl).fontFamily : null,
        cssVars,
        accentCandidates: Array.from(accentMap.entries())
          .map(([hex, v]) => ({ hex, ...v }))
          .sort((a, b) => b.score - a.score),
        surfaceCandidates: Array.from(surfaceMap.entries())
          .map(([hex, score]) => ({ hex, score }))
          .sort((a, b) => b.score - a.score),
        radii,
        images,
        fontFaces,
        crossOriginSheets,
        copy: {
          heroEyebrow: txt(eyebrowCandidate).slice(0, 40) || 'Signature Experience',
          heroHeadline: txt(h1).slice(0, 90) || document.title || 'Crafted With Intention',
          heroSubhead: txt(pEl).slice(0, 180) || 'Every color, type role, surface, and component unified into one reusable design system.',
          primaryCta: btns[0] || 'Reserve Now',
          secondaryCta: btns[1] || 'Explore More',
          navItems: navItems.length >= 2 ? navItems : ['Overview', 'Menu', 'Story', 'Visit'],
          pullQuote: txt(quoteEl).slice(0, 180) || txt(pEl).slice(0, 160) || 'Design is how a brand speaks before anyone reads the fine print.',
          quoteAuthor: document.title.split(/[—|·]/)[0].trim() || 'Brand Voice',
          cardEyebrow: 'Featured',
          cardTitle: txt(cardHeading).slice(0, 44) || 'Signature Card',
          cardBody: txt(cardPara).slice(0, 140) || 'Reusable card surface bound directly to Material 3 surface-container and outline tokens.',
          cardMeta: 'Bound to sys/color & sys/shape',
          stats: [
            { label: 'Color Roles', value: '30+' },
            { label: 'Type Scale', value: '5×3' },
            { label: 'Contrast', value: 'AA+' },
          ],
          footerNote: txt(footerEl).slice(0, 110) || 'Powered by OskarOS Material 3 Design System · tokens.css',
        },
      }
}

/** The brand's palette, how the page uses it, and its icons. */
export function pageSignals(): PageSignalsRaw {
    const toHex = (rawCol: string): string | null => {
      const m = rawCol.match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:\s*[,/]\s*([\d.]+))?/)
      if (!m) return null
      if (m[4] !== undefined && parseFloat(m[4]) < 0.2) return null
      return '#' + [m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, '0')).join('').toUpperCase()
    }
    const rootColors: { name: string; value: string; sheet: string; theme: string }[] = []
    // a palette block: `:root` / `html`, or a theme scope `[data-theme="polar"]` (theme name kept).
    // `[data-theme="onyx"], :root` is the DEFAULT theme — it carries :root.
    const scopeOf = (sel: string): string | null => {
      const parts = sel.split(',').map((p) => p.trim())
      if (parts.some((p) => p === ':root' || p === 'html')) return ''
      for (const p of parts) {
        const m = p.match(/^(?:html|:root)?\[data-theme=["']?([\w-]+)["']?\]$/)
        if (m) return m[1]
      }
      return null
    }
    const used = new Set<string>()
    const scanText = (t: string) => {
      for (const m of t.matchAll(/var\(\s*(--[\w-]+)/g)) used.add(m[1])
    }
    const walk = (rules: CSSRuleList, sheetName: string) => {
      for (const rule of Array.from(rules)) {
        if (rule instanceof CSSStyleRule) {
          const theme = scopeOf(rule.selectorText)
          if (theme !== null) {
            for (const prop of Array.from(rule.style)) {
              if (!prop.startsWith('--')) continue
              const v = rule.style.getPropertyValue(prop).trim()
              if (/^(#[0-9a-f]{3,8}|rgba?\(|hsla?\(|oklch\()/i.test(v)) rootColors.push({ name: prop, value: v, sheet: sheetName, theme })
            }
          }
          scanText(rule.cssText)
        } else if ('cssRules' in rule && (rule as CSSGroupingRule).cssRules) {
          walk((rule as CSSGroupingRule).cssRules, sheetName)
        }
      }
    }
    for (const sheet of Array.from(document.styleSheets)) {
      const name = sheet.href ? sheet.href.split('/').pop()!.split('?')[0] : 'inline <style>'
      try {
        walk(sheet.cssRules, name)
      } catch {
        /* cross-origin sheet: cannot be read — its vars are not the brand's */
      }
    }
    for (const el of Array.from(document.querySelectorAll('[style]'))) scanText(el.getAttribute('style') || '')

    const accents = new Map<string, number>()
    const grounds = new Map<string, number>()
    const borders = new Map<string, number>()
    const bump = (m: Map<string, number>, k: string | null, by: number) => {
      if (k) m.set(k, (m.get(k) || 0) + by)
    }
    const all = Array.from(document.querySelectorAll('body, body *')).slice(0, 2500)
    for (const el of all) {
      const r = el.getBoundingClientRect()
      if (r.width < 8 || r.height < 8) continue
      const cs = getComputedStyle(el)
      const bg = toHex(cs.backgroundColor)
      const isBtn = el.tagName === 'BUTTON' || (el.tagName === 'A' && (/btn|cta|button/i.test(String(el.className)) || (bg !== null && r.height >= 32)))
      if (isBtn) {
        bump(accents, bg, 120)
        bump(accents, toHex(cs.color), 20)
      } else if (bg && r.width * r.height > 60_000) {
        bump(grounds, bg, Math.min((r.width * r.height) / 10_000, 200))
      }
      if (/^H[1-3]$/.test(el.tagName)) bump(accents, toHex(cs.color), 25)
      if (el.tagName === 'A' && !isBtn) bump(accents, toHex(cs.color), 4)
      const bw = parseFloat(cs.borderTopWidth) || parseFloat(cs.borderBottomWidth) || 0
      if (bw > 0 && cs.borderTopStyle !== 'none') bump(borders, toHex(cs.borderTopColor) || toHex(cs.borderBottomColor), 1)
    }

    const inlineIcons: { name: string; svg: string }[] = []
    for (const svg of Array.from(document.querySelectorAll('svg'))) {
      const r = svg.getBoundingClientRect()
      if (r.width < 8 || r.width > 72 || r.height > 72) continue
      // an icon does a job: it sits in a link/button/nav/header/footer or carries its own label —
      // unlabelled pieces of a diagram or illustration are not icons
      const own = svg.getAttribute('aria-label') || svg.querySelector('title')?.textContent || ''
      const host = svg.closest('a,button,nav,header,footer,[role="button"]')
      if (!own && !host) continue
      const clean = (t: string) => t.replace(/\s+/g, ' ').trim().slice(0, 28)
      const href = svg.closest('a')?.getAttribute('href') || ''
      const job = href.match(/instagram|facebook|linkedin|youtube|tiktok|whatsapp|twitter|x\.com|maps\.|mailto:|tel:/i)?.[0]
      // what the icon DOES names it first (a link to instagram is "instagram"), then its own label
      const label =
        (job ? job.replace(/[.:]$/, '').replace('x.com', 'x').replace('maps.', 'map').replace('mailto', 'mail').replace('tel', 'phone').toLowerCase() : '') ||
        clean(own) ||
        clean(host?.getAttribute('aria-label') || '') ||
        clean(svg.closest('a,button')?.textContent || '') ||
        String(svg.getAttribute('class') || '').split(/\s+/)[0] ||
        'icon'
      inlineIcons.push({ name: label, svg: svg.outerHTML })
    }
    const iconUrls: { name: string; url: string }[] = []
    for (const img of Array.from(document.querySelectorAll('img'))) {
      const src = img.currentSrc || img.getAttribute('src') || ''
      if (!/\.svg(\?|$)/i.test(src)) continue
      const r = img.getBoundingClientRect()
      if (r.width < 8 || r.width > 96 || r.height > 96) continue
      iconUrls.push({ name: (img.alt || src.split('/').pop()!.replace(/\.svg.*$/i, '')).replace(/\s+/g, ' ').trim().slice(0, 28), url: new URL(src, location.href).href })
    }
    const ranked = (m: Map<string, number>) => Array.from(m.entries()).map(([hex, score]) => ({ hex, score })).sort((a, b) => b.score - a.score)
    return { rootColors, usedVars: Array.from(used), accents: ranked(accents), grounds: ranked(grounds), borders: ranked(borders), inlineIcons, iconUrls }
}

/** h1 / h2 / body text sizes at the width the window has now. */
export function typeSizes(fallback: { h1: number; h2: number; body: number }): { h1: number; h2: number; body: number } {
  const h1 = document.querySelector('h1')
  const h2 = document.querySelector('h2')
  const p = document.querySelector('main p, section p, p')
  return {
    h1: h1 ? Math.round(parseFloat(getComputedStyle(h1).fontSize) || fallback.h1) : fallback.h1,
    h2: h2 ? Math.round(parseFloat(getComputedStyle(h2).fontSize) || fallback.h2) : fallback.h2,
    body: p ? Math.round(parseFloat(getComputedStyle(p).fontSize) || fallback.body) : fallback.body,
  }
}
