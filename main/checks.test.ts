import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CheckResult, RequirementCheckDef } from '@molda/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { atLeast, atMost, registerChecks } from './checks'
import type { Result } from './protocol'
import { solvedRig, type SolvedRig } from './testSolved'
import { FLOW } from './testTorno'

// The stand-in's rules: each cube drags q x 0.01 x 1.05 with q = 0.5 x 1.225 x 27.8 squared, so 4.97 N on its own, 9.94 N
// for two, and a lift of 0. A quick study's cd is the total over q x its area (20 000 mm2 measured for two): 1.05.
const ONE = 0.5 * 1.225 * 27.8 ** 2 * 0.01 * 1.05

let r: SolvedRig
let defs: Map<string, RequirementCheckDef>
beforeEach(() => {
  r = solvedRig()
  defs = new Map()
  Object.assign(r.ctx.host, { brief: { registerCheck: (def: RequirementCheckDef) => void defs.set(def.id, def) } })
  registerChecks(r.ctx)
  r.write({ ...FLOW, mesh: 'normal' })
})
afterEach(() => {
  vi.unstubAllEnvs()
  r.close()
})

/** Runs a check on the newest good build of `s1`, as the app does. */
async function check(id: string, params: object = {}): Promise<CheckResult> {
  const def = defs.get(id)!
  const { number } = r.records.find((record) => record.status === 'ok')!
  const out = r.ctx.host.builds.out(r.project, 's1', number)!
  return def.run(r.study, z.strictObject(def.input).parse(params), { project: r.project, build: { number, out }, signal: new AbortController().signal })
}

const resultOf = (out: string): Result => JSON.parse(readFileSync(join(out, 'result.json'), 'utf8'))

describe('the checks', () => {
  it('are four, of a study in the wind, with the params each takes and an optional item', () => {
    expect([...defs.keys()].slice(0, 4)).toEqual(['drag-under', 'downforce-at-least', 'lift-at-least', 'cd-under'])
    for (const def of defs.values()) {
      expect(def.kind).toBe('flow')
      expect(def.name).not.toBe('')
      expect(def.description).not.toBe('')
    }
    expect([...defs.values()].slice(0, 4).map((def) => Object.keys(def.input))).toEqual([['n', 'item'], ['n', 'item'], ['n', 'item'], ['cd', 'item']])
    expect(z.strictObject(defs.get('drag-under')!.input).safeParse({ n: 0 }).success).toBe(false)
    expect(z.strictObject(defs.get('drag-under')!.input).safeParse({ n: 5 }).success).toBe(true)
    expect(z.strictObject(defs.get('cd-under')!.input).safeParse({ cd: -1 }).success).toBe(false)
    expect(z.strictObject(defs.get('lift-at-least')!.input).safeParse({ n: 5, item: 3 }).success).toBe(false)
  })
})

describe('the words of a figure that must not read as the limit', () => {
  it('rounds a largest figure up and a least figure down, to three figures', () => {
    expect(atMost(350.04)).toBe('351')
    expect(atMost(350)).toBe('350')
    expect(atMost(0.3551)).toBe('0.356')
    expect(atLeast(79.96)).toBe('79.9')
    expect(atLeast(80)).toBe('80')
    expect(atLeast(-1.2341)).toBe('-1.24')
    expect(atLeast(0)).toBe('0')
  })
})

describe('drag-under', () => {
  it('passes under the limit and fails over it, in words', async () => {
    await r.build()
    expect(await check('drag-under', { n: 20 })).toEqual({ state: 'passing', words: 'Drag 9.95 N, under 20 N.', value: expect.closeTo(2 * ONE, 6) })
    expect(await check('drag-under', { n: 9 })).toEqual({ state: 'failing', words: 'Drag 9.95 N, over 9 N.', value: expect.closeTo(2 * ONE, 6) })
  })

  // Review Focus 3: "under" reads as at most.
  it('passes at exactly the limit, and fails a hair over it, and says a figure over the limit as over it', async () => {
    await r.build()
    const total = resultOf(r.ctx.host.builds.out(r.project, 's1', 1)!).forces.total.drag_n
    expect((await check('drag-under', { n: total })).state).toBe('passing')
    expect((await check('drag-under', { n: total - 1e-9 })).state).toBe('failing')
    // 9.9407 against 9.93: the drag is said as 9.95, so that it never reads as 9.94 over 9.94.
    expect((await check('drag-under', { n: 9.93 })).words).toBe('Drag 9.95 N, over 9.93 N.')
  })

  it('reads the drag of one item when it is named, and the total when it is not', async () => {
    await r.build()
    expect(await check('drag-under', { n: 6, item: 'body' })).toMatchObject({ state: 'passing', words: 'Drag of body 4.98 N, under 6 N.' })
    expect(await check('drag-under', { n: 4.9, item: 'wing' })).toMatchObject({ state: 'failing', words: 'Drag of wing 4.98 N, over 4.9 N.' })
  })
})

describe('lift and downforce', () => {
  /** A build whose lift is `lift` newtons along up, in all and for each item, by editing what the engine left. */
  async function withLift(lift: number): Promise<void> {
    await r.build()
    const { number } = r.records.find((record) => record.status === 'ok')!
    const out = r.ctx.host.builds.out(r.project, 's1', number)!
    const result = resultOf(out)
    for (const f of [result.forces.total, ...Object.values(result.forces.items)]) f.lift_n = lift
    result.forces.items.wing!.lift_n = lift / 2
    writeFileSync(join(out, 'result.json'), JSON.stringify(result))
  }

  it('says a downforce that is enough and one that is not, and a negative one that is a lift', async () => {
    await withLift(-88)
    expect(await check('downforce-at-least', { n: 80 })).toMatchObject({ state: 'passing', words: 'Downforce 88 N, at least 80 N.' })
    expect(await check('downforce-at-least', { n: 90 })).toMatchObject({ state: 'failing', words: 'Downforce 88 N, under 90 N.' })
    expect(await check('downforce-at-least', { n: 44, item: 'wing' })).toMatchObject({ state: 'passing', words: 'Downforce of wing 44 N, at least 44 N.' })
    await withLift(25)
    expect(await check('downforce-at-least', { n: 5 })).toMatchObject({ state: 'failing', words: 'Downforce -25 N, under 5 N.' })
  })

  it('says a lift that is enough and one that is not', async () => {
    await withLift(25)
    expect(await check('lift-at-least', { n: 20 })).toMatchObject({ state: 'passing', words: 'Lift 25 N, at least 20 N.' })
    expect(await check('lift-at-least', { n: 30 })).toMatchObject({ state: 'failing', words: 'Lift 25 N, under 30 N.' })
  })

  it('passes at exactly the limit and fails a hair under it, and never rounds a figure up to the limit it is under', async () => {
    await withLift(79.96)
    expect((await check('lift-at-least', { n: 79.96 })).state).toBe('passing')
    expect((await check('lift-at-least', { n: 79.96 + 1e-9 })).state).toBe('failing')
    // 79.96 against 80: the words may not say 80 under 80.
    expect(await check('lift-at-least', { n: 80 })).toMatchObject({ state: 'failing', words: 'Lift 79.9 N, under 80 N.' })
  })
})

describe('cd-under', () => {
  it('passes under the coefficient and fails over it, at the edge too, with three figures that are not rounded down', async () => {
    await r.build()
    const cd = resultOf(r.ctx.host.builds.out(r.project, 's1', 1)!).forces.total.cd
    expect(cd).toBeCloseTo(1.05, 6)
    expect(await check('cd-under', { cd: 1.2 })).toMatchObject({ state: 'passing', words: 'Cd 1.05, under 1.2.', value: expect.closeTo(1.05, 6) })
    expect(await check('cd-under', { cd: 1 })).toMatchObject({ state: 'failing', words: 'Cd 1.05, over 1.' })
    expect((await check('cd-under', { cd })).state).toBe('passing')
    expect((await check('cd-under', { cd: cd - 1e-9 })).state).toBe('failing')
  })

  it('reads the coefficient of an item, by the area the study used', async () => {
    await r.build()
    const answer = await check('cd-under', { cd: 3, item: 'body' })
    // Half of the total's 1.05: the cube's drag over the dynamic pressure and the 20 000 mm2 the study measured.
    expect(answer.state).toBe('passing')
    expect(answer.words).toMatch(/^Cd of body 0\.52[56], under 3\.$/)
  })
})

describe('what stands in the way', () => {
  it('says an item that is not in the study, naming it, as unchecked', async () => {
    await r.build()
    expect(await check('drag-under', { n: 20, item: 'tail' })).toEqual({ state: 'unchecked', words: 'tail is not an item of s1: it has body, wing.' })
  })

  // Review Focus 3.
  it.each([
    ['not settled', 'not settled', /^Not settled: the drag still moved by 8 percent over the last fifth of the run, and the worst residual was 0\.00008\. Do not take the forces as final\.$/],
    ['nearly settled', 'nearly', null]
  ])('for a result that is %s', async (_name, settled, words) => {
    vi.stubEnv('FAKE_TUNEL_SETTLED', settled)
    await r.build()
    const answer = await check('drag-under', { n: 20 })
    if (words) {
      expect(answer.state).toBe('unchecked')
      expect(answer.words).toMatch(words)
      expect(answer).not.toHaveProperty('value')
    } else {
      expect(answer).toMatchObject({ state: 'passing', words: 'Drag 9.95 N, under 20 N (nearly settled).' })
      expect(await check('drag-under', { n: 1 })).toMatchObject({ state: 'failing', words: 'Drag 9.95 N, over 1 N (nearly settled).' })
    }
  })

  it('is unchecked, with why, when the items stand elsewhere than when it was solved', async () => {
    await r.build()
    r.frames.wing = { position: [2100, 0, 650], rotation: [0, 0, 0] }
    expect(await check('drag-under', { n: 20 })).toEqual({ state: 'unchecked', words: 'Out of date: an item moved.' })
  })

  it('is unchecked when an item was built since, for a study that waits to be asked', async () => {
    await r.build()
    r.state.behind = ['body']
    expect(await check('cd-under', { cd: 2 })).toEqual({ state: 'unchecked', words: 'Out of date: body built since.' })
  })

  it('says it is out of date before it says it did not settle', async () => {
    vi.stubEnv('FAKE_TUNEL_SETTLED', 'not settled')
    await r.build()
    r.frames.wing = { position: [2100, 0, 650], rotation: [0, 0, 0] }
    expect((await check('drag-under', { n: 20 })).words).toMatch(/^Out of date: /)
  })

  it('says it has no good build to read when the record is not there, and when what it solved cannot be read', async () => {
    await r.build()
    const def = defs.get('drag-under')!
    const out = r.ctx.host.builds.out(r.project, 's1', 1)!
    const run = (number: number) => def.run(r.study, { n: 20 } as never, { project: r.project, build: { number, out }, signal: new AbortController().signal })
    expect(await run(9)).toEqual({ state: 'unchecked', words: 'No good build yet.' })
    r.records[0]!.data = { not: 'a result' }
    expect(await run(1)).toEqual({ state: 'unchecked', words: 'What s1 #1 solved cannot be read.' })
  })

  it('reads the forces of an item the record left out for its size, from result.json', async () => {
    await r.build()
    const kept = r.records[0]!.data as { dropped?: number; result: Result }
    kept.result.forces.items = { body: kept.result.forces.items.body! }
    kept.dropped = 1
    expect(await check('drag-under', { n: 6, item: 'wing' })).toMatchObject({ state: 'passing', words: 'Drag of wing 4.98 N, under 6 N.' })
  })
})
