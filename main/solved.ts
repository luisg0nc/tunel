// What a study's builds say they solved, as the panel, the tools and the prompt read it: from a record's `data`, and
// from `result.json` of its folder. What cannot be read is null, never guessed at.

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { BuildRecord, Frame, ItemInfo, ProjectRef, Vec3 } from '@molda/sdk'
import type { TunelCtx } from './context'
import { type Stand, standsApart } from './frames'
import type { Forces, Result } from './protocol'

/** More records than the app keeps of an item, so that all of them are asked for. */
export const ALL_RECORDS = 1000
/** The most of a record's `data`, as the app holds it. */
export const DATA_BYTES = 64 * 1024
/** How many items' forces a record keeps when the whole result does not fit. */
const KEPT_ITEMS = 8

/** A result as a record keeps it: the colours are in the scene's legend. */
export type KeptResult = Omit<Result, 'ramp'>

export interface Solved {
  result: KeptResult
  /** The build of each item that was solved, by id. */
  parts: Record<string, number>
  /** Where each item stood when it was solved, by id, the first item's first. */
  frames: Record<string, Frame>
  /** What else of the project the flow went by: the thing's way, the air's, the ground's height. */
  stand: Stand
  /** How many items' forces are left out of `result.forces.items`, when the whole did not fit. */
  dropped?: number
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const isVec3 = (value: unknown): value is Vec3 => Array.isArray(value) && value.length === 3 && value.every(isNumber)
const isFrame = (value: unknown): value is Frame => {
  const frame = value as Partial<Frame> | null | undefined
  return isVec3(frame?.position) && isVec3(frame?.rotation)
}

const isStand = (value: unknown): value is Stand => {
  const stand = value as Partial<Stand> | null | undefined
  return isVec3(stand?.ahead) && isVec3(stand?.air) && isNumber(stand?.yaw_deg) && isNumber(stand?.pitch_deg) && (stand?.ground_at === null || isNumber(stand?.ground_at))
}

function isForces(value: unknown): value is Forces {
  const forces = value as Partial<Forces> | null | undefined
  return isNumber(forces?.drag_n) && isNumber(forces.lift_n) && isNumber(forces.side_n) && isNumber(forces.cd) && isNumber(forces.cl) && isVec3(forces.centre_mm)
}

/** A positive whole number. */
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value > 0

/**
 * Slice 2's three keys: none of them, as a result of slice 1 has it, or all three whole, as the protocol says. A key that
 * is there and is not what the protocol says makes the whole no result: the engine and tunel then disagree, and it is
 * told in words rather than drawn from numbers made up.
 */
function airKeysRead(result: Partial<KeptResult>): boolean {
  const { friction, air, lines } = result
  if (friction === undefined && air === undefined && lines === undefined) return true
  const box = air?.box_mm
  return (
    isNumber(friction?.max_pa) &&
    Array.isArray(air?.n) &&
    air.n.length === 3 &&
    air.n.every(isCount) &&
    isVec3(box?.min) &&
    isVec3(box?.max) &&
    isNumber(air?.speed_max_ms) &&
    isNumber(air?.cp_min) &&
    isNumber(air?.cp_max) &&
    isNumber(lines?.count) &&
    isNumber(lines?.points)
  )
}

function isResult(value: unknown): value is KeptResult {
  const result = value as Partial<KeptResult> | null | undefined
  return (
    airKeysRead(result ?? {}) &&
    typeof result?.settled === 'string' &&
    isForces(result.forces?.total) &&
    typeof result.forces?.items === 'object' &&
    result.forces.items !== null &&
    isNumber(result.wind?.speed_ms) &&
    isVec3(result.wind?.direction) &&
    isNumber(result.mesh?.cells) &&
    (result.mesh.layers_share === null || isNumber(result.mesh.layers_share)) &&
    (result.mesh.yplus === null || (typeof result.mesh.yplus === 'object' && isNumber(result.mesh.yplus.min) && isNumber(result.mesh.yplus.max))) &&
    typeof result.mesh?.name === 'string' &&
    isNumber(result.reference?.area_mm2)
  )
}

/** What the build keeps in its record: the result less its ramp, small enough for the app. */
export function dataOf(result: Result, parts: Record<string, number>, frames: Record<string, Frame>, stand: Stand): Solved {
  const { ramp: _ramp, ...kept } = result
  const fits = (data: Solved): boolean => Buffer.byteLength(JSON.stringify(data)) <= DATA_BYTES
  const whole: Solved = { result: kept, parts, frames, stand }
  if (fits(whole)) return whole
  const ids = Object.keys(kept.forces.items)
  const slim: Solved = {
    result: { ...kept, forces: { ...kept.forces, items: Object.fromEntries(Object.entries(kept.forces.items).slice(0, KEPT_ITEMS)) } },
    parts,
    frames,
    stand,
    dropped: Math.max(0, ids.length - KEPT_ITEMS)
  }
  return slim
}

export function solvedOf(record: BuildRecord | undefined): Solved | null {
  const data = record?.data as Partial<Solved> | undefined
  const { parts, frames, stand } = data ?? {}
  if (!data || !isResult(data.result) || !parts || !frames || !isStand(stand)) return null
  if (!Object.values(parts).every(isNumber) || !Object.values(frames).every(isFrame)) return null
  return { result: data.result, parts, frames, stand, ...(isNumber(data.dropped) ? { dropped: data.dropped } : {}) }
}

/** `result.json` of a build's folder, whole, the colours' ramp included; null when it is not there or is no result. */
export async function resultIn(out: string | null): Promise<Result | null> {
  if (out === null) return null
  try {
    const result: unknown = JSON.parse(await readFile(join(out, 'result.json'), 'utf8'))
    return isResult(result) && Array.isArray((result as Result).ramp) ? (result as Result) : null
  } catch {
    return null
  }
}

export const studiesOf = (ctx: TunelCtx, project: ProjectRef): ItemInfo[] =>
  ctx.host.items.list(project).filter((item) => item.toolkit === ctx.host.toolkit.id && item.kind === 'flow')

/** A study's newest record, and its newest good one; either may be none. */
export function buildsOf(ctx: TunelCtx, project: ProjectRef, study: string): { newest?: BuildRecord; good?: BuildRecord } {
  const records = ctx.host.builds.latest(project, study, ALL_RECORDS)
  return { newest: records[0], good: records.find((record) => record.status === 'ok') }
}

/** Where each item stands now; or, for those not placed in the project, `missing`. */
export function framesOf(ctx: TunelCtx, project: ProjectRef, ids: string[]): { frames: Record<string, Frame>; missing: string[] } {
  const frames: Record<string, Frame> = {}
  const missing: string[] = []
  for (const id of ids) {
    const frame = ctx.host.items.frame(project, id)
    if (frame) frames[id] = frame
    else missing.push(id)
  }
  return { frames, missing }
}

/**
 * Whether the items stand otherwise than when the study was solved, as far as the flow goes (`standsApart`), or one is no
 * longer placed: the study then stands on a flow that is not the one in the project. A move is no build.
 */
export const staleOf = (solved: Solved, now: Record<string, Frame>): boolean => standsApart(solved.frames, now, solved.stand)

/**
 * Why a study's newest good build is not of the project as it is, in words; null while it is. An item that built since
 * (`BuildState.behind`, for a study that waits), one that has moved, and one that is no longer placed.
 */
export function outOfDate(ctx: TunelCtx, project: ProjectRef, study: string, solved: Solved): string | null {
  const reasons: string[] = []
  const behind = ctx.host.builds.state(project, study).behind ?? []
  if (behind.length > 0) reasons.push(`${behind.join(', ')} built since`)
  const { frames, missing } = framesOf(ctx, project, Object.keys(solved.frames))
  if (missing.length > 0) reasons.push(`${missing.join(', ')} not placed now`)
  else if (staleOf(solved, frames)) reasons.push('an item moved')
  return reasons.length === 0 ? null : reasons.join('; ')
}
