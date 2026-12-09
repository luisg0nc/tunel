import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { carried, studyRefs } from './refs'
import { readFlow, type ThroughFlow } from './study'
import { type Rig, rig, THROUGH } from './testTorno'

let r: Rig
beforeEach(() => void (r = rig()))
afterEach(() => r.close())

const F1 = 'manifold/air/F1'
const F4 = 'manifold/air/F4'
const F5 = 'manifold/air/F5'
const F9 = 'manifold/air/F9'
const F11 = 'manifold/air/F11'
const F20 = 'manifold/air/F20'

const flow = (over: Record<string, unknown> = {}): ThroughFlow => readFlow(JSON.stringify({ ...THROUGH, ...over })).flow as ThroughFlow
/** The study with its second outlet on these faces. */
const rightOn = (faces: string[], over: Record<string, unknown> = {}): ThroughFlow => flow({ outlets: [THROUGH.outlets[0], { name: 'right', faces, pressure_pa: 0 }], ...over })
const carry = (to: number, of: ThroughFlow = flow()) => carried(r.ctx, r.project, of, r.study, { number: to, out: `/b/${to}` }, { signal: new AbortController().signal })
const ALL = { [F1]: F1, [F4]: F4, [F5]: F5 }

describe('studyRefs', () => {
  it('lists the faces of every opening, each once', () => {
    expect(studyRefs(flow())).toEqual([F1, F4, F5])
    expect(studyRefs(flow({ outlets: [{ name: 'left', faces: [F4, F5], pressure_pa: 0 }, { name: 'right', faces: [F9], pressure_pa: 0 }] }))).toEqual([F1, F4, F5, F9])
  })
})

describe('carried', () => {
  it('asks torno nothing on the build the faces are of', async () => {
    expect(await carry(12)).toEqual({ faces: ALL, were: ALL, from: { [F1]: 12, [F4]: 12, [F5]: 12 }, first: 12, gone: null })
    expect(r.torno.calls.carry).toEqual([])
    expect(r.refsFile()).toEqual({ first: 12, of: 12, faces: ALL })
  })

  it('carries from of_build, and writes the faces as of the build it carried to', async () => {
    r.torno.likes = { [F5]: F9 }
    expect(await carry(14)).toMatchObject({ faces: { [F1]: F1, [F5]: F9 }, from: { [F1]: 12, [F5]: 12 } })
    expect(r.torno.calls.carry).toEqual([{ refs: [F1, F4, F5], from: 12, to: 14 }])
    expect(r.refsFile()).toEqual({ first: 12, of: 14, faces: { [F1]: F1, [F4]: F4, [F5]: F9 } })
  })

  it('goes one step at a time, never from of_build again', async () => {
    r.torno.likes = { [F5]: F9 }
    await carry(14)
    r.torno.likes = { [F9]: F11 }
    expect(await carry(15)).toMatchObject({ faces: { [F5]: F11 }, were: { [F5]: F9 }, from: { [F5]: 14 } })
    expect(r.torno.calls.carry).toEqual([
      { refs: [F1, F4, F5], from: 12, to: 14 },
      { refs: [F1, F4, F9], from: 14, to: 15 }
    ])
    await carry(15)
    expect(r.torno.calls.carry).toHaveLength(2)
  })

  it('starts all of them again when of_build changes', async () => {
    await carry(14)
    await carry(15, flow({ of_build: 13 }))
    expect(r.torno.calls.carry[1]).toEqual({ refs: [F1, F4, F5], from: 13, to: 15 })
    expect(r.refsFile()).toEqual({ first: 13, of: 15, faces: ALL })
  })

  it('carries on from where the faces got to when flow.json changes but of_build does not, though that build is gone', async () => {
    r.torno.likes = { [F5]: F9 }
    await carry(14)
    r.gone.add(12)
    r.torno.likes = {}
    expect(await carry(15, flow({ mesh: 'fine' }))).toMatchObject({ faces: { [F5]: F9 }, from: { [F5]: 14 }, gone: null })
    expect(r.torno.calls.carry[1]).toEqual({ refs: [F1, F4, F9], from: 14, to: 15 })
  })

  it.each<[string, string[]]>([
    ['new', [F5, F20]],
    ['renamed', [F20]]
  ])('starts a %s ref from of_build, and carries the others from where they got to', async (_what, faces) => {
    r.torno.likes = { [F5]: F9 }
    await carry(14)
    r.torno.likes = { [F20]: F11 }
    const told = await carry(15, rightOn(faces))
    expect(told.faces[F20]).toBe(F11)
    expect(told.from).toMatchObject({ [F1]: 14, [F20]: 12 })
    expect(r.torno.calls.carry.slice(1)).toEqual([
      { refs: expect.arrayContaining([F1]), from: 14, to: 15 },
      { refs: [F20], from: 12, to: 15 }
    ])
    expect(r.refsFile()).toMatchObject({ first: 12, of: 15, faces: { [F20]: F11 } })
  })

  it('moves none of them when a new ref has no like', async () => {
    await carry(14)
    const before = r.refsFile()
    r.torno.likes = { [F20]: null }
    expect(await carry(15, rightOn([F5, F20]))).toMatchObject({ faces: { [F1]: F1, [F20]: null }, from: { [F1]: 14, [F20]: 12 } })
    expect(r.refsFile()).toEqual(before)
  })

  it('says the build of a new ref is gone', async () => {
    await carry(14)
    r.gone.add(12)
    expect(await carry(15, rightOn([F5, F20]))).toMatchObject({ gone: 12 })
    expect(r.torno.calls.carry).toHaveLength(1)
  })

  it('takes the build at hand when no of_build is said, and carries from it later', async () => {
    const none = flow({ of_build: undefined })
    expect(await carry(12, none)).toMatchObject({ first: 12 })
    await carry(14, none)
    expect(r.torno.calls.carry).toEqual([{ refs: [F1, F4, F5], from: 12, to: 14 }])
  })

  it('keeps a renumbered face when flow.json changes with no of_build', async () => {
    const none = flow({ of_build: undefined })
    await carry(12, none)
    r.torno.likes = { [F5]: F9 }
    await carry(14, none)
    expect(await carry(14, flow({ of_build: undefined, mesh: 'fine' }))).toMatchObject({ faces: { [F5]: F9 }, first: 12 })
    expect(r.refsFile()).toEqual({ first: 12, of: 14, faces: { [F1]: F1, [F4]: F4, [F5]: F9 } })
  })

  it('starts a new ref, with no of_build, from the first build taken', async () => {
    const none = flow({ of_build: undefined })
    await carry(12, none)
    await carry(14, none)
    await carry(14, rightOn([F5, F20], { of_build: undefined }))
    expect(r.torno.calls.carry[1]).toEqual({ refs: [F20], from: 12, to: 14 })
  })

  it('stays at the build the faces are of when one has no like, and asks for no other', async () => {
    r.torno.likes = { [F5]: null }
    expect(await carry(14)).toMatchObject({ faces: { [F1]: F1, [F5]: null }, from: { [F5]: 12 }, gone: null })
    expect(r.refsFile()).toEqual({ first: 12, of: 12, faces: ALL })
    expect(r.torno.calls.face).toEqual([])
    // A later build that has it again is carried to from where the faces still are.
    r.torno.likes = {}
    await carry(15)
    expect(r.torno.calls.carry[1]).toMatchObject({ from: 12, to: 15 })
  })

  it('says a build whose folder is gone, without asking torno', async () => {
    r.gone.add(12)
    expect(await carry(14)).toMatchObject({ faces: { [F1]: null, [F5]: null }, from: { [F5]: 12 }, gone: 12 })
    expect(r.torno.calls.carry).toEqual([])
    expect(r.refsFile()).toMatchObject({ of: 12 })
  })

  it('asks torno once for each face, in one call', async () => {
    await carry(14, flow({ outlets: [{ name: 'left', faces: [F4, F5], pressure_pa: 0 }] }))
    expect(r.torno.calls.carry[0]!.refs).toEqual([F1, F4, F5])
  })
})
