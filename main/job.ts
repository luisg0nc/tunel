// A flow study as the engine's `job.json` (protocol 1, `protocol.ts`): the study as written, the items' frames and the
// STEP file of each part, all in the first item's frame in millimetres. Pure.

import type { Frame } from '@molda/sdk'
import { airDirection, groundOffset, inFrameOf, intoFirst, standOf, upIn } from './frames'
import type { Job, JobOpening, Matrix, ThroughJob } from './protocol'
import type { OutsideFlow, ThroughFlow } from './study'

/**
 * A build has 240 minutes (`limitMinutes`), and its solve is to end by this many seconds after the build began, so that
 * the engine's own words of a timeout come before the host's stop. What torno's STEP files took comes out of it.
 */
export const DEADLINE_S = 14_100
/** What is kept back of the deadline, for the engine to say its words and the build to answer. */
export const GRACE_S = 60

/** The seconds a solve is given when the build began `elapsed_s` ago; under `GRACE_S` there is no point in starting one. */
export const runSeconds = (elapsed_s: number): number => Math.floor(DEADLINE_S - elapsed_s - GRACE_S)

/**
 * `frames` and `steps` are by item id, for each of the study's items. `run_s` is what the engine has for the solve and
 * `work_dir` where it makes its case.
 */
export function jobOf(flow: OutsideFlow, frames: Record<string, Frame>, steps: Record<string, string>, threads: number, run_s: number, work_dir: string): Job {
  const first = frames[flow.items[0]!]!
  return {
    protocol: 1,
    type: 'outside',
    items: flow.items.map((id) => ({ id, step: steps[id]!, matrix: intoFirst(first, frames[id]!) })),
    wind: { speed_ms: flow.wind.speed_ms, direction: inFrameOf(first, airDirection(flow.wind)), ahead: inFrameOf(first, flow.wind.ahead) },
    up: upIn(first),
    // The plane z = h of the project is, in the first item's frame, `p . up = h - its own height`.
    ground: flow.ground && { offset_mm: groundOffset(standOf(flow), first), moving: flow.ground.moving },
    air: { ...flow.air },
    mesh: flow.mesh,
    reference: { ...flow.reference },
    threads,
    run_s,
    work_dir,
    solver_dir: null
  }
}

/** The 4 x 4 identity, row-major: a through study's one body is in its own frame. */
export const IDENTITY: Matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

/** What takes a part's millimetres into the first part's frame, as the parts stand. The first's is the identity. */
export const partMatrix = (frames: Record<string, Frame>, first: string, id: string): Matrix =>
  id === first ? [...IDENTITY] : intoFirst(frames[first]!, frames[id]!)

/**
 * A through study as the engine's `job.json`: the STEP file of each part's air body, and the openings with their faces.
 * `step` is the one part's file, or each part's by id; `frames`, of several parts, where each stands, from which each
 * other part's matrix into the first's is made. Pure.
 */
export function throughJobOf(
  flow: ThroughFlow,
  step: string | Record<string, string>,
  openings: JobOpening[],
  threads: number,
  run_s: number,
  work_dir: string,
  frames?: Record<string, Frame>
): ThroughJob {
  const steps = typeof step === 'string' ? { [flow.items[0]!]: step } : step
  return {
    protocol: 1,
    type: 'through',
    items: flow.items.map((id, i) => ({ id, step: steps[id]!, matrix: i === 0 || !frames ? [...IDENTITY] : partMatrix(frames, flow.items[0]!, id) })),
    openings,
    air: { ...flow.air },
    mesh: flow.mesh,
    threads,
    run_s,
    work_dir,
    solver_dir: null
  }
}
