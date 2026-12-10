// Types of the pure helpers of the check by hand against the real engine, for the test that holds them to the fixtures.
type Vec = [number, number, number]
interface Face { ref: string; area: number; centre: Vec; normal: Vec }
export const IDENTITY: number[]
export const AIR: { density: number; viscosity: number }
export const CUBE_MM: number
export const CUBE_SPEED_MS: number
export const DUCT_MM: [number, number, number]
export const DUCT_SPEED_MS: number
export const RUN_S: number
export const OUT_FILES: string[]
export const STAGES: string[]
export const USAGE: string
export function boxGeo(size: number[], name: string): string
export function cubeJob(options: { step: string; threads: number; work_dir: string; ground?: boolean; run_s?: number }): Record<string, any>
export function ductFaces(size: number[], item?: string): { inlet: Face; outlet: Face }
export function ductJob(options: { step: string; threads: number; work_dir: string; speed?: number; size?: number[]; run_s?: number }): Record<string, any>
export function darcyDrop(options?: { speed?: number; size?: number[]; density?: number; viscosity?: number }): { hydraulic_mm: number; reynolds: number; friction: number; drop_pa: number; formula: string }
export function defaultThreads(cores: number): number
export function parseArgs(argv: string[], cores?: number): { threads: number; only: string | null; keep: string | null; image: string | null; shm: string | null }
export const IMAGE_PYTHON: string
export function containerRun(spec: {
  runtime: string
  image: string
  name: string
  user: { uid: number; gid: number }
  mounts: Array<{ path: string; mode: 'ro' | 'rw' }>
  env: Record<string, string>
  workdir: string
  shm: string | null
  command: string[]
}): string[]
export function main(argv: string[]): Promise<number>
