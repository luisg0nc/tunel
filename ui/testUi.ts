// For the tests of tunel's side of the window: a study's build as the layer and the panel read it, and as much of the
// UI's host as they ask for, over the real three.js. Not part of the module.

import type { BuildState } from '@molda/sdk'
import type { Layer, LayerContext, UiHost, ViewContext } from '@molda/sdk/ui'
import * as THREE from 'three'
import { FRAMES, RESULT, STAND } from '../main/testResult'
import type { FlowShown } from '../main/window'
import type { KeptResult } from '../main/solved'
import { trustWords, verdictOf } from '../main/words'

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
    trust: trustWords(result),
    newest: true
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
  const rig = {
    /** What the main side answers of the study. */
    shown: shown() as FlowShown,
    /** When set, the main side's answer fails. */
    fails: false,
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
    listening: (): number => building.size + hearing.size + drawing.size,
    host: undefined as unknown as UiHost,
    attach(attach: (layer: Layer, ctx: LayerContext) => () => void) {
      const group = new THREE.Group()
      const detach = attach(
        {
          group,
          onPointer: () => () => {},
          targets: { add: () => {}, remove: () => {} },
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
      return structuredClone(op === 'study' ? rig.shown : null)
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
    scene: { three: THREE }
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
