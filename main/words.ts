// How a study's numbers are said, which its verdict, its panel, its tools and its prompt say alike.

import type { Vec3 } from '@molda/sdk'
import type { Forces, Result, Settled } from './protocol'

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

/** The force along up, with the word for its way: a lift that is negative is a downforce. */
export const liftWords = (lift_n: number): { word: 'lift' | 'downforce'; n: number } => (lift_n < 0 ? { word: 'downforce', n: -lift_n } : { word: 'lift', n: lift_n })

/** What the numbers of a result are held to say of how far to trust them. */
export const FOR_COMPARING = 'Good for comparing, not for a final number.'

type Trusted = Pick<Result, 'settled' | 'residuals' | 'drag_moved' | 'mesh'>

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
export function meshWords({ mesh, residuals }: Trusted): string {
  return `Mesh ${mesh.name}: ${mesh.cells} cells, ${wallWords(mesh)}, worst residual ${figure(worstOf({ residuals }))}.`
}

/** All of how far to trust a result, in the order a person needs it. */
export const trustWords = (result: Trusted): string[] => [settledWords(result), meshWords(result), ...(result.mesh.name === 'quick' ? [FOR_COMPARING] : [])].filter((one): one is string => one !== null)

/** "Settled: drag 5.2 N, downforce 88 N at 100 km/h (quick). Good for comparing, not for a final number." */
export function verdictOf(result: Pick<Result, 'settled' | 'wind' | 'mesh'> & { forces: { total: Pick<Forces, 'drag_n' | 'lift_n'> } }): string {
  const { total } = result.forces
  const { word, n } = liftWords(total.lift_n)
  const words = `${SETTLED[result.settled]}: drag ${figure(total.drag_n)} N, ${word} ${figure(n)} N at ${figure(kmh(result.wind.speed_ms))} km/h (${result.mesh.name}).`
  return result.mesh.name === 'quick' ? `${words} ${FOR_COMPARING}` : words
}
