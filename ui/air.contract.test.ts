// `air.bin` as the engine's own writer makes it: a 4 x 3 x 2 grid with the values it was made from, in
// `engine/tests/fixtures/air.tiny.bin` and `air.tiny.json`. Read through `ui/air.ts`, each cell is held to what the engine
// put there. Skipped while the files are absent; `TUNEL_ENGINE_FIXTURES` names another folder for them.
//
// `air.tiny.json` is read for these keys, where it has them: `n`, `box_mm` (`min` and `max`) or `min` and `max`,
// `speed_max_ms` (or `speed_max`), `cp_min` and `cp_max` (or `p_min` and `p_max`), and `speed` and `pressure`, the bytes of
// each cell with x fastest. A key it has not is left unchecked, and the count of cells is held to `n` always.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { AIR_HEADER, NO_AIR, readAir } from './air'

const FIXTURES = process.env.TUNEL_ENGINE_FIXTURES ?? fileURLToPath(new URL('../engine/tests/fixtures/', import.meta.url))
const BIN = join(FIXTURES, 'air.tiny.bin')
const JSON_FILE = join(FIXTURES, 'air.tiny.json')
const present = existsSync(BIN) && existsSync(JSON_FILE)

const first = (source: Record<string, any>, ...keys: string[]): any => keys.map((key) => source[key]).find((value) => value !== undefined)

describe.skipIf(!present)("the engine's own air.bin", () => {
  const made = present ? (JSON.parse(readFileSync(JSON_FILE, 'utf8')) as Record<string, any>) : {}
  const bytes = present ? new Uint8Array(readFileSync(BIN)) : new Uint8Array()

  it('is 64 bytes and two bytes a cell, which the grid of 4 x 3 x 2 makes 112', () => {
    expect(bytes.length).toBe(AIR_HEADER + 2 * 24)
  })

  it("reads whole, with the grid and the box and the two ranges the header says", () => {
    const air = readAir(bytes)
    expect(air).not.toBeNull()
    expect(air!.n).toEqual([4, 3, 2])
    expect(air!.speed).toHaveLength(24)
    expect(air!.pressure).toHaveLength(24)
    const n = first(made, 'n')
    if (n !== undefined) expect(air!.n).toEqual(n)
    const box = first(made, 'box_mm') ?? made
    if (box.min !== undefined) for (const [i, one] of (box.min as number[]).entries()) expect(air!.min[i]).toBeCloseTo(one, 3)
    if (box.max !== undefined) for (const [i, one] of (box.max as number[]).entries()) expect(air!.max[i]).toBeCloseTo(one, 3)
    const speedMax = first(made, 'speed_max_ms', 'speed_max')
    if (speedMax !== undefined) expect(air!.speedMax).toBeCloseTo(speedMax, 3)
    const low = first(made, 'cp_min', 'p_min')
    if (low !== undefined) expect(air!.cpMin).toBeCloseTo(low, 3)
    const high = first(made, 'cp_max', 'p_max')
    if (high !== undefined) expect(air!.cpMax).toBeCloseTo(high, 3)
  })

  it('holds each cell to the byte the engine made it from, x fastest', () => {
    const air = readAir(bytes)!
    for (const key of ['speed', 'pressure'] as const) {
      const want: number[] | undefined = first(made, key, `${key}_bytes`)
      if (want === undefined) continue
      expect(want).toHaveLength(24)
      expect([...air[key]]).toEqual(want)
    }
  })

  it('has no byte past 254 but the one for no air', () => {
    const air = readAir(bytes)!
    for (const byte of [...air.speed, ...air.pressure]) expect(byte <= 254 || byte === NO_AIR).toBe(true)
  })
})
