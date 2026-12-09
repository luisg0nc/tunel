import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerWindow, type FlowShown } from './window'
import { solvedRig, type SolvedRig } from './testSolved'
import { THROUGH } from './testTorno'

let r: SolvedRig
const handlers: Record<string, (body: unknown, ctx: { project: unknown }) => unknown> = {}

beforeEach(() => {
  r = solvedRig()
  Object.assign(r.ctx.host.ui, { handle: (op: string, fn: (typeof handlers)[string]) => void (handlers[op] = fn) })
  registerWindow(r.ctx)
  r.write(THROUGH)
})
afterEach(() => {
  vi.unstubAllEnvs()
  r.close()
})

const ask = (build = 1): FlowShown => handlers.study!({ item: 's1', build }, { project: r.project }) as FlowShown

describe('what the window is told of a study of air through a part', () => {
  it('says nothing of a build that is not there, and has no outside numbers for one that is', async () => {
    expect(ask(1)).toEqual({ drawn: null, outOfDate: null })
    await r.build()
    expect(ask(1).drawn).toBeNull()
  })

  it('gives the verdict, the openings and where they are, the drop, the legend and how far to trust it', async () => {
    await r.build()
    const { through, outOfDate } = ask(1)
    expect(outOfDate).toBeNull()
    expect(through).toMatchObject({
      build: 1,
      verdict: 'Settled: 54.5 Pa lost at 0.6 l/s (quick). Good for comparing, not for a final number.',
      parts: { manifold: 12 },
      newest: true,
      legend: { min: -12, max: 60 }
    })
    expect(through!.result.drop_pa).toBeCloseTo(54.4875, 4)
    expect(through!.result.openings.map((one) => one.name)).toEqual(['in', 'left', 'right'])
    expect(through!.places.map((one) => one.name)).toEqual(['in', 'left', 'right'])
    expect(through!.result).not.toHaveProperty('ramp')
    expect(through!.ramp).toHaveLength(9)
    expect(through!.ramp[0]).toBe('#313695')
    expect(through!.views).toEqual([{ name: 'friction', label: 'Friction' }, { name: 'lines', label: 'Flow lines' }])
    expect(through!.trust).toEqual([expect.stringMatching(/^Mesh quick: 512340 cells/), 'Good for comparing, not for a final number.'])
  })

  it('gives the cut the way the air comes in, which is against the inlet\'s normal, and the frame\'s up', async () => {
    await r.build()
    const { through } = ask(1)
    expect(through!.up).toEqual([0, 0, 1])
    expect(through!.direction).toEqual([0, 0, -1])
  })

  it('says why it is not trusted: how it settled, a slow flow, air coming back', async () => {
    vi.stubEnv('FAKE_TUNEL_SETTLED', 'nearly')
    vi.stubEnv('FAKE_TUNEL_REYNOLDS', '3000')
    vi.stubEnv('FAKE_TUNEL_BACK', 'left:0.3')
    await r.build()
    const trust = ask(1).through!.trust
    expect(trust[0]).toMatch(/^Nearly settled: the pressure drop still moved by 3 percent/)
    expect(trust[1]).toMatch(/^Slow flow/)
    expect(trust[2]).toBe('Air went the wrong way over 30 percent of outlet "left".')
  })

  it('is out of date for a part built since, and for nothing else: a move of the part is none', async () => {
    await r.build()
    expect(ask(1).outOfDate).toBeNull()
    r.frames.manifold = { position: [500, 0, 20], rotation: [0, 0, 90] }
    expect(ask(1).outOfDate).toBeNull()
    r.state.behind = ['manifold']
    expect(ask(1).outOfDate).toBe('manifold built since')
  })

  it('says nothing of the project as it is for a build that is not the newest', async () => {
    await r.build()
    await r.build()
    r.state.behind = ['manifold']
    expect(ask(1).outOfDate).toBeNull()
    expect(ask(2).outOfDate).toBe('manifold built since')
  })
})
