// What the Study panel lets the person change in a study's flow.json without asking Claude: the scalars that need no
// geometry (the wind's speed, its yaw and pitch, the ground, the mesh and the air; the value of each opening of air
// through parts), each as the file has it now. Which parts, which faces, the builds the faces are of, the way ahead, the
// reference and the note stay the file's and Claude's: the panel says some of them as facts. A change is made with
// `editJson`, so the rest of the file stays as it was written, and held to `readFlow`, the check every build reads a
// study with. Pure, with no Node in it: the window and the main side use it alike.

import { editJson, type JsonChange, type JsonPath } from './jsonEdit'
import { AIR, FLOW_FILE, MESHES, readFlow } from './study'
import { figure, kmh, wayWords } from './words'

export interface Choice {
  value: string
  label: string
  /** What it is for, in a line. */
  line?: string
}

export interface Control {
  /** The control's own name, which the panel stages a value under and the main side is sent. */
  id: string
  label: string
  /** The unit after a number's field; '' for a choice. */
  unit: string
  /** How the file's check names the key: an error that begins with it is said beside the field. */
  key: string
  kind: 'number' | 'choice'
  /** A choice's options; none for a number. */
  choices: Choice[]
  /** As the file has it now, or as tunel reads it where the file leaves it out: a number's text, a choice's value. */
  value: string
  /** Folded under "More". */
  more: boolean
  /** How the line of what will change names it. */
  said: string
}

export interface StudyForm {
  type: 'outside' | 'through'
  controls: Control[]
  /** What the panel says and offers no control for, as name and value. */
  facts: Array<[string, string]>
}

/** What the person has staged: a value for each control they changed, by its id, as they typed or chose it. */
export type Staged = Record<string, string>

type Obj = Record<string, unknown>
const isObject = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value)
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

const BOM = '﻿'
const PREFIX = `${FLOW_FILE}: `

/** How long a build takes on each mesh: the manual's table, "What a mesh costs". */
const MESH_TIME: Record<(typeof MESHES)[number], (type: StudyForm['type']) => string> = {
  quick: (type) => (type === 'through' ? 'about 2 to 4 minutes' : 'about 4 minutes'),
  normal: () => 'about half an hour, an estimate',
  fine: () => 'hours, an estimate'
}
const MESH_FOR: Record<(typeof MESHES)[number], string> = {
  quick: 'For comparing one design with another.',
  normal: 'For the number to use.',
  fine: 'For a number you rely on.'
}
const sentence = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}.`

const GROUND: Choice[] = [
  { value: 'none', label: 'None, free air' },
  { value: 'still', label: 'Still' },
  { value: 'moving', label: 'Moving with the air', line: 'The road moves with the air, as under a car.' }
]
/** What the check says of a ground under a thing that travels straight up, which only the ground's choice can mend here. */
const GROUND_WORDS = 'The ground is flat under the thing'

/** Where each control's value is in the file, and how a staged value of it becomes the file's changes. */
const PATHS: Record<string, JsonPath> = {
  speed: ['wind', 'speed_ms'],
  yaw: ['wind', 'yaw_deg'],
  pitch: ['wind', 'pitch_deg'],
  density: ['air', 'density'],
  viscosity: ['air', 'viscosity'],
  mesh: ['mesh']
}

/** A number as a person types one: a decimal point or comma, an exponent; null for anything else. */
export function numberOf(raw: string): number | null {
  const trimmed = raw.trim()
  const plain = /^[-+]?\d+,\d+$/.test(trimmed) ? trimmed.replace(',', '.') : trimmed
  if (!/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(plain)) return null
  const n = Number(plain)
  return Number.isFinite(n) ? n : null
}

/** A value of the file as a field shows it: what tunel takes where it is left out, and nothing where it takes none. */
const shown = (value: unknown, fallback: number | null): string =>
  value === undefined ? (fallback === null ? '' : String(fallback)) : isNumber(value) ? String(value) : JSON.stringify(value)

const number = (id: string, label: string, unit: string, key: string, value: unknown, fallback: number | null, more: boolean, said: string): Control => ({
  id,
  label,
  unit,
  key,
  kind: 'number',
  choices: [],
  value: shown(value, fallback),
  more,
  said
})

function meshControl(file: Obj, type: StudyForm['type']): Control {
  const value = file.mesh === undefined ? 'quick' : typeof file.mesh === 'string' ? file.mesh : JSON.stringify(file.mesh)
  const choices = MESHES.map((mesh) => ({ value: mesh, label: mesh, line: `${MESH_FOR[mesh]} ${sentence(MESH_TIME[mesh](type))}` }))
  return { id: 'mesh', label: 'Mesh', unit: '', key: 'mesh', kind: 'choice', choices, value, more: false, said: 'mesh' }
}

function airControls(file: Obj): Control[] {
  const air = isObject(file.air) ? file.air : {}
  return [
    number('density', 'Air density', 'kg/m3', 'air.density', air.density, AIR.density, true, 'air density'),
    number('viscosity', 'Air viscosity', 'm2/s', 'air.viscosity', air.viscosity, AIR.viscosity, true, 'air viscosity')
  ]
}

const groundOf = (ground: unknown): string => (isObject(ground) ? (ground.moving === false ? 'still' : 'moving') : 'none')

function outside(file: Obj): StudyForm {
  const wind = isObject(file.wind) ? file.wind : {}
  const ground: Control = { id: 'ground', label: 'Ground', unit: '', key: 'ground', kind: 'choice', choices: GROUND, value: groundOf(file.ground), more: false, said: 'ground' }
  const controls = [
    number('speed', 'Wind speed', 'm/s', 'wind.speed_ms', wind.speed_ms, null, false, 'wind'),
    meshControl(file, 'outside'),
    ground,
    number('yaw', 'Yaw', 'degrees', 'wind.yaw_deg', wind.yaw_deg, 0, true, 'yaw'),
    number('pitch', 'Pitch', 'degrees', 'wind.pitch_deg', wind.pitch_deg, 0, true, 'pitch'),
    ...airControls(file)
  ]
  const facts: StudyForm['facts'] = [['Air', 'round the parts'], ...partsFact(file), ['Ahead', aheadOf(wind.ahead)]]
  if (isObject(file.ground)) facts.push(['Ground at', isNumber(file.ground.at) ? `${figure(file.ground.at)} mm` : 'the lowest point of the parts'])
  facts.push(['Reference', referenceOf(file.reference)])
  return { type: 'outside', controls, facts }
}

function partsFact(file: Obj): StudyForm['facts'] {
  const items = Array.isArray(file.items) ? file.items.filter((one): one is string => typeof one === 'string') : []
  return items.length === 0 ? [] : [['Parts', items.join(', ')]]
}

function aheadOf(ahead: unknown): string {
  if (typeof ahead === 'string') return ahead
  if (Array.isArray(ahead) && ahead.length === 3 && ahead.every(isNumber) && ahead.some((n) => n !== 0)) {
    const length = Math.hypot(...ahead)
    return wayWords(ahead.map((n) => n / length) as [number, number, number])
  }
  return JSON.stringify(ahead) ?? 'not said'
}

function referenceOf(reference: unknown): string {
  const given = isObject(reference) ? reference : {}
  const area = isNumber(given.area_mm2) ? `${figure(given.area_mm2 / 1e6)} m2` : null
  const length = isNumber(given.length_mm) ? `${figure(given.length_mm)} mm long` : null
  if (area === null && length === null) return 'measured by tunel'
  return `${area ?? 'area measured'}, ${length ?? 'length measured'}`
}

const OPENING_KEYS = { inlets: ['speed_ms', 'flow_m3s', 'pressure_pa'], outlets: ['pressure_pa', 'flow_m3s'] } as const
const OPENING_WORDS: Record<string, [string, string]> = { speed_ms: ['speed', 'm/s'], flow_m3s: ['flow', 'm3/s'], pressure_pa: ['pressure', 'Pa'] }

/** The opening's one number, where it gives exactly one: the key and its control. */
function openingControls(file: Obj): Control[] {
  return (['inlets', 'outlets'] as const).flatMap((set) => {
    const list = Array.isArray(file[set]) ? (file[set] as unknown[]) : []
    return list.flatMap((one, i): Control[] => {
      if (!isObject(one)) return []
      const keys = OPENING_KEYS[set].filter((key) => one[key] !== undefined)
      if (keys.length !== 1) return []
      const key = keys[0]!
      const name = typeof one.name === 'string' ? one.name : `${set}[${i}]`
      const [what, unit] = OPENING_WORDS[key]!
      const control = number(`${set}.${i}`, `${name}: ${set === 'inlets' ? 'inlet' : 'outlet'} ${what}`, unit, `${set}[${i}].${key}`, one[key], null, false, name)
      return [control]
    })
  })
}

function through(file: Obj): StudyForm {
  const controls = [...openingControls(file), meshControl(file, 'through'), ...airControls(file)]
  const body = typeof file.body === 'string' ? file.body : isObject(file.body) ? Object.entries(file.body).map(([item, one]) => `${item}: ${String(one)}`).join(', ') : null
  const facts: StudyForm['facts'] = [['Air', 'through the parts'], ...partsFact(file), ...(body === null ? [] : [['Air body', body] as [string, string]])]
  return { type: 'through', controls, facts }
}

const fileOf = (text: string): unknown => {
  try {
    return JSON.parse(text.startsWith(BOM) ? text.slice(1) : text)
  } catch {
    return undefined
  }
}

/** The controls and facts of a flow.json; for a file that is not JSON, not of format 1 or of no type tunel knows, why. */
export function formOf(text: string): { form: StudyForm } | { why: string } {
  const file = fileOf(text)
  if (!isObject(file) || file.format !== 1 || (file.type !== undefined && file.type !== 'outside' && file.type !== 'through')) {
    return { why: readFlow(text).problems[0]?.message ?? `${FLOW_FILE} cannot be read.` }
  }
  return { form: file.type === 'through' ? through(file) : outside(file) }
}

/** Whether a staged value is other than the file's: a number by its value, a choice by its name. */
export function differs(control: Control, raw: string): boolean {
  if (control.kind === 'choice') return raw !== control.value
  const now = numberOf(raw)
  return now === null ? raw.trim() !== control.value : now !== numberOf(control.value)
}

/** The file's changes for what is staged: a number that is not one is written as text, so that the check says why. */
function changesOf(text: string, form: StudyForm, staged: Staged): JsonChange[] {
  const file = fileOf(text) as Obj
  return form.controls.flatMap((control): JsonChange[] => {
    const raw = staged[control.id]
    if (raw === undefined || !differs(control, raw)) return []
    if (control.id === 'ground') {
      if (raw === 'none') return [{ path: ['ground'], value: null }]
      const moving = raw === 'moving'
      return isObject(file.ground) ? [{ path: ['ground', 'moving'], value: moving }] : [{ path: ['ground'], value: { at: 'lowest', moving } }]
    }
    if (control.kind === 'choice') return [{ path: PATHS[control.id]!, value: raw }]
    const value = numberOf(raw) ?? raw
    const opening = /^(inlets|outlets)\.(\d+)$/.exec(control.id)
    if (opening) return [{ path: [opening[1]!, Number(opening[2]), control.key.split('.').at(-1)!], value }]
    return [{ path: PATHS[control.id]!, value }]
  })
}

/** The file as it would be with what is staged: only those values changed, the rest as it was written. */
export function stagedText(text: string, form: StudyForm, staged: Staged): string {
  return editJson(text, changesOf(text, form, staged))
}

/**
 * Why the file with what is staged would not be read: each error of `readFlow` beside the control its words begin
 * with (the first for each), and the rest apart, without the file's name.
 */
export function problemsOf(text: string, form: StudyForm, staged: Staged): { at: Record<string, string>; rest: string[] } {
  const at: Record<string, string> = {}
  const rest: string[] = []
  const owner = (words: string): Control | undefined =>
    form.controls.find(({ key, id }) => words.startsWith(`${key} `) || words.startsWith(`${key}:`) || words.startsWith(`${key}.`) || (id === 'ground' && words.startsWith(GROUND_WORDS)))
  for (const problem of readFlow(stagedText(text, form, staged)).problems) {
    if (problem.severity !== 'error') continue
    const words = problem.message.startsWith(PREFIX) ? problem.message.slice(PREFIX.length) : problem.message
    const control = owner(words)
    if (control === undefined) rest.push(words)
    else at[control.id] ??= words
  }
  return { at, rest }
}

const numberWords = (raw: string): string => {
  const n = numberOf(raw)
  return n === null ? raw.trim() : String(n)
}

/** Each value that will change, as "wind 27.8 to 20 m/s", in the order of the controls. */
export function changeWords(form: StudyForm, staged: Staged): string[] {
  return form.controls.flatMap((control) => {
    const raw = staged[control.id]
    if (raw === undefined || !differs(control, raw)) return []
    if (control.kind === 'choice') return [`${control.said} ${control.value} to ${raw}`]
    return [`${control.said} ${control.value} to ${numberWords(raw)}${control.unit ? ` ${control.unit}` : ''}`]
  })
}

/** What the build after the change costs, by the mesh it will have; null while nothing changes. */
export function costWords(form: StudyForm, staged: Staged): string | null {
  if (changeWords(form, staged).length === 0) return null
  const control = form.controls.find((one) => one.id === 'mesh')!
  const mesh = MESHES.find((one) => one === (staged.mesh ?? control.value))
  return mesh ? `A ${mesh} mesh takes ${MESH_TIME[mesh](form.type)}.` : null
}

/** What a number is in the other unit a person reads, beside its field: km/h for a speed of the wind, l/s for a flow. */
export function besideWords(control: Control, raw: string): string | null {
  const n = numberOf(raw)
  if (n === null) return null
  if (control.id === 'speed') return `${figure(kmh(n))} km/h`
  if (control.key.endsWith('.flow_m3s')) return `${figure(n * 1000)} l/s`
  return null
}
