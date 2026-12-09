// Types of the stand-in engine's files, for the tests that read them.
export const RAMP: string[]
export const GREY: string
export const FRICTION_MAX: number
/** The pressure coefficient at a corner of a cube whose coordinates are 0 or 1. */
export function cpOf(corner: number[]): number
export function shearOf(corner: number[]): number
export function cornersOf(i: number, options?: { size?: number; gap?: number }): number[][]
export function skin(ids: string[], options?: { size?: number; gap?: number; by?: 'pressure' | 'shear' }): Buffer
export function lines(ids: string[], options?: { count?: number; steps?: number; speedMax?: number; size?: number; gap?: number }): Buffer
export function lineVertices(options?: { count?: number; steps?: number }): number
export function refsOf(ids: string[]): { format: 1; nodes: Record<string, string>; ranges: [] }
