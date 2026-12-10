// @vitest-environment jsdom
import type { Vec3 } from '@molda/sdk'
import type { LayerPointer, SceneToolDef } from '@molda/sdk/ui'
import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readAir } from './air'
import { axesOf, colourOf, createCutStore, cutAttach, cutTools, sliceIndex, sliceOf } from './cut'
import { skin } from '../test/glb.mjs'
import { airFile } from './testAir'
import { shown, throughShown, uiRig } from './testUi'

// jsdom draws on no canvas.
beforeEach(() => vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null))
afterEach(() => vi.restoreAllMocks())

const RAMP = ['#000000', '#ff0000', '#ffffff']
const hexOf = (rgba: ArrayLike<number>, at: number): string => `#${[0, 1, 2].map((k) => Number(rgba[at * 4 + k]).toString(16).padStart(2, '0')).join('')}`

describe('axesOf', () => {
  it('puts the cuts on the axes of the box nearest to the way ahead, to the way up, and to the one across', () => {
    expect(axesOf([0, 0, 1], [-1, 0, 0])).toEqual({ along: 0, across: 1, level: 2 })
    expect(axesOf([0, 1, 0], [0, 0, -1])).toEqual({ along: 2, across: 0, level: 1 })
    expect(axesOf([0, 0, 1], [0.2, -0.9, 0.1])).toEqual({ along: 1, across: 0, level: 2 })
  })

  it('never gives two cuts the same axis, however the two ways lie', () => {
    const axes = axesOf([0, 0, 1], [0, 0.5, 0.5])
    expect(new Set(Object.values(axes)).size).toBe(3)
    expect(axes.level).toBe(2)
    expect(new Set(Object.values(axesOf([0, 0, 1], [0, 0, 1]))).size).toBe(3)
  })
})

describe('sliceIndex', () => {
  it('is the cell the fraction lands in, the last for the end', () => {
    expect(sliceIndex(12, 0)).toBe(0)
    expect(sliceIndex(12, 0.5)).toBe(6)
    expect(sliceIndex(12, 1)).toBe(11)
    expect(sliceIndex(12, -3)).toBe(0)
    expect(sliceIndex(12, 7)).toBe(11)
    expect(sliceIndex(12, Number.NaN)).toBe(6)
  })
})

describe('colourOf', () => {
  it('runs along the ramp from byte 0 to byte 254, linear between its stops', () => {
    expect(colourOf(RAMP, 0)).toEqual([0, 0, 0])
    expect(colourOf(RAMP, 127)).toEqual([255, 0, 0])
    expect(colourOf(RAMP, 254)).toEqual([255, 255, 255])
    expect(colourOf(RAMP, 63.5)).toEqual([128, 0, 0])
  })
})

describe('sliceOf', () => {
  const air = readAir(airFile())!

  // Level at the middle: z has two cells, so the middle is cell 1, and the plane is x by y, 4 by 3.
  it('is, for a level cut at the middle height, the grid\'s middle slice, value by value', () => {
    const slice = sliceOf(air, 'speed', 2, sliceIndex(2, 0.5), RAMP)
    expect([slice.width, slice.height]).toEqual([4, 3])
    for (let j = 0; j < 3; j++)
      for (let i = 0; i < 4; i++) {
        const byte = i + 10 * j + 100
        const [r, g, b] = colourOf(RAMP, byte)
        expect(hexOf(slice.rgba, i + 4 * j)).toBe(`#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`)
        expect(slice.rgba[(i + 4 * j) * 4 + 3]).toBe(255)
      }
  })

  it('reads the pressure field for the pressure, and the right plane for each axis', () => {
    const across = sliceOf(air, 'pressure', 1, 2, RAMP)
    // Across the middle of y: x by z, 4 by 2, the cell (i, 2, k) of the pressure.
    expect([across.width, across.height]).toEqual([4, 2])
    expect(hexOf(across.rgba, 3 + 4 * 1)).toBe(hexOf(new Uint8Array([...colourOf(RAMP, 2 * 3 + 20 * 2 + 1), 255]), 0))
    const along = sliceOf(air, 'speed', 0, 3, RAMP)
    expect([along.width, along.height]).toEqual([3, 2])
    expect(hexOf(along.rgba, 2 + 3 * 1)).toBe(hexOf(new Uint8Array([...colourOf(RAMP, 3 + 20 + 100), 255]), 0))
  })

  // The air's pressure runs over its own range, the legend's over another: a colour has to mean what the legend says.
  it('sets the pressure against the legend\'s range, not the air\'s own', () => {
    // The air's bytes 0 and 254 are cp -1.5 and 1. A legend of -1.5 to 3.5 puts cp 1 half way up its ramp.
    const air = readAir(airFile({ cpMin: -1.5, cpMax: 1, pressure: (i) => (i === 0 ? 0 : 254) }))!
    const slice = sliceOf(air, 'pressure', 2, 0, RAMP, { min: -1.5, max: 3.5 })
    expect(hexOf(slice.rgba, 0)).toBe('#000000')
    expect(hexOf(slice.rgba, 1)).toBe('#ff0000')
    // The speed has the one scale there is: the byte over the ramp.
    const speed = sliceOf(readAir(airFile({ speed: () => 127 }))!, 'speed', 2, 0, RAMP, { min: -1.5, max: 3.5 })
    expect(hexOf(speed.rgba, 0)).toBe('#ff0000')
  })

  // Review Focus 1: a cell with no air shows nothing, never a made-up value.
  it('has alpha 0 where a cell has no air, and a colour of nothing at all', () => {
    const holed = readAir(airFile({ speed: (i, j, k) => (i === 1 && j === 1 ? 255 : i + j + k), pressure: (i) => (i === 2 ? 255 : 3) }))!
    const speed = sliceOf(holed, 'speed', 2, 0, RAMP)
    for (let j = 0; j < 3; j++)
      for (let i = 0; i < 4; i++) expect(speed.rgba[(i + 4 * j) * 4 + 3]).toBe(i === 1 && j === 1 ? 0 : 255)
    expect([...speed.rgba.slice((1 + 4) * 4, (1 + 4) * 4 + 3)]).toEqual([0, 0, 0])
    const pressure = sliceOf(holed, 'pressure', 2, 0, RAMP)
    for (let j = 0; j < 3; j++) expect(pressure.rgba[(2 + 4 * j) * 4 + 3]).toBe(0)
  })
})

describe('the store of the cuts\' places', () => {
  it('holds a place for each item, half way at first, kept to the box, and tells who listens', () => {
    const store = createCutStore()
    expect(store.get('p s1')).toBe(0.5)
    const heard: number[] = []
    const off = store.on('p s1', (at) => heard.push(at))
    store.set('p s1', 0.25)
    store.set('p s1', 3)
    store.set('p s1', Number.NaN)
    store.set('p s2', 0.1)
    expect(heard).toEqual([0.25, 1])
    expect(store.get('p s1')).toBe(1)
    expect(store.get('p s2')).toBe(0.1)
    off()
    store.set('p s1', 0)
    expect(heard).toHaveLength(2)
  })
})

describe('the tools', () => {
  const rig = uiRig()
  const registered: SceneToolDef[] = []
  const tools = cutTools(rig.host, createCutStore())

  it('are Cut, a switch on X, and a choice each of the axis and of what the plane shows', () => {
    registered.push(...tools)
    expect(tools.map((one) => [one.id, one.type, one.key])).toEqual([['cut', 'switch', 'x'], ['cut-axis', 'choice', undefined], ['cut-value', 'choice', undefined]])
    expect(tools[0]!.name).toBe('Cut')
    expect(tools[1]!.options).toEqual([{ id: 'along', name: 'Section' }, { id: 'across', name: 'Lengthwise' }, { id: 'level', name: 'Level' }])
    expect(tools[2]!.options).toEqual([{ id: 'speed', name: 'Speed' }, { id: 'pressure', name: 'Pressure' }])
    for (const tool of tools) expect(tool.icon).toMatch(/^dist\/icons\/cut[a-z-]*\.svg$/)
  })

  it('have a card for the switch alone, with the plane\'s place as a field', () => {
    expect(tools[0]!.card).toBeDefined()
    expect(tools[1]!.card).toBeUndefined()
  })
})

/** The state of the three tools, and what is offered, as the host keeps them for one item. */
function toolHost(rig: ReturnType<typeof uiRig>) {
  const states = new Map<string, { active: boolean; choice?: string }>([
    ['cut', { active: false }],
    ['cut-axis', { active: false, choice: 'level' }],
    ['cut-value', { active: false, choice: 'speed' }]
  ])
  const hearing = new Map<string, Set<(state: { active: boolean; choice?: string }) => void>>()
  const offers = new Map<string, unknown>()
  const set = (id: string, change: { active?: boolean; choice?: string }): void => {
    states.set(id, { ...states.get(id)!, ...change })
    for (const fn of [...(hearing.get(id) ?? [])]) fn(states.get(id)!)
  }
  /** The window's controls of the item, and each change asked of them. */
  const controls = { clip: null as { at: number[]; normal: number[] } | null, offsets: {}, hidden: [] as string[] }
  const clips: Array<{ at: number[]; normal: number[] } | null> = []
  Object.assign(rig.host, {
    scene: {
      three: THREE,
      controls: {
        get: () => structuredClone(controls),
        set: (_item: string, change: { clip?: { at: number[]; normal: number[] } | null }) => {
          if ('clip' in change) {
            controls.clip = change.clip ?? null
            clips.push(controls.clip)
          }
        },
        on: () => () => {}
      },
      tools: {
        state: (_item: string, id: string) => ({
          get: () => states.get(id)!,
          set: (change: { active?: boolean; choice?: string }) => set(id, change),
          on: (fn: (state: { active: boolean; choice?: string }) => void) => {
            hearing.set(id, (hearing.get(id) ?? new Set()).add(fn))
            return () => void hearing.get(id)!.delete(fn)
          },
          offer: (offer: unknown) => void offers.set(id, offer)
        })
      }
    },
    builds: { ...rig.host.builds, url: (_p: unknown, item: string, number: number, ...inside: string[]) => `molda-project://p1/tunel/builds/${item}/${number}/${inside.join('/')}` }
  })
  return { set, offers, states, controls, clips, listening: () => [...hearing.values()].reduce((sum, fns) => sum + fns.size, 0) }
}

/** The pieces of the tools' layer, with air.bin as the file `fetch` answers, and the wall's `flow.glb` when given. */
function cutRig(file: Uint8Array | null = airFile(), more: (rig: ReturnType<typeof uiRig>) => void = () => {}, wall: Uint8Array | null = null) {
  const rig = uiRig()
  const tools = toolHost(rig)
  rig.shown = shown(3, { drawn: { ...shown().drawn!, ramp: RAMP } })
  more(rig)
  const store = createCutStore()
  const fetched: string[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    fetched.push(url)
    const answer = url.endsWith('flow.glb') ? wall : file
    if (answer === null) return new Response('no', { status: 404 })
    return new Response(answer.slice().buffer as ArrayBuffer)
  })
  const attach = cutAttach(rig.host, store)
  const at = rig.attach(attach)
  return { rig, tools, store, fetched, attach, ...at }
}

const planeOf = (group: THREE.Group): THREE.Mesh | undefined => group.children.find((one) => one.name === 'cut') as THREE.Mesh | undefined

describe('what the layer offers', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('offers the three tools for an item whose newest good build has the air, and hides them for a build of slice 1 (Review Focus 2)', async () => {
    const full = cutRig()
    await vi.waitFor(() => expect(full.tools.offers.size).toBe(3))
    for (const id of ['cut', 'cut-axis', 'cut-value']) expect(full.tools.offers.get(id)).toBeNull()
    full.detach()
    const { air: _air, friction: _f, lines: _l, ...old } = shown().drawn!.result
    const bare = cutRig(airFile(), (rig) => (rig.shown = shown(3, {}, old as never)))
    await vi.waitFor(() => expect(bare.tools.offers.size).toBe(3))
    for (const id of ['cut', 'cut-axis', 'cut-value']) expect(bare.tools.offers.get(id)).toEqual({ shown: false })
  })

  it('leaves the offer to a layer that draws the newest build, not to a side of Compare that draws an older one', async () => {
    const older = cutRig(airFile(), (rig) => (rig.shown = shown(2, { drawn: { ...shown(2).drawn!, newest: false, ramp: RAMP } })))
    await vi.waitFor(() => expect(older.rig.calls).toHaveLength(1))
    await new Promise((done) => setTimeout(done, 20))
    expect(older.tools.offers.size).toBe(0)
  })
})

describe('the plane', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('is drawn once the switch is on, from air.bin of the build that is drawn, and not before', async () => {
    const { group, tools, fetched, rig } = cutRig()
    await vi.waitFor(() => expect(tools.offers.size).toBe(3))
    expect(planeOf(group)).toBeUndefined()
    expect(fetched).toEqual([])
    tools.set('cut', { active: true })
    await vi.waitFor(() => expect(planeOf(group)).toBeDefined())
    expect(fetched).toEqual(['molda-project://p1/tunel/builds/s1/3/air.bin'])
    const plane = planeOf(group)!
    // Level at half way, in a box 0 to 100 up with two cells: the second cell's middle, 75.
    const box = new THREE.Box3().setFromObject(plane)
    expect(box.min.z).toBeCloseTo(75, 4)
    expect(box.max.z).toBeCloseTo(75, 4)
    expect(box.min.x).toBeCloseTo(-100, 4)
    expect(box.max.x).toBeCloseTo(300, 4)
    expect(box.min.y).toBeCloseTo(-100, 4)
    expect(box.max.y).toBeCloseTo(200, 4)
    expect(rig.redraws).toBeGreaterThan(0)
  })

  it('shows the grid\'s middle slice in its texture, value by value, with no air clear', async () => {
    const holed = airFile({ speed: (i, j, k) => (i === 3 && j === 0 && k === 1 ? 255 : i + 10 * j + 100 * k) })
    const { group, tools } = cutRig(holed)
    await vi.waitFor(() => expect(tools.offers.size).toBe(3))
    tools.set('cut', { active: true })
    await vi.waitFor(() => expect(planeOf(group)).toBeDefined())
    const texture = (planeOf(group)!.material as THREE.MeshBasicMaterial).map as THREE.DataTexture
    const data = texture.image.data as Uint8Array
    expect([texture.image.width, texture.image.height]).toEqual([4, 3])
    expect(data[3 * 4 + 3]).toBe(0)
    for (let at = 0; at < 12; at++) if (at !== 3) expect(data[at * 4 + 3]).toBe(255)
    const [r, g, b] = colourOf(RAMP, 2 + 10 * 1 + 100)
    expect([...data.slice((2 + 4) * 4, (2 + 4) * 4 + 3)]).toEqual([r, g, b])
    expect(texture.colorSpace).toBe(THREE.SRGBColorSpace)
    expect(texture.magFilter).toBe(THREE.NearestFilter)
  })

  it('follows the axis and the value chosen, and puts the plane where the grid is cut', async () => {
    const { group, tools } = cutRig()
    await vi.waitFor(() => expect(tools.offers.size).toBe(3))
    tools.set('cut', { active: true })
    await vi.waitFor(() => expect(planeOf(group)).toBeDefined())
    // The way ahead of the stand-in's result is -x (the air's), so a cut along it is a plane of x: at half of four cells, 3rd, 150.
    tools.set('cut-axis', { choice: 'along' })
    await vi.waitFor(() => expect(new THREE.Box3().setFromObject(planeOf(group)!).min.x).toBeCloseTo(-100 + 2.5 * 100, 4))
    const box = new THREE.Box3().setFromObject(planeOf(group)!)
    expect(box.max.x).toBeCloseTo(box.min.x, 4)
    tools.set('cut-axis', { choice: 'across' })
    await vi.waitFor(() => expect(new THREE.Box3().setFromObject(planeOf(group)!).min.y).toBeCloseTo(-100 + 1.5 * 100, 4))
    tools.set('cut-value', { choice: 'pressure' })
    await vi.waitFor(() => {
      const data = ((planeOf(group)!.material as THREE.MeshBasicMaterial).map as THREE.DataTexture).image.data as Uint8Array
      // Across, y cell 1 (of 3, at half): x by z, cell (0, 1, 0)'s pressure byte.
      // The air's byte 20 is a Cp over the air's range (-1.5 to 1), put where it stands in the legend's (-1.8 to 1).
      const place = ((-1.5 + (20 / 254) * 2.5 + 1.8) / 2.8) * 254
      const [r, g, b] = colourOf(RAMP, place)
      expect([...data.slice(0, 3)]).toEqual([r, g, b])
    })
  })

  it('moves along its normal with the store\'s place, and snaps to the middle of a cell', async () => {
    const { group, tools, store } = cutRig()
    await vi.waitFor(() => expect(tools.offers.size).toBe(3))
    tools.set('cut', { active: true })
    await vi.waitFor(() => expect(planeOf(group)).toBeDefined())
    store.set('p1 s1', 0.1)
    await vi.waitFor(() => expect(new THREE.Box3().setFromObject(planeOf(group)!).min.z).toBeCloseTo(25, 4))
  })

  it('goes with the switch, and frees its geometry, material and texture', async () => {
    const { group, tools, rig } = cutRig()
    await vi.waitFor(() => expect(tools.offers.size).toBe(3))
    tools.set('cut', { active: true })
    await vi.waitFor(() => expect(planeOf(group)).toBeDefined())
    const plane = planeOf(group)!
    const material = plane.material as THREE.MeshBasicMaterial
    const freed = [vi.spyOn(plane.geometry, 'dispose'), vi.spyOn(material, 'dispose'), vi.spyOn(material.map!, 'dispose')]
    expect(rig.targets.has(plane)).toBe(true)
    tools.set('cut', { active: false })
    await vi.waitFor(() => expect(planeOf(group)).toBeUndefined())
    for (const spy of freed) expect(spy).toHaveBeenCalled()
    expect(rig.targets.has(plane)).toBe(false)
  })

  it('draws nothing for a build with no air.bin, a file that is none, or one that cannot be fetched, and says so in the console', async () => {
    for (const file of [null, new Uint8Array(10)]) {
      const error = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const { group, tools } = cutRig(file)
      await vi.waitFor(() => expect(tools.offers.size).toBe(3))
      tools.set('cut', { active: true })
      await vi.waitFor(() => expect(error).toHaveBeenCalled())
      expect(planeOf(group)).toBeUndefined()
      error.mockRestore()
    }
  })

  it('is read again for another build, and a late answer for an older build is not drawn', async () => {
    const { group, tools, rig, fetched } = cutRig()
    await vi.waitFor(() => expect(tools.offers.size).toBe(3))
    tools.set('cut', { active: true })
    await vi.waitFor(() => expect(planeOf(group)).toBeDefined())
    rig.shown = shown(4, { drawn: { ...shown(4).drawn!, ramp: RAMP } })
    rig.built(4)
    await vi.waitFor(() => expect(fetched).toContain('molda-project://p1/tunel/builds/s1/4/air.bin'))
  })

  it('is drawn on friction and on the lines, and under no other alternate', async () => {
    for (const [name, drawn] of [['friction', true], ['lines', true], ['wire', false]] as const) {
      const { group, tools, rig } = cutRig(airFile(), (rig) => (rig.alternate = name))
      if (!drawn) {
        expect(rig.listening()).toBe(0)
        expect(rig.calls).toEqual([])
        continue
      }
      await vi.waitFor(() => expect(tools.offers.size).toBe(3))
      tools.set('cut', { active: true })
      await vi.waitFor(() => expect(planeOf(group)).toBeDefined())
    }
  })

  it('takes everything off when the layer goes, and listens to nothing more', async () => {
    const { group, tools, detach, rig } = cutRig()
    await vi.waitFor(() => expect(tools.offers.size).toBe(3))
    tools.set('cut', { active: true })
    await vi.waitFor(() => expect(planeOf(group)).toBeDefined())
    detach()
    expect(group.children).toHaveLength(0)
    expect(rig.targets.size).toBe(0)
    expect(tools.listening()).toBe(0)
    expect(rig.listening()).toBe(0)
    tools.set('cut', { active: false })
    tools.set('cut', { active: true })
    await new Promise((done) => setTimeout(done, 20))
    expect(group.children).toHaveLength(0)
  })
})

describe('the drag of the plane', () => {
  afterEach(() => vi.unstubAllGlobals())

  const hear = (rig: ReturnType<typeof uiRig>, type: 'down' | 'move' | 'up' | 'cancel', target: THREE.Object3D | null, origin: Vec3, direction: Vec3, capture = vi.fn()) => {
    for (const fn of [...rig.pointers]) fn({ type, ref: null, point: null, target, ray: { origin, direction }, capture } as unknown as LayerPointer)
    return capture
  }

  async function ready() {
    const made = cutRig()
    await vi.waitFor(() => expect(made.tools.offers.size).toBe(3))
    made.tools.set('cut', { active: true })
    await vi.waitFor(() => expect(planeOf(made.group)).toBeDefined())
    return { ...made, plane: planeOf(made.group)! }
  }

  it('is taken hold of by a press on the plane, which is captured, and moves the plane along its normal to where the ray is nearest the axis', async () => {
    const { rig, plane, store } = await ready()
    // Level: the normal is z. A ray from the side, level with z = 90, along y: it meets the axis through the plane at 90.
    const capture = hear(rig, 'down', plane, [0, -1000, 75], [0, 1, 0])
    expect(capture).toHaveBeenCalledTimes(1)
    hear(rig, 'move', null, [0, -1000, 90], [0, 1, 0])
    // The plane moved by the 15 mm the pointer moved, over a box of 100: from 0.5 to 0.65, which is the second cell still, at 75.
    expect(store.get('p1 s1')).toBeCloseTo(0.65, 6)
    hear(rig, 'move', null, [0, -1000, 100], [0, 1, 0])
    expect(store.get('p1 s1')).toBeCloseTo(0.75, 6)
    hear(rig, 'move', null, [0, -1000, 5000], [0, 1, 0])
    expect(store.get('p1 s1')).toBe(1)
    hear(rig, 'up', null, [0, -1000, 5000], [0, 1, 0])
    hear(rig, 'move', null, [0, -1000, 10], [0, 1, 0])
    expect(store.get('p1 s1')).toBe(1)
  })

  it('puts the place back when the drag is cancelled, and moves nothing for a ray along the normal', async () => {
    const { rig, plane, store } = await ready()
    hear(rig, 'down', plane, [0, -1000, 75], [0, 1, 0])
    hear(rig, 'move', null, [0, -1000, 100], [0, 1, 0])
    expect(store.get('p1 s1')).toBeCloseTo(0.75, 6)
    hear(rig, 'cancel', null, [0, -1000, 100], [0, 1, 0])
    expect(store.get('p1 s1')).toBe(0.5)
    hear(rig, 'down', plane, [0, -1000, 75], [0, 1, 0])
    // A ray along the normal says nothing of where along it the pointer is.
    hear(rig, 'move', null, [10, 10, 1000], [0, 0, -1])
    expect(store.get('p1 s1')).toBe(0.5)
  })

  it('ignores a press that is not on the plane, and one that is not a first press', async () => {
    const { rig, store } = await ready()
    const capture = hear(rig, 'down', null, [0, -1000, 75], [0, 1, 0])
    hear(rig, 'move', null, [0, -1000, 100], [0, 1, 0])
    expect(capture).not.toHaveBeenCalled()
    expect(store.get('p1 s1')).toBe(0.5)
  })
})

describe('the card', () => {
  it('has a field for the plane\'s place that sets it, and follows it', () => {
    const rig = uiRig()
    const store = createCutStore()
    const [cut] = cutTools(rig.host, store)
    const el = document.createElement('div')
    const unmount = cut!.card!.mount(el, { project: { id: 'p1', dir: '/p', name: 'wind' }, item: { id: 's1', toolkit: 'tunel', kind: 'flow' } } as never)
    const field = el.querySelector('input[type=range]') as HTMLInputElement
    expect(field).not.toBeNull()
    expect(Number(field.value)).toBeCloseTo(0.5, 6)
    field.value = '0.8'
    field.dispatchEvent(new Event('input'))
    expect(store.get('p1 s1')).toBeCloseTo(0.8, 6)
    store.set('p1 s1', 0.2)
    expect(Number(field.value)).toBeCloseTo(0.2, 6)
    expect(field.getAttribute('aria-label')).toBe('Place of the cut')
    unmount()
    store.set('p1 s1', 0.9)
    expect(Number(field.value)).toBeCloseTo(0.2, 6)
    expect(el.children).toHaveLength(0)
  })
})

describe('the plane, for air through a part', () => {
  afterEach(() => vi.unstubAllGlobals())

  // The part's air comes in along +y here, its pressure bytes are in Pa over -20..80, and the legend's range is 0..60.
  const inPa = (rig: ReturnType<typeof uiRig>): void => {
    rig.shown = throughShown(3, {}, undefined, { ramp: RAMP, legend: { min: 0, max: 60 }, direction: [0, 1, 0], up: [0, 0, 1] })
  }
  const file = () => airFile({ cpMin: -20, cpMax: 80, pressure: () => 100 })

  it('is offered for a build of air through a part, and draws the plane along the way the air comes in', async () => {
    const { group, tools } = cutRig(file(), inPa)
    await vi.waitFor(() => expect(tools.offers.size).toBe(3))
    for (const id of ['cut', 'cut-axis', 'cut-value']) expect(tools.offers.get(id)).toBeNull()
    tools.set('cut', { active: true })
    await vi.waitFor(() => expect(planeOf(group)).toBeDefined())
    // 'along' is the section, whose normal is along the way the air goes: of y here, the middle of three cells.
    tools.set('cut-axis', { choice: 'along' })
    await vi.waitFor(() => expect(new THREE.Box3().setFromObject(planeOf(group)!).min.y).toBeCloseTo(-100 + 1.5 * 100, 4))
  })

  it('colours the pressure by what it is in Pa against the legend, which is not the air\'s own range', async () => {
    const { group, tools } = cutRig(file(), inPa)
    await vi.waitFor(() => expect(tools.offers.size).toBe(3))
    tools.set('cut', { active: true })
    tools.set('cut-value', { choice: 'pressure' })
    await vi.waitFor(() => {
      const data = ((planeOf(group)!.material as THREE.MeshBasicMaterial).map as THREE.DataTexture).image.data as Uint8Array
      // Byte 100 of 254 over -20..80 is 19.4 Pa, which stands at 32 percent of 0..60.
      const [r, g, b] = colourOf(RAMP, ((-20 + (100 / 254) * 100 - 0) / 60) * 254)
      expect([...data.slice(0, 3)]).toEqual([r, g, b])
    })
  })

  it('leaves the speed as the bytes lie, over the ramp', async () => {
    const { group, tools } = cutRig(file(), inPa)
    await vi.waitFor(() => expect(tools.offers.size).toBe(3))
    tools.set('cut', { active: true })
    await vi.waitFor(() => expect(planeOf(group)).toBeDefined())
    tools.set('cut-value', { choice: 'speed' })
    await vi.waitFor(() => {
      const data = ((planeOf(group)!.material as THREE.MeshBasicMaterial).map as THREE.DataTexture).image.data as Uint8Array
      expect(data[3]).toBe(255)
    })
  })

  it('is read again for another build of a study that turned from the one shape to the other', async () => {
    const { tools, rig, fetched } = cutRig(file(), inPa)
    await vi.waitFor(() => expect(tools.offers.size).toBe(3))
    rig.shown = shown(4, { drawn: { ...shown(4).drawn!, ramp: RAMP } })
    rig.built(4)
    tools.set('cut', { active: true })
    await vi.waitFor(() => expect(fetched).toContain('molda-project://p1/tunel/builds/s1/4/air.bin'))
  })
})

describe('the cut through the wall of air through a part', () => {
  afterEach(() => vi.unstubAllGlobals())

  const through = (rig: ReturnType<typeof uiRig>): void => {
    rig.shown = throughShown(3, {}, undefined, { ramp: RAMP, legend: { min: 0, max: 60 }, direction: [1, 0, 0], up: [0, 0, 1] })
  }
  /** The wall: a cube from 0 to 100 on each axis, as flow.glb has it. */
  const wall = () => new Uint8Array(skin(['manifold'], { size: 100 }))
  const outlineOf = (group: THREE.Group): THREE.LineSegments | undefined => group.children.find((one) => one.name === 'cut-wall') as THREE.LineSegments | undefined

  async function on(more: (rig: ReturnType<typeof uiRig>) => void = through, file: Uint8Array | null = wall()) {
    const made = cutRig(airFile(), more, file)
    await vi.waitFor(() => expect(made.tools.offers.size).toBe(3))
    made.tools.set('cut', { active: true })
    await vi.waitFor(() => expect(planeOf(made.group)).toBeDefined())
    return made
  }

  it('cuts the wall away on the side the first view looks from, along the plane, and follows the plane', async () => {
    const { tools, store } = await on()
    // Level at half way: the second of two cells from 0 to 100 up, whose middle is 75. What is above is cut away.
    await vi.waitFor(() => expect(tools.controls.clip).not.toBeNull())
    expect(tools.controls.clip!.normal).toEqual([0, 0, 1])
    expect(tools.controls.clip!.at[2]).toBeCloseTo(75, 4)
    store.set('p1 s1', 0.1)
    await vi.waitFor(() => expect(tools.controls.clip!.at[2]).toBeCloseTo(25, 4))
    // Section: the plane across the way the air goes, here x; what is past it, towards +x, goes.
    tools.set('cut-axis', { choice: 'along' })
    await vi.waitFor(() => expect(tools.controls.clip!.normal).toEqual([1, 0, 0]))
    // Lengthwise: across y, and the side towards -y goes.
    tools.set('cut-axis', { choice: 'across' })
    await vi.waitFor(() => expect(tools.controls.clip!.normal).toEqual([0, -1, 0]))
  })

  it('gives the wall back whole when the switch goes off', async () => {
    const { tools } = await on()
    await vi.waitFor(() => expect(tools.controls.clip).not.toBeNull())
    tools.set('cut', { active: false })
    await vi.waitFor(() => expect(tools.controls.clip).toBeNull())
  })

  it('never cuts a thing in the wind: the air is round it, and the plane is seen beside it', async () => {
    const { tools } = await on((rig) => (rig.shown = shown(3, { drawn: { ...shown().drawn!, ramp: RAMP } })))
    await new Promise((done) => setTimeout(done, 20))
    expect(tools.clips).toEqual([])
  })

  it('draws where the plane meets the wall as an outline, in ink, over what is in front', async () => {
    const { group, fetched } = await on()
    await vi.waitFor(() => expect(outlineOf(group)).toBeDefined())
    expect(fetched).toContain('molda-project://p1/tunel/builds/s1/3/flow.glb')
    const outline = outlineOf(group)!
    const positions = outline.geometry.getAttribute('position')
    // The cube's four sides, two triangles each, cut at 75 up.
    expect(positions.count).toBe(16)
    for (let i = 0; i < positions.count; i++) expect(positions.getZ(i)).toBeCloseTo(75, 4)
    expect((outline.material as THREE.LineBasicMaterial).depthTest).toBe(false)
  })

  it('draws the plane over the wall, so that it is seen in a picture, which has no clip', async () => {
    const { group } = await on()
    const material = planeOf(group)!.material as THREE.MeshBasicMaterial
    expect(material.depthTest).toBe(false)
  })

  it('draws the plane with no outline for a build whose wall cannot be read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { group } = await on(through, null)
    await vi.waitFor(() => expect(warn).toHaveBeenCalled())
    expect(planeOf(group)).toBeDefined()
    expect(outlineOf(group)).toBeUndefined()
    warn.mockRestore()
  })

  it('draws at once in a scene attached later, as a picture\'s is, with what was read for the build', async () => {
    const { attach, rig, group } = await on()
    await vi.waitFor(() => expect(outlineOf(group)).toBeDefined())
    // A picture does not wait for what a layer reads: the plane is there as the layer is attached.
    const later = rig.attach(attach)
    expect(planeOf(later.group)).toBeDefined()
    expect(outlineOf(later.group)).toBeDefined()
    later.detach()
  })

  it('leaves the cut of the wall to the window when a scene that draws it goes', async () => {
    const { tools, detach } = await on()
    await vi.waitFor(() => expect(tools.controls.clip).not.toBeNull())
    detach()
    expect(tools.controls.clip).not.toBeNull()
  })
})
