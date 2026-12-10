// The run protocol between tunel and its engine, protocol 1: what `job.json` holds, what `versions` answers and what a
// solve's `result.json` says. The engine's own copy of it is in `engine/README.md`; the two are one contract. All
// lengths in a job are millimetres in the first item's frame, and the answer is in millimetres and newtons.

import type { Vec3 } from '@molda/sdk'

/** A row-major 4x4 matrix: 16 numbers that take an item's millimetres into the first item's frame. */
export type Matrix = number[]

export interface JobItem {
  id: string
  /** The absolute path of the item's STEP file. */
  step: string
  matrix: Matrix
}

export type MeshName = 'quick' | 'normal' | 'fine'

/** The job of an outside study. */
export interface Job {
  protocol: 1
  type: 'outside'
  items: JobItem[]
  /**
   * `direction` is the unit vector the air moves along. `ahead` is the unit vector the thing travels along, which is
   * the study's own `wind.ahead` before any yaw or pitch: the engine aligns its box to it.
   */
  wind: { speed_ms: number; direction: Vec3; ahead: Vec3 }
  /** The project's +Z in the first item's frame. */
  up: Vec3
  /** null for free air. `offset_mm` is the plane `p . up = offset`; null means the lowest point of the items. */
  ground: { offset_mm: number | null; moving: boolean } | null
  air: { density: number; viscosity: number }
  mesh: MeshName
  reference: { area_mm2: number | null; length_mm: number | null }
  threads: number
  run_s: number
  /** The folder the engine makes its case in: outside the build's folder, which the host keeps. */
  work_dir: string
  /** null: the engine looks for the install itself. */
  solver_dir: string | null
}

/** One face of an opening as the job tells it: what torno says of the face, in millimetres in the part's frame. */
export interface JobFace {
  ref: string
  /** The part the face is of, in a job of several parts; a job of one says none. */
  item?: string
  area: number
  centre: Vec3
  /** The outward normal of a flat face; null for any other, which has its `box`. */
  normal: Vec3 | null
  box?: { min: Vec3; max: Vec3 }
}

export interface JobOpening {
  name: string
  kind: 'inlet' | 'outlet'
  /** An inlet's speed, m/s. */
  speed_ms: number | null
  flow_m3s: number | null
  /** An inlet's total pressure or an outlet's static pressure, gauge, Pa. */
  pressure_pa: number | null
  faces: JobFace[]
}

/**
 * The job of a study of air through parts: 1 to 4 items, each the air's own body of a part. The first has the identity
 * for a matrix; each other's takes it into the first's frame, and the engine joins them.
 */
export interface ThroughJob {
  protocol: 1
  type: 'through'
  items: JobItem[]
  openings: JobOpening[]
  air: { density: number; viscosity: number }
  mesh: MeshName
  threads: number
  run_s: number
  work_dir: string
  solver_dir: string | null
}

export type AnyJob = Job | ThroughJob

export type Settled = 'settled' | 'nearly' | 'not settled'

/** The forces on one item, or on all of them, in newtons and newton metres. `lift_n` is along `up`. */
export interface Forces {
  drag_n: number
  lift_n: number
  side_n: number
  cd: number
  cl: number
  cs: number
  force_n: Vec3
  moment_nm: Vec3
  centre_mm: Vec3
}

/** The box of the air `air.bin` samples, as `result.json` says it. Millimetres in the first item's frame. */
export interface AirInfo {
  /** The cells along x, y and z: the frame's own axes. */
  n: [number, number, number]
  box_mm: { min: Vec3; max: Vec3 }
  /** The speed the byte 254 stands for, in m/s. */
  speed_max_ms: number
  /** The pressure coefficient the bytes 0 and 254 stand for. */
  cp_min: number
  cp_max: number
}

/** What a solve found, as its `result.json` and its end line say it. */
export interface Result {
  protocol: 1
  type: 'outside'
  settled: Settled
  residuals: Record<string, number>
  /** The spread of drag over the last fifth of the run, over its mean. */
  drag_moved: number
  iterations: number
  /**
   * `layers_share` and `yplus` are null where no wall layers were made.
   */
  mesh: { name: MeshName; cells: number; layers_share: number | null; yplus: { min: number; mean: number; max: number } | null }
  wind: { speed_ms: number; direction: Vec3 }
  up: Vec3
  ground: { offset_mm: number; moving: boolean } | null
  reference: { area_mm2: number; length_mm: number; measured: boolean }
  forces: { total: Forces; items: Record<string, Forces> }
  pressure: { cp_min: number; cp_max: number }
  /**
   * Slice 2's: the three come together, and a result of slice 1 has none of them (`hasAir`). `friction.max_pa` is the wall
   * shear that the top of `friction.glb`'s colours stands for, `air` is the box of `air.bin`, and `lines` counts what
   * `lines.glb` draws and says what its lines are coloured by.
   */
  friction?: { max_pa: number }
  air?: AirInfo
  lines?: LinesInfo
  /** Colours from the lowest pressure coefficient to the highest. */
  ramp: string[]
  seconds: Record<string, number>
  versions: { solver: string; gmsh: string }
}

/** What a through solve found at one opening. `flow_m3s` is into the air at an inlet and out of it at an outlet. */
export interface OpeningResult {
  name: string
  kind: 'inlet' | 'outlet'
  area_mm2: number
  flow_m3s: number
  speed_ms: number
  /** The static pressure, Pa gauge. */
  pressure_pa: number
  total_pa: number
  /** The share of the opening's area where the air goes the other way. */
  back_share: number
}

/**
 * `air.bin`'s box of a through study: as an outside one's, with the second channel in pascals, over `cp_min` to `cp_max`
 * (`p_min` and `p_max` are taken as those two, where a result names them so).
 */
export interface ThroughAirInfo extends AirInfo {
  p_unit?: 'Pa'
  p_min?: number
  p_max?: number
}

/** What a solve of air through a part found, as its `result.json` and its end line say it. */
export interface ThroughResult {
  protocol: 1
  type: 'through'
  settled: Settled
  residuals: Record<string, number>
  /** The spread of the pressure drop over the last fifth of the run, over its mean. */
  drop_moved: number
  iterations: number
  mesh: Result['mesh']
  air: ThroughAirInfo
  lines: LinesInfo
  friction: { max_pa: number }
  openings: OpeningResult[]
  /** The inlets' flow-weighted total pressure less the outlets', Pa. */
  drop_pa: number
  /** Each outlet's share of what leaves, by its name. */
  split: Record<string, number>
  pressure: { min_pa: number; max_pa: number }
  speed_max_ms: number
  reynolds: number
  /** Colours from the lowest pressure to the highest. */
  ramp: string[]
  seconds: Record<string, number>
  versions: { solver: string; gmsh: string }
  /** Of several parts, what crossed each face where two meet; a result of one part has none. */
  meets?: MeetResult[]
}

/** What crossed the faces where the air of two parts meets, as the engine sampled it. */
export interface MeetResult {
  a: string
  b: string
  area_mm2: number
  /** From `a` into `b`, m3/s: less than 0 where the air goes the other way. */
  flow_m3s: number
  /** Static and total pressure averaged over the faces, gauge, Pa. */
  pressure_pa: number
  total_pa: number
}

export type AnyResult = Result | ThroughResult

/** The pressure range `air.bin`'s second channel stands for: `cp_min` and `cp_max`, or `p_min` and `p_max` where those are said. */
export const airPressure = (air: ThroughAirInfo): { min: number; max: number } => ({ min: air.p_min ?? air.cp_min, max: air.p_max ?? air.cp_max })

/** The solver the engine found, as `versions` says it. With `found` false there is no other key. */
export type Solver =
  | { found: false }
  | { found: true; flavour: 'esi' | 'foundation'; version: string; api: number; dir: string; mpi: boolean; usable: boolean; why: string | null }

export interface Versions {
  engine: string
  version: string
  protocol: number
  gmsh: string | null
  solver: Solver
}

export interface Stage {
  stage: 'surface' | 'mesh' | 'start' | 'solve' | 'read' | (string & {})
  line: string
  /** 0 to 1 over the whole solve. */
  fraction?: number
}

/** The codes an engine's refusal has. */
export const ENGINE_CODES = ['job', 'surface_open', 'overlap', 'apart', 'no_solver', 'mesh', 'diverged', 'timeout', 'mach', 'crash', 'openings', 'inside'] as const

/**
 * What `lines.glb` draws: its lines and their points, and, from the engine of tunel 0.2.1, what they are coloured by:
 * `ramp`, the colours from 0 m/s at 0 to `top_ms` at 1, speed against the wind's round a thing in the wind, and from still
 * to the fastest air through a part. A result without the two is of an engine that coloured them by `Result.ramp` up to
 * the fastest air.
 */
export interface LinesInfo {
  count: number
  points: number
  top_ms?: number
  ramp?: Array<{ at: number; colour: string }>
}

/** A result of slice 2, with the air's three keys: the files `friction.glb`, `lines.glb`, `probe.bin` and `air.bin` are its. */
export type WithAir = Result & { friction: { max_pa: number }; air: AirInfo; lines: LinesInfo }

/** Whether the result is one of slice 2: it has the air's three keys. A result of slice 1 has none, and is read as before. */
export const hasAir = (result: Pick<Result, 'friction' | 'air' | 'lines'>): result is WithAir =>
  result.friction !== undefined && result.air !== undefined && result.lines !== undefined
