// What tunel's areas are handed. Each area is a module with one `register<Area>(ctx)`, which `index.ts` calls once.

import type { MainHost, ProjectRef } from '@molda/sdk'
import type { Engine } from './engine'
import type { TornoApi } from './torno'

export interface TunelCtx {
  host: MainHost
  /** torno's API, checked once in `activate`: `api` must be 1, else activate throws `tunel needs torno's API 1; this torno gives <n>`. */
  torno: TornoApi
  engine: Engine
  /** Each area adds its lines for a prompt here; `prompt.ts` joins them in this order. */
  lines: Array<(project: ProjectRef) => Promise<string[]>>
}
