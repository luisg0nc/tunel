// What tunel's panel and layer ask of a study: the numbers of the build they draw, how far to trust them, and whether
// the project has moved on since. They hear of builds from the app (`UiHost.builds.on`), and of a move of an item from
// `moveWatch`, and ask again. The panel also builds the study again when its Build again asks.

import type { Frame, ProjectRef } from '@molda/sdk'
import { z } from 'zod'
import type { TunelCtx } from './context'
import { framesDiffer } from './frames'
import { buildsOf, framesOf, outOfDate, solvedOf, type Solved } from './solved'
import { trustWords, verdictOf } from './words'

/** What a study's record says of a build asked for with nothing changed, from the panel or from `tunel_rebuild`. */
export const REBUILD_NOTE = 'built again as it is'

export interface FlowShown {
  /** The build asked for, if it is a good one with a result; null for none. */
  drawn: {
    build: number
    verdict: string
    /** The result as the record keeps it, without the colours. */
    result: Solved['result']
    /** The build of each item that was solved. */
    parts: Solved['parts']
    /** Where each item stood, the first's first: what the result's directions and points are in. */
    frames: Solved['frames']
    /** What the study asked of the wind and the ground, in the project's frame. */
    stand: Solved['stand']
    /** How many items' forces the record left out. */
    dropped: number
    /** The colours of the pressure legend, lowest first: what the cut's plane is coloured with. Empty if the record has none. */
    ramp: string[]
    /** The range of the pressure legend, which the cut's pressure is read against: the colours of a plane then mean what the legend says. */
    cp: { min: number; max: number }
    /** The contents the build answered besides the pressure, which the panel's switches choose between. */
    views: Array<{ name: string; label: string }>
    /** How far to trust it: one sentence each. */
    trust: string[]
    /** Whether it is the study's newest good build. */
    newest: boolean
  } | null
  /** Why the newest good build is not of the project as it is; null while it is, and for any other build. */
  outOfDate: string | null
}

const named = z.object({ item: z.string() })
const asked = named.extend({ build: z.number().int().positive() })

export function told(ctx: TunelCtx, project: ProjectRef, study: string, build: number): FlowShown {
  const { good } = buildsOf(ctx, project, study)
  const record = ctx.host.builds.latest(project, study, 1000).find((one) => one.status === 'ok' && one.number === build)
  const solved = solvedOf(record)
  if (!record || !solved) return { drawn: null, outOfDate: null }
  const newest = good?.number === record.number
  return {
    drawn: {
      build: record.number,
      verdict: verdictOf(solved.result),
      result: solved.result,
      parts: solved.parts,
      frames: solved.frames,
      stand: solved.stand,
      dropped: solved.dropped ?? 0,
      ramp: record.scene?.legend?.ramp.map((stop) => stop.colour) ?? [],
      cp: { min: record.scene?.legend?.min ?? solved.result.pressure.cp_min, max: record.scene?.legend?.max ?? 1 },
      views: (record.alternates ?? []).map(({ name, label }) => ({ name, label })),
      trust: trustWords(solved.result),
      newest
    },
    outOfDate: newest ? outOfDate(ctx, project, study, solved) : null
  }
}

/**
 * Tells the window when an item of a study stands elsewhere than when this was last called for it, so that an open panel
 * asks again. The app has no event for a move: it asks what a study reads at each change of the project's items, which
 * is when `kind.ts` calls this.
 */
export function moveWatch(ctx: TunelCtx): (project: ProjectRef, study: string, items: string[]) => void {
  const stood = new Map<string, Record<string, Frame>>()
  return (project, study, items) => {
    const key = `${project.id}/${study}`
    const before = stood.get(key)
    // An item that is not placed is left out, so that a study that loses one counts as moved.
    const { frames: now } = framesOf(ctx, project, items)
    stood.set(key, now)
    if (before && framesDiffer(before, now)) ctx.host.ui.send('moved', { project: project.id, item: study })
  }
}

export function registerWindow(ctx: TunelCtx): void {
  ctx.host.ui.handle('rebuild', (body, { project }) => {
    if (!project) throw new Error('No project is open')
    ctx.host.builds.request(project, named.parse(body).item, { note: REBUILD_NOTE })
    return null
  })

  ctx.host.ui.handle('study', (body, { project }) => {
    if (!project) throw new Error('No project is open')
    const { item, build } = asked.parse(body)
    return told(ctx, project, item, build)
  })
}
