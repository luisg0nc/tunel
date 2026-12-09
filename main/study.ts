// `<study>/flow.json`, format 1: the one source of a flow study. Claude writes it and tunel alone reads it. It names the
// torno parts the air flows round, how fast and from where, and the ground. Reading it is pure: whatever is wrong is a
// problem that names the key. An error means nothing can be solved; a warning does not.

import type { BuildProblem, Vec3 } from '@molda/sdk'
import type { MeshName } from './protocol'

export const FLOW_FILE = 'flow.json'
export const FLOW_MAX_BYTES = 65_536
export const MOST_ITEMS = 16
/** About Mach 0.3 in air: past it the flow is no longer taken as incompressible. */
export const MOST_SPEED_MS = 102
/** How far yaw and pitch may turn the air, in degrees. */
export const MOST_TURN_DEG = 45
/** How near to straight up or down `ahead` may be with a ground under the thing, in degrees. */
const NEAR_UP_DEG = 5
const NOTE_CHARS = 200

export const MESHES = ['quick', 'normal', 'fine'] as const satisfies readonly MeshName[]

export const AIR = { density: 1.225, viscosity: 1.5e-5 }

export interface Flow {
  type: 'outside'
  /** The torno parts in the air, the first of which the study stands on. */
  items: string[]
  /** `ahead` is the way the thing travels, a unit vector in the project's frame: the air comes from there. */
  wind: { speed_ms: number; ahead: Vec3; yaw_deg: number; pitch_deg: number }
  /** null for free air. `at` is `'lowest'` (the lowest point of the items) or a height in millimetres. */
  ground: { at: 'lowest' | number; moving: boolean } | null
  air: { density: number; viscosity: number }
  mesh: MeshName
  /** null: the engine measures the frontal area and takes the items' length along `ahead`. */
  reference: { area_mm2: number | null; length_mm: number | null }
  note?: string
}

// An item's id, as the app has it.
const ITEM_ID = /^[a-z][a-z0-9-]{0,39}$/
const AXES: Record<string, Vec3> = { '+x': [1, 0, 0], '-x': [-1, 0, 0], '+y': [0, 1, 0], '-y': [0, -1, 0], '+z': [0, 0, 1], '-z': [0, 0, -1] }

type Obj = Record<string, unknown>
const isObject = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value)
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const isVector = (value: unknown): value is Vec3 => Array.isArray(value) && value.length === 3 && value.every(isNumber)

/** A unit vector from an axis word or three numbers; null for a word that is none, a vector of no length or no vector. */
function unitOf(value: unknown): Vec3 | null {
  if (typeof value === 'string') return Object.hasOwn(AXES, value) ? ([...AXES[value]!] as Vec3) : null
  if (!isVector(value)) return null
  // By the largest first, so that no length is past what a number holds.
  const largest = Math.max(...value.map(Math.abs))
  if (largest === 0) return null
  const scaled = value.map((n) => n / largest)
  const length = Math.hypot(...scaled)
  return scaled.map((n) => n / length + 0) as Vec3
}

function parsed(text: string): { value: unknown } | { why: string } {
  try {
    return { value: JSON.parse(text.replace(/^﻿/, '')) }
  } catch (e) {
    return { why: e instanceof Error ? e.message : String(e) }
  }
}

/** The ids a flow.json names, whatever else is wrong with it: those that are ids, once each, the first 16. */
export function itemsNamed(text: string | null): string[] {
  if (text === null || Buffer.byteLength(text) > FLOW_MAX_BYTES) return []
  const read = parsed(text)
  const items = 'value' in read && isObject(read.value) ? read.value.items : undefined
  if (!Array.isArray(items)) return []
  return [...new Set(items.filter((id): id is string => typeof id === 'string' && ITEM_ID.test(id)))].slice(0, MOST_ITEMS)
}

interface Say {
  error(words: string): void
  warning(words: string): void
}

function unknownKeys(value: Obj, known: readonly string[], at: string, say: Say): void {
  for (const key of Object.keys(value)) if (!known.includes(key)) say.warning(`${at}${key} is not a key tunel knows.`)
}

/** An object under `key`, or the defaults of nothing said; an error and null for another shape. */
function objectAt(value: unknown, at: string, say: Say): Obj | null {
  if (value === undefined) return {}
  if (isObject(value)) return value
  say.error(`${at} must be an object.`)
  return null
}

function readItems(value: unknown, say: Say): string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > MOST_ITEMS) {
    say.error(`items must be a list of 1 to ${MOST_ITEMS} item ids.`)
    return []
  }
  const found: string[] = []
  for (const id of value) {
    if (typeof id !== 'string' || !ITEM_ID.test(id)) say.error(`items: ${JSON.stringify(id)} is no item id.`)
    else if (found.includes(id)) say.error(`items: ${id} is listed twice.`)
    else found.push(id)
  }
  return found
}

function readWind(value: unknown, hasGround: boolean, say: Say): Flow['wind'] | null {
  if (!isObject(value)) {
    say.error('wind must be an object with speed_ms and ahead.')
    return null
  }
  unknownKeys(value, ['speed_ms', 'ahead', 'yaw_deg', 'pitch_deg'], 'wind.', say)
  let whole = true
  const wrong = (words: string): void => {
    whole = false
    say.error(words)
  }
  const { speed_ms } = value
  if (!isNumber(speed_ms) || speed_ms <= 0 || speed_ms > MOST_SPEED_MS) wrong(`wind.speed_ms must be a number over 0, at most ${MOST_SPEED_MS} m/s.`)
  const ahead = unitOf(value.ahead)
  if (ahead === null) wrong('wind.ahead must be three numbers that are not all zero, or +x, -x, +y, -y, +z or -z.')
  else if (hasGround && Math.abs(ahead[2]) >= Math.cos((NEAR_UP_DEG * Math.PI) / 180)) wrong('The ground is flat under the thing: it cannot travel straight up.')
  const turns = { yaw_deg: 0, pitch_deg: 0 }
  for (const key of ['yaw_deg', 'pitch_deg'] as const) {
    const given = value[key]
    if (given === undefined) continue
    if (isNumber(given) && Math.abs(given) <= MOST_TURN_DEG) turns[key] = given
    else wrong(`wind.${key} must be a number from -${MOST_TURN_DEG} to ${MOST_TURN_DEG}.`)
  }
  return whole ? { speed_ms: speed_ms as number, ahead: ahead!, ...turns } : null
}

function readGround(value: unknown, say: Say): Flow['ground'] {
  if (value === undefined || value === null) return null
  const ground = objectAt(value, 'ground', say)
  if (ground === null) return null
  unknownKeys(ground, ['at', 'moving'], 'ground.', say)
  let at: 'lowest' | number = 'lowest'
  if (ground.at !== undefined) {
    if (ground.at === 'lowest' || isNumber(ground.at)) at = ground.at
    else say.error('ground.at must be "lowest" or a height in millimetres.')
  }
  let moving = true
  if (ground.moving !== undefined) {
    if (typeof ground.moving === 'boolean') moving = ground.moving
    else say.error('ground.moving must be true or false.')
  }
  return { at, moving }
}

/** A number of a range, or the default where the key is left out. */
function ranged(source: Obj, key: string, at: string, [least, most]: [number, number], fallback: number, say: Say): number {
  const given = source[key]
  if (given === undefined) return fallback
  if (isNumber(given) && given >= least && given <= most) return given
  say.error(`${at}${key} must be a number from ${least} to ${most}.`)
  return fallback
}

function readAir(value: unknown, say: Say): Flow['air'] {
  const air = objectAt(value, 'air', say)
  if (air === null) return { ...AIR }
  unknownKeys(air, ['density', 'viscosity'], 'air.', say)
  return {
    density: ranged(air, 'density', 'air.', [0.5, 2], AIR.density, say),
    viscosity: ranged(air, 'viscosity', 'air.', [1e-6, 1e-4], AIR.viscosity, say)
  }
}

function readReference(value: unknown, say: Say): Flow['reference'] {
  const reference = objectAt(value, 'reference', say)
  const none: Flow['reference'] = { area_mm2: null, length_mm: null }
  if (reference === null) return none
  unknownKeys(reference, ['area_mm2', 'length_mm'], 'reference.', say)
  for (const key of ['area_mm2', 'length_mm'] as const) {
    const given = reference[key]
    if (given === undefined || given === null) continue
    if (isNumber(given) && given > 0) none[key] = given
    else say.error(`reference.${key} must be null or a number over 0.`)
  }
  return none
}

const KEYS = ['format', 'type', 'items', 'wind', 'ground', 'air', 'mesh', 'reference', 'note']

/** What a flow.json says, and what is wrong with it. `text` is the file's, or null when there is none. */
export function readFlow(text: string | null): { flow: Flow | null; problems: BuildProblem[] } {
  const problems: BuildProblem[] = []
  let failed = false
  const say: Say = {
    error: (words) => {
      failed = true
      problems.push({ code: 'study', severity: 'error', message: `${FLOW_FILE}: ${words}` })
    },
    warning: (words) => void problems.push({ code: 'study', severity: 'warning', message: `${FLOW_FILE}: ${words}` })
  }
  const none = (message: string): { flow: null; problems: BuildProblem[] } => ({ flow: null, problems: [{ code: 'study', severity: 'error', message }] })

  if (text === null) return none(`${FLOW_FILE} is missing.`)
  if (Buffer.byteLength(text) > FLOW_MAX_BYTES) return none(`${FLOW_FILE} is over ${FLOW_MAX_BYTES / 1024} KiB, so it is not read.`)
  const read = parsed(text)
  if ('why' in read) return none(`${FLOW_FILE} is not JSON: ${read.why}`)
  const file = read.value
  if (!isObject(file)) return none(`${FLOW_FILE} must be a JSON object.`)
  // One of another format is not to be read by this one's rules.
  if (file.format !== 1) return none(`${FLOW_FILE}: format must be 1.`)
  if (file.type !== undefined && file.type !== 'outside') return none(`${FLOW_FILE}: Only outside flow is built in this version.`)
  unknownKeys(file, KEYS, '', say)

  const items = readItems(file.items, say)
  const ground = readGround(file.ground, say)
  const wind = readWind(file.wind, ground !== null, say)
  const air = readAir(file.air, say)
  let mesh: MeshName = 'quick'
  if (file.mesh !== undefined) {
    const named = MESHES.find((one) => one === file.mesh)
    if (named) mesh = named
    else say.error(`mesh must be one of ${MESHES.join(', ')}.`)
  }
  const reference = readReference(file.reference, say)
  const { note } = file
  if (note !== undefined && (typeof note !== 'string' || note.length > NOTE_CHARS)) say.error(`note must be text of at most ${NOTE_CHARS} characters.`)

  if (failed || wind === null) return { flow: null, problems }
  return {
    flow: { type: 'outside', items, wind, ground, air, mesh, reference, ...(typeof note === 'string' ? { note } : {}) },
    problems
  }
}

/** A flow.json for new items: the whole file, with a wind of 100 km/h from straight ahead along x and the quick mesh. */
export function template(items: string[]): string {
  const file = {
    format: 1,
    type: 'outside',
    items,
    wind: { speed_ms: 27.8, ahead: [1, 0, 0], yaw_deg: 0, pitch_deg: 0 },
    ground: { at: 'lowest', moving: true },
    air: { ...AIR },
    mesh: 'quick',
    reference: { area_mm2: null, length_mm: null },
    note: ''
  }
  return `${JSON.stringify(file, null, 2)}\n`
}
