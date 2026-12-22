// The flow study, tunel's one kind of item: `flow.json` in the item's folder. A study reads the torno parts it names and
// stands where the first does. Its build asks torno for a STEP of each part and the host for where each stands, has the
// engine mesh the air round them and solve it, and answers the pressure on their skin and the forces. It is a long
// build, and every way it can fail is a failed build in words. It writes in the build's folder, and never in the
// study's folder.

import { createHash } from 'node:crypto'
import { open, readFile, stat, writeFile } from 'node:fs/promises'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import type { Alternate, BuildAnswer, BuildContext, BuildProblem, Description, Frame, ItemInfo, KindDef, Legend, ProjectRef, Ref } from '@molda/sdk'
import { z } from 'zod'
import { CASES } from './cases'
import type { TunelCtx } from './context'
import { flowDiff } from './diff'
import { EngineFailed } from './engine'
import { openingsFor } from './faces'
import { carried } from './refs'
import { framesOf, buildsOf, dataOf, dataThrough, placeOf, solvedOf, staleOf, throughOf } from './solved'
import { partsApart, type Stand, standOf } from './frames'
import { GRACE_S, jobOf, runSeconds, throughJobOf } from './job'
import { hasAir, type JobOpening, type Result, type ThroughResult, type WithAir } from './protocol'
import { moveWatch, REBUILD_NOTE } from './window'
import { FLOW_FILE, FLOW_MAX_BYTES, MOST_PARTS, MOST_SPEED_MS, type Flow, type ThroughFlow, itemsNamed, readFlow, template, throughTemplate } from './study'
import { backFlowWords, capped, figure, machWords, meshWords, settledWords, slowFlowWords, throughSettledWords, throughVerdictOf, verdictOf } from './words'

/** How long torno has to make a part's STEP. */
export const TORNO_MS = 120_000
const MOST_ITEMS = 16
/** The id of a thing a skin is made of: an item's, and nothing else. */
const ITEM_ID = /^[a-z][a-z0-9-]{0,39}$/
export { REBUILD_NOTE }
const MOVED_NOTE = 'an item moved'

/** A build that cannot go on: one problem or more, the first of which is the verdict. */
const failed = (code: string, words: string, more: BuildProblem[] = []): BuildAnswer => ({
  ok: false,
  verdict: words,
  problems: [{ code, severity: 'error', message: words }, ...more]
})

const cancelled = (): BuildAnswer => ({ ok: false, verdict: 'The build was cancelled.' })

/** The answer of a build that threw: a cancel is no problem to tell of (the engine's own is ours), the rest is in words. */
const ended = (e: unknown, signal: AbortSignal, step: string): BuildAnswer =>
  signal.aborted || (e instanceof EngineFailed && e.code === 'cancelled') ? cancelled() : failed(e instanceof EngineFailed ? e.code : step, said(e))

const said = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** The text of the item's flow.json, at most a byte more than is read of one; null for no such file. */
export async function flowText(item: ItemInfo): Promise<string | null> {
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

/** The result's colours as a legend's stops. */
const rampOf = (result: Pick<Result, 'ramp'>): Legend['ramp'] => {
  const last = result.ramp.length - 1
  return result.ramp.map((colour, i) => ({ at: i / last, colour }))
}

function legendOf(result: Result): Legend {
  const { cp_min } = result.pressure
  return { label: 'Pressure coefficient', unit: 'Cp', min: cp_min < 1 ? cp_min : 0, max: 1, ramp: rampOf(result) }
}

/** Whether the numbers make a lawful legend: finite, and `min` under `max`. */
const lawful = (max: number): boolean => Number.isFinite(max) && max > 0

/** A file of the build's folder, as a regular file; not a link or a folder by its name. */
const there = async (file: string): Promise<boolean> => {
  try {
    return (await stat(file)).isFile()
  } catch {
    return false
  }
}

/**
 * The other contents of a solve of slice 2, each only when its file is in `out` and its numbers make a lawful legend.
 * A result of slice 1, or a file the engine did not leave, is no alternate and no fault: the page draws what there is.
 */
const COLOUR = /^#[0-9a-f]{6}$/i

/** Whether the engine's stops make a ramp a legend can have: 2 to 16, from 0 to 1, each above the one before, #rrggbb. */
const lawfulRamp = (ramp: unknown): ramp is Legend['ramp'] =>
  Array.isArray(ramp) &&
  ramp.length >= 2 &&
  ramp.length <= 16 &&
  ramp.every(
    (stop: { at?: unknown; colour?: unknown } | null, i) =>
      typeof stop?.at === 'number' &&
      Number.isFinite(stop.at) &&
      typeof stop.colour === 'string' &&
      COLOUR.test(stop.colour) &&
      (i === 0 ? stop.at === 0 : stop.at > (ramp[i - 1] as { at: number }).at) &&
      (i < ramp.length - 1 || stop.at === 1)
  )

/**
 * The legend of the flow lines: their speed as the engine coloured them (`LinesInfo`), round a thing in the wind against
 * the wind's, which is marked; of an engine before 0.2.1, the result's ramp up to the fastest air. Null where no legend can
 * be had of what the engine says, and the lines are then left out rather than drawn under a legend that is not theirs.
 * With no air that moves there are none to draw.
 */
export function linesLegend(result: Pick<WithAir, 'ramp' | 'air' | 'lines'> & { wind?: { speed_ms: number } }): Legend | null {
  if (!lawful(result.air.speed_max_ms)) return null
  const { top_ms: top, ramp } = result.lines
  if (top === undefined && ramp === undefined) return { label: 'Speed', unit: 'm/s', min: 0, max: result.air.speed_max_ms, ramp: rampOf(result) }
  if (top === undefined || !lawful(top) || !lawfulRamp(ramp)) return null
  const wind = result.wind?.speed_ms
  if (wind === undefined || !(wind > 0 && wind < top)) return { label: 'Speed', unit: 'm/s', min: 0, max: top, ramp }
  return { label: 'Speed', unit: 'm/s', min: 0, max: top, ramp, marks: [{ value: wind, label: 'wind' }], note: 'Blue is slower than the wind, red is faster' }
}

async function alternatesOf(
  result: Pick<Result, 'ramp'> & Partial<Pick<Result, 'friction' | 'air' | 'lines' | 'wind'>>,
  out: string
): Promise<Alternate[]> {
  if (!hasAir(result)) return []
  const ramp = rampOf(result)
  const lines = linesLegend(result)
  const wanted: Array<{ name: string; label: string; file: string; legend: Legend; ok: boolean }> = [
    { name: 'friction', label: 'Friction', file: 'friction.glb', legend: { label: 'Wall shear', unit: 'Pa', min: 0, max: result.friction.max_pa, ramp }, ok: lawful(result.friction.max_pa) },
    ...(lines === null ? [] : [{ name: 'lines', label: 'Flow lines', file: 'lines.glb', legend: lines, ok: true }])
  ]
  const found: Alternate[] = []
  for (const { name, label, file, legend, ok } of wanted) {
    const glb = join(out, file)
    if (!ok || !(await there(glb))) continue
    const version = createHash('sha256').update(await readFile(glb)).update(JSON.stringify(legend)).digest('hex').slice(0, 16)
    found.push({ name, label, content: { glb, version, legend } })
  }
  return found
}

/** How far to trust it, as notes to the build: the numbers behind the first word of the verdict. */
function trustOf(result: Result): BuildProblem[] {
  const settled = settledWords(result)
  const mach = machWords(result)
  return [
    ...(settled === null ? [] : [{ code: 'settled', severity: 'warning' as const, message: settled }]),
    ...(mach === null ? [] : [{ code: 'mach', severity: 'warning' as const, message: mach }]),
    { code: 'trust', severity: 'info' as const, message: meshWords(result) }
  ]
}

// ---- The build. ----

async function build(ctx: TunelCtx, item: ItemInfo, context: BuildContext): Promise<BuildAnswer> {
  const { project, signal, out, sources, skipped, reads, progress } = context
  const started = Date.now()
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

    if (flow.type === 'through') return await throughBuild(ctx, item, context, flow, problems, started)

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
    // The STEP files have used some of the build's time: the solve has what is left.
    const run_s = runSeconds((Date.now() - started) / 1000)
    if (run_s < GRACE_S) return failed('timeout', 'The STEP files took so long that there was no time left to solve. Build it again.')
    // Outside the build's folder, which the app keeps and counts: a case is large and is lost with the run.
    const work_dir = await ctx.host.cache.dir(CASES)
    await writeFile(job, `${JSON.stringify(jobOf(flow, frames, steps, threads, run_s, work_dir))}\n`)
    const solved: Result = await ctx.engine.solve(job, out, ({ line, fraction }) => progress(line, fraction), signal)
    stop()
    return await answerOf(capped(solved), { out, parts: builds, frames, stand: standOf(flow), problems })
  } catch (e) {
    // The engine's own cancel is the same as ours: it is no problem to tell a person of.
    return ended(e, signal, step)
  }
}

// ---- A build of air through a part. ----

/** The words of an opening's lost face, which the build fails with. */
const lostWords = (kind: string, name: string, ref: string, part: string, build: number): string =>
  `The ${kind} "${name}" names ${ref}, which has no like in ${part} #${build}. Name the face again, or set of_build to a build that has it.`

async function throughBuild(ctx: TunelCtx, item: ItemInfo, context: BuildContext, flow: ThroughFlow, problems: BuildProblem[], started: number): Promise<BuildAnswer> {
  const { project, signal, out, reads, progress } = context
  let step = 'part'
  const stop = (): void => signal.throwIfAborted()
  const waited = (): AbortSignal => AbortSignal.any([signal, AbortSignal.timeout(TORNO_MS)])
  const several = flow.items.length > 1
  try {
    // Each part as the build was handed it: a torno part, built, with the body the study names.
    const builds: Record<string, number> = {}
    const outs: Record<string, string> = {}
    for (const id of flow.items) {
      const part = ctx.host.items.get(project, id)
      if (!part || part.toolkit !== 'torno' || part.kind !== 'part') return failed(step, `${id} is not a torno part.`)
      const read = reads[id]
      if (!read) return failed(step, `${id} has no good build yet: build it, then build ${item.id} again.`)
      const body = flow.bodies[id]!
      const bodies = ctx.torno.latest(project, id)?.parts ?? []
      if (!bodies.includes(body)) return failed('body', `${id} has no body "${body}": its bodies are ${bodies.length === 0 ? 'none' : bodies.join(', ')}.`)
      builds[id] = read.number
      outs[id] = read.out
    }

    // The air of several parts is joined as they stand; one part's stands anywhere.
    let frames: Record<string, Frame> | undefined
    if (several) {
      step = 'frame'
      const placed = framesOf(ctx, project, flow.items)
      if (placed.missing.length > 0) return failed(step, `${placed.missing[0]} is not placed in the Assembly: the air of several parts is joined as they stand.`)
      frames = placed.frames
    }

    step = 'openings'
    stop()
    progress('Following the faces to the build')
    const carriedFaces: Record<string, string | null> = {}
    const lost: string[] = []
    for (const id of flow.items) {
      const to = { number: builds[id]!, out: outs[id]! }
      const faces = await carried(ctx, project, flow, item, to, { signal: waited() }, id)
      if (faces.gone !== null) return failed(step, `${id} #${faces.gone}, which the faces are of, is no longer kept: name the faces again from a newer build and set of_build.`)
      Object.assign(carriedFaces, faces.faces)
    }
    for (const { one, kind } of [...flow.inlets.map((one) => ({ one, kind: 'inlet' })), ...flow.outlets.map((one) => ({ one, kind: 'outlet' }))]) {
      for (const ref of one.faces) {
        const id = ref.slice(0, ref.indexOf('/'))
        if (carriedFaces[ref] === null) lost.push(lostWords(kind, one.name, ref, id, builds[id]!))
      }
    }
    if (lost.length > 0) return failed(step, lost[0]!, lost.slice(1).map((message) => ({ code: step, severity: 'error' as const, message })))

    step = 'step'
    const steps: Record<string, string> = {}
    for (const id of flow.items) {
      stop()
      progress(`Making the STEP of the ${flow.bodies[id]} of ${id}`)
      steps[id] = (await ctx.torno.step(project, id, { build: builds[id], parts: [flow.bodies[id]!], signal: waited() })).file
    }

    step = 'openings'
    stop()
    const where = await openingsFor(ctx.torno, project, several ? builds : builds[flow.items[0]!]!, flow, carriedFaces as Record<string, string>, signal)
    if ('failed' in where) return failed(step, where.failed)
    const fast = tooFast(where.openings)
    if (fast !== null) return failed('mach', fast)

    step = 'engine'
    stop()
    const threads = Math.max(1, availableParallelism() - 2)
    const run_s = runSeconds((Date.now() - started) / 1000)
    if (run_s < GRACE_S) return failed('timeout', `The STEP ${several ? 'files' : 'file'} took so long that there was no time left to solve. Build it again.`)
    const work_dir = await ctx.host.cache.dir(CASES)
    const job = join(out, 'job.json')
    const made = throughJobOf(flow, steps, where.openings, threads, run_s, work_dir, frames)
    await writeFile(job, `${JSON.stringify(made)}\n`)
    const solved = await ctx.engine.solve<ThroughResult>(job, out, ({ line, fraction }) => progress(line, fraction), signal)
    stop()
    if (solved.type !== 'through') throw new Error("The engine answered an outside result to a job of air through a part: it and tunel do not agree on the protocol.")
    const matrices = Object.fromEntries(made.items.map((one) => [one.id, one.matrix]))
    return await throughAnswer(capped(solved), out, builds, where.openings.map((one) => placeOf(one, matrices)), problems, frames)
  } catch (e) {
    return ended(e, signal, step)
  }
}

/** The words for the first inlet that gives a flow over faces so small that the air would pass Mach 0.3; null where none does. */
function tooFast(openings: JobOpening[]): string | null {
  for (const one of openings) {
    if (one.kind !== 'inlet' || one.flow_m3s === null) continue
    const area = one.faces.reduce((sum, face) => sum + face.area, 0)
    const speed = one.flow_m3s / (area * 1e-6)
    if (speed > MOST_SPEED_MS) {
      return `The inlet "${one.name}" takes ${figure(one.flow_m3s)} m3/s through ${figure(area)} mm2: air at about ${figure(speed)} m/s, past Mach 0.3 (${MOST_SPEED_MS} m/s). Give a smaller flow, or name larger faces.`
    }
  }
  return null
}

const rampOfThrough = (result: ThroughResult): Legend['ramp'] => rampOf(result)

function throughLegend(result: ThroughResult): Legend {
  const { min_pa, max_pa } = result.pressure
  // A duct with the same pressure all through still has a legend a window may draw.
  return { label: 'Pressure', unit: 'Pa', min: min_pa, max: max_pa > min_pa ? max_pa : min_pa + 1, ramp: rampOfThrough(result) }
}

/** How far to trust a through result, as notes to the build. */
function throughTrustOf(result: ThroughResult): BuildProblem[] {
  const settled = throughSettledWords(result)
  const warn = (code: string, message: string): BuildProblem => ({ code, severity: 'warning', message })
  return [
    ...(settled === null ? [] : [warn('settled', settled)]),
    ...[machWords(result)].flatMap((one) => (one === null ? [] : [warn('mach', one)])),
    ...[slowFlowWords(result.reynolds)].flatMap((one) => (one === null ? [] : [warn('slow-flow', one)])),
    ...backFlowWords(result).map((one) => warn('back-flow', one)),
    { code: 'trust', severity: 'info', message: meshWords(result) }
  ]
}

async function throughAnswer(
  result: ThroughResult,
  out: string,
  parts: Record<string, number>,
  places: ReturnType<typeof placeOf>[],
  problems: BuildProblem[],
  frames?: Record<string, Frame>
): Promise<BuildAnswer> {
  const files = { glb: join(out, 'flow.glb'), refs: join(out, 'flow.refs.json') }
  const legend = throughLegend(result)
  const hash = createHash('sha256').update(await readFile(files.glb)).update(await readFile(files.refs)).update(JSON.stringify(legend))
  const alternates = await alternatesOf(result, out)
  return {
    ok: true,
    verdict: throughVerdictOf(result),
    problems: [...problems, ...throughTrustOf(result)],
    scene: { ...files, version: hash.digest('hex').slice(0, 16), covers: true, legend },
    ...(alternates.length === 0 ? {} : { alternates }),
    data: dataThrough(result, parts, places, frames)
  }
}

interface Done {
  out: string
  parts: Record<string, number>
  frames: ReturnType<typeof framesOf>['frames']
  stand: Stand
  problems: BuildProblem[]
}

async function answerOf(result: Result, { out, parts, frames, stand, problems }: Done): Promise<BuildAnswer> {
  const files = { glb: join(out, 'flow.glb'), refs: join(out, 'flow.refs.json') }
  const legend = legendOf(result)
  const hash = createHash('sha256').update(await readFile(files.glb)).update(await readFile(files.refs)).update(JSON.stringify(legend))
  const alternates = await alternatesOf(result, out)
  return {
    ok: true,
    verdict: verdictOf(result),
    problems: [...problems, ...trustOf(result)],
    scene: { ...files, version: hash.digest('hex').slice(0, 16), covers: true, legend },
    ...(alternates.length === 0 ? {} : { alternates }),
    data: dataOf(result, parts, frames, stand)
  }
}

// ---- The kind. ----

function describeRef(ctx: TunelCtx, ref: Ref, item: ItemInfo, project: ProjectRef): Description | null {
  const rest = ref.startsWith(`${item.id}/`) ? ref.slice(item.id.length + 1) : ''
  if (!ITEM_ID.test(rest)) return null
  const good = buildsOf(ctx, project, item.id).good
  const solved = solvedOf(good) ?? throughOf(good)
  const built = solved?.parts[rest]
  if (!good || !solved || built === undefined) return null
  const parts = Object.entries(solved.parts)
  // The air of several parts is joined into one skin, named by the first.
  if ('type' in solved && parts.length > 1) {
    if (parts[0]![0] !== rest) return null
    const each = parts.map(([id, number]) => `${id} #${number}`)
    return { label: rest, line: `Pressure on the air of ${each.slice(0, -1).join(', ')} and ${each.at(-1)}, joined, as solved in ${item.id} #${good.number}` }
  }
  return { label: rest, line: `Pressure on ${rest} #${built}, as solved in ${item.id} #${good.number}` }
}

export function flowKind(ctx: TunelCtx): KindDef {
  const moved = moveWatch(ctx)
  return {
    kind: 'flow',
    name: 'Flow study',
    createInput: {
      items: z
        .array(z.string())
        .min(1)
        .max(MOST_ITEMS)
        .describe(`The torno parts to put in the air, the first of which the study stands on; for air through parts, 1 to ${MOST_PARTS} parts whose air bodies meet, named directly`),
      type: z
        .enum(['outside', 'through'])
        .optional()
        .describe("outside (the default): the air round the parts. through: the air through a body of each part, which is the air's own shape, joined as the parts stand")
    },
    create: (_item, { project, input }) => {
      const items = (input.items as string[]).map(String)
      if (new Set(items).size !== items.length) throw new Error('A part is named twice: name each once.')
      const through = input.type === 'through'
      if (through && items.length > MOST_PARTS) throw new Error(`A study through joins the air of at most ${MOST_PARTS} parts.`)
      for (const id of items) {
        const part = ctx.host.items.get(project, id)
        if (!part || part.toolkit !== 'torno' || part.kind !== 'part') throw new Error(`${id} is not a torno part.`)
      }
      if (!through) return { [FLOW_FILE]: template(items) }
      return { [FLOW_FILE]: throughTemplate(items, Object.fromEntries(items.map((id) => [id, ctx.torno.latest(project, id)?.build ?? null]))) }
    },
    sources: [FLOW_FILE],
    long: true,
    limitMinutes: 240,
    atOnce: 1,
    reads: async (item, { project }) => {
      const text = await flowText(item)
      // The host asks again after each change of the file: an open Study panel reads it again (`studyEdit.ts`).
      ctx.host.ui.send('flowChanged', { project: project.id, item: item.id })
      const { flow } = readFlow(text)
      const items = flow?.items ?? itemsNamed(text)
      if (items.length === 0) return { items: [] }
      // Air through one part does not care where the part stands: nothing watches a move, and a move asks for no build.
      // Of several, a part moved against another is another air.
      if (flow?.type === 'through' && items.length === 1) return { items, placedWith: items[0], onChange: flow.mesh === 'quick' ? 'build' : 'wait' }
      moved(project, item.id, items)
      // A move of an item is no build. A quick study is built again for one; a slower one says it is out of date.
      if (flow?.mesh === 'quick') askAgainIfMoved(ctx, project, item.id, items)
      return { items, placedWith: items[0], onChange: flow?.mesh === 'quick' ? 'build' : 'wait' }
    },
    build: (item, context) => build(ctx, item, context),
    // What a study draws is named by the items, in every build of it.
    lasting: (rest) => ITEM_ID.test(rest),
    describe: (ref, item, { project }) => describeRef(ctx, ref, item, project),
    diff: (_item, from, to) => flowDiff(from, to)
  }
}

/** Asks for the build of a quick study whose items stand elsewhere than where its newest good build had them. */
function askAgainIfMoved(ctx: TunelCtx, project: ProjectRef, id: string, items: string[]): void {
  try {
    const { status } = ctx.host.builds.state(project, id)
    // Nothing is asked of a build that is on its way, or that failed and waits for the agent.
    if (status !== 'ok') return
    const { good } = buildsOf(ctx, project, id)
    const solved = solvedOf(good)
    const through = solved ? null : throughOf(good)
    if (!solved && !through?.frames) return
    const { frames, missing } = framesOf(ctx, project, items)
    const apart = solved ? staleOf(solved, frames) : partsApart(through!.frames!, frames)
    if (missing.length === 0 && apart) ctx.host.builds.request(project, id, { note: MOVED_NOTE })
  } catch (e) {
    ctx.host.log(`tunel: ${said(e)}`)
  }
}

export function registerKind(ctx: TunelCtx): void {
  ctx.host.items.registerKind(flowKind(ctx))
}
