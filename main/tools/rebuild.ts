// `tunel_rebuild`: builds a study again as it is. A change to its flow.json does that by itself, and so does a new build
// of a part for a quick study; a study that is slower waits to be asked, and a move of a part builds none.

import type { ToolDef } from '@molda/sdk'
import { z } from 'zod'
import type { TunelCtx } from '../context'
import { REBUILD_NOTE } from '../kind'
import { studiesOf } from '../solved'

const input = { study: z.string().max(40).describe('The id of the study.') }

export function rebuildTool(ctx: TunelCtx): ToolDef<typeof input> {
  return {
    name: 'rebuild',
    description:
      "Builds a study again as it is. Use it when a study says it is out of date: a normal or fine study waits to be asked when a part is built again, and a move of a part builds no study. A change to flow.json already builds the study. A solve takes minutes, and for a fine mesh hours: ask the person before you start one that is not quick.",
    input,
    async run({ study }, { project }) {
      const studies = studiesOf(ctx, project).map((one) => one.id)
      if (!studies.includes(study)) return { refused: true, text: `${study} is not a study. Studies: ${studies.join(', ') || 'none'}.` }
      ctx.host.builds.request(project, study, { note: REBUILD_NOTE })
      return { text: `${study} is being built again. A solve can take minutes: mcp__molda__build_wait waits for it.` }
    }
  }
}
