import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Engine as Process, MainHost } from '@molda/sdk'
import { afterAll, describe, expect, it } from 'vitest'
import { type Engine, EngineFailed, engineOf, RUN_MS, standInOf } from './engine'
import type { Job } from './protocol'
import { type RawSpec, testEngine } from './testEngine'

const FAKE = fileURLToPath(new URL('../test/fake-engine.mjs', import.meta.url))
const FIXTURE = fileURLToPath(new URL('../test/fixtures/solved', import.meta.url))
const TOOLKIT = fileURLToPath(new URL('..', import.meta.url))
const root = mkdtempSync(join(tmpdir(), 'molda-tunel-engine-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

type Python = Parameters<MainHost['engine']['python']>[0]

const never = new AbortController().signal

/** What the engine client uses of a host. With no stand-in named, its `python` runs the stand-in, as uv runs the engine. */
function harness(env: Record<string, string> = {}, opts: { standIn?: boolean; runMs?: number } = {}) {
  const folder = mkdtempSync(join(root, 'run-'))
  const log = join(folder, 'log.jsonl')
  const pythons: Python[] = []
  const specs: RawSpec[] = []
  const processes: Process[] = []
  const extra = { FAKE_TUNEL_LOG: log, ...env }
  const host = {
    toolkit: { id: 'tunel', dir: TOOLKIT, version: '0.1.0' },
    engine: {
      start: (spec: RawSpec) => {
        specs.push(spec)
        const proc = testEngine.start({ ...spec, env: { ...spec.env, ...extra } } as never) as unknown as Process
        processes.push(proc)
        return proc
      },
      python: (spec: Python) => {
        pythons.push(spec)
        return { command: [process.execPath, FAKE, ...(spec.args ?? [])], env: { UV_OFFLINE: '1' } }
      }
    }
  } as unknown as MainHost
  const engine: Engine = engineOf(host, opts.standIn ? FAKE : undefined, opts.runMs)
  const logged = (): Array<{ argv: string[]; pid: number; job?: unknown }> =>
    existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : []
  return { engine, folder, pythons, specs, processes, logged }
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

/** A job as tunel writes one, in `folder`, and the folder its solve writes into. */
function jobIn(folder: string, over: Partial<Job> = {}) {
  const out = join(folder, 'out')
  mkdirSync(out, { recursive: true })
  const job: Job = {
    protocol: 1,
    type: 'outside',
    items: [
      { id: 'body', step: join(folder, 'body.step'), matrix: IDENTITY },
      { id: 'wing', step: join(folder, 'wing.step'), matrix: [...IDENTITY.slice(0, 3), 150, ...IDENTITY.slice(4)] }
    ],
    wind: { speed_ms: 27.8, direction: [-1, 0, 0], ahead: [1, 0, 0] },
    up: [0, 0, 1],
    ground: { offset_mm: null, moving: true },
    air: { density: 1.225, viscosity: 1.5e-5 },
    mesh: 'quick',
    reference: { area_mm2: null, length_mm: null },
    threads: 4,
    run_s: 14_100,
    work_dir: join(folder, 'cases'),
    solver_dir: null,
    ...over
  }
  const file = join(folder, 'job.json')
  writeFileSync(file, JSON.stringify(job))
  return { file, out, job }
}

async function failure(work: Promise<unknown>): Promise<EngineFailed> {
  const e = await work.then(
    () => {
      throw new Error('it did not fail')
    },
    (e: unknown) => e
  )
  expect(e).toBeInstanceOf(EngineFailed)
  return e as EngineFailed
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe('what is run', () => {
  it("runs the toolkit's engine with uv, changing nothing there, one process for each op", async () => {
    const { engine, pythons, specs } = harness()
    await engine.ping(never)
    await engine.versions(never)
    expect(pythons).toEqual([
      { project: 'engine', module: 'tunel_kernel', args: ['ping'], sync: false },
      { project: 'engine', module: 'tunel_kernel', args: ['versions'], sync: false }
    ])
    expect(specs).toHaveLength(2)
    expect(specs[0]).toMatchObject({ cwd: TOOLKIT, env: { UV_OFFLINE: '1', PYTHONDONTWRITEBYTECODE: '1' } })
  })

  it('runs a stand-in as Node in place of uv', async () => {
    const { engine, pythons, specs } = harness({}, { standIn: true })
    await engine.ping(never)
    expect(pythons).toEqual([])
    expect(specs[0]).toMatchObject({ command: [process.execPath, FAKE, 'ping'], env: { ELECTRON_RUN_AS_NODE: '1' } })
  })

  it('hears MOLDA_TUNEL_ENGINE under MOLDA_TEST=1 alone', () => {
    expect(standInOf({ MOLDA_TEST: '1', MOLDA_TUNEL_ENGINE: '/some/fake.mjs' })).toBe('/some/fake.mjs')
    expect(standInOf({ MOLDA_TUNEL_ENGINE: '/some/fake.mjs' })).toBeUndefined()
    expect(standInOf({ MOLDA_TEST: '0', MOLDA_TUNEL_ENGINE: '/some/fake.mjs' })).toBeUndefined()
    expect(standInOf({ MOLDA_TEST: '1' })).toBeUndefined()
  })

  it('answers in words when the engine may not be started', async () => {
    const host = {
      toolkit: { id: 'tunel', dir: TOOLKIT, version: '0.1.0' },
      engine: {
        python: () => {
          throw new Error("tunel's Python environment is not made: press Make it now in the Toolkits room.")
        }
      }
    } as unknown as MainHost
    const e = await failure(engineOf(host).ping(never))
    expect(e).toMatchObject({ code: 'not_ready', message: "tunel's Python environment is not made: press Make it now in the Toolkits room." })
  })
})

describe('the ops that answer one line', () => {
  it('ping says who the engine is', async () => {
    expect(await harness().engine.ping(never)).toMatchObject({ engine: 'tunel_kernel', version: '1.0.0', protocol: 1 })
  })

  it('versions says the gmsh and the solver found', async () => {
    expect(await harness().engine.versions(never)).toMatchObject({
      engine: 'tunel_kernel',
      version: '1.0.0',
      protocol: 1,
      gmsh: '4.15.2',
      solver: { found: true, flavour: 'esi', version: 'v2606', api: 2606, dir: '/opt/openfoam2606', mpi: true, usable: true, why: null }
    })
  })

  it('versions with no solver has no other key of it', async () => {
    expect((await harness({ FAKE_TUNEL_VERSIONS: 'no-solver' }).engine.versions(never)).solver).toEqual({ found: false })
  })

  it("versions says a Foundation's install is not usable, with why", async () => {
    expect((await harness({ FAKE_TUNEL_VERSIONS: 'foundation' }).engine.versions(never)).solver).toMatchObject({ found: true, flavour: 'foundation', usable: false })
  })

  it('rejects with what the process said on stderr when it ends with no answer', async () => {
    const { engine } = harness({ NODE_OPTIONS: '--require=/nowhere/at-all.cjs' })
    const e = await failure(engine.ping(never))
    expect(e.code).toBe('crash')
    expect(e.message).toContain('nowhere/at-all.cjs')
  })

  it('rejects for a signal that has aborted, and starts nothing', async () => {
    const { engine, processes } = harness()
    expect((await failure(engine.ping(AbortSignal.abort()))).code).toBe('cancelled')
    expect(processes).toHaveLength(0)
  })
})

describe('solve', () => {
  it('tells its stages in order and answers the result, by the rules the specs assert', async () => {
    const { engine, folder, logged } = harness()
    const { file, out, job } = jobIn(folder)
    const stages: Array<{ stage: string; line: string; fraction?: number }> = []
    const result = await engine.solve(file, out, (stage) => stages.push(stage), never)
    expect(stages.map(({ stage, fraction }) => [stage, fraction])).toEqual([
      ['surface', 0.05],
      ['mesh', 0.3],
      ['start', 0.35],
      ['solve', 0.6],
      ['read', 1]
    ])
    expect(stages[3]!.line).toMatch(/^Solving: iteration 120 of 500, drag \d+ N$/)
    // q = 0.5 x 1.225 x 27.8 squared = 473.4 Pa: 4.97 N to each cube, twice that in all.
    const one = 0.5 * 1.225 * 27.8 ** 2 * 0.01 * 1.05
    expect(result).toMatchObject({ protocol: 1, type: 'outside', settled: 'settled', mesh: { name: 'quick' }, versions: { solver: 'v2606', gmsh: '4.15.2' } })
    expect(result.forces.total.drag_n).toBeCloseTo(2 * one, 9)
    expect(result.forces.items.body!.drag_n).toBeCloseTo(one, 9)
    expect(result.forces.total.cd).toBeCloseTo(1.05, 9)
    expect(result.forces.total.force_n[0]).toBeCloseTo(-2 * one, 9)
    expect(result.reference).toEqual({ area_mm2: 20_000, length_mm: 100, measured: true })
    expect(result.ramp.length).toBeGreaterThan(2)
    expect(JSON.parse(readFileSync(join(out, 'result.json'), 'utf8'))).toEqual(result)
    expect(readdirSync(out).sort()).toEqual(['air.bin', 'flow.glb', 'flow.refs.json', 'friction.glb', 'lines.glb', 'probe.bin', 'result.json', 'run.log'])
    expect(JSON.parse(readFileSync(join(out, 'flow.refs.json'), 'utf8'))).toEqual({ format: 1, nodes: { body: 'body', wing: 'wing' }, ranges: [] })
    expect(logged()).toMatchObject([{ argv: ['solve', '--job', file, '--out', out], job }])
  })

  it('holds the cd to a reference area it is given', async () => {
    const { engine, folder } = harness()
    const { file, out } = jobIn(folder, { reference: { area_mm2: 40_000, length_mm: 300 } })
    const result = await engine.solve(file, out, () => {}, never)
    expect(result.reference).toEqual({ area_mm2: 40_000, length_mm: 300, measured: false })
    expect(result.forces.total.cd).toBeCloseTo(0.525, 9)
  })

  it('says how it settled as it is told to', async () => {
    const { engine, folder } = harness({ FAKE_TUNEL_SETTLED: 'nearly' })
    const { file, out } = jobIn(folder)
    expect(await engine.solve(file, out, () => {}, never)).toMatchObject({ settled: 'nearly', drag_moved: 0.03 })
  })

  it('writes only into --out and the job\'s work_dir, and takes its case away from there', async () => {
    const { engine, folder } = harness()
    const { file, out } = jobIn(folder)
    const before = readdirSync(folder).sort()
    await engine.solve(file, out, () => {}, never)
    expect(readdirSync(folder).sort()).toEqual([...before, 'cases', 'log.jsonl'].sort())
    expect(readdirSync(join(folder, 'cases'))).toEqual([])
    expect(readdirSync(out).sort()).toEqual(['air.bin', 'flow.glb', 'flow.refs.json', 'friction.glb', 'lines.glb', 'probe.bin', 'result.json', 'run.log'])
  })

  it('leaves its case in work_dir when it fails, as a run that is cut short does, and nothing in --out', async () => {
    const { engine, folder } = harness({ FAKE_TUNEL_FAIL: 'diverged' })
    const { file, out } = jobIn(folder)
    await expect(engine.solve(file, out, () => {}, never)).rejects.toMatchObject({ code: 'diverged' })
    expect(readdirSync(join(folder, 'cases'))).toHaveLength(1)
  })

  it('refuses a job with no work_dir, in the engine\'s words', async () => {
    const { engine, folder } = harness()
    const { file, out } = jobIn(folder, { work_dir: '' })
    await expect(engine.solve(file, out, () => {}, never)).rejects.toMatchObject({ code: 'job', message: 'work_dir must be a folder.' })
  })

  it.each([
    ['surface_open', 'surface', 'The surface of body is not closed.'],
    ['overlap', 'surface', 'body and wing overlap.'],
    ['mesh', 'mesh', 'The point the air starts from is inside a part, or a surface is open.'],
    ['diverged', 'solve', 'The solver diverged: Floating point exception']
  ])('rejects a %s failure with its code, stage and words, and leaves no result', async (code, at, message) => {
    const { engine, folder } = harness({ FAKE_TUNEL_FAIL: code })
    const { file, out } = jobIn(folder)
    const e = await failure(engine.solve(file, out, () => {}, never))
    expect({ code: e.code, stage: e.stage, message: e.message }).toEqual({ code, stage: at, message })
    expect(existsSync(join(out, 'result.json'))).toBe(false)
  })

  it("refuses a job whose way ahead is no unit vector, as the engine's own `job` failure", async () => {
    const { engine, folder } = harness()
    const { file, out } = jobIn(folder, { wind: { speed_ms: 27.8, direction: [-1, 0, 0], ahead: [2, 0, 0] } })
    const e = await failure(engine.solve(file, out, () => {}, never))
    expect(e).toMatchObject({ code: 'job', message: 'wind.ahead must be a unit vector.' })
  })

  it("rejects the engine's own cancel with its code, so that the build can tell it from a failure", async () => {
    const { engine, folder } = harness({ FAKE_TUNEL_FAIL: 'cancelled' })
    const { file, out } = jobIn(folder)
    expect(await failure(engine.solve(file, out, () => {}, never))).toMatchObject({ code: 'cancelled', message: 'The solve was cancelled.' })
  })

  it('answers a result with no wall layers as nulls, when asked to', async () => {
    const { engine, folder } = harness({ FAKE_TUNEL_NULLS: '1' })
    const { file, out } = jobIn(folder)
    expect((await engine.solve(file, out, () => {}, never)).mesh).toEqual({ name: 'quick', cells: 512_340, layers_share: null, yplus: null })
  })

  it('goes on past a listener that throws', async () => {
    const { engine, folder } = harness()
    const { file, out } = jobIn(folder)
    const result = await engine.solve(
      file,
      out,
      () => {
        throw new Error('a listener')
      },
      never
    )
    expect(result.protocol).toBe(1)
  })

  it('ends the process of a solve whose signal aborts, and rejects', async () => {
    const { engine, folder, logged } = harness({ FAKE_TUNEL_HANG: 'solve' })
    const { file, out } = jobIn(folder)
    const stop = new AbortController()
    const e = await failure(engine.solve(file, out, ({ stage }) => stage === 'solve' && stop.abort(), stop.signal))
    expect(e).toMatchObject({ code: 'cancelled', stage: 'solve' })
    const [{ pid }] = logged()
    expect(alive(pid)).toBe(false)
  })

  it("drops what a process answers after the signal has aborted", async () => {
    const { engine, folder } = harness({ FAKE_TUNEL_DELAY_MS: '200' })
    const { file, out } = jobIn(folder)
    const stop = new AbortController()
    const work = engine.solve(file, out, ({ stage }) => stage === 'solve' && stop.abort(), stop.signal)
    expect((await failure(work)).code).toBe('cancelled')
  })

  it('gives up on a solve past its time, in the words of a run too long', async () => {
    expect(RUN_MS).toBe(14_200_000)
    const { engine, folder, logged } = harness({ FAKE_TUNEL_HANG: 'solve' }, { runMs: 700 })
    const { file, out } = jobIn(folder)
    const e = await failure(engine.solve(file, out, () => {}, never))
    expect(e).toMatchObject({ code: 'timeout', message: 'The solve ran past its time and was stopped.' })
    expect(alive(logged()[0]!.pid)).toBe(false)
  })

  it('takes the time it is told to', async () => {
    const { engine, folder } = harness({ FAKE_TUNEL_DELAY_MS: '300' })
    const { file, out } = jobIn(folder)
    const began = Date.now()
    await engine.solve(file, out, () => {}, never)
    expect(Date.now() - began).toBeGreaterThanOrEqual(300)
  })

  it('rejects a job that cannot be read with the stderr of the process that left', async () => {
    const { engine, folder } = harness()
    const out = join(folder, 'out')
    mkdirSync(out)
    const e = await failure(engine.solve(join(folder, 'missing.json'), out, () => {}, never))
    expect(e.code).toBe('crash')
    expect(e.message).toContain('missing.json')
  })
})

describe('the fixture', () => {
  it('is the skin of one cube named body', () => {
    expect(JSON.parse(readFileSync(join(FIXTURE, 'flow.refs.json'), 'utf8'))).toEqual({ format: 1, nodes: { body: 'body' }, ranges: [] })
    expect(readFileSync(join(FIXTURE, 'flow.glb')).subarray(0, 4).toString('ascii')).toBe('glTF')
  })
})
