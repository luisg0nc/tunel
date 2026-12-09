import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BuildRecord } from '@molda/sdk'
import { afterAll, describe, expect, it } from 'vitest'
import { hasAir } from './protocol'
import { dataOf, DATA_BYTES, resultIn, solvedOf, staleOf } from './solved'
import { FRAMES, RESULT, SLICE1, STAND } from './testResult'

const root = mkdtempSync(join(tmpdir(), 'molda-tunel-solved-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const record = (data: unknown): BuildRecord => ({ item: 's1', number: 3, status: 'ok', data }) as unknown as BuildRecord

describe('dataOf', () => {
  it('is the result less its ramp, with the builds and the frames', () => {
    const data = dataOf(RESULT, { body: 4, wing: 2 }, FRAMES, STAND)
    expect(data.result).not.toHaveProperty('ramp')
    expect(data.result.forces.total.drag_n).toBe(310.2)
    expect(data).toMatchObject({ parts: { body: 4, wing: 2 }, frames: FRAMES })
    expect(data).not.toHaveProperty('dropped')
  })

  it('shrinks to 64 KB by dropping the forces of items past the first 8', () => {
    const items = Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`p${i}`, { ...RESULT.forces.total, padding: 'x'.repeat(6000) }]))
    const big = { ...RESULT, forces: { total: RESULT.forces.total, items } }
    const data = dataOf(big, {}, FRAMES, STAND)
    expect(Object.keys(data.result.forces.items)).toEqual(Array.from({ length: 8 }, (_, i) => `p${i}`))
    expect(data.dropped).toBe(8)
    expect(Buffer.byteLength(JSON.stringify(data))).toBeLessThanOrEqual(DATA_BYTES)
  })
})

describe('solvedOf', () => {
  it('reads what dataOf made, from a record', () => {
    const data = dataOf(RESULT, { body: 4 }, FRAMES, STAND)
    expect(solvedOf(record(JSON.parse(JSON.stringify(data))))).toEqual(data)
  })

  it('is null for a record with no data, or data of another shape', () => {
    expect(solvedOf(undefined)).toBeNull()
    expect(solvedOf(record(undefined))).toBeNull()
    expect(solvedOf(record({ result: 3, parts: {}, frames: {} }))).toBeNull()
    expect(solvedOf(record({ ...dataOf(RESULT, {}, FRAMES, STAND), frames: { body: { position: 'here' } } }))).toBeNull()
    expect(solvedOf(record({ ...dataOf(RESULT, {}, FRAMES, STAND), parts: { body: 'last' } }))).toBeNull()
  })
})

describe('a result with no wall layers', () => {
  const bare = { ...RESULT, mesh: { ...RESULT.mesh, layers_share: null, yplus: null } }

  it('is kept and read back as it is', () => {
    expect(solvedOf(record(JSON.parse(JSON.stringify(dataOf(bare, {}, FRAMES, STAND)))))!.result.mesh).toEqual(bare.mesh)
  })

  it('is read from result.json, where a mesh field that is neither null nor a number is no result', async () => {
    const out = join(root, 'bare')
    mkdirSync(out)
    writeFileSync(join(out, 'result.json'), JSON.stringify(bare))
    expect((await resultIn(out))!.mesh.yplus).toBeNull()
    writeFileSync(join(out, 'result.json'), JSON.stringify({ ...bare, mesh: { ...bare.mesh, layers_share: 'most' } }))
    expect(await resultIn(out)).toBeNull()
  })
})

describe('a result of slice 2 and one of slice 1', () => {
  const write = async (name: string, result: unknown) => {
    const out = join(root, name)
    mkdirSync(out)
    writeFileSync(join(out, 'result.json'), JSON.stringify(result))
    return resultIn(out)
  }

  it('has the air when all three of its keys are there, and a result of slice 1 has none of them', () => {
    expect(hasAir(RESULT)).toBe(true)
    expect(hasAir(SLICE1)).toBe(false)
    expect(hasAir({ ...SLICE1, friction: { max_pa: 3 } })).toBe(false)
  })

  it('reads a result of slice 1 as it did, and keeps the three keys of one of slice 2', async () => {
    expect(hasAir((await write('one', SLICE1))!)).toBe(false)
    expect(hasAir((await write('two', RESULT))!)).toBe(true)
  })

  it('keeps the air in a record, and reads a record of slice 1', () => {
    const kept = solvedOf(record(JSON.parse(JSON.stringify(dataOf(RESULT, {}, FRAMES, STAND)))))!
    expect(hasAir(kept.result)).toBe(true)
    expect(kept.result.air!.n).toEqual([96, 48, 48])
    expect(hasAir(solvedOf(record(JSON.parse(JSON.stringify(dataOf(SLICE1, {}, FRAMES, STAND)))))!.result)).toBe(false)
  })

  it.each([
    ['a friction with no maximum', { friction: {} }],
    ['an air whose cells are not three', { air: { ...RESULT.air, n: [96, 48] } }],
    ['an air whose box has a NaN edge', { air: { ...RESULT.air, box_mm: { min: [0, 0, null], max: [1, 1, 1] } } }],
    ['lines that are a count and no points', { lines: { count: 3 } }]
  ])('is no result for %s: a key that is there is held to what the protocol says', async (name, change) => {
    expect(await write(`bad-${name.replace(/\W/g, '-')}`, { ...RESULT, ...change })).toBeNull()
  })

  it('is no result for one with only some of the three keys', async () => {
    const { air: _air, ...partial } = RESULT
    expect(await write('partial', partial)).toBeNull()
  })
})

describe('resultIn', () => {
  it('reads result.json of a build folder, the ramp with it', async () => {
    const out = join(root, 'a')
    mkdirSync(out)
    writeFileSync(join(out, 'result.json'), JSON.stringify(RESULT))
    expect(await resultIn(out)).toEqual(RESULT)
  })

  it('is null for a folder with none, one that is not a result, and no folder', async () => {
    const out = join(root, 'b')
    mkdirSync(out)
    expect(await resultIn(out)).toBeNull()
    writeFileSync(join(out, 'result.json'), '{"a":1}')
    expect(await resultIn(out)).toBeNull()
    expect(await resultIn(null)).toBeNull()
  })
})

describe('staleOf', () => {
  const solved = dataOf(RESULT, { body: 4, wing: 2 }, FRAMES, STAND)

  it('is false while the items stand as they did', () => {
    expect(staleOf(solved, FRAMES)).toBe(false)
  })

  it('is false for a shift of every item along the ground, and true for one that is not along it, over a ground at a height', () => {
    const along = (by: [number, number, number]) => ({ body: { position: by, rotation: [0, 0, 0] as [number, number, number] }, wing: { position: [2100 + by[0], by[1], 600 + by[2]] as [number, number, number], rotation: [0, 0, 0] as [number, number, number] } })
    expect(staleOf(solved, along([500, -300, 0]))).toBe(false)
    expect(staleOf(solved, along([0, 0, 5]))).toBe(true)
  })

  it('is true when an item has moved, or is no longer placed', () => {
    expect(staleOf(solved, { ...FRAMES, wing: { position: [2100, 0, 650], rotation: [0, 0, 0] } })).toBe(true)
    expect(staleOf(solved, { body: FRAMES.body! })).toBe(true)
  })
})
