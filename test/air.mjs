// What the stand-in engine writes of the air and of the skin's numbers, in the layouts of engine/README.md's slice 2:
// `air.bin` (a box of speed and pressure coefficient, one byte each) and `probe.bin` (three float32 for each vertex of
// flow.glb). The numbers are made up by rules a test can work out by hand.

import { FRICTION_MAX, cornersOf, cpOf, shearOf } from './glb.mjs'

/** The box: 24 x 12 x 12 cubic cells of 50 mm, which holds the items' cubes with the air round them. */
export const AIR = { n: [24, 12, 12], cell: 50, min: [-300, -300, 0] }
export const AIR_MAX = [AIR.min[0] + AIR.n[0] * AIR.cell, AIR.min[1] + AIR.n[1] * AIR.cell, AIR.min[2] + AIR.n[2] * AIR.cell]
export const HEADER = 64
const CUBE = 100
const STEP = 150

/** Whether the point is inside the cube of one of `count` items. */
export const inside = ([x, y, z], count) => {
  for (let i = 0; i < count; i += 1) if (x >= i * STEP && x <= i * STEP + CUBE && y >= 0 && y <= CUBE && z >= 0 && z <= CUBE) return true
  return false
}

/** The speed there, in m/s: the wind, faster higher up. */
export const speedAt = ([, , z], wind) => wind * (0.6 + 0.8 * Math.min(Math.max(z / 600, 0), 1))
/** The pressure coefficient there: 1 ahead of the box, -1.2 behind. */
export const cpAt = ([x]) => 1 - 2.2 * Math.min(Math.max((x - AIR.min[0]) / (AIR_MAX[0] - AIR.min[0]), 0), 1)

/** The numbers the result says of the box: the speed's top, and the pressure's two ends. */
export const airOf = (wind, speedMax) => ({
  n: AIR.n,
  box_mm: { min: AIR.min, max: AIR_MAX },
  speed_max_ms: speedMax === undefined ? Math.round(wind * 1.5 * 100) / 100 : Number(speedMax),
  cp_min: -1.2,
  cp_max: 1
})

/** `air.bin`: the header of 64 bytes, then a byte of speed and a byte of pressure coefficient for each cell, x fastest. */
export function airBin(wind, count, range) {
  const [nx, ny, nz] = AIR.n
  const { speed_max_ms, cp_min: low, cp_max: high } = airOf(wind)
  // A through study's second channel is pressure in pascals over its own range: the bytes are the same, the header says what they stand for.
  const [cp_min, cp_max] = range ? [range.min, range.max] : [low, high]
  const head = Buffer.alloc(HEADER)
  head.write('TNLA', 0, 'ascii')
  head.writeUInt32LE(1, 4)
  AIR.n.forEach((n, k) => head.writeUInt32LE(n, 8 + 4 * k))
  ;[...AIR.min, ...AIR_MAX, speed_max_ms, cp_min, cp_max].forEach((v, k) => head.writeFloatLE(v, 20 + 4 * k))
  const speed = Buffer.alloc(nx * ny * nz)
  const pressure = Buffer.alloc(nx * ny * nz)
  for (let k = 0; k < nz; k += 1)
    for (let j = 0; j < ny; j += 1)
      for (let i = 0; i < nx; i += 1) {
        const at = [AIR.min[0] + (i + 0.5) * AIR.cell, AIR.min[1] + (j + 0.5) * AIR.cell, AIR.min[2] + (k + 0.5) * AIR.cell]
        const cell = i + nx * (j + ny * k)
        if (inside(at, count)) {
          speed[cell] = 255
          pressure[cell] = 255
        } else {
          speed[cell] = Math.round((254 * Math.min(speedAt(at, wind), speed_max_ms)) / speed_max_ms)
          pressure[cell] = Math.round((254 * (cpAt(at) - low)) / (high - low))
        }
      }
  return Buffer.concat([head, speed, pressure])
}

/**
 * `probe.bin`: for each vertex of flow.glb, in the file's order over its nodes, the pressure coefficient, the pressure
 * in pascals (gauge, `cp` times the dynamic pressure) and the wall shear in pascals, as float32.
 */
export function probeBin(count, wind, density, range) {
  const q = 0.5 * density * wind * wind
  const values = []
  for (let i = 0; i < count; i += 1)
    cornersOf(i).forEach((corner) => {
      const unit = [(corner[0] - i * STEP) / CUBE, corner[1] / CUBE, corner[2] / CUBE]
      const cp = cpOf(unit)
      // For a through study the first column is the pressure in pascals again, over its range.
      if (range) {
        const p = range.min + ((range.max - range.min) * (cp + 1.2)) / 2.2
        values.push(p, p, shearOf(unit))
      } else values.push(cp, cp * q, shearOf(unit))
    })
  return Buffer.from(new Float32Array(values).buffer)
}

export const frictionOf = (max) => ({ max_pa: max === undefined ? FRICTION_MAX : Number(max) })
