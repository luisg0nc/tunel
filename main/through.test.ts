import type { BuildRecord } from '@molda/sdk'
import { describe, expect, it } from 'vitest'
import type { JobOpening } from './faces'
import { throughJobOf } from './job'
import { dataThrough, placeOf, throughOf, THROUGH_ID } from './solved'
import { readFlow, type ThroughFlow } from './study'
import { THROUGH } from './testTorno'
import { THROUGH_RESULT } from './testResult'
import { backFlowWords, slowFlowWords, throughSettledWords, throughTrustWords, throughVerdictOf } from './words'

const flow = (over: Record<string, unknown> = {}): ThroughFlow => readFlow(JSON.stringify({ ...THROUGH, ...over })).flow as ThroughFlow
const face = (ref: string, area: number, centre: [number, number, number], normal: [number, number, number] | null = [0, 0, 1]) => ({ ref, area, centre, normal, ...(normal ? {} : { box: { min: [0, 0, 0] as [number, number, number], max: [1, 1, 1] as [number, number, number] } }) })
const OPENINGS: JobOpening[] = [
  { name: 'in', kind: 'inlet', speed_ms: 6, flow_m3s: null, pressure_pa: null, faces: [face('manifold/air/F1', 1963.5, [0, 0, 0], [-1, 0, 0])] },
  { name: 'left', kind: 'outlet', speed_ms: null, flow_m3s: null, pressure_pa: 0, faces: [face('manifold/air/F4', 1200, [100, 50, 0], [0, 1, 0])] },
  { name: 'right', kind: 'outlet', speed_ms: null, flow_m3s: null, pressure_pa: 0, faces: [face('manifold/air/F5', 1100, [100, -50, 0], [0, -1, 0])] }
]

describe('throughJobOf', () => {
  const job = throughJobOf(flow(), '/work/manifold-air.step', OPENINGS, 6, 14_100, '/cache/cases')

  it('writes protocol 1 of type through: the one body, the identity for a matrix, and what an outside job has no key for left out', () => {
    expect(job).toMatchObject({
      protocol: 1,
      type: 'through',
      items: [{ id: 'manifold', step: '/work/manifold-air.step', matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }],
      air: { density: 1.225, viscosity: 1.5e-5 },
      mesh: 'quick',
      threads: 6,
      run_s: 14_100,
      work_dir: '/cache/cases',
      solver_dir: null
    })
    for (const key of ['wind', 'up', 'ground', 'reference']) expect(job).not.toHaveProperty(key)
  })

  it('has each opening with its name, kind, the one number it gives and its faces', () => {
    expect(job.openings).toEqual(OPENINGS)
    expect(job.openings[0]).toMatchObject({ speed_ms: 6, flow_m3s: null, pressure_pa: null })
  })

  it('is JSON that round-trips', () => {
    expect(JSON.parse(JSON.stringify(job))).toEqual(job)
  })
})

describe('the words of a through result', () => {
  it('says how it settled, the drop and the flow in, and the mesh', () => {
    expect(throughVerdictOf(THROUGH_RESULT)).toBe('Settled: 58.7 Pa lost at 11.8 l/s (normal).')
    expect(throughVerdictOf({ ...THROUGH_RESULT, settled: 'nearly' })).toMatch(/^Nearly settled: /)
    expect(throughVerdictOf({ ...THROUGH_RESULT, mesh: { ...THROUGH_RESULT.mesh, name: 'quick' } })).toBe(
      'Settled: 58.7 Pa lost at 11.8 l/s (quick). Good for comparing, not for a final number.'
    )
  })

  it('adds the flows of every inlet', () => {
    const two = { ...THROUGH_RESULT, openings: [...THROUGH_RESULT.openings, { ...THROUGH_RESULT.openings[0]!, name: 'in2', flow_m3s: 0.002 }] }
    expect(throughVerdictOf(two)).toContain('at 13.8 l/s')
  })

  it('says the drop moved when it did not settle, and nothing when it did', () => {
    expect(throughSettledWords(THROUGH_RESULT)).toBeNull()
    expect(throughSettledWords({ ...THROUGH_RESULT, settled: 'not settled', drop_moved: 0.08 })).toBe(
      'Not settled: the pressure drop still moved by 8 percent over the last fifth of the run, and the worst residual was 0.00008. Do not take the drop as final.'
    )
  })

  it('says slow flow under a Reynolds number of 4000, and not at it', () => {
    expect(slowFlowWords(3999)).toBe('Slow flow: solved as turbulent, the drop may be overstated.')
    expect(slowFlowWords(4000)).toBeNull()
    expect(slowFlowWords(20000)).toBeNull()
  })

  it('says where air came back, past 5 percent of an opening, naming it', () => {
    expect(backFlowWords(THROUGH_RESULT)).toEqual([])
    const back = { ...THROUGH_RESULT, openings: THROUGH_RESULT.openings.map((one) => (one.name === 'right' ? { ...one, back_share: 0.2 } : one)) }
    expect(backFlowWords(back)).toEqual(['Air went the wrong way over 20 percent of outlet "right".'])
  })

  it('has the trust words in the order a person needs them: how it settled, slow flow, back flow, the mesh', () => {
    const bad = { ...THROUGH_RESULT, settled: 'nearly' as const, drop_moved: 0.03, reynolds: 2500, openings: THROUGH_RESULT.openings.map((one) => (one.name === 'right' ? { ...one, back_share: 0.2 } : one)) }
    const said = throughTrustWords(bad)
    expect(said).toHaveLength(4)
    expect(said[0]).toMatch(/^Nearly settled: the pressure drop still moved by 3 percent/)
    expect(said[1]).toMatch(/^Slow flow/)
    expect(said[2]).toMatch(/^Air went the wrong way/)
    expect(said[3]).toMatch(/^Mesh normal: 812340 cells, wall layers on 74 percent of the skin, y\+ from 3 to 120, worst residual 0.00008\.$/)
    expect(throughTrustWords({ ...THROUGH_RESULT, mesh: { ...THROUGH_RESULT.mesh, name: 'quick' } }).at(-1)).toBe('Good for comparing, not for a final number.')
  })
})

describe('placeOf', () => {
  it('is the area, the area-weighted centre of an opening and its normal, which is the faces\' when they are flat', () => {
    expect(placeOf(OPENINGS[0]!)).toEqual({ name: 'in', kind: 'inlet', area_mm2: 1963.5, centre: [0, 0, 0], normal: [-1, 0, 0] })
    const two: JobOpening = { ...OPENINGS[1]!, faces: [face('a', 100, [0, 0, 0]), face('b', 300, [40, 0, 0])] }
    expect(placeOf(two)).toEqual({ name: 'left', kind: 'outlet', area_mm2: 400, centre: [30, 0, 0], normal: [0, 0, 1] })
  })

  it('has no normal for a face that is not flat, and the middle of its box is not needed', () => {
    const round: JobOpening = { ...OPENINGS[1]!, faces: [face('a', 100, [3, 4, 5], null)] }
    expect(placeOf(round)).toEqual({ name: 'left', kind: 'outlet', area_mm2: 100, centre: [3, 4, 5], normal: null })
    const opposed: JobOpening = { ...OPENINGS[1]!, faces: [face('a', 100, [0, 0, 0], [0, 0, 1]), face('b', 100, [0, 0, 0], [0, 0, -1])] }
    expect(placeOf(opposed).normal).toBeNull()
  })
})

describe('what a through record keeps', () => {
  const places = OPENINGS.map((one) => placeOf(one))
  const record = (data: unknown): BuildRecord => ({ item: 's1', number: 3, status: 'ok', data }) as unknown as BuildRecord

  it('is the result less its ramp, the part build and where the openings are, and reads back', () => {
    const data = dataThrough(THROUGH_RESULT, { manifold: 12 }, places)
    expect(data).toMatchObject({ type: THROUGH_ID, parts: { manifold: 12 }, places })
    expect(data.result).not.toHaveProperty('ramp')
    expect(throughOf(record(JSON.parse(JSON.stringify(data))))).toEqual(data)
  })

  it('is null for what is no through record, and for an outside one', () => {
    expect(throughOf(undefined)).toBeNull()
    expect(throughOf(record(undefined))).toBeNull()
    expect(throughOf(record({ type: 'through', result: 3, parts: {}, places: [] }))).toBeNull()
    expect(throughOf(record({ ...dataThrough(THROUGH_RESULT, { manifold: 12 }, places), parts: { manifold: 'last' } }))).toBeNull()
    expect(throughOf(record({ ...dataThrough(THROUGH_RESULT, {}, places), places: [{ name: 'in' }] }))).toBeNull()
    expect(throughOf(record({ ...dataThrough(THROUGH_RESULT, {}, places), result: { ...THROUGH_RESULT, openings: [{ name: 'in' }] } }))).toBeNull()
    expect(throughOf(record({ result: { type: 'outside' }, parts: {}, frames: {}, stand: {} }))).toBeNull()
  })
})
