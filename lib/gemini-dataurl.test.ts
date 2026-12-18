import { describe, expect, it, vi } from 'vitest'

// A reference of several MB (any 2K–4K picture) reaches the model. Until 18 Dec 2026 the data URL was split by a regex
// over the whole string: "Maximum call stack size exceeded", HTTP 500 for every state or split of a large picture.
describe('a large reference picture', () => {
  it('goes to the model whole', async () => {
    vi.resetModules()
    process.env.GEMINI_API_KEY ||= 'test'
    const sent: any[] = []
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: any) => {
      if (init?.body && String(init.body).includes('inlineData')) sent.push(JSON.parse(init.body))
      return new Response(JSON.stringify({ access_token: 'x', expires_in: 3600, candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: 'AAAA' } }] } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }))
    const { generateImage } = await import('./gemini')
    const data = 'A'.repeat(9_000_000)
    await generateImage({ prompt: 'x', aspectRatio: '16:9', referenceImages: [`data:image/jpeg;base64,${data}`] } as never)
    const part = sent[0].contents[0].parts.find((p: any) => p.inlineData)
    expect(part.inlineData.mimeType).toBe('image/jpeg')
    expect(part.inlineData.data.length).toBe(data.length)
    vi.unstubAllGlobals()
  })
})
