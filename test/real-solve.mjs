// A check by hand against the real engine, which no test and no CI job runs: a 100 mm cube in the wind and a straight
// duct of air are meshed by gmsh and OpenFOAM and solved through tunel's own `main/engine.ts`, and what the engine
// answers and writes is held to what is known of them. It needs gmsh (from the engine's environment) and a real
// install of ESI's OpenFOAM, v2406 or newer, which the engine finds itself or by `TUNEL_OPENFOAM`.
//
// The environment is made first, in the checkout, with uv's cache under the system's temporary folder. From the
// toolkit's folder:
//
//   export UV_CACHE_DIR=<a folder under the temporary folder>
//   export UV_PROJECT_ENVIRONMENT="$PWD/engine/.venv"
//   uv sync --frozen --directory engine
//   node test/real-solve.mjs [--threads <n>] [--only cube|ground|duct] [--keep <dir>]
//
// It gives itself a folder under the temporary folder, with a home for the engine (its XDG folders) and a work folder
// (where each case is made), and removes it at the end. With `--keep <dir>` each run's out folder is made in `<dir>`
// and nothing is removed: the folder's path is said. The exit code is 0 only if every hold passed.
//
// The helpers above `main` are pure, and `main/realSolve.test.ts` holds them to the engine's fixtures.

import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { availableParallelism, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build as bundle } from 'esbuild'

export const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
export const AIR = { density: 1.225, viscosity: 1.5e-5 }
/** The cube's side, and the wind it is held in. */
export const CUBE_MM = 100
export const CUBE_SPEED_MS = 20
/** The duct's air: its length along x, then its section, in mm, from the origin; and the speed let in. */
export const DUCT_MM = [300, 40, 40]
export const DUCT_SPEED_MS = 5
/** The seconds the engine has for one solve. */
export const RUN_S = 3600
/** The files each solve has to leave in its out folder (and `flow.refs.json` and `run.log` beside them). */
export const OUT_FILES = ['flow.glb', 'friction.glb', 'lines.glb', 'probe.bin', 'air.bin', 'result.json']

/** gmsh's own words for a box from the origin: a body the OpenCASCADE kernel saves as `<name>.step`. */
export const boxGeo = ([dx, dy, dz], name) => `SetFactory("OpenCASCADE");\nBox(1) = {0, 0, 0, ${dx}, ${dy}, ${dz}};\nSave "${name}.step";\n`

/** The job of the cube in the wind, as `job.outside.json` has it. The wind comes along -x at a thing that travels along +x. */
export function cubeJob({ step, threads, work_dir, ground = false, run_s = RUN_S }) {
  return {
    protocol: 1,
    type: 'outside',
    items: [{ id: 'cube', step, matrix: [...IDENTITY] }],
    wind: { speed_ms: CUBE_SPEED_MS, direction: [-1, 0, 0], ahead: [1, 0, 0] },
    up: [0, 0, 1],
    ground: ground ? { offset_mm: null, moving: true } : null,
    air: { ...AIR },
    mesh: 'quick',
    reference: { area_mm2: null, length_mm: null },
    threads,
    run_s,
    solver_dir: null,
    work_dir
  }
}

/**
 * The two end faces of a box from the origin that is `size` long along x, worked out as torno answers a plane: its
 * area (mm2), its centre (mm) and its outward unit normal. The first is the inlet's, at x = 0.
 */
export function ductFaces([length, width, height], item = 'duct') {
  const area = width * height
  const middle = [width / 2, height / 2]
  return {
    inlet: { ref: `${item}/air/F1`, area, centre: [0, ...middle], normal: [-1, 0, 0] },
    outlet: { ref: `${item}/air/F2`, area, centre: [length, ...middle], normal: [1, 0, 0] }
  }
}

/** The through job of the duct, as `job.through.json` has it: a speed in at one end and a pressure of 0 out of the other. */
export function ductJob({ step, threads, work_dir, speed = DUCT_SPEED_MS, size = DUCT_MM, run_s = RUN_S }) {
  const { inlet, outlet } = ductFaces(size)
  return {
    protocol: 1,
    type: 'through',
    items: [{ id: 'duct', step, matrix: [...IDENTITY] }],
    openings: [
      { name: 'in', kind: 'inlet', speed_ms: speed, flow_m3s: null, pressure_pa: null, faces: [inlet] },
      { name: 'out', kind: 'outlet', speed_ms: null, flow_m3s: null, pressure_pa: 0, faces: [outlet] }
    ],
    air: { ...AIR },
    mesh: 'quick',
    threads,
    run_s,
    solver_dir: null,
    work_dir
  }
}

/**
 * What the Darcy-Weisbach law says the air loses in a straight duct of a section `size[1]` by `size[2]` mm and `size[0]`
 * long, in Pa. The friction factor is Blasius's, for a smooth wall (4000 < Re < 100000):
 *
 *   D_h = 4 A / P,  Re = U D_h / nu,  f = 0.3164 / Re^0.25,  drop = f (L / D_h) density U^2 / 2
 *
 * With the duct's section the same all along, the total pressure lost is the static pressure lost. The engine's air
 * comes in at one speed all over the face and the duct is short for the flow to develop (20 D_h or more), so the
 * engine's number is expected a little above this one.
 */
export function darcyDrop({ speed = DUCT_SPEED_MS, size = DUCT_MM, density = AIR.density, viscosity = AIR.viscosity } = {}) {
  const [length, width, height] = size
  const hydraulic_m = (4 * width * height) / (2 * (width + height)) / 1000
  const reynolds = (speed * hydraulic_m) / viscosity
  const friction = 0.3164 / reynolds ** 0.25
  const drop_pa = friction * (length / 1000 / hydraulic_m) * ((density * speed ** 2) / 2)
  return { hydraulic_mm: hydraulic_m * 1000, reynolds, friction, drop_pa, formula: 'drop = f (L / D_h) density U^2 / 2, f = 0.3164 / Re^0.25 (Blasius, smooth), D_h = 4 A / P, Re = U D_h / nu' }
}

/** The threads a computer is given by default: its cores less 2, at most 16. */
export const defaultThreads = (cores) => Math.min(16, Math.max(1, cores - 2))

export const STAGES = ['cube', 'ground', 'duct']
export const USAGE = 'usage: node test/real-solve.mjs [--threads <n>] [--only cube|ground|duct] [--keep <dir>] [--image <image@digest> [--shm <size>]]'

/** The options of a command line; throws an Error that says what is wrong. */
export function parseArgs(argv, cores = availableParallelism()) {
  const options = { threads: defaultThreads(cores), only: null, keep: null, image: null, shm: null }
  for (let at = 0; at < argv.length; at++) {
    const name = argv[at]
    const value = () => {
      const next = argv[++at]
      if (next === undefined || next.startsWith('--')) throw new Error(`${name} needs a value. ${USAGE}`)
      return next
    }
    if (name === '--threads') {
      const text = value()
      if (!/^[1-9]\d*$/.test(text)) throw new Error(`--threads takes a whole number of 1 or more, not "${text}".`)
      options.threads = Number(text)
    } else if (name === '--only') {
      const text = value()
      if (!STAGES.includes(text)) throw new Error(`--only takes one of ${STAGES.join(', ')}, not "${text}".`)
      options.only = text
    } else if (name === '--keep') options.keep = resolve(value())
    else if (name === '--image') options.image = value()
    else if (name === '--shm') {
      const text = value()
      if (!/^[1-9]\d*[kmg]$/.test(text)) throw new Error(`--shm takes a size such as 512m or 1g, not "${text}".`)
      options.shm = text
    } else throw new Error(`Unknown argument ${name}. ${USAGE}`)
  }
  if (options.shm !== null && options.image === null) throw new Error(`--shm is for a run with --image. ${USAGE}`)
  return options
}

const seconds = (s) => (s < 90 ? `${s.toFixed(1)} s` : `${(s / 60).toFixed(1)} min`)
const percent = (n) => `${(n * 100).toFixed(2)} %`

/** The Python of the image's environment, where MOLDA's guide says it is. */
export const IMAGE_PYTHON = '/opt/venv/bin/python'

/**
 * The command line of one run of the engine's image, as MOLDA makes it: removed when it ends, its input kept open, a
 * small init to pass a signal on, never a pull, the person's user (kept by Podman), no network, each folder at its own
 * path and the environment whole. Pure.
 */
export function containerRun({ runtime, image, name, user, mounts, env, workdir, shm, command }) {
  return [
    runtime, 'run', '--rm', '-i', '--init', '--pull', 'never', '--name', name,
    ...(runtime === 'podman' ? ['--userns=keep-id'] : ['--user', `${user.uid}:${user.gid}`]),
    '--network', 'none',
    ...(shm ? ['--shm-size', shm] : []),
    '--security-opt', 'label=disable',
    ...mounts.flatMap(({ path, mode }) => ['-v', `${path}:${path}:${mode}`]),
    ...Object.keys(env).sort().flatMap((key) => ['-e', `${key}=${env[key]}`]),
    '--workdir', workdir,
    image,
    ...command
  ]
}

/**
 * In place of the app's `host.engine`: `python` runs the environment's own interpreter on the engine's source, and
 * `start` runs a process that leads a group of its own. With `image`, both are as MOLDA's in a container: the image's
 * Python, one container a process, the toolkit's folder read-only and the run's folder read-write, and a container
 * that outlives its client is killed by its name.
 */
function hostOf({ toolkit, project, environment, home, image }) {
  const xdg = { XDG_CACHE_HOME: join(home, 'cache'), XDG_CONFIG_HOME: join(home, 'config'), XDG_DATA_HOME: join(home, 'data') }
  let runs = 0
  return {
    toolkit: { dir: toolkit },
    engine: {
      python: ({ module, args = [] }) => ({
        command: [image ? IMAGE_PYTHON : join(environment, 'bin', 'python'), '-m', module, ...args],
        env: { ...xdg, ...(image ? { HOME: home } : {}), PYTHONPATH: join(project, 'src') }
      }),
      start({ command: whole, cwd = toolkit, env }) {
        const name = image ? `tunel-real-solve-${process.pid}-${++runs}` : null
        const [file, ...args] = image ? containerRun({ ...image, name, env, workdir: cwd, command: whole }) : whole
        const child = spawn(file, args, { cwd, env: image ? process.env : { ...process.env, ...env }, detached: true, stdio: 'pipe' })
        let tail = ''
        child.stderr.setEncoding('utf8')
        child.stderr.on('data', (text) => (tail = (tail + text).split('\n').slice(-201).join('\n')))
        const exited = new Promise((done) => child.once('close', (code, signal) => done({ code, signal })))
        const alive = () => child.exitCode === null && child.signalCode === null
        return {
          stdin: child.stdin,
          stdout: child.stdout,
          stderrTail: () => tail,
          exited,
          async dispose() {
            // The group this started, and no other. A SIGTERM first: the engine ends its programs and deletes its case.
            if (!alive() || !(child.pid > 1)) return void (await exited)
            const kill = (signal) => {
              try {
                process.kill(-child.pid, signal)
              } catch {
                // The group has gone.
              }
            }
            kill('SIGTERM')
            // The runtime's client passes the SIGTERM on; a container that does not end with it is killed by its name.
            const slow = setTimeout(() => (name ? spawnSync(image.runtime, ['kill', name], { stdio: 'ignore' }) : kill('SIGKILL')), 5000)
            await exited
            clearTimeout(slow)
            kill('SIGKILL')
          }
        }
      }
    }
  }
}

/** One run's holds: each is said as it is made and kept for the table. */
function holds() {
  const list = []
  return {
    list,
    hold(what, ok, detail = '') {
      list.push({ what, ok: Boolean(ok), detail })
      console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}${detail ? ` (${detail})` : ''}`)
      return Boolean(ok)
    }
  }
}

/** What a solve leaves: the files of the out folder, and no case in the work folder. */
async function holdTheFolders(hold, out, work) {
  const missing = []
  for (const name of OUT_FILES) {
    const found = await stat(join(out, name)).catch(() => null)
    if (!found || !found.isFile() || found.size === 0) missing.push(name)
  }
  hold(`${OUT_FILES.join(', ')} are in the out folder`, missing.length === 0, missing.length ? `missing or empty: ${missing.join(', ')}` : '')
  const cases = (await readdir(work)).filter((name) => name.startsWith('case-'))
  hold('no case folder is left in the work folder', cases.length === 0, cases.length ? cases.join(', ') : '')
}

function main_numbers(result) {
  const total = result.forces?.total
  return total ? `Cd ${total.cd.toFixed(3)}, Cl ${total.cl.toFixed(3)}, Cs ${total.cs.toFixed(3)}, drag ${total.drag_n.toFixed(3)} N` : ''
}

export async function main(argv) {
  let options
  try {
    options = parseArgs(argv)
  } catch (e) {
    console.error(e.message)
    return 2
  }
  const toolkit = fileURLToPath(new URL('..', import.meta.url))
  const project = join(toolkit, 'engine')
  const environment = process.env.UV_PROJECT_ENVIRONMENT
  if (!options.image && (!environment || !existsSync(join(environment, 'bin', 'python')))) {
    console.error('Set UV_PROJECT_ENVIRONMENT to the environment made for the engine (uv sync --frozen in engine/): it has no bin/python.')
    return 2
  }

  const root = await mkdtemp(join(tmpdir(), 'tunel-real-solve-'))
  const home = join(root, 'home')
  const work = join(root, 'work')
  const outs = options.keep ?? join(root, 'out')
  const jobs = join(root, 'jobs')
  const shapes = join(root, 'shapes')
  for (const folder of [home, work, outs, jobs, shapes]) await mkdir(folder, { recursive: true })
  const stop = new AbortController()
  const onInterrupt = () => stop.abort()
  process.once('SIGINT', onInterrupt)
  process.once('SIGTERM', onInterrupt)

  const table = []
  try {
    const outfile = join(root, 'engine.mjs')
    await bundle({ bundle: true, format: 'esm', platform: 'node', logLevel: 'warning', entryPoints: [join(toolkit, 'main', 'engine.ts')], outfile })
    const { engineOf } = await import(pathToFileURL(outfile).href)
    // In the image: the runtime is Docker unless TUNEL_RUNTIME says podman, and the engine sees the toolkit and this run's
    // folders alone, as MOLDA's mounts would give it a project's.
    const image = options.image && {
      runtime: process.env.TUNEL_RUNTIME === 'podman' ? 'podman' : 'docker',
      image: options.image,
      user: { uid: process.getuid(), gid: process.getgid() },
      mounts: [
        { path: toolkit, mode: 'ro' },
        { path: root, mode: 'rw' },
        ...(options.keep ? [{ path: options.keep, mode: 'rw' }] : [])
      ],
      shm: options.shm
    }
    if (image) console.log(`in the image ${image.image}, with ${image.runtime}${image.shm ? `, shared memory ${image.shm}` : ''}`)
    const engine = engineOf(hostOf({ toolkit, project, environment, home, image }))
    const signal = stop.signal

    // (a) What the engine says of its programs.
    const versions = await engine.versions(signal)
    console.log('versions:', JSON.stringify(versions))
    if (!versions.gmsh) {
      console.error('gmsh does not start from this environment. It needs a few system libraries, libGLU.so.1 among them.')
      return 1
    }
    const solver = versions.solver
    if (!solver?.found) {
      console.error('No OpenFOAM was found, so nothing can be solved. Install ESI\'s OpenFOAM v2406 or newer (openfoam.com), or set TUNEL_OPENFOAM to its folder.')
      return 1
    }
    if (!solver.usable) {
      console.error(`OpenFOAM was found in ${solver.dir} but cannot be used: ${solver.why ?? 'the engine did not say why'}.`)
      return 1
    }
    console.log(`solver: ${solver.flavour} ${solver.version} in ${solver.dir}; gmsh ${versions.gmsh}; ${options.threads} threads`)

    // (b) The bodies, made by the environment's own gmsh with the OpenCASCADE kernel.
    const venv = image ? dirname(dirname(IMAGE_PYTHON)) : environment
    const gmshArgs = (name) => [join(venv, 'bin', 'python'), join(venv, 'bin', 'gmsh'), `${name}.geo`, '-0', '-nopopup']
    const shape = async (name, size) => {
      await writeFile(join(shapes, `${name}.geo`), boxGeo(size, name))
      const [file, ...args] = image
        ? containerRun({ ...image, name: `tunel-real-solve-${process.pid}-gmsh`, env: { HOME: home }, workdir: shapes, command: gmshArgs(name) })
        : gmshArgs(name)
      const made = spawnSync(file, args, { cwd: shapes, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
      if (made.status !== 0 || !existsSync(join(shapes, `${name}.step`))) throw new Error(`gmsh made no ${name}.step: ${made.stderr || made.stdout}`)
      return join(shapes, `${name}.step`)
    }

    const wanted = (name) => options.only === null || options.only === name
    const solved = {}

    /** One stage: its job, its solve with the progress as it comes, and its holds, which `check` makes of the answer. */
    async function stage(name, title, job, check) {
      console.log(`\n== ${title}`)
      const out = join(outs, name)
      await mkdir(out, { recursive: true })
      const file = join(jobs, `${name}.json`)
      await writeFile(file, JSON.stringify(job))
      const run = holds()
      const row = { name, title, seconds: 0, said: '', run }
      table.push(row)
      const started = performance.now()
      let result
      try {
        result = await engine.solve(file, out, (one) => console.log(`  ${one.stage.padEnd(8)} ${one.line}`), signal)
      } catch (e) {
        row.seconds = (performance.now() - started) / 1000
        run.hold('the engine answered', false, `${e.code ?? 'error'}: ${e.message}${e.stage ? `, at ${e.stage}` : ''}`)
        console.log(`  wall time ${seconds(row.seconds)}`)
        return null
      }
      row.seconds = (performance.now() - started) / 1000
      console.log(`  wall time ${seconds(row.seconds)}; mesh ${result.mesh?.cells} cells`)
      run.hold('the engine answered', true, `${result.settled}`)
      await holdTheFolders(run.hold, out, work)
      row.said = check(result, run.hold, row)
      return result
    }

    if (wanted('cube') || wanted('ground')) {
      const step = await shape('cube', [CUBE_MM, CUBE_MM, CUBE_MM])
      if (wanted('cube')) {
        solved.cube = await stage('cube', `the ${CUBE_MM} mm cube in free air at ${CUBE_SPEED_MS} m/s, quick`, cubeJob({ step, threads: options.threads, work_dir: work }), (result, hold) => {
          const total = result.forces.total
          hold('settled or nearly', ['settled', 'nearly'].includes(result.settled), `${result.settled}, drag moved ${percent(result.drag_moved)}`)
          hold('Cd between 0.85 and 1.25', total.cd >= 0.85 && total.cd <= 1.25, total.cd.toFixed(3))
          hold('|Cl| under 0.08', Math.abs(total.cl) < 0.08, total.cl.toFixed(3))
          hold('|Cs| under 0.08', Math.abs(total.cs) < 0.08, total.cs.toFixed(3))
          return main_numbers(result)
        })
      }
      if (wanted('ground')) {
        solved.ground = await stage('ground', `the same cube on a moving ground, quick`, cubeJob({ step, threads: options.threads, work_dir: work, ground: true }), (result, hold) => {
          hold('the ground is in the result and moves', result.ground?.moving === true, `at ${result.ground?.offset_mm} mm`)
          const free = solved.cube?.forces?.total
          const total = result.forces.total
          if (free) {
            const by = (a, b) => (b === 0 ? 'n/a' : `${(((a - b) / Math.abs(b)) * 100).toFixed(1)} %`)
            console.log(`  against free air: Cd ${free.cd.toFixed(3)} -> ${total.cd.toFixed(3)} (${by(total.cd, free.cd)}), Cl ${free.cl.toFixed(3)} -> ${total.cl.toFixed(3)}, settled ${solved.cube.settled} -> ${result.settled}`)
          } else console.log('  no free-air run to compare with (run the cube too)')
          return main_numbers(result)
        })
      }
    }

    if (wanted('duct')) {
      const step = await shape('duct', DUCT_MM)
      const expected = darcyDrop()
      console.log(`\nexpected drop: ${expected.drop_pa.toFixed(2)} Pa. ${expected.formula}`)
      console.log(`  D_h ${expected.hydraulic_mm} mm, Re ${expected.reynolds.toFixed(0)}, f ${expected.friction.toFixed(5)}, L/D_h ${(DUCT_MM[0] / expected.hydraulic_mm).toFixed(2)}`)
      solved.duct = await stage('duct', `air through a ${DUCT_MM.join(' x ')} mm duct at ${DUCT_SPEED_MS} m/s, quick`, ductJob({ step, threads: options.threads, work_dir: work }), (result, hold) => {
        const of = (kind) => result.openings.filter((one) => one.kind === kind).reduce((sum, one) => sum + one.flow_m3s, 0)
        const [into, out] = [of('inlet'), of('outlet')]
        const off = Math.abs(into - out) / Math.max(Math.abs(into), Math.abs(out), 1e-12)
        hold('type through', result.type === 'through', result.type)
        hold('flows in and out within 1 percent', off < 0.01, `in ${(into * 1000).toFixed(4)} l/s, out ${(out * 1000).toFixed(4)} l/s, ${percent(off)} apart`)
        const drop = result.drop_pa
        hold('the pressure drop is positive', drop > 0, `${drop?.toFixed?.(3)} Pa`)
        const ratio = drop / expected.drop_pa
        hold('the drop is within a factor of 3 of Darcy-Weisbach', drop > 0 && ratio >= 1 / 3 && ratio <= 3, `${drop?.toFixed?.(3)} Pa against ${expected.drop_pa.toFixed(3)} Pa, ${ratio.toFixed(2)} times`)
        console.log(`  settled ${result.settled}; Re ${result.reynolds} (expected ${expected.reynolds.toFixed(0)}); inlet speed ${result.openings[0]?.speed_ms?.toFixed(3)} m/s (given ${DUCT_SPEED_MS})`)
        return `drop ${drop?.toFixed?.(2)} Pa (Darcy ${expected.drop_pa.toFixed(2)} Pa), ${ratio.toFixed(2)} times`
      })
    }

    // (f) The table.
    console.log('\n== result')
    const wide = Math.max(...table.map((row) => row.name.length), 5)
    for (const row of table) {
      const failed = row.run.list.filter((one) => !one.ok)
      const verdict = failed.length ? `FAIL ${failed.length} of ${row.run.list.length}` : `ok ${row.run.list.length} of ${row.run.list.length}`
      console.log(`${row.name.padEnd(wide)}  ${seconds(row.seconds).padStart(9)}  ${verdict.padEnd(12)}  ${row.said}`)
      for (const one of failed) console.log(`${' '.repeat(wide)}    FAIL ${one.what}${one.detail ? ` (${one.detail})` : ''}`)
    }
    const failed = table.some((row) => row.run.list.some((one) => !one.ok))
    console.log(failed ? 'failed' : 'ok')
    return failed ? 1 : 0
  } catch (e) {
    console.error(`stopped: ${e instanceof Error ? e.message : e}`)
    return 1
  } finally {
    process.off('SIGINT', onInterrupt)
    process.off('SIGTERM', onInterrupt)
    if (options.keep) console.log(`kept: out folders in ${outs}, the rest in ${root}`)
    else await rm(root, { recursive: true, force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = await main(process.argv.slice(2))
