// The Camera Raw preview worker (craft/build.sh image copies it to public/__craft_image__/worker.js).
// It holds the photo twice, as the preview (at most the size it's shown at) and as a small draft
// (480 px): while a slider of Light, Color's white balance, Effects' Texture/Clarity/Dehaze or
// Calibration moves, the draft develops (those stages take long); every other control and every
// release develops the preview, which keeps the result of those stages and reruns only the rest.
// Only the newest request runs: requests that arrive while one develops replace each other.
//
// in:  {type:'open', rgba, w, h, scale, small:{rgba, w, h, scale}, seed}
//      {type:'develop', settings, draft, seq}   settings = craft-develop's JSON (string)
//      {type:'auto', settings}
// out: {type:'opened', version, stats} · {type:'developed', rgba, w, h, ms, draft, seq, stats} ·
//      {type:'auto', settings} · {type:'error', message}
const v = self.location.search
const mod = await import('./craft_image.js' + v)
await mod.default({ module_or_path: new URL('./craft_image_bg.wasm' + v, import.meta.url) })

let full = null, small = null, source = null, pending = null, busy = false

function run() {
  busy = false
  const job = pending
  pending = null
  if (!job || !full) return
  try {
    const t = performance.now()
    const useSmall = job.draft && small && full.light_changes(job.settings)
    const p = useSmall ? small : full
    const rgba = p.develop(job.settings)
    const stats = JSON.parse(mod.stats(rgba, p.width, p.height))
    self.postMessage({ type: 'developed', rgba: rgba.buffer, w: p.width, h: p.height, ms: Math.round(performance.now() - t), draft: useSmall, seq: job.seq, stats }, [rgba.buffer])
  } catch (e) {
    self.postMessage({ type: 'error', message: String(e?.message ?? e) })
  }
  if (pending) schedule()
}
function schedule() {
  if (busy) return
  busy = true
  setTimeout(run, 0)
}

self.onmessage = (ev) => {
  const m = ev.data
  try {
    if (m.type === 'open') {
      full?.free(); small?.free()
      source = { rgba: new Uint8Array(m.rgba), w: m.w, h: m.h }
      full = new mod.Preview(source.rgba, m.w, m.h, m.scale, m.seed ?? 1)
      small = m.small ? new mod.Preview(new Uint8Array(m.small.rgba), m.small.w, m.small.h, m.small.scale, m.seed ?? 1) : null
      self.postMessage({ type: 'opened', version: JSON.parse(mod.version()), stats: JSON.parse(mod.stats(source.rgba, m.w, m.h)) })
    } else if (m.type === 'develop') {
      pending = { settings: m.settings, draft: !!m.draft, seq: m.seq }
      schedule()
    } else if (m.type === 'auto') {
      self.postMessage({ type: 'auto', settings: JSON.parse(mod.auto_tone(source.rgba, source.w, source.h, m.settings)) })
    }
  } catch (e) {
    self.postMessage({ type: 'error', message: String(e?.message ?? e) })
  }
}
self.postMessage({ type: 'ready' })
