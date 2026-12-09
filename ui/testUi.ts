// For the tests of tunel's side of the window: a study's build as the layer and the panel read it, and as much of the
// UI's host as they ask for, over the real three.js. Not part of the module.

import type { BuildState } from '@molda/sdk'
import type { Layer, LayerContext, LayerPointer, UiHost, ViewContext } from '@molda/sdk/ui'
import * as THREE from 'three'
import { FRAMES, RESULT, STAND, THROUGH_RESULT } from '../main/testResult'
import type { ProbeAnswer } from '../main/probe'
import type { FlowShown, ThroughDrawn } from '../main/window'
import type { KeptResult, KeptThrough } from '../main/solved'
import { throughTrustWords, throughVerdictOf, trustWords, verdictOf } from '../main/words'

export const PROJECT = { id: 'p1', dir: '/p', name: 'wind' }
const ITEM = { id: 's1', toolkit: 'tunel', kind: 'flow' }

const { ramp: _ramp, ...KEPT } = RESULT
export const KEPT_RESULT: KeptResult = KEPT

/** What the main side answers of the study's good build `build`. */
export const shown = (build = 3, more: Partial<FlowShown> = {}, result: KeptResult = KEPT_RESULT): FlowShown => ({
  drawn: {
    build,
    verdict: verdictOf(result),
    result,
    parts: { body: 12, wing: 7 },
    frames: FRAMES,
    stand: STAND,
    dropped: 0,
    ramp: RESULT.ramp,
    views: [{ name: 'friction', label: 'Friction' }, { name: 'lines', label: 'Flow lines' }],
    cp: { min: RESULT.pressure.cp_min, max: 1 },
    trust: trustWords(result),
    newest: true
  },
  outOfDate: null,
  ...more
})

const { ramp: _throughRamp, ...KEPT_THROUGH_RESULT } = THROUGH_RESULT
export const KEPT_THROUGH: KeptThrough = KEPT_THROUGH_RESULT

/** What the main side answers of a study of air through a part: `drawn` is null and `through` is set. */
export const throughShown = (build = 3, more: Partial<FlowShown> = {}, result: KeptThrough = KEPT_THROUGH, drawn: Partial<ThroughDrawn> = {}): FlowShown => ({
  drawn: null,
  through: {
    build,
    verdict: throughVerdictOf(result),
    result,
    parts: { manifold: 12 },
    places: [
      { name: 'in', kind: 'inlet', area_mm2: 1963.5, centre: [0, 0, 50], normal: [-1, 0, 0] },
      { name: 'left', kind: 'outlet', area_mm2: 1200, centre: [400, -50, 50], normal: [0, -1, 0] },
      { name: 'right', kind: 'outlet', area_mm2: 1100, centre: [400, 50, 50], normal: [0, 1, 0] }
    ],
    ramp: THROUGH_RESULT.ramp,
    legend: { min: -12, max: 63.5 },
    up: [0, 0, 1],
    direction: [1, 0, 0],
    views: [{ name: 'friction', label: 'Friction' }, { name: 'lines', label: 'Flow lines' }],
    trust: throughTrustWords(result),
    newest: true,
    ...drawn
  },
  outOfDate: null,
  ...more
})

export function uiRig() {
  /** What listens to how an item's builds stand, with the item, and to what the main side sends. */
  const building = new Set<{ item: string; fn: (state: BuildState) => void }>()
  const hearing = new Set<{ event: string; fn: (body: unknown) => void }>()
  /** What the layers' scene has heard of its item's build. */
  const drawing = new Set<(build: { number: number } | null) => void>()
  /** What listens to which content of the item is drawn. */
  const choosing = new Set<(name: string | null) => void>()
  const rig = {
    /** The content the item's own view draws, by name: null is the main one. */
    chosen: null as string | null,
    /** What `alternates.show` refuses with, when set. */
    refuses: null as string | null,
    /** What the main side answers of the study. */
    shown: shown() as FlowShown,
    /** When set, the main side's answer fails. */
    fails: false,
    /** What the main side answers of a ray, and of the box of the skin. */
    probed: null as ProbeAnswer | null,
    box: null as { min: number[]; max: number[] } | null,
    /** What the attached layer hears of the pointer, and the objects it made its targets. */
    pointers: new Set<(e: LayerPointer) => void>(),
    targets: new Set<THREE.Object3D>(),
    /** The pointer moves over `ref` and `target`, along a ray from above at x. */
    move(ref: string | null, target: THREE.Object3D | null = null, x = 0, point: number[] | null = ref ? [x, 0, 100] : null): void {
      for (const fn of [...rig.pointers]) fn({ type: 'move', ref, point, target, ray: { origin: [x, 0, 5000], direction: [0, 0, -1] } } as unknown as LayerPointer)
    },
    calls: [] as Array<[string, unknown]>,
    /** The build a layer's context says to draw. */
    build: 3 as number | null,
    /** The layer's context says the item is drawn as an alternate. */
    alternate: null as string | null,
    redraws: 0,
    /** The scene's build changes. */
    built(number: number | null): void {
      rig.build = number
      for (const fn of [...drawing]) fn(number === null ? null : { number })
    },
    /** The app says how an item's builds stand. */
    stand(item: string, status: BuildState['status'], number: number | null, more: Partial<BuildState> = {}): void {
      for (const one of [...building]) if (one.item === item) one.fn({ item, status, number, stale: false, ...more })
    },
    /** The main side sends an event. */
    send(event: string, body: unknown): void {
      for (const one of [...hearing]) if (one.event === event) one.fn(body)
    },
    listening: (): number => building.size + hearing.size + drawing.size + choosing.size + rig.pointers.size,
    host: undefined as unknown as UiHost,
    attach(attach: (layer: Layer, ctx: LayerContext) => () => void) {
      const group = new THREE.Group()
      const detach = attach(
        {
          group,
          onPointer: (fn: (e: LayerPointer) => void) => (rig.pointers.add(fn), () => void rig.pointers.delete(fn)),
          targets: { add: (object: THREE.Object3D) => void rig.targets.add(object), remove: (object: THREE.Object3D) => void rig.targets.delete(object) },
          redraw: () => void rig.redraws++
        } as unknown as Layer,
        {
          project: PROJECT,
          item: ITEM,
          controls: { get: () => ({ clip: null, offsets: {}, hidden: [] }), on: () => () => {} },
          alternate: rig.alternate,
          get build() {
            return rig.build === null ? null : { number: rig.build }
          },
          onBuild: (fn: (build: { number: number } | null) => void) => (drawing.add(fn), () => void drawing.delete(fn))
        } as unknown as LayerContext
      )
      return { group, detach }
    }
  }
  rig.host = {
    toolkit: { id: 'tunel', version: '0.1.0' },
    call: async (op: string, body: unknown) => {
      rig.calls.push([op, body])
      if (rig.fails) throw new Error('refused')
      return structuredClone(op === 'study' ? rig.shown : op === 'probe' ? rig.probed : op === 'skinBox' ? rig.box : null)
    },
    builds: {
      on: (item: string, fn: (state: BuildState) => void) => {
        const one = { item, fn }
        building.add(one)
        return () => void building.delete(one)
      }
    },
    on: (event: string, fn: (body: unknown) => void) => {
      const one = { event, fn }
      hearing.add(one)
      return () => void hearing.delete(one)
    },
    scene: {
      three: THREE,
      alternates: {
        get: () => rig.chosen,
        show: (_item: string, name: string | null) => {
          if (rig.refuses !== null) throw new Error(rig.refuses)
          rig.chosen = name
          for (const fn of [...choosing]) fn(name)
        },
        on: (_item: string, fn: (name: string | null) => void) => (choosing.add(fn), () => void choosing.delete(fn))
      }
    }
  } as unknown as UiHost
  return rig
}

export function viewContext(build: number | null = 3, compare: ViewContext['compare'] = null) {
  const heard = new Set<(b: { number: number } | null) => void>()
  const ctx = {
    project: PROJECT,
    item: ITEM,
    build: build === null ? null : { number: build },
    compare,
    onBuild: (fn: (b: { number: number } | null) => void) => (heard.add(fn), () => void heard.delete(fn))
  }
  return {
    ctx: ctx as unknown as ViewContext,
    built(number: number): void {
      ctx.build = { number }
      for (const fn of [...heard]) fn(ctx.build)
    }
  }
}
