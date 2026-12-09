import type { Frame, Vec3 } from '@molda/sdk'
import { describe, expect, it } from 'vitest'
import { airDirection, framesDiffer, groundOffset, inFrameOf, intoFirst, matrixOf, multiply, pointInProject, standOf, type Stand, standsApart, upIn } from './frames'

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
    close(airDirection(wind([1, 0, 0], 0, 30)), [-Math.cos(Math.PI / 6), 0, Math.sin(Math.PI / 6)], 12)
    // Whichever way the thing goes along the ground, and with a negative pitch the air comes from above.
    close(airDirection(wind([0, 1, 0], 0, 30)), [0, -Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)], 12)
    close(airDirection(wind([-1, 0, 0], 0, -20)), [Math.cos(Math.PI / 9), 0, -Math.sin(Math.PI / 9)], 12)
    close(airDirection(wind([1, 0, 0], 90, 30)), [0, -Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)], 9)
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

describe('standsApart', () => {
  const stand: Stand = { ahead: [1, 0, 0], yaw_deg: 0, pitch_deg: 0, air: [-1, 0, 0], ground_at: null }
  const a = { body: frame([0, 0, 0]), wing: frame([100, 0, 20], [0, 0, 0]) }
  /** Every item moved by `by` and turned by `turn` degrees about z, as one thing. */
  const together = (by: Vec3, turn = 0): Record<string, Frame> => ({
    body: frame(by, [0, 0, turn]),
    wing: frame([by[0] + 100 * Math.cos((turn * Math.PI) / 180), by[1] + 100 * Math.sin((turn * Math.PI) / 180), by[2] + 20], [0, 0, turn])
  })

  it('is false for the same frames, for a change under a micron, and for a shift of all along the ground', () => {
    expect(standsApart(a, a, stand)).toBe(false)
    expect(standsApart(a, { ...a, wing: frame([100.0000001, 0, 20]) }, stand)).toBe(false)
    expect(standsApart(a, together([800, -250, 0]), stand)).toBe(false)
  })

  it('is false for a shift up or down where the ground is the items own lowest point or there is none, and true over a fixed ground', () => {
    expect(standsApart(a, together([0, 0, 90]), stand)).toBe(false)
    expect(standsApart(a, together([0, 0, 90]), { ...stand, ground_at: -40 })).toBe(true)
    expect(standsApart(a, together([30, 40, 0]), { ...stand, ground_at: -40 })).toBe(false)
  })

  it('is true when one item moved or turned against the first, or one is gone, new or not placed', () => {
    expect(standsApart(a, { ...a, wing: frame([100, 0, 21]) }, stand)).toBe(true)
    expect(standsApart(a, { ...a, wing: frame([100, 0, 20], [0, 0, 5]) }, stand)).toBe(true)
    expect(standsApart(a, { body: a.body }, stand)).toBe(true)
    expect(standsApart(a, { ...a, extra: frame([0, 0, 0]) }, stand)).toBe(true)
  })

  it('is true when the first item is turned against the thing the wind goes by, though all turn alike', () => {
    expect(standsApart(a, together([0, 0, 0], 90), stand)).toBe(true)
    // With its own travel turned too, ahead would be turned with it: that is a different study, and builds.
    expect(standsApart(a, together([0, 0, 0], 90), { ...stand, ahead: [0, 1, 0], air: [0, -1, 0] })).toBe(true)
  })

  it('is true when the first item is tipped over, since the ground is no longer under it', () => {
    expect(standsApart(a, { body: frame([0, 0, 0], [30, 0, 0]), wing: a.wing }, stand)).toBe(true)
  })

  it('is false when only the first stands elsewhere and there is a single item along the ground', () => {
    expect(standsApart({ body: frame([0, 0, 0]) }, { body: frame([5, 6, 0]) }, stand)).toBe(false)
  })
})

describe('standOf', () => {
  const wind = { speed_ms: 27.8, ahead: [1, 0, 0] as Vec3, yaw_deg: 0, pitch_deg: 0 }

  it('keeps the way the thing goes, the way the air goes and the height of a fixed ground', () => {
    expect(standOf({ wind, ground: { at: -40, moving: true } })).toEqual({ ahead: [1, 0, 0], yaw_deg: 0, pitch_deg: 0, air: [-1, 0, 0], ground_at: -40 })
  })

  it('has no height for the lowest point or for free air', () => {
    expect(standOf({ wind, ground: { at: 'lowest', moving: true } }).ground_at).toBeNull()
    expect(standOf({ wind, ground: null }).ground_at).toBeNull()
  })

  it('has yaw turn the air and not the thing', () => {
    const yawed = standOf({ wind: { ...wind, yaw_deg: 90 }, ground: null })
    expect(yawed.ahead).toEqual([1, 0, 0])
    expect(yawed.air.map((n) => Math.round(n * 1e9) / 1e9 + 0)).toEqual([0, -1, 0])
  })
})

describe('groundOffset', () => {
  it("is the fixed height less the first item's own, and none for another ground", () => {
    expect(groundOffset({ ahead: [1, 0, 0], yaw_deg: 0, pitch_deg: 0, air: [-1, 0, 0], ground_at: -40 }, frame([0, 0, 250]))).toBe(-290)
    expect(groundOffset({ ahead: [1, 0, 0], yaw_deg: 0, pitch_deg: 0, air: [-1, 0, 0], ground_at: null }, frame([0, 0, 250]))).toBeNull()
  })
})

describe('pointInProject', () => {
  it('is the point itself for a first item at the origin, as the engine says it', () => {
    close(pointInProject(frame([0, 0, 0]), [1800, 20, 300]), [1800, 20, 300])
  })

  it('turns a point of the first item by its frame and then moves it: 90 degrees about z and 500 up', () => {
    close(pointInProject(frame([0, 0, 500], [0, 0, 90]), [1000, 0, 300]), [0, 1000, 800])
    close(pointInProject(frame([100, -50, 500], [0, 0, 90]), [0, 200, 0]), [-100, -50, 500])
  })

  it('agrees with inFrameOf the other way: a direction turned into the frame and back is the same', () => {
    const first = frame([7, 8, 9], [20, 30, 40])
    const into = inFrameOf(first, [0.3, 0.4, 0.5])
    const back = pointInProject(frame([0, 0, 0], first.rotation), into)
    close(back, [0.3, 0.4, 0.5])
  })
})
