// How long one move of each slider takes on a photo of the app, every pixel of it, until the GPU is done.
export async function timing(src, sets) {
  const v = (await (await fetch('/__craft_image_gpu__/VERSION', { cache: 'no-store' })).text()).trim()
  const wk = new Worker('/__craft_image_gpu__/worker.js?v=' + v, { type: 'module' })
  const wait = {}
  const next = (t) => new Promise((ok, no) => { wait[t] = ok; wait.error = (m) => no(new Error(m.message)) })
  wk.onmessage = (e) => { const w = wait[e.data.type]; if (w) { delete wait[e.data.type]; w(e.data) } }
  const loaded = next('loaded')
  const bmp = await createImageBitmap(await (await fetch(src)).blob()), w = bmp.width, h = bmp.height
  const cx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true }); cx.drawImage(bmp, 0, 0)
  const rgba = cx.getImageData(0, 0, w, h).data.buffer
  await loaded
  const cv = new OffscreenCanvas(2520, 1800), out = { photo: `${w}×${h}` }
  let r = next('ready'); wk.postMessage({ type: 'start', canvas: cv }, [cv]); await r
  r = next('opened'); wk.postMessage({ type: 'view', cw: 2520, ch: 1800, x: 0, y: 0, step: w / 2520, opacity: 1, flags: 0 }); wk.postMessage({ type: 'open', rgba, w, h }, [rgba]); await r
  for (const [name, key, base] of sets) {
    const ms = []
    for (let i = 0; i < 7; i++) { r = next('developed'); const st = next('stats'); wk.postMessage({ type: 'develop', settings: JSON.stringify({ ...base, [key]: 20 + i }) }); ms.push((await r).ms); await st }
    out[name] = ms.slice(2).sort((a, b) => a - b)[2] + ' ms'
  }
  wk.terminate()
  return out
}
