// The geometry of the faces a through study names, as torno tells it of the build that is solved: what the engine needs to
// find each opening among the body's triangles. A flat face is told by its area, centre and outward normal; any other by
// its area, centre and box, with no normal. The job gets nothing else of a face: the engine matches by those.

import type { ProjectRef, Ref } from '@molda/sdk'
import type { JobFace, JobOpening } from './protocol'
import type { Opening, ThroughFlow } from './study'
import type { TornoApi } from './torno'

/** How long tunel waits for each thing it asks torno that takes a signal. */
export const TORNO_MS = 60_000

export type { JobFace, JobOpening }

/**
 * The job's openings, each with its faces by their refs on the build solved of their part: `build` for a study of one
 * part, or by part for several. `carried` says where each face of flow.json is on that build. A face torno does not know,
 * or one that two openings come to, fails the build in words. Of several parts each face says which it is of.
 */
export async function openingsFor(
  torno: TornoApi,
  project: ProjectRef,
  build: number | Record<string, number>,
  flow: ThroughFlow,
  carried: Record<Ref, Ref>,
  signal: AbortSignal
): Promise<{ openings: JobOpening[] } | { failed: string }> {
  const several = flow.items.length > 1
  const builds: Record<string, number> = typeof build === 'number' ? { [flow.items[0]!]: build } : build
  const faces = new Map<Ref, JobFace>()
  /** Which opening each face of this build is in, for the one that takes it second. */
  const taken = new Map<Ref, string>()
  const list: Array<[Opening, 'inlet' | 'outlet']> = [...flow.inlets.map((one): [Opening, 'inlet'] => [one, 'inlet']), ...flow.outlets.map((one): [Opening, 'outlet'] => [one, 'outlet'])]
  const openings: JobOpening[] = []
  try {
    for (const [opening, kind] of list) {
      const own: JobFace[] = []
      for (const ref of new Set(opening.faces.map((one) => carried[one]!))) {
        const item = ref.slice(0, ref.indexOf('/'))
        const of = builds[item]!
        const before = taken.get(ref)
        if (before !== undefined && before !== `${kind} "${opening.name}"`) return { failed: `The ${before} and the ${kind} "${opening.name}" are both ${ref} on ${item} #${of}: a face is in one opening only.` }
        taken.set(ref, `${kind} "${opening.name}"`)
        if (!faces.has(ref)) {
          const told = await torno.face(project, ref, { build: of, signal: AbortSignal.any([signal, AbortSignal.timeout(TORNO_MS)]) })
          if (!told) return { failed: `The ${kind} "${opening.name}" names ${ref}, which is not a face of ${item} #${of}.` }
          const { area, centre, normal, box } = told
          faces.set(ref, { ref, ...(several ? { item } : {}), area, centre, normal: normal ?? null, ...(normal ? {} : { box }) })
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
