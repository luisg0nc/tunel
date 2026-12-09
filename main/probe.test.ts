import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { MainHost, ProjectRef } from '@molda/sdk'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { probeBin } from '../test/air.mjs'
import { cpOf, shearOf, skin } from '../test/glb.mjs'
import type { TunelCtx } from './context'
import { type ProbeAnswer, registerProbe, valuesAt } from './probe'
import { castRay, parseSkin } from './skin'

let root: string
let calls: number
/** The folder of each build the app has, by number. */
const folders = new Map<number, string>()
let handlers: Map<string, (body: unknown, who: { project: ProjectRef | null }) => unknown>
const project: ProjectRef = { id: 'p1', dir: '/p', name: 'wind' }
const WIND = 27.8
const DENSITY = 1.225
const Q = 0.5 * DENSITY * WIND * WIND

/** A build folder `n`: with the files given, or those of the stand-in engine for two items. */
function build(n: number, files: Record<string, Buffer> = { 'flow.glb': skin(['body', 'wing']), 'probe.bin': probeBin(2, WIND, DENSITY) }): string {
  const out = join(root, String(n))
  mkdirSync(out, { recursive: true })
  for (const [name, bytes] of Object.entries(files)) writeFileSync(join(out, name), bytes)
  return out
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'molda-tunel-probe-'))
  calls = 0
  handlers = new Map()
  folders.clear()
  const host = {
    ui: { handle: (op: string, fn: never) => void handlers.set(op, fn) },
    builds: {
      out: (_p: ProjectRef, study: string, number: number) => {
        calls += 1
        return study === 's1' ? (folders.get(number) ?? null) : null
      }
    }
  } as unknown as MainHost
  registerProbe({ host } as unknown as TunelCtx)
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const ask = (body: unknown): Promise<ProbeAnswer | null> => Promise.resolve(handlers.get('probe')!(body, { project })) as Promise<ProbeAnswer | null>
const box = (body: unknown) => Promise.resolve(handlers.get('skinBox')!(body, { project }))
const through = (origin: number[], direction: number[], node?: string) => ({ study: 's1', build: 4, ray: { origin, direction }, ...(node ? { node } : {}) })

describe('valuesAt, where the solver wrote no wall shear', () => {
  // The engine's probe.bin has NaN for the shear of a vertex with none: JSON cannot say it, so the answer says null.
  it('answers a shear of null if any vertex of the face has none, and the other numbers as they are', () => {
    const rows = new Float32Array([1, 10, 100, 1, 10, Number.NaN, 1, 10, 100])
    expect(valuesAt(rows, { vertices: [0, 1, 2], weights: [0.5, 0.25, 0.25] } as never)).toEqual({ cp: 1, pa: 10, shear_pa: null })
    expect(valuesAt(rows, { vertices: [0, 2, 2], weights: [0.5, 0.25, 0.25] } as never).shear_pa).toBe(100)
  })
})

describe('valuesAt', () => {
  it('reads the three numbers of a vertex of the second item at the second item\'s offset, past the first\'s eight', () => {
    const skinned = parseSkin(skin(['body', 'wing']))!
    const rows = new Float32Array(probeBin(2, WIND, DENSITY).buffer.slice(0))
    // A ray down at the wing's first corner, from just inside the corner's triangle.
    const hit = castRay(skinned, [150.001, 0.001, 500], [0, 0, -1])!
    expect(hit.node).toBe('wing')
    const near = valuesAt(rows, hit)
    // The corner at the top of the wing is its fifth vertex, number 12 of the file.
    expect(hit.vertices).toContain(12)
    expect(near.cp).toBeCloseTo(rows[12 * 3]!, 2)
    expect(near.pa).toBeCloseTo(rows[12 * 3 + 1]!, 1)
    expect(near.shear_pa).toBeCloseTo(rows[12 * 3 + 2]!, 2)
    // And the stand-in's own rule says it is cp at the corner (0, 0, 1) of the cube.
    expect(rows[12 * 3]).toBeCloseTo(cpOf([0, 0, 1]), 5)
  })

  it('weighs the three vertices of the face by where the ray met it', () => {
    const rows = Float32Array.from([1, 10, 100, 2, 20, 200, 3, 30, 300])
    expect(valuesAt(rows, { vertices: [0, 1, 2], weights: [0.5, 0.25, 0.25] } as never)).toEqual({ cp: 1.75, pa: 17.5, shear_pa: 175 })
  })
})

describe('the probe handler', () => {
  it('answers the pressure coefficient, the pressure and the shear at the skin the ray meets', async () => {
    folders.set(4, build(4))
    // Down onto the middle of the body's top, which is z = 100 and at the corners (0,0,1), (1,0,1), (1,1,1), (0,1,1).
    const answer = (await ask(through([50, 50, 500], [0, 0, -1])))!
    expect(answer.node).toBe('body')
    expect(answer.point).toEqual([50, 50, 100])
    const corners = [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]]
    // The top is two triangles; the middle is on their shared edge, a half of each of two corners' values.
    const expectedCp = (cpOf(corners[0]!) + cpOf(corners[2]!)) / 2
    expect(answer.cp).toBeCloseTo(expectedCp, 5)
    expect(answer.pa).toBeCloseTo(expectedCp * Q, 3)
    expect(answer.shear_pa).toBeCloseTo((shearOf(corners[0]!) + shearOf(corners[2]!)) / 2, 5)
  })

  it('reads a vertex of the second item at its place in the file', async () => {
    folders.set(4, build(4))
    const answer = (await ask(through([150.001, 0.001, 500], [0, 0, -1], 'wing')))!
    expect(answer.node).toBe('wing')
    expect(answer.cp).toBeCloseTo(cpOf([0, 0, 1]), 2)
  })

  it('answers null for a ray that meets no skin (Review Focus 4)', async () => {
    folders.set(4, build(4))
    expect(await ask(through([50, 500, 500], [0, 0, -1]))).toBeNull()
    expect(await ask(through([50, 50, 500], [0, 0, 1]))).toBeNull()
  })

  it('answers null for a node the build has not, and looks only in the node it is asked of', async () => {
    folders.set(4, build(4))
    expect(await ask(through([50, 50, 500], [0, 0, -1], 'tail'))).toBeNull()
    expect(await ask(through([50, 50, 500], [0, 0, -1], 'wing'))).toBeNull()
  })

  it('answers null for a build with no probe.bin, one that does not fit the skin, and a skin that is no file', async () => {
    folders.set(1, build(1, { 'flow.glb': skin(['body', 'wing']) }))
    folders.set(2, build(2, { 'flow.glb': skin(['body', 'wing']), 'probe.bin': probeBin(1, WIND, DENSITY) }))
    folders.set(3, build(3, { 'flow.glb': Buffer.from('not a glb'), 'probe.bin': probeBin(2, WIND, DENSITY) }))
    for (const number of [1, 2, 3]) expect(await ask({ ...through([50, 50, 500], [0, 0, -1]), build: number })).toBeNull()
  })

  it('answers null for a build the app has no folder of, and reads the folder from the app each time', async () => {
    expect(await ask(through([50, 50, 500], [0, 0, -1]))).toBeNull()
    folders.set(4, build(4))
    expect(await ask(through([50, 50, 500], [0, 0, -1]))).not.toBeNull()
    folders.delete(4)
    expect(await ask(through([50, 50, 500], [0, 0, -1]))).toBeNull()
    expect(calls).toBe(3)
  })

  it('reads a build once for the many questions of a moving pointer', async () => {
    const out = build(4)
    folders.set(4, out)
    expect(await ask(through([50, 50, 500], [0, 0, -1]))).not.toBeNull()
    // The files are gone from under it: what is held answers, which is what a pointer's many moves ask of.
    rmSync(out, { recursive: true })
    expect(await ask(through([60, 50, 500], [0, 0, -1]))).not.toBeNull()
  })

  it('refuses a question that is not one, and one with no project', async () => {
    await expect(ask({ study: 's1', build: 4 })).rejects.toThrow()
    await expect(ask({ ...through([0, 0, 0], [0, 0, 1]), ray: { origin: [0, 0], direction: [0, 0, 1] } })).rejects.toThrow()
    await expect(Promise.resolve(handlers.get('probe')!(through([0, 0, 0], [0, 0, 1]), { project: null }))).rejects.toThrow('No project is open')
  })
})

describe('the skin box handler', () => {
  it('answers the box of the skin, for a target of the window to cover it', async () => {
    folders.set(4, build(4))
    expect(await box({ study: 's1', build: 4 })).toEqual({ min: [0, 0, 0], max: [250, 100, 100] })
  })

  it('answers null for a build with no skin', async () => {
    expect(await box({ study: 's1', build: 4 })).toBeNull()
    folders.set(5, build(5, { 'flow.glb': Buffer.from('x') }))
    expect(await box({ study: 's1', build: 5 })).toBeNull()
  })
})

describe('the probe handler, for air through a part', () => {
  // The first column of its probe.bin is the pressure in Pa, and its result.json says it is a study of air through a part.
  const RANGE = { min: -12, max: 60 }
  const throughFiles = (): Record<string, Buffer> => ({
    'flow.glb': skin(['body', 'wing']),
    'probe.bin': probeBin(2, 1, DENSITY, RANGE),
    'result.json': Buffer.from(JSON.stringify({ type: 'through' }))
  })

  it('answers the pressure in Pa, and no pressure coefficient', async () => {
    folders.set(4, build(4, throughFiles()))
    const answer = (await ask(through([50, 50, 500], [0, 0, -1])))!
    const corners = [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]]
    const at = (corner: number[]): number => RANGE.min + ((RANGE.max - RANGE.min) * (cpOf(corner) + 1.2)) / 2.2
    expect(answer.cp).toBeNull()
    expect(answer.pa).toBeCloseTo((at(corners[0]!) + at(corners[2]!)) / 2, 3)
    expect(answer.shear_pa).toBeCloseTo((shearOf(corners[0]!) + shearOf(corners[2]!)) / 2, 5)
    expect(answer.node).toBe('body')
  })

  it('answers as an outside build does when the result is of one, or there is none to read', async () => {
    folders.set(4, build(4, { ...throughFiles(), 'result.json': Buffer.from(JSON.stringify({ type: 'outside' })) }))
    expect((await ask(through([50, 50, 500], [0, 0, -1])))!.cp).not.toBeNull()
    folders.set(5, build(5, { ...throughFiles(), 'result.json': Buffer.from('not json') }))
    expect((await ask({ ...through([50, 50, 500], [0, 0, -1]), build: 5 }))!.cp).not.toBeNull()
  })
})
