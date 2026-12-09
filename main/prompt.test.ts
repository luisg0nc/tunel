import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerPrompt } from './prompt'
import { solvedRig, type SolvedRig } from './testSolved'
import { FLOW } from './testTorno'

let r: SolvedRig
beforeEach(() => {
  r = solvedRig()
  registerPrompt(r.ctx)
  r.write({ ...FLOW, mesh: 'normal' })
})
afterEach(() => {
  vi.unstubAllEnvs()
  r.close()
})

const prompt = async (): Promise<string> => r.contributed[0]!.promptContext!(r.project, 'hello')

describe('the prompt', () => {
  it('is one contribution, and says nothing with no study', async () => {
    expect(r.contributed).toHaveLength(1)
    r.items.splice(0, r.items.length)
    expect(await prompt()).toBe('')
  })

  it('says a study that was never built, with its items', async () => {
    expect(await prompt()).toBe('s1 (body, wing): not solved yet')
  })

  it('says one that failed', async () => {
    r.torno.latest.wing = null
    await r.build()
    expect(await prompt()).toBe('s1 (body, wing): not solved yet, #1 failed')
  })

  it('says a solved one: how it settled, the forces, the speed, the mesh and the build', async () => {
    await r.build()
    expect(await prompt()).toBe('s1 (body, wing): settled, drag 9.94 N, lift 0 N at 100 km/h, normal (#1)')
  })

  it('says it is out of date, and what it was', async () => {
    await r.build()
    r.state.behind = ['wing']
    expect(await prompt()).toBe('s1 (body, wing): out of date (wing built since), was settled, drag 9.94 N, lift 0 N at 100 km/h, normal (#1)')
  })

  it('says a failure after a good build', async () => {
    await r.build()
    r.torno.latest.body = null
    await r.build()
    expect(await prompt()).toMatch(/\(#1\); #2 failed$/)
  })

  it('names five studies at most, and counts the rest', async () => {
    const study = r.study
    for (let i = 2; i <= 7; i++) r.items.push({ ...study, id: `s${i}` })
    const lines = (await prompt()).split('\n')
    expect(lines).toHaveLength(5)
    expect(lines[4]).toBe('And 3 more studies: tunel_studies lists them.')
  })

  it('loses the lines of an area that fails, and none of the others', async () => {
    r.ctx.lines.push(async () => {
      throw new Error('broken')
    })
    r.ctx.lines.push(async () => ['one more line'])
    expect((await prompt()).split('\n').at(-1)).toBe('one more line')
  })
})
