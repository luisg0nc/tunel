import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { flowDiff, type ThroughChanges } from './diff'
import { solvedRig, type SolvedRig } from './testSolved'
import { FLOW, THROUGH } from './testTorno'

let r: SolvedRig
beforeEach(() => {
  r = solvedRig()
})
afterEach(() => r.close())

const side = (number: number) => ({ record: r.records.find((one) => one.number === number)!, out: r.ctx.host.builds.out(r.project, 's1', number)! })

async function two(second: object, first: object = { ...THROUGH, mesh: 'normal' }): Promise<{ lines: string[]; data: ThroughChanges }> {
  r.write(first)
  await r.build()
  r.write(second)
  await r.build()
  return (await flowDiff(side(1), side(2))) as { lines: string[]; data: ThroughChanges }
}

// The stand-in's rules, so the numbers are its: half the inlet speed is half the flow, and the total pressure at an outlet is
// a quarter of what it was.
describe('what changed between two solves of air through a part', () => {
  it('says the drop and the flow first, then each opening that differs', async () => {
    const { lines } = await two({ ...THROUGH, mesh: 'normal', inlets: [{ name: 'in', faces: ['manifold/air/F1'], speed_ms: 3 }] })
    expect(lines).toEqual([
      'Pressure drop 54.5 Pa to 58.6 Pa (+7.6%).',
      'Flow in 0.6 l/s to 0.3 l/s (-50.0%).',
      'in: flow 0.6 l/s to 0.3 l/s (-50.0%), speed 6 m/s to 3 m/s (-50.0%), static 38 Pa to 54.5 Pa (+43.6%).',
      'left: flow 0.3 l/s to 0.15 l/s (-50.0%), total 5.51 Pa to 1.38 Pa (-75.0%).',
      'right: flow 0.3 l/s to 0.15 l/s (-50.0%), total 5.51 Pa to 1.38 Pa (-75.0%).'
    ])
  })

  it('gives both sides to the panel, which tells itself from an outside study by `through`', async () => {
    const { data } = await two({ ...THROUGH, mesh: 'normal', inlets: [{ name: 'in', faces: ['manifold/air/F1'], speed_ms: 3 }] })
    expect(data.through).toBe(true)
    expect(data.from).toMatchObject({ number: 1, settled: 'settled', mesh: 'normal', flow_l_s: 0.6 })
    expect(data.from.drop_pa).toBeCloseTo(54.4875, 4)
    expect(data.to.openings.map((one) => one.name)).toEqual(['in', 'left', 'right'])
    expect(data.to.openings[1]).toMatchObject({ kind: 'outlet', flow_l_s: 0.15, share: 0.5 })
    expect(data.to.openings[0]!.share).toBeNull()
  })

  it('says nothing of what is the same, and that all is when it is', async () => {
    const { lines } = await two({ ...THROUGH, mesh: 'normal' })
    expect(lines).toEqual(['Nothing the two solves say differs between #1 and #2.'])
  })

  it('says the meshes, how it settled and the parts, as an outside study does', async () => {
    process.env.FAKE_TUNEL_SETTLED = 'nearly'
    try {
      r.write({ ...THROUGH, mesh: 'normal' })
      await r.build()
    } finally {
      delete process.env.FAKE_TUNEL_SETTLED
    }
    r.write(THROUGH)
    r.torno.latest.manifold = 13
    await r.build()
    const { lines } = (await flowDiff(side(1), side(2))) as { lines: string[] }
    expect(lines).toContain('Mesh: normal in #1, quick in #2. These are different meshes: compare with care.')
    expect(lines).toContain('Settled: nearly settled in #1, settled in #2.')
    expect(lines).toContain('Parts: manifold #12 in #1, manifold #13 in #2.')
  })

  it('says an opening that one has and the other has not', async () => {
    const { lines } = await two({ ...THROUGH, mesh: 'normal', outlets: [THROUGH.outlets[0]] })
    expect(lines).toContain('right: not in #2.')
  })

  it('refuses to set a study of a thing in the wind beside one of air through a part, and a build that failed', async () => {
    r.write({ ...FLOW, mesh: 'normal' })
    await r.build()
    r.write({ ...THROUGH, mesh: 'normal' })
    await r.build()
    await expect(flowDiff(side(1), side(2))).rejects.toThrow('#2 is a study of air through a part and #1 is not: they cannot be compared')
    await expect(flowDiff(side(2), side(1))).rejects.toThrow('#2 is a study of air through a part and #1 is not')
    r.torno.latest.manifold = null
    await r.build()
    await expect(flowDiff(side(2), side(3))).rejects.toThrow('#3 failed, so it has no result to compare')
  })
})
