// The bench. This file is the same on each toolkit's site; js/toolkit.js, loaded first, says the toolkit's layout and
// what its pieces do, in `window.BENCH`.
//
// Without this file the page is whole and still: each piece stands beside its words. With it, and with motion
// allowed, the toolkit's core piece is alive while it is on screen, and a piece that comes on screen shows what it does.
// On a wide window the pieces are also lifted onto one stage, where the scroll takes the tool apart, plugs each piece
// back with a cable as its words come by, folds it up again and plugs it into MOLDA. Nothing here is fetched and
// nothing is kept.
(() => {
  'use strict'
  const C = window.BENCH
  const root = document.documentElement
  const stage = document.querySelector('.stage')
  if (!C || !stage) return

  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  const wideQ = matchMedia('(min-width: 921px)')
  const $ = (s, el = document) => el.querySelector(s)
  const $$ = (s, el = document) => [...el.querySelectorAll(s)]
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v))
  const ss = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t) }
  const lerp = (a, b, t) => a + (b - a) * t
  const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
  const SVG = 'http://www.w3.org/2000/svg'
  const make = (tag, cls, parent) => { const e = document.createElementNS(SVG, tag); if (cls) e.setAttribute('class', cls); parent.appendChild(e); return e }

  const world = $('.world')
  const svg = $('.cables')
  const chaps = $$('.chap')
  const END = chaps.length - 1
  const [W, H] = C.board
  world.style.width = `${W}px`; world.style.height = `${H}px`
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('width', W); svg.setAttribute('height', H)

  const pieces = {}
  $$('.piece[data-piece]').forEach(el => { pieces[el.dataset.piece] = { el, parent: el.parentNode, next: el.nextSibling, w: 0, h: 0 } })
  const CORE = C.core
  const ids = Object.keys(C.lay)
  const api = { $, $$, ss, lerp, clamp, ease, pieces, el: id => pieces[id].el }
  // A piece's little show, outside the stage: steps of [wait in ms, what to do], again and again while it is on screen.
  const timers = {}
  api.play = (id, steps, loop = true) => {
    api.stop(id)
    let i = 0
    const next = () => {
      timers[id] = setTimeout(() => {
        steps[i][1]()
        i += 1
        if (i < steps.length) next()
        else if (loop) { i = 0; next() }
      }, steps[i][0])
    }
    next()
  }
  api.stop = id => { clearTimeout(timers[id]); delete timers[id] }
  const stopAll = () => Object.keys(timers).forEach(api.stop)

  let live = false
  let motion = false
  let queued = false
  let area = { x: 0, y: 0, w: 1, h: 1 }
  const shown = {}
  const set = (key, value, fn) => { if (shown[key] !== value) { shown[key] = value; fn(value) } }

  // ---- The core piece's life: it runs while motion is allowed, the piece is on screen and the page is seen ----
  const life = C.alive ? C.alive(pieces[CORE].el, api) : null
  let coreSeen = false
  let running = false
  function breathe () {
    const go = motion && coreSeen && !document.hidden
    if (!life || go === running) return
    running = go
    if (go) life.start(); else life.stop()
  }

  // ---- Geometry ----
  const apartRect = id => { const L = C.lay[id], p = pieces[id]; return { x: L.x, y: L.y, w: p.w, h: p.h } }
  const union = rs => { const x = Math.min(...rs.map(r => r.x)), y = Math.min(...rs.map(r => r.y)); return { x, y, w: Math.max(...rs.map(r => r.x + r.w)) - x, h: Math.max(...rs.map(r => r.y + r.h)) - y } }
  const pad = (r, n) => ({ x: r.x - n, y: r.y - n, w: r.w + 2 * n, h: r.h + 2 * n })
  const tool = ids.filter(k => k !== 'molda')
  // Folded: as it hangs at the top, or packed tight behind the core at the end (`tight` 1), so that nothing of it is in
  // the way of the cable into MOLDA.
  function fold (id, tight = 0) {
    const L = C.lay[id], T = C.lay[CORE], p = pieces[id], q = pieces[CORE]
    if (id === CORE || id === 'molda') return { cx: L.x + p.w / 2, cy: L.y + p.h / 2, r: 0, s: 1 }
    const tx = T.x + q.w / 2, ty = T.y + q.h / 2
    return { cx: lerp(L.cx, tx, 0.72 * tight), cy: lerp(L.cy, ty - 10, 0.72 * tight), r: L.r * (1 - 0.5 * tight), s: lerp(L.s, 0.8, tight) }
  }
  const foldedRect = (id, tight) => { const f = fold(id, tight), p = pieces[id]; return { x: f.cx - (p.w * f.s) / 2, y: f.cy - (p.h * f.s) / 2, w: p.w * f.s, h: p.h * f.s } }
  const folded = tight => pad(union(tool.map(id => foldedRect(id, tight))), 30)

  function target (k) {
    if (k <= 0) return folded(0)
    if (k === 1) return pad(union(tool.map(apartRect)), 20)
    if (k >= END) return pad(union([folded(1), apartRect('molda')]), 10)
    return pad(union([...C.focus[k], CORE].map(apartRect)), 40)
  }
  function fit (r, max) {
    const z = Math.min(area.w / r.w, area.h / r.h, max)
    return { cx: r.x + r.w / 2, cy: r.y + r.h / 2, z }
  }
  function camera (s) {
    const k = clamp(Math.floor(s - 0.2), 0, END)
    const t = ease(clamp((s - k - 0.2) / 0.45))
    const a = fit(target(k), k === 0 ? 1.3 : 1.15)
    const b = fit(target(Math.min(END, k + 1)), 1.15)
    const z = Math.exp(lerp(Math.log(a.z), Math.log(b.z), t))
    const cx = lerp(a.cx, b.cx, t), cy = lerp(a.cy, b.cy, t)
    return { tx: area.x + area.w / 2 - cx * z, ty: area.y + area.h / 2 - cy * z, z }
  }

  function port (r, side, a) {
    if (side === 'left') return { x: r.x, y: r.y + r.h * a }
    if (side === 'right') return { x: r.x + r.w, y: r.y + r.h * a }
    if (side === 'top') return { x: r.x + r.w * a, y: r.y }
    return { x: r.x + r.w * a, y: r.y + r.h }
  }
  const level = side => side === 'left' || side === 'right'
  function route (a, sa, b, sb) {
    let pts
    if (level(sa) && level(sb)) { const m = Math.round((a.x + b.x) / 2); pts = [a, { x: m, y: a.y }, { x: m, y: b.y }, b] }
    else if (!level(sa) && !level(sb)) { const m = Math.round((a.y + b.y) / 2); pts = [a, { x: a.x, y: m }, { x: b.x, y: m }, b] }
    else if (level(sa)) pts = [a, { x: b.x, y: a.y }, b]
    else pts = [a, { x: a.x, y: b.y }, b]
    return pts.filter((p, i) => i === 0 || Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y) > 0.5)
  }
  function pathOf (pts, r = 18) {
    let d = `M${pts[0].x} ${pts[0].y}`
    for (let i = 1; i < pts.length - 1; i++) {
      const p0 = pts[i - 1], p = pts[i], p1 = pts[i + 1]
      const l0 = Math.hypot(p.x - p0.x, p.y - p0.y), l1 = Math.hypot(p1.x - p.x, p1.y - p.y)
      const rr = Math.min(r, l0 / 2, l1 / 2)
      d += `L${p.x - ((p.x - p0.x) / l0) * rr} ${p.y - ((p.y - p0.y) / l0) * rr}Q${p.x} ${p.y} ${p.x + ((p1.x - p.x) / l1) * rr} ${p.y + ((p1.y - p.y) / l1) * rr}`
    }
    const e = pts[pts.length - 1]
    return d + `L${e.x} ${e.y}`
  }
  // A rectangle at a port, from `near` to `far` the way out of its side, `across` wide: MOLDA's plug.
  function off (p, side, near, far, across) {
    const start = side === 'right' || side === 'bottom' ? near : -far
    return level(side)
      ? { x: p.x + start, y: p.y - across / 2, width: far - near, height: across }
      : { x: p.x - across / 2, y: p.y + start, width: across, height: far - near }
  }
  const setRect = (el, r) => { for (const k in r) el.setAttribute(k, r[k].toFixed ? r[k].toFixed(1) : r[k]) }

  // ---- The cables' elements, made once ----
  const MASTER = { from: CORE, fs: 'bottom', fa: 0.5, to: 'molda', ts: 'top', ta: 0.5, master: true }
  const wires = [...C.cables, MASTER].map(c => {
    const g = make('g', 'cable', svg)
    g.style.display = 'none'
    c.g = g
    c.jacket = make('path', 'jacket', g)
    c.shine = make('path', 'shine', g)
    c.saddle = make('g', 'saddle-g', g)
    make('rect', 'saddle', c.saddle); setRect(c.saddle.lastChild, { x: -14, y: -6, width: 28, height: 12, rx: 6 })
    make('circle', 'screw', c.saddle).setAttribute('cx', -9); c.saddle.lastChild.setAttribute('r', 2)
    make('circle', 'screw', c.saddle).setAttribute('cx', 9); c.saddle.lastChild.setAttribute('r', 2)
    c.p0 = make('rect', 'plug', g); c.p0.setAttribute('rx', 4)
    c.p1 = make('rect', 'plug', g); c.p1.setAttribute('rx', 4)
    c.band = make('rect', 'band', g); c.band.setAttribute('rx', 2)
    if (!c.check && !c.master) c.band.style.display = 'none'
    return c
  })

  // ---- One frame of the stage, for a scroll position ----
  function progress () {
    const mid = innerHeight / 2
    for (let i = 0; i < chaps.length; i++) {
      const r = chaps[i].getBoundingClientRect()
      if (mid < r.bottom || i === chaps.length - 1) return i + (mid - r.top) / r.height - 0.5
    }
    return 0
  }

  function frame () {
    queued = false
    if (!live) return
    const s = Math.max(0, progress())
    const cam = camera(s)
    world.style.transform = `translate(${cam.tx.toFixed(1)}px, ${cam.ty.toFixed(1)}px) scale(${cam.z.toFixed(4)})`
    const away = ss(END - 0.7, END - 0.45, s)
    world.style.setProperty('--pegs', (ss(0.3, 0.6, s) * (1 - away)).toFixed(3))

    // The pieces: folded behind the core, laid apart, folded again.
    const now = {}
    const tight = s > END / 2 ? 1 : 0
    C.order.concat(CORE, 'molda').forEach(id => {
      const p = pieces[id], L = C.lay[id]
      const i = C.order.indexOf(id)
      const t = id === CORE || id === 'molda' ? 1 : ss(0.15 + 0.025 * i, 0.6 + 0.025 * i, s) * (1 - ss(END - 0.55 + 0.02 * i, END - 0.15 + 0.02 * i, s))
      const f = fold(id, tight)
      const ax = L.x + p.w / 2, ay = L.y + p.h / 2
      const cx = lerp(f.cx, ax, t), cy = lerp(f.cy, ay, t)
      const r = lerp(f.r, 0, t), sc = lerp(f.s, 1, t)
      p.el.style.transform = `translate(${(cx - p.w / 2).toFixed(1)}px, ${(cy - p.h / 2).toFixed(1)}px) rotate(${r.toFixed(2)}deg) scale(${sc.toFixed(3)})`
      now[id] = { x: cx - p.w / 2, y: cy - p.h / 2, w: p.w, h: p.h }
    })
    pieces.molda.el.style.opacity = ss(END - 0.7, END - 0.4, s).toFixed(3)
    pieces.molda.el.style.visibility = s > END - 0.8 ? 'visible' : 'hidden'

    // What is lit is what the words in the middle of the window are about.
    const chap = clamp(Math.round(s), 0, END)
    set('chap', chap, c => {
      Object.keys(pieces).forEach(id => {
        const on = C.focus[c].includes(id)
        pieces[id].el.classList.toggle('lit', on && id !== CORE)
        pieces[id].el.classList.toggle('on', on || id === CORE)
      })
    })

    // The cables: each grows from its piece and plugs into the core.
    const checked = s >= C.checkAt ? 'passing' : 'unchecked'
    wires.forEach(c => {
      let grow
      if (c.master) grow = ss(END - 0.25, END, s)
      else grow = (c.at === 1 ? ss(0.62, 0.95, s) : ss(c.at - 0.42, c.at - 0.1, s)) * (1 - away)
      if (grow <= 0.001) { c.g.style.display = 'none'; return }
      c.g.style.display = ''
      const a = port(now[c.from], c.fs, c.fa), b = port(now[c.to], c.ts, c.ta)
      const pts = route(a, c.fs, b, c.ts)
      const d = pathOf(pts)
      c.jacket.setAttribute('d', d); c.shine.setAttribute('d', d)
      const len = c.jacket.getTotalLength()
      const state = c.check ? checked : 'passing'
      c.g.dataset.state = state
      if (grow >= 0.999) {
        c.jacket.style.strokeDasharray = state === 'unchecked' ? '6 6' : 'none'
        c.jacket.style.strokeDashoffset = '0'
        c.shine.style.strokeDasharray = 'none'
      } else {
        c.jacket.style.strokeDasharray = c.shine.style.strokeDasharray = `${len} ${len}`
        c.jacket.style.strokeDashoffset = c.shine.style.strokeDashoffset = `${len * (1 - grow)}`
      }
      setRect(c.p0, off(a, c.fs, -3, 9, 18))
      setRect(c.p1, off(b, c.ts, 0, 10, 22))
      setRect(c.band, off(b, c.ts, 3, 7, 14))
      const plugged = grow >= 0.985
      c.p1.style.opacity = plugged ? 1 : 0
      c.band.style.opacity = plugged ? 1 : 0
      // A saddle on its longest run, once it is in.
      let best = null, bl = 0
      for (let i = 1; i < pts.length; i++) { const l = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y); if (l > bl) { bl = l; best = i } }
      if (plugged && bl > 110) {
        const p0 = pts[best - 1], p1 = pts[best]
        const upright = Math.abs(p1.x - p0.x) < 1
        c.saddle.style.display = ''
        c.saddle.setAttribute('transform', `translate(${(p0.x + p1.x) / 2} ${(p0.y + p1.y) / 2}) rotate(${upright ? 0 : 90})`)
      } else c.saddle.style.display = 'none'
    })

    // The pieces' own states, as the words reach them.
    if (C.step) C.step(s, set, api)
  }

  const queue = () => { if (!queued) { queued = true; requestAnimationFrame(frame) } }

  function measure () {
    Object.values(pieces).forEach(p => { p.w = p.el.offsetWidth; p.h = p.el.offsetHeight })
    const w = stage.clientWidth, h = stage.clientHeight
    area = { x: 40, y: 76, w: Math.max(1, w - 64), h: Math.max(1, h - 76 - 44) }
  }

  // ---- Who is on screen. The core's life follows its own piece in every mode; outside the stage, a piece that comes
  // on screen is told, once each time, so that it can show what it does. ----
  let io = null
  function watch () {
    if (io || !('IntersectionObserver' in window)) { if (!io) { coreSeen = true; breathe() } return }
    io = new IntersectionObserver(es => es.forEach(e => {
      const id = e.target.dataset.piece
      if (id === CORE) { coreSeen = e.isIntersecting; breathe() }
      if (live) return
      e.target.classList.toggle('on', e.isIntersecting)
      if (!e.isIntersecting) api.stop(id)
      if (C.seen && id !== CORE) C.seen(id, e.isIntersecting, api)
    }), { rootMargin: '-8% 0px' })
    Object.values(pieces).forEach(p => io.observe(p.el))
  }
  function unwatch () { if (io) { io.disconnect(); io = null } stopAll(); coreSeen = false; breathe() }

  // ---- Modes ----
  function goLive () {
    if (live) return
    live = true
    root.classList.add('live')
    Object.values(pieces).forEach(p => world.appendChild(p.el))
    for (const k in shown) delete shown[k]
    measure()
    frame()
  }
  function leaveLive () {
    if (!live) return
    live = false
    root.classList.remove('live')
    Object.values(pieces).forEach(p => {
      p.parent.insertBefore(p.el, p.next)
      p.el.style.transform = p.el.style.opacity = p.el.style.visibility = ''
      p.el.classList.remove('lit', 'on')
    })
    wires.forEach(c => { c.g.style.display = 'none' })
    if (C.reset) C.reset(api)
  }
  function decide () {
    unwatch()
    if (reduce.matches) {
      leaveLive()
      motion = false
      root.classList.remove('motion')
      Object.values(pieces).forEach(p => p.el.classList.remove('on'))
      if (C.reset) C.reset(api)
      breathe()
      return
    }
    motion = true
    root.classList.add('motion')
    if (wideQ.matches) goLive(); else leaveLive()
    watch()
  }

  addEventListener('scroll', queue, { passive: true })
  addEventListener('resize', () => { if (live) { measure(); queue() } })
  document.addEventListener('visibilitychange', breathe)
  reduce.addEventListener('change', decide)
  wideQ.addEventListener('change', decide)
  decide()
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (live) { measure(); frame() } })
})()
