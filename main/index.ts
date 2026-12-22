// tunel's main side: flow studies of torno parts. It takes torno's published API, registers its areas, and what it
// needs on this computer. Its engine is the Python package in `engine/`, spoken to by `engine.ts`.

import { containerChecks, type MainHost } from '@molda/sdk'
import { clearCases } from './cases'
import { registerChecks } from './checks'
import type { TunelCtx } from './context'
import { engineOf, standInOf } from './engine'
import { registerKind } from './kind'
import { registerPrompt } from './prompt'
import { registerProbe } from './probe'
import { checkReady, MAKE, OPTIONAL, type ReadyDeps } from './ready'
import { registerStudyEdit } from './studyEdit'
import { registerTools } from './tools'
import { tornoOf } from './torno'
import { registerWindow } from './window'

const ENGINE = 'engine'
/**
 * How long each question of a check has. They are asked at once, and with the 4 s the app may take to end an engine
 * this is within the time it gives a check.
 */
const PROBE_MS = 15_000

/** What deactivating ends: the checks' engines and the runs that make the environment. */
const running = new Set<Promise<unknown>>()
let leaving = new AbortController()

function kept<T>(work: Promise<T>): Promise<T> {
  running.add(work)
  const done = (): void => void running.delete(work)
  work.then(done, done)
  return work
}

export function activate(host: MainHost): void {
  const torno = tornoOf(host)
  leaving = new AbortController()
  const left = leaving.signal
  const stand = standInOf()
  const ctx: TunelCtx = { host, torno, engine: engineOf(host, stand), lines: [] }
  // The prompt's last: it joins the lines the others add.
  const areas = [registerKind, registerTools, registerChecks, registerPrompt]
  for (const register of areas) register(ctx)
  registerWindow(ctx)
  registerStudyEdit(ctx)
  registerProbe(ctx)
  // A run that was killed left its case in the cache: nothing of the last run is wanted now.
  void kept(clearCases(host)).catch((e: unknown) => host.log(`tunel: its cases could not be cleared: ${e instanceof Error ? e.message : String(e)}`))

  /** Why the environment could not be made the last time it was tried. */
  let failed: string | undefined
  const probe = (): AbortSignal => AbortSignal.any([left, AbortSignal.timeout(PROBE_MS)])

  const deps = async (): Promise<ReadyDeps> => {
    const engine = { ping: () => kept(ctx.engine.ping(probe())), versions: () => kept(ctx.engine.versions(probe())), failed }
    // The stand-in needs no uv and no environment.
    if (stand) return { ...engine, uv: { found: true, version: 'a stand-in' }, environment: { made: true, current: true } }
    // In a container (asked each time: the person may change it while tunel runs), Docker or Podman and the image are
    // asked about, and the action that makes the environment gets the image: `host.engine.sync` pulls it there.
    const container = await containerChecks(host, { imageAction: MAKE })
    if (container.length > 0) return { ...engine, container, uv: { found: false }, environment: { made: false, current: false } }
    return { ...engine, uv: await host.engine.uv(), environment: await host.engine.environment() }
  }

  host.readiness.register(async () => checkReady(await deps()), { optional: OPTIONAL })

  host.readiness.onAction(MAKE, async (say, signal) => {
    const ends = AbortSignal.any([signal, left])
    failed = undefined
    try {
      await kept(host.engine.sync({ project: ENGINE }, say, ends))
    } catch (e) {
      if (!ends.aborted) failed = e instanceof Error ? e.message : String(e)
      throw e
    }
  })
}

export async function deactivate(): Promise<void> {
  leaving.abort()
  await Promise.allSettled([...running])
}
