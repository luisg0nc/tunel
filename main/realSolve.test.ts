// The pure helpers of `test/real-solve.mjs`, the check by hand against the real engine: the jobs it sends are held to
// the engine's fixtures at every level, and the pressure drop it expects to a number worked by hand. The script itself
// runs only by hand. As in `contract.test.ts`, `TUNEL_ENGINE_FIXTURES` names another folder for the fixtures.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { containerRun, cubeJob, darcyDrop, defaultThreads, ductFaces, ductJob, DUCT_MM, parseArgs } from '../test/real-solve.mjs'

const FIXTURES = process.env.TUNEL_ENGINE_FIXTURES ?? fileURLToPath(new URL('../engine/tests/fixtures/', import.meta.url))
const has = (name: string): boolean => existsSync(join(FIXTURES, name))
const json = (name: string): any => JSON.parse(readFileSync(join(FIXTURES, name), 'utf8'))

/** The keys at every level, whatever the values: a list is the shape of its first member. */
function shapeOf(value: unknown): unknown {
  if (value === null) return '*'
  if (Array.isArray(value)) return value.length === 0 || typeof value[0] !== 'object' ? ['list'] : [shapeOf(value[0])]
  if (typeof value !== 'object') return typeof value
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, one]) => [key, shapeOf(one)]))
}

/** The two shapes agree where neither is a null's, which stands for anything. */
function agree(a: unknown, b: unknown, at = ''): string[] {
  if (a === '*' || b === '*') return []
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return a === b ? [] : [`${at}: ${JSON.stringify(a)} against ${JSON.stringify(b)}`]
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) ? agree(a[0], b[0], `${at}[]`) : [`${at}: a list against what is none`]
  const [ka, kb] = [Object.keys(a).sort(), Object.keys(b).sort()]
  if (ka.join() !== kb.join()) return [`${at || 'the top'}: keys ${ka.join(', ')} against ${kb.join(', ')}`]
  return ka.flatMap((key) => agree((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], at ? `${at}.${key}` : key))
}

const work = '/work/cache/tunel/solves'

describe.skipIf(!has('job.outside.json') || !has('job.through.json'))('the jobs of the check by hand', () => {
  it('the cube in free air has the keys of job.outside.json at every level, and a moving ground has them too', () => {
    const fixture = json('job.outside.json')
    // The fixture's ground is an object and a free-air job's is a null, which stands for anything.
    expect(agree(shapeOf(cubeJob({ step: '/a.step', threads: 4, work_dir: work })), shapeOf(fixture))).toEqual([])
    expect(agree(shapeOf(cubeJob({ step: '/a.step', threads: 4, work_dir: work, ground: true })), shapeOf(fixture))).toEqual([])
    const keys = (value: object): string[] => Object.keys(value).sort()
    const made = cubeJob({ step: '/a.step', threads: 4, work_dir: work, ground: true })
    expect(keys(made)).toEqual(keys(fixture))
    expect(keys(made.wind)).toEqual(keys(fixture.wind))
    expect(keys(made.ground)).toEqual(keys(fixture.ground))
    expect(keys(made.items[0])).toEqual(keys(fixture.items[0]))
    expect(made.ground).toEqual({ offset_mm: null, moving: true })
    expect(cubeJob({ step: '/a.step', threads: 4, work_dir: work }).ground).toBeNull()
  })

  it('the duct has the keys of job.through.json at every level, with a face as torno answers a plane', () => {
    const fixture = json('job.through.json')
    const made = ductJob({ step: '/a.step', threads: 4, work_dir: work })
    expect(agree(shapeOf(made), shapeOf(fixture))).toEqual([])
    expect(Object.keys(made).sort()).toEqual(Object.keys(fixture).sort())
    expect(Object.keys(made.items[0]).sort()).toEqual(Object.keys(fixture.items[0]).sort())
    expect(Object.keys(made.openings[0]).sort()).toEqual(Object.keys(fixture.openings[0]).sort())
    expect(Object.keys(made.openings[1]).sort()).toEqual(Object.keys(fixture.openings[1]).sort())
    expect(Object.keys(made.openings[0].faces[0]).sort()).toEqual(Object.keys(fixture.openings[0].faces[0]).sort())
    expect(made.items[0].matrix).toEqual(fixture.items[0].matrix)
    // The values of the fixture's own inlet: a speed in, nothing else given, and a pressure out.
    expect(made.openings[0]).toMatchObject({ kind: 'inlet', speed_ms: 5, flow_m3s: null, pressure_pa: null })
    expect(made.openings[1]).toMatchObject({ kind: 'outlet', speed_ms: null, flow_m3s: null, pressure_pa: 0 })
  })

  it("works the end faces out from the box: 40 x 40 mm, the middle of each end, the normal out of the duct", () => {
    expect(ductFaces(DUCT_MM)).toEqual({
      inlet: { ref: 'duct/air/F1', area: 1600, centre: [0, 20, 20], normal: [-1, 0, 0] },
      outlet: { ref: 'duct/air/F2', area: 1600, centre: [300, 20, 20], normal: [1, 0, 0] }
    })
    expect(ductFaces([100, 20, 60]).outlet).toMatchObject({ area: 1200, centre: [100, 10, 30] })
    // Like job.through.json's own inlet.
    expect(json('job.through.json').openings[0].faces[0]).toEqual({ ref: 'manifold/air/F1', area: 1600, centre: [0, 20, 20], normal: [-1, 0, 0] })
  })
})

describe('the pressure drop it expects of the duct', () => {
  it('is worked by hand: D_h 40 mm, Re 13 333, f 0.02944 and 3.38 Pa over 300 mm at 5 m/s', () => {
    // D_h = 4 A / P = 4 x 1600 / 160 = 40 mm; Re = 5 x 0.04 / 1.5e-5 = 13 333.3; Re^0.25 = 10.746; f = 0.3164 / 10.746;
    // drop = f x (0.3 / 0.04) x 1.225 x 25 / 2 = 0.029444 x 7.5 x 15.3125.
    const expected = darcyDrop()
    expect(expected.hydraulic_mm).toBeCloseTo(40, 9)
    expect(expected.reynolds).toBeCloseTo(13333.333, 2)
    expect(expected.friction).toBeCloseTo(0.029444, 6)
    expect(expected.drop_pa).toBeCloseTo(3.3815, 4)
  })

  it('goes with the square of the speed, as the law has it, less a little for the friction factor', () => {
    const [one, two] = [darcyDrop({ speed: 5 }), darcyDrop({ speed: 10 })]
    expect(two.drop_pa / one.drop_pa).toBeCloseTo(2 ** 1.75, 9)
  })

  it('is told for a section that is not square, by its hydraulic diameter', () => {
    expect(darcyDrop({ size: [300, 20, 60] }).hydraulic_mm).toBeCloseTo(30, 9)
  })
})

describe('the options', () => {
  it('gives a computer its cores less 2, from 1 to 16', () => {
    expect([1, 2, 3, 8, 18, 64].map(defaultThreads)).toEqual([1, 1, 1, 6, 16, 16])
  })

  it('reads --threads, --only, --keep, --image and --shm, and refuses what it does not know', () => {
    expect(parseArgs([], 10)).toEqual({ threads: 8, only: null, keep: null, image: null, shm: null })
    expect(parseArgs(['--threads', '4', '--only', 'duct', '--keep', '/x/y'], 10)).toEqual({ threads: 4, only: 'duct', keep: '/x/y', image: null, shm: null })
    const image = 'localhost:5000/tunel-engine@sha256:' + 'a'.repeat(64)
    expect(parseArgs(['--image', image, '--shm', '1g'], 10)).toMatchObject({ image, shm: '1g' })
    expect(() => parseArgs(['--threads', '0'])).toThrow('whole number')
    expect(() => parseArgs(['--only', 'wing'])).toThrow('cube, ground, duct')
    expect(() => parseArgs(['--keep'])).toThrow('needs a value')
    expect(() => parseArgs(['--shm', 'lots'])).toThrow('--shm takes')
    expect(() => parseArgs(['--shm', '1g'])).toThrow('--shm is for a run with --image')
    expect(() => parseArgs(['--fast'])).toThrow('Unknown argument')
  })
})

describe('a run in the image', () => {
  const spec = {
    runtime: 'docker',
    image: 'localhost:5000/tunel-engine@sha256:' + 'b'.repeat(64),
    name: 'tunel-real-solve-1',
    user: { uid: 1000, gid: 1000 },
    mounts: [
      { path: '/src/tunel', mode: 'ro' as const },
      { path: '/scratch/run', mode: 'rw' as const }
    ],
    env: { PYTHONPATH: '/src/tunel/engine/src', HOME: '/scratch/run/home' },
    workdir: '/src/tunel',
    shm: null,
    command: ['/opt/venv/bin/python', '-m', 'tunel_kernel', 'ping']
  }

  it('runs it as MOLDA does: as the person, with no network, each folder at its own path, never pulling', () => {
    expect(containerRun(spec)).toEqual([
      'docker', 'run', '--rm', '-i', '--init', '--pull', 'never', '--name', 'tunel-real-solve-1', '--user', '1000:1000',
      '--network', 'none', '--security-opt', 'label=disable',
      '-v', '/src/tunel:/src/tunel:ro', '-v', '/scratch/run:/scratch/run:rw',
      '-e', 'HOME=/scratch/run/home', '-e', 'PYTHONPATH=/src/tunel/engine/src',
      '--workdir', '/src/tunel', spec.image, '/opt/venv/bin/python', '-m', 'tunel_kernel', 'ping'
    ])
  })

  it('keeps the user with Podman, and gives shared memory where it is asked for', () => {
    const args = containerRun({ ...spec, runtime: 'podman', shm: '1g' })
    expect(args.slice(0, 2)).toEqual(['podman', 'run'])
    expect(args).toContain('--userns=keep-id')
    expect(args).not.toContain('--user')
    expect(args.join(' ')).toContain('--shm-size 1g')
  })
})
