// The geometry of the faces a through study names, as torno tells it of the build that is solved: what the engine needs to
// find each opening among the body's triangles. A flat face is told by its area, centre and outward normal; any other by
// its area, centre and box, with no normal. The job gets nothing else of a face: the engine matches by those.

import type { ProjectRef, Ref, Vec3 } from '@molda/sdk'
import type { Opening, ThroughFlow } from './study'
import type { TornoApi } from './torno'

/** How long tunel waits for each thing it asks torno that takes a signal. */
export const TORNO_MS = 60_000

/** An opening's face in the job: millimetres in the part's frame. `box` is given where `normal` is null. */
export interface JobFace {
  /** The face on the build that is solved, which is not always the ref the study names (`refs.ts`). */
  ref: Ref
  area: number
  centre: Vec3
  normal: Vec3 | null
  box?: { min: Vec3; max: Vec3 }
}

export interface JobOpening {
  name: string
  kind: 'inlet' | 'outlet'
  speed_ms: number | null
  flow_m3s: number | null
  pressure_pa: number | null
  faces: JobFace[]
}

/**
 * The job's openings, each with its faces by their refs on `build`. `carried` says where each face of flow.json is on
 * that build. A face torno does not know, or one that two openings come to, fails the build in words.
 */
export async function openingsFor(
  torno: TornoApi,
  project: ProjectRef,
  build: number,
  flow: ThroughFlow,
  carried: Record<Ref, Ref>,
  signal: AbortSignal
): Promise<{ openings: JobOpening[] } | { failed: string }> {
  const item = flow.items[0]!
  const faces = new Map<Ref, JobFace>()
  /** Which opening each face of this build is in, for the one that takes it second. */
  const taken = new Map<Ref, string>()
  const list: Array<[Opening, 'inlet' | 'outlet']> = [...flow.inlets.map((one): [Opening, 'inlet'] => [one, 'inlet']), ...flow.outlets.map((one): [Opening, 'outlet'] => [one, 'outlet'])]
  const openings: JobOpening[] = []
  try {
    for (const [opening, kind] of list) {
      const own: JobFace[] = []
      for (const ref of new Set(opening.faces.map((one) => carried[one]!))) {
        const before = taken.get(ref)
        if (before !== undefined && before !== `${kind} "${opening.name}"`) return { failed: `The ${before} and the ${kind} "${opening.name}" are both ${ref} on ${item} #${build}: a face is in one opening only.` }
        taken.set(ref, `${kind} "${opening.name}"`)
        if (!faces.has(ref)) {
          const told = await torno.face(project, ref, { build, signal: AbortSignal.any([signal, AbortSignal.timeout(TORNO_MS)]) })
          if (!told) return { failed: `The ${kind} "${opening.name}" names ${ref}, which is not a face of ${item} #${build}.` }
          const { area, centre, normal, box } = told
          faces.set(ref, { ref, area, centre, normal: normal ?? null, ...(normal ? {} : { box }) })
        }
        own.push(faces.get(ref)!)
      }
      openings.push({ name: opening.name, kind, speed_ms: opening.speed_ms, flow_m3s: opening.flow_m3s, pressure_pa: opening.pressure_pa, faces: own })
    }
  } catch (e) {
    return { failed: e instanceof Error ? e.message : String(e) }
  }
  return { openings }
}
