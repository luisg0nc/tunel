// Writes the skin the stand-in engine answers: one coloured cube to an item, a node named by the item's id, in
// millimetres with Z up, with a colour at each corner from the ramp as the engine's `flow.glb` has them. It is no model
// of a flow: it is the shape of the file. `make-fixtures.mjs` writes the two files kept under `fixtures/solved/` with it.

/** The colour at each end of a pressure coefficient's range, from the lowest to the highest. */
export const RAMP = ['#313695', '#4575b4', '#74add1', '#abd9e9', '#e0f3f8', '#fee090', '#fdae61', '#f46d43', '#d73027']

const hex = (colour) => [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16) / 255)

const CORNERS = [
  [0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0],
  [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]
]
const TRIANGLES = [
  0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4,
  1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7
]

/** The pressure coefficient at each corner of a cube, from the front's 1 to the back's -1.2: what the stand-in says of it. */
export const cpOf = ([x, , z]) => 1 - (x * 0.6 + z * 0.4) * 2.2

/** The wall shear at each corner of a cube in pascals: the sides rub the most, and no more than `FRICTION_MAX`. */
export const FRICTION_MAX = 3.2
export const shearOf = ([x, y, z]) => FRICTION_MAX * (0.25 + 0.75 * ((y + z) / 2)) * (1 - x * 0.5)

/** The corners of the cube of item `i`, in millimetres. */
export const cornersOf = (i, { size = 100, gap = 50 } = {}) => CORNERS.map(([x, y, z]) => [i * (size + gap) + x * size, y * size, z * size])

/** The colour at a corner by pressure: the ramp from the highest value to the lowest. */
const byPressure = (corner) => hex(RAMP[Math.round((1 - (corner[0] * 0.6 + corner[2] * 0.4)) * (RAMP.length - 1))])
/** The colour at a corner by wall shear: the ramp from 0 to `FRICTION_MAX`. */
const byShear = (corner) => hex(RAMP[Math.round((shearOf(corner) / FRICTION_MAX) * (RAMP.length - 1))])

/**
 * A GLB of nodes, each `{ name, positions, colours, indices, mode }`: Float32Array positions and colours (3 to a
 * vertex), Uint16Array indices, and a glTF primitive mode (4 triangles, 1 lines). Millimetres, Z up, unlit.
 */
function pack(nodes) {
  const chunks = []
  const views = []
  const accessors = []
  let offset = 0
  const push = (data, target, extra) => {
    const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
    chunks.push(bytes)
    views.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, target })
    offset += bytes.length
    return { bufferView: views.length - 1, ...extra }
  }
  const meshes = nodes.map(({ positions, colours, indices, mode }) => {
    const box = { min: [0, 0, 0].map((_, k) => Math.min(...positions.filter((_, j) => j % 3 === k))), max: [0, 0, 0].map((_, k) => Math.max(...positions.filter((_, j) => j % 3 === k))) }
    accessors.push(push(indices, 34963, { componentType: 5123, count: indices.length, type: 'SCALAR' }))
    const index = accessors.length - 1
    accessors.push(push(positions, 34962, { componentType: 5126, count: positions.length / 3, type: 'VEC3', ...box }))
    const position = accessors.length - 1
    accessors.push(push(colours, 34962, { componentType: 5126, count: colours.length / 3, type: 'VEC3' }))
    const colour = accessors.length - 1
    return { primitives: [{ attributes: { POSITION: position, COLOR_0: colour }, indices: index, material: 0, mode }] }
  })
  const json = {
    asset: { version: '2.0', generator: 'tunel fixture' },
    extensionsUsed: ['KHR_materials_unlit'],
    scene: 0,
    scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes: nodes.map(({ name }, i) => ({ name, mesh: i })),
    meshes,
    materials: [{ name: 'skin', pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 1 }, extensions: { KHR_materials_unlit: {} } }],
    buffers: [{ byteLength: offset }],
    bufferViews: views,
    accessors
  }
  const pad = (buffer, byte) => Buffer.concat([buffer, Buffer.alloc((4 - (buffer.length % 4)) % 4, byte)])
  const jsonChunk = pad(Buffer.from(JSON.stringify(json)), 0x20)
  const binChunk = pad(Buffer.concat(chunks.map((chunk) => pad(chunk, 0))), 0)
  const header = Buffer.alloc(12)
  header.write('glTF', 0, 'ascii')
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(12 + 8 + jsonChunk.length + 8 + binChunk.length, 8)
  const label = (length, type) => {
    const head = Buffer.alloc(8)
    head.writeUInt32LE(length, 0)
    head.write(type, 4, 'ascii')
    return head
  }
  return Buffer.concat([header, label(jsonChunk.length, 'JSON'), jsonChunk, label(binChunk.length, 'BIN\0'), binChunk])
}

const cubes = (ids, options) => {
  const { size = 100, gap = 50 } = options ?? {}
  return ids.map((_, i) => new Float32Array(CORNERS.flatMap(([x, y, z]) => [i * (size + gap) + x * size, y * size, z * size])))
}

/**
 * A GLB of one cube, `size` mm on a side, for each id, the cubes side by side along x, `gap` mm apart, a node for each,
 * coloured by `by`: `pressure` (flow.glb) or `shear` (friction.glb).
 */
export function skin(ids, { size = 100, gap = 50, by = 'pressure' } = {}) {
  const colourOf = by === 'shear' ? byShear : byPressure
  const indices = new Uint16Array(TRIANGLES)
  return pack(cubes(ids, { size, gap }).map((positions, i) => ({
    name: ids[i],
    positions,
    colours: new Float32Array(CORNERS.flatMap((corner) => colourOf(corner))),
    indices,
    mode: 4
  })))
}

/** The grey the skin of lines.glb is. */
export const GREY = '#8a8a8a'

/**
 * lines.glb: the node `skin`, all the cubes in one in the order of flow.glb's vertices, in grey, and the node `lines`,
 * LINES, with vertex colours by speed. The lines are straight, along x through the middle of the items' box, `count`
 * of them, and `points` is how many vertices they have in all.
 */
export function lines(ids, { count = 6, steps = 12, speedMax = 40, ...options } = {}) {
  const parts = cubes(ids, options)
  const positions = new Float32Array(parts.flatMap((part) => [...part]))
  const grey = hex(GREY)
  const colours = new Float32Array(positions.length / 3 * 3).map((_, k) => grey[k % 3])
  const indices = new Uint16Array(ids.flatMap((_, i) => TRIANGLES.map((v) => v + i * CORNERS.length)))
  const reach = ids.length * 150 + 400
  const path = []
  const rainbow = []
  const lineIndices = []
  for (let line = 0; line < count; line += 1) {
    const y = -200 + (line + 0.5) * (400 / count)
    for (let k = 0; k < steps; k += 1) {
      const t = k / (steps - 1)
      path.push(-200 + t * reach, y, 150)
      rainbow.push(...hex(RAMP[Math.round(t * (RAMP.length - 1))]))
      if (k > 0) lineIndices.push(line * steps + k - 1, line * steps + k)
    }
  }
  void speedMax
  return pack([
    { name: 'skin', positions, colours, indices, mode: 4 },
    { name: 'lines', positions: new Float32Array(path), colours: new Float32Array(rainbow), indices: new Uint16Array(lineIndices), mode: 1 }
  ])
}

/** How many vertices the lines of `lines(ids, options)` have, which is what a result says in `lines.points`. */
export const lineVertices = ({ count = 6, steps = 12 } = {}) => count * steps

/** `flow.refs.json`: a node to an item, named by the item's id. */
export const refsOf = (ids) => ({ format: 1, nodes: Object.fromEntries(ids.map((id) => [id, id])), ranges: [] })
