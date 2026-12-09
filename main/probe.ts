// The value under the pointer, which the toolkit's window asks for: the pressure coefficient, the pressure and the wall
// shear at the skin of a build that a ray from the pointer meets. `flow.glb` says where the skin is, and `probe.bin` three
// float32 for each of its vertices in the same order; a face's value is its three vertices' by where the ray met it. A
// build whose files do not fit each other, or a ray that meets no skin, answers nothing, and never a nearer one's.

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ProjectRef, Vec3 } from '@molda/sdk'
import { z } from 'zod'
import type { TunelCtx } from './context'
import { boundsOf, castRay, MAX_SKIN_BYTES, parseSkin, type RayHit, type Skin } from './skin'

const SKIN = 'flow.glb'
const PROBE = 'probe.bin'
const RESULT = 'result.json'
/** Little-endian float32: pressure coefficient, pressure in Pa and wall shear in Pa, for each vertex. */
const FIELDS = 3
/** The builds whose files are held: Compare asks of two, and the item's own view of a third. */
const HELD = 3

export interface ProbeAnswer {
  /** Pressure coefficient; null for a study of air through a part, whose pressure is in Pa alone. */
  cp: number | null
  /** Pressure in pascals, gauge: with the air's density for a thing in the wind, as the solver gave it through a part. */
  pa: number
  /** Null where the solver wrote none for a vertex of the face the ray met. */
  shear_pa: number | null
  /** The item the skin is of, by its node's name. */
  node: string
  /** Where the ray met it, in the study's frame, mm. */
  point: Vec3
  /** Along the ray, in the length of its direction. */
  t: number
}

/** The three numbers at a face, weighed by where the ray met it, of rows of three for each vertex of the file. */
export function valuesAt(rows: Float32Array, { vertices, weights }: Pick<RayHit, 'vertices' | 'weights'>, through = false): { cp: number | null; pa: number; shear_pa: number | null } {
  const one = (field: number): number => vertices.reduce((sum, vertex, k) => sum + weights[k]! * rows[vertex * FIELDS + field]!, 0)
  const shear = one(2)
  // Through a part the first column is the pressure itself, in Pa, and no coefficient is made of it.
  return { cp: through ? null : one(0), pa: through ? one(0) : one(1), shear_pa: Number.isFinite(shear) ? shear : null }
}

const vec3 = z.tuple([z.number(), z.number(), z.number()])
const named = z.object({ study: z.string(), build: z.number().int().positive() })
const asked = named.extend({ ray: z.object({ origin: vec3, direction: vec3 }), node: z.string().optional() })

interface Held {
  skin: Skin
  /** Null when the build has no probe.bin, or one that does not fit its skin. */
  rows: Float32Array | null
  /** Whether the build's result says it is a study of air through a part. */
  through: boolean
}

async function load(out: string): Promise<Held | null> {
  const skin = parseSkin(await readFile(join(out, SKIN)))
  if (!skin) return null
  let rows: Float32Array | null = null
  try {
    const bytes = await readFile(join(out, PROBE))
    // Whole rows for exactly the vertices of the skin: any other length is a file of another skin.
    if (bytes.length === skin.vertices * FIELDS * 4 && bytes.length <= MAX_SKIN_BYTES) {
      rows = new Float32Array(skin.vertices * FIELDS)
      for (let i = 0; i < rows.length; i++) rows[i] = bytes.readFloatLE(i * 4)
    }
  } catch {
    // No such file.
  }
  return { skin, rows, through: await isThrough(out) }
}

/** Whether the folder's result.json is of a study of air through a part; a missing or unreadable one is not. */
async function isThrough(out: string): Promise<boolean> {
  try {
    const text = await readFile(join(out, RESULT), 'utf8')
    return (JSON.parse(text) as { type?: unknown } | null)?.type === 'through'
  } catch {
    return false
  }
}

export function registerProbe(ctx: TunelCtx): void {
  /** By build folder, the one asked of longest ago first. */
  const held = new Map<string, Promise<Held | null>>()

  function files(out: string): Promise<Held | null> {
    const loaded = held.get(out) ?? load(out).catch(() => (held.delete(out), null))
    held.delete(out)
    held.set(out, loaded)
    if (held.size > HELD) held.delete(held.keys().next().value!)
    return loaded
  }

  async function filesOf(body: unknown, project: ProjectRef | null): Promise<{ held: Held | null; body: z.infer<typeof asked> }> {
    if (!project) throw new Error('No project is open')
    const parsed = asked.parse(body)
    // Asked of the app each time: a folder it has let go is answered nothing, whatever is held of it.
    const out = ctx.host.builds.out(project, parsed.study, parsed.build)
    return { held: out === null ? null : await files(out), body: parsed }
  }

  ctx.host.ui.handle('probe', async (body, { project }) => {
    const { held: found, body: question } = await filesOf(body, project)
    if (!found?.rows) return null
    const { origin, direction } = question.ray
    const hit = castRay(found.skin, origin, direction, question.node)
    if (!hit) return null
    const answer: ProbeAnswer = { ...valuesAt(found.rows, hit, found.through), node: hit.node, point: hit.point, t: hit.t }
    return answer
  })

  // The box of the skin: what the window covers with the target it hears the pointer by, over a content with nothing to pick.
  ctx.host.ui.handle('skinBox', async (body, { project }) => {
    if (!project) throw new Error('No project is open')
    const { study, build } = named.parse(body)
    const out = ctx.host.builds.out(project, study, build)
    const found = out === null ? null : await files(out)
    return found ? boundsOf(found.skin) : null
  })
}
