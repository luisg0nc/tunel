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
    expect(lines[3]).toBe("Wind 27.8 m/s (100 km/h). The thing travels along +x, and the air moves along -x, in the project's frame. Ground: under the lowest point of the parts, moving with the air.")
    expect(text).toContain('Total: drag 9.94 N (cd 1.05)')
    expect(text).toContain('body: drag 4.97 N (cd 0.525)')
    expect(text).toContain('wing: drag 4.97 N')
    expect(text).toContain('Not modelled: rotating wheels')
  })

  it("says the study's own wind, the ground and the points of its forces in the project's frame, whatever the first item stands as", async () => {
    // The first item is turned 90 degrees about z and lifted 500 mm. The stand-in's centres are in its own frame.
    r.frames.body = { position: [0, 0, 500], rotation: [0, 0, 90] }
    r.frames.wing = { position: [0, 2100, 1100], rotation: [0, 0, 90] }
    r.write({ ...FLOW, mesh: 'normal', wind: { ...FLOW.wind, yaw_deg: 10 }, ground: { at: -40, moving: false } })
    await r.build()
    const { text } = await r.tool('result', { study: 's1' })
    expect(text).toContain("The thing travels along +x, yaw 10 degrees, and the air moves along (-0.985, -0.174, 0), in the project's frame. Ground: at -40 mm along up, in the project's frame, standing still.")
    expect(text).toContain("Where a force acts is in the project's frame.")
    // The centre of the body, (50, 50, 50) of the first item, is (-50, 50, 550) of the project.
    expect(text).toContain('body: drag 4.97 N (cd 0.525), lift 0 N (cl 0), side 0 N, acts at (-50, 50, 550) mm')
    expect(text).toContain('wing: drag 4.97 N (cd 0.525), lift 0 N (cl 0), side 0 N, acts at (-50, 200, 550) mm')
    expect(text).not.toContain('acts at (50, 50, 50)')
    expect(text).not.toMatch(/the air moves along -y/)
  })

  it('says which way a side force is positive, and shows its sign', async () => {
    await r.build()
    const { text } = await r.tool('result', { study: 's1' })
    expect(text).toContain('side is positive to the right of the way of travel')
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
