// `air.bin`: a box of the air's speed and pressure coefficient, a byte each, as the engine samples it once
// (`engine/README.md`). A header of 64 bytes, little-endian: magic `TNLA`, uint32 version 1, uint32 nx, ny, nz, six
// float32 for the box's min and max in millimetres in the first item's frame, float32 speed_max (m/s), float32 p_min and
// p_max (pressure coefficient), zero padding. Then nx*ny*nz bytes of speed (0..254 over 0..speed_max) and as many of
// pressure coefficient (0..254 over p_min..p_max), x fastest; 255 for a cell with no air, which is inside a part or under
// the ground. What is not the file the header says is not read, whole.

import type { Vec3 } from '@molda/sdk'

export const AIR_HEADER = 64
/** The byte of a cell with no air. */
export const NO_AIR = 255
/** The byte of the top of a range. */
export const TOP_BYTE = 254
/** The most cells read: 4 times what a `fine` study has, so a file of another make fails by its length and not here. */
const MOST_CELLS = 4 * 160 * 80 * 80

export interface Air {
  /** The cells along x, y and z, which are the first item's frame's own axes. */
  n: [number, number, number]
  min: Vec3
  max: Vec3
  speedMax: number
  cpMin: number
  cpMax: number
  /** For each cell, x fastest: 0 to 254 over 0 to `speedMax`, 255 for no air. */
  speed: Uint8Array
  /** As `speed`, over `cpMin` to `cpMax`. */
  pressure: Uint8Array
}

const finite = (...values: number[]): boolean => values.every(Number.isFinite)

/** The air of a file's bytes, or null for anything that is not one whole. */
export function readAir(file: ArrayBuffer | Uint8Array): Air | null {
  const bytes = file instanceof Uint8Array ? file : new Uint8Array(file)
  if (bytes.length < AIR_HEADER) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (String.fromCharCode(...bytes.subarray(0, 4)) !== 'TNLA' || view.getUint32(4, true) !== 1) return null
  const n: [number, number, number] = [view.getUint32(8, true), view.getUint32(12, true), view.getUint32(16, true)]
  if (n.some((count) => count < 1)) return null
  const cells = n[0] * n[1] * n[2]
  if (cells > MOST_CELLS || bytes.length !== AIR_HEADER + 2 * cells) return null
  const floats = Array.from({ length: 9 }, (_, k) => view.getFloat32(20 + 4 * k, true))
  const [x0, y0, z0, x1, y1, z1, speedMax, cpMin, cpMax] = floats as [number, number, number, number, number, number, number, number, number]
  if (!finite(...floats) || !(x1 > x0 && y1 > y0 && z1 > z0) || !(speedMax > 0) || !(cpMax > cpMin)) return null
  return {
    n,
    min: [x0, y0, z0],
    max: [x1, y1, z1],
    speedMax,
    cpMin,
    cpMax,
    speed: bytes.slice(AIR_HEADER, AIR_HEADER + cells),
    pressure: bytes.slice(AIR_HEADER + cells, AIR_HEADER + 2 * cells)
  }
}
