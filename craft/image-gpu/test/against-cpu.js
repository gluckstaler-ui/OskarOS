// Camera Raw's stage (GPU, every pixel) against the native develop a save uses (craft/image). Run in a page of the
// app: `await (await import('/<session>/.cr-check/against-cpu.js')).run()`. `.cr-check/plan.json` and the renders come
// from craft/image-gpu/test/reference.cjs.
export async function run({ big = false } = {}) {
  const here = new URL('.', import.meta.url).pathname
  const plan = await (await fetch(here + 'plan.json', { cache: 'no-store' })).json()
  const v = (await (await fetch('/__craft_image_gpu__/VERSION', { cache: 'no-store' })).text()).trim()
  const wk = new Worker('/__craft_image_gpu__/worker.js?v=' + v, { type: 'module' })
  const wait = {}
  const next = (t) => new Promise((ok, no) => { wait[t] = ok; wait.error = (m) => no(new Error(m.message)); setTimeout(() => no(new Error('no ' + t)), 40000) })
  wk.onmessage = (e) => { const w = wait[e.data.type]; if (w) { delete wait[e.data.type]; w(e.data) } }
  const load = async (n) => new Uint8Array(await (await fetch(here + n + '.rgba')).arrayBuffer())
  const out = { v, runs: [] }
  try {
    await next('loaded')
    const cv = new OffscreenCanvas(1600, 900)
    wk.postMessage({ type: 'start', canvas: cv }, [cv])
    const r = await next('ready'); out.gpu = r.adapter; out.max = r.max
    for (const n of big ? ['big'] : ['mid']) {
      const { w, h, cpu } = plan.out[n], px = await load(n)
      wk.postMessage({ type: 'view', cw: 1600, ch: 900, x: 0, y: 0, step: w / 1600, opacity: 1, flags: 0 })
      const t = performance.now()
      wk.postMessage({ type: 'open', rgba: px.buffer, w, h }, [px.buffer]); await next('opened')
      out.open = Math.round(performance.now() - t)
      for (const k of Object.keys(cpu)) {
        const go = (s) => { wk.postMessage({ type: 'develop', settings: JSON.stringify(s) }); return next('developed') }
        const s = plan.sets[k]
        await go(s); await next('stats')
        // a slider held: 20 moves, each waited for to the histogram, which the GPU returns after the frame
        const t0 = performance.now()
        for (let i = 0; i < 20; i++) { const d = go({ ...s, exposure: (s.exposure || 0) + i / 100 }); const st = next('stats'); await d; await st }
        const ms = (performance.now() - t0) / 20
        await go(s); wk.postMessage({ type: 'pixels' })
        const got = new Uint8Array((await next('pixels')).rgba), want = await load(n + '-' + k)
        let max = 0, sum = 0, over2 = 0
        for (let i = 0; i < want.length; i++) { const d = Math.abs(want[i] - got[i]); sum += d; if (d > 2) over2++; if (d > max) max = d }
        out.runs.push({ photo: `${w}×${h}`, k, msPerMove: +ms.toFixed(1), cpuMs: cpu[k], meanDiff: +(sum / want.length).toFixed(4), over2pct: +(over2 / want.length * 100).toFixed(3), maxDiff: max })
      }
    }
  } catch (e) { out.error = e.message } finally { wk.terminate() }
  return out
}
