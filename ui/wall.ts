// The wall of a study of air through a part, as `flow.glb` has it, and where a plane across one of the frame's axes meets
// it: what the cut draws round its plane, so the plane's colours stand inside the wall's outline. `flow.glb` is the
// engine's (`engine/README.md`): nodes that are not moved, each a mesh of triangles, in millimetres in the study's frame.

/** Every triangle of the file, its points' coordinates 3 to a point, and 3 indices to a triangle. */
export interface Wall {
  positions: Float32Array
  indices: Uint32Array
}

interface Gltf {
  nodes?: Array<{ mesh?: number }>
  meshes?: Array<{ primitives: Array<{ attributes: { POSITION?: number }; indices?: number; mode?: number }> }>
  accessors?: Array<{ bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string }>
  bufferViews?: Array<{ byteOffset?: number; byteLength: number; byteStride?: number }>
}

const FLOAT = 5126
const INDEX_SIZES: Record<number, number> = { 5121: 1, 5123: 2, 5125: 4 }
const TRIANGLES = 4

/** The triangles of a binary glTF's nodes; null for what is not one, or has none. */
export function readWall(file: ArrayBuffer | Uint8Array): Wall | null {
  const bytes = file instanceof Uint8Array ? file : new Uint8Array(file)
  if (bytes.length < 20) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2) return null
  const jsonLength = view.getUint32(12, true)
  if (view.getUint32(16, true) !== 0x4e4f534a || 20 + jsonLength + 8 > bytes.length) return null
  let json: Gltf
  try {
    json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength))) as Gltf
  } catch {
    return null
  }
  const binAt = 20 + jsonLength
  const binLength = view.getUint32(binAt, true)
  const bin = bytes.subarray(binAt + 8, Math.min(bytes.length, binAt + 8 + binLength))
  const binView = new DataView(bin.buffer, bin.byteOffset, bin.byteLength)

  /** Where an accessor's values start in the binary chunk, and how far apart they are. */
  const placeOf = (index: number, size: number): { at: number; stride: number; count: number } | null => {
    const accessor = json.accessors?.[index]
    const buffer = accessor?.bufferView === undefined ? undefined : json.bufferViews?.[accessor.bufferView]
    if (!accessor || !buffer) return null
    const at = (buffer.byteOffset ?? 0) + (accessor.byteOffset ?? 0)
    const stride = buffer.byteStride ?? size
    if (accessor.count > 0 && at + stride * (accessor.count - 1) + size > bin.length) return null
    return { at, stride, count: accessor.count }
  }

  const positions: number[] = []
  const indices: number[] = []
  for (const node of json.nodes ?? []) {
    const mesh = node.mesh === undefined ? undefined : json.meshes?.[node.mesh]
    for (const primitive of mesh?.primitives ?? []) {
      if ((primitive.mode ?? TRIANGLES) !== TRIANGLES || primitive.attributes.POSITION === undefined) continue
      const accessor = json.accessors?.[primitive.attributes.POSITION]
      if (accessor?.componentType !== FLOAT || accessor.type !== 'VEC3') continue
      const points = placeOf(primitive.attributes.POSITION, 12)
      if (!points) continue
      const first = positions.length / 3
      for (let i = 0; i < points.count; i++) for (let k = 0; k < 3; k++) positions.push(binView.getFloat32(points.at + i * points.stride + 4 * k, true))
      if (primitive.indices === undefined) {
        for (let i = 0; i + 2 < points.count; i += 3) indices.push(first + i, first + i + 1, first + i + 2)
        continue
      }
      const size = INDEX_SIZES[json.accessors?.[primitive.indices]?.componentType ?? 0]
      const place = size === undefined ? null : placeOf(primitive.indices, size)
      if (!place || size === undefined) continue
      const read = size === 1 ? (o: number) => binView.getUint8(o) : size === 2 ? (o: number) => binView.getUint16(o, true) : (o: number) => binView.getUint32(o, true)
      for (let i = 0; i + 2 < place.count; i += 3) {
        const a = read(place.at + i * place.stride)
        const b = read(place.at + (i + 1) * place.stride)
        const c = read(place.at + (i + 2) * place.stride)
        if (a < points.count && b < points.count && c < points.count) indices.push(first + a, first + b, first + c)
      }
    }
  }
  if (indices.length === 0) return null
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) }
}

/**
 * Where the plane of the points whose coordinate `axis` is `value` meets the wall: segments, each two points of three
 * coordinates. A point on the plane counts as above it, so a line that runs through corners is drawn once.
 */
export function sectionOf({ positions, indices }: Wall, axis: 0 | 1 | 2, value: number): Float32Array {
  const out: number[] = []
  const side = (v: number): number => positions[v * 3 + axis]! - value
  const cross = (a: number, b: number, da: number, db: number): void => {
    const t = da / (da - db)
    for (let k = 0; k < 3; k++) out.push(positions[a * 3 + k]! + t * (positions[b * 3 + k]! - positions[a * 3 + k]!))
  }
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const v = [indices[t]!, indices[t + 1]!, indices[t + 2]!]
    const d = v.map(side)
    const above = d.map((one) => one >= 0)
    const count = above.filter(Boolean).length
    if (count === 0 || count === 3) continue
    // The corner alone on its side, and the two edges from it that cross the plane.
    const lone = above.findIndex((one) => one === (count === 1))
    const a = v[lone]!
    const da = d[lone]!
    const before = out.length
    for (const other of [(lone + 1) % 3, (lone + 2) % 3]) cross(a, v[other]!, da, d[other]!)
    const length = Math.hypot(out[before + 3]! - out[before]!, out[before + 4]! - out[before + 1]!, out[before + 5]! - out[before + 2]!)
    // Two crossings at one corner of the plane make no line.
    if (!(length > 1e-9)) out.length = before
  }
  return Float32Array.from(out)
}
