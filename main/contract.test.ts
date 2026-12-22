// What the engine and tunel agree on, held to the files the engine's own tests hold too: a job, and the results it
// writes. They live in the engine's folder (`engine/tests/fixtures`), which is not here until the engine is merged; a
// test whose file is not there is skipped. `TUNEL_ENGINE_FIXTURES` names another folder for them, to check against an
// engine that is not merged yet. Nothing is copied from them into this repository.

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Frame } from '@molda/sdk'
import { afterAll, describe, expect, it } from 'vitest'
import { standOf } from './frames'
import { jobOf, throughJobOf } from './job'
import type { JobOpening } from './protocol'
import { dataOf, dataThrough, placeOf, resultIn, solvedOf, throughOf, throughResultIn } from './solved'
import { hasAir } from './protocol'
import { RESULT, SLICE1, THROUGH_RESULT } from './testResult'
import { type OutsideFlow, readFlow } from './study'
import { throughTrustWords, throughVerdictOf, trustWords, verdictOf } from './words'

const FIXTURES = process.env.TUNEL_ENGINE_FIXTURES ?? fileURLToPath(new URL('../engine/tests/fixtures/', import.meta.url))
const fixture = (name: string): string => join(FIXTURES, name)
const json = (name: string): any => JSON.parse(readFileSync(fixture(name), 'utf8'))
const has = (name: string): boolean => existsSync(fixture(name))

const root = mkdtempSync(join(tmpdir(), 'molda-tunel-contract-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

/** The folder of a build with the fixture as its `result.json`, which is where tunel reads one. */
function buildWith(name: string): string {
  const out = join(root, name.replace(/\W/g, '-'))
  mkdirSync(out, { recursive: true })
  copyFileSync(fixture(name), join(out, 'result.json'))
  return out
}

/** Maps whose keys are the person's: the items' ids, the residuals' fields and the stages. */
const MAPS = new Set(['forces.items', 'residuals', 'seconds'])

/**
 * The keys of a value at every level, whatever the values are. A list is the shape of its first member, a map named
 * in `MAPS` the shape of its first value, and a null is left to match anything.
 */
function shapeOf(value: unknown, path = ''): unknown {
  if (value === null) return '*'
  if (Array.isArray(value)) return value.length === 0 || typeof value[0] !== 'object' ? 'list' : [shapeOf(value[0], path)]
  if (typeof value !== 'object') return typeof value
  const entries = Object.entries(value as Record<string, unknown>)
  if (MAPS.has(path)) return { '*': entries.length === 0 ? '*' : shapeOf(entries[0]![1], `${path}.*`) }
  return Object.fromEntries(entries.sort(([a], [b]) => a.localeCompare(b)).map(([key, one]) => [key, shapeOf(one, path ? `${path}.${key}` : key)]))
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

describe('the job the engine reads', () => {
  const frames: Record<string, Frame> = { body: { position: [0, 0, 0], rotation: [0, 0, 0] }, wing: { position: [1800, 0, 350], rotation: [0, 0, 0] } }
  const steps = { body: '/work/kart/body.step', wing: '/work/kart/wing.step' }
  const made = (): ReturnType<typeof jobOf> => {
    const { flow, problems } = readFlow(JSON.stringify({ format: 1, items: ['body', 'wing'], wind: { speed_ms: 27.8, ahead: [1, 0, 0] }, ground: { at: 'lowest', moving: true }, mesh: 'quick' }))
    expect(problems).toEqual([])
    return jobOf(flow as OutsideFlow, frames, steps, 8, 14_100, '/cache/tunel/cases')
  }

  /** A job less its work folder, which is where this computer keeps its cases and no part of the contract's values. */
  const apart = (job: object): Record<string, unknown> => {
    const { work_dir: _folder, ...rest } = job as Record<string, unknown>
    return rest
  }

  it.skipIf(!has('job.outside.json'))("has the keys of the engine's job at every level, and no other", () => {
    const theirs = json('job.outside.json')
    // The engine's fixture names the folder too, once it has it: then it is held to it like any other key.
    expect(shapeOf('work_dir' in theirs ? made() : apart(made()))).toEqual(shapeOf(theirs))
    expect(typeof made().work_dir).toBe('string')
  })

  it.skipIf(!has('job.outside.json'))("is the engine's job for the same study, value for value but the work folder's", () => {
    expect(apart(JSON.parse(JSON.stringify(made())))).toEqual(apart(json('job.outside.json')))
  })

  it('can say its own shape, so that the check above is no empty one', () => {
    expect(shapeOf(made())).toMatchObject({ wind: { ahead: 'list', direction: 'list', speed_ms: 'number' }, ground: { moving: 'boolean', offset_mm: '*' }, items: [{ id: 'string', matrix: 'list', step: 'string' }] })
  })
})

describe.each([
  ['result.outside.json', false],
  ['result.nulls.json', true]
])("the engine's %s", (name, bare) => {
  const frames: Record<string, Frame> = { body: { position: [0, 0, 0], rotation: [0, 0, 0] }, wing: { position: [1800, 0, 350], rotation: [0, 0, 0] } }
  const stand = standOf({ wind: { speed_ms: 27.8, ahead: [1, 0, 0], yaw_deg: 0, pitch_deg: 0 }, ground: { at: 'lowest', moving: true } })

  it.skipIf(!has(name))('is read as a result, ramp and all', async () => {
    const result = await resultIn(buildWith(name))
    expect(result).not.toBeNull()
    expect(Array.isArray(result!.ramp)).toBe(true)
    expect(result!.protocol).toBe(1)
  })

  // The three keys of slice 2 come together: a fixture of the engine's that has one has all, in the shape tunel types,
  // and one that has none is a result of slice 1 until the engine's own fixtures are written again.
  it.skipIf(!has(name))('has the keys of what tunel types a result as, at every level, the air\'s three together', () => {
    const theirs = json(name)
    const keys = ['friction', 'air', 'lines'].filter((key) => key in theirs)
    expect([0, 3]).toContain(keys.length)
    expect(agree(shapeOf(theirs), shapeOf(keys.length === 3 ? RESULT : SLICE1))).toEqual([])
    if (keys.length === 3) expect(hasAir(theirs)).toBe(true)
  })

  it.skipIf(!has(name))('is said in words, kept in a record and read back', async () => {
    const result = (await resultIn(buildWith(name)))!
    expect(verdictOf(result)).toMatch(/^(Settled|Nearly settled|Not settled): drag .* N, (lift|downforce) .* N at .* km\/h \((quick|normal|fine)\)/)
    const words = trustWords(result).join(' ')
    expect(words).toContain(`Mesh ${result.mesh.name}: ${result.mesh.cells} cells, `)
    if (bare) expect(words).toContain('no wall layers were made')
    else expect(words).toMatch(/wall layers on \d/)
    const parts = Object.fromEntries(Object.keys(result.forces.items).map((id, i) => [id, i + 1]))
    const kept = JSON.parse(JSON.stringify(dataOf(result, parts, frames, stand)))
    expect(solvedOf({ item: 's1', number: 1, status: 'ok', data: kept } as never)).toMatchObject({ parts })
  })

  it.skipIf(!has(name))('has a force on each item that sums to the total, and a centre of force for each', async () => {
    const { forces } = (await resultIn(buildWith(name)))!
    for (const f of [forces.total, ...Object.values(forces.items)]) expect(f.centre_mm).toHaveLength(3)
    const sum = Object.values(forces.items).reduce((total, f) => total + f.drag_n, 0)
    expect(Math.abs(sum - forces.total.drag_n)).toBeLessThanOrEqual(Math.abs(forces.total.drag_n) * 0.05 + 1e-9)
  })
})

describe('the job the engine reads, for air through a part', () => {
  const made = (): ReturnType<typeof throughJobOf> => {
    const { flow, problems } = readFlow(
      JSON.stringify({
        format: 1,
        type: 'through',
        items: ['manifold'],
        body: 'air',
        of_build: 12,
        inlets: [{ name: 'in', faces: ['manifold/air/F1'], speed_ms: 6 }],
        outlets: [
          { name: 'left', faces: ['manifold/air/F4'], pressure_pa: 0 },
          { name: 'right', faces: ['manifold/air/F5'], pressure_pa: 0 }
        ],
        mesh: 'quick'
      })
    )
    expect(problems).toEqual([])
    const face = (ref: string, centre: [number, number, number], normal: [number, number, number]) => ({ ref, area: 1600, centre, normal })
    const opening = (name: string, kind: 'inlet' | 'outlet', speed_ms: number | null, pressure_pa: number | null, faces: JobOpening['faces']): JobOpening => ({ name, kind, speed_ms, flow_m3s: null, pressure_pa, faces })
    const openings = [
      opening('in', 'inlet', 6, null, [face('manifold/air/F1', [0, 20, 20], [-1, 0, 0])]),
      opening('left', 'outlet', null, 0, [face('manifold/air/F4', [180, -80, 20], [0, -1, 0])]),
      opening('right', 'outlet', null, 0, [face('manifold/air/F5', [180, 120, 20], [0, 1, 0])])
    ]
    return throughJobOf(flow as never, '/work/manifold/air.step', openings, 8, 14_100, '/cache/tunel/cases')
  }
  const apart = (job: object): Record<string, unknown> => {
    const { work_dir: _folder, ...rest } = job as Record<string, unknown>
    return rest
  }

  it.skipIf(!has('job.through.json'))("has the keys of the engine's job at every level, and no other", () => {
    expect(shapeOf(apart(made()))).toEqual(shapeOf(apart(json('job.through.json'))))
  })

  it.skipIf(!has('job.through.json'))("is the engine's job for the same study, value for value but the work folder's", () => {
    expect(apart(JSON.parse(JSON.stringify(made())))).toEqual(apart(json('job.through.json')))
    expect(typeof made().work_dir).toBe('string')
  })
})

describe("the engine's result.through.json", () => {
  const name = 'result.through.json'

  it.skipIf(!has(name))('is read as a through result, ramp and all, and not as an outside one', async () => {
    const out = buildWith(name)
    const result = await throughResultIn(out)
    expect(result).not.toBeNull()
    expect(result!.type).toBe('through')
    expect(Array.isArray(result!.ramp)).toBe(true)
    expect(await resultIn(out)).toBeNull()
  })

  it.skipIf(!has(name))('has the keys of what tunel types a through result as, at every level', () => {
    const theirs = json(name)
    // The openings' list and the split's map are the person's: only the first opening's keys are held.
    expect(agree(shapeOf({ ...theirs, split: {} }), shapeOf({ ...THROUGH_RESULT, split: {} }))).toEqual([])
    expect(theirs.air.p_unit).toBe('Pa')
    expect(Object.keys(theirs.air).sort()).toEqual(Object.keys(THROUGH_RESULT.air).sort())
  })

  it.skipIf(!has(name))('is said in words, kept in a record and read back', async () => {
    const result = (await throughResultIn(buildWith(name)))!
    expect(throughVerdictOf(result)).toMatch(/^(Settled|Nearly settled|Not settled): .* Pa lost at .* l\/s \((quick|normal|fine)\)/)
    expect(throughTrustWords(result).join(' ')).toContain(`Mesh ${result.mesh.name}: ${result.mesh.cells} cells, `)
    const kept = JSON.parse(JSON.stringify(dataThrough(result, { manifold: 1 }, [placeOf({ name: 'in', kind: 'inlet', speed_ms: 6, flow_m3s: null, pressure_pa: null, faces: [{ ref: 'manifold/air/F1', area: 1600, centre: [0, 20, 20], normal: [-1, 0, 0] }] })])))
    expect(throughOf({ item: 's1', number: 1, status: 'ok', data: kept } as never)).toMatchObject({ parts: { manifold: 1 } })
  })

  it.skipIf(!has(name))('has flows that add up, a split that adds up, and a drop of the inlets less the outlets', async () => {
    const result = (await throughResultIn(buildWith(name)))!
    const flow = (kind: string): number => result.openings.filter((one) => one.kind === kind).reduce((sum, one) => sum + one.flow_m3s, 0)
    expect(Math.abs(flow('inlet') - flow('outlet'))).toBeLessThanOrEqual(0.01 * flow('inlet'))
    expect(Object.values(result.split).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 2)
    expect(Object.keys(result.split).sort()).toEqual(result.openings.filter((one) => one.kind === 'outlet').map((one) => one.name).sort())
    expect(result.pressure.max_pa).toBeGreaterThan(result.pressure.min_pa)
  })
})

describe("the engine's job and result of several parts", () => {
  /** The job tunel makes of the engine README's study of a duct and a pipe that meet end to end. */
  const made = () => {
    const { flow, problems } = readFlow(
      JSON.stringify({
        format: 1,
        type: 'through',
        items: ['duct', 'pipe'],
        body: 'air',
        of_build: { duct: 3, pipe: 2 },
        inlets: [{ name: 'in', faces: ['duct/air/F1'], speed_ms: 6 }],
        outlets: [{ name: 'out', faces: ['pipe/air/F2'], pressure_pa: 0 }],
        mesh: 'quick'
      })
    )
    expect(problems).toEqual([])
    const face = (ref: string, item: string, centre: [number, number, number], normal: [number, number, number]) => ({ ref, item, area: 1600, centre, normal })
    const openings: JobOpening[] = [
      { name: 'in', kind: 'inlet', speed_ms: 6, flow_m3s: null, pressure_pa: null, faces: [face('duct/air/F1', 'duct', [0, 20, 20], [-1, 0, 0])] },
      { name: 'out', kind: 'outlet', speed_ms: null, flow_m3s: null, pressure_pa: 0, faces: [face('pipe/air/F2', 'pipe', [200, 20, 20], [1, 0, 0])] }
    ]
    const frames: Record<string, Frame> = { duct: { position: [500, 0, 40], rotation: [0, 0, 0] }, pipe: { position: [700, 0, 40], rotation: [0, 0, 0] } }
    return throughJobOf(flow as never, { duct: '/work/duct/air.step', pipe: '/work/pipe/air.step' }, openings, 8, 14_100, '/cache/tunel/cases', frames)
  }

  it.skipIf(!has('job.parts.json'))("is the engine's job for the same study, value for value but the work folder's", () => {
    const { work_dir: _mine, ...mine } = JSON.parse(JSON.stringify(made()))
    const { work_dir: _theirs, ...theirs } = json('job.parts.json')
    expect(mine).toEqual(theirs)
  })

  it.skipIf(!has('result.parts.json'))('is read as a through result whose meets are kept, and said', async () => {
    const result = (await throughResultIn(buildWith('result.parts.json')))!
    expect(result.meets).toEqual([expect.objectContaining({ a: 'duct', b: 'pipe' })])
    const kept = JSON.parse(JSON.stringify(dataThrough(result, { duct: 3, pipe: 2 }, [], { duct: { position: [0, 0, 0], rotation: [0, 0, 0] }, pipe: { position: [200, 0, 0], rotation: [0, 0, 0] } })))
    expect(throughOf({ item: 's1', number: 1, status: 'ok', data: kept } as never)).toMatchObject({ parts: { duct: 3, pipe: 2 }, result: { meets: result.meets } })
  })
})
