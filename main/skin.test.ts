import { describe, expect, it } from 'vitest'
import { lines, skin } from '../test/glb.mjs'
import { boundsOf, castRay, parseSkin } from './skin'

describe('parseSkin', () => {
  it('reads each node of the file as a name, its vertices and its triangles, in the order of the nodes', () => {
    const parsed = parseSkin(skin(['body', 'wing']))!
    expect(parsed.nodes.map((node) => node.name)).toEqual(['body', 'wing'])
    expect(parsed.vertices).toBe(16)
    expect(parsed.nodes.map((node) => node.first)).toEqual([0, 8])
    expect(parsed.nodes[1]!.positions.length).toBe(24)
    expect(parsed.nodes[1]!.indices.length).toBe(36)
    // The wing's first corner is 150 mm along x from the body's.
    expect([...parsed.nodes[1]!.positions.slice(0, 3)]).toEqual([150, 0, 0])
  })

  it('keeps the vertex order of lines.glb`s skin, which is flow.glb\'s, and counts the lines node apart from triangles', () => {
    const flat = parseSkin(skin(['body', 'wing']))!
    const grey = parseSkin(lines(['body', 'wing']))!
    expect(grey.nodes.map((node) => node.name)).toEqual(['skin', 'lines'])
    expect([...grey.nodes[0]!.positions]).toEqual([...flat.nodes[0]!.positions, ...flat.nodes[1]!.positions])
    // The lines are mode 1: they are in the file but no triangle.
    expect(grey.nodes[1]!.triangles).toBe(false)
  })

  it('is null for what is no GLB, a short file, a bad chunk or an accessor that reaches past the data', () => {
    const good = skin(['body'])
    expect(parseSkin(Buffer.from('hello'))).toBeNull()
    expect(parseSkin(Buffer.alloc(0))).toBeNull()
    expect(parseSkin(good.subarray(0, good.length - 40))).toBeNull()
    const wrong = Buffer.from(good)
    wrong.write('glTX', 0, 'ascii')
    expect(parseSkin(wrong)).toBeNull()
    const long = Buffer.from(good)
    long.writeUInt32LE(long.length + 100, 8)
    expect(parseSkin(long)).toBeNull()
  })
})

describe('boundsOf', () => {
  it('is the box of every vertex, and null for no vertex', () => {
    expect(boundsOf(parseSkin(skin(['body', 'wing']))!)).toEqual({ min: [0, 0, 0], max: [250, 100, 100] })
    expect(boundsOf({ nodes: [], vertices: 0 })).toBeNull()
  })
})

describe('castRay', () => {
  const parsed = parseSkin(skin(['body', 'wing']))!
  const ray = (origin: number[], direction: number[], node?: string) => castRay(parsed, origin as [number, number, number], direction as [number, number, number], node)

  it('finds the nearest face the ray meets, its node, where and which three vertices, by the vertex order of the file', () => {
    // From the front along +x, at the wing's height: the body's face at x = 0 comes first.
    const hit = ray([-500, 30, 30], [1, 0, 0])!
    expect(hit.node).toBe('body')
    expect(hit.t).toBeCloseTo(500, 6)
    expect(hit.point).toEqual([0, 30, 30])
    expect(hit.vertices).toHaveLength(3)
    expect(hit.vertices.every((v) => v >= 0 && v < 8)).toBe(true)
    expect(hit.weights.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9)
  })

  it('numbers a vertex of the second node past the first node\'s, whole file over', () => {
    const hit = ray([200, 30, 500], [0, 0, -1])!
    expect(hit.node).toBe('wing')
    expect(hit.vertices.every((v) => v >= 8 && v < 16)).toBe(true)
  })

  it('is null for a ray that misses, or points away from the skin, and sees both sides of a face', () => {
    expect(ray([-500, 300, 30], [1, 0, 0])).toBeNull()
    expect(ray([-500, 30, 30], [-1, 0, 0])).toBeNull()
    expect(ray([50, 50, 50], [1, 0, 0])!.point).toEqual([100, 50, 50])
  })

  it('looks only at the node it is asked of, and says nothing for a node the file has not', () => {
    // The body is in front of the wing on this line; asked of the wing the ray passes through it.
    expect(ray([-500, 30, 30], [1, 0, 0], 'wing')!.node).toBe('wing')
    expect(ray([-500, 30, 30], [1, 0, 0], 'tail')).toBeNull()
  })

  it('takes no ray whose direction is no number, or has no length', () => {
    expect(ray([0, 0, 0], [0, 0, 0])).toBeNull()
    expect(ray([0, 0, 0], [Number.NaN, 0, 1])).toBeNull()
  })

  it('never meets the lines of lines.glb, which are no faces', () => {
    const grey = parseSkin(lines(['body']))!
    expect(castRay(grey, [50, 50, 500], [0, 0, -1])!.node).toBe('skin')
    // The lines run at 150 mm up through the middle: a ray along z at one of them meets only the skin under it.
    expect(castRay(grey, [50, 0, 150], [0, 0, -1])!.node).toBe('skin')
    expect(castRay(grey, [50, 50, 500], [0, 0, -1], 'lines')).toBeNull()
  })
})
