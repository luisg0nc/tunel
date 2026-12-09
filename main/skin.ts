// The skin of a build as `flow.glb` says it, read for the probe: each node's vertices and triangles, in the order of the
// file, which is the order of `probe.bin`'s rows. Nothing else of the file is read, and what does not fit its own byte
// ranges is no skin: the probe says nothing rather than a value of another vertex.

import type { Vec3 } from '@molda/sdk'

/** The most a skin file may be, bytes: well over what the engine writes. */
export const MAX_SKIN_BYTES = 256 * 1024 * 1024

export interface SkinNode {
  name: string
  /** The index of its first vertex among all the vertices of the file's nodes, in order. */
  first: number
  /** x, y, z of each vertex, millimetres. */
  positions: Float32Array
  /** Three vertex numbers of the node (not of the file) to a triangle; empty for a node of lines. */
  indices: Uint32Array
  /** Whether it is drawn in triangles: a node of lines is not a surface. */
  triangles: boolean
}

export interface Skin {
  nodes: SkinNode[]
  /** All the vertices, over every node. */
  vertices: number
}

interface Json {
  nodes?: Array<{ name?: unknown; mesh?: unknown }>
  meshes?: Array<{ primitives?: Array<{ attributes?: Record<string, number>; indices?: number; mode?: number }> }>
  accessors?: Array<{ bufferView?: number; byteOffset?: number; componentType?: number; count?: number; type?: string }>
  bufferViews?: Array<{ buffer?: number; byteOffset?: number; byteLength?: number; byteStride?: number }>
}

const FLOAT = 5126
const INDEX_BYTES: Record<number, number> = { 5121: 1, 5123: 2, 5125: 4 }

const isIndex = (value: unknown, below: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < below

/** The skin of a binary glTF, or null for a file that is not one this reads whole. */
export function parseSkin(file: Buffer): Skin | null {
  try {
    if (file.length < 20 || file.length > MAX_SKIN_BYTES || file.toString('ascii', 0, 4) !== 'glTF' || file.readUInt32LE(4) !== 2 || file.readUInt32LE(8) !== file.length) return null
    let json: Json | null = null
    let data: Buffer | null = null
    for (let at = 12; at + 8 <= file.length; ) {
      const length = file.readUInt32LE(at)
      const type = file.toString('ascii', at + 4, at + 8)
      const body = file.subarray(at + 8, at + 8 + length)
      if (body.length !== length) return null
      if (type === 'JSON' && json === null) json = JSON.parse(body.toString('utf8')) as Json
      else if (type === 'BIN\0' && data === null) data = body
      at += 8 + length
    }
    if (!json || !data) return null
    return skinOf(json, data)
  } catch {
    return null
  }
}

function skinOf(json: Json, data: Buffer): Skin | null {
  const accessors = json.accessors ?? []
  const views = json.bufferViews ?? []
  /** The bytes of an accessor, as its view and offset say, or null when they do not fit the data. */
  const bytesOf = (index: number, type: string, wide: number[]): { at: number; count: number; width: number } | null => {
    const accessor = accessors[index]
    if (!accessor || accessor.type !== type || !isIndex(accessor.bufferView, views.length) || !isIndex(accessor.count, 2 ** 31)) return null
    const width = accessor.componentType
    if (width === undefined || !wide.includes(width)) return null
    const view = views[accessor.bufferView]!
    if (view.buffer !== 0 || view.byteStride !== undefined) return null
    const size = (width === FLOAT ? 4 : INDEX_BYTES[width]!) * (type === 'VEC3' ? 3 : 1)
    const at = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0)
    if (at + size * accessor.count > data.length || at + size * accessor.count > (view.byteOffset ?? 0) + (view.byteLength ?? 0)) return null
    return { at, count: accessor.count, width: size / (type === 'VEC3' ? 3 : 1) }
  }

  const nodes: SkinNode[] = []
  let first = 0
  for (const node of json.nodes ?? []) {
    if (node.mesh === undefined) continue
    const mesh = isIndex(node.mesh, (json.meshes ?? []).length) ? json.meshes![node.mesh] : undefined
    if (!mesh || typeof node.name !== 'string') return null
    const positions: number[] = []
    const indices: number[] = []
    let triangles = true
    for (const primitive of mesh.primitives ?? []) {
      const position = primitive.attributes?.POSITION
      const where = position === undefined ? null : bytesOf(position, 'VEC3', [FLOAT])
      if (!where) return null
      const base = positions.length / 3
      for (let k = 0; k < where.count * 3; k++) positions.push(data.readFloatLE(where.at + 4 * k))
      if ((primitive.mode ?? 4) !== 4) {
        triangles = false
        continue
      }
      if (primitive.indices === undefined) {
        for (let k = 0; k + 2 < where.count; k += 3) indices.push(base + k, base + k + 1, base + k + 2)
        continue
      }
      const list = bytesOf(primitive.indices, 'SCALAR', Object.keys(INDEX_BYTES).map(Number))
      if (!list) return null
      const read = list.width === 4 ? (k: number) => data.readUInt32LE(list.at + 4 * k) : list.width === 2 ? (k: number) => data.readUInt16LE(list.at + 2 * k) : (k: number) => data.readUInt8(list.at + k)
      for (let k = 0; k + 2 < list.count; k += 3) {
        const [a, b, c] = [read(k), read(k + 1), read(k + 2)]
        if (a >= where.count || b >= where.count || c >= where.count) return null
        indices.push(base + a, base + b, base + c)
      }
    }
    nodes.push({ name: node.name, first, positions: Float32Array.from(positions), indices: Uint32Array.from(indices), triangles })
    first += positions.length / 3
  }
  return { nodes, vertices: first }
}

/** The box of every vertex of the nodes that are faces, or null when there are none. */
export function boundsOf(skin: Skin): { min: Vec3; max: Vec3 } | null {
  const min: Vec3 = [Infinity, Infinity, Infinity]
  const max: Vec3 = [-Infinity, -Infinity, -Infinity]
  for (const node of skin.nodes) {
    if (!node.triangles) continue
    for (let k = 0; k < node.positions.length; k++) {
      const axis = k % 3
      min[axis] = Math.min(min[axis]!, node.positions[k]!)
      max[axis] = Math.max(max[axis]!, node.positions[k]!)
    }
  }
  return min.every(Number.isFinite) ? { min, max } : null
}

export interface RayHit {
  node: string
  /** Where on the file's triangles: the three vertices, numbered over the whole file, and what each weighs at the hit. */
  vertices: [number, number, number]
  weights: [number, number, number]
  /** Along the ray, in the length of its direction. */
  t: number
  point: Vec3
}

/**
 * The nearest face the ray meets, from the front or the back, in front of its origin. Of `only`, one node's faces alone.
 * Möller and Trumbore's, in double precision.
 */
export function castRay(skin: Skin, origin: Vec3, direction: Vec3, only?: string): RayHit | null {
  const [ox, oy, oz] = origin
  const [dx, dy, dz] = direction
  if (![ox, oy, oz, dx, dy, dz].every(Number.isFinite) || Math.hypot(dx, dy, dz) === 0) return null
  let best: RayHit | null = null
  for (const node of skin.nodes) {
    if (!node.triangles || (only !== undefined && node.name !== only)) continue
    const { positions, indices } = node
    for (let at = 0; at + 2 < indices.length; at += 3) {
      const a = indices[at]! * 3
      const b = indices[at + 1]! * 3
      const c = indices[at + 2]! * 3
      const e1x = positions[b]! - positions[a]!
      const e1y = positions[b + 1]! - positions[a + 1]!
      const e1z = positions[b + 2]! - positions[a + 2]!
      const e2x = positions[c]! - positions[a]!
      const e2y = positions[c + 1]! - positions[a + 1]!
      const e2z = positions[c + 2]! - positions[a + 2]!
      const px = dy * e2z - dz * e2y
      const py = dz * e2x - dx * e2z
      const pz = dx * e2y - dy * e2x
      const det = e1x * px + e1y * py + e1z * pz
      if (Math.abs(det) < 1e-12) continue
      const sx = ox - positions[a]!
      const sy = oy - positions[a + 1]!
      const sz = oz - positions[a + 2]!
      const u = (sx * px + sy * py + sz * pz) / det
      if (u < 0 || u > 1) continue
      const qx = sy * e1z - sz * e1y
      const qy = sz * e1x - sx * e1z
      const qz = sx * e1y - sy * e1x
      const v = (dx * qx + dy * qy + dz * qz) / det
      if (v < 0 || u + v > 1) continue
      const t = (e2x * qx + e2y * qy + e2z * qz) / det
      if (t <= 0 || (best && t >= best.t)) continue
      best = {
        node: node.name,
        vertices: [node.first + indices[at]!, node.first + indices[at + 1]!, node.first + indices[at + 2]!],
        weights: [1 - u - v, u, v],
        t,
        point: [ox + dx * t, oy + dy * t, oz + dz * t]
      }
    }
  }
  return best
}
