// torno's published API (`host.provide`), declared again here, since tunel imports no other toolkit's source. These are
// `TornoApi` and `FaceGeometry` of toolkits/torno/main/api.ts and `PartMaking` of toolkits/torno/main/making.ts, as of
// stage 7, with the fields tunel reads. All of it is plain JSON, in millimetres, in the item's own frame.

import type { MainHost, ProjectRef, Ref, Vec3 } from '@molda/sdk'

export interface TornoApi {
  readonly api: 1
  /** The newest good build of a torno part and its parts' names; null for no such item or no good build. */
  latest(project: ProjectRef, itemId: string): { build: number; parts: string[] } | null
  /** How the part is made, as that build read it (the newest good one unless named); null: none to read. */
  making(project: ProjectRef, itemId: string, opts?: { build?: number }): Promise<{ build: number; parts: Record<string, PartMaking>; problems: string[] } | null>
  /** A STEP file of the build's parts (all unless named), made once and kept while the build's folder is kept. */
  step(project: ProjectRef, itemId: string, opts: { build?: number; parts?: string[]; signal: AbortSignal }): Promise<{ build: number; file: string }>
  /** A face ref's geometry in its build; null for a ref that is not a face of that build. */
  face(project: ProjectRef, ref: Ref, opts: { build?: number; signal: AbortSignal }): Promise<(FaceGeometry & { ref: Ref; build: number }) | null>
  /** The like of each ref of one item, of build `from`, in build `to`; null for one that has none. */
  carry(project: ProjectRef, refs: Ref[], from: number, to: number, opts: { signal: AbortSignal }): Promise<Record<Ref, Ref | null>>
}

/** One part's making, filled from the defaults: `down` is a unit vector in the part's frame as drawn. */
export interface PartMaking {
  process: 'print' | 'machined' | 'sheet' | 'cast' | 'other'
  material: string | null
  print?: {
    down: Vec3 | null
    walls_mm?: number
    top_bottom_mm?: number
    infill?: { percent: number; pattern: 'grid' | 'lines' | 'triangles' | 'cubic' | 'gyroid' | 'honeycomb' | 'concentric' | 'other' }
  }
}

export interface FaceGeometry {
  type: 'plane' | 'cylinder' | 'cone' | 'sphere' | 'torus' | 'other'
  area: number
  centre: Vec3
  /** Of a plane. */
  normal?: Vec3
  box: { min: Vec3; max: Vec3 }
  mesh: { positions: number[]; triangles: number[] }
}

/** torno's API as it published it, the object itself. Throws, in words, for any other than version 1. */
export function tornoOf(host: MainHost): TornoApi {
  const torno = host.use<TornoApi>('torno')
  if (torno?.api !== 1) throw new Error(`tunel needs torno's API 1; this torno gives ${(torno as { api?: unknown } | null)?.api ?? 'none'}`)
  return torno
}
