// For the tests: a result as the engine answers one, for a study of two items, and where its items stand.

import type { Frame } from '@molda/sdk'
import type { Stand } from './frames'
import type { Forces, Result, ThroughResult } from './protocol'

const forces = (drag_n: number, lift_n: number, centre_mm: [number, number, number]): Forces => ({
  drag_n,
  lift_n,
  side_n: 0.4,
  cd: drag_n / 873,
  cl: lift_n / 873,
  cs: 0,
  force_n: [-drag_n, 0.4, lift_n],
  moment_nm: [0, 12, 0],
  centre_mm
})

export const RESULT: Result = {
  protocol: 1,
  type: 'outside',
  settled: 'settled',
  residuals: { p: 8e-5, U: 3e-5, k: 2e-5, omega: 1e-5 },
  drag_moved: 0.004,
  iterations: 412,
  mesh: { name: 'normal', cells: 3_012_340, layers_share: 0.82, yplus: { min: 4, mean: 48, max: 190 } },
  wind: { speed_ms: 27.8, direction: [-1, 0, 0] },
  up: [0, 0, 1],
  ground: { offset_mm: -40, moving: true },
  reference: { area_mm2: 1_850_000, length_mm: 4200, measured: true },
  forces: {
    total: forces(310.2, -88, [1900, 0, 310]),
    items: { body: forces(250.2, -60, [1800, 0, 300]), wing: forces(60, -28, [3900, 0, 900]) }
  },
  pressure: { cp_min: -1.8, cp_max: 1 },
  friction: { max_pa: 3.2 },
  air: { n: [96, 48, 48], box_mm: { min: [-4200, -4200, -40], max: [16800, 4200, 4160] }, speed_max_ms: 41, cp_min: -1.8, cp_max: 1 },
  // Coloured against the wind's 27.8 m/s, up to the fastest air, 41 m/s, as the engine's `glb.line_colours` answers.
  lines: {
    count: 120,
    points: 21_840,
    top_ms: 41,
    ramp: [
      { at: 0, colour: '#1f4fa3' },
      { at: 0.339024, colour: '#3d7cc9' },
      { at: 0.678049, colour: '#7f898f' },
      { at: 0.839024, colour: '#ec8f4e' },
      { at: 1, colour: '#c8321e' }
    ]
  },
  ramp: ['#313695', '#74add1', '#e0f3f8', '#fdae61', '#d73027'],
  seconds: { surface: 6, mesh: 140, solve: 260 },
  versions: { solver: 'v2606', gmsh: '4.15.2' }
}

/** The same solved before slice 2: no friction, no air, no lines. */
export const SLICE1: Result = (({ friction: _f, air: _a, lines: _l, ...rest }) => rest)(RESULT)

export const FRAMES: Record<string, Frame> = {
  body: { position: [0, 0, 0], rotation: [0, 0, 0] },
  wing: { position: [2100, 0, 600], rotation: [0, 0, 0] }
}

/** What the flow of `RESULT` went by besides the frames: the thing goes along +x, over a road at 40 mm under the origin. */
export const STAND: Stand = { ahead: [1, 0, 0], yaw_deg: 0, pitch_deg: 0, air: [-1, 0, 0], ground_at: -40 }

/** A result as the engine answers one for the duct of `THROUGH` in `testTorno.ts`: 6 m/s in at one end, two outlets at 0 Pa. */
export const THROUGH_RESULT: ThroughResult = {
  protocol: 1,
  type: 'through',
  settled: 'settled',
  residuals: { p: 8e-5, U: 3e-5, k: 2e-5, omega: 1e-5 },
  drop_moved: 0.004,
  iterations: 412,
  mesh: { name: 'normal', cells: 812_340, layers_share: 0.74, yplus: { min: 3, mean: 31, max: 120 } },
  air: { n: [96, 48, 48], box_mm: { min: [-20, -20, -20], max: [420, 120, 120] }, speed_max_ms: 11.4, cp_min: -12, cp_max: 63.5, p_unit: 'Pa' },
  lines: {
    count: 60,
    points: 9000,
    top_ms: 11.4,
    ramp: ['#2a4c9c', '#2f8db8', '#3aa98a', '#e2b42c', '#d6452a'].map((colour, i) => ({ at: i / 4, colour }))
  },
  friction: { max_pa: 1.4 },
  openings: [
    { name: 'in', kind: 'inlet', area_mm2: 1963.5, flow_m3s: 0.01178, speed_ms: 6, pressure_pa: 41.2, total_pa: 63.2, back_share: 0 },
    { name: 'left', kind: 'outlet', area_mm2: 1200, flow_m3s: 0.00613, speed_ms: 5.1, pressure_pa: 0, total_pa: 15.6, back_share: 0 },
    { name: 'right', kind: 'outlet', area_mm2: 1100, flow_m3s: 0.00565, speed_ms: 5.1, pressure_pa: 0, total_pa: 15.9, back_share: 0.02 }
  ],
  drop_pa: 58.7,
  split: { left: 0.52, right: 0.48 },
  pressure: { min_pa: -12, max_pa: 63.5 },
  speed_max_ms: 11.4,
  reynolds: 20000,
  ramp: ['#313695', '#74add1', '#e0f3f8', '#fdae61', '#d73027'],
  seconds: { surface: 2, mesh: 60, solve: 120 },
  versions: { solver: 'v2606', gmsh: '4.15.2' }
}
