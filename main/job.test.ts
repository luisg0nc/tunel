import type { Frame } from '@molda/sdk'
import { describe, expect, it } from 'vitest'
import { DEADLINE_S, GRACE_S, jobOf, runSeconds } from './job'
import { type OutsideFlow, readFlow } from './study'

const flow = (over: Record<string, unknown> = {}) => {
  const { flow, problems } = readFlow(JSON.stringify({ format: 1, items: ['body', 'wing'], wind: { speed_ms: 27.8, ahead: [1, 0, 0] }, ground: { at: 'lowest', moving: true }, ...over }))
  expect(problems).toEqual([])
  return flow as OutsideFlow
}
const frames: Record<string, Frame> = { body: { position: [0, 0, 0], rotation: [0, 0, 0] }, wing: { position: [100, 0, 0], rotation: [0, 0, 0] } }
const steps = { body: '/work/body.step', wing: '/work/wing.step' }

describe('jobOf', () => {
  it('writes protocol 1: the items in order, each with its step and the matrix into the first, in millimetres', () => {
    const job = jobOf(flow(), frames, steps, 6, 14_100, '/cache/cases')
    expect(job.protocol).toBe(1)
    expect(job.type).toBe('outside')
    expect(job.items).toEqual([
      { id: 'body', step: '/work/body.step', matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] },
      { id: 'wing', step: '/work/wing.step', matrix: [1, 0, 0, 100, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }
    ])
  })

  it('has the air go the other way from ahead, and up as the first item sees it', () => {
    const job = jobOf(flow(), frames, steps, 6, 14_100, '/cache/cases')
    expect(job.wind).toEqual({ speed_ms: 27.8, direction: [-1, 0, 0], ahead: [1, 0, 0] })
    expect(job.up).toEqual([0, 0, 1])
  })

  it('gives the way the thing travels as the study has it, whatever yaw and pitch do to the air', () => {
    const made = flow()
    const yawed = jobOf({ ...made, wind: { ...made.wind, yaw_deg: 30, pitch_deg: 10 } }, frames, steps, 6, 14_100, '/cache/cases').wind
    expect(yawed.ahead).toEqual([1, 0, 0])
    expect(yawed.direction).not.toEqual([-1, 0, 0])
    expect(Math.hypot(...yawed.ahead)).toBeCloseTo(1, 12)
  })

  it('has yaw turn the air: ahead x with yaw 90 is air along -y', () => {
    // A file takes 45 degrees at most, so the study is built here.
    const made = flow()
    const [x, y, z] = jobOf({ ...made, wind: { ...made.wind, yaw_deg: 90 } }, frames, steps, 6, 14_100, '/cache/cases').wind.direction
    expect([x, y, z].map((n) => Math.round(n * 1e9) / 1e9 + 0)).toEqual([0, -1, 0])
  })

  it("gives the wind and up in the first item's frame when the first is turned 90 degrees about z", () => {
    const turned = { ...frames, body: { position: [0, 0, 0], rotation: [0, 0, 90] } satisfies Frame }
    const job = jobOf(flow(), turned, steps, 6, 14_100, '/cache/cases')
    // The project's -x is the first item's +y... Rz(90) turns the item's x onto the project's y, so a project's -x is the item's +y.
    expect(job.wind.direction.map((n) => Math.round(n * 1e9) / 1e9 + 0)).toEqual([0, 1, 0])
    expect(job.up.map((n) => Math.round(n * 1e9) / 1e9 + 0)).toEqual([0, 0, 1])
    // The thing's way, along the project's +x, is the first item's -y.
    expect(job.wind.ahead.map((n) => Math.round(n * 1e9) / 1e9 + 0)).toEqual([0, -1, 0])
    expect(job.items[1]!.matrix.map((n) => Math.round(n * 1e9) / 1e9 + 0)).toEqual([0, 1, 0, 0, -1, 0, 0, -100, 0, 0, 1, 0, 0, 0, 0, 1])
  })

  it('puts the ground at the lowest point (null) or at a height, as the first item sees it, and moving as said', () => {
    expect(jobOf(flow(), frames, steps, 6, 14_100, '/cache/cases').ground).toEqual({ offset_mm: null, moving: true })
    const high = { ...frames, body: { position: [0, 0, 250], rotation: [0, 0, 0] } satisfies Frame }
    // A road 40 mm under the project's origin is 290 mm under an item that stands at z = 250.
    expect(jobOf(flow({ ground: { at: -40, moving: false } }), high, steps, 6, 14_100, '/cache/cases').ground).toEqual({ offset_mm: -290, moving: false })
  })

  it('has no ground for free air', () => {
    expect(jobOf(flow({ ground: null }), frames, steps, 6, 14_100, '/cache/cases').ground).toBeNull()
  })

  it("passes the air, the mesh, the reference, the threads and the engine's run time on", () => {
    const job = jobOf(flow({ air: { density: 1.1, viscosity: 2e-5 }, mesh: 'fine', reference: { area_mm2: 2e6, length_mm: 4000 } }), frames, steps, 12, 14_100, '/cache/cases')
    expect(job).toMatchObject({ air: { density: 1.1, viscosity: 2e-5 }, mesh: 'fine', reference: { area_mm2: 2e6, length_mm: 4000 }, threads: 12, run_s: 14_100, work_dir: '/cache/cases', solver_dir: null })
  })

  it('writes the run time and the folder of cases it is given', () => {
    expect(jobOf(flow(), frames, steps, 6, 9000, '/elsewhere/cases')).toMatchObject({ run_s: 9000, work_dir: '/elsewhere/cases' })
  })

  it('gives a solve what is left of 235 minutes, less a minute, after the time the STEP files took', () => {
    expect(DEADLINE_S).toBe(235 * 60)
    expect(GRACE_S).toBe(60)
    expect(runSeconds(0)).toBe(14_040)
    expect(runSeconds(600.7)).toBe(13_439)
    // Under a minute left is no time to start one.
    expect(runSeconds(14_100 - 59)).toBeLessThan(GRACE_S)
  })

  it('has pitch lift the nose: the air has a part along up, and the thing still goes along ahead', () => {
    const made = flow()
    const job = jobOf({ ...made, wind: { ...made.wind, pitch_deg: 30 } }, frames, steps, 6, 14_100, '/cache/cases')
    expect(job.wind.direction[2]).toBeCloseTo(0.5, 12)
    expect(job.wind.ahead).toEqual([1, 0, 0])
  })
})
