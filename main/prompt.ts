// What tunel adds to each prompt: the lines of its areas, one contribution for all, since a toolkit has only one. Its
// own say how each study stands, in a line each. The app says for itself which builds ended, which still run and which
// requirements fail, so none of that is said again here.

import type { ItemInfo, ProjectRef } from '@molda/sdk'
import type { TunelCtx } from './context'
import { flowOf } from './kind'
import { buildsOf, outOfDate, solvedOf, studiesOf } from './solved'
import { figure, kmh, liftWords, SETTLED } from './words'

const MOST_LINES = 5

async function studyLine(ctx: TunelCtx, project: ProjectRef, study: ItemInfo): Promise<string> {
  const { newest, good } = buildsOf(ctx, project, study.id)
  const solved = solvedOf(good)
  if (!good || !solved) {
    const items = (await flowOf(study))?.items ?? []
    const failed = newest?.status === 'failed' ? `, #${newest.number} failed` : ''
    return `${study.id}${items.length === 0 ? '' : ` (${items.join(', ')})`}: not solved yet${failed}`
  }
  const { result, parts } = solved
  const { word, n } = liftWords(result.forces.total.lift_n)
  const name = `${study.id} (${Object.keys(parts).join(', ')})`
  const old = outOfDate(ctx, project, study.id, solved)
  const found = `${SETTLED[result.settled].toLowerCase()}, drag ${figure(result.forces.total.drag_n)} N, ${word} ${figure(n)} N at ${figure(kmh(result.wind.speed_ms))} km/h, ${result.mesh.name} (#${good.number})`
  const failed = newest === good ? '' : `; #${newest!.number} failed`
  return `${name}: ${old === null ? found : `out of date (${old}), was ${found}`}${failed}`
}

async function studyLines(ctx: TunelCtx, project: ProjectRef): Promise<string[]> {
  const studies = studiesOf(ctx, project)
  // With more than fit, the last line counts the rest.
  const shown = studies.length > MOST_LINES ? studies.slice(0, MOST_LINES - 1) : studies
  const lines = await Promise.all(shown.map((study) => studyLine(ctx, project, study)))
  const left = studies.length - shown.length
  return left === 0 ? lines : [...lines, `And ${left} more studies: tunel_studies lists them.`]
}

/** The areas' lines in the order they were added. An area that fails loses its own lines alone. */
async function tunelPrompt(ctx: TunelCtx, project: ProjectRef): Promise<string> {
  const answers = await Promise.allSettled(ctx.lines.map(async (area) => area(project)))
  return answers
    .flatMap((answer) => {
      if (answer.status === 'fulfilled') return answer.value.filter(Boolean)
      ctx.host.log(`lines for the prompt: ${answer.reason instanceof Error ? answer.reason.message : String(answer.reason)}`)
      return []
    })
    .join('\n')
}

export function registerPrompt(ctx: TunelCtx): void {
  ctx.lines.push((project) => studyLines(ctx, project))
  ctx.host.session.contribute({ promptContext: (project) => tunelPrompt(ctx, project) })
}
