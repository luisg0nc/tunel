import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { solvedRig, type SolvedRig } from '../testSolved'
import { FLOW } from '../testTorno'
import { registerTools } from './index'

let r: SolvedRig
beforeEach(() => {
  r = solvedRig()
  registerTools(r.ctx)
  r.write({ ...FLOW, mesh: 'normal' })
})
afterEach(() => {
  vi.unstubAllEnvs()
  r.close()
})

describe('the tools', () => {
  it('are result, studies and rebuild, each with words for the agent', () => {
    expect([...r.tools.keys()]).toEqual(['result', 'studies', 'rebuild'])
    for (const tool of r.tools.values()) expect(tool.description).not.toBe('')
  })
})

describe('rebuild', () => {
  it('asks the app to build the study again, and says how to wait for it', async () => {
    expect(await r.tool('rebuild', { study: 's1' })).toEqual({ text: 's1 is being built again. A solve can take minutes: mcp__molda__build_wait waits for it.' })
    expect(r.requested).toEqual([{ item: 's1', note: 'built again as it is' }])
  })

  it('refuses what is no study', async () => {
    expect(await r.tool('rebuild', { study: 'body' })).toEqual({ refused: true, text: 'body is not a study. Studies: s1.' })
    expect(r.requested).toEqual([])
  })
})

describe('studies', () => {
  it('says one that was never built, with the parts it names', async () => {
    expect((await r.tool('studies')).text).toBe('s1: body, wing, not solved yet.')
  })

  it('says a study that failed, and what went wrong', async () => {
    r.torno.latest.wing = null
    await r.build()
    expect((await r.tool('studies')).text).toBe('s1: body, wing, not solved yet. #1 failed: wing has no good build yet: build it, then build s1 again.')
  })

  it('says a solved one in a line: the builds, how it settled, the forces, the coefficient and the mesh', async () => {
    await r.build()
    // 2 x 4.97 N of drag, and cd 1.05 by the stand-in's rules.
    expect((await r.tool('studies')).text).toBe(
      's1: body #12, wing #7; settled; drag 9.94 N, lift 0 N, side 0 N at 100 km/h; cd 1.05; normal mesh (s1 #1).'
    )
  })

  it('says an item that moved is out of date', async () => {
    await r.build()
    r.frames.wing = { position: [2100, 0, 650], rotation: [0, 0, 0] }
    expect((await r.tool('studies')).text).toContain(' Out of date: an item moved.')
  })

  it('says an item that was built since, for a study that waits', async () => {
    await r.build()
    r.state.behind = ['body']
    expect((await r.tool('studies')).text).toContain(' Out of date: body built since.')
  })

  it('lists only the studies that put a part in the air, when asked for a part', async () => {
    expect((await r.tool('studies', { part: 'wing' })).text).toContain('s1:')
    expect((await r.tool('studies', { part: 'tyre' })).text).toBe('No study with tyre in the air.')
  })

  it('says there are none', async () => {
    r.items.splice(0, r.items.length)
    expect((await r.tool('studies')).text).toBe('No studies yet.')
  })
})

describe('result', () => {
  it('refuses what is no study, one never built, and one that failed', async () => {
    expect(await r.tool('result', { study: 'body' })).toEqual({ refused: true, text: 'body is not a study. Studies: s1.' })
    expect(await r.tool('result', { study: 's1' })).toEqual({ refused: true, text: 's1 has not been solved yet: it has no build.' })
    r.torno.latest.wing = null
    await r.build()
    expect((await r.tool('result', { study: 's1' })).refused).toBe(true)
    expect((await r.tool('result', { study: 's1' })).text).toMatch(/^s1 has no good build\. #1 failed: /)
  })

  it('says what a good build found, with how well it settled before the forces', async () => {
    await r.build()
    const { text } = await r.tool('result', { study: 's1' })
    const lines = text.split('\n')
    expect(lines[0]).toBe('s1 #1 solved body #12, wing #7.')
    expect(lines[1]).toBe('It is of the project as it is.')
    expect(lines[2]).toMatch(/^Settled: the residuals ended at p 0\.00008, U 0\.00003, k 0\.00002, omega 0\.00001, and the drag moved 0\.4 percent over the last fifth of the 412 iterations\.$/)
    expect(lines[3]).toBe('Wind 27.8 m/s (100 km/h), the air moves along -x. Ground at 0 mm along up, moving with the air.')
    expect(text).toContain('Total: drag 9.94 N (cd 1.05)')
    expect(text).toContain('body: drag 4.97 N (cd 0.525)')
    expect(text).toContain('wing: drag 4.97 N')
    expect(text).toContain('Not modelled: rotating wheels')
  })

  it('says a mesh with no wall layers had none, and gives the y+ of one that has', async () => {
    await r.build()
    expect((await r.tool('result', { study: 's1' })).text).toContain('Mesh normal: 3000000 cells, wall layers on 82 percent of the skin, y+ from 4 to 190.')
    vi.stubEnv('FAKE_TUNEL_NULLS', '1')
    await r.build()
    expect((await r.tool('result', { study: 's1' })).text).toContain('Mesh normal: 3000000 cells, no wall layers were made.')
  })

  it('says an item moved, and warns of a result that is not settled', async () => {
    vi.stubEnv('FAKE_TUNEL_SETTLED', 'not settled')
    await r.build()
    r.frames.body = { position: [10, 0, 0], rotation: [0, 0, 0] }
    const { text } = await r.tool('result', { study: 's1' })
    expect(text).toContain('It is out of date: an item moved.')
    expect(text).toContain('Not settled: the residuals')
  })

  it('says a quick mesh is for comparing', async () => {
    r.write(FLOW)
    await r.build()
    expect((await r.tool('result', { study: 's1' })).text).toContain('A quick mesh is for comparing one study with another, not for a final number.')
  })
})
