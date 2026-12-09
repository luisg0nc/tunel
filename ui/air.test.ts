import { describe, expect, it } from 'vitest'
import { airFile } from './testAir'
import { readAir } from './air'

describe('readAir', () => {
  it('reads the header and the two byte fields, x fastest', () => {
    const air = readAir(airFile())!
    expect(air.n).toEqual([4, 3, 2])
    expect(air.min).toEqual([-100, -100, 0])
    expect(air.max).toEqual([300, 200, 100])
    expect(air.speedMax).toBe(40)
    expect(air.cpMin).toBe(-1.5)
    expect(air.cpMax).toBe(1)
    expect(air.speed).toHaveLength(24)
    expect(air.pressure).toHaveLength(24)
    // Cell (2, 1, 1) is number 2 + 4 x (1 + 3 x 1) = 18.
    expect(air.speed[18]).toBe(2 + 10 + 100)
    expect(air.pressure[18]).toBe(4 + 20 + 1)
  })

  it('reads an ArrayBuffer as well as a view of one, and the size the engine writes: 2 048 064 bytes for 160 x 80 x 80', () => {
    const file = airFile({ n: [160, 80, 80], speed: () => 7, pressure: () => 9 })
    expect(file.length).toBe(2_048_064)
    const whole = readAir(file.buffer.slice(0) as ArrayBuffer)!
    expect(whole.n).toEqual([160, 80, 80])
    expect(whole.speed[1_000_000]).toBe(7)
  })

  it('is null for a wrong magic, another version, and a file that is short or long for its counts', () => {
    expect(readAir(airFile({}, 'TNLB'))).toBeNull()
    expect(readAir(airFile({}, 'TNLA', 2))).toBeNull()
    const file = airFile()
    expect(readAir(file.subarray(0, file.length - 1))).toBeNull()
    expect(readAir(new Uint8Array([...file, 0]))).toBeNull()
    expect(readAir(file.subarray(0, 63))).toBeNull()
    expect(readAir(new Uint8Array(0))).toBeNull()
  })

  it('is null for counts that are no counts: zero, or so many that the sizes cannot be told', () => {
    expect(readAir(airFile({ n: [4, 0, 2] }))).toBeNull()
    const huge = airFile()
    new DataView(huge.buffer).setUint32(8, 0xffff_ffff, true)
    expect(readAir(huge)).toBeNull()
  })

  it('is null for a box that is empty or has a number that is none, and for a top speed that is not over 0', () => {
    expect(readAir(airFile({ max: [-100, 200, 100] }))).toBeNull()
    expect(readAir(airFile({ min: [Number.NaN, -100, 0] }))).toBeNull()
    expect(readAir(airFile({ speedMax: 0 }))).toBeNull()
    expect(readAir(airFile({ speedMax: Number.POSITIVE_INFINITY }))).toBeNull()
    expect(readAir(airFile({ cpMin: 1, cpMax: -1 }))).toBeNull()
  })
})
