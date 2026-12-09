// The flow study, tunel's one kind of item: `flow.json` in the item's folder. A study reads the torno parts it names and
// stands where the first does. Its build asks torno for a STEP of each part and the host for where each stands, has the
// engine mesh the air round them and solve it, and answers the pressure on their skin and the forces. It is a long
// build, and every way it can fail is a failed build in words. It writes in the build's folder, and never in the
// study's folder.

import { createHash } from 'node:crypto'
import { open, readFile, stat, writeFile } from 'node:fs/promises'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import type { BuildAnswer, BuildContext, BuildProblem, Description, ItemInfo, KindDef, Legend, ProjectRef, Ref } from '@molda/sdk'
import { z } from 'zod'
import type { TunelCtx } from './context'
import { EngineFailed } from './engine'
import { framesOf, buildsOf, dataOf, solvedOf, staleOf } from './solved'
import { jobOf } from './job'
import type { Result } from './protocol'
import { FLOW_FILE, FLOW_MAX_BYTES, type Flow, itemsNamed, readFlow, template } from './study'
import { figure, SETTLED, verdictOf } from './words'

/** How long torno has to make a part's STEP. */
export const TORNO_MS = 120_000
const MOST_ITEMS = 16
/** The id of a thing a skin is made of: an item's, and nothing else. */
const ITEM_ID = /^[a-z][a-z0-9-]{0,39}$/
/** What a study's record says of a build asked for with nothing changed, from the panel or from `tunel_rebuild`. */
export const REBUILD_NOTE = 'built again as it is'
const MOVED_NOTE = 'an item moved'

/** A build that cannot go on: one problem or more, the first of which is the verdict. */
const failed = (code: string, words: string, more: BuildProblem[] = []): BuildAnswer => ({
  ok: false,
  verdict: words,
  problems: [{ code, severity: 'error', message: words }, ...more]
})

const cancelled = (): BuildAnswer => ({ ok: false, verdict: 'The build was cancelled.' })

const said = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** The text of the item's flow.json, at most a byte more than is read of one; null for no such file. */
async function flowText(item: ItemInfo): Promise<string | null> {
  const path = join(item.dir, FLOW_FILE)
  try {
    // A pipe by that name would never end.
    if (!(await stat(path)).isFile()) return null
    const handle = await open(path, 'r')
    try {
      const buffer = Buffer.alloc(FLOW_MAX_BYTES + 1)
      let length = 0
      for (;;) {
        const { bytesRead } = await handle.read(buffer, length, buffer.length - length, null)
        length += bytesRead
        if (bytesRead === 0 || length === buffer.length) return buffer.toString('utf8', 0, length)
      }
    } finally {
      await handle.close()
    }
  } catch {
    return null
  }
}

/** The study's file as it reads: for the panel, the prompt and the tools; null when it cannot be read. */
export async function flowOf(item: ItemInfo): Promise<Flow | null> {
  return readFlow(await flowText(item)).flow
}

// ---- The words. ----

function legendOf(result: Result): Legend {
  const { cp_min } = result.pressure
  const last = result.ramp.length - 1
  return {
    label: 'Pressure coefficient',
    unit: 'Cp',
    min: cp_min < 1 ? cp_min : 0,
    max: 1,
    ramp: result.ramp.map((colour, i) => ({ at: i / last, colour }))
  }
}

/** How far to trust it, as notes to the build: the numbers behind the first word of the verdict. */
function trustOf(result: Result): BuildProblem[] {
  const { settled, residuals, drag_moved, mesh } = result
  const worst = Math.max(...Object.values(residuals))
  const notes: BuildProblem[] = []
  if (settled !== 'settled') {
    notes.push({
      code: 'settled',
      severity: 'warning',
      message: `${SETTLED[settled]}: the drag still moved by ${figure(drag_moved * 100)} percent over the last fifth of the run, and the worst residual was ${figure(worst)}. Do not take the forces as final.`
    })
  }
  notes.push({
    code: 'trust',
    severity: 'info',
    message: `Mesh ${mesh.name}: ${mesh.cells} cells, wall layers on ${figure(mesh.layers_share * 100)} percent of the skin, y+ from ${figure(mesh.yplus.min)} to ${figure(mesh.yplus.max)}, worst residual ${figure(worst)}.`
  })
  return notes
}

// ---- The build. ----

async function build(ctx: TunelCtx, item: ItemInfo, context: BuildContext): Promise<BuildAnswer> {
  const { project, signal, out, sources, skipped, reads, progress } = context
  /** The code of whatever fails now. */
  let step = 'study'
  const stop = (): void => signal.throwIfAborted()
  const waited = (): AbortSignal => AbortSignal.any([signal, AbortSignal.timeout(TORNO_MS)])
  try {
    stop()
    progress('Reading the study')
    // What the app did not read for this build is not solved: the history would not hold it.
    const sha = sources[FLOW_FILE]
    const why = skipped.find((one) => !one.shared && one.path === FLOW_FILE)?.why
    if (sha === undefined && why !== undefined) return failed('study', `${FLOW_FILE} is not a source of this build: ${why}`)
    const { flow, problems } = readFlow(sha === undefined ? null : await flowText(item))
    if (!flow) {
      const first = problems.find((one) => one.severity === 'error')!
      return { ok: false, verdict: first.message, problems }
    }

    step = 'part'
    const builds: Record<string, number> = {}
    for (const id of flow.items) {
      const part = ctx.host.items.get(project, id)
      if (!part || part.toolkit !== 'torno' || part.kind !== 'part') return failed(step, `${id} is not a torno part.`)
      const read = reads[id]
      if (!read) return failed(step, `${id} has no good build yet: build it, then build ${item.id} again.`)
      builds[id] = read.number
    }

    step = 'frame'
    const { frames, missing } = framesOf(ctx, project, flow.items)
    if (missing.length > 0) return failed(step, `${missing[0]} is not placed in the Assembly.`)

    step = 'step'
    const steps: Record<string, string> = {}
    for (const id of flow.items) {
      stop()
      progress(`Making the STEP of ${id}`)
      steps[id] = (await ctx.torno.step(project, id, { build: builds[id], signal: waited() })).file
    }

    step = 'engine'
    stop()
    const job = join(out, 'job.json')
    const threads = Math.max(1, availableParallelism() - 2)
    await writeFile(job, `${JSON.stringify(jobOf(flow, frames, steps, threads))}\n`)
    const solved: Result = await ctx.engine.solve(job, out, ({ line, fraction }) => progress(line, fraction), signal)
    stop()
    return await answerOf(solved, { out, parts: builds, frames, problems })
  } catch (e) {
    if (signal.aborted) return cancelled()
    return failed(e instanceof EngineFailed ? e.code : step, said(e))
  }
}

interface Done {
  out: string
  parts: Record<string, number>
  frames: ReturnType<typeof framesOf>['frames']
  problems: BuildProblem[]
}

async function answerOf(result: Result, { out, parts, frames, problems }: Done): Promise<BuildAnswer> {
  const files = { glb: join(out, 'flow.glb'), refs: join(out, 'flow.refs.json') }
  const legend = legendOf(result)
  const hash = createHash('sha256').update(await readFile(files.glb)).update(await readFile(files.refs)).update(JSON.stringify(legend))
  return {
    ok: true,
    verdict: verdictOf(result),
    problems: [...problems, ...trustOf(result)],
    scene: { ...files, version: hash.digest('hex').slice(0, 16), covers: true, legend },
    data: dataOf(result, parts, frames)
  }
}

// ---- The kind. ----

function describeRef(ctx: TunelCtx, ref: Ref, item: ItemInfo, project: ProjectRef): Description | null {
  const rest = ref.startsWith(`${item.id}/`) ? ref.slice(item.id.length + 1) : ''
  if (!ITEM_ID.test(rest)) return null
  const good = buildsOf(ctx, project, item.id).good
  const solved = solvedOf(good)
  const built = solved?.parts[rest]
  if (!good || built === undefined) return null
  return { label: rest, line: `Pressure on ${rest} #${built}, as solved in ${item.id} #${good.number}` }
}

export function flowKind(ctx: TunelCtx): KindDef {
  return {
    kind: 'flow',
    name: 'Flow study',
    createInput: { items: z.array(z.string()).min(1).max(MOST_ITEMS).describe('The torno parts to put in the air, the first of which the study stands on') },
    create: (_item, { project, input }) => {
      const items = (input.items as string[]).map(String)
      if (new Set(items).size !== items.length) throw new Error('A part is named twice: name each once.')
      for (const id of items) {
        const part = ctx.host.items.get(project, id)
        if (!part || part.toolkit !== 'torno' || part.kind !== 'part') throw new Error(`${id} is not a torno part.`)
      }
      return { [FLOW_FILE]: template(items) }
    },
    sources: [FLOW_FILE],
    long: true,
    limitMinutes: 240,
    atOnce: 1,
    reads: async (item, { project }) => {
      const text = await flowText(item)
      const { flow } = readFlow(text)
      const items = flow?.items ?? itemsNamed(text)
      if (items.length === 0) return { items: [] }
      // A move of an item is no build. A quick study is built again for one; a slower one says it is out of date.
      if (flow?.mesh === 'quick') askAgainIfMoved(ctx, project, item.id, items)
      return { items, placedWith: items[0], onChange: flow?.mesh === 'quick' ? 'build' : 'wait' }
    },
    build: (item, context) => build(ctx, item, context),
    // What a study draws is named by the items, in every build of it.
    lasting: (rest) => ITEM_ID.test(rest),
    describe: (ref, item, { project }) => describeRef(ctx, ref, item, project)
  }
}

/** Asks for the build of a quick study whose items stand elsewhere than where its newest good build had them. */
function askAgainIfMoved(ctx: TunelCtx, project: ProjectRef, id: string, items: string[]): void {
  try {
    const { status } = ctx.host.builds.state(project, id)
    // Nothing is asked of a build that is on its way, or that failed and waits for the agent.
    if (status !== 'ok') return
    const solved = solvedOf(buildsOf(ctx, project, id).good)
    if (!solved) return
    const { frames, missing } = framesOf(ctx, project, items)
    if (missing.length === 0 && staleOf(solved, frames)) ctx.host.builds.request(project, id, { note: MOVED_NOTE })
  } catch (e) {
    ctx.host.log(`tunel: ${said(e)}`)
  }
}

export function registerKind(ctx: TunelCtx): void {
  ctx.host.items.registerKind(flowKind(ctx))
}
