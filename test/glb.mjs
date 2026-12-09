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

/** A GLB of one cube, `size` mm on a side, for each id, the cubes side by side along x, `gap` mm apart. */
export function skin(ids, { size = 100, gap = 50 } = {}) {
  const parts = ids.map((_, i) => {
    const positions = CORNERS.flatMap(([x, y, z]) => [i * (size + gap) + x * size, y * size, z * size])
    // The pressure falls from the front to the back of the cube: ramp's colours by the corner's x.
    const colours = CORNERS.flatMap(([x, , z]) => hex(RAMP[Math.round((1 - (x * 0.6 + z * 0.4)) * (RAMP.length - 1))]))
    return { positions: new Float32Array(positions), colours: new Float32Array(colours) }
  })
  const indices = new Uint16Array(TRIANGLES)
  const chunks = [Buffer.from(indices.buffer)]
  const views = [{ buffer: 0, byteOffset: 0, byteLength: chunks[0].length, target: 34963 }]
  const accessors = [{ bufferView: 0, componentType: 5123, count: indices.length, type: 'SCALAR' }]
  let offset = chunks[0].length
  const push = (data, extra) => {
    const bytes = Buffer.from(data.buffer)
    chunks.push(bytes)
    views.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, target: 34962 })
    accessors.push({ bufferView: views.length - 1, componentType: 5126, count: data.length / 3, type: 'VEC3', ...extra })
    offset += bytes.length
    return accessors.length - 1
  }
  const meshes = parts.map(({ positions, colours }) => {
    const box = { min: [0, 0, 0].map((_, k) => Math.min(...positions.filter((_, j) => j % 3 === k))), max: [0, 0, 0].map((_, k) => Math.max(...positions.filter((_, j) => j % 3 === k))) }
    const position = push(positions, box)
    const colour = push(colours, {})
    return { primitives: [{ attributes: { POSITION: position, COLOR_0: colour }, indices: 0, material: 0, mode: 4 }] }
  })
  const json = {
    asset: { version: '2.0', generator: 'tunel fixture' },
    extensionsUsed: ['KHR_materials_unlit'],
    scene: 0,
    scenes: [{ nodes: ids.map((_, i) => i) }],
    nodes: ids.map((id, i) => ({ name: id, mesh: i })),
    meshes,
    materials: [{ name: 'skin', pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 1 }, extensions: { KHR_materials_unlit: {} } }],
    buffers: [{ byteLength: offset }],
    bufferViews: views,
    accessors
  }
  const pad = (buffer, byte) => Buffer.concat([buffer, Buffer.alloc((4 - (buffer.length % 4)) % 4, byte)])
  const jsonChunk = pad(Buffer.from(JSON.stringify(json)), 0x20)
  const binChunk = pad(Buffer.concat(chunks), 0)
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

/** `flow.refs.json`: a node to an item, named by the item's id. */
export const refsOf = (ids) => ({ format: 1, nodes: Object.fromEntries(ids.map((id) => [id, id])), ranges: [] })
