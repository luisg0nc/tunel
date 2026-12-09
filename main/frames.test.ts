import type { Frame, Vec3 } from '@molda/sdk'
import { describe, expect, it } from 'vitest'
import { airDirection, framesDiffer, inFrameOf, intoFirst, matrixOf, multiply, upIn } from './frames'

const close = (got: number[], want: number[], digits = 9): void => {
  expect(got).toHaveLength(want.length)
  got.forEach((n, i) => expect(n).toBeCloseTo(want[i]!, digits))
}

const frame = (position: Vec3, rotation: Vec3 = [0, 0, 0]): Frame => ({ position, rotation })
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

describe('matrixOf', () => {
  it('is the identity for the origin, row-major', () => {
    close(matrixOf(frame([0, 0, 0])), IDENTITY)
  })

  it('puts the position in the last column', () => {
    close(matrixOf(frame([10, 20, 30])), [1, 0, 0, 10, 0, 1, 0, 20, 0, 0, 1, 30, 0, 0, 0, 1])
  })

  it('turns by 90 degrees about z: x goes to y', () => {
    close(matrixOf(frame([0, 0, 0], [0, 0, 90])), [0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
  })

  it('applies x, then y, then z about the fixed axes, before the position', () => {
    // A point on x, turned 90 about x (stays), 90 about y (goes to -z), then 90 about z (stays on z).
    const m = matrixOf(frame([1, 2, 3], [90, 90, 90]))
    const at = (x: number, y: number, z: number): number[] => [0, 1, 2].map((r) => m[r * 4]! * x + m[r * 4 + 1]! * y + m[r * 4 + 2]! * z + m[r * 4 + 3]!)
    close(at(1, 0, 0), [1, 2, 3 - 1])
  })
})

describe('multiply', () => {
  it('is the identity for the identity', () => {
    close(multiply(IDENTITY, matrixOf(frame([1, 2, 3], [10, 20, 30]))), matrixOf(frame([1, 2, 3], [10, 20, 30])))
  })
})

describe('intoFirst', () => {
  it('is the identity for the first item itself', () => {
    const first = frame([5, 6, 7], [10, 20, 30])
    close(intoFirst(first, first), IDENTITY)
  })

  it('takes a second item moved 100 mm in x into the frame of a first turned 90 degrees about z, as worked out by hand', () => {
    // In the project p + (100, 0, 0). The first is turned 90 about z, so its axes are the project's turned: a point
    // (a, b, c) of the project is (b, -a, c) of the first, and p + (100, 0, 0) is (p_y, -p_x - 100, p_z).
    close(intoFirst(frame([0, 0, 0], [0, 0, 90]), frame([100, 0, 0])), [0, 1, 0, 0, -1, 0, 0, -100, 0, 0, 1, 0, 0, 0, 0, 1])
  })

  it('takes the first item as the origin of all', () => {
    close(intoFirst(frame([100, 0, 0]), frame([100, 50, 0])), [1, 0, 0, 0, 0, 1, 0, 50, 0, 0, 1, 0, 0, 0, 0, 1])
  })
})

describe('vectors in the first frame', () => {
  it('up is the project +z as the first item sees it', () => {
    close(upIn(frame([0, 0, 0])), [0, 0, 1])
    // Turned 90 about x, its z is the project's -y: the project's +z is the first item's +y.
    close(upIn(frame([9, 9, 9], [90, 0, 0])), [0, 1, 0])
  })

  it('turns a direction by the inverse of the rotation, and ignores the position', () => {
    close(inFrameOf(frame([50, 50, 50], [0, 0, 90]), [1, 0, 0]), [0, -1, 0])
  })
})

describe('airDirection', () => {
  const wind = (ahead: Vec3, yaw_deg = 0, pitch_deg = 0) => ({ speed_ms: 10, ahead, yaw_deg, pitch_deg })

  it('is the opposite of the way the thing travels', () => {
    close(airDirection(wind([1, 0, 0])), [-1, 0, 0], 12)
    close(airDirection(wind([0, 1, 0])), [0, -1, 0], 12)
  })

  it('turns by yaw about the project z: ahead x with yaw 90 travels along y, so the air goes along -y', () => {
    close(airDirection(wind([1, 0, 0], 90)), [0, -1, 0], 9)
    close(airDirection(wind([1, 0, 0], -45)), [-Math.SQRT1_2, Math.SQRT1_2, 0], 12)
  })

  it('tips by pitch: a positive pitch lifts the nose, so the air comes from below and goes up', () => {
    close(airDirection(wind([1, 0, 0], 0, 30)), [-Math.cos(Math.PI / 6), 0, -Math.sin(Math.PI / 6)], 12)
  })

  it('is a unit vector, also for a thing that travels straight up in free air', () => {
    const [x, y, z] = airDirection(wind([0, 0, 1], 20, 10))
    expect(Math.hypot(x, y, z)).toBeCloseTo(1, 12)
  })
})

describe('framesDiffer', () => {
  const a = { body: frame([0, 0, 0]), wing: frame([100, 0, 0], [0, 0, 90]) }

  it('is false for the same frames, and for a change under a micron', () => {
    expect(framesDiffer(a, { body: frame([0, 0, 0]), wing: frame([100, 0, 0], [0, 0, 90]) })).toBe(false)
    expect(framesDiffer(a, { ...a, wing: frame([100.0000001, 0, 0], [0, 0, 90]) })).toBe(false)
  })

  it('is true for a move or a turn of any item, an item gone, or one not placed', () => {
    expect(framesDiffer(a, { ...a, wing: frame([101, 0, 0], [0, 0, 90]) })).toBe(true)
    expect(framesDiffer(a, { ...a, wing: frame([100, 0, 0], [0, 0, 91]) })).toBe(true)
    expect(framesDiffer(a, { body: a.body })).toBe(true)
    expect(framesDiffer(a, { ...a, extra: frame([0, 0, 0]) })).toBe(true)
  })
})
