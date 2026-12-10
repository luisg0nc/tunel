import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BuildAnswer, KindDef } from '@molda/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flowKind } from './kind'
import { outOfDateThrough, throughOf } from './solved'
import { readFlow } from './study'
import { PARTS, type Rig, rig } from './testTorno'

let r: Rig
let kind: KindDef
beforeEach(() => {
  r = rig()
  kind = flowKind(r.ctx)
  r.write(PARTS)
})
afterEach(() => {
  vi.unstubAllEnvs()
  r.close()
})

const F1 = 'manifold/air/F1'
const P2 = 'pipe/air/F2'
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

const log = () => vi.stubEnv('FAKE_TUNEL_LOG', join(r.root, 'engine.log'))
const solves = (): Array<{ argv: string[]; job: any }> => {
  const file = join(r.root, 'engine.log')
  return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line)).filter((run) => run.argv[0] === 'solve') : []
}
const errorsOf = (answer: BuildAnswer) => (answer.problems ?? []).filter((one) => (one.severity ?? 'error') === 'error')

function expectFailed(answer: BuildAnswer, code: string, words: string): void {
  expect(answer.ok).toBe(false)
  expect(errorsOf(answer)).toHaveLength(1)
  expect(errorsOf(answer)[0]!.code).toBe(code)
  expect(answer.verdict).toBe(words)
}

describe('a build of air through several parts', () => {
  it('asks for the STEP of each air body and each face of its own part, and joins them as the parts stand', async () => {
    log()
    const { answer } = await r.build()
    expect(answer.ok).toBe(true)
    expect(r.torno.calls.step).toEqual([
      { item: 'manifold', build: 12, parts: ['air'] },
      { item: 'pipe', build: 4, parts: ['air'] }
    ])
    expect(r.torno.calls.face).toEqual([{ ref: F1, build: 12 }, { ref: P2, build: 4 }])
    const { job } = solves()[0]!
    expect(job.items).toEqual([
      { id: 'manifold', step: join(r.root, 'manifold-12.step'), matrix: IDENTITY },
      { id: 'pipe', step: join(r.root, 'pipe-4.step'), matrix: [1, 0, 0, 200, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }
    ])
    expect(job.openings.map((one: any) => one.faces)).toEqual([
      [{ ref: F1, item: 'manifold', area: 100, centre: [5, 5, 1], normal: [0, 0, 1] }],
      [{ ref: P2, item: 'pipe', area: 100, centre: [5, 5, 2], normal: [0, 0, 1] }]
    ])
  })

  it('keeps the build of each part, where each stood, and what crossed where they meet', async () => {
    const { answer } = await r.build()
    const kept = throughOf({ data: JSON.parse(JSON.stringify(answer.data)) } as never)!
    expect(kept.parts).toEqual({ manifold: 12, pipe: 4 })
    expect(kept.frames).toEqual({ manifold: r.frames.manifold, pipe: r.frames.pipe })
    expect(kept.result.meets).toEqual([{ a: 'manifold', b: 'pipe', area_mm2: 100, flow_m3s: 0.0006, pressure_pa: 30, total_pa: 35 }])
    // The outlet is on the pipe: its arrow stands where the pipe puts it, in the study's frame.
    expect(kept.places.map((one) => [one.name, one.centre])).toEqual([
      ['in', [5, 5, 1]],
      ['out', [205, 5, 2]]
    ])
  })

  it("carries each part's faces from its own build, and keeps them apart", async () => {
    r.torno.latest.pipe = 6
    r.torno.likes = { [P2]: 'pipe/air/F7' }
    log()
    await r.build()
    expect(r.torno.calls.carry).toEqual([{ refs: [P2], from: 4, to: 6 }])
    expect(solves()[0]!.job.openings[1].faces[0]).toMatchObject({ ref: 'pipe/air/F7', item: 'pipe' })
    expect(r.refsFile('refs.pipe.json')).toEqual({ first: 4, of: 6, faces: { [P2]: 'pipe/air/F7' } })
    expect(r.refsFile('refs.manifold.json')).toEqual({ first: 12, of: 12, faces: { [F1]: F1 } })
  })

  it("takes the first part's faces on from a study of it alone", async () => {
    r.write({ ...PARTS, items: ['manifold'], of_build: 12, outlets: [{ name: 'out', faces: ['manifold/air/F2'], pressure_pa: 0 }] })
    r.torno.latest.manifold = 14
    r.torno.likes = { [F1]: 'manifold/air/F3' }
    await r.build()
    r.torno.likes = {}
    r.torno.calls.carry = []
    r.write({ ...PARTS, of_build: { pipe: 4 } })
    log()
    await r.build()
    // F1 is where the study of one part got it to, on 14: nothing is carried again from a build that may be gone.
    expect(r.torno.calls.carry).toEqual([])
    expect(solves()[0]!.job.openings[0].faces[0].ref).toBe('manifold/air/F3')
  })

  it('names the part with no build named, and still solves', async () => {
    r.write({ ...PARTS, of_build: { manifold: 12 } })
    const { answer } = await r.build()
    expect(answer.ok).toBe(true)
    expect(answer.problems).toContainEqual({ code: 'study', severity: 'warning', message: expect.stringContaining('no of_build for pipe') })
  })

  it("draws the joined air as the first part's one node, and describes it as the air of both", async () => {
    const { answer } = await r.build()
    expect(answer.scene?.covers).toBe(true)
    expect(kind.describe!('s1/manifold', r.study, { project: r.project })).toMatchObject({
      label: 'manifold',
      line: 'Pressure on the air of manifold #12 and pipe #4, joined, as solved in s1 #1'
    })
  })
})

describe('each way a build of air through several parts fails, in words', () => {
  it('names a part that is not placed, and solves nothing', async () => {
    log()
    r.frames.pipe = null
    expectFailed((await r.build()).answer, 'frame', 'pipe is not placed in the Assembly: the air of several parts is joined as they stand.')
    expect(solves()).toEqual([])
  })

  it('names a part with no such body, and a part with no good build', async () => {
    r.write({ ...PARTS, body: { manifold: 'air', pipe: 'bore' }, outlets: [{ name: 'out', faces: ['pipe/bore/F2'], pressure_pa: 0 }] })
    expectFailed((await r.build()).answer, 'body', 'pipe has no body "bore": its bodies are air.')
    expect(r.torno.calls.step).toEqual([])
    r.write(PARTS)
    r.torno.latest.pipe = null
    expectFailed((await r.build()).answer, 'part', 'pipe has no good build yet: build it, then build s1 again.')
  })

  it("names the lost face with the part and build it has no like in", async () => {
    r.torno.latest.pipe = 6
    r.torno.likes = { [P2]: null }
    expectFailed(
      (await r.build()).answer,
      'openings',
      'The outlet "out" names pipe/air/F2, which has no like in pipe #6. Name the face again, or set of_build to a build that has it.'
    )
  })

  it("says the engine's words when the air of the parts does not meet", async () => {
    vi.stubEnv('FAKE_TUNEL_FAIL', 'apart')
    expectFailed(
      (await r.build()).answer,
      'apart',
      'manifold and pipe do not touch: their air is 3 mm apart. Move one in the Assembly so that the two meet at a face.'
    )
  })
})

describe('reading, making and dating a study through several parts', () => {
  it('stands on the first part, and watches where the parts stand', async () => {
    expect(await kind.reads!(r.study, { project: r.project } as never)).toEqual({ items: ['manifold', 'pipe'], placedWith: 'manifold', onChange: 'build' })
    r.frames.pipe = { position: [210, 0, 0], rotation: [0, 0, 0] }
    await kind.reads!(r.study, { project: r.project } as never)
    expect(r.sent.filter(([event]) => event === 'moved')).toEqual([['moved', { project: 'p1', item: 's1' }]])
  })

  it('builds a quick study again when a part moves against another, and not when all move together', async () => {
    await r.build()
    await kind.reads!(r.study, { project: r.project } as never)
    r.frames.manifold = { position: [50, 0, 0], rotation: [0, 0, 90] }
    r.frames.pipe = { position: [50, 200, 0], rotation: [0, 0, 90] }
    await kind.reads!(r.study, { project: r.project } as never)
    expect(r.requested).toEqual([])
    r.frames.pipe = { position: [50, 210, 0], rotation: [0, 0, 90] }
    await kind.reads!(r.study, { project: r.project } as never)
    expect(r.requested).toEqual([{ item: 's1', note: 'an item moved' }])
  })

  it('is out of date when a part moved against another or is not placed, and not when all moved together', async () => {
    await r.build()
    const solved = throughOf(r.records[0])
    expect(outOfDateThrough(r.ctx, r.project, 's1', solved)).toBeNull()
    r.frames.manifold = { position: [0, 500, 0], rotation: [0, 0, 0] }
    r.frames.pipe = { position: [200, 500, 0], rotation: [0, 0, 0] }
    expect(outOfDateThrough(r.ctx, r.project, 's1', solved)).toBeNull()
    r.frames.pipe = { position: [200, 500, 5], rotation: [0, 0, 0] }
    expect(outOfDateThrough(r.ctx, r.project, 's1', solved)).toBe('an item moved')
    r.state.behind = ['pipe']
    expect(outOfDateThrough(r.ctx, r.project, 's1', solved)).toBe('pipe built since; an item moved')
    r.frames.pipe = null
    expect(outOfDateThrough(r.ctx, r.project, 's1', solved)).toBe('pipe built since; pipe not placed now')
  })

  it('makes a study through two parts, with the build of each, and refuses a fifth', async () => {
    const make = (items: string[]) => Promise.resolve().then(() => kind.create!(r.study, { project: r.project, input: { items, type: 'through' } } as never))
    const files = (await make(['manifold', 'pipe'])) as Record<string, string>
    const { flow, problems } = readFlow(files['flow.json']!)
    expect(problems).toEqual([])
    expect(flow).toMatchObject({
      items: ['manifold', 'pipe'],
      body: 'air',
      builds: { manifold: 12, pipe: 4 },
      inlets: [{ faces: ['manifold/air/F1'] }],
      outlets: [{ faces: ['pipe/air/F2'] }]
    })
    await expect(make(['manifold', 'pipe', 'body', 'wing', 's1'])).rejects.toThrow('A study through joins the air of at most 4 parts.')
  })
})
