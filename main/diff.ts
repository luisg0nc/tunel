// What changed between two solves of a study, as the app's Compare and the agent's `compare` say it: a line for the speed
// first, then each force in all and in each item that differs, the items one has and the other has not, the conditions,
// and the meshes. And both sides' forces in `data`, for the panel's table. What was found is the build's record's, and
// `result.json` of its folder where that has more of it (a record keeps the forces of a few items only).

import type { BuildRecord } from '@molda/sdk'
import { resultIn, solvedOf, throughOf, throughResultIn, type KeptThrough } from './solved'
import type { Forces, MeshName, OpeningResult, Result, Settled } from './protocol'
import { aheadWords, figure, flowIn, groundWords, kmh, liftWords, SETTLED } from './words'

/** One of the two solves, as the panel is handed it in Compare (`ViewContext.compare.data`). */
export interface FlowSide {
  number: number
  settled: Settled
  mesh: MeshName
  forces: { total: Forces; items: Record<string, Forces> }
}

/** What `diff` answers in `data`. */
export interface FlowChanges {
  from: FlowSide
  to: FlowSide
}

/** One of two solves of air through a part, as the panel is handed it in Compare. */
export interface ThroughSide {
  number: number
  settled: Settled
  mesh: MeshName
  drop_pa: number
  /** The flow into the inlets, l/s. */
  flow_l_s: number
  /** `share` is an outlet's part of what leaves, 0 to 1; null for an inlet. */
  openings: Array<Pick<OpeningResult, 'name' | 'kind' | 'speed_ms' | 'pressure_pa' | 'total_pa'> & { flow_l_s: number; share: number | null }>
}

/** What `diff` answers in `data` for two solves of air through a part: `through` tells it from `FlowChanges`. */
export interface ThroughChanges {
  through: true
  from: ThroughSide
  to: ThroughSide
}

interface Side {
  record: BuildRecord
  out: string
}

interface Read {
  number: number
  result: Pick<Result, 'settled' | 'mesh' | 'wind' | 'ground' | 'reference' | 'forces'>
  stand: NonNullable<ReturnType<typeof solvedOf>>['stand']
  parts: Record<string, number>
}

async function read({ record, out }: Side): Promise<Read> {
  const { number, status } = record
  if (status !== 'ok') throw new Error(`#${number} failed, so it has no result to compare`)
  const solved = solvedOf(record)
  if (!solved) throw new Error(`what #${number} found cannot be read`)
  // The whole result when the folder has it: the record keeps fewer items of a large study.
  const result = (await resultIn(out)) ?? solved.result
  return { number, result, stand: solved.stand, parts: solved.parts }
}

/** The change from `from` to `to` as a person reads it: `(-4.8%)`, signed, to a tenth of a percent; nothing from a first that is 0. */
export function percent(from: number, to: number): string {
  if (from === 0) return ''
  const share = ((to - from) / Math.abs(from)) * 100
  return ` (${share < 0 ? '-' : '+'}${Math.abs(share).toFixed(1)}%)`
}

/** Whether two numbers are said alike: the words are what a person compares. */
const same = (a: number, b: number): boolean => figure(a) === figure(b)

/** `Drag 310 N to 295 N (-4.8%)`, or nothing for a force that is said the same. */
function drag(what: string, a: number, b: number): string | null {
  return same(a, b) ? null : `${what} ${figure(a)} N to ${figure(b)} N${percent(a, b)}`
}

function lift(a: number, b: number): string | null {
  if (same(a, b)) return null
  const [x, y] = [liftWords(a), liftWords(b)]
  const name = (word: 'lift' | 'downforce'): string => (word === 'lift' ? 'Lift' : 'Downforce')
  // A lift that became a downforce is told in words, with no share: its sign is the change.
  if (a !== 0 && b !== 0 && x.word !== y.word) return `${name(x.word)} ${figure(x.n)} N to ${y.word} ${figure(y.n)} N`
  // Else one word, the one of the side that has a force, and each figure along it.
  const word = a === 0 ? y.word : x.word
  const along = (n: number): number => (word === 'lift' ? n : -n)
  return `${name(word)} ${figure(along(a))} N to ${figure(along(b))} N${percent(along(a), along(b))}`
}

function side(a: number, b: number): string | null {
  return same(a, b) ? null : `Side ${figure(a)} N to ${figure(b)} N${percent(a, b)}`
}

/** What differs of two sets of forces, as `Drag 1 N to 2 N (+100.0%)`, one entry for each; the lower case is for a line of an item. */
const changes = (a: Forces, b: Forces): string[] =>
  [drag('Drag', a.drag_n, b.drag_n), lift(a.lift_n, b.lift_n), side(a.side_n, b.side_n), drag('Cd', a.cd, b.cd)].filter((one): one is string => one !== null)

interface ThroughRead {
  number: number
  result: KeptThrough
  parts: Record<string, number>
}

async function readThrough({ record, out }: Side): Promise<ThroughRead> {
  const { number, status } = record
  if (status !== 'ok') throw new Error(`#${number} failed, so it has no result to compare`)
  const solved = throughOf(record)
  if (!solved) throw new Error(`what #${number} found cannot be read`)
  return { number, result: (await throughResultIn(out)) ?? solved.result, parts: solved.parts }
}

/** `Pressure drop 54.5 Pa to 13.6 Pa (-75.0%)`: a number that is said the same gives none. */
function moved(what: string, a: number, b: number, unit: string): string | null {
  return same(a, b) ? null : `${what} ${figure(a)} ${unit} to ${figure(b)} ${unit}${percent(a, b)}`
}

/** What differs of one opening of both solves, as `flow 0.3 l/s to 0.2 l/s (-33.3%), static 0 Pa to 5 Pa`. */
function openingChanges(x: ThroughSide['openings'][number], y: ThroughSide['openings'][number]): string[] {
  const speed = x.kind === 'inlet' ? moved('speed', x.speed_ms, y.speed_ms, 'm/s') : null
  return [moved('flow', x.flow_l_s, y.flow_l_s, 'l/s'), speed, moved('static', x.pressure_pa, y.pressure_pa, 'Pa'), moved('total', x.total_pa, y.total_pa, 'Pa')].filter((one): one is string => one !== null)
}

const sideOf = ({ number, result }: ThroughRead): ThroughSide => ({
  number,
  settled: result.settled,
  mesh: result.mesh.name,
  drop_pa: result.drop_pa,
  flow_l_s: flowIn(result.openings) * 1000,
  openings: result.openings.map(({ name, kind, speed_ms, pressure_pa, total_pa, flow_m3s }) => ({ name, kind, speed_ms, pressure_pa, total_pa, flow_l_s: flow_m3s * 1000, share: kind === 'outlet' ? (result.split[name] ?? null) : null }))
})

/** The change from `from` to `to` of two studies of air through a part: the drop first, then the flow, each opening, the mesh and the parts. */
async function throughDiff(from: Side, to: Side): Promise<{ lines: string[]; data: ThroughChanges }> {
  const [a, b] = await Promise.all([readThrough(from), readThrough(to)])
  const [x, y] = [sideOf(a), sideOf(b)]
  const lines: string[] = []
  const say = (what: string, was: string, is: string): void => {
    if (was !== is) lines.push(`${what}: ${was} in #${a.number}, ${is} in #${b.number}.`)
  }
  for (const line of [moved('Pressure drop', x.drop_pa, y.drop_pa, 'Pa'), moved('Flow in', x.flow_l_s, y.flow_l_s, 'l/s')]) if (line) lines.push(`${line}.`)
  for (const name of new Set([...x.openings.map((one) => one.name), ...y.openings.map((one) => one.name)])) {
    const [p, q] = [x.openings.find((one) => one.name === name), y.openings.find((one) => one.name === name)]
    if (p && q) {
      if (p.kind !== q.kind) lines.push(`${name}: an ${p.kind} in #${a.number}, an ${q.kind} in #${b.number}.`)
      else if (openingChanges(p, q).length > 0) lines.push(`${name}: ${openingChanges(p, q).join(', ')}.`)
    } else {
      lines.push(`${name}: not in #${p ? b.number : a.number}.`)
    }
  }
  if (a.result.mesh.name !== b.result.mesh.name) {
    lines.push(`Mesh: ${a.result.mesh.name} in #${a.number}, ${b.result.mesh.name} in #${b.number}. These are different meshes: compare with care.`)
  }
  say('Settled', SETTLED[a.result.settled].toLowerCase(), SETTLED[b.result.settled].toLowerCase())
  const partWords = (one: ThroughRead, other: ThroughRead): string =>
    Object.entries(one.parts)
      .filter(([id, build]) => other.parts[id] !== build)
      .map(([id, build]) => `${id} #${build}`)
      .join(', ')
  const [pa, pb] = [partWords(a, b), partWords(b, a)]
  if (pa !== pb) lines.push(`Parts: ${pa || 'none'} in #${a.number}, ${pb || 'none'} in #${b.number}.`)
  if (lines.length === 0) lines.push(`Nothing the two solves say differs between #${a.number} and #${b.number}.`)
  return { lines, data: { through: true, from: x, to: y } }
}

export async function flowDiff(from: Side, to: Side): Promise<{ lines: string[]; data: FlowChanges | ThroughChanges }> {
  for (const { record } of [from, to]) if (record.status !== 'ok') throw new Error(`#${record.number} failed, so it has no result to compare`)
  const through = [from, to].map((one) => throughOf(one.record) !== null)
  if (through[0] && through[1]) return throughDiff(from, to)
  if (through[0] || through[1]) {
    const [a, b] = [from.record.number, to.record.number]
    throw new Error(`#${through[0] ? a : b} is a study of air through a part and #${through[0] ? b : a} is not: they cannot be compared`)
  }
  return outsideDiff(from, to)
}

async function outsideDiff(from: Side, to: Side): Promise<{ lines: string[]; data: FlowChanges }> {
  const [a, b] = await Promise.all([read(from), read(to)])
  const lines: string[] = []
  const say = (what: string, was: string, is: string): void => {
    if (was !== is) lines.push(`${what}: ${was} in #${a.number}, ${is} in #${b.number}.`)
  }
  // The speed first: it changes every number below it.
  say('Speed', `${figure(kmh(a.result.wind.speed_ms))} km/h`, `${figure(kmh(b.result.wind.speed_ms))} km/h`)
  const [fa, fb] = [a.result.forces, b.result.forces]
  for (const line of changes(fa.total, fb.total)) lines.push(`${line}.`)
  for (const id of new Set([...Object.keys(fa.items), ...Object.keys(fb.items)])) {
    const [x, y] = [fa.items[id], fb.items[id]]
    if (x && y) {
      const said = changes(x, y).map((line) => line.charAt(0).toLowerCase() + line.slice(1))
      if (said.length > 0) lines.push(`${id}: ${said.join(', ')}.`)
    } else {
      lines.push(`${id}: not in #${x ? b.number : a.number}.`)
    }
  }
  say('Ahead', aheadWords(a.stand), aheadWords(b.stand))
  say('Ground', groundWords(a.result.ground, a.stand), groundWords(b.result.ground, b.stand))
  say('Reference', `${figure(a.result.reference.area_mm2 / 1e6)} m2 of frontal area, ${figure(a.result.reference.length_mm)} mm long`, `${figure(b.result.reference.area_mm2 / 1e6)} m2 of frontal area, ${figure(b.result.reference.length_mm)} mm long`)
  if (a.result.mesh.name !== b.result.mesh.name) {
    lines.push(`Mesh: ${a.result.mesh.name} in #${a.number}, ${b.result.mesh.name} in #${b.number}. These are different meshes: compare with care.`)
  }
  say('Settled', SETTLED[a.result.settled].toLowerCase(), SETTLED[b.result.settled].toLowerCase())
  const partWords = (one: Read, other: Read): string =>
    Object.entries(one.parts)
      .filter(([id, build]) => other.parts[id] !== build)
      .map(([id, build]) => `${id} #${build}`)
      .join(', ')
  const [pa, pb] = [partWords(a, b), partWords(b, a)]
  if (pa !== pb) lines.push(`Parts: ${pa || 'none'} in #${a.number}, ${pb || 'none'} in #${b.number}.`)
  if (lines.length === 0) lines.push(`Nothing the two solves say differs between #${a.number} and #${b.number}.`)
  const keep = ({ number, result }: Read): FlowSide => ({ number, settled: result.settled, mesh: result.mesh.name, forces: result.forces })
  return { lines, data: { from: keep(a), to: keep(b) } }
}
