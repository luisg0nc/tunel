// `tunel_studies`: every study in one line each, so that two of the same parts, such as two ride heights, can be set
// side by side.

import type { ItemInfo, ProjectRef, ToolDef } from '@molda/sdk'
import { z } from 'zod'
import type { TunelCtx } from '../context'
import { flowOf } from '../kind'
import { buildsOf, outOfDate, outOfDateThrough, solvedOf, studiesOf, throughOf } from '../solved'
import { countWords, figure, flowIn, kmh, liftWords, SETTLED } from '../words'

const input = { part: z.string().max(40).optional().describe("A torno part's id: only the studies that put it in the air.") }

/** The line of one study, and the parts it is of. */
async function lineOf(ctx: TunelCtx, project: ProjectRef, study: ItemInfo): Promise<{ parts: string[]; line: string }> {
  const { newest, good } = buildsOf(ctx, project, study.id)
  const solved = solvedOf(good)
  const through = solved ? null : throughOf(good)
  if (good && through) {
    const { result, parts } = through
    const found = [
      Object.entries(parts).map(([id, build]) => `${id} #${build}`).join(', '),
      SETTLED[result.settled].toLowerCase(),
      `${figure(result.drop_pa)} Pa lost at ${figure(flowIn(result.openings) * 1000)} l/s`,
      countWords(result.openings),
      `${result.mesh.name} mesh`
    ].join('; ')
    const old = outOfDateThrough(ctx, project, study.id)
    const failed = newest === good ? '' : ` #${newest!.number} failed: ${newest!.verdict}`
    return { parts: Object.keys(parts), line: `${study.id}: ${found} (${study.id} #${good.number}).${old === null ? '' : ` Out of date: ${old}.`}${failed}` }
  }
  if (!good || !solved) {
    const flow = await flowOf(study)
    const failed = newest ? ` #${newest.number} failed: ${newest.verdict}` : ''
    return { parts: flow?.items ?? [], line: `${study.id}: ${flow ? `${flow.items.join(', ')}, ` : ''}not solved yet.${failed}` }
  }
  const { result, parts } = solved
  const { total } = result.forces
  const { word, n } = liftWords(total.lift_n)
  const found = [
    `${Object.entries(parts).map(([id, build]) => `${id} #${build}`).join(', ')}`,
    `${SETTLED[result.settled].toLowerCase()}`,
    `drag ${figure(total.drag_n)} N, ${word} ${figure(n)} N, side ${figure(total.side_n)} N at ${figure(kmh(result.wind.speed_ms))} km/h`,
    `cd ${figure(total.cd)}`,
    `${result.mesh.name} mesh`
  ].join('; ')
  const old = outOfDate(ctx, project, study.id, solved)
  const stale = old === null ? '' : ` Out of date: ${old}.`
  const failed = newest === good ? '' : ` #${newest!.number} failed: ${newest!.verdict}`
  return { parts: Object.keys(parts), line: `${study.id}: ${found} (${study.id} #${good.number}).${stale}${failed}` }
}

export function studiesTool(ctx: TunelCtx): ToolDef<typeof input> {
  return {
    name: 'studies',
    description:
      'Every flow study of the project, one line each: the parts in the air and the build of each that was solved, how well it settled, the drag, the lift or downforce and the side force, the drag coefficient and the mesh, and whether it is out of date. Use it to compare studies, such as two wind speeds or two ride heights.',
    input,
    async run({ part }, { project }) {
      const all = await Promise.all(studiesOf(ctx, project).map((study) => lineOf(ctx, project, study)))
      const lines = all.filter((one) => part === undefined || one.parts.includes(part)).map((one) => one.line)
      return { text: lines.join('\n') || (part === undefined ? 'No studies yet.' : `No study with ${part} in the air.`) }
    }
  }
}
