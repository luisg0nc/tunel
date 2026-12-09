// `air.bin` as the engine's own writer makes it: a 4 x 3 x 2 grid with the values it was made from, in
// `engine/tests/fixtures/air.tiny.bin` and `air.tiny.json`. Read through `ui/air.ts`, each cell is held to what the engine
// put there. Skipped while the files are absent; `TUNEL_ENGINE_FIXTURES` names another folder for them.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { AIR_HEADER, NO_AIR, readAir } from './air'

const FIXTURES = process.env.TUNEL_ENGINE_FIXTURES ?? fileURLToPath(new URL('../engine/tests/fixtures/', import.meta.url))
const BIN = join(FIXTURES, 'air.tiny.bin')
const JSON_FILE = join(FIXTURES, 'air.tiny.json')
const present = existsSync(BIN) && existsSync(JSON_FILE)

interface Cell {
  i: number
  x: number
  y: number
  z: number
  air: boolean
  speed_byte: number
  cp_byte: number
  speed_ms: number | null
  cp: number | null
}

describe.skipIf(!present)("the engine's own air.bin", () => {
  const made = present ? (JSON.parse(readFileSync(JSON_FILE, 'utf8')) as { n: number[]; bytes: number; header: any; result_air: any; cells: Cell[] }) : null!
  const bytes = present ? new Uint8Array(readFileSync(BIN)) : new Uint8Array()

  it('is 64 bytes and two bytes a cell, which the grid of 4 x 3 x 2 makes 112', () => {
    expect(bytes.length).toBe(AIR_HEADER + 2 * 24)
    expect(bytes.length).toBe(made.bytes)
  })

  it('reads whole, with the grid, the box and the two ranges the header says', () => {
    const air = readAir(bytes)!
    expect(air).not.toBeNull()
    expect(air.n).toEqual(made.header.n)
    expect(air.n).toEqual([4, 3, 2])
    for (let i = 0; i < 3; i += 1) {
      expect(air.min[i]).toBeCloseTo(made.header.box_min_mm[i], 3)
      expect(air.max[i]).toBeCloseTo(made.header.box_max_mm[i], 3)
    }
    expect(air.speedMax).toBeCloseTo(made.header.speed_max_ms, 4)
    expect(air.cpMin).toBeCloseTo(made.header.cp_min, 5)
    expect(air.cpMax).toBeCloseTo(made.header.cp_max, 5)
    // What the result says of the box is the header's, to the digits it prints.
    expect(air.speedMax).toBeCloseTo(made.result_air.speed_max_ms, 3)
    expect(air.cpMax).toBeCloseTo(made.result_air.cp_max, 5)
  })

  it('holds each cell to the bytes the engine made it from, x fastest', () => {
    const air = readAir(bytes)!
    expect(made.cells).toHaveLength(24)
    for (const cell of made.cells) {
      expect(cell.i).toBe(cell.x + 4 * (cell.y + 3 * cell.z))
      expect(air.speed[cell.i], `speed of cell ${cell.i}`).toBe(cell.speed_byte)
      expect(air.pressure[cell.i], `pressure of cell ${cell.i}`).toBe(cell.cp_byte)
    }
  })

  it('has no air exactly where the engine says so, and decodes the rest to the engine\'s numbers', () => {
    const air = readAir(bytes)!
    for (const cell of made.cells) {
      expect(air.speed[cell.i] === NO_AIR).toBe(!cell.air)
      expect(air.pressure[cell.i] === NO_AIR).toBe(!cell.air)
      if (!cell.air) continue
      expect((air.speed[cell.i]! / 254) * air.speedMax).toBeCloseTo(cell.speed_ms!, 3)
      expect(air.cpMin + (air.pressure[cell.i]! / 254) * (air.cpMax - air.cpMin)).toBeCloseTo(cell.cp!, 3)
    }
  })
})
