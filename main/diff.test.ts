import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { BuildRecord } from '@molda/sdk'
import { flowDiff, percent, type FlowChanges } from './diff'
import { flowKind } from './kind'
import { solvedRig, type SolvedRig } from './testSolved'
import { FLOW } from './testTorno'

let r: SolvedRig
beforeEach(() => {
  r = solvedRig()
})
afterEach(() => r.close())

/** The newest record and its folder, as the app hands `diff` one side. */
const side = (number: number) => ({ record: r.records.find((one) => one.number === number)!, out: r.ctx.host.builds.out(r.project, 's1', number)! })

const ONE = 0.5 * 1.225 * 27.8 ** 2 * 0.01 * 1.05

async function two(second: object, first: object = { ...FLOW, mesh: 'normal' }): Promise<{ lines: string[]; data: FlowChanges }> {
  r.write(first)
  await r.build()
  r.write(second)
  await r.build()
  return (await flowDiff(side(1), side(2))) as { lines: string[]; data: FlowChanges }
}

describe('percent', () => {
  it('is signed, of the first number, to one decimal, and says nothing of a first that is 0', () => {
    expect(percent(310, 295)).toBe(' (-4.8%)')
    expect(percent(295, 310)).toBe(' (+5.1%)')
    expect(percent(-88, -44)).toBe(' (+50.0%)')
    expect(percent(0, 5)).toBe('')
    expect(percent(5, 5)).toBe(' (+0.0%)')
  })
})

describe('what changed between two solves', () => {
  it('says a change of speed first, then the drag in all, then each item', async () => {
    const { lines } = await two({ ...FLOW, mesh: 'normal', wind: { ...FLOW.wind, speed_ms: 13.9 } })
    const q = (13.9 / 27.8) ** 2
    expect(lines[0]).toBe('Speed: 100 km/h in #1, 50 km/h in #2.')
    expect(lines[1]).toBe(`Drag ${(2 * ONE).toPrecision(3)} N to ${(2 * ONE * q).toPrecision(3)} N (-75.0%).`)
    expect(lines.some((line) => line.startsWith('body: drag 4.97 N to 1.24 N (-75.0%)'))).toBe(true)
    expect(lines.some((line) => line.startsWith('wing: drag'))).toBe(true)
  })

  it('says the same drag with no line, and says all is the same when it is', async () => {
    const { lines } = await two({ ...FLOW, mesh: 'normal' })
    expect(lines).toEqual(['Nothing the two solves say differs between #1 and #2.'])
  })

  /** Sets the lift of the whole, in the folder of build `n`, which is where the numbers are read from. */
  function setLift(n: number, lift: number): void {
    const file = join(side(n).out, 'result.json')
    const result = JSON.parse(readFileSync(file, 'utf8'))
    result.forces.total.lift_n = lift
    writeFileSync(file, JSON.stringify(result))
  }

  it('says a lift that became a downforce in words, with no percent', async () => {
    r.write({ ...FLOW, mesh: 'normal' })
    await r.build()
    await r.build()
    setLift(1, -88)
    setLift(2, 12)
    expect((await flowDiff(side(1), side(2))).lines).toContain('Downforce 88 N to lift 12 N.')
  })

  it('says a lift and a downforce on the same side as one figure with its word', async () => {
    r.write({ ...FLOW, mesh: 'normal' })
    await r.build()
    await r.build()
    setLift(1, -100)
    setLift(2, -80)
    expect((await flowDiff(side(1), side(2))).lines).toContain('Downforce 100 N to 80 N (-20.0%).')
    setLift(1, 0)
    setLift(2, 30)
    expect((await flowDiff(side(1), side(2))).lines).toContain('Lift 0 N to 30 N.')
  })

  // Review Focus 5.
  it('says an item in one build alone as "not in #n", and still compares the rest', async () => {
    const { lines, data } = await two({ ...FLOW, items: ['body'], mesh: 'normal' })
    expect(lines).toContain('wing: not in #2.')
    expect(lines.some((line) => line.startsWith('Drag '))).toBe(true)
    expect(Object.keys(data.from.forces.items)).toEqual(['body', 'wing'])
    expect(Object.keys(data.to.forces.items)).toEqual(['body'])
    const back = await flowDiff(side(2), side(1))
    expect(back.lines).toContain('wing: not in #2.')
  })

  it('says the meshes when they differ, with a warning to compare with care', async () => {
    const { lines } = await two({ ...FLOW, mesh: 'quick' })
    expect(lines).toContain('Mesh: normal in #1, quick in #2. These are different meshes: compare with care.')
  })

  it('says the conditions that differ: the way ahead, the ground and the reference', async () => {
    const { lines } = await two({ ...FLOW, mesh: 'normal', wind: { ...FLOW.wind, yaw_deg: 10 }, ground: null })
    expect(lines.find((line) => line.startsWith('Ahead:'))).toBe('Ahead: +x in #1, +x, yaw 10 degrees in #2.')
    expect(lines.find((line) => line.startsWith('Ground:'))).toMatch(/^Ground: .* in #1, none, free air in #2\.$/)
  })

  it('says what settled and how, when they differ, and the part builds that moved', async () => {
    r.write({ ...FLOW, mesh: 'normal' })
    await r.build()
    r.torno.latest.wing = 8
    process.env.FAKE_TUNEL_SETTLED = 'nearly'
    try {
      await r.build()
    } finally {
      delete process.env.FAKE_TUNEL_SETTLED
    }
    const { lines } = await flowDiff(side(1), side(2))
    expect(lines).toContain('Settled: settled in #1, nearly settled in #2.')
    expect(lines).toContain('Parts: wing #7 in #1, wing #8 in #2.')
  })

  it('keeps data small: the forces and mesh of each side, and no more', async () => {
    const { data } = await two({ ...FLOW, mesh: 'normal' })
    expect(Object.keys(data.from).sort()).toEqual(['forces', 'mesh', 'number', 'settled'])
    expect(data.from.number).toBe(1)
    expect(data.to.number).toBe(2)
    expect(JSON.stringify(data).length).toBeLessThan(10_000)
  })

  it('reads the forces of every item from result.json, for a record that kept only some', async () => {
    r.write({ ...FLOW, mesh: 'normal' })
    await r.build()
    await r.build()
    const kept = side(1).record.data as { result: { forces: { items: Record<string, unknown> } }; dropped?: number }
    kept.result.forces.items = { body: kept.result.forces.items.body }
    kept.dropped = 1
    const { data } = (await flowDiff(side(1), side(2))) as { data: FlowChanges }
    expect(Object.keys(data.from.forces.items)).toEqual(['body', 'wing'])
  })

  it('refuses a build that failed, and one that cannot be read, in words', async () => {
    r.write({ ...FLOW, mesh: 'normal' })
    await r.build()
    await r.build()
    const failed: BuildRecord = { ...side(2).record, status: 'failed' }
    await expect(flowDiff(side(1), { record: failed, out: side(2).out })).rejects.toThrow('#2 failed, so it has no result to compare')
    side(1).record.data = { not: 'a result' }
    await expect(flowDiff(side(1), side(2))).rejects.toThrow('what #1 found cannot be read')
  })
})

describe('the kind', () => {
  it('has diff, which is flowDiff', async () => {
    r.write({ ...FLOW, mesh: 'normal' })
    await r.build()
    await r.build()
    const kind = flowKind(r.ctx)
    const answer = await kind.diff!(r.study, side(1), side(2), { project: r.project, signal: new AbortController().signal })
    expect(answer.lines).toHaveLength(1)
    expect(answer.data).toBeDefined()
  })
})
