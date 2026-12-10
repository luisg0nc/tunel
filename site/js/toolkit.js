// tunel's pieces on the bench: where each lies, which cable plugs it in and when, what it shows as the words reach it,
// and the core's life, air moving through the tunnel's window. js/bench.js, the same on each toolkit's site, reads this.
// Nothing here is fetched and nothing is kept.
window.BENCH = (() => {
  'use strict'
  const VERDICT = 'Nearly settled. Cd 0.585 in 244 s.'

  function groundTo (api, g) {
    const seg = api.$('[data-ground]')
    seg.dataset.ground = g
    api.$$('span', seg).forEach((el, i) => el.classList.toggle('on', i === g))
    api.el('tunnel').classList.toggle('free', g === 0)
    api.el('tunnel').classList.toggle('moving', g === 2)
  }
  function yawTo (api, y) {
    api.$('.needle').style.setProperty('--yaw', `${y}deg`)
    api.$('[data-yaw]').textContent = `${y}°`
  }
  function viewTo (api, v) {
    const el = api.el('views')
    el.classList.remove('views-0', 'views-1', 'views-2'); el.classList.add(`views-${v}`)
    api.$$('[data-view] span', el).forEach((sp, i) => sp.classList.toggle('on', i === v))
  }
  function solveTo (api, n) {
    api.$('[data-verdict]').textContent = n ? `Solving: iteration ${n} of 500` : VERDICT
    api.el('tunnel').classList.toggle('busy', !!n)
  }
  const checkTo = (api, st, why) => {
    api.$('.entry').dataset.state = st
    api.$('[data-unchecked]').textContent = why ? 'Not checked: the solve has not settled' : 'Not checked yet'
  }

  // The air: puffs that ride the window's streamlines, faster where the lines crowd together over the roof, as air does.
  // It is drawn, not solved: the lines are a sketch, and the speed is read from how close they lie.
  function alive (core) {
    const win = core.querySelector('.window')
    const paths = [...win.querySelectorAll('.lines path:not(.under)')]
    const lines = paths.map(p => {
      const pts = p.getAttribute('d').match(/-?\d+(\.\d+)?/g).map(Number)
      const ys = []
      for (let i = 1; i < pts.length; i += 2) ys.push(pts[i])
      return { x0: pts[0], step: pts[2] - pts[0], ys }
    })
    const yAt = (l, x) => { const f = (x - l.x0) / l.step, i = Math.max(0, Math.min(l.ys.length - 2, Math.floor(f))), t = Math.min(1, Math.max(0, f - i)); return l.ys[i] + (l.ys[i + 1] - l.ys[i]) * t }
    // The speed at x on line k: how far apart it and its neighbour lie upstream, over how far apart they lie at x.
    const speedAt = (k, x) => {
      const j = k + 1 < lines.length ? k + 1 : k - 1
      const gap = Math.abs(yAt(lines[k], x) - yAt(lines[j], x))
      const far = Math.abs(lines[k].ys[0] - lines[j].ys[0])
      return Math.min(2.2, Math.max(0.55, far / Math.max(1, gap)))
    }
    const SVG = 'http://www.w3.org/2000/svg'
    const g = document.createElementNS(SVG, 'g')
    g.setAttribute('class', 'puffs')
    win.querySelector('.car').before(g)
    const puffs = []
    lines.forEach((l, k) => {
      for (let n = 0; n < 5; n++) {
        const c = document.createElementNS(SVG, 'circle')
        c.setAttribute('r', '2')
        g.appendChild(c)
        puffs.push({ k, x: -8 + (416 / 5) * (n + ((k * 0.37) % 1)), c })
      }
    })
    let raf = 0, last = 0
    function tick (now) {
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 0
      last = now
      for (const p of puffs) {
        p.x += 120 * speedAt(p.k, p.x) * dt
        if (p.x > 410) p.x -= 418
        const edge = Math.min(1, (p.x + 8) / 30, (410 - p.x) / 30)
        p.c.setAttribute('cx', p.x.toFixed(1))
        p.c.setAttribute('cy', yAt(lines[p.k], p.x).toFixed(1))
        p.c.setAttribute('opacity', Math.max(0, edge).toFixed(2))
      }
      raf = requestAnimationFrame(tick)
    }
    return {
      start () { g.style.display = ''; last = 0; raf = requestAnimationFrame(tick) },
      stop () { cancelAnimationFrame(raf); g.style.display = 'none' }
    }
  }

  return {
    core: 'tunnel',
    board: [1180, 1040],
    // Where each piece lies when it is apart (x, y: its top left), and where it hangs folded behind the tunnel (cx, cy:
    // its centre, r: its turn, s: its scale).
    lay: {
      tunnel: { x: 330, y: 330, cx: 550, cy: 465, r: 0, s: 1 },
      part: { x: 30, y: 40, cx: 480, cy: 440, r: -6, s: 0.82 },
      wind: { x: 30, y: 300, cx: 470, cy: 500, r: 4, s: 0.82 },
      mesh: { x: 30, y: 620, cx: 500, cy: 480, r: -3, s: 0.82 },
      views: { x: 415, y: 20, cx: 560, cy: 430, r: 2, s: 0.82 },
      ground: { x: 415, y: 700, cx: 590, cy: 520, r: -2, s: 0.82 },
      forces: { x: 880, y: 40, cx: 630, cy: 440, r: 5, s: 0.82 },
      through: { x: 870, y: 300, cx: 620, cy: 500, r: -3, s: 0.82 },
      check: { x: 870, y: 600, cx: 640, cy: 520, r: 4, s: 0.82 },
      compare: { x: 880, y: 790, cx: 560, cy: 515, r: -4, s: 0.82 },
      molda: { x: 420, y: 920, cx: 550, cy: 965, r: 0, s: 1 }
    },
    order: ['part', 'wind', 'ground', 'forces', 'views', 'through', 'check', 'compare', 'mesh'],
    // Each cable runs from a piece into the tunnel, and is plugged in as the words of chapter `at` come by.
    cables: [
      { from: 'part', fs: 'right', fa: 0.5, to: 'tunnel', ts: 'left', ta: 0.24, at: 1 },
      { from: 'wind', fs: 'right', fa: 0.42, to: 'tunnel', ts: 'left', ta: 0.52, at: 2 },
      { from: 'ground', fs: 'top', fa: 0.5, to: 'tunnel', ts: 'bottom', ta: 0.5, at: 2 },
      { from: 'forces', fs: 'left', fa: 0.5, to: 'tunnel', ts: 'right', ta: 0.24, at: 3 },
      { from: 'views', fs: 'bottom', fa: 0.5, to: 'tunnel', ts: 'top', ta: 0.5, at: 4 },
      { from: 'through', fs: 'left', fa: 0.5, to: 'tunnel', ts: 'right', ta: 0.52, at: 5 },
      { from: 'check', fs: 'left', fa: 0.5, to: 'tunnel', ts: 'right', ta: 0.8, at: 6, check: true },
      { from: 'compare', fs: 'left', fa: 0.5, to: 'tunnel', ts: 'bottom', ta: 0.86, at: 7 },
      { from: 'mesh', fs: 'right', fa: 0.3, to: 'tunnel', ts: 'left', ta: 0.8, at: 8 }
    ],
    focus: [['tunnel'], ['tunnel', 'part'], ['wind', 'ground'], ['forces'], ['views'], ['through'], ['check'], ['compare'], ['mesh'], ['molda', 'tunnel']],
    checkAt: 6.05,
    alive,

    // On the stage: the pieces' states follow the scroll.
    step (s, set, api) {
      set('ground', s < 1.75 ? 2 : s < 1.95 ? 0 : s < 2.15 ? 1 : 2, g => groundTo(api, g))
      set('yaw', Math.round(10 * api.ss(2.0, 2.2, s) * (1 - api.ss(2.32, 2.48, s))), y => yawTo(api, y))
      set('view', s < 3.95 ? 0 : s < 4.2 ? 1 : s < 4.55 ? 2 : 0, v => viewTo(api, v))
      // In the chapter on checks the study is solved again: while it runs the check waits, and says why.
      const solving = s >= 5.55 && s < 6.05
      set('solve', solving ? Math.round(api.lerp(140, 500, api.ss(5.55, 6.05, s)) / 10) * 10 : 0, n => solveTo(api, n))
      set('check', `${s >= 6.05 ? 'passing' : 'unchecked'} ${s >= 5.55}`, () => checkTo(api, s >= 6.05 ? 'passing' : 'unchecked', s >= 5.55))
      set('mesh', s > 7.9 && s < 8.5 ? 1 : 0, m => {
        api.$('.knob-mark').style.transform = `rotate(${m ? 0 : -50}deg)`
        api.$('[data-mesh-says]').textContent = m ? 'Normal, for the shape you keep' : 'Set to quick'
      })
    },
    // Still, as the page is written.
    reset (api) {
      groundTo(api, 2); yawTo(api, 0); viewTo(api, 0); solveTo(api, 0); checkTo(api, 'passing', true)
      api.$('.knob-mark').style.transform = 'rotate(-50deg)'
      api.$('[data-mesh-says]').textContent = 'Set to quick'
    },
    // On a phone: a piece that comes on screen shows what it does, and is put back when it goes.
    seen (id, on, api) {
      if (!on) return this.reset(api)
      if (id === 'wind') api.play(id, [[700, () => yawTo(api, 10)], [1600, () => yawTo(api, 0)], [1600, () => {}]])
      if (id === 'ground') api.play(id, [[900, () => groundTo(api, 0)], [1300, () => groundTo(api, 1)], [1300, () => groundTo(api, 2)], [2000, () => {}]])
      if (id === 'views') api.play(id, [[1600, () => viewTo(api, 1)], [1600, () => viewTo(api, 2)], [1800, () => viewTo(api, 0)]])
      if (id === 'check') api.play(id, [[10, () => checkTo(api, 'unchecked', true)], [1800, () => checkTo(api, 'passing', true)], [3000, () => {}]])
    }
  }
})()
