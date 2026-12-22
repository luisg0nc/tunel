import { describe, expect, it } from 'vitest'
import { skin } from '../test/glb.mjs'
import { readWall, sectionOf } from './wall'

/** The length of each segment of a section, which is pairs of points. */
const lengths = (segments: Float32Array): number[] => {
  const out: number[] = []
  for (let at = 0; at < segments.length; at += 6) out.push(Math.hypot(segments[at + 3]! - segments[at]!, segments[at + 4]! - segments[at + 1]!, segments[at + 5]! - segments[at + 2]!))
  return out
}

describe('readWall', () => {
  it('reads the triangles of every node of a skin, in millimetres as the file has them', () => {
    const wall = readWall(skin(['a', 'b'], { size: 100, gap: 50 }))!
    expect(wall.positions.length).toBe(2 * 8 * 3)
    expect(wall.indices.length).toBe(2 * 36)
    // The second cube's points come after the first's, and its triangles name them.
    expect(Math.max(...wall.indices)).toBe(15)
    expect(Math.max(...wall.positions.filter((_, k) => k % 3 === 0))).toBe(250)
  })

  it('is null for what is not a binary glTF, or one with no triangles', () => {
    expect(readWall(new Uint8Array(10))).toBeNull()
    expect(readWall(new TextEncoder().encode('glTF but not really, no chunks at all here'))).toBeNull()
  })
})

describe('sectionOf', () => {
  const wall = readWall(skin(['a'], { size: 100 }))!

  it('is where a plane across an axis meets the wall: of a cube cut level at half height, its square outline', () => {
    const segments = sectionOf(wall, 2, 50)
    // Each of the four sides is two triangles, and each crosses the plane once.
    expect(segments.length / 6).toBe(8)
    for (let k = 2; k < segments.length; k += 3) expect(segments[k]).toBeCloseTo(50, 6)
    expect(lengths(segments).reduce((a, b) => a + b, 0)).toBeCloseTo(400, 4)
  })

  it('is nothing for a plane that misses the wall, and the same along every axis', () => {
    expect(sectionOf(wall, 0, -10).length).toBe(0)
    expect(sectionOf(wall, 1, 150).length).toBe(0)
    expect(lengths(sectionOf(wall, 0, 25)).reduce((a, b) => a + b, 0)).toBeCloseTo(400, 4)
  })

  it('draws no line twice where the plane runs through corners of the triangles', () => {
    // The cube's corners are at 0 and 100: a plane at 100 lies on its top face, which is no line across the wall.
    const total = lengths(sectionOf(wall, 2, 100)).reduce((a, b) => a + b, 0)
    expect(total).toBeLessThanOrEqual(400 + 1e-6)
  })
})
