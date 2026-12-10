import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { flowKind } from './kind'
import { registerWindow, REBUILD_NOTE, moveWatch, type FlowShown } from './window'
import { solvedRig, type SolvedRig } from './testSolved'
import { FLOW } from './testTorno'

let r: SolvedRig
const handlers: Record<string, (body: unknown, ctx: { project: unknown }) => unknown> = {}

beforeEach(() => {
  r = solvedRig()
  Object.assign(r.ctx.host.ui, { handle: (op: string, fn: (typeof handlers)[string]) => void (handlers[op] = fn) })
  registerWindow(r.ctx)
  r.write({ ...FLOW, mesh: 'normal' })
})
afterEach(() => r.close())

const ask = (build = 1): FlowShown => handlers.study!({ item: 's1', build }, { project: r.project }) as FlowShown

describe('what the window is told of a study', () => {
  it('says nothing of a build that is not there, or of one that failed', async () => {
    expect(ask(1)).toEqual({ drawn: null, outOfDate: null })
    r.torno.latest.wing = null
    await r.build()
    expect(ask(1)).toEqual({ drawn: null, outOfDate: null })
  })

  it('gives the verdict, the numbers, the builds read and how far to trust them', async () => {
    await r.build()
    const { drawn, outOfDate } = ask(1)
    expect(outOfDate).toBeNull()
    expect(drawn).toMatchObject({
      build: 1,
      verdict: 'Settled: drag 9.94 N, lift 0 N at 100 km/h (normal).',
      parts: { body: 12, wing: 7 },
      dropped: 0,
      newest: true
    })
    expect(drawn!.result.forces.items.body!.drag_n).toBeCloseTo(4.97, 2)
    // The contents a build offers besides the pressure, in the order the engine's files give them.
    expect(drawn!.views).toEqual([{ name: 'friction', label: 'Friction' }, { name: 'lines', label: 'Flow lines' }])
    expect(drawn!.result).not.toHaveProperty('ramp')
    // The colours of the legend, for what is coloured by the same ramp, with the first at the lowest.
    expect(drawn!.ramp).toHaveLength(9)
    expect(drawn!.ramp[0]).toBe('#313695')
    // The range of the pressure legend, which is the one the cut's pressure is set against.
    expect(drawn!.cp.max).toBe(1)
    expect(drawn!.cp.min).toBeLessThan(drawn!.cp.max)
    expect(drawn!.ramp.at(-1)).toBe('#d73027')
    expect(drawn!.trust).toHaveLength(1)
    expect(drawn!.trust[0]).toMatch(/^Mesh normal: \d+ cells, wall layers on \d+ percent of the skin, y\+ from/)
  })

  it('offers no view for a build of slice 1, which has none', async () => {
    process.env.FAKE_TUNEL_SLICE = '1'
    try {
      await r.build()
    } finally {
      delete process.env.FAKE_TUNEL_SLICE
    }
    expect(ask(1).drawn!.views).toEqual([])
  })

  it('says a quick result is for comparing, and a result that did not settle', async () => {
    r.write(FLOW)
    process.env.FAKE_TUNEL_SETTLED = 'not settled'
    try {
      await r.build()
    } finally {
      delete process.env.FAKE_TUNEL_SETTLED
    }
    const { trust } = ask(1).drawn!
    expect(trust[0]).toMatch(/^Not settled: the drag still moved/)
    expect(trust.at(-1)).toBe('Good for comparing, not for a final number.')
  })

  it('says why the newest good build is out of date, and never of an older one', async () => {
    await r.build()
    await r.build()
    r.frames.wing = { position: [2100, 0, 650], rotation: [0, 0, 0] }
    expect(ask(2).outOfDate).toBe('an item moved')
    expect(ask(2).drawn!.newest).toBe(true)
    expect(ask(1).outOfDate).toBeNull()
    expect(ask(1).drawn!.newest).toBe(false)
    r.state.behind = ['body']
    expect(ask(2).outOfDate).toBe('body built since; an item moved')
  })

  it('refuses a call with no project open or a body that is none', async () => {
    expect(() => handlers.study!({ item: 's1', build: 1 }, { project: null })).toThrow('No project is open')
    expect(() => handlers.rebuild!({ item: 's1' }, { project: null })).toThrow('No project is open')
    expect(() => handlers.study!({ item: 's1' }, { project: r.project })).toThrow()
  })
})

describe('build again', () => {
  it('asks the app to build the study as it is, in the same words as the tool', () => {
    expect(handlers.rebuild!({ item: 's1' }, { project: r.project })).toBeNull()
    expect(r.requested).toEqual([{ item: 's1', note: REBUILD_NOTE }])
  })
})

describe('a move', () => {
  it('is told to the window once, when an item stands elsewhere than the last time it was looked at', () => {
    const watch = moveWatch(r.ctx)
    watch(r.project, 's1', ['body', 'wing'])
    watch(r.project, 's1', ['body', 'wing'])
    expect(r.sent).toEqual([])
    r.frames.wing = { position: [2100, 0, 650], rotation: [0, 0, 0] }
    watch(r.project, 's1', ['body', 'wing'])
    watch(r.project, 's1', ['body', 'wing'])
    expect(r.sent).toEqual([['moved', { project: 'p1', item: 's1' }]])
  })

  it('is told for an item that is no longer placed', () => {
    const watch = moveWatch(r.ctx)
    watch(r.project, 's1', ['body', 'wing'])
    delete r.frames.wing
    watch(r.project, 's1', ['body', 'wing'])
    expect(r.sent).toEqual([['moved', { project: 'p1', item: 's1' }]])
  })

  it('is told by the kind, at each look at what the study reads', async () => {
    r.write({ ...FLOW, mesh: 'normal' })
    const kind = flowKind(r.ctx)
    await kind.reads!(r.study, { project: r.project } as never)
    r.frames.body = { position: [5, 0, 0], rotation: [0, 0, 0] }
    await kind.reads!(r.study, { project: r.project } as never)
    // Each look also tells an open Study panel to read the file again (`studyEdit.ts`).
    expect(r.sent.filter(([event]) => event === 'moved')).toEqual([['moved', { project: 'p1', item: 's1' }]])
  })
})
