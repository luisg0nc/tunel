// tunel's tools for the agent. None writes: a study is made with the app's `item_new` and changed in its `flow.json`.
// All but `rebuild`, which asks for a build, only read.

import type { TunelCtx } from '../context'
import { rebuildTool } from './rebuild'
import { resultTool } from './result'
import { studiesTool } from './studies'

export function registerTools(ctx: TunelCtx): void {
  ctx.host.tools.register(resultTool(ctx))
  ctx.host.tools.register(studiesTool(ctx))
  ctx.host.tools.register(rebuildTool(ctx))
}
