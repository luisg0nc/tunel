import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openingsFor } from './faces'
import { readFlow, type ThroughFlow } from './study'
import { type Rig, rig, squareFace, THROUGH } from './testTorno'

let r: Rig
beforeEach(() => void (r = rig()))
afterEach(() => r.close())

const F1 = 'manifold/air/F1'
const F4 = 'manifold/air/F4'
const F5 = 'manifold/air/F5'
const F9 = 'manifold/air/F9'

const flow = (over: Record<string, unknown> = {}): ThroughFlow => readFlow(JSON.stringify({ ...THROUGH, ...over })).flow as ThroughFlow
const now = (f: ThroughFlow) => Object.fromEntries([...f.inlets, ...f.outlets].flatMap((one) => one.faces).map((ref) => [ref, ref]))
const openings = (f = flow(), map = now(f)) => openingsFor(r.torno.api, r.project, 14, f, map, new AbortController().signal)

describe('openingsFor', () => {
  it("answers each opening with its faces as torno tells them: area, centre and a flat face's normal", async () => {
    const told = (await openings()) as unknown as { openings: Array<{ faces: unknown[] }> }
    expect(told.openings).toEqual([
      { name: 'in', kind: 'inlet', speed_ms: 6, flow_m3s: null, pressure_pa: null, faces: [{ ref: F1, area: 100, centre: [5, 5, 1], normal: [0, 0, 1] }] },
      { name: 'left', kind: 'outlet', speed_ms: null, flow_m3s: null, pressure_pa: 0, faces: [{ ref: F4, area: 100, centre: [5, 5, 4], normal: [0, 0, 1] }] },
      { name: 'right', kind: 'outlet', speed_ms: null, flow_m3s: null, pressure_pa: 0, faces: [{ ref: F5, area: 100, centre: [5, 5, 5], normal: [0, 0, 1] }] }
    ])
    expect(r.torno.calls.face).toEqual([{ ref: F1, build: 14 }, { ref: F4, build: 14 }, { ref: F5, build: 14 }])
  })

  it('gives a face that is not flat no normal and its box instead', async () => {
    const { normal: _n, ...round } = squareFace(4)
    r.torno.faces = { [F4]: { ...round, type: 'cylinder', box: { min: [0, 0, 0], max: [10, 10, 8] } } }
    const told = (await openings()) as unknown as { openings: Array<{ faces: Array<Record<string, unknown>> }> }
    expect(told.openings[1]!.faces[0]).toEqual({ ref: F4, area: 100, centre: [5, 5, 4], normal: null, box: { min: [0, 0, 0], max: [10, 10, 8] } })
    // A flat face has no box in the job.
    expect(told.openings[0]!.faces[0]).not.toHaveProperty('box')
  })

  it('asks for the faces where they are now, and tells them by those refs', async () => {
    const told = (await openings(flow(), { [F1]: F1, [F4]: F9, [F5]: F5 })) as unknown as { openings: Array<{ faces: Array<{ ref: string }> }> }
    expect(r.torno.calls.face.map((one) => one.ref)).toEqual([F1, F9, F5])
    expect(told.openings[1]!.faces[0]!.ref).toBe(F9)
  })

  it('takes the faces of an opening as one list, each asked of torno once', async () => {
    const f = flow({ outlets: [{ name: 'left', faces: [F4, F5], pressure_pa: 0 }] })
    const told = (await openings(f)) as unknown as { openings: Array<{ faces: unknown[] }> }
    expect(told.openings[1]!.faces).toHaveLength(2)
    // Two refs that carry to one face are that face once.
    const same = (await openings(f, { [F1]: F1, [F4]: F4, [F5]: F4 })) as unknown as { openings: Array<{ faces: unknown[] }> }
    expect(same.openings[1]!.faces).toHaveLength(1)
    expect(r.torno.calls.face.filter((one) => one.ref === F4)).toHaveLength(2)
  })

  it('names the opening and the face torno knows no face by', async () => {
    r.torno.faces = { [F4]: null }
    expect(await openings()).toEqual({ failed: `The outlet "left" names ${F4}, which is not a face of manifold #14.` })
    r.torno.faces = { [F1]: null }
    expect(await openings()).toEqual({ failed: `The inlet "in" names ${F1}, which is not a face of manifold #14.` })
  })

  it('refuses two openings that come to one face on this build, naming both', async () => {
    const told = await openings(flow(), { [F1]: F1, [F4]: F4, [F5]: F1 })
    expect(told).toEqual({ failed: `The inlet "in" and the outlet "right" are both ${F1} on manifold #14: a face is in one opening only.` })
  })

  it("fails in torno's words", async () => {
    r.torno.api.face = async () => {
      throw new Error('torno moved body for display')
    }
    expect(await openings()).toEqual({ failed: 'torno moved body for display' })
  })
})
