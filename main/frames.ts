// Frames as the engine wants them: what takes each item into the first item's frame, and the wind's way and the
// project's up as the first item sees them. Pure. A frame is the host's (`host.items.frame`): millimetres and degrees
// about the project's fixed axes, X first, then Y, then Z, applied before the position. Matrices are row-major 4x4,
// 16 numbers, as the protocol has them.

import type { Frame, Vec3 } from '@molda/sdk'
import type { Matrix } from './protocol'
import type { OutsideFlow } from './study'

type Rows = [Vec3, Vec3, Vec3]

const radians = (degrees: number): number => (degrees * Math.PI) / 180

function product(a: Rows, b: Rows): Rows {
  return a.map((row) => [0, 1, 2].map((j) => row[0] * b[0]![j]! + row[1] * b[1]![j]! + row[2] * b[2]![j]!)) as Rows
}

/** Rz·Ry·Rx of a frame's rotation, as rows. */
function rotationOf({ rotation }: Frame): Rows {
  const [x, y, z] = rotation.map(radians) as Vec3
  const [cx, sx, cy, sy, cz, sz] = [Math.cos(x), Math.sin(x), Math.cos(y), Math.sin(y), Math.cos(z), Math.sin(z)]
  const rx: Rows = [[1, 0, 0], [0, cx, -sx], [0, sx, cx]]
  const ry: Rows = [[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]]
  const rz: Rows = [[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]]
  return product(rz, product(ry, rx))
}

const transpose = (m: Rows): Rows => [0, 1, 2].map((j) => [m[0]![j]!, m[1]![j]!, m[2]![j]!]) as Rows

const apply = (m: Rows, v: Vec3): Vec3 => m.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]) as Vec3

function matrixOfParts(rows: Rows, at: Vec3): Matrix {
  return [...rows[0]!, at[0], ...rows[1]!, at[1], ...rows[2]!, at[2], 0, 0, 0, 1]
}

/** The frame as a row-major 4x4 matrix, which takes the item's millimetres into the project's. */
export const matrixOf = (frame: Frame): Matrix => matrixOfParts(rotationOf(frame), frame.position)

/** The product of two row-major 4x4 matrices: `b` first, then `a`. */
export function multiply(a: Matrix, b: Matrix): Matrix {
  return Array.from({ length: 16 }, (_, k) => {
    const [row, column] = [Math.floor(k / 4), k % 4]
    return [0, 1, 2, 3].reduce((sum, i) => sum + a[row * 4 + i]! * b[i * 4 + column]!, 0)
  })
}

/**
 * What takes a point of `frame`'s item, in its own millimetres, into the first item's frame: the first's inverse after
 * the item's own. The first item's is the identity.
 */
export function intoFirst(first: Frame, frame: Frame): Matrix {
  const back = transpose(rotationOf(first))
  const at = apply(back, first.position.map((n) => -n) as Vec3)
  return multiply(matrixOfParts(back, at), matrixOf(frame)).map((n) => n + 0)
}

/** The project's up (+z) as the first item sees it. */
export const upIn = (first: Frame): Vec3 => inFrameOf(first, [0, 0, 1])

/** A direction of the project, as the first item sees it: turned back by the first's rotation, and moved by nothing. */
export const inFrameOf = (first: Frame, direction: Vec3): Vec3 => apply(transpose(rotationOf(first)), direction).map((n) => n + 0) as Vec3

function turned(v: Vec3, axis: Vec3, angle: number): Vec3 {
  // Rodrigues' rotation of `v` about the unit `axis`.
  const [c, s] = [Math.cos(angle), Math.sin(angle)]
  const dot = axis[0] * v[0] + axis[1] * v[1] + axis[2] * v[2]
  const cross: Vec3 = [axis[1] * v[2] - axis[2] * v[1], axis[2] * v[0] - axis[0] * v[2], axis[0] * v[1] - axis[1] * v[0]]
  return [0, 1, 2].map((i) => v[i]! * c + cross[i]! * s + axis[i]! * dot * (1 - c)) as Vec3
}

const unit = (v: Vec3): Vec3 => {
  const length = Math.hypot(...v)
  return v.map((n) => n / length) as Vec3
}

/**
 * The unit vector the air moves along, in the project's frame: the opposite of the way the thing travels. The thing's
 * way is `ahead` turned by `yaw_deg` about the project's up (positive is counter-clockwise seen from above), then tipped
 * by `pitch_deg` about the horizontal across it. A positive pitch lifts the nose, so the air comes from a little below and
 * has a part along +z; a negative one brings it from above.
 */
export function airDirection({ ahead, yaw_deg, pitch_deg }: OutsideFlow['wind']): Vec3 {
  const yawed = turned(ahead, [0, 0, 1], radians(yaw_deg))
  // Straight up has no across: any horizontal axis will do.
  const across = Math.hypot(yawed[0], yawed[1]) < 1e-9 ? ([1, 0, 0] as Vec3) : unit([yawed[1], -yawed[0], 0])
  const [x, y, z] = unit(turned(yawed, across, -radians(pitch_deg)))
  return [-x + 0, -y + 0, -z + 0]
}

/** Whether two sets of frames, by item, differ by more than a micron or a millionth of a degree, or name other items. */
export function framesDiffer(a: Record<string, Frame>, b: Record<string, Frame>): boolean {
  const ids = Object.keys(a)
  if (ids.length !== Object.keys(b).length) return true
  return ids.some((id) => {
    const other = b[id]
    return !other || [...a[id]!.position, ...a[id]!.rotation].some((n, i) => Math.abs(n - [...other.position, ...other.rotation][i]!) > 1e-6)
  })
}

/**
 * What of the project a study's solve depended on besides where the items stand to each other: the way the thing travels
 * and the way the air moves, both in the project's frame, and the height of the ground where it is fixed (null for
 * free air and for the lowest point of the items). A study keeps it with its frames, so that a later move is judged
 * by what it does to the flow.
 */
export interface Stand {
  ahead: Vec3
  /** The study's own turns of the air from `ahead`, in degrees: said beside it, never worked from. */
  yaw_deg: number
  pitch_deg: number
  air: Vec3
  ground_at: number | null
}

export const standOf = ({ wind, ground }: Pick<OutsideFlow, 'wind' | 'ground'>): Stand => ({
  ahead: wind.ahead,
  yaw_deg: wind.yaw_deg,
  pitch_deg: wind.pitch_deg,
  air: airDirection(wind),
  ground_at: ground !== null && ground.at !== 'lowest' ? ground.at : null
})

/** A point given in the first item's frame (as the engine's centres of force are), in the project's. Millimetres. */
export function pointInProject(first: Frame, point: Vec3): Vec3 {
  const [x, y, z] = apply(rotationOf(first), point)
  return [x + first.position[0], y + first.position[1], z + first.position[2]]
}

/** The plane `p . up = offset` of a ground at a fixed height, in the first item's frame; null where it has none. */
export const groundOffset = (stand: Stand, first: Frame): number | null => (stand.ground_at === null ? null : stand.ground_at - first.position[2])

/**
 * What the flow depends on of where the items stand, as numbers: each other item's matrix into the first's, the project's
 * up, the thing's way and the air's way as the first item sees them, and the height of a fixed ground. A shift of all
 * the items along the ground changes none of them; turning the first item, or moving another against it, changes some.
 */
function standing(frames: Record<string, Frame>, stand: Stand): number[] {
  const [firstId, ...others] = Object.keys(frames)
  if (firstId === undefined) return []
  const first = frames[firstId]!
  return [
    ...others.flatMap((id) => intoFirst(first, frames[id]!)),
    ...upIn(first),
    ...inFrameOf(first, stand.ahead),
    ...inFrameOf(first, stand.air),
    ...(groundOffset(stand, first) === null ? [] : [groundOffset(stand, first)!])
  ]
}

/**
 * Whether parts stand otherwise to each other than they did: other parts, or one moved or turned against the first. The
 * air through parts joined is the same wherever they all stand together, so a move of them all is none. A micron or a
 * millionth counts for nothing.
 */
export function partsApart(then: Record<string, Frame>, now: Record<string, Frame>): boolean {
  const ids = Object.keys(then)
  if (ids.length !== Object.keys(now).length || ids.some((id, i) => Object.keys(now)[i] !== id)) return true
  const against = (frames: Record<string, Frame>): number[] => ids.slice(1).flatMap((id) => intoFirst(frames[ids[0]!]!, frames[id]!))
  const [a, b] = [against(then), against(now)]
  return a.some((n, i) => Math.abs(n - b[i]!) > 1e-6)
}

/**
 * Whether the items stand otherwise than they did, as far as the flow is concerned: other items, or an item against
 * another, or the first against the project's up and the wind, or against a fixed ground. A pure shift of everything
 * along the ground is none. A micron or a millionth counts for nothing.
 */
export function standsApart(then: Record<string, Frame>, now: Record<string, Frame>, stand: Stand): boolean {
  const ids = Object.keys(then)
  if (ids.length !== Object.keys(now).length || ids.some((id, i) => Object.keys(now)[i] !== id)) return true
  const [a, b] = [standing(then, stand), standing(now, stand)]
  return a.some((n, i) => Math.abs(n - b[i]!) > 1e-6)
}
