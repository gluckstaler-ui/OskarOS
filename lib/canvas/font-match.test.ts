import { describe, it, expect } from 'vitest'
import { faceFile, faceFiles, matchFace, parseCssImports, parseFontFaces } from './font-match'

describe('font-match', () => {
  it('extracts @import URLs with url(...) and bare strings while ignoring comments', () => {
    const css = `
      /* @import url('https://ignored.example/commented.css'); */
      @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;600&display=swap');
      @import "./local-fonts.css" screen;
      @import url(nested/extra.css);
      body { font-family: Inter, sans-serif; }
    `
    expect(parseCssImports(css, 'http://localhost:3000/session/styles.css')).toEqual([
      'https://fonts.googleapis.com/css2?family=Inter:wght@400;600&display=swap',
      'http://localhost:3000/session/local-fonts.css',
      'http://localhost:3000/session/nested/extra.css',
    ])
  })

  it('prefers TTF/OTF over WOFF2 when multiple src URLs are declared', () => {
    const css = `
      @font-face {
        font-family: 'CustomSans';
        font-weight: 400;
        src: url('/fonts/custom.woff2') format('woff2'), url('/fonts/custom.ttf') format('truetype');
      }
    `
    const faces = parseFontFaces(css, 'http://localhost:3000/page.html')
    expect(faces).toHaveLength(1)
    expect(faceFiles(faces[0])).toEqual([
      'http://localhost:3000/fonts/custom.ttf',
      'http://localhost:3000/fonts/custom.woff2',
    ])
    expect(faceFile(faces[0])).toBe('http://localhost:3000/fonts/custom.ttf')
  })

  it('preserves data:font/ttf;base64 URIs without truncating at the semicolon', () => {
    const css = `
      @font-face {
        font-family: 'EmbeddedFont';
        src: url(data:font/ttf;base64,AAEAAAASAQAABAAg) format('truetype');
        font-weight: 700;
      }
    `
    const faces = parseFontFaces(css, 'http://localhost:3000/page.html')
    expect(faces).toHaveLength(1)
    expect(faces[0].family).toBe('EmbeddedFont')
    expect(faces[0].weight).toBe('700')
    expect(faceFile(faces[0])).toBe('data:font/ttf;base64,AAEAAAASAQAABAAg')
  })

  it('matches Inter and JetBrains Mono weights from Google Fonts CSS', () => {
    const css = `
      @font-face { font-family: 'Inter'; font-style: normal; font-weight: 400; src: url(https://fonts.gstatic.com/inter-400.ttf) format('truetype'); }
      @font-face { font-family: 'Inter'; font-style: normal; font-weight: 600; src: url(https://fonts.gstatic.com/inter-600.ttf) format('truetype'); }
      @font-face { font-family: 'JetBrains Mono'; font-style: normal; font-weight: 500; src: url(https://fonts.gstatic.com/jb-500.ttf) format('truetype'); }
    `
    const faces = parseFontFaces(css, 'https://fonts.googleapis.com/css2?family=Inter')
    const inter600 = matchFace({ family: 'Inter, -apple-system, system-ui, sans-serif', weight: '600', style: 'normal', stretch: '100%' }, faces)
    expect(faceFile(inter600.face!)).toBe('https://fonts.gstatic.com/inter-600.ttf')

    const jb500 = matchFace({ family: '"JetBrains Mono", ui-monospace, "SF Mono", Menlo, monospace', weight: '500', style: 'normal', stretch: '100%' }, faces)
    expect(faceFile(jb500.face!)).toBe('https://fonts.gstatic.com/jb-500.ttf')
  })
})
