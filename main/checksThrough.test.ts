import type { CheckResult, RequirementCheckDef } from '@molda/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { registerChecks } from './checks'
import { solvedRig, type SolvedRig } from './testSolved'
import { FLOW, THROUGH } from './testTorno'

// The stand-in's rules: the drop is 54.4875 Pa and the flow in 0.6 l/s, shared by the two outlets alike.
let r: SolvedRig
let defs: Map<string, RequirementCheckDef>
beforeEach(() => {
  r = solvedRig()
  defs = new Map()
  Object.assign(r.ctx.host, { brief: { registerCheck: (def: RequirementCheckDef) => void defs.set(def.id, def) } })
  registerChecks(r.ctx)
  r.write({ ...THROUGH, mesh: 'normal' })
})
afterEach(() => {
  vi.unstubAllEnvs()
  r.close()
})

async function check(id: string, params: object = {}): Promise<CheckResult> {
  const def = defs.get(id)!
  const { number } = r.records.find((record) => record.status === 'ok')!
  const out = r.ctx.host.builds.out(r.project, 's1', number)!
  return def.run(r.study, z.strictObject(def.input).parse(params), { project: r.project, build: { number, out }, signal: new AbortController().signal })
}

describe('the checks of air through a part', () => {
  it('are two more, with their own params', () => {
    expect([...defs.keys()].slice(4)).toEqual(['pressure-drop-under', 'flow-at-least'])
    expect(Object.keys(defs.get('pressure-drop-under')!.input)).toEqual(['pa'])
    expect(Object.keys(defs.get('flow-at-least')!.input)).toEqual(['l_s', 'outlet'])
    expect(z.strictObject(defs.get('pressure-drop-under')!.input).safeParse({ pa: 0 }).success).toBe(false)
    expect(z.strictObject(defs.get('flow-at-least')!.input).safeParse({ l_s: 1 }).success).toBe(true)
  })

  it('passes a drop under the limit, and fails one over it, never rounding down what is over', async () => {
    await r.build()
    expect(await check('pressure-drop-under', { pa: 80 })).toMatchObject({ state: 'passing', words: 'Pressure drop 54.5 Pa, under 80 Pa.', value: expect.closeTo(54.4875, 3) })
    expect(await check('pressure-drop-under', { pa: 54.4875 })).toMatchObject({ state: 'passing' })
    expect(await check('pressure-drop-under', { pa: 50 })).toMatchObject({ state: 'failing', words: 'Pressure drop 54.5 Pa, over 50 Pa.' })
  })

  it('says a flow at an outlet, and the whole flow in with no outlet named', async () => {
    await r.build()
    // 0.6 l/s in, half to each outlet.
    expect(await check('flow-at-least', { l_s: 0.2, outlet: 'left' })).toMatchObject({ state: 'passing', words: 'Flow at outlet left 0.3 l/s, at least 0.2 l/s.' })
    expect(await check('flow-at-least', { l_s: 0.4, outlet: 'left' })).toMatchObject({ state: 'failing', words: 'Flow at outlet left 0.3 l/s, under 0.4 l/s.' })
    expect(await check('flow-at-least', { l_s: 0.5 })).toMatchObject({ state: 'passing', words: 'Flow in 0.6 l/s, at least 0.5 l/s.' })
  })

  it('is unchecked for an outlet that the study does not have', async () => {
    await r.build()
    expect(await check('flow-at-least', { l_s: 0.2, outlet: 'top' })).toEqual({ state: 'unchecked', words: 'top is not an outlet of s1: it has left, right.' })
    expect(await check('flow-at-least', { l_s: 0.2, outlet: 'in' })).toMatchObject({ state: 'unchecked' })
  })

  it('is unchecked while the part built since, and for a result that did not settle, and says a nearly settled one', async () => {
    await r.build()
    r.state.behind = ['manifold']
    expect(await check('pressure-drop-under', { pa: 80 })).toEqual({ state: 'unchecked', words: 'Out of date: manifold built since.' })
    r.state.behind = undefined
    vi.stubEnv('FAKE_TUNEL_SETTLED', 'not settled')
    await r.build()
    expect((await check('pressure-drop-under', { pa: 80 })).state).toBe('unchecked')
    vi.stubEnv('FAKE_TUNEL_SETTLED', 'nearly')
    await r.build()
    expect((await check('pressure-drop-under', { pa: 80 })).words).toBe('Pressure drop 54.5 Pa, under 80 Pa (nearly settled).')
  })

  it('says a slow flow beside the drop', async () => {
    vi.stubEnv('FAKE_TUNEL_REYNOLDS', '3000')
    await r.build()
    expect((await check('pressure-drop-under', { pa: 80 })).words).toBe('Pressure drop 54.5 Pa, under 80 Pa (slow flow: may be overstated).')
  })

  it('says the other kind of study is no study for it, in both directions', async () => {
    await r.build()
    expect(await check('drag-under', { n: 5 })).toEqual({ state: 'unchecked', words: 's1 is a study of air through a part: it has no drag, lift or coefficient to check.' })
    r.write({ ...FLOW, mesh: 'normal' })
    await r.build()
    expect(await check('pressure-drop-under', { pa: 80 })).toEqual({ state: 'unchecked', words: 's1 is a study of a thing in the wind: it has no pressure drop or openings to check.' })
    expect((await check('flow-at-least', { l_s: 1 })).state).toBe('unchecked')
  })
})
