// `<study>/flow.json`, format 1: the one source of a flow study. Claude writes it and tunel alone reads it. It names the
// torno parts the air flows round, how fast and from where, and the ground. Reading it is pure: whatever is wrong is a
// problem that names the key. An error means nothing can be solved; a warning does not.

import type { BuildProblem, Ref, Vec3 } from '@molda/sdk'
import type { MeshName } from './protocol'
import { figure } from './words'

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
export const MOST_OPENINGS = 8
export const MOST_FACES = 32
const NAME_CHARS = 40
/** The most a pressure may be, Pa, either way: well past anything air in a duct does. */
const MOST_PRESSURE_PA = 1e6

export const MESHES = ['quick', 'normal', 'fine'] as const satisfies readonly MeshName[]

export const AIR = { density: 1.225, viscosity: 1.5e-5 }

export type Flow = OutsideFlow | ThroughFlow

export interface OutsideFlow {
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

/** An opening of a through study: an inlet or an outlet, the faces that are it, and the one number it gives (the rest null). */
export interface Opening {
  name: string
  faces: Ref[]
  /** An inlet's speed, m/s. */
  speed_ms: number | null
  /** The flow into the air at an inlet, or out of it at an outlet, m3/s. */
  flow_m3s: number | null
  /** A total pressure at an inlet, a static one at an outlet; gauge, Pa. */
  pressure_pa: number | null
}

/** Air through one body of one torno part, which is the air's own shape, from inlets to outlets. */
export interface ThroughFlow {
  type: 'through'
  /** Exactly one item. */
  items: string[]
  /** The body of the item that is the air. */
  body: string
  /** The build the face refs are of; null when the file says none. */
  of_build: number | null
  inlets: Opening[]
  outlets: Opening[]
  air: { density: number; viscosity: number }
  mesh: MeshName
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

function readItems(value: unknown, say: Say, most = MOST_ITEMS): string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > most) {
    say.error(most === 1 ? 'items must be a list of exactly one item id: a through study is of one item.' : `items must be a list of 1 to ${most} item ids.`)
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

function readWind(value: unknown, hasGround: boolean, say: Say): OutsideFlow['wind'] | null {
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

function readGround(value: unknown, say: Say): OutsideFlow['ground'] {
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

function readAir(value: unknown, say: Say): OutsideFlow['air'] {
  const air = objectAt(value, 'air', say)
  if (air === null) return { ...AIR }
  unknownKeys(air, ['density', 'viscosity'], 'air.', say)
  return {
    density: ranged(air, 'density', 'air.', [0.5, 2], AIR.density, say),
    viscosity: ranged(air, 'viscosity', 'air.', [1e-6, 1e-4], AIR.viscosity, say)
  }
}

function readReference(value: unknown, say: Say): OutsideFlow['reference'] {
  const reference = objectAt(value, 'reference', say)
  const none: OutsideFlow['reference'] = { area_mm2: null, length_mm: null }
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

const OUTSIDE_KEYS = ['wind', 'ground', 'reference']
const THROUGH_KEYS = ['body', 'of_build', 'inlets', 'outlets']
const COMMON_KEYS = ['format', 'type', 'items', 'air', 'mesh', 'note']

// A face ref: `<item>/<body>/F<n>` or `<item>/<body>/@<name>`, as torno spells one.
const FACE = /^([^\s/]+)\/([^\s/]+)\/(?:F\d{1,6}|@[A-Za-z_][A-Za-z0-9_.-]*)$/
const BODY = /^[^\s/]{1,100}$/

/** What the faces read so far say of the item and the body they are of. */
interface Faces {
  item: string | null
  body: string | null
  /** The one face of another body that has been told. */
  told: boolean
  /** Which set each face is in, to say a face is in two. */
  seen: Map<string, string>
}

const isLine = (value: unknown, most: number): value is string => typeof value === 'string' && value.length >= 1 && value.length <= most && !/[\p{C}\p{Zl}\p{Zp}]/u.test(value)

function readFaces(value: unknown, at: string, set: string, faces: Faces, say: Say): Ref[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MOST_FACES) {
    say.error(`${at} must be 1 to ${MOST_FACES} face refs.`)
    return []
  }
  // With no item said right there is nothing to hold a ref to, and that has its own error.
  if (faces.item === null) return []
  const read: Ref[] = []
  for (const ref of value) {
    const found = typeof ref === 'string' ? FACE.exec(ref) : null
    if (!found || found[1] !== faces.item) {
      say.error(`${at}: ${JSON.stringify(ref)} is no face of ${faces.item}, such as "${faces.item}/${faces.body ?? 'air'}/F1".`)
      continue
    }
    if (faces.body !== null && found[2] !== faces.body) {
      if (!faces.told) say.error(`${at}: ${ref as string} is not of ${faces.body}, the study's body.`)
      faces.told = true
      continue
    }
    const before = faces.seen.get(ref as string)
    if (before !== undefined) say.error(`${at}: ${ref as string} is ${before === set ? `listed twice in "${set}"` : `in "${before}" and in "${set}"`}: a face is in one opening only.`)
    else faces.seen.set(ref as string, set)
    read.push(ref as Ref)
  }
  return read
}

/** One of the numbers an opening may give: a number in the range, or nothing said. */
function given(value: Obj, key: 'speed_ms' | 'flow_m3s' | 'pressure_pa', at: string, say: Say): number | null | undefined {
  const number = value[key]
  if (number === undefined) return undefined
  const range: Record<typeof key, [number | null, number]> = { speed_ms: [0, MOST_SPEED_MS], flow_m3s: [0, 1e3], pressure_pa: [null, MOST_PRESSURE_PA] }
  const [least, most] = range[key]
  const ok = isNumber(number) && (least === null ? Math.abs(number) <= most : number > least && number <= most)
  if (ok) return number
  say.error(
    key === 'pressure_pa' ? `${at}.pressure_pa must be a number from -${most} to ${most} (Pa, gauge).` : key === 'speed_ms' ? `${at}.speed_ms must be a number over 0, at most ${most} m/s.` : `${at}.flow_m3s must be a number over 0 (m3/s).`
  )
  return null
}

function readOpenings(value: unknown, kind: 'inlets' | 'outlets', faces: Faces, names: Set<string>, say: Say): Opening[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > MOST_OPENINGS) {
    say.error(`${kind} must be a list of 1 to ${MOST_OPENINGS} ${kind}.`)
    return []
  }
  const inlet = kind === 'inlets'
  const numbers = inlet ? (['speed_ms', 'flow_m3s', 'pressure_pa'] as const) : (['pressure_pa', 'flow_m3s'] as const)
  return value.flatMap((one, i): Opening[] => {
    const at = `${kind}[${i}]`
    if (!isObject(one)) {
      say.error(`${at} must be an object with a name, faces and ${numbers.join(' or ')}.`)
      return []
    }
    unknownKeys(one, ['name', 'faces', ...(inlet ? ['speed_ms', 'flow_m3s', 'pressure_pa'] : ['pressure_pa', 'flow_m3s', 'speed_ms'])], `${at}.`, say)
    let name = ''
    if (!isLine(one.name, NAME_CHARS)) say.error(`${at}.name must be 1 to ${NAME_CHARS} characters on one line.`)
    else if (names.has(one.name)) say.error(`${at}.name: each opening has a name of its own, and "${one.name}" is taken.`)
    else name = one.name
    if (isLine(one.name, NAME_CHARS)) names.add(one.name)
    const read = readFaces(one.faces, `${at}.faces`, isLine(one.name, NAME_CHARS) ? one.name : at, faces, say)
    // An outlet has no speed: the key is said and then not read.
    const wrongSpeed = !inlet && one.speed_ms !== undefined
    const values = { speed_ms: wrongSpeed ? undefined : given(one, 'speed_ms', at, say), flow_m3s: given(one, 'flow_m3s', at, say), pressure_pa: given(one, 'pressure_pa', at, say) }
    const said = [...numbers.filter((key) => one[key] !== undefined), ...(wrongSpeed ? ['speed_ms'] : [])]
    // A number that is wrong has its own error: only a wrong count of them is said here.
    if (said.length !== 1 || wrongSpeed) say.error(`${at} must give exactly one of ${inlet ? 'speed_ms, flow_m3s or pressure_pa' : 'pressure_pa or flow_m3s'}.`)
    return [{ name, faces: read, speed_ms: values.speed_ms ?? null, flow_m3s: values.flow_m3s ?? null, pressure_pa: values.pressure_pa ?? null }]
  })
}

/**
 * The rules of the openings together: a pressure somewhere, and no inlet driven past Mach 0.3 by its pressure over the
 * lowest outlet pressure. The air an inlet takes by a speed or a flow is held where the faces' areas are known, at the build.
 */
function holdOpenings(inlets: Opening[], outlets: Opening[], density: number, say: Say): void {
  const all = [...inlets, ...outlets]
  // A list that is not read has its own error; what the rest says of the whole would only repeat it.
  if (inlets.length === 0 || outlets.length === 0) return
  if (!all.some((one) => one.pressure_pa !== null)) say.error('At least one opening must give a pressure.')
  const lowest = Math.min(...outlets.flatMap((one) => (one.pressure_pa === null ? [] : [one.pressure_pa])))
  if (!Number.isFinite(lowest)) return
  inlets.forEach((one, i) => {
    if (one.pressure_pa === null || one.pressure_pa <= lowest) return
    const speed = Math.sqrt((2 * (one.pressure_pa - lowest)) / density)
    if (speed > MOST_SPEED_MS) {
      say.error(`inlets[${i}].pressure_pa: ${figure(one.pressure_pa)} Pa over the lowest outlet pressure, ${figure(lowest)} Pa, drives the air at about ${figure(speed)} m/s, past Mach 0.3 (${MOST_SPEED_MS} m/s). Give a lower pressure.`)
    }
  })
}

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
  if (file.type !== undefined && file.type !== 'outside' && file.type !== 'through') return none(`${FLOW_FILE}: type must be "outside" or "through".`)
  const type = file.type === 'through' ? 'through' : 'outside'
  const [own, other] = type === 'outside' ? [OUTSIDE_KEYS, THROUGH_KEYS] : [THROUGH_KEYS, OUTSIDE_KEYS]
  unknownKeys(file, [...COMMON_KEYS, ...own, ...other], '', say)
  // A key of the other type is no unknown key: it is refused, saying whose it is.
  for (const key of other) if (file[key] !== undefined) say.error(`${key} belongs to a study of type "${type === 'outside' ? 'through' : 'outside'}"; this one is ${type}.`)

  const items = readItems(file.items, say, type === 'through' ? 1 : MOST_ITEMS)
  const air = readAir(file.air, say)
  let mesh: MeshName = 'quick'
  if (file.mesh !== undefined) {
    const named = MESHES.find((one) => one === file.mesh)
    if (named) mesh = named
    else say.error(`mesh must be one of ${MESHES.join(', ')}.`)
  }
  const { note } = file
  if (note !== undefined && (typeof note !== 'string' || note.length > NOTE_CHARS)) say.error(`note must be text of at most ${NOTE_CHARS} characters.`)
  const noted = typeof note === 'string' ? { note } : {}

  if (type === 'through') {
    const item = items.length === 1 ? items[0]! : null
    let body: string | null = null
    if (typeof file.body === 'string' && BODY.test(file.body)) body = file.body
    else say.error('body must be the name of a body of the item, the air\'s own shape, such as "air".')
    const { of_build } = file
    const built = of_build === undefined || of_build === null ? null : of_build
    if (built !== null && !(Number.isSafeInteger(built) && (built as number) >= 1)) say.error('of_build must be a whole number of at least 1.')
    const faces: Faces = { item, body, told: false, seen: new Map() }
    const names = new Set<string>()
    const inlets = readOpenings(file.inlets, 'inlets', faces, names, say)
    const outlets = readOpenings(file.outlets, 'outlets', faces, names, say)
    holdOpenings(inlets, outlets, air.density, say)
    if (built === null && item !== null) say.warning(`no of_build: tunel took the build of ${item} it first solves as the build these faces are of.`)
    if (failed) return { flow: null, problems }
    return { flow: { type: 'through', items, body: body!, of_build: built as number | null, inlets, outlets, air, mesh, ...noted }, problems }
  }

  const ground = readGround(file.ground, say)
  const wind = readWind(file.wind, ground !== null, say)
  const reference = readReference(file.reference, say)
  if (failed || wind === null) return { flow: null, problems }
  return { flow: { type: 'outside', items, wind, ground, air, mesh, reference, ...noted }, problems }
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

/**
 * A flow.json for a new through study of one part: the air's body is `air`, its faces numbered from 1 for the person or
 * Claude to put right by naming the real ones, and the build the faces are of is the part's newest, where there is one.
 */
export function throughTemplate(item: string, ofBuild: number | null): string {
  const file = {
    format: 1,
    type: 'through',
    items: [item],
    body: 'air',
    ...(ofBuild === null ? {} : { of_build: ofBuild }),
    inlets: [{ name: 'in', faces: [`${item}/air/F1`], speed_ms: 5 }],
    outlets: [{ name: 'out', faces: [`${item}/air/F2`], pressure_pa: 0 }],
    air: { ...AIR },
    mesh: 'quick',
    note: ''
  }
  return `${JSON.stringify(file, null, 2)}\n`
}
