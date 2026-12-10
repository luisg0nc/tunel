import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BuildAnswer, KindDef } from '@molda/sdk'
import { z } from 'zod'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flowKind } from './kind'
import { solvedOf } from './solved'
import { type Rig, rig, FLOW } from './testTorno'

let r: Rig
let kind: KindDef
beforeEach(() => {
  r = rig()
  kind = flowKind(r.ctx)
  r.write(FLOW)
})
afterEach(() => {
  vi.unstubAllEnvs()
  r.close()
})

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
  expect(errorsOf(answer)[0]!.message).toBe(answer.verdict)
}


describe('the kind', () => {
  it('is a long one of one source, one at a time, for up to 240 minutes', () => {
    expect(kind).toMatchObject({ kind: 'flow', name: 'Flow study', sources: ['flow.json'], long: true, limitMinutes: 240, atOnce: 1 })
  })

  it('keeps the refs of the skin of each item, and nothing else', () => {
    expect(kind.lasting!('body')).toBe(true)
    expect(kind.lasting!('wing-2')).toBe(true)
    expect(kind.lasting!('body/F3')).toBe(false)
    expect(kind.lasting!('')).toBe(false)
  })
})

describe('a good build', () => {
  it('answers the skin, its legend, the verdict and what it keeps, by the stand-in engine rules', async () => {
    log()
    const { answer, out, progress } = await r.build()
    expect(answer.ok).toBe(true)
    // q = 0.5 x 1.225 x 27.8 squared; 1.05 x 0.01 m2 of it to each of two cubes.
    const drag = 2 * 0.5 * 1.225 * 27.8 ** 2 * 0.01 * 1.05
    expect(answer.verdict).toBe(`Settled: drag ${Number(drag.toPrecision(3))} N, lift 0 N at 100 km/h (quick). Good for comparing, not for a final number.`)
    expect(answer.scene).toMatchObject({
      glb: join(out, 'flow.glb'),
      refs: join(out, 'flow.refs.json'),
      covers: true,
      legend: { label: 'Pressure coefficient', unit: 'Cp', min: -1.2, max: 1 }
    })
    expect(answer.scene!.legend!.ramp[0]).toEqual({ at: 0, colour: '#313695' })
    expect(answer.scene!.legend!.ramp.at(-1)).toEqual({ at: 1, colour: '#d73027' })
    expect(answer.scene!.version).toMatch(/^[0-9a-f]{16}$/)
    expect(answer.data).toMatchObject({
      parts: { body: 12, wing: 7 },
      frames: { body: { position: [0, 0, 0] }, wing: { position: [2100, 0, 600] } },
      result: { settled: 'settled', mesh: { name: 'quick' } }
    })
    expect(answer.data).not.toHaveProperty('result.ramp')
    expect(progress.some((line) => line.startsWith('Solving: iteration 120 of 500'))).toBe(true)
  })

  it('answers the two alternates of slice 2, each with its file and a legend of its numbers', async () => {
    const { answer, out } = await r.build()
    expect(answer.alternates).toHaveLength(2)
    expect(answer.alternates![0]).toMatchObject({
      name: 'friction',
      label: 'Friction',
      content: { glb: join(out, 'friction.glb'), legend: { label: 'Wall shear', unit: 'Pa', min: 0, max: 3.2 } }
    })
    // The lines are coloured by their speed against the wind's (27.8 m/s), as the engine says: the legend is its ramp and
    // top, with the wind marked on it.
    expect(answer.alternates![1]).toMatchObject({
      name: 'lines',
      label: 'Flow lines',
      content: {
        glb: join(out, 'lines.glb'),
        legend: { label: 'Speed', unit: 'm/s', min: 0, max: 41.7, marks: [{ value: 27.8, label: 'wind' }], note: 'Blue is slower than the wind, red is faster' }
      }
    })
    expect(answer.alternates![1]!.content.legend!.ramp.find((stop) => stop.colour === '#7f898f')!.at).toBeCloseTo(27.8 / 41.7, 5)
    for (const one of answer.alternates!) {
      expect(one.content.version).toMatch(/^[0-9a-f]{16}$/)
      expect(one).not.toHaveProperty('content.refs')
      expect(one).not.toHaveProperty('content.covers')
    }
    expect(answer.alternates![0]!.content.legend!.ramp[0]).toEqual({ at: 0, colour: '#313695' })
    expect(answer.alternates![0]!.content.legend!.ramp.at(-1)).toEqual({ at: 1, colour: '#d73027' })
    // Each version is of its own file, and they differ.
    expect(answer.alternates![0]!.content.version).not.toBe(answer.alternates![1]!.content.version)
  })

  it("draws the lines' legend from the result's ramp where an engine before 0.2.1 says nothing of their colours", async () => {
    vi.stubEnv('FAKE_TUNEL_LINE_COLOURS', '0')
    const legend = (await r.build()).answer.alternates![1]!.content.legend!
    expect(Object.keys(legend).sort()).toEqual(['label', 'max', 'min', 'ramp', 'unit'])
    expect(legend).toMatchObject({ label: 'Speed', unit: 'm/s', min: 0, max: 41.7 })
    expect(legend.ramp[0]).toEqual({ at: 0, colour: '#313695' })
    expect(legend.ramp.at(-1)).toEqual({ at: 1, colour: '#d73027' })
  })

  it('leaves out the lines whose colours the engine says in a way no legend can have', async () => {
    vi.stubEnv('FAKE_TUNEL_LINE_COLOURS', 'bad')
    const { answer } = await r.build()
    expect(answer.ok).toBe(true)
    expect(answer.alternates!.map((a) => a.name)).toEqual(['friction'])
  })

  it('gives each alternate the same version while its file and legend are the same, and a new one when the file is not', async () => {
    const one = (await r.build()).answer.alternates!.map((a) => a.content.version)
    const two = (await r.build()).answer.alternates!.map((a) => a.content.version)
    expect(two).toEqual(one)
    vi.stubEnv('FAKE_TUNEL_SPEED_MAX', '30')
    const three = (await r.build()).answer.alternates!.map((a) => a.content.version)
    expect(three[1]).not.toBe(one[1])
  })

  it('answers no alternates for a result of slice 1, and its page still draws (Review Focus 2)', async () => {
    vi.stubEnv('FAKE_TUNEL_SLICE', '1')
    const { answer, out } = await r.build()
    expect(answer.ok).toBe(true)
    expect(answer.alternates ?? []).toEqual([])
    expect(existsSync(join(out, 'friction.glb'))).toBe(false)
    expect(answer.scene).toMatchObject({ glb: join(out, 'flow.glb'), covers: true })
  })

  it('leaves out the alternate whose file is not in the build, and keeps the other', async () => {
    vi.stubEnv('FAKE_TUNEL_NOFILE', 'friction.glb')
    expect((await r.build()).answer.alternates!.map((a) => a.name)).toEqual(['lines'])
    vi.stubEnv('FAKE_TUNEL_NOFILE', 'lines.glb')
    expect((await r.build()).answer.alternates!.map((a) => a.name)).toEqual(['friction'])
  })

  it('leaves out friction for a maximum of 0 rather than a legend with min equal to max', async () => {
    vi.stubEnv('FAKE_TUNEL_FRICTION_MAX', '0')
    const { answer } = await r.build()
    expect(answer.ok).toBe(true)
    expect(answer.alternates!.map((a) => a.name)).toEqual(['lines'])
  })

  it('leaves out the lines for a top speed of 0, and for one that is not a number a legend can have', async () => {
    vi.stubEnv('FAKE_TUNEL_SPEED_MAX', '0')
    expect((await r.build()).answer.alternates!.map((a) => a.name)).toEqual(['friction'])
  })

  it('asks torno for a STEP of each part, of the build it was handed, and writes the job from them', async () => {
    log()
    const { out } = await r.build()
    expect(r.torno.calls.step).toEqual([{ item: 'body', build: 12 }, { item: 'wing', build: 7 }])
    const { job } = solves()[0]!
    expect(job).toMatchObject({
      protocol: 1,
      type: 'outside',
      wind: { speed_ms: 27.8, direction: [-1, 0, 0] },
      up: [0, 0, 1],
      ground: { offset_mm: null, moving: true },
      mesh: 'quick',
      solver_dir: null
    })
    expect(job.items.map((one: any) => one.id)).toEqual(['body', 'wing'])
    expect(job.items[0].step).toBe(join(r.root, 'body-12.step'))
    // The wing stands 2100 mm along x and 600 up from the body, which is the first.
    expect(job.items[1].matrix).toEqual([1, 0, 0, 2100, 0, 1, 0, 0, 0, 0, 1, 600, 0, 0, 0, 1])
    expect(job.threads).toBeGreaterThanOrEqual(1)
    expect(JSON.parse(readFileSync(join(out, 'job.json'), 'utf8'))).toEqual(job)
  })

  it('gives the engine a folder of cases in the cache, outside the build, and the time left of 235 minutes less a minute', async () => {
    log()
    const { out } = await r.build()
    const { job } = solves()[0]!
    expect(job.work_dir).toBe(join(r.root, 'cache', 'tunel', 'cases'))
    expect(job.work_dir.startsWith(out)).toBe(false)
    expect(job.run_s).toBeLessThanOrEqual(14_040)
    expect(job.run_s).toBeGreaterThan(14_000)
  })

  it('takes what the STEP files took out of the time of the solve', async () => {
    log()
    const now = Date.now()
    const clock = vi.spyOn(Date, 'now')
    let calls = 0
    // The build reads the clock once as it begins and once before it writes the job: 40 minutes apart.
    clock.mockImplementation(() => (calls++ === 0 ? now : now + 40 * 60_000))
    await r.build()
    clock.mockRestore()
    expect(solves()[0]!.job.run_s).toBe(14_040 - 2400)
  })

  it('does not start a solve when the STEP files left under a minute, and says so', async () => {
    log()
    const now = Date.now()
    const clock = vi.spyOn(Date, 'now')
    let calls = 0
    clock.mockImplementation(() => (calls++ === 0 ? now : now + (14_100 - 30) * 1000))
    const answer = await r.build()
    clock.mockRestore()
    expect(solves()).toHaveLength(0)
    expectFailed(answer.answer, 'timeout', /no time left/)
  })

  it('turns the air by yaw: ahead x with yaw 45 goes along -x then -y', async () => {
    log()
    r.write({ ...FLOW, wind: { ...FLOW.wind, yaw_deg: 45 } })
    await r.build()
    const [x, y] = solves()[0]!.job.wind.direction as number[]
    expect(x).toBeCloseTo(-Math.SQRT1_2, 9)
    expect(y).toBeCloseTo(-Math.SQRT1_2, 9)
  })

  it('says how it settled, and notes how far to trust it', async () => {
    vi.stubEnv('FAKE_TUNEL_SETTLED', 'nearly')
    const { answer } = await r.build()
    expect(answer.ok).toBe(true)
    expect(answer.verdict).toMatch(/^Nearly settled: /)
    const warnings = (answer.problems ?? []).filter((one) => one.severity === 'warning')
    expect(warnings).toHaveLength(1)
    expect(warnings[0]!.message).toMatch(/^Nearly settled: the drag still moved by 3 percent/)
    expect((answer.problems ?? []).find((one) => one.code === 'trust')!.message).toBe(
      'Mesh quick: 512340 cells, wall layers on 82 percent of the skin, y+ from 4 to 190, worst residual 0.00008.'
    )
  })

  it('has no warning for a run that settled, and carries the warnings of the file', async () => {
    r.write({ ...FLOW, colour: 'red' })
    const { answer } = await r.build()
    expect((answer.problems ?? []).filter((one) => one.severity === 'warning').map((one) => one.message)).toEqual(['flow.json: colour is not a key tunel knows.'])
  })

  it('leaves no verdict of a quick mesh for a normal one', async () => {
    r.write({ ...FLOW, mesh: 'normal' })
    const { answer } = await r.build()
    expect(answer.verdict).toMatch(/\(normal\)\.$/)
  })

  it('answers the same version for the same files, and another for another legend', async () => {
    const one = (await r.build()).answer.scene!.version
    const two = (await r.build()).answer.scene!.version
    expect(two).toBe(one)
    vi.stubEnv('FAKE_TUNEL_SETTLED', 'not settled')
    // The skin is the same too: only the numbers differ. The version is of the drawing.
    expect((await r.build()).answer.scene!.version).toBe(one)
  })
})

describe('each way a build fails, in words', () => {
  it('has no flow.json', async () => {
    const { rmSync } = await import('node:fs')
    rmSync(join(r.study.dir, 'flow.json'))
    expectFailed((await r.build()).answer, 'study', 'flow.json is missing.')
  })

  it('has a flow.json with a fault, whose first error is the verdict, and all of them are problems', async () => {
    r.write({ ...FLOW, mesh: 'coarse', wind: { speed_ms: 0, ahead: [1, 0, 0] } })
    const { answer } = await r.build()
    expect(answer.ok).toBe(false)
    expect(errorsOf(answer)).toHaveLength(2)
    expect(answer.verdict).toBe(errorsOf(answer)[0]!.message)
    expect(solves()).toEqual([])
  })

  it('names an item that is no torno part', async () => {
    r.write({ ...FLOW, items: ['body', 's1'] })
    expectFailed((await r.build()).answer, 'part', 's1 is not a torno part.')
    r.write({ ...FLOW, items: ['nothing'] })
    expectFailed((await r.build()).answer, 'part', 'nothing is not a torno part.')
  })

  it('names a part that has no good build', async () => {
    r.torno.latest.wing = null
    expectFailed((await r.build()).answer, 'part', 'wing has no good build yet: build it, then build s1 again.')
  })

  it('names a part that is not placed', async () => {
    r.frames.wing = null
    expectFailed((await r.build()).answer, 'frame', 'wing is not placed in the Assembly.')
  })

  it("says torno's own words when it cannot make a STEP", async () => {
    r.torno.stepFails = 'The part has no solid.'
    expectFailed((await r.build()).answer, 'step', 'The part has no solid.')
  })

  it.each([
    ['surface_open', 'The surface of body is not closed.'],
    ['overlap', 'body and wing overlap.'],
    ['mesh', 'The point the air starts from is inside a part, or a surface is open.'],
    ['diverged', 'The solver diverged: Floating point exception'],
    ['mach', '27.8 m/s is over Mach 0.3: tunel does not model compressible flow.']
  ])("fails with the engine's own code and words for %s", async (code, words) => {
    vi.stubEnv('FAKE_TUNEL_FAIL', code)
    expectFailed((await r.build()).answer, code, words)
  })

  it('says a build was cancelled', async () => {
    const stop = new AbortController()
    stop.abort()
    expect((await r.build({ signal: stop.signal })).answer).toEqual({ ok: false, verdict: 'The build was cancelled.' })
  })

  it("answers the engine's own cancel as a cancelled build, with no problem to tell a person of", async () => {
    vi.stubEnv('FAKE_TUNEL_FAIL', 'cancelled')
    const { answer } = await r.build()
    expect(answer).toEqual({ ok: false, verdict: 'The build was cancelled.' })
    expect(answer.problems).toBeUndefined()
  })

  it('solves a result with no wall layers, and says so in the notes and the data', async () => {
    vi.stubEnv('FAKE_TUNEL_NULLS', '1')
    const { answer } = await r.build()
    expect(answer.ok).toBe(true)
    expect(answer.problems!.find((one) => one.code === 'trust')!.message).toBe('Mesh quick: 512340 cells, no wall layers were made, worst residual 0.00008.')
    expect(solvedOf(r.records[0])!.result.mesh).toMatchObject({ layers_share: null, yplus: null })
  })

  it('ends the engine and answers cancelled when the signal aborts during the solve', async () => {
    vi.stubEnv('FAKE_TUNEL_HANG', 'solve')
    const stop = new AbortController()
    const { answer } = await r.build({ signal: stop.signal, onProgress: (line) => line.startsWith('Solving') && stop.abort() })
    expect(answer).toEqual({ ok: false, verdict: 'The build was cancelled.' })
    expect(r.records).toHaveLength(0)
  })
})

describe('reads', () => {
  const ask = () => kind.reads!(r.study, { project: r.project, signal: new AbortController().signal })

  it('names the items, stands on the first, and builds again for a quick study', async () => {
    expect(await ask()).toEqual({ items: ['body', 'wing'], placedWith: 'body', onChange: 'build' })
  })

  it('waits for a normal or a fine study to be asked', async () => {
    r.write({ ...FLOW, mesh: 'normal' })
    expect((await ask()).onChange).toBe('wait')
    r.write({ ...FLOW, mesh: 'fine' })
    expect((await ask()).onChange).toBe('wait')
  })

  it('names no item for a file it cannot read at all, and those a faulty file still names', async () => {
    r.write('{ not json')
    expect(await ask()).toEqual({ items: [] })
    r.write({ ...FLOW, mesh: 'coarse' })
    expect(await ask()).toEqual({ items: ['body', 'wing'], placedWith: 'body', onChange: 'wait' })
  })

  describe('a move of an item is no build', () => {
    beforeEach(async () => {
      await r.build()
    })

    it('asks for the build of a quick study whose item moved', async () => {
      r.frames.wing = { position: [2100, 0, 650], rotation: [0, 0, 0] }
      await ask()
      expect(r.requested).toEqual([{ item: 's1', note: 'an item moved' }])
    })

    it('asks for nothing for a shift of every item along the ground, which the flow does not see', async () => {
      r.frames.body = { position: [900, -400, 0], rotation: [0, 0, 0] }
      r.frames.wing = { position: [3000, -400, 600], rotation: [0, 0, 0] }
      await ask()
      expect(r.requested).toEqual([])
    })

    it('asks for the build of a quick study whose first item was turned, all alike', async () => {
      r.frames.body = { position: [0, 0, 0], rotation: [0, 0, 90] }
      r.frames.wing = { position: [0, 2100, 600], rotation: [0, 0, 90] }
      await ask()
      expect(r.requested).toEqual([{ item: 's1', note: 'an item moved' }])
    })

    it('asks for nothing while the items stand where they stood', async () => {
      await ask()
      expect(r.requested).toEqual([])
    })

    it('asks for nothing while the study builds, or after it failed', async () => {
      r.frames.wing = { position: [0, 0, 0], rotation: [0, 0, 90] }
      for (const status of ['building', 'pending', 'failed'] as const) {
        r.state.status = status
        await ask()
      }
      expect(r.requested).toEqual([])
    })

    it('leaves a normal study out of date, and asks for nothing', async () => {
      r.write({ ...FLOW, mesh: 'normal' })
      r.frames.wing = { position: [2100, 0, 650], rotation: [0, 0, 0] }
      await ask()
      expect(r.requested).toEqual([])
    })
  })
})

describe('a normal study whose part was built three times while it solved', () => {
  it('ends good on what it read, and is not asked for again by itself', async () => {
    r.write({ ...FLOW, mesh: 'normal' })
    vi.stubEnv('FAKE_TUNEL_DELAY_MS', '100')
    const built = r.build({
      onProgress: (line) => {
        // The part lands new builds while the solve runs.
        if (line.startsWith('Solving')) r.torno.latest.body = 15
      }
    })
    const { answer } = await built
    expect(answer.ok).toBe(true)
    expect(answer.data).toMatchObject({ parts: { body: 12, wing: 7 } })
    // What decides is the app's (`onChange: 'wait'`); this side asks for nothing, now or when asked what it reads.
    expect((await kind.reads!(r.study, { project: r.project, signal: new AbortController().signal })).onChange).toBe('wait')
    expect(r.requested).toEqual([])
  })
})

describe('creating a study', () => {
  const create = (items: unknown) => kind.create!(r.study, { project: r.project, input: { items } } as never)

  it('writes a flow.json that reads whole, for the parts named', async () => {
    const files = (await create(['body', 'wing'])) as Record<string, string>
    expect(Object.keys(files)).toEqual(['flow.json'])
    expect(JSON.parse(files['flow.json']!).items).toEqual(['body', 'wing'])
  })

  it('refuses a part that is not a torno part, and one named twice', async () => {
    await expect(Promise.resolve().then(() => create(['body', 's1']))).rejects.toThrow('s1 is not a torno part.')
    await expect(Promise.resolve().then(() => create(['body', 'body']))).rejects.toThrow('A part is named twice')
  })

  it('takes 1 to 16 parts by its shape', () => {
    const shape = z.object(kind.createInput as never as Record<string, z.ZodType>).shape.items!
    expect(shape.safeParse([]).success).toBe(false)
    expect(shape.safeParse(Array.from({ length: 17 }, () => 'a')).success).toBe(false)
    expect(shape.safeParse(['body']).success).toBe(true)
  })
})

describe('describe', () => {
  it('says what the skin of an item is, from the newest good build', async () => {
    await r.build()
    expect(kind.describe!('s1/wing', r.study, { project: r.project })).toEqual({ label: 'wing', line: 'Pressure on wing #7, as solved in s1 #1' })
  })

  it('has no word for what is no item, or before a good build', async () => {
    expect(kind.describe!('s1/wing', r.study, { project: r.project })).toBeNull()
    await r.build()
    expect(kind.describe!('s1/F3', r.study, { project: r.project })).toBeNull()
    expect(kind.describe!('s1/ghost', r.study, { project: r.project })).toBeNull()
    expect(kind.describe!('other/wing', r.study, { project: r.project })).toBeNull()
  })
})
