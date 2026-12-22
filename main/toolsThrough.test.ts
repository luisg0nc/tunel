import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerPrompt } from './prompt'
import { solvedRig, type SolvedRig } from './testSolved'
import { PARTS, THROUGH } from './testTorno'
import { registerTools } from './tools/index'

let r: SolvedRig
beforeEach(() => {
  r = solvedRig()
  registerTools(r.ctx)
  registerPrompt(r.ctx)
  r.write({ ...THROUGH, mesh: 'normal' })
})
afterEach(() => {
  vi.unstubAllEnvs()
  r.close()
})

const prompt = async (): Promise<string> => r.contributed[0]!.promptContext!(r.project, 'hello')

describe('studies, of air through a part', () => {
  it('says one that was never built, with its part', async () => {
    expect((await r.tool('studies')).text).toBe('s1: manifold, not solved yet.')
  })

  it('says a solved one in a line: the build, how it settled, the drop and the flow, the outlets and the mesh', async () => {
    await r.build()
    expect((await r.tool('studies')).text).toBe('s1: manifold #12; settled; 54.5 Pa lost at 0.6 l/s; 1 inlet, 2 outlets; normal mesh (s1 #1).')
  })

  it('says it is out of date when the part built since, and a failure after a good build', async () => {
    await r.build()
    r.state.behind = ['manifold']
    expect((await r.tool('studies')).text).toContain(' Out of date: manifold built since.')
    r.state.behind = undefined
    r.torno.latest.manifold = null
    await r.build()
    expect((await r.tool('studies')).text).toContain(' #2 failed: manifold has no good build yet')
  })

  it('lists it when asked for its part', async () => {
    expect((await r.tool('studies', { part: 'manifold' })).text).toContain('s1:')
  })
})

describe('result, of air through a part', () => {
  it('says what a good build found, with how it settled first and the openings after', async () => {
    await r.build()
    const { text } = await r.tool('result', { study: 's1' })
    const lines = text.split('\n')
    expect(lines[0]).toBe('s1 #1 solved manifold #12.')
    expect(lines[1]).toBe('It is of the project as it is.')
    expect(lines[2]).toMatch(/^Settled: the residuals ended at p 0\.00008, U 0\.00003, k 0\.00002, omega 0\.00001, and the pressure drop moved 0\.4 percent over the last fifth of the 412 iterations\.$/)
    expect(text).toContain('Pressure drop 54.5 Pa: the inlets\' flow-weighted total pressure less the outlets\'.')
    expect(text).toContain('Flow in 0.6 l/s. Reynolds number at the inlet 120000.')
    expect(text).toContain('in (inlet): 0.6 l/s at 6 m/s, static 38 Pa, total 60 Pa, air back over 0 percent of it')
    expect(text).toContain('left (outlet): 0.3 l/s at 3 m/s, static 0 Pa, total 5.51 Pa, 50 percent of what leaves')
    expect(text).toContain('right (outlet): 0.3 l/s at 3 m/s, static 0 Pa, total 5.51 Pa, 50 percent of what leaves')
    expect(text).toContain('Pressure on the walls from -12 to 60 Pa. Solver v2606.')
    expect(text).toContain('Mesh normal: 3000000 cells')
    expect(text).toContain('Not modelled: heat, compressible flow, unsteady flow and fans or other moving parts.')
    expect(text).not.toContain('Wind')
    expect(text).not.toContain('drag')
  })

  it('says why it is not to be trusted: not settled, slow, and air coming back', async () => {
    vi.stubEnv('FAKE_TUNEL_SETTLED', 'not settled')
    vi.stubEnv('FAKE_TUNEL_REYNOLDS', '2000')
    vi.stubEnv('FAKE_TUNEL_BACK', 'right:0.4')
    await r.build()
    const { text } = await r.tool('result', { study: 's1' })
    expect(text).toContain('Not settled: the pressure drop still moved by 8 percent')
    expect(text).toContain('Slow flow: solved as turbulent, the drop may be overstated.')
    expect(text).toContain('Air went the wrong way over 40 percent of outlet "right".')
    expect(text).toContain('right (outlet): 0.3 l/s at 3 m/s, static 0 Pa, total 5.51 Pa, 50 percent of what leaves, air back over 40 percent of it')
  })

  it('says out of date for a part built since, and that a quick mesh is for comparing', async () => {
    r.write(THROUGH)
    await r.build()
    r.state.behind = ['manifold']
    const { text } = await r.tool('result', { study: 's1' })
    expect(text).toContain('It is out of date: manifold built since.')
    expect(text).toContain('A quick mesh is for comparing one study with another, not for a final number.')
  })
})

describe('a study through several parts, in words', () => {
  beforeEach(() => r.write({ ...PARTS, mesh: 'normal' }))

  it('says each part solved, and what crossed where two of them meet', async () => {
    await r.build()
    const { text } = await r.tool('result', { study: 's1' })
    expect(text.split('\n')[0]).toBe('s1 #1 solved manifold #12, pipe #4.')
    expect(text).toContain('Where two parts meet: the flow from the first into the second, and the pressures averaged over the faces they share.')
    expect(text).toContain('Where manifold meets pipe: 0.6 l/s from manifold into pipe, static 30 Pa, total 35 Pa, over 100 mm2.')
  })

  it('says it is out of date when a part moved against another', async () => {
    await r.build()
    r.frames.pipe = { position: [210, 0, 0], rotation: [0, 0, 0] }
    expect((await r.tool('result', { study: 's1' })).text).toContain('It is out of date: an item moved.')
    expect(await prompt()).toBe('s1 (manifold, pipe): out of date (an item moved), was settled, 38 Pa lost at 0.6 l/s, normal (#1); where manifold meets pipe 0.6 l/s, total 35 Pa')
  })
})

describe('the prompt, for air through a part', () => {
  it('says a study that was never built, and one that is solved', async () => {
    expect(await prompt()).toBe('s1 (manifold): not solved yet')
    await r.build()
    expect(await prompt()).toBe('s1 (manifold): settled, 54.5 Pa lost at 0.6 l/s, normal (#1)')
  })

  it('says it is out of date, and what it was', async () => {
    await r.build()
    r.state.behind = ['manifold']
    expect(await prompt()).toBe('s1 (manifold): out of date (manifold built since), was settled, 54.5 Pa lost at 0.6 l/s, normal (#1)')
  })
})
