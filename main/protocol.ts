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
   * `lines.glb` draws.
   */
  friction?: { max_pa: number }
  air?: AirInfo
  lines?: { count: number; points: number }
  /** Colours from the lowest pressure coefficient to the highest. */
  ramp: string[]
  seconds: Record<string, number>
  versions: { solver: string; gmsh: string }
}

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
export const ENGINE_CODES = ['job', 'surface_open', 'overlap', 'no_solver', 'mesh', 'diverged', 'timeout', 'mach', 'crash'] as const

/** A result of slice 2, with the air's three keys: the files `friction.glb`, `lines.glb`, `probe.bin` and `air.bin` are its. */
export type WithAir = Result & { friction: { max_pa: number }; air: AirInfo; lines: { count: number; points: number } }

/** Whether the result is one of slice 2: it has the air's three keys. A result of slice 1 has none, and is read as before. */
export const hasAir = (result: Pick<Result, 'friction' | 'air' | 'lines'>): result is WithAir =>
  result.friction !== undefined && result.air !== undefined && result.lines !== undefined
