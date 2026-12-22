// A through study names faces by torno's numbers, which are of one build of the part. tunel carries them to each new build
// with torno's own `carry`, and keeps where they got to in its storage, `<study>/refs.json`: the study's own refs as of
// the part's build `of`. Each build carries one step, from `of`, so a part built many times since `of_build` never needs a
// build torno no longer keeps. That holds through any edit of flow.json that leaves its `of_build` as it was. Only a
// ref that is new or renamed starts from `of_build`, or with none from `first`, the build the faces were first taken to
// be of; a changed `of_build` starts them all again. flow.json is never written. A face with no like is lost: nothing
// is chosen in its place, and `of` does not move.
//
// A study through several parts carries each part's faces apart, from that part's own build, and keeps them in a file of
// the part's, `refs.<part>.json`. The first part's starts from `refs.json` where it has none yet, so that a study of one
// part that is given a second keeps where its faces got to.

import { randomBytes } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { CheckBuild, ItemInfo, ProjectRef, Ref } from '@molda/sdk'
import type { TunelCtx } from './context'
import type { ThroughFlow } from './study'

const FILE = 'refs.json'

interface Kept {
  /** The build the faces as flow.json has them are of: its `of_build`, or with none the first build taken. */
  first: number
  of: number
  /** By each ref as flow.json has it: that face as of build `of`. */
  faces: Record<Ref, Ref>
}

export interface Carried {
  /** By each ref as flow.json has it: that face on the build asked for, or null for one with no like there. */
  faces: Record<Ref, Ref | null>
  /** By each ref as flow.json has it: that face on its build of `from`. */
  were: Record<Ref, Ref>
  /** By each ref as flow.json has it: the build it was carried from. */
  from: Record<Ref, number>
  /** The build the faces as flow.json has them are of. */
  first: number
  /** A build to carry from whose folder is gone, so that no face was looked for; null for none. */
  gone: number | null
}

/** The refs of all the faces a study names, each once. */
export const studyRefs = (flow: ThroughFlow): Ref[] => [...new Set([...flow.inlets, ...flow.outlets].flatMap((one) => one.faces))]

async function keptIn(file: string): Promise<Kept | null> {
  try {
    const { first, of, faces } = JSON.parse(await readFile(file, 'utf8')) as Partial<Kept>
    const whole = Number.isSafeInteger(first) && Number.isSafeInteger(of) && typeof faces === 'object' && faces !== null && Object.values(faces).every((ref) => typeof ref === 'string')
    return whole ? { first: first as number, of: of as number, faces } : null
  } catch {
    return null
  }
}

/** Whole or not at all. */
async function keep(file: string, kept: Kept): Promise<void> {
  const temporary = `${file}.${randomBytes(4).toString('hex')}.tmp`
  try {
    await writeFile(temporary, `${JSON.stringify(kept)}\n`, { flag: 'wx' })
    await rename(temporary, file)
  } finally {
    await rm(temporary, { force: true })
  }
}

/** The file a part's faces are kept in: `refs.json` for a study of one part, `refs.<part>.json` of several. */
export const refsFileOf = (flow: ThroughFlow, part: string): string => (flow.items.length === 1 ? FILE : `refs.${part}.json`)

/** The study's faces of one of its parts, the first by default, on build `to` of that part. */
export async function carried(
  ctx: TunelCtx,
  project: ProjectRef,
  flow: ThroughFlow,
  item: ItemInfo,
  to: CheckBuild,
  { signal }: { signal: AbortSignal },
  part: string = flow.items[0]!
): Promise<Carried> {
  const dir = await ctx.host.storage.dir(project, item.id)
  const file = join(dir, refsFileOf(flow, part))
  const refs = studyRefs(flow).filter((ref) => ref.startsWith(`${part}/`))
  let kept = await keptIn(file)
  if (kept === null && file !== join(dir, FILE) && part === flow.items[0]) kept = await keptIn(join(dir, FILE))
  const first = flow.builds[part] ?? kept?.first ?? to.number
  if (kept?.first !== first) {
    kept = { first, of: first, faces: Object.fromEntries(refs.map((ref) => [ref, ref])) }
    await keep(file, kept)
  }
  const { of, faces: held } = kept
  const known = (ref: Ref): boolean => Object.hasOwn(held, ref)
  const from: Record<Ref, number> = Object.fromEntries(refs.map((ref) => [ref, known(ref) ? of : first]))
  const were: Record<Ref, Ref> = Object.fromEntries(refs.map((ref) => [ref, known(ref) ? held[ref]! : ref]))

  // The builds to carry from, each with its refs: where the faces got to, and for new ones where flow.json's are of.
  const steps = [...new Set([of, first])]
    .filter((build) => build !== to.number)
    .map((build) => ({ build, named: refs.filter((ref) => from[ref] === build) }))
    .filter(({ named }) => named.length > 0)
  // torno answers null for every ref of a build it no longer has: that is said as what it is.
  const gone = steps.find(({ build }) => ctx.host.builds.out(project, part, build) === null)
  if (gone) return { faces: Object.fromEntries(refs.map((ref) => [ref, null])), were, from, first, gone: gone.build }

  const faces: Record<Ref, Ref | null> = { ...were }
  for (const { build, named } of steps) {
    const told = await ctx.torno.carry(project, [...new Set(named.map((ref) => were[ref]!))], build, to.number, { signal })
    for (const ref of named) faces[ref] = told[were[ref]!] ?? null
  }
  if (Object.values(faces).every((ref) => ref !== null)) await keep(file, { first, of: to.number, faces: faces as Record<Ref, Ref> })
  return { faces, were, from, first, gone: null }
}
