import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Google's priority lane costs 1.8 times as much: it is asked only after 30 s of refusals, and only for Nano Banana 3.
vi.mock('@/lib/vertex', () => ({ VERTEX_KEY_FILE: 'x', vertexAccount: () => ({ projectId: 'p' }), vertexHeaders: async () => ({ Authorization: 'Bearer t' }) }))

const LANE = 'X-Vertex-AI-LLM-Shared-Request-Type'
const body = { contents: [{ parts: [{ text: 'x' }] }], generationConfig: {} }
let asked: { at: number; lane?: string; model: string }[]

/** Google answers 429 as long as `full(call)` says so. */
const google = (full: (c: { at: number; lane?: string }) => boolean) => {
  const t0 = Date.now()
  asked = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: any) => {
    const c = { at: Date.now() - t0, lane: init.headers[LANE], model: url.split('/').pop()!.split(':')[0] }
    asked.push(c)
    return new Response('{}', { status: full(c) ? 429 : 200 })
  }))
}

describe('the priority lane', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.resetModules(); delete (globalThis as any).__oskarImageGate; vi.spyOn(console, 'warn').mockImplementation(() => {}); vi.spyOn(console, 'log').mockImplementation(() => {}) })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

  it('is asked after 30 s of refusals, not before', async () => {
    google((c) => !c.lane)
    const { generateContentRaw, imageBusy } = await import('./gemini')
    const answer = generateContentRaw(body)
    await vi.advanceTimersByTimeAsync(60_000)
    expect((await answer).status).toBe(200)
    expect(asked.length).toBeGreaterThan(4)
    for (const c of asked) expect(c.lane).toBe(c.at >= 30_000 ? 'priority' : undefined)
    expect(asked.at(-1)!.at).toBeLessThan(37_000)
    expect(imageBusy()).toEqual({ refused: 0, priority: false })
  })

  it('starts on the normal lane again with the next picture', async () => {
    google((c) => !c.lane)
    const { generateContentRaw } = await import('./gemini')
    const first = generateContentRaw(body)
    await vi.advanceTimersByTimeAsync(60_000)
    await first
    google(() => false)
    await generateContentRaw(body)
    expect(asked).toEqual([{ at: 0, lane: undefined, model: 'gemini-nano-banana-3' }])
  })

  it('is said while it is asked, and given up after 3 minutes', async () => {
    google(() => true)
    const { generateContentRaw, imageBusy } = await import('./gemini')
    const answer = generateContentRaw(body)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(imageBusy().priority).toBe(false)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(imageBusy().priority).toBe(true)
    await vi.advanceTimersByTimeAsync(180_000)
    expect((await answer).status).toBe(429)
    expect(asked.at(-1)!.at).toBeLessThanOrEqual(180_000)
  })

  it('is never asked for the text model or the fallback model', async () => {
    const { generateContentRaw, FALLBACK_IMAGE_MODEL } = await import('./gemini')
    for (const model of ['gemini-3.8-flash', FALLBACK_IMAGE_MODEL]) {
      google(() => true)
      const answer = generateContentRaw(body, model)
      await vi.advanceTimersByTimeAsync(200_000)
      expect((await answer).status).toBe(429)
      expect(asked.length).toBeGreaterThan(20)
      expect(asked.some((c) => c.lane)).toBe(false)
    }
  })
})
