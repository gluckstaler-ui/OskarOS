// public/__canvas__/hook.js — loaded FIRST in a page Oskar measures (app/api/canvas/serve puts it at the top
// of the page's <head>), before the page's own scripts, so that the capture (lib/canvas/interact/capture.ts)
// can see and drive what the page does with time (WP-INTERACTIVE-PROTOTYPES, cinematics and decks):
//  - every event listener an element gets (a plain addEventListener('click') is invisible afterwards);
//  - the clock: timers, animation frames, performance.now and Date.now run on real time until the capture
//    switches to virtual time, then only when it advances them — a minute-long sequence plays in seconds,
//    every beat at its exact time;
//  - sound: in virtual time the page's AudioContext builds its graph in one OfflineAudioContext (its
//    currentTime is the virtual clock), and <audio>/<video> play()/pause() are noted with their times, so
//    the whole soundtrack renders afterwards into one track;
//  - canvases drawn by the page (particles, starfields) can be read at any virtual moment.
// Nothing changes for the page until the capture switches to virtual time.

type Timer = { id: number; cb: (...a: any[]) => void; args: any[]; due: number; every?: number; raf?: boolean; real?: number }
type MediaNote = { src: string; at: number; until?: number; offset: number; volume: number; loop: boolean; video: boolean }

;(() => {
  const w = window as any
  if (w.__oskarHook) return

  // ── listeners ───────────────────────────────────────────────────────────────────────────────────────
  const listeners = new WeakMap<EventTarget, Set<string>>()
  const addListener = EventTarget.prototype.addEventListener
  EventTarget.prototype.addEventListener = function (this: EventTarget, type: string, fn: any, opts?: any) {
    let s = listeners.get(this)
    if (!s) listeners.set(this, (s = new Set()))
    s.add(type)
    return addListener.call(this, type, fn, opts)
  }

  // ── the clock ───────────────────────────────────────────────────────────────────────────────────────
  const real = {
    setTimeout: w.setTimeout.bind(w), clearTimeout: w.clearTimeout.bind(w),
    setInterval: w.setInterval.bind(w), clearInterval: w.clearInterval.bind(w),
    raf: w.requestAnimationFrame.bind(w), caf: w.cancelAnimationFrame.bind(w),
    perf: performance.now.bind(performance), date: Date.now,
  }
  let virtual = false
  let vnow = 0 // performance.now() in virtual time
  let dateOffset = 0 // Date.now() - performance.now() when virtual time began
  const now = () => (virtual ? vnow : real.perf())
  const timers = new Map<number, Timer>()
  let nextId = 1
  const FRAME = 1000 / 60

  const run = (t: Timer, at: number) => {
    try { t.raf ? t.cb(at) : t.cb(...t.args) } catch (e) { setTimeout(() => { throw e }) }
  }
  const armReal = (t: Timer) => {
    if (t.raf) t.real = real.raf((ts: number) => { timers.delete(t.id); run(t, ts) })
    else if (t.every != null) t.real = real.setInterval(() => { t.due += t.every!; run(t, now()) }, t.every)
    else t.real = real.setTimeout(() => { timers.delete(t.id); run(t, now()) }, Math.max(0, t.due - real.perf()))
  }
  const disarm = (t: Timer) => {
    if (t.real == null) return
    if (t.raf) real.caf(t.real)
    else if (t.every != null) real.clearInterval(t.real)
    else real.clearTimeout(t.real)
    t.real = undefined
  }
  const add = (t: Omit<Timer, 'id'>) => {
    const timer = { ...t, id: nextId++ } as Timer
    timers.set(timer.id, timer)
    if (!virtual) armReal(timer)
    return timer.id
  }
  const clear = (id: number) => { const t = timers.get(id); if (t) { disarm(t); timers.delete(id) } }
  w.setTimeout = (cb: any, ms?: number, ...args: any[]) => (typeof cb === 'function' ? add({ cb, args, due: now() + Math.max(0, Number(ms) || 0) }) : 0)
  w.setInterval = (cb: any, ms?: number, ...args: any[]) => { const every = Math.max(4, Number(ms) || 0); return typeof cb === 'function' ? add({ cb, args, due: now() + every, every }) : 0 }
  w.clearTimeout = w.clearInterval = clear
  w.requestAnimationFrame = (cb: any) => add({ cb, args: [], due: Math.ceil((now() + 0.001) / FRAME) * FRAME, raf: true })
  w.cancelAnimationFrame = clear
  performance.now = () => now()
  Date.now = () => (virtual ? Math.round(dateOffset + vnow) : real.date())
  // `new Date()` reads Date.now() in virtual time
  const RealDate = Date
  const VDate = function (this: any, ...a: any[]) {
    if (!(this instanceof VDate)) return new RealDate(Date.now()).toString()
    return a.length ? new (RealDate as any)(...a) : new RealDate(Date.now())
  } as any
  VDate.prototype = RealDate.prototype
  VDate.now = Date.now
  VDate.parse = RealDate.parse
  VDate.UTC = RealDate.UTC
  w.Date = VDate

  const clock = {
    /** Switch to virtual time: from here time moves only through advance(). */
    start() {
      if (virtual) return
      vnow = real.perf()
      dateOffset = real.date() - vnow
      virtual = true
      for (const t of timers.values()) disarm(t)
    },
    /** Back to real time: what waits runs on the real clock again, from where virtual time left it. */
    stop() {
      if (!virtual) return
      virtual = false
      const shift = real.perf() - vnow
      for (const t of timers.values()) { t.due += shift; armReal(t) }
    },
    virtual: () => virtual,
    now: () => vnow,
    /** The timers waiting now (ids, so a capture can tell the page's background tickers from what a click set). */
    list: () => [...timers.values()].map((t) => ({ id: t.id, due: t.due, every: t.every, raf: !!t.raf })),
    /** When the next timer is due (animation frames only when `frames`), or null. */
    next(frames: boolean): number | null {
      let n: number | null = null
      for (const t of timers.values()) if ((frames || !t.raf) && (n == null || t.due < n)) n = t.due
      return n
    },
    /** What is waiting: timeouts, intervals, animation frames. */
    pending() {
      let timeouts = 0, intervals = 0, frames = 0
      for (const t of timers.values()) t.raf ? frames++ : t.every != null ? intervals++ : timeouts++
      return { timeouts, intervals, frames }
    },
    /** Move virtual time to `to`, running every timer due by then in order (a timer a callback sets that is
     *  also due by then runs too). */
    advance(to: number) {
      for (let guard = 0; guard < 100000; guard++) {
        let first: Timer | null = null
        for (const t of timers.values()) if (t.due <= to && (!first || t.due < first.due || (t.due === first.due && t.id < first.id))) first = t
        if (!first) break
        vnow = Math.max(vnow, first.due)
        if (first.every != null) first.due += first.every
        else timers.delete(first.id)
        run(first, vnow)
      }
      vnow = Math.max(vnow, to)
    },
  }

  // ── view transitions: in virtual time the update runs at once (the capture walks the page it leads to; the
  // prototype morphs between the frames with Smart animate, matching layers by their view-transition-name)
  const startVT = (document as any).startViewTransition?.bind(document)
  if (startVT) {
    ;(document as any).startViewTransition = (arg: any) => {
      if (!virtual) return startVT(arg)
      const update = typeof arg === 'function' ? arg : arg?.update
      const done = Promise.resolve().then(() => (update ? update() : undefined))
      try { update && done } catch { /* the page's own error */ }
      return { finished: done.then(() => undefined), ready: Promise.resolve(), updateCallbackDone: done.then(() => undefined), skipTransition() {}, types: new Set() }
    }
  }

  // ── sound ───────────────────────────────────────────────────────────────────────────────────────────
  const RealAC = w.AudioContext || w.webkitAudioContext
  const RATE = 44100, MAX_SECS = 240
  let offline: OfflineAudioContext | null = null
  const out = () => (offline ??= new OfflineAudioContext(2, RATE * MAX_SECS, RATE))
  const media: MediaNote[] = []
  let soundUsed = false
  if (RealAC) {
    const proto = RealAC.prototype
    const Hooked = function (this: any, ...a: any[]) {
      const ac = new RealAC(...a)
      // in virtual time the graph is built in the offline context, on the virtual clock
      Object.defineProperty(ac, 'currentTime', { get: () => (virtual ? vnow / 1000 : Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'currentTime')!.get!.call(ac)) })
      Object.defineProperty(ac, 'destination', { get: () => (virtual ? out().destination : Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'destination')!.get!.call(ac)) })
      Object.defineProperty(ac, 'sampleRate', { get: () => (virtual ? RATE : Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'sampleRate')!.get!.call(ac)) })
      Object.defineProperty(ac, 'state', { get: () => (virtual ? 'running' : Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'state')!.get!.call(ac)) })
      for (const k of Object.getOwnPropertyNames(BaseAudioContext.prototype)) {
        if (!/^(create|decodeAudioData)/.test(k)) continue
        const f = (BaseAudioContext.prototype as any)[k]
        if (typeof f !== 'function') continue
        Object.defineProperty(ac, k, { value: (...args: any[]) => { if (virtual) { soundUsed = true; return (out() as any)[k](...args) } return f.apply(ac, args) } })
      }
      for (const k of ['resume', 'suspend', 'close']) Object.defineProperty(ac, k, { value: (...args: any[]) => (virtual ? Promise.resolve() : (proto as any)[k].apply(ac, args)) })
      return ac
    } as any
    Hooked.prototype = proto
    w.AudioContext = Hooked
    if (w.webkitAudioContext) w.webkitAudioContext = Hooked
  }
  const play = HTMLMediaElement.prototype.play
  const pause = HTMLMediaElement.prototype.pause
  const playing = new WeakMap<HTMLMediaElement, MediaNote>()
  HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
    if (!virtual) return play.call(this)
    const n: MediaNote = { src: this.currentSrc || this.src || (this.querySelector('source') as HTMLSourceElement | null)?.src || '', at: vnow, offset: this.currentTime || 0, volume: this.muted ? 0 : this.volume, loop: this.loop, video: this instanceof HTMLVideoElement }
    media.push(n)
    playing.set(this, n)
    return Promise.resolve()
  }
  HTMLMediaElement.prototype.pause = function (this: HTMLMediaElement) {
    if (!virtual) return pause.call(this)
    const n = playing.get(this)
    if (n && n.until == null) n.until = vnow
  }

  /** The soundtrack of what ran in virtual time from `from`: the page's graph and every <audio> it played,
   *  as a 16-bit WAV; null when nothing sounded. */
  async function soundtrack(from: number, to: number): Promise<{ wav: Uint8Array; seconds: number; notes: MediaNote[] } | null> {
    const sounds = media.filter((m) => !m.video && m.volume > 0 && m.src)
    if (!soundUsed && !sounds.length) return null
    const ctx = out()
    for (const m of sounds) {
      try {
        const buf = await ctx.decodeAudioData(await (await fetch(m.src)).arrayBuffer())
        const src = ctx.createBufferSource()
        src.buffer = buf
        src.loop = m.loop
        const g = ctx.createGain()
        g.gain.value = m.volume
        src.connect(g).connect(ctx.destination)
        src.start(m.at / 1000, m.offset)
        if (m.until != null) src.stop(m.until / 1000)
        else if (m.loop) src.stop(to / 1000)
      } catch { /* an unreadable file stays silent */ }
    }
    const rendered = await ctx.startRendering()
    const a = Math.max(0, Math.floor((from / 1000) * RATE)), b = Math.min(rendered.length, Math.ceil((to / 1000) * RATE) + RATE)
    // the last sound's end (after `to` a tail may ring out)
    let end = a
    const l = rendered.getChannelData(0), r = rendered.getChannelData(1)
    for (let i = b - 1; i > a; i--) if (Math.abs(l[i]) > 1e-4 || Math.abs(r[i]) > 1e-4) { end = i + 1; break }
    if (end <= a) return null
    const n = end - a
    const wav = new Uint8Array(44 + n * 4)
    const dv = new DataView(wav.buffer)
    const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)) }
    str(0, 'RIFF'); dv.setUint32(4, 36 + n * 4, true); str(8, 'WAVE'); str(12, 'fmt ')
    dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 2, true); dv.setUint32(24, RATE, true)
    dv.setUint32(28, RATE * 4, true); dv.setUint16(32, 4, true); dv.setUint16(34, 16, true); str(36, 'data'); dv.setUint32(40, n * 4, true)
    for (let i = 0; i < n; i++) {
      dv.setInt16(44 + i * 4, Math.max(-1, Math.min(1, l[a + i])) * 0x7fff, true)
      dv.setInt16(46 + i * 4, Math.max(-1, Math.min(1, r[a + i])) * 0x7fff, true)
    }
    return { wav, seconds: n / RATE, notes: sounds }
  }

  w.__oskarHook = {
    listeners: (t: EventTarget) => [...(listeners.get(t) || [])],
    clock,
    media: () => media.slice(),
    soundtrack,
  }
})()
