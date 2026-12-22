// The requirements of the brief that tunel checks, each of a flow study: that its drag stays under a figure, that it keeps
// at least a downforce or a lift, and that its drag coefficient stays under one. Each reads the forces of the study's
// newest good build, on all its items or on one it is told of, and says nothing of a number that is not one to trust: a
// study whose items stand elsewhere than when it was solved, or that did not settle, is `unchecked`, with why, and never
// passing or failing. A result that nearly settled is checked, and says so.

import type { CheckBuild, CheckResult, ItemInfo, ProjectRef } from '@molda/sdk'
import { z, type ZodRawShape } from 'zod'
import type { TunelCtx } from './context'
import type { Forces, Result } from './protocol'
import { outOfDate, outOfDateThrough, resultIn, type KeptThrough, type Solved, solvedOf, throughOf, throughResultIn } from './solved'
import { figure, flowIn, type MachSource, machWords, settledWords, slowFlowWords, throughSettledWords } from './words'

/**
 * Three figures, never rounded down: what is over a limit must not read as equal to it. The 1e-9 keeps a number that is
 * already of three figures where it is.
 */
export function atMost(n: number): string {
  if (!(n > 0)) return figure(n)
  const step = 10 ** (Math.floor(Math.log10(n)) - 2)
  return figure(Math.ceil(n / step - 1e-9) * step)
}

/** Three figures, never rounded up: what is under a limit must not read as equal to it. A negative one goes further from 0. */
export function atLeast(n: number): string {
  if (n === 0 || !Number.isFinite(n)) return figure(n)
  const step = 10 ** (Math.floor(Math.log10(Math.abs(n))) - 2)
  return figure(Math.floor(n / step + 1e-9) * step)
}

type Answer = { passing: boolean; words: string; value: number }

const unchecked = (words: string): CheckResult => ({ state: 'unchecked', words })

interface Check<S extends ZodRawShape> {
  id: string
  name: string
  description: string
  input: S
  /** What is asked of one set of forces: a thing's, or all of them. `of` says "of wing" or nothing. */
  of(forces: Forces, params: z.infer<z.ZodObject<S>>, of: string): Answer
}

const ITEM = z.string().optional().describe("One item of the study, whose forces are read: without it, the total on all of them")

/** What is read, and said, of a study whose newest good build is `build`. */
async function answer(ctx: TunelCtx, item: ItemInfo, project: ProjectRef, build: CheckBuild, wanted: string | undefined, of: (forces: Forces, thing: string) => Answer): Promise<CheckResult> {
  const name = `${item.id} #${build.number}`
  const record = ctx.host.builds.latest(project, item.id, 1000).find((one) => one.number === build.number)
  if (!record || record.status !== 'ok') return unchecked('No good build yet.')
  const solved: Solved | null = solvedOf(record)
  if (!solved && throughOf(record)) return unchecked(`${item.id} is a study of air through a part: it has no drag, lift or coefficient to check.`)
  // The whole result when the folder has it: the record keeps fewer items of a large study.
  const result: (Pick<Result, 'forces' | 'settled' | 'drag_moved' | 'residuals' | 'mesh'> & MachSource) | null = (await resultIn(build.out)) ?? solved?.result ?? null
  if (!solved || !result) return unchecked(`What ${name} solved cannot be read.`)
  const behind = outOfDate(ctx, project, item.id, solved)
  if (behind !== null) return unchecked(`Out of date: ${behind}.`)
  const mach = machWords(result)
  if (mach !== null) return unchecked(mach)
  const trust = settledWords(result)
  if (result.settled === 'not settled' && trust !== null) return unchecked(trust)
  const forces = wanted === undefined ? result.forces.total : result.forces.items[wanted]
  if (!forces) return unchecked(`${wanted} is not an item of ${item.id}: it has ${Object.keys(solved.parts).join(', ')}.`)
  const { passing, words, value } = of(forces, wanted === undefined ? '' : ` of ${wanted}`)
  return { state: passing ? 'passing' : 'failing', words: `${words}${result.settled === 'nearly' ? ' (nearly settled)' : ''}.`, value }
}

function register<S extends ZodRawShape>(ctx: TunelCtx, { id, name, description, input, of }: Check<S>): void {
  ctx.host.brief.registerCheck({
    id,
    kind: 'flow',
    name,
    description,
    input,
    run: (item, params, { project, build }) => answer(ctx, item, project, build, (params as { item?: string }).item, (forces, thing) => of(forces, params, thing))
  })
}

/** "Drag 310 N, under 350 N": the largest a thing may be, against what it is. */
function under(label: string, value: number, limit: number, unit: string, say = atMost): Answer {
  const passing = value <= limit
  return { passing, value, words: `${label} ${say(value)}${unit}, ${passing ? 'under' : 'over'} ${figure(limit)}${unit}` }
}

/** "Lift 25 N, at least 20 N": the least a thing may be, against what it is. */
function over(label: string, value: number, limit: number, unit: string): Answer {
  const passing = value >= limit
  return { passing, value, words: `${label} ${atLeast(value)}${unit}, ${passing ? 'at least' : 'under'} ${figure(limit)}${unit}` }
}

export function registerChecks(ctx: TunelCtx): void {
  register(ctx, {
    id: 'drag-under',
    name: 'Drag under',
    description: "Passes when the study's drag, along the air, is at most `n`, in newtons: of all its items, or of `item` alone. A drag of exactly `n` passes.",
    input: { n: z.number().positive(), item: ITEM },
    of: ({ drag_n }, { n }, thing) => under(`Drag${thing}`, drag_n, n, ' N')
  })
  register(ctx, {
    id: 'downforce-at-least',
    name: 'Downforce at least',
    description: "Passes when the study's downforce, the force along down, is at least `n`, in newtons: of all its items, or of `item` alone. A lift is a negative downforce. A downforce of exactly `n` passes.",
    input: { n: z.number().positive(), item: ITEM },
    of: ({ lift_n }, { n }, thing) => over(`Downforce${thing}`, -lift_n + 0, n, ' N')
  })
  register(ctx, {
    id: 'lift-at-least',
    name: 'Lift at least',
    description: "Passes when the study's lift, the force along up, is at least `n`, in newtons: of all its items, or of `item` alone. A downforce is a negative lift. A lift of exactly `n` passes.",
    input: { n: z.number().positive(), item: ITEM },
    of: ({ lift_n }, { n }, thing) => over(`Lift${thing}`, lift_n, n, ' N')
  })
  register(ctx, {
    id: 'cd-under',
    name: 'Drag coefficient under',
    description: "Passes when the study's drag coefficient, by the area the study used, is at most `cd`: of all its items, or of `item` alone. A coefficient of exactly `cd` passes.",
    input: { cd: z.number().positive(), item: ITEM },
    of: ({ cd }, { cd: limit }, thing) => under(`Cd${thing}`, cd, limit, '')
  })
  registerThroughChecks(ctx)
}

type ThroughAnswer = Answer & { slow?: boolean }

/** What is read, and said, of a study of air through a part whose newest good build is `build`. */
async function throughAnswer(ctx: TunelCtx, item: ItemInfo, project: ProjectRef, build: CheckBuild, of: (result: KeptThrough) => CheckResult | ThroughAnswer): Promise<CheckResult> {
  const record = ctx.host.builds.latest(project, item.id, 1000).find((one) => one.number === build.number)
  if (!record || record.status !== 'ok') return unchecked('No good build yet.')
  const kept = throughOf(record)
  if (!kept && solvedOf(record)) return unchecked(`${item.id} is a study of a thing in the wind: it has no pressure drop or openings to check.`)
  // The whole result when the folder has it: the record keeps what a check needs, but the folder has all.
  const result = (await throughResultIn(build.out)) ?? kept?.result ?? null
  if (!result) return unchecked(`What ${item.id} #${build.number} solved cannot be read.`)
  const behind = outOfDateThrough(ctx, project, item.id, kept)
  if (behind !== null) return unchecked(`Out of date: ${behind}.`)
  const mach = machWords(result)
  if (mach !== null) return unchecked(mach)
  if (result.settled === 'not settled') return unchecked(throughSettledWords(result) ?? 'It did not settle.')
  const said = of(result)
  if ('state' in said) return said
  const notes = [...(result.settled === 'nearly' ? ['nearly settled'] : []), ...(said.slow && slowFlowWords(result.reynolds) !== null ? ['slow flow: may be overstated'] : [])]
  return { state: said.passing ? 'passing' : 'failing', words: `${said.words}${notes.length > 0 ? ` (${notes.join(', ')})` : ''}.`, value: said.value }
}

function registerThrough<S extends ZodRawShape>(ctx: TunelCtx, def: { id: string; name: string; description: string; input: S; of(result: KeptThrough, params: z.infer<z.ZodObject<S>>, item: ItemInfo): CheckResult | ThroughAnswer }): void {
  ctx.host.brief.registerCheck({
    id: def.id,
    kind: 'flow',
    name: def.name,
    description: def.description,
    input: def.input,
    run: (item, params, { project, build }) => throughAnswer(ctx, item, project, build, (result) => def.of(result, params as z.infer<z.ZodObject<S>>, item))
  })
}

export function registerThroughChecks(ctx: TunelCtx): void {
  registerThrough(ctx, {
    id: 'pressure-drop-under',
    name: 'Pressure drop under',
    description: "Passes when the pressure the air loses through the part, from its inlets to its outlets, is at most `pa`, in pascals. A drop of exactly `pa` passes.",
    input: { pa: z.number().positive() },
    of: ({ drop_pa }, { pa }) => ({ ...under('Pressure drop', drop_pa, pa, ' Pa'), slow: true })
  })
  registerThrough(ctx, {
    id: 'flow-at-least',
    name: 'Flow at least',
    description: "Passes when the flow through the outlet named `outlet` is at least `l_s`, in litres a second; with no `outlet`, when the flow into all the inlets is. A flow of exactly `l_s` passes.",
    input: { l_s: z.number().positive(), outlet: z.string().max(40).optional().describe('The name of one outlet of the study: without it, the flow in at the inlets') },
    of: ({ openings }, { l_s, outlet }, item) => {
      if (outlet === undefined) return over('Flow in', flowIn(openings) * 1000, l_s, ' l/s')
      const found = openings.find((one) => one.kind === 'outlet' && one.name === outlet)
      if (!found) return unchecked(`${outlet} is not an outlet of ${item.id}: it has ${openings.filter((one) => one.kind === 'outlet').map((one) => one.name).join(', ')}.`)
      return over(`Flow at outlet ${outlet}`, found.flow_m3s * 1000, l_s, ' l/s')
    }
  })
}
