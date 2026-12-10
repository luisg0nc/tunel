// Stands in for tunel's engine in tests: `python -m tunel_kernel <op> [args]`, one process for each op, one JSON object
// to a line on stdout (the run protocol, protocol 1, of engine/README.md). It needs neither gmsh nor OpenFOAM.
//
//   ping       who the engine is
//   versions   gmsh's version and the solver it found
//   solve --job <file> --out <dir>
//              stage lines `surface`, `mesh`, `start`, `solve` (at 0.6) and `read`, then the end line. It writes
//              flow.glb, flow.refs.json, friction.glb, lines.glb, probe.bin, air.bin, result.json and run.log into `out`, and a case in the job's `work_dir`, which it
//              removes once the solve is read (one that fails leaves it, as a run that is cut short does). Nothing else.
//
// What a solve answers is no flow at all, but rules a test can work out by hand. With n items, q = 0.5 x density x
// speed squared, A = the job's reference area, or 10 000 mm2 (a 100 mm cube's face) to each item:
//   each item's drag = q x 0.01 x 1.05 (so cd of 1.05 on its own cube); the total is n times that;
//   lift and side are 0; cd = total drag / (q x A); the force acts along `direction`, at [50 + 150 i, 50, 50] mm.
//
// Switches:
//   FAKE_TUNEL_LOG=<file>      each run adds one line: {"argv": [...], "pid": n}, with "job" for a solve
//   FAKE_TUNEL_DELAY_MS=<ms>   how long a solve takes, in its `solve` stage
//   FAKE_TUNEL_FAIL=surface_open|overlap|apart|mesh|diverged|timeout|no_solver|mach|crash|cancelled   a solve ends in that failure
//   FAKE_TUNEL_NULLS=1         a result with no wall layers: `mesh.layers_share` and `mesh.yplus` are null
//   FAKE_TUNEL_HANG=solve      a solve never leaves its `solve` stage, until its process is ended or its input closes
//   FAKE_TUNEL_VERSIONS=no-gmsh|no-solver|foundation|old|no-mpi   what `versions` finds
//   FAKE_TUNEL_SLICE=1         a result of slice 1: none of the air's files and none of its keys in `result.json`
//   FAKE_TUNEL_FRICTION_MAX=<pa>   what `friction.max_pa` says (3.2 by default)
//   FAKE_TUNEL_SPEED_MAX=<m/s>     what `air.speed_max_ms` says (1.5 x the wind by default), and a through result's `speed_max_ms`
//   FAKE_TUNEL_LINE_COLOURS=0|bad  `lines` with no `top_ms` and `ramp`, as an engine before 0.2.1 wrote it, or with a ramp
//                              no legend can have; by default both, by the engine's rule (`lineColoursOf`)
//   FAKE_TUNEL_NOFILE=<name>   a file of `out` that is left out though the result says it is there (`friction.glb`, ...)
//   FAKE_TUNEL_SETTLED=settled|nearly|not settled   how a solve says it settled (settled by default)
//   FAKE_TUNEL_REYNOLDS=<n>    a through result's Reynolds number (the inlet speed over 0.3 m per 1.5e-5, 20000 at 6 m/s, by default)
//   FAKE_TUNEL_BACK=<name>:<share>   a through result's back_share at that opening
//
// A job of type `through` is answered by rules too. Each inlet's flow is its speed times its area, or its flow, or 10 l/s
// where it gives a pressure; what comes in is shared equally among the outlets that give a pressure, the flow of an outlet
// that gives one being what it gives. An inlet's static pressure is 60 Pa less its dynamic pressure where it gives a
// total one; an outlet's is what it gives, or 0. drop_pa = the inlets' flow-weighted total pressure less the outlets'.
// The result has the same eight files, the skin's colours standing for pressure in pascals. A through job of several
// parts (1 to 4 items) is joined: its skin is one node, the first item's, and its result says `meets` for each item and
// the next: 100 mm2, all the inlets' flow from the first into the second, 30 Pa static and 35 Pa total.

import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { airBin, airOf, frictionOf, probeBin } from './air.mjs'
import { RAMP, lineVertices, lines, refsOf, skin } from './glb.mjs'

const env = process.env
const argv = process.argv.slice(2)

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`)
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const option = (name) => argv[argv.indexOf(name) + 1]

const GMSH = '4.15.2'
const SOLVER = { found: true, flavour: 'esi', version: 'v2606', api: 2606, dir: '/opt/openfoam2606', mpi: true, usable: true, why: null }
const SOLVERS = {
  'no-solver': { found: false },
  foundation: { ...SOLVER, flavour: 'foundation', version: '13', api: 0, usable: false, why: "The Foundation's OpenFOAM is not run yet." },
  old: { ...SOLVER, version: 'v2312', api: 2312, usable: false, why: 'ESI v2312 is too old: v2406 or newer is needed.' },
  'no-mpi': { ...SOLVER, mpi: false, usable: false, why: 'mpirun was not found.' }
}

/** The stand-in's flow lines: straight, along x. */
const LINES = { count: 6, steps: 12 }

const CELLS = { quick: 512_340, normal: 3_000_000, fine: 10_000_000 }
const MOVED = { settled: 0.004, nearly: 0.03, 'not settled': 0.08 }

/** The end line of each failure `FAKE_TUNEL_FAIL` asks for. */
const FAILURES = {
  surface_open: (job) => ({ code: 'surface_open', at: 'surface', message: `The surface of ${job.items[0].id} is not closed.` }),
  overlap: (job) => ({ code: 'overlap', at: 'surface', message: `${job.items[0].id} and ${job.items.at(-1).id} overlap.` }),
  apart: (job) => ({
    code: 'apart',
    at: 'surface',
    message: `${job.items[0].id} and ${job.items.at(-1).id} do not touch: their air is 3 mm apart. Move one in the Assembly so that the two meet at a face.`
  }),
  no_solver: () => ({ code: 'no_solver', at: 'surface', message: 'No OpenFOAM was found.' }),
  openings: () => ({ code: 'openings', at: 'surface', message: 'The inlet "in" names a face that is not on the body.' }),
  inside: () => ({ code: 'inside', at: 'mesh', message: 'No point inside the air was found.' }),
  mach: (job) => ({ code: 'mach', at: 'surface', message: `${job.wind?.speed_ms} m/s is over Mach 0.3: tunel does not model compressible flow.` }),
  mesh: () => ({ code: 'mesh', at: 'mesh', message: 'The point the air starts from is inside a part, or a surface is open.' }),
  diverged: () => ({ code: 'diverged', at: 'solve', message: 'The solver diverged: Floating point exception' }),
  timeout: () => ({ code: 'timeout', at: 'solve', message: 'The solve did not finish in 235 minutes.' }),
  cancelled: () => ({ code: 'cancelled', at: 'solve', message: 'The solve was cancelled.' }),
  crash: () => ({ code: 'crash', at: 'solve', message: 'FOAM FATAL ERROR: cannot open file' })
}

function resultOf(job) {
  const items = job.items.map(({ id }) => id)
  const rho = job.air.density
  const speed = job.wind.speed_ms
  const q = 0.5 * rho * speed * speed
  const measured = job.reference.area_mm2 === null
  const area = measured ? 10_000 * items.length : job.reference.area_mm2
  const [dx, dy, dz] = job.wind.direction
  const forces = (drag, centre) => ({
    drag_n: drag,
    lift_n: 0,
    side_n: 0,
    cd: drag / (q * area * 1e-6),
    cl: 0,
    cs: 0,
    force_n: [drag * dx, drag * dy, drag * dz],
    moment_nm: [0, 0, 0],
    centre_mm: centre
  })
  const one = q * 0.01 * 1.05
  const centres = items.map((_, i) => [50 + 150 * i, 50, 50])
  const mean = centres[0].map((_, k) => centres.reduce((sum, c) => sum + c[k], 0) / centres.length)
  const settled = env.FAKE_TUNEL_SETTLED ?? 'settled'
  return {
    protocol: 1,
    type: 'outside',
    settled,
    residuals: { p: 8e-5, U: 3e-5, k: 2e-5, omega: 1e-5 },
    drag_moved: MOVED[settled] ?? MOVED['not settled'],
    iterations: 412,
    mesh: { name: job.mesh, cells: CELLS[job.mesh], ...(env.FAKE_TUNEL_NULLS ? { layers_share: null, yplus: null } : { layers_share: 0.82, yplus: { min: 4, mean: 48, max: 190 } }) },
    wind: { speed_ms: speed, direction: job.wind.direction },
    up: job.up,
    ground: job.ground ? { offset_mm: job.ground.offset_mm ?? 0, moving: job.ground.moving } : null,
    reference: { area_mm2: area, length_mm: job.reference.length_mm ?? 100, measured },
    forces: {
      total: forces(one * items.length, mean),
      items: Object.fromEntries(items.map((id, i) => [id, forces(one, centres[i])]))
    },
    pressure: { cp_min: -1.2, cp_max: 1 },
    ...(env.FAKE_TUNEL_SLICE === '1' ? {} : { friction: frictionOf(env.FAKE_TUNEL_FRICTION_MAX), air: airOf(speed, env.FAKE_TUNEL_SPEED_MAX), lines: linesOf(airOf(speed, env.FAKE_TUNEL_SPEED_MAX).speed_max_ms, speed) }),
    ramp: RAMP,
    seconds: { surface: 1, mesh: 1, solve: 1 },
    versions: { solver: SOLVER.version, gmsh: GMSH }
  }
}

const sum = (list) => list.reduce((total, one) => total + one, 0)
const round = (n) => Math.round(n * 1e6) / 1e6

/**
 * What the engine's `glb.line_colours` answers: round a thing in the wind the speed against the wind's, which has a grey
 * stop of its own, up to 1.25 to 2 times it; through a part (no wind) from 0 to the fastest air.
 */
function lineColoursOf(speedMax, wind) {
  if (wind === null) {
    const ramp = ['#2a4c9c', '#2f8db8', '#3aa98a', '#e2b42c', '#d6452a']
    return { top_ms: round(speedMax), ramp: ramp.map((colour, i) => ({ at: i / (ramp.length - 1), colour })) }
  }
  const top = Math.min(Math.max(speedMax, 1.25 * wind), 2 * wind)
  const at = wind / top
  const stops = [['#1f4fa3', 0], ['#3d7cc9', 0.5 * at], ['#7f898f', at], ['#ec8f4e', at + 0.5 * (1 - at)], ['#c8321e', 1]]
  return { top_ms: round(top), ramp: stops.map(([colour, place]) => ({ at: round(place), colour })) }
}

/** A result's `lines`, with their colours unless `FAKE_TUNEL_LINE_COLOURS` says otherwise. */
function linesOf(speedMax, wind) {
  const counted = { count: LINES.count, points: lineVertices(LINES) }
  if (env.FAKE_TUNEL_LINE_COLOURS === '0') return counted
  const coloured = lineColoursOf(speedMax, wind)
  if (env.FAKE_TUNEL_LINE_COLOURS === 'bad') coloured.ramp = [{ at: 0, colour: 'blue' }]
  return { ...counted, ...coloured }
}

/** The through result: the flows, the pressures and the drop by the rules above. */
function throughResultOf(job) {
  const rho = job.air.density
  const area = (opening) => sum(opening.faces.map((face) => face.area))
  const inlets = job.openings.filter((one) => one.kind === 'inlet')
  const outlets = job.openings.filter((one) => one.kind === 'outlet')
  const flowOf = (one) => (one.speed_ms !== null ? one.speed_ms * area(one) * 1e-6 : one.flow_m3s !== null ? one.flow_m3s : 0.01)
  const into = sum(inlets.map(flowOf))
  const fixed = outlets.filter((one) => one.flow_m3s !== null)
  const free = outlets.filter((one) => one.flow_m3s === null)
  const rest = Math.max(into - sum(fixed.map((one) => one.flow_m3s)), 0)
  const back = Object.fromEntries((env.FAKE_TUNEL_BACK ?? '').split(',').filter(Boolean).map((one) => one.split(':')).map(([name, share]) => [name, Number(share)]))
  const made = job.openings.map((one) => {
    const flow = one.kind === 'inlet' ? flowOf(one) : one.flow_m3s !== null ? one.flow_m3s : rest / free.length
    const speed = flow / (area(one) * 1e-6)
    const dynamic = 0.5 * rho * speed * speed
    const pressure = one.kind === 'inlet' ? (one.pressure_pa !== null ? one.pressure_pa - dynamic : 60 - dynamic) : (one.pressure_pa ?? 0)
    return { name: one.name, kind: one.kind, area_mm2: round(area(one)), flow_m3s: round(flow), speed_ms: round(speed), pressure_pa: round(pressure), total_pa: round(pressure + dynamic), back_share: back[one.name] ?? 0 }
  })
  const weighted = (kind) => {
    const list = made.filter((one) => one.kind === kind)
    return sum(list.map((one) => one.total_pa * one.flow_m3s)) / sum(list.map((one) => one.flow_m3s))
  }
  const outFlow = sum(made.filter((one) => one.kind === 'outlet').map((one) => one.flow_m3s))
  const top = Math.max(...made.map((one) => one.total_pa))
  const fastest = Math.max(...made.map((one) => one.speed_ms))
  const settled = env.FAKE_TUNEL_SETTLED ?? 'settled'
  return {
    protocol: 1,
    type: 'through',
    settled,
    residuals: { p: 8e-5, U: 3e-5, k: 2e-5, omega: 1e-5 },
    drop_moved: MOVED[settled] ?? MOVED['not settled'],
    iterations: 412,
    mesh: { name: job.mesh, cells: CELLS[job.mesh], ...(env.FAKE_TUNEL_NULLS ? { layers_share: null, yplus: null } : { layers_share: 0.74, yplus: { min: 3, mean: 31, max: 120 } }) },
    air: { ...airOf(fastest, env.FAKE_TUNEL_SPEED_MAX), cp_min: -12, cp_max: round(top), p_unit: 'Pa' },
    lines: linesOf(airOf(fastest, env.FAKE_TUNEL_SPEED_MAX).speed_max_ms, null),
    friction: frictionOf(env.FAKE_TUNEL_FRICTION_MAX),
    openings: made,
    drop_pa: round(weighted('inlet') - weighted('outlet')),
    split: Object.fromEntries(made.filter((one) => one.kind === 'outlet').map((one) => [one.name, round(one.flow_m3s / outFlow)])),
    pressure: { min_pa: -12, max_pa: round(top) },
    speed_max_ms: env.FAKE_TUNEL_SPEED_MAX ? Number(env.FAKE_TUNEL_SPEED_MAX) : round(fastest * 1.9),
    reynolds: env.FAKE_TUNEL_REYNOLDS ? Number(env.FAKE_TUNEL_REYNOLDS) : Math.round((fastest * 0.3) / job.air.viscosity),
    ramp: RAMP,
    seconds: { surface: 1, mesh: 1, solve: 1 },
    versions: { solver: SOLVER.version, gmsh: GMSH },
    ...(job.items.length > 1
      ? { meets: job.items.slice(1).map((b, i) => ({ a: job.items[i].id, b: b.id, area_mm2: 100, flow_m3s: round(into), pressure_pa: 30, total_pa: 35 })) }
      : {})
  }
}

async function solve(job, out) {
  const stage = (name, line, fraction) => send({ event: 'stage', stage: name, line, fraction })
  const asked = env.FAKE_TUNEL_FAIL
  const fail = () => {
    send({ ok: false, ...FAILURES[asked](job) })
    process.exitCode = 1
  }
  // The job is held to the protocol: a thing's way that is no unit vector is the engine's `job` refusal.
  const through = job.type === 'through'
  const ahead = job.wind?.ahead
  const parts = job.items?.length ?? 0
  if (through ? !Array.isArray(job.openings) || job.openings.length < 2 || parts < 1 || parts > 4 : !Array.isArray(ahead) || ahead.length !== 3 || Math.abs(Math.hypot(...ahead) - 1) > 1e-6) {
    send({ ok: false, code: 'job', at: 'job', message: through ? 'A through job has 1 to 4 items and its openings.' : 'wind.ahead must be a unit vector.' })
    process.exitCode = 1
    return
  }
  if (typeof job.work_dir !== 'string' || job.work_dir === '') {
    send({ ok: false, code: 'job', at: 'job', message: 'work_dir must be a folder.' })
    process.exitCode = 1
    return
  }
  // Its case, as the real one has: in `work_dir`, never in `out`, and gone once the run is over. A run that is cut short
  // leaves it, for the toolkit to clear at its next start.
  const made = join(job.work_dir, `case-${process.pid}`)
  mkdirSync(made, { recursive: true })
  writeFileSync(join(made, 'controlDict'), 'stand-in\n')
  stage('surface', 'Reading the surfaces', 0.05)
  if (asked && FAILURES[asked] && ['surface_open', 'overlap', 'apart', 'no_solver', 'mach'].includes(asked)) return fail()
  stage('mesh', 'Meshing', 0.3)
  if (asked === 'mesh') return fail()
  stage('start', 'Starting from potential flow', 0.35)
  const result = through ? throughResultOf(job) : resultOf(job)
  stage('solve', `Solving: iteration 120 of 500, ${through ? `pressure drop ${Math.round(result.drop_pa)} Pa` : `drag ${Math.round(result.forces.total.drag_n)} N`}`, 0.6)
  if (env.FAKE_TUNEL_DELAY_MS) await sleep(Number(env.FAKE_TUNEL_DELAY_MS))
  if (env.FAKE_TUNEL_HANG === 'solve') await new Promise(() => setInterval(() => {}, 60_000))
  if (asked) return fail()
  stage('read', 'Reading the results', 1)
  rmSync(made, { recursive: true, force: true })
  // The air through several parts is one body, the first item's.
  const ids = through ? [job.items[0].id] : job.items.map(({ id }) => id)
  writeFileSync(join(out, 'flow.glb'), skin(ids))
  if (env.FAKE_TUNEL_SLICE !== '1') {
    const files = {
      'friction.glb': () => skin(ids, { by: 'shear' }),
      'lines.glb': () => lines(ids, { ...LINES, speedMax: result.air.speed_max_ms }),
      'probe.bin': () => (through ? probeBin(ids.length, 1, job.air.density, result.pressure && { min: result.pressure.min_pa, max: result.pressure.max_pa }) : probeBin(ids.length, job.wind.speed_ms, job.air.density)),
      'air.bin': () => (through ? airBin(result.speed_max_ms / 1.5, ids.length, { min: result.air.cp_min, max: result.air.cp_max }) : airBin(job.wind.speed_ms, ids.length))
    }
    for (const [name, make] of Object.entries(files)) if (env.FAKE_TUNEL_NOFILE !== name) writeFileSync(join(out, name), make())
  }
  writeFileSync(join(out, 'flow.refs.json'), `${JSON.stringify(refsOf(ids))}\n`)
  writeFileSync(join(out, 'run.log'), 'Time = 412\nEnd\n')
  writeFileSync(join(out, 'result.json'), `${JSON.stringify(result)}\n`)
  send({ ok: true, result })
}

async function run() {
  const [op] = argv
  const job = op === 'solve' ? JSON.parse(readFileSync(option('--job'), 'utf8')) : undefined
  if (env.FAKE_TUNEL_LOG) appendFileSync(env.FAKE_TUNEL_LOG, `${JSON.stringify({ argv, pid: process.pid, ...(job ? { job } : {}) })}\n`)
  if (op === 'ping') return send({ ok: true, engine: 'tunel_kernel', version: '1.0.0', protocol: 1 })
  if (op === 'versions') {
    const which = env.FAKE_TUNEL_VERSIONS
    return send({
      ok: true,
      engine: 'tunel_kernel',
      version: '1.0.0',
      protocol: 1,
      gmsh: which === 'no-gmsh' ? null : GMSH,
      solver: SOLVERS[which] ?? SOLVER
    })
  }
  if (op === 'solve') return solve(job, option('--out'))
  throw new Error(`unknown op ${op}`)
}

// Its input closes when whoever started it has gone: it goes too.
process.stdin.on('end', () => process.exit(1))
process.stdin.resume()
try {
  await run()
} catch (e) {
  process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`)
  process.exitCode = 1
}
process.stdin.destroy()
