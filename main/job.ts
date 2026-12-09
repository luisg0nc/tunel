// A flow study as the engine's `job.json` (protocol 1, `protocol.ts`): the study as written, the items' frames and the
// STEP file of each part, all in the first item's frame in millimetres. Pure.

import type { Frame } from '@molda/sdk'
import { airDirection, inFrameOf, intoFirst, upIn } from './frames'
import type { Job } from './protocol'
import type { Flow } from './study'

/**
 * What the engine has for a solve, in seconds: 235 minutes, inside the 240 a build of this kind is given, so that the
 * engine's own words of a timeout come first.
 */
export const RUN_S = 14_100

/** `frames` and `steps` are by item id, for each of the study's items. */
export function jobOf(flow: Flow, frames: Record<string, Frame>, steps: Record<string, string>, threads: number): Job {
  const first = frames[flow.items[0]!]!
  return {
    protocol: 1,
    type: 'outside',
    items: flow.items.map((id) => ({ id, step: steps[id]!, matrix: intoFirst(first, frames[id]!) })),
    wind: { speed_ms: flow.wind.speed_ms, direction: inFrameOf(first, airDirection(flow.wind)), ahead: inFrameOf(first, flow.wind.ahead) },
    up: upIn(first),
    // The plane z = h of the project is, in the first item's frame, `p . up = h - its own height`.
    ground: flow.ground && { offset_mm: flow.ground.at === 'lowest' ? null : flow.ground.at - first.position[2], moving: flow.ground.moving },
    air: { ...flow.air },
    mesh: flow.mesh,
    reference: { ...flow.reference },
    threads,
    run_s: RUN_S,
    solver_dir: null
  }
}
