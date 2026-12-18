// Camera Raw's stage (craft/build.sh image-gpu copies it to public/__craft_image_gpu__/worker.js): the photo, or one
// layer with the others around it, held at its full size on the GPU. Every move of a slider develops every pixel
// and draws the canvas; only the newest settings develop.
//
// in:  {type:'start', canvas}                                  canvas = the stage's OffscreenCanvas
//      {type:'open', rgba, w, h, below?, above?}               RGBA bytes; below/above = the other layers, flattened
//      {type:'develop', settings}                              craft-develop's JSON (string)
//      {type:'view', cw, ch, x, y, step, opacity, flags}       what the canvas shows (Stage.show)
//      {type:'auto', settings} · {type:'pixels'}
// out: {type:'ready', adapter, max} · {type:'opened', stats} · {type:'developed', ms, stats?} · {type:'stats', stats} ·
//      {type:'auto', settings} · {type:'pixels', rgba, w, h} · {type:'error', message}
const v = self.location.search
const mod = await import('./craft_image_gpu.js' + v)
await mod.default({ module_or_path: new URL('./craft_image_gpu_bg.wasm' + v, import.meta.url) })

let stage = null, view = null, pending = null, size = null, dirty = false, working = false

const say = (type, rest, transfer) => self.postMessage({ type, ...rest }, transfer ?? [])
const fail = (e) => say('error', { message: String(e?.message ?? e) })

// One job at a time: the newest settings, the canvas, and only when the GPU is done the next ones, so a held slider
// never runs ahead of the picture. The histogram is taken when there is nothing newer to develop.
async function work() {
  if (working) return
  working = true
  let developed = false
  while (stage && size && view && (pending !== null || dirty)) {
    try {
      const t = performance.now(), settings = pending
      pending = null; dirty = false
      if (settings !== null) { stage.develop(settings); developed = true }
      stage.show(view.cw, view.ch, view.x, view.y, view.step, view.opacity, view.flags)
      await stage.done()
      if (settings !== null) say('developed', { ms: Math.round(performance.now() - t) })
      if (developed && pending === null) { developed = false; say('stats', { stats: JSON.parse(await stage.stats()) }) }
    } catch (e) { fail(e) }
  }
  working = false
}

self.onmessage = async (ev) => {
  const m = ev.data
  try {
    if (m.type === 'start') {
      stage = await mod.Stage.create(m.canvas)
      say('ready', { adapter: stage.adapter(), max: stage.max_side() })
    } else if (m.type === 'open') {
      stage.open(new Uint8Array(m.rgba), m.w, m.h)
      stage.around(new Uint8Array(m.below ?? 0), new Uint8Array(m.above ?? 0))
      size = { w: m.w, h: m.h }
      say('opened', { stats: JSON.parse(await stage.stats()) })
      dirty = true
      void work()
    } else if (m.type === 'develop') {
      pending = m.settings
      void work()
    } else if (m.type === 'view') {
      view = m
      dirty = true
      void work()
    } else if (m.type === 'auto') {
      say('auto', { settings: JSON.parse(stage.auto(m.settings)) })
    } else if (m.type === 'pixels') {
      const px = await stage.pixels()
      say('pixels', { rgba: px.buffer, w: size.w, h: size.h }, [px.buffer])
    }
  } catch (e) { fail(e) }
}
say('loaded', {})
