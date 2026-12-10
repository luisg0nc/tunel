import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BuildAnswer, KindDef } from '@molda/sdk'
import { z } from 'zod'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flowKind } from './kind'
import { throughOf } from './solved'
import { readFlow } from './study'
import { type Rig, rig, THROUGH } from './testTorno'

let r: Rig
let kind: KindDef
beforeEach(() => {
  r = rig()
  kind = flowKind(r.ctx)
  r.write(THROUGH)
})
afterEach(() => {
  vi.unstubAllEnvs()
  r.close()
})

const F1 = 'manifold/air/F1'
const F4 = 'manifold/air/F4'
const F5 = 'manifold/air/F5'
const F9 = 'manifold/air/F9'

const log = () => vi.stubEnv('FAKE_TUNEL_LOG', join(r.root, 'engine.log'))
const solves = (): Array<{ argv: string[]; job: any }> => {
  const file = join(r.root, 'engine.log')
  return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line)).filter((run) => run.argv[0] === 'solve') : []
}
const errorsOf = (answer: BuildAnswer) => (answer.problems ?? []).filter((one) => (one.severity ?? 'error') === 'error')

/** A failed build with one error: its words, which are the verdict, and its code. */
function expectFailed(answer: BuildAnswer, code: string, words: string | RegExp): void {
  expect(answer.ok).toBe(false)
  expect(errorsOf(answer)).toHaveLength(1)
  expect(errorsOf(answer)[0]!.code).toBe(code)
  if (typeof words === 'string') expect(answer.verdict).toBe(words)
  else expect(answer.verdict).toMatch(words)
}

describe('a good build of air through a part', () => {
  it('answers the skin, the pressure legend in Pa, the verdict and what it keeps, by the stand-in engine rules', async () => {
    log()
    const { answer, out, progress } = await r.build()
    expect(answer.ok).toBe(true)
    // 6 m/s through 100 mm2 is 0.6 l/s; the outlets share it, each at 3 m/s: 60 Pa in, 5.51 Pa total out.
    expect(answer.verdict).toBe('Settled: 54.5 Pa lost at 0.6 l/s (quick). Good for comparing, not for a final number.')
    expect(answer.scene).toMatchObject({
      glb: join(out, 'flow.glb'),
      refs: join(out, 'flow.refs.json'),
      covers: true,
      legend: { label: 'Pressure', unit: 'Pa', min: -12, max: 60 }
    })
    expect(answer.scene!.legend!.ramp[0]).toEqual({ at: 0, colour: '#313695' })
    expect(answer.scene!.version).toMatch(/^[0-9a-f]{16}$/)
    expect(answer.data).toMatchObject({ type: 'through', parts: { manifold: 12 }, result: { type: 'through', drop_pa: 54.4875 } })
    expect(answer.data).not.toHaveProperty('result.ramp')
    const kept = throughOf({ data: JSON.parse(JSON.stringify(answer.data)) } as never)!
    expect(kept.places.map((one) => [one.name, one.kind, one.area_mm2, one.centre, one.normal])).toEqual([
      ['in', 'inlet', 100, [5, 5, 1], [0, 0, 1]],
      ['left', 'outlet', 100, [5, 5, 4], [0, 0, 1]],
      ['right', 'outlet', 100, [5, 5, 5], [0, 0, 1]]
    ])
    expect(progress.some((line) => line.startsWith('Solving: iteration 120 of 500, pressure drop 54 Pa'))).toBe(true)
  })

  it('answers the two alternates as an outside study does, when their files are there', async () => {
    const { answer, out } = await r.build()
    expect(answer.alternates!.map((one) => [one.name, one.content.glb])).toEqual([
      ['friction', join(out, 'friction.glb')],
      ['lines', join(out, 'lines.glb')]
    ])
    expect(answer.alternates![0]!.content.legend).toMatchObject({ label: 'Wall shear', unit: 'Pa', max: 3.2 })
    // Through a part there is no wind: the lines run from still air to the fastest, with no mark and no note.
    const lines = answer.alternates![1]!.content.legend!
    expect(lines).toMatchObject({ label: 'Speed', unit: 'm/s', min: 0 })
    expect(lines.max).toBeGreaterThan(0)
    expect(lines).not.toHaveProperty('marks')
    expect(lines).not.toHaveProperty('note')
    expect(lines.ramp.map((stop) => stop.colour)).toEqual(['#2a4c9c', '#2f8db8', '#3aa98a', '#e2b42c', '#d6452a'])
  })

  it("asks torno for the STEP of the one body alone, of the build it was handed, and its faces by the carried refs", async () => {
    log()
    await r.build()
    expect(r.torno.calls.step).toEqual([{ item: 'manifold', build: 12, parts: ['air'] }])
    expect(r.torno.calls.face).toEqual([{ ref: F1, build: 12 }, { ref: F4, build: 12 }, { ref: F5, build: 12 }])
    const { job } = solves()[0]!
    expect(job).toMatchObject({
      protocol: 1,
      type: 'through',
      items: [{ id: 'manifold', step: join(r.root, 'manifold-12.step'), matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }],
      air: { density: 1.225, viscosity: 1.5e-5 },
      mesh: 'quick',
      solver_dir: null
    })
    expect(job.work_dir).toBe(join(r.root, 'cache', 'tunel', 'cases'))
    expect(job.openings.map((one: any) => [one.name, one.kind, one.speed_ms, one.pressure_pa])).toEqual([['in', 'inlet', 6, null], ['left', 'outlet', null, 0], ['right', 'outlet', null, 0]])
    expect(job.openings[0].faces).toEqual([{ ref: F1, area: 100, centre: [5, 5, 1], normal: [0, 0, 1] }])
    for (const key of ['wind', 'up', 'ground', 'reference']) expect(job).not.toHaveProperty(key)
  })

  it('carries the faces to the build it solves, and tells the engine the faces as they are there', async () => {
    log()
    r.torno.latest.manifold = 14
    r.torno.likes = { [F4]: F9 }
    await r.build()
    expect(r.torno.calls.carry).toEqual([{ refs: [F1, F4, F5], from: 12, to: 14 }])
    expect(solves()[0]!.job.openings[1].faces[0].ref).toBe(F9)
    expect(r.refsFile()).toEqual({ first: 12, of: 14, faces: { [F1]: F1, [F4]: F9, [F5]: F5 } })
  })

  it('says how it settled and how far to trust it, in the notes', async () => {
    vi.stubEnv('FAKE_TUNEL_SETTLED', 'nearly')
    vi.stubEnv('FAKE_TUNEL_REYNOLDS', '2500')
    vi.stubEnv('FAKE_TUNEL_BACK', 'right:0.2')
    const { answer } = await r.build()
    expect(answer.verdict).toMatch(/^Nearly settled: 54\.5 Pa lost at 0\.6 l\/s/)
    const notes = (answer.problems ?? []).map((one) => [one.code, one.severity, one.message])
    expect(notes).toContainEqual(['settled', 'warning', expect.stringMatching(/^Nearly settled: the pressure drop still moved by 3 percent/)])
    expect(notes).toContainEqual(['slow-flow', 'warning', 'Slow flow: solved as turbulent, the drop may be overstated.'])
    expect(notes).toContainEqual(['back-flow', 'warning', 'Air went the wrong way over 20 percent of outlet "right".'])
    expect(notes).toContainEqual(['trust', 'info', expect.stringMatching(/^Mesh quick: 512340 cells/)])
  })

  it('has no note of slow flow at the Reynolds number the example makes, nor of settling when it settled', async () => {
    const { answer } = await r.build()
    expect((answer.problems ?? []).map((one) => one.code)).toEqual(['trust'])
  })

  it('carries the warnings of the file', async () => {
    const { of_build: _o, ...none } = THROUGH
    r.write(none)
    const { answer } = await r.build()
    expect(answer.ok).toBe(true)
    expect((answer.problems ?? []).some((one) => one.severity === 'warning' && one.message.includes('no of_build'))).toBe(true)
  })
})

describe('each way a build of air through a part fails, in words', () => {
  it('names the face that has no like in the new build, and the opening it is in, and solves nothing (Review Focus 2)', async () => {
    log()
    r.torno.latest.manifold = 14
    r.torno.likes = { [F4]: null }
    const { answer } = await r.build()
    expectFailed(answer, 'openings', 'The outlet "left" names manifold/air/F4, which has no like in manifold #14. Name the face again, or set of_build to a build that has it.')
    expect(solves()).toEqual([])
    expect(r.torno.calls.step).toEqual([])
  })

  it('refuses an inlet whose flow over its faces is air past Mach 0.3, with its speed, and solves nothing', async () => {
    log()
    // 0.02 m3/s through the inlet's 100 mm2 is 200 m/s; the speed the file gives is held in readFlow, a flow here, by the faces' area.
    r.write({ ...THROUGH, mesh: 'normal', inlets: [{ name: 'in', faces: ['manifold/air/F1'], flow_m3s: 0.02 }] })
    const { answer } = await r.build()
    expectFailed(answer, 'mach', 'The inlet "in" takes 0.02 m3/s through 100 mm2: air at about 200 m/s, past Mach 0.3 (102 m/s). Give a smaller flow, or name larger faces.')
    expect(solves()).toEqual([])
    r.write({ ...THROUGH, mesh: 'normal', inlets: [{ name: 'in', faces: ['manifold/air/F1'], flow_m3s: 0.005 }] })
    expect((await r.build()).answer.ok).toBe(true)
  })

  it('names every lost face as a problem, the first as the verdict', async () => {
    r.torno.latest.manifold = 14
    r.torno.likes = { [F1]: null, [F5]: null }
    const { answer } = await r.build()
    expect(answer.ok).toBe(false)
    expect(answer.verdict).toContain('The inlet "in" names manifold/air/F1')
    expect(errorsOf(answer).map((one) => one.message)).toEqual([
      answer.verdict,
      'The outlet "right" names manifold/air/F5, which has no like in manifold #14. Name the face again, or set of_build to a build that has it.'
    ])
  })

  it('says the build the faces are of is no longer kept', async () => {
    r.torno.latest.manifold = 14
    r.gone.add(12)
    const { answer } = await r.build()
    expectFailed(answer, 'openings', 'manifold #12, which the faces are of, is no longer kept: name the faces again from a newer build and set of_build.')
  })

  it('names a face torno knows no face by', async () => {
    r.torno.faces = { [F4]: null }
    const { answer } = await r.build()
    expectFailed(answer, 'openings', 'The outlet "left" names manifold/air/F4, which is not a face of manifold #12.')
  })

  it('names a body the part has not, and the bodies it has', async () => {
    r.write({ ...THROUGH, body: 'duct', inlets: [{ name: 'in', faces: ['manifold/duct/F1'], speed_ms: 6 }], outlets: [{ name: 'out', faces: ['manifold/duct/F4'], pressure_pa: 0 }] })
    const { answer } = await r.build()
    expectFailed(answer, 'body', 'manifold has no body "duct": its bodies are body, air.')
    expect(r.torno.calls.step).toEqual([])
  })

  it('names an item that is no torno part, and a part with no good build', async () => {
    r.write({ ...THROUGH, items: ['s1'], inlets: [{ name: 'in', faces: ['s1/air/F1'], speed_ms: 6 }], outlets: [{ name: 'out', faces: ['s1/air/F4'], pressure_pa: 0 }] })
    expectFailed((await r.build()).answer, 'part', 's1 is not a torno part.')
    r.write(THROUGH)
    r.torno.latest.manifold = null
    expectFailed((await r.build()).answer, 'part', 'manifold has no good build yet: build it, then build s1 again.')
  })

  it('has the faults of the file as its problems, the first error as the verdict', async () => {
    r.write({ ...THROUGH, outlets: [{ name: 'in', faces: [F4], flow_m3s: 0.001 }], inlets: [{ name: 'in', faces: [F1], flow_m3s: 0.002 }] })
    const { answer } = await r.build()
    expect(answer.ok).toBe(false)
    expect(answer.verdict).toBe('flow.json: outlets[0].name: each opening has a name of its own, and "in" is taken.')
    expect(errorsOf(answer).length).toBe(2)
  })

  it("says torno's own words when it cannot make the STEP", async () => {
    r.torno.stepFails = 'The body has no solid.'
    expectFailed((await r.build()).answer, 'step', 'The body has no solid.')
  })

  it("says the engine's own words and code for an opening it cannot find, and a point it cannot find", async () => {
    vi.stubEnv('FAKE_TUNEL_FAIL', 'openings')
    expectFailed((await r.build()).answer, 'openings', 'The inlet "in" names a face that is not on the body.')
    vi.stubEnv('FAKE_TUNEL_FAIL', 'inside')
    expectFailed((await r.build()).answer, 'inside', 'No point inside the air was found.')
  })

  it('answers cancelled when the signal aborts, and when the engine says so', async () => {
    const ac = new AbortController()
    ac.abort()
    expect((await r.build({ signal: ac.signal })).answer).toEqual({ ok: false, verdict: 'The build was cancelled.' })
    vi.stubEnv('FAKE_TUNEL_FAIL', 'cancelled')
    expect((await r.build()).answer).toEqual({ ok: false, verdict: 'The build was cancelled.' })
  })
})

describe('reads, creating and describing a through study', () => {
  it('names the one item, stands on it, and builds again only for a quick study, with no watch on where it stands', async () => {
    expect(await kind.reads!(r.study, { project: r.project } as never)).toEqual({ items: ['manifold'], placedWith: 'manifold', onChange: 'build' })
    r.write({ ...THROUGH, mesh: 'normal' })
    expect(await kind.reads!(r.study, { project: r.project } as never)).toMatchObject({ onChange: 'wait' })
    expect(r.sent).toEqual([])
    expect(r.requested).toEqual([])
  })

  it('creates a through study from one part, whose file reads whole with the build the faces are of', async () => {
    const files = (await kind.create!(r.study, { project: r.project, input: { items: ['manifold'], type: 'through' } } as never)) as Record<string, string>
    const { flow, problems } = readFlow(files['flow.json']!)
    expect(problems).toEqual([])
    expect(flow).toMatchObject({ type: 'through', items: ['manifold'], body: 'air', of_build: 12 })
  })

  it('refuses a through study of two parts, and of a part that is not torno', async () => {
    const make = (items: string[]) => Promise.resolve().then(() => kind.create!(r.study, { project: r.project, input: { items, type: 'through' } } as never))
    await expect(make(['manifold', 'body'])).rejects.toThrow('A through study is of one part.')
    await expect(make(['s1'])).rejects.toThrow('s1 is not a torno part.')
  })

  it('still creates an outside study when no type is said, or outside is', async () => {
    for (const input of [{ items: ['body'] }, { items: ['body'], type: 'outside' }]) {
      const files = (await kind.create!(r.study, { project: r.project, input } as never)) as Record<string, string>
      expect(readFlow(files['flow.json']!).flow!.type).toBe('outside')
    }
  })

  it('takes a type of outside or through by its shape', () => {
    const shape = z.object(kind.createInput as never as Record<string, z.ZodType>)
    expect(shape.safeParse({ items: ['a'], type: 'through' }).success).toBe(true)
    expect(shape.safeParse({ items: ['a'] }).success).toBe(true)
    expect(shape.safeParse({ items: ['a'], type: 'inside' }).success).toBe(false)
  })

  it('says what the skin of the part is, from the newest good build', async () => {
    await r.build()
    expect(kind.describe!('manifold', r.study, { project: r.project })).toBeNull()
    expect(kind.describe!('s1/manifold', r.study, { project: r.project })).toMatchObject({ label: 'manifold', line: 'Pressure on manifold #12, as solved in s1 #1' })
  })
})
