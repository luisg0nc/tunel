// For the tests of the cut: an `air.bin` as the engine writes one, of the cells and numbers a test says. Not part of the
// module. Its layout is the plan's: 64 bytes of header, then a byte of speed and a byte of pressure coefficient for each
// cell, x fastest, 255 for a cell with no air.

export interface MadeAir {
  n?: [number, number, number]
  min?: [number, number, number]
  max?: [number, number, number]
  speedMax?: number
  cpMin?: number
  cpMax?: number
  /** The speed byte of cell (i, j, k); 255 for no air. */
  speed?: (i: number, j: number, k: number) => number
  pressure?: (i: number, j: number, k: number) => number
}

/** The file, whole, with the header's magic and version as given. */
export function airFile({ n = [4, 3, 2], min = [-100, -100, 0], max = [300, 200, 100], speedMax = 40, cpMin = -1.5, cpMax = 1, speed = (i, j, k) => i + 10 * j + 100 * k, pressure = (i, j, k) => 2 * i + 20 * j + k }: MadeAir = {}, magic = 'TNLA', version = 1): Uint8Array {
  const [nx, ny, nz] = n
  const cells = nx * ny * nz
  const bytes = new Uint8Array(64 + 2 * cells)
  const view = new DataView(bytes.buffer)
  for (let k = 0; k < 4; k++) bytes[k] = magic.charCodeAt(k)
  view.setUint32(4, version, true)
  n.forEach((count, k) => view.setUint32(8 + 4 * k, count, true))
  ;[...min, ...max, speedMax, cpMin, cpMax].forEach((value, k) => view.setFloat32(20 + 4 * k, value, true))
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const cell = i + nx * (j + ny * k)
        bytes[64 + cell] = speed(i, j, k)
        bytes[64 + cells + cell] = pressure(i, j, k)
      }
  return bytes
}
