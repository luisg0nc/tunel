// Types of the stand-in engine's air and probe files, for the tests that read them.
export const AIR: { n: [number, number, number]; cell: number; min: [number, number, number] }
export const AIR_MAX: [number, number, number]
export const HEADER: number
export function inside(at: number[], count: number): boolean
export function speedAt(at: number[], wind: number): number
export function cpAt(at: number[]): number
export function airOf(wind: number, speedMax?: string | number): { n: number[]; box_mm: { min: number[]; max: number[] }; speed_max_ms: number; cp_min: number; cp_max: number }
export function airBin(wind: number, count: number, range?: { min: number; max: number }): Buffer
export function probeBin(count: number, wind: number, density: number, range?: { min: number; max: number }): Buffer
export function frictionOf(max?: string | number): { max_pa: number }
