// `tunel_result`: what a study's newest good build found, in lines: whether it is of the project as it is, the
// conditions, the forces on each item and in all, how well it settled and what it was solved on.

import type { Frame, ProjectRef, ToolDef, ToolReply } from '@molda/sdk'
import { z } from 'zod'
import type { TunelCtx } from '../context'
import { pointInProject } from '../frames'
import { buildsOf, outOfDate, solvedOf, studiesOf } from '../solved'
import type { Forces } from '../protocol'
import { aheadWords, figure, groundWords, kmh, liftWords, SETTLED, SIDE_WORDS, signed, wallWords, wayWords } from '../words'

const input = { study: z.string().max(40).describe('The id of the study.') }

const refused = (text: string): ToolReply => ({ refused: true, text })

/** `first` is the first item's frame as it was solved: the engine's centre of a force is in that item's frame. */
function forceWords(name: string, f: Forces, first: Frame): string {
  const { word, n } = liftWords(f.lift_n)
  const at = pointInProject(first, f.centre_mm)
  return `${name}: drag ${figure(f.drag_n)} N (cd ${figure(f.cd)}), ${word} ${figure(n)} N (cl ${figure(f.cl)}), side ${signed(f.side_n)} N, acts at (${at.map((v) => figure(v)).join(', ')}) mm`
}

async function result(ctx: TunelCtx, project: ProjectRef, id: string): Promise<ToolReply> {
  const studies = studiesOf(ctx, project).map((one) => one.id)
  if (!studies.includes(id)) return refused(`${id} is not a study. Studies: ${studies.join(', ') || 'none'}.`)
  const { newest, good } = buildsOf(ctx, project, id)
  if (!newest) return refused(`${id} has not been solved yet: it has no build.`)
  if (!good) return refused(`${id} has no good build. #${newest.number} failed: ${newest.verdict}`)
  const solved = solvedOf(good)
  if (!solved) return refused(`What ${id} #${good.number} solved cannot be read.`)

  const { result: r, parts, dropped } = solved
  // The first item's frame, as it was solved: what the engine's points are in. A record that kept none has none to turn by.
  const first = Object.values(solved.frames)[0] ?? { position: [0, 0, 0], rotation: [0, 0, 0] }
  const old = outOfDate(ctx, project, id, solved)
  const built = Object.entries(parts).map(([item, build]) => `${item} #${build}`).join(', ')
  const lines = [
    ...(newest === good ? [] : [`${id} #${newest.number} failed: ${newest.verdict}`]),
    `${id} #${good.number} solved ${built}.`,
    old === null ? 'It is of the project as it is.' : `It is out of date: ${old}. Ask the person before building it again, unless it is a quick study.`,
    `${SETTLED[r.settled]}: the residuals ended at ${Object.entries(r.residuals).map(([k, v]) => `${k} ${figure(v)}`).join(', ')}, and the drag moved ${figure(r.drag_moved * 100)} percent over the last fifth of the ${r.iterations} iterations.`,
    `Wind ${figure(r.wind.speed_ms)} m/s (${figure(kmh(r.wind.speed_ms))} km/h). The thing travels along ${aheadWords(solved.stand)}, and the air moves along ${wayWords(solved.stand.air)}, in the project's frame. Ground: ${groundWords(r.ground, solved.stand)}.`,
    `Reference: ${figure(r.reference.area_mm2)} mm2 of frontal area (${r.reference.measured ? 'measured' : 'given'}), ${figure(r.reference.length_mm)} mm long.`,
    `Forces: drag is along the air, lift along up, and side is ${SIDE_WORDS}. Where a force acts is in the project's frame.`,
    forceWords('Total', r.forces.total, first),
    ...Object.entries(r.forces.items).map(([item, f]) => forceWords(item, f, first)),
    ...(dropped ? [`The forces of ${dropped} more items are not kept.`] : []),
    `Mesh ${r.mesh.name}: ${r.mesh.cells} cells, ${wallWords(r.mesh)}.`,
    `Pressure coefficient from ${figure(r.pressure.cp_min)} to ${figure(r.pressure.cp_max)}. Solver ${r.versions.solver}.`,
    ...(r.mesh.name === 'quick' ? ['A quick mesh is for comparing one study with another, not for a final number.'] : []),
    'Not modelled: rotating wheels, moving parts, fans, heat, compressible flow and unsteady flow.'
  ]
  return { text: lines.join('\n') }
}

export function resultTool(ctx: TunelCtx): ToolDef<typeof input> {
  return {
    name: 'result',
    description:
      "What a study's newest good build found: whether it is of the project as it is now, how well it settled, the wind and the ground, the drag, the lift or downforce and the side force on each item and in all, with their coefficients and the area used, and the mesh. Say how well it settled whenever you say a force.",
    input,
    run: ({ study }, { project }) => result(ctx, project, study)
  }
}
