// What a study's builds say they solved, as the panel, the tools and the prompt read it: from a record's `data`, and
// from `result.json` of its folder. What cannot be read is null, never guessed at.

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { BuildRecord, Frame, ItemInfo, ProjectRef, Vec3 } from '@molda/sdk'
import type { TunelCtx } from './context'
import { partsApart, type Stand, standsApart } from './frames'
import type { JobOpening } from './faces'
import type { Forces, Matrix, MeetResult, OpeningResult, Result, ThroughResult } from './protocol'
import { capped } from './words'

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
  return { result: capped(data.result), parts, frames, stand, ...(isNumber(data.dropped) ? { dropped: data.dropped } : {}) }
}

/** `result.json` of a build's folder, whole, the colours' ramp included; null when it is not there or is no result. */
export async function resultIn(out: string | null): Promise<Result | null> {
  if (out === null) return null
  try {
    const result: unknown = JSON.parse(await readFile(join(out, 'result.json'), 'utf8'))
    return isResult(result) && Array.isArray((result as Result).ramp) ? capped(result as Result) : null
  } catch {
    return null
  }
}

// ---- Air through a part. ----

/** What marks a record's `data` as a through study's: an outside study's has no `type`. */
export const THROUGH_ID = 'through'

/** A through result as a record keeps it: the colours are in the scene's legend. */
export type KeptThrough = Omit<ThroughResult, 'ramp'>

/** Where an opening is, in the part's frame, as the faces torno told for the build that was solved: for the layer's arrows. */
export interface OpeningPlace {
  name: string
  kind: 'inlet' | 'outlet'
  area_mm2: number
  /** The middle of its faces, weighted by their area, mm. */
  centre: Vec3
  /** The way its flat faces face, out of the part, or null where a face is not flat or the faces face apart. */
  normal: Vec3 | null
}

export interface SolvedThrough {
  type: typeof THROUGH_ID
  result: KeptThrough
  /** The build of each part that was solved, by id, the first's first. */
  parts: Record<string, number>
  /** Where each opening was, in the first part's frame. */
  places: OpeningPlace[]
  /** Of several parts, where each stood when it was solved, the first's first; one part has none, since it stands anywhere. */
  frames?: Record<string, Frame>
}

/** A point (with `at` 1) or a way (with 0) of a part's frame, in the first part's, by the part's row-major matrix. */
const moved = (matrix: Matrix | undefined, v: Vec3, at: 0 | 1): Vec3 =>
  matrix === undefined ? v : ([0, 1, 2].map((r) => matrix[r * 4]! * v[0] + matrix[r * 4 + 1]! * v[1] + matrix[r * 4 + 2]! * v[2] + at * matrix[r * 4 + 3]! + 0) as Vec3)

/**
 * Where an opening of the job is: the area-weighted middle of its faces, and their normal where all are flat and agree.
 * Of several parts, each face is first taken from its part's frame into the first's by `matrices`, by part.
 */
export function placeOf(opening: JobOpening, matrices?: Record<string, Matrix>): OpeningPlace {
  const faces = opening.faces.map((face) => {
    const matrix = face.item === undefined ? undefined : matrices?.[face.item]
    return { area: face.area, centre: moved(matrix, face.centre, 1), normal: face.normal === null ? null : moved(matrix, face.normal, 0) }
  })
  const area = faces.reduce((sum, face) => sum + face.area, 0)
  const centre = [0, 1, 2].map((k) => faces.reduce((sum, face) => sum + face.centre[k]! * face.area, 0) / area + 0) as Vec3
  let normal: Vec3 | null = null
  if (faces.every((face) => face.normal !== null)) {
    const sum = [0, 1, 2].map((k) => faces.reduce((total, face) => total + face.normal![k]! * face.area, 0))
    const length = Math.hypot(...sum)
    // Faces that face apart have no one way: under half of the area's worth is none.
    if (length >= 0.5 * area) normal = sum.map((n) => n / length + 0) as Vec3
  }
  return { name: opening.name, kind: opening.kind, area_mm2: area, centre, normal }
}

/** What the build keeps in its record. It is small: a handful of openings, and of several parts where each stood. */
export function dataThrough(result: ThroughResult, parts: Record<string, number>, places: OpeningPlace[], frames?: Record<string, Frame>): SolvedThrough {
  const { ramp: _ramp, ...kept } = result
  return { type: THROUGH_ID, result: kept, parts, places, ...(frames === undefined ? {} : { frames }) }
}

const isMeet = (value: unknown): value is MeetResult => {
  const one = value as Partial<MeetResult> | null | undefined
  return typeof one?.a === 'string' && typeof one.b === 'string' && isNumber(one.area_mm2) && isNumber(one.flow_m3s) && isNumber(one.pressure_pa) && isNumber(one.total_pa)
}

const isOpeningResult = (value: unknown): value is OpeningResult => {
  const one = value as Partial<OpeningResult> | null | undefined
  return (
    typeof one?.name === 'string' &&
    (one.kind === 'inlet' || one.kind === 'outlet') &&
    isNumber(one.area_mm2) &&
    isNumber(one.flow_m3s) &&
    isNumber(one.speed_ms) &&
    isNumber(one.pressure_pa) &&
    isNumber(one.total_pa) &&
    isNumber(one.back_share)
  )
}

function isThroughResult(value: unknown): value is KeptThrough {
  const result = value as Partial<KeptThrough> | null | undefined
  const air = result?.air
  return (
    result?.type === THROUGH_ID &&
    typeof result.settled === 'string' &&
    isNumber(result.drop_moved) &&
    isNumber(result.drop_pa) &&
    isNumber(result.reynolds) &&
    isNumber(result.speed_max_ms) &&
    isNumber(result.pressure?.min_pa) &&
    isNumber(result.pressure?.max_pa) &&
    Array.isArray(result.openings) &&
    result.openings.every(isOpeningResult) &&
    typeof result.split === 'object' &&
    result.split !== null &&
    Object.values(result.split).every(isNumber) &&
    typeof result.residuals === 'object' &&
    result.residuals !== null &&
    isNumber(result.mesh?.cells) &&
    typeof result.mesh.name === 'string' &&
    (result.mesh.layers_share === null || isNumber(result.mesh.layers_share)) &&
    (result.mesh.yplus === null || (typeof result.mesh.yplus === 'object' && isNumber(result.mesh.yplus.min) && isNumber(result.mesh.yplus.max))) &&
    isNumber(result.friction?.max_pa) &&
    Array.isArray(air?.n) &&
    air.n.length === 3 &&
    air.n.every(isCount) &&
    isVec3(air.box_mm?.min) &&
    isVec3(air.box_mm?.max) &&
    isNumber(air.speed_max_ms) &&
    isNumber(air.cp_min) &&
    isNumber(air.cp_max) &&
    isNumber(result.lines?.count) &&
    isNumber(result.lines?.points) &&
    (result.meets === undefined || (Array.isArray(result.meets) && result.meets.every(isMeet)))
  )
}

export function throughOf(record: BuildRecord | undefined): SolvedThrough | null {
  const data = record?.data as Partial<SolvedThrough> | undefined
  if (data?.type !== THROUGH_ID || !isThroughResult(data.result) || !data.parts || !Array.isArray(data.places)) return null
  if (!Object.values(data.parts).every(isNumber)) return null
  if (data.frames !== undefined && (typeof data.frames !== 'object' || data.frames === null || !Object.values(data.frames).every(isFrame))) return null
  const placed = data.places.every((one) => typeof one?.name === 'string' && (one.kind === 'inlet' || one.kind === 'outlet') && isNumber(one.area_mm2) && isVec3(one.centre) && (one.normal === null || isVec3(one.normal)))
  if (!placed) return null
  return { type: THROUGH_ID, result: capped(data.result), parts: data.parts, places: data.places, ...(data.frames === undefined ? {} : { frames: data.frames }) }
}

/**
 * Why a through study's newest good build is not of the project as it is, in words; null while it is. A part that built
 * since counts (`BuildState.behind`). The air through one part is the same wherever the part stands; of several parts,
 * one moved against another, or no longer placed, counts too, and a move of them all together does not.
 */
export function outOfDateThrough(ctx: TunelCtx, project: ProjectRef, study: string, solved?: SolvedThrough | null): string | null {
  const reasons: string[] = []
  const behind = ctx.host.builds.state(project, study).behind ?? []
  if (behind.length > 0) reasons.push(`${behind.join(', ')} built since`)
  if (solved?.frames) {
    const { frames, missing } = framesOf(ctx, project, Object.keys(solved.frames))
    if (missing.length > 0) reasons.push(`${missing.join(', ')} not placed now`)
    else if (partsApart(solved.frames, frames)) reasons.push('an item moved')
  }
  return reasons.length === 0 ? null : reasons.join('; ')
}

/** `result.json` of a through build's folder, whole, the colours' ramp included; null when it is not there or is no result. */
export async function throughResultIn(out: string | null): Promise<ThroughResult | null> {
  if (out === null) return null
  try {
    const result: unknown = JSON.parse(await readFile(join(out, 'result.json'), 'utf8'))
    return isThroughResult(result) && Array.isArray((result as ThroughResult).ramp) ? capped(result as ThroughResult) : null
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
