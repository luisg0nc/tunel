// Cut: a plane through the air, coloured by the speed or by the pressure (a coefficient outside, pascals through a part),
// from `air.bin` of the build that is drawn. A switch ("Cut", key X) puts it there, a choice says which way it lies
// (Section, Lengthwise or Level, the planes whose normal is the way ahead, the way across it, and up: their ids are
// along, across and level), another what it shows, and a drag on the plane, or a field in
// the switch's card, moves it along its normal. The plane is the box's own cells: of the grid's three axes it takes the
// one nearest each way, and shows the slice the plane lies in, cell for cell, with nothing drawn where a cell has no air.
// What the person has set stays in the window for the run (`createCutStore`), in no file.

import type { Vec3 } from '@molda/sdk'
import type { Layer, LayerContext, LayerPointer, SceneToolDef, SceneToolState, UiHost } from '@molda/sdk/ui'
import type * as Three from 'three'
import { hasAir } from '../main/protocol'
import type { FlowShown } from '../main/window'
import { type Air, NO_AIR, readAir, TOP_BYTE } from './air'

/**
 * What the cut needs of the build drawn, of either shape: the colours and the range they stand for (a coefficient outside,
 * pascals through a part), and the two ways that set the plane's axes.
 */
interface Cutting {
  build: number
  newest: boolean
  /** Whether the build wrote an air.bin. */
  air: boolean
  ramp: string[]
  range: { min: number; max: number }
  up: Vec3
  direction: Vec3
}

/** The cut's part of what the main side told; null for a build it told nothing of. */
function cuttingOf({ drawn, through }: FlowShown): Cutting | null {
  if (through) return { build: through.build, newest: through.newest, air: through.result.air !== undefined, ramp: through.ramp, range: through.legend, up: through.up, direction: through.direction }
  if (!drawn) return null
  return { build: drawn.build, newest: drawn.newest, air: hasAir(drawn.result), ramp: drawn.ramp, range: drawn.cp, up: drawn.result.up, direction: drawn.result.wind.direction }
}
type Which = 'speed' | 'pressure'
type Axis = 0 | 1 | 2
type Cut = 'along' | 'across' | 'level'

/** The tools' ids, as the layer offers them for each item. */
const TOOLS = ['cut', 'cut-axis', 'cut-value'] as const
const CUTS: Array<{ id: Cut; name: string }> = [
  { id: 'along', name: 'Section' },
  { id: 'across', name: 'Lengthwise' },
  { id: 'level', name: 'Level' }
]
const WHICH: Array<{ id: Which; name: string }> = [
  { id: 'speed', name: 'Speed' },
  { id: 'pressure', name: 'Pressure' }
]
/** A ramp for a result that does not carry its colours. */
const PLAIN = ['#000000', '#ffffff']

// ---- What does not need a window. ----

const dominant = (v: Vec3, not: readonly number[] = []): Axis =>
  ([0, 1, 2] as const).filter((k) => !not.includes(k)).reduce((best, k) => (Math.abs(v[k]) > Math.abs(v[best]) ? k : best))

/**
 * The grid's axis of each cut. The box's axes are the frame's own, so a way that lies between two is put on the nearer:
 * `level` on the one most along `up`, `along` on the one most along the air's way of the others, `across` on the last.
 */
export function axesOf(up: Vec3, direction: Vec3): Record<Cut, Axis> {
  const level = dominant(up)
  const along = dominant(direction, [level])
  const across = ([0, 1, 2] as const).find((k) => k !== level && k !== along)!
  return { along, across, level }
}

/** The cell of `count` that a place from 0 to 1 across the box lands in; the middle one for a place that is none. */
export function sliceIndex(count: number, fraction: number): number {
  if (!Number.isFinite(fraction)) return Math.floor(count / 2)
  return Math.min(count - 1, Math.max(0, Math.floor(fraction * count)))
}

const hexByte = (colour: string, at: number): number => parseInt(colour.slice(1 + 2 * at, 3 + 2 * at), 16)

/** The colour of a byte, 0 to 254 over the ramp's stops, which are as far apart as each other, linear between. */
export function colourOf(ramp: string[], byte: number): [number, number, number] {
  const stops = ramp.length >= 2 ? ramp : PLAIN
  const at = Math.min(1, Math.max(0, byte / TOP_BYTE)) * (stops.length - 1)
  const low = Math.min(stops.length - 2, Math.floor(at))
  const share = at - low
  return [0, 1, 2].map((k) => Math.round(hexByte(stops[low]!, k) * (1 - share) + hexByte(stops[low + 1]!, k) * share)) as [number, number, number]
}

/** The two axes that lie in a plane of `axis`, in order: the plane's width, then its height. */
const inPlane = (axis: Axis): [Axis, Axis] => ([0, 1, 2] as const).filter((k) => k !== axis) as [Axis, Axis]

export interface Slice {
  width: number
  height: number
  /** Red, green, blue and alpha of each cell, the first axis of the plane fastest. Alpha is 0 for a cell with no air. */
  rgba: Uint8Array
}

/**
 * The slice `index` of the grid across `axis`, of the speed or the pressure, coloured by `ramp`. The speed's bytes lie
 * over the ramp as they are. The pressure's lie over the air's own range (Cp of a thing in the wind, Pa through a part),
 * which is not the legend's, so each is put where its value stands in `range`, the legend's, and a colour means what the
 * legend says.
 */
export function sliceOf(air: Air, which: Which, axis: Axis, index: number, ramp: string[], range?: { min: number; max: number }): Slice {
  const [u, v] = inPlane(axis)
  const [nx, ny] = air.n
  const field = which === 'speed' ? air.speed : air.pressure
  const width = air.n[u]
  const height = air.n[v]
  const rgba = new Uint8Array(width * height * 4)
  const cell: [number, number, number] = [0, 0, 0]
  cell[axis] = index
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      cell[u] = i
      cell[v] = j
      const byte = field[cell[0] + nx * (cell[1] + ny * cell[2])]!
      const at = (i + width * j) * 4
      // A cell with no air stays clear, whatever its colour would have been.
      if (byte === NO_AIR) continue
      let place = byte
      if (which === 'pressure' && range && range.max > range.min) {
        const cp = air.cpMin + (byte / TOP_BYTE) * (air.cpMax - air.cpMin)
        place = Math.min(1, Math.max(0, (cp - range.min) / (range.max - range.min))) * TOP_BYTE
      }
      rgba.set(colourOf(ramp, place), at)
      rgba[at + 3] = 255
    }
  return { width, height, rgba }
}

export interface CutStore {
  /** Where the plane is across its box, from 0 to 1, for a project and item (`<project id> <item id>`): half way at first. */
  get(key: string): number
  /** Moves it, kept to the box, and tells whoever listens to that key; a number that is none is left. */
  set(key: string, fraction: number): void
  on(key: string, fn: (fraction: number) => void): () => void
}

export function createCutStore(): CutStore {
  const at = new Map<string, number>()
  const hearing = new Map<string, Set<(fraction: number) => void>>()
  return {
    get: (key) => at.get(key) ?? 0.5,
    set(key, fraction) {
      if (!Number.isFinite(fraction)) return
      const next = Math.min(1, Math.max(0, fraction))
      if (next === (at.get(key) ?? 0.5)) return
      at.set(key, next)
      for (const fn of [...(hearing.get(key) ?? [])]) fn(next)
    },
    on(key, fn) {
      const set = hearing.get(key) ?? new Set()
      hearing.set(key, set.add(fn))
      return () => void set.delete(fn)
    }
  }
}

// ---- The tools. ----

/** The three tools of the bar, for a study. */
export function cutTools(_host: UiHost, store: CutStore): SceneToolDef[] {
  return [
    {
      id: 'cut',
      name: 'Cut',
      icon: 'dist/icons/cut.svg',
      key: 'x',
      type: 'switch',
      card: {
        mount(el, { project, item }) {
          const key = `${project.id} ${item.id}`
          const doc = el.ownerDocument
          const label = doc.createElement('label')
          label.className = 'molda-field-label'
          label.textContent = 'Place of the cut'
          const field = doc.createElement('input')
          field.type = 'range'
          field.min = '0'
          field.max = '1'
          field.step = '0.01'
          field.className = 'molda-field'
          field.setAttribute('aria-label', 'Place of the cut')
          field.value = String(store.get(key))
          field.addEventListener('input', () => store.set(key, Number(field.value)))
          const note = doc.createElement('p')
          note.textContent = 'Drag the plane in the view, or set its place here. Cells with no air are left clear.'
          el.append(label, field, note)
          const off = store.on(key, (fraction) => void (field.value = String(fraction)))
          return () => {
            off()
            el.replaceChildren()
          }
        }
      }
    },
    { id: 'cut-axis', name: 'Cut plane', icon: 'dist/icons/cut-axis.svg', type: 'choice', options: CUTS.map(({ id, name }) => ({ id, name })) },
    { id: 'cut-value', name: 'Cut shows', icon: 'dist/icons/cut-value.svg', type: 'choice', options: WHICH.map(({ id, name }) => ({ id, name })) }
  ]
}

// ---- The layer. ----

const whyOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/**
 * The layer that keeps the three tools' offer for each item, and draws the plane while the switch is on. It is attached
 * in every scene that draws a study, over the main content and over friction and the flow lines, and under no other.
 */
export function cutAttach(host: UiHost, store: CutStore): (layer: Layer, ctx: LayerContext) => () => void {
  return (layer, ctx) => {
    if (ctx.alternate !== null && ctx.alternate !== 'friction' && ctx.alternate !== 'lines') return () => {}
    const three = host.scene.three
    const { project, item } = ctx
    const key = `${project.id} ${item.id}`
    const tool = (id: (typeof TOOLS)[number]) => host.scene.tools.state(item.id, id)
    let live = true
    /** What the main side said of the build drawn, and the air of it once it is read. */
    let drawn: Cutting | null = null
    let air: { build: number; air: Air } | null = null
    /** Counts what was asked of the main side, and of the file: an answer that comes after a newer question is dropped. */
    let asked = 0
    let loading = 0
    let plane: Three.Mesh | null = null
    /** What the plane stands for: where its axis is and its middle, for a drag. */
    let at: { axis: Axis; min: number; size: number; middle: Vec3 } | null = null
    let drag: { start: number; from: number } | null = null

    function remove(): void {
      if (!plane) return
      layer.targets.remove(plane)
      layer.group.remove(plane)
      const material = plane.material as Three.MeshBasicMaterial
      plane.geometry.dispose()
      material.map?.dispose()
      material.dispose()
      plane = null
      at = null
    }

    function show(): void {
      remove()
      if (!live || !air || !drawn || !isOn()) return layer.redraw()
      const { air: grid } = air
      const axes = axesOf(drawn.up, drawn.direction)
      const axis = axes[(tool('cut-axis').get().choice ?? 'along') as Cut] ?? axes.along
      const which: Which = tool('cut-value').get().choice === 'pressure' ? 'pressure' : 'speed'
      const index = sliceIndex(grid.n[axis], store.get(key))
      const slice = sliceOf(grid, which, axis, index, drawn.ramp, drawn.range)
      const [u, v] = inPlane(axis)
      const cell = (grid.max[axis] - grid.min[axis]) / grid.n[axis]
      const along = grid.min[axis] + (index + 0.5) * cell
      const corner = (a: number, b: number): number[] => {
        const point = [0, 0, 0]
        point[axis] = along
        point[u] = a ? grid.max[u] : grid.min[u]
        point[v] = b ? grid.max[v] : grid.min[v]
        return point
      }
      const geometry = new three.BufferGeometry()
      geometry.setAttribute('position', new three.Float32BufferAttribute([...corner(0, 0), ...corner(1, 0), ...corner(1, 1), ...corner(0, 1)], 3))
      geometry.setAttribute('uv', new three.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2))
      geometry.setIndex([0, 1, 2, 0, 2, 3])
      const texture = new three.DataTexture(slice.rgba, slice.width, slice.height, three.RGBAFormat)
      texture.colorSpace = three.SRGBColorSpace
      texture.magFilter = three.NearestFilter
      texture.minFilter = three.NearestFilter
      texture.needsUpdate = true
      const material = new three.MeshBasicMaterial({ map: texture, side: three.DoubleSide, transparent: true, alphaTest: 0.5, depthWrite: false })
      plane = new three.Mesh(geometry, material)
      plane.name = 'cut'
      plane.frustumCulled = false
      const middle: Vec3 = [0, 0, 0]
      for (const k of [0, 1, 2] as const) middle[k] = k === axis ? 0 : (grid.min[k] + grid.max[k]) / 2
      at = { axis, min: grid.min[axis], size: grid.max[axis] - grid.min[axis], middle }
      layer.group.add(plane)
      layer.targets.add(plane)
      layer.redraw()
    }

    function isOn(): boolean {
      try {
        return tool('cut').get().active
      } catch {
        return false
      }
    }

    /** Reads the air of the build drawn, when the switch is on and it is not read yet, and shows the plane. */
    async function refresh(): Promise<void> {
      const build = ctx.build?.number
      if (!live || !isOn() || build === undefined || !drawn || !drawn.air) return show()
      if (air?.build === build) return show()
      const turn = ++loading
      try {
        const response = await fetch(host.builds.url(project, item.id, build, 'air.bin'))
        if (!response.ok) throw new Error(`air.bin of #${build} could not be read (${response.status})`)
        const read = readAir(await response.arrayBuffer())
        if (!read) throw new Error(`air.bin of #${build} is not a file tunel reads`)
        if (live && turn === loading) air = { build, air: read }
      } catch (e) {
        console.warn(`The cut of ${item.id} has no air to draw: ${whyOf(e)}`)
        if (live && turn === loading) air = null
      }
      if (live && turn === loading) show()
    }

    async function read(): Promise<void> {
      const turn = ++asked
      const build = ctx.build?.number
      if (build === undefined) {
        drawn = null
        air = null
        return show()
      }
      let told: FlowShown
      try {
        told = await host.call<FlowShown>('study', { item: item.id, build })
      } catch (e) {
        console.warn(`The cut of ${item.id} is not offered: ${whyOf(e)}`)
        return
      }
      if (!live || turn !== asked) return
      drawn = cuttingOf(told)
      if (air?.build !== build) air = null
      // Only a layer that draws the newest good build says what the item offers: a side of Compare may draw an older one.
      if (drawn?.newest) {
        const offer = drawn.air ? null : { shown: false as const }
        for (const id of TOOLS) {
          try {
            tool(id).offer(offer)
          } catch (e) {
            console.warn(whyOf(e))
          }
        }
      }
      void refresh()
    }

    /** Where along the plane's axis the ray passes nearest it, in the frame's millimetres; null for a ray along the axis. */
    function placeOf(ray: LayerPointer['ray']): number | null {
      if (!at) return null
      const e = [0, 0, 0]
      e[at.axis] = 1
      const d = ray.direction
      const length = Math.hypot(...d)
      if (!(length > 0)) return null
      const dir = d.map((n) => n / length)
      const b = e[0]! * dir[0]! + e[1]! * dir[1]! + e[2]! * dir[2]!
      const denominator = 1 - b * b
      if (denominator < 1e-6) return null
      const w = at.middle.map((n, k) => n - ray.origin[k]!)
      const along = e[0]! * w[0]! + e[1]! * w[1]! + e[2]! * w[2]!
      const toward = dir[0]! * w[0]! + dir[1]! * w[1]! + dir[2]! * w[2]!
      return (b * toward - along) / denominator
    }

    const stops = [
      tool('cut').on((state: SceneToolState) => void (state.active ? refresh() : show())),
      tool('cut-axis').on(() => show()),
      tool('cut-value').on(() => show()),
      store.on(key, () => show()),
      ctx.onBuild(() => void read()),
      layer.onPointer((e: LayerPointer) => {
        if (e.type === 'down') {
          if (!plane || e.target !== plane || !at) return
          const from = placeOf(e.ray)
          e.capture()
          drag = from === null ? null : { start: store.get(key), from }
        } else if (!drag) {
          return
        } else if (e.type === 'move') {
          const now = placeOf(e.ray)
          if (now !== null && at) store.set(key, drag.start + (now - drag.from) / at.size)
        } else if (e.type === 'up') {
          drag = null
        } else if (e.type === 'cancel') {
          store.set(key, drag.start)
          drag = null
        }
      })
    ]
    void read()
    return () => {
      live = false
      asked++
      loading++
      for (const stop of stops) stop()
      remove()
    }
  }
}

export function registerCut(host: UiHost): void {
  const store = createCutStore()
  for (const tool of cutTools(host, store)) host.scene.tools.register('flow', tool)
  host.scene.layers.register('flow', { attach: cutAttach(host, store) })
}
