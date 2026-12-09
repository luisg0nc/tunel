import type { CheckResult, RequirementCheckDef } from '@molda/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { registerChecks } from './checks'
import { registerPrompt } from './prompt'
import { registerWindow, type FlowShown } from './window'
import { solvedRig, type SolvedRig } from './testSolved'
import { FLOW, THROUGH } from './testTorno'
import { MACH_WORDS, machWords, MACH_LIMIT_MS } from './words'
import { registerTools } from './tools/index'

const WORDS = 'Air past Mach 0.3 somewhere: solved as incompressible, do not trust the numbers.'

let r: SolvedRig
let defs: Map<string, RequirementCheckDef>
const handlers: Record<string, (body: unknown, ctx: { project: unknown }) => unknown> = {}
beforeEach(() => {
  r = solvedRig()
  defs = new Map()
  Object.assign(r.ctx.host, { brief: { registerCheck: (def: RequirementCheckDef) => void defs.set(def.id, def) } })
  Object.assign(r.ctx.host.ui, { handle: (op: string, fn: (typeof handlers)[string]) => void (handlers[op] = fn) })
  registerChecks(r.ctx)
  registerWindow(r.ctx)
  registerTools(r.ctx)
  registerPrompt(r.ctx)
})
afterEach(() => {
  vi.unstubAllEnvs()
  r.close()
})

const check = async (id: string, params: object): Promise<CheckResult> => {
  const def = defs.get(id)!
  const { number } = r.records.find((record) => record.status === 'ok')!
  const out = r.ctx.host.builds.out(r.project, 's1', number)!
  return def.run(r.study, z.strictObject(def.input).parse(params), { project: r.project, build: { number, out }, signal: new AbortController().signal })
}
const ask = (): FlowShown => handlers.study!({ item: 's1', build: 1 }, { project: r.project }) as FlowShown
const prompt = async (): Promise<string> => r.contributed[0]!.promptContext!(r.project, 'hello')

describe('the words', () => {
  it('are said for a top speed past 102.9 m/s and for none under it, of either shape', () => {
    expect(MACH_LIMIT_MS).toBe(102.9)
    expect(MACH_WORDS).toBe(WORDS)
    expect(machWords({ air: { speed_max_ms: 103 } })).toBe(WORDS)
    expect(machWords({ air: { speed_max_ms: 102.9 } })).toBeNull()
    expect(machWords({ speed_max_ms: 120 })).toBe(WORDS)
    expect(machWords({ speed_max_ms: 50 })).toBeNull()
    // A result of slice 1 has no air to look at.
    expect(machWords({})).toBeNull()
  })
})

describe('a solve of the air round a thing that went past Mach 0.3', () => {
  beforeEach(() => {
    r.write({ ...FLOW, mesh: 'normal' })
    vi.stubEnv('FAKE_TUNEL_SPEED_MAX', '110')
  })

  it('says nearly settled at best, with the words in the notes and in what the window is told', async () => {
    const { answer } = await r.build()
    expect(answer.verdict).toMatch(/^Nearly settled: drag/)
    expect(answer.problems).toContainEqual({ code: 'mach', severity: 'warning', message: WORDS })
    expect(ask().drawn!.verdict).toMatch(/^Nearly settled/)
    expect(ask().drawn!.trust).toContain(WORDS)
    expect(ask().drawn!.result.settled).toBe('nearly')
  })

  it('leaves a solve that did not settle as it was, and one under the limit alone', async () => {
    vi.stubEnv('FAKE_TUNEL_SETTLED', 'not settled')
    expect((await r.build()).answer.verdict).toMatch(/^Not settled/)
    vi.stubEnv('FAKE_TUNEL_SETTLED', 'settled')
    vi.stubEnv('FAKE_TUNEL_SPEED_MAX', '102')
    const { answer } = await r.build()
    expect(answer.verdict).toMatch(/^Settled/)
    expect((answer.problems ?? []).map((one) => one.code)).not.toContain('mach')
  })

  it('makes a check unchecked, with the words', async () => {
    await r.build()
    expect(await check('drag-under', { n: 50 })).toEqual({ state: 'unchecked', words: WORDS })
    expect(await check('cd-under', { cd: 5 })).toEqual({ state: 'unchecked', words: WORDS })
  })

  it('is said in the prompt and the tools as nearly settled', async () => {
    await r.build()
    expect(await prompt()).toContain('nearly settled, drag')
    expect((await r.tool('studies')).text).toContain('nearly settled')
    const { text } = await r.tool('result', { study: 's1' })
    expect(text).toContain(WORDS)
    expect(text).toMatch(/Nearly settled: /)
  })
})

describe('a solve of air through a part that went past Mach 0.3', () => {
  beforeEach(() => {
    r.write({ ...THROUGH, mesh: 'normal' })
    vi.stubEnv('FAKE_TUNEL_SPEED_MAX', '150')
  })

  it('says nearly settled at best, with the words in the notes and in what the window is told', async () => {
    const { answer } = await r.build()
    expect(answer.verdict).toMatch(/^Nearly settled: 54\.5 Pa lost/)
    expect(answer.problems).toContainEqual({ code: 'mach', severity: 'warning', message: WORDS })
    const { through } = ask()
    expect(through!.result.settled).toBe('nearly')
    expect(through!.trust).toContain(WORDS)
  })

  it('makes both checks unchecked, with the words', async () => {
    await r.build()
    expect(await check('pressure-drop-under', { pa: 80 })).toEqual({ state: 'unchecked', words: WORDS })
    expect(await check('flow-at-least', { l_s: 0.1 })).toEqual({ state: 'unchecked', words: WORDS })
  })

  it('is said in the prompt and the result tool', async () => {
    await r.build()
    expect(await prompt()).toContain('nearly settled, 54.5 Pa lost')
    expect((await r.tool('result', { study: 's1' })).text).toContain(WORDS)
  })
})
