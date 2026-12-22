// How a study's numbers are said, which its verdict, its panel, its tools and its prompt say alike.

import type { Vec3 } from '@molda/sdk'
import type { Stand } from './frames'
import type { Forces, MeetResult, OpeningResult, Result, Settled, ThroughResult } from './protocol'

/** Three significant figures, with no trailing zeros. */
export const figure = (n: number): string => String(Number(n.toPrecision(3)) + 0)

/** The words with a capital, as they start a sentence. */
export const sentence = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}`

/** Metres a second as a person says a speed on the road. */
export const kmh = (ms: number): number => ms * 3.6

export const SETTLED: Record<Settled, string> = { settled: 'Settled', nearly: 'Nearly settled', 'not settled': 'Not settled' }

const AXES = ['x', 'y', 'z']

/** A unit vector as a person reads it: `-z` along an axis, else its three numbers. */
export function wayWords(way: Vec3): string {
  const rounded = way.map((n) => Number(n.toFixed(3)) + 0)
  const along = rounded.findIndex((n) => Math.abs(n) === 1)
  return along >= 0 && rounded.every((n, i) => i === along || n === 0) ? `${rounded[along]! > 0 ? '+' : '-'}${AXES[along]!}` : `(${rounded.join(', ')})`
}

/** A number with its sign said, so that a force to one side and to the other are told apart. */
export const signed = (n: number): string => (Number(n.toPrecision(3)) === 0 ? '0' : `${n > 0 ? '+' : '-'}${figure(Math.abs(n))}`)

/** The way a side force is signed, which the panel and the tool both say: it is along `up x the air`, to the right of the way of travel. */
export const SIDE_WORDS = 'positive to the right of the way of travel'

/**
 * The way the thing travels, as the study says it and in the project's frame: its `ahead`, and its yaw and pitch said
 * beside it where there are any ("+x, yaw 10 degrees, pitch -3 degrees").
 */
export function aheadWords({ ahead, yaw_deg, pitch_deg }: Pick<Stand, 'ahead' | 'yaw_deg' | 'pitch_deg'>): string {
  const turns = [yaw_deg !== 0 ? `yaw ${figure(yaw_deg)} degrees` : '', pitch_deg !== 0 ? `pitch ${figure(pitch_deg)} degrees` : ''].filter(Boolean)
  return [wayWords(ahead), ...turns].join(', ')
}

/** The ground as the study set it, not as the engine saw it from the first item: where it is, and whether it moves. */
export function groundWords(ground: Result['ground'], { ground_at }: Pick<Stand, 'ground_at'>): string {
  if (ground === null) return 'none, free air'
  const where = ground_at === null ? 'under the lowest point of the parts' : `at ${figure(ground_at)} mm along up, in the project's frame`
  return `${where}, ${ground.moving ? 'moving with the air' : 'standing still'}`
}

/** The force along up, with the word for its way: a lift that is negative is a downforce. */
export const liftWords = (lift_n: number): { word: 'lift' | 'downforce'; n: number } => (lift_n < 0 ? { word: 'downforce', n: -lift_n } : { word: 'lift', n: lift_n })

/** What the numbers of a result are held to say of how far to trust them. */
export const FOR_COMPARING = 'Good for comparing, not for a final number.'

/** The air's top speed of a result: a through result says it at its top level, an outside one of slice 2 in `air`. */
export interface MachSource {
  speed_max_ms?: number
  air?: { speed_max_ms?: number }
}

/** About Mach 0.3 in air: past it the solve, which takes the air as incompressible, is no longer to be trusted. */
export const MACH_LIMIT_MS = 102.9
export const MACH_WORDS = 'Air past Mach 0.3 somewhere: solved as incompressible, do not trust the numbers.'

/** What a solve whose air went past Mach 0.3 anywhere says of its numbers; null for one that stayed under, or that has no air to look at. */
export function machWords(result: MachSource): string | null {
  const top = result.speed_max_ms ?? result.air?.speed_max_ms
  return typeof top === 'number' && top > MACH_LIMIT_MS ? MACH_WORDS : null
}

/** The result with a settled solve said to be nearly settled where the air went past Mach 0.3: no better is known of it. */
export function capped<R extends MachSource & { settled: Settled }>(result: R): R {
  return result.settled === 'settled' && machWords(result) !== null ? { ...result, settled: 'nearly' } : result
}

type Trusted = Pick<Result, 'settled' | 'residuals' | 'drag_moved' | 'mesh'> & MachSource
type MeshTrusted = Pick<Result, 'residuals' | 'mesh'>

const worstOf = (result: Pick<Result, 'residuals'>): number => Math.max(...Object.values(result.residuals))

/** What a solve that did not settle says of its forces; null for one that did. */
export function settledWords(result: Trusted): string | null {
  if (result.settled === 'settled') return null
  return `${SETTLED[result.settled]}: the drag still moved by ${figure(result.drag_moved * 100)} percent over the last fifth of the run, and the worst residual was ${figure(worstOf(result))}. Do not take the forces as final.`
}

/** How much of the skin has wall layers, and the y+ there; where none were made, that none were. */
export function wallWords({ layers_share, yplus }: Trusted['mesh']): string {
  if (layers_share === null) return 'no wall layers were made'
  const wall = `wall layers on ${figure(layers_share * 100)} percent of the skin`
  return yplus === null ? wall : `${wall}, y+ from ${figure(yplus.min)} to ${figure(yplus.max)}`
}

/** What the mesh was, and how close the solve came. */
export function meshWords({ mesh, residuals }: MeshTrusted): string {
  return `Mesh ${mesh.name}: ${mesh.cells} cells, ${wallWords(mesh)}, worst residual ${figure(worstOf({ residuals }))}.`
}

/** All of how far to trust a result, in the order a person needs it. */
export const trustWords = (result: Trusted): string[] => [settledWords(result), machWords(result), meshWords(result), ...(result.mesh.name === 'quick' ? [FOR_COMPARING] : [])].filter((one): one is string => one !== null)

/** "Settled: drag 5.2 N, downforce 88 N at 100 km/h (quick). Good for comparing, not for a final number." */
export function verdictOf(result: Pick<Result, 'settled' | 'wind' | 'mesh'> & { forces: { total: Pick<Forces, 'drag_n' | 'lift_n'> } }): string {
  const { total } = result.forces
  const { word, n } = liftWords(total.lift_n)
  const words = `${SETTLED[result.settled]}: drag ${figure(total.drag_n)} N, ${word} ${figure(n)} N at ${figure(kmh(result.wind.speed_ms))} km/h (${result.mesh.name}).`
  return result.mesh.name === 'quick' ? `${words} ${FOR_COMPARING}` : words
}

// ---- Air through a part. ----

/** Under this Reynolds number at the inlet the flow is slow for the model that solves it. */
export const SLOW_REYNOLDS = 4000

/** How much of an opening may have air going the other way before it is said (a share of its area). */
export const BACK_SHARE = 0.05

/** What flows into the air, m3/s: the inlets' flows added. */
export const flowIn = (openings: Array<Pick<OpeningResult, 'kind' | 'flow_m3s'>>): number => openings.filter((one) => one.kind === 'inlet').reduce((sum, one) => sum + one.flow_m3s, 0)

/** "Settled: 58.7 Pa lost at 11.8 l/s (quick). Good for comparing, not for a final number." */
export function throughVerdictOf(result: Pick<ThroughResult, 'settled' | 'drop_pa' | 'openings' | 'mesh'>): string {
  const words = `${SETTLED[result.settled]}: ${figure(result.drop_pa)} Pa lost at ${figure(flowIn(result.openings) * 1000)} l/s (${result.mesh.name}).`
  return result.mesh.name === 'quick' ? `${words} ${FOR_COMPARING}` : words
}

/** What a through solve that did not settle says of its drop; null for one that did. */
export function throughSettledWords(result: Pick<ThroughResult, 'settled' | 'residuals' | 'drop_moved'>): string | null {
  if (result.settled === 'settled') return null
  return `${SETTLED[result.settled]}: the pressure drop still moved by ${figure(result.drop_moved * 100)} percent over the last fifth of the run, and the worst residual was ${figure(worstOf(result))}. Do not take the drop as final.`
}

/** Why the drop may be too much at a slow flow; null from a Reynolds number of 4000. */
export const slowFlowWords = (reynolds: number): string | null => (reynolds < SLOW_REYNOLDS ? 'Slow flow: solved as turbulent, the drop may be overstated.' : null)

/** One line for each opening where air went the other way over more than 5 percent of its area. */
export const backFlowWords = ({ openings }: Pick<ThroughResult, 'openings'>): string[] =>
  openings.filter((one) => one.back_share > BACK_SHARE).map((one) => `Air went the wrong way over ${figure(one.back_share * 100)} percent of ${one.kind} "${one.name}".`)

/** All of how far to trust a through result, in the order a person needs it. */
export const throughTrustWords = (result: Pick<ThroughResult, 'settled' | 'residuals' | 'drop_moved' | 'mesh' | 'reynolds' | 'openings' | 'speed_max_ms'>): string[] =>
  [throughSettledWords(result), machWords(result), slowFlowWords(result.reynolds), ...backFlowWords(result), meshWords(result), ...(result.mesh.name === 'quick' ? [FOR_COMPARING] : [])].filter((one): one is string => one !== null)

/** "in (inlet): 0.6 l/s at 6 m/s, static 37.9 Pa, total 60 Pa, 50 percent of what leaves, air back over 2 percent of it": one opening. */
export function openingWords(one: OpeningResult, split: Record<string, number>): string {
  const share = one.kind === 'outlet' && Object.hasOwn(split, one.name) ? `, ${figure(split[one.name]! * 100)} percent of what leaves` : ''
  return `${one.name} (${one.kind}): ${figure(one.flow_m3s * 1000)} l/s at ${figure(one.speed_ms)} m/s, static ${figure(one.pressure_pa)} Pa, total ${figure(one.total_pa)} Pa${share}, air back over ${figure(one.back_share * 100)} percent of it`
}

/** "Where manifold meets pipe: 0.6 l/s from manifold into pipe, static 30 Pa, total 35 Pa, over 100 mm2." */
export function meetWords(meet: MeetResult): string {
  const way = meet.flow_m3s < 0 ? `from ${meet.b} into ${meet.a}` : `from ${meet.a} into ${meet.b}`
  return `Where ${meet.a} meets ${meet.b}: ${figure(Math.abs(meet.flow_m3s) * 1000)} l/s ${way}, static ${figure(meet.pressure_pa)} Pa, total ${figure(meet.total_pa)} Pa, over ${figure(meet.area_mm2)} mm2.`
}

/** What crossed where parts meet, for a line of the prompt: "; where manifold meets pipe 0.6 l/s, total 35 Pa", or nothing. */
export const meetsWords = ({ meets }: Pick<ThroughResult, 'meets'>): string =>
  (meets ?? []).map((one) => `; where ${one.a} meets ${one.b} ${figure(one.flow_m3s * 1000)} l/s, total ${figure(one.total_pa)} Pa`).join('')

/** How many of each, as "1 inlet, 2 outlets". */
export function countWords(openings: Array<Pick<OpeningResult, 'kind'>>): string {
  const count = (kind: string, one: string): string => {
    const n = openings.filter((opening) => opening.kind === kind).length
    return `${n} ${one}${n === 1 ? '' : 's'}`
  }
  return `${count('inlet', 'inlet')}, ${count('outlet', 'outlet')}`
}
