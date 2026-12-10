import { describe, expect, it } from 'vitest'
import { readFlow } from './study'
import { besideWords, changeWords, costWords, differs, formOf, problemsOf, stagedText, type StudyForm } from './studyForm'
import { FLOW, THROUGH } from './testTorno'

const text = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`
const OUTSIDE = text(FLOW)
const formFor = (file: string): StudyForm => {
  const read = formOf(file)
  if (!('form' in read)) throw new Error(read.why)
  return read.form
}
const ids = (form: StudyForm): string[] => form.controls.map((one) => one.id)
const byId = (form: StudyForm, id: string) => form.controls.find((one) => one.id === id)!

describe('the controls of a study round the parts', () => {
  it('are the wind speed, the mesh and the ground, then the yaw, the pitch and the air under More, as the file has them', () => {
    const form = formFor(OUTSIDE)
    expect(form.type).toBe('outside')
    expect(form.controls.map(({ id, label, unit, value, more }) => [id, label, unit, value, more])).toEqual([
      ['speed', 'Wind speed', 'm/s', '27.8', false],
      ['mesh', 'Mesh', '', 'quick', false],
      ['ground', 'Ground', '', 'moving', false],
      ['yaw', 'Yaw', 'degrees', '0', true],
      ['pitch', 'Pitch', 'degrees', '0', true],
      ['density', 'Air density', 'kg/m3', '1.225', true],
      ['viscosity', 'Air viscosity', 'm2/s', '0.000015', true]
    ])
  })

  it("has each mesh say what it is for and about how long it takes, from the manual's table", () => {
    expect(byId(formFor(OUTSIDE), 'mesh').choices).toEqual([
      { value: 'quick', label: 'quick', line: 'For comparing one design with another. About 4 minutes.' },
      { value: 'normal', label: 'normal', line: 'For the number to use. About half an hour, an estimate.' },
      { value: 'fine', label: 'fine', line: 'For a number you rely on. Hours, an estimate.' }
    ])
    expect(byId(formFor(OUTSIDE), 'ground').choices.map((one) => [one.value, one.label])).toEqual([
      ['none', 'None, free air'],
      ['still', 'Still'],
      ['moving', 'Moving with the air']
    ])
  })

  it('takes what the file leaves out as tunel reads it: no ground is free air, no air is 1.225 kg/m3, no yaw is 0', () => {
    const { ground: _g, air: _a, ...rest } = FLOW
    const form = formFor(text({ ...rest, wind: { speed_ms: 10, ahead: '+x' }, mesh: undefined }))
    expect(form.controls.map((one) => [one.id, one.value])).toEqual([
      ['speed', '10'],
      ['mesh', 'quick'],
      ['ground', 'none'],
      ['yaw', '0'],
      ['pitch', '0'],
      ['density', '1.225'],
      ['viscosity', '0.000015']
    ])
    expect(byId(formFor(text({ ...FLOW, ground: { at: 120, moving: false } })), 'ground').value).toBe('still')
    expect(byId(formFor(text({ ...FLOW, ground: null })), 'ground').value).toBe('none')
  })

  it('says the parts, the way ahead, where the ground is and the reference as facts, and has no control for them', () => {
    expect(formFor(OUTSIDE).facts).toEqual([
      ['Air', 'round the parts'],
      ['Parts', 'body, wing'],
      ['Ahead', '+x'],
      ['Ground at', 'the lowest point of the parts'],
      ['Reference', 'measured by tunel']
    ])
    const set = formFor(text({ ...FLOW, wind: { ...FLOW.wind, ahead: [0, 1, 0] }, ground: { at: -40 }, reference: { area_mm2: 1.8e6, length_mm: 4200 } }))
    expect(set.facts.slice(2)).toEqual([
      ['Ahead', '+y'],
      ['Ground at', '-40 mm'],
      ['Reference', '1.8 m2, 4200 mm long']
    ])
  })
})

describe('the controls of a study through parts', () => {
  it("are each opening's value in the form the file gives it, then the mesh, and the air under More", () => {
    const file = text({ ...THROUGH, inlets: [{ name: 'in', faces: ['manifold/air/F1'], flow_m3s: 0.0006 }], outlets: [...THROUGH.outlets.slice(0, 1), { name: 'right', faces: ['manifold/air/F5'], pressure_pa: -20 }] })
    const form = formFor(file)
    expect(form.type).toBe('through')
    expect(form.controls.map(({ id, label, unit, value, more, key }) => [id, label, unit, value, more, key])).toEqual([
      ['inlets.0', 'in: inlet flow', 'm3/s', '0.0006', false, 'inlets[0].flow_m3s'],
      ['outlets.0', 'left: outlet pressure', 'Pa', '0', false, 'outlets[0].pressure_pa'],
      ['outlets.1', 'right: outlet pressure', 'Pa', '-20', false, 'outlets[1].pressure_pa'],
      ['mesh', 'Mesh', '', 'quick', false, 'mesh'],
      ['density', 'Air density', 'kg/m3', '1.225', true, 'air.density'],
      ['viscosity', 'Air viscosity', 'm2/s', '0.000015', true, 'air.viscosity']
    ])
    expect(byId(form, 'mesh').choices[0]!.line).toBe('For comparing one design with another. About 2 to 4 minutes.')
    expect(form.facts).toEqual([
      ['Air', 'through the parts'],
      ['Parts', 'manifold'],
      ['Air body', 'air']
    ])
  })

  it('has no control for an opening that gives no number, or two', () => {
    const file = text({ ...THROUGH, inlets: [{ name: 'in', faces: ['manifold/air/F1'] }], outlets: [{ name: 'left', faces: ['manifold/air/F4'], pressure_pa: 0, flow_m3s: 1 }] })
    expect(ids(formFor(file))).toEqual(['mesh', 'density', 'viscosity'])
  })
})

describe('a file the panel cannot show', () => {
  it('says why, in the words tunel reads it with', () => {
    expect(formOf('{ "format": 1, ')).toMatchObject({ why: expect.stringMatching(/^flow\.json is not JSON/) })
    expect(formOf(text({ ...FLOW, format: 2 }))).toEqual({ why: 'flow.json: format must be 1.' })
    expect(formOf(text({ ...FLOW, type: 'inside' }))).toEqual({ why: 'flow.json: type must be "outside" or "through".' })
    expect(formOf('[]')).toEqual({ why: 'flow.json must be a JSON object.' })
  })
})

describe('what is staged', () => {
  const form = formFor(OUTSIDE)

  it('differs only where its number, or its choice, is not the file’s', () => {
    expect(differs(byId(form, 'speed'), '27.8')).toBe(false)
    expect(differs(byId(form, 'speed'), ' 27.80 ')).toBe(false)
    expect(differs(byId(form, 'speed'), '27,8')).toBe(false)
    expect(differs(byId(form, 'speed'), '20')).toBe(true)
    expect(differs(byId(form, 'speed'), 'fast')).toBe(true)
    expect(differs(byId(form, 'speed'), '')).toBe(true)
    expect(differs(byId(form, 'mesh'), 'quick')).toBe(false)
    expect(differs(byId(form, 'mesh'), 'fine')).toBe(true)
  })

  it('changes only the values staged, and keeps the rest of the file as it was written', () => {
    const file = OUTSIDE.replace('"mesh": "quick",', '"mesh": "quick",\n  "mine": { "kept": true },')
    const staged = stagedText(file, formFor(file), { speed: '20', mesh: 'normal', yaw: '0' })
    expect(staged).toBe(file.replace('"speed_ms": 27.8', '"speed_ms": 20').replace('"mesh": "quick"', '"mesh": "normal"'))
  })

  it('reads a decimal comma, and writes what is not a number as text, for the check to say why', () => {
    expect(JSON.parse(stagedText(OUTSIDE, form, { speed: '22,5' })).wind.speed_ms).toBe(22.5)
    expect(JSON.parse(stagedText(OUTSIDE, form, { speed: 'fast' })).wind.speed_ms).toBe('fast')
  })

  it('turns the ground off, on and from moving to still', () => {
    expect(JSON.parse(stagedText(OUTSIDE, form, { ground: 'none' })).ground).toBeNull()
    expect(JSON.parse(stagedText(OUTSIDE, form, { ground: 'still' })).ground).toEqual({ at: 'lowest', moving: false })
    const free = text({ ...FLOW, ground: null })
    expect(JSON.parse(stagedText(free, formFor(free), { ground: 'moving' })).ground).toEqual({ at: 'lowest', moving: true })
    const { ground: _g, ...none } = FLOW
    const left = text(none)
    expect(JSON.parse(stagedText(left, formFor(left), { ground: 'still' })).ground).toEqual({ at: 'lowest', moving: false })
    // A ground at a height keeps its height when it stops moving.
    const high = text({ ...FLOW, ground: { at: 120 } })
    expect(JSON.parse(stagedText(high, formFor(high), { ground: 'still' })).ground).toEqual({ at: 120, moving: false })
  })

  it("puts a yaw or an air the file leaves out where tunel reads it", () => {
    const { air: _a, ...rest } = FLOW
    const left = text({ ...rest, wind: { speed_ms: 10, ahead: [1, 0, 0] } })
    const staged = JSON.parse(stagedText(left, formFor(left), { yaw: '10', density: '1.1' }))
    expect(staged.wind).toEqual({ speed_ms: 10, ahead: [1, 0, 0], yaw_deg: 10 })
    expect(staged.air).toEqual({ density: 1.1 })
  })

  it('changes an opening in the form the file gives it, and nothing of its faces', () => {
    const file = text(THROUGH)
    const staged = JSON.parse(stagedText(file, formFor(file), { 'inlets.0': '8', 'outlets.1': '15' }))
    expect(staged.inlets).toEqual([{ name: 'in', faces: ['manifold/air/F1'], speed_ms: 8 }])
    expect(staged.outlets[1]).toEqual({ name: 'right', faces: ['manifold/air/F5'], pressure_pa: 15 })
    expect(staged.of_build).toBe(12)
  })

  it('leaves out a value staged for a control the form has not', () => {
    expect(stagedText(OUTSIDE, form, { items: '["x"]', 'inlets.0': '3' })).toBe(OUTSIDE)
  })
})

describe('why a staged value is not valid, in the words of the check that reads a study', () => {
  const form = formFor(OUTSIDE)

  it('says it beside its field', () => {
    for (const raw of ['200', '0', 'fast', '']) {
      expect(problemsOf(OUTSIDE, form, { speed: raw }).at).toEqual({ speed: 'wind.speed_ms must be a number over 0, at most 102 m/s.' })
    }
    expect(problemsOf(OUTSIDE, form, { yaw: '50' }).at).toEqual({ yaw: 'wind.yaw_deg must be a number from -45 to 45.' })
    expect(problemsOf(OUTSIDE, form, { density: '3', viscosity: '1' }).at).toEqual({
      density: 'air.density must be a number from 0.5 to 2.',
      viscosity: 'air.viscosity must be a number from 0.000001 to 0.0001.'
    })
  })

  it('says a ground under a thing that travels straight up beside the ground', () => {
    const up = text({ ...FLOW, wind: { ...FLOW.wind, ahead: '+z' }, ground: null })
    expect(problemsOf(up, formFor(up), { ground: 'moving' }).at).toEqual({ ground: 'The ground is flat under the thing: it cannot travel straight up.' })
  })

  it("says an inlet's pressure past Mach 0.3 beside that inlet", () => {
    const file = text({ ...THROUGH, inlets: [{ name: 'in', faces: ['manifold/air/F1'], pressure_pa: 100 }] })
    const { at } = problemsOf(file, formFor(file), { 'inlets.0': '9000' })
    expect(at['inlets.0']).toMatch(/^inlets\[0\]\.pressure_pa: 9000 Pa over the lowest outlet pressure, 0 Pa, drives the air at about 121 m\/s/)
  })

  it('says what is wrong elsewhere in the file apart, since no field here changes it', () => {
    const file = text({ ...FLOW, items: ['Body'] })
    expect(problemsOf(file, formFor(file), { speed: '20' })).toEqual({ at: {}, rest: ['items: "Body" is no item id.'] })
  })

  it('finds nothing wrong with a good change', () => {
    expect(problemsOf(OUTSIDE, form, { speed: '20', mesh: 'fine' })).toEqual({ at: {}, rest: [] })
    expect(readFlow(stagedText(OUTSIDE, form, { speed: '20', mesh: 'fine' })).flow).not.toBeNull()
  })
})

describe('what the panel says of a change', () => {
  const form = formFor(OUTSIDE)

  it('names each value that will change, from what it is to what it will be', () => {
    expect(changeWords(form, { speed: '20', mesh: 'normal', yaw: '0' })).toEqual(['wind 27.8 to 20 m/s', 'mesh quick to normal'])
    expect(changeWords(form, { ground: 'none', viscosity: '0.000018' })).toEqual(['ground moving to none', 'air viscosity 0.000015 to 0.000018 m2/s'])
    const file = text(THROUGH)
    expect(changeWords(formFor(file), { 'inlets.0': '8,5', 'outlets.0': '10' })).toEqual(['in 6 to 8.5 m/s', 'left 0 to 10 Pa'])
  })

  it('says what the build after it costs, by the mesh it will have', () => {
    expect(costWords(form, {})).toBeNull()
    expect(costWords(form, { speed: '20' })).toBe('A quick mesh takes about 4 minutes.')
    expect(costWords(form, { mesh: 'normal' })).toBe('A normal mesh takes about half an hour, an estimate.')
    expect(costWords(form, { mesh: 'fine' })).toBe('A fine mesh takes hours, an estimate.')
    const file = text(THROUGH)
    expect(costWords(formFor(file), { 'inlets.0': '7' })).toBe('A quick mesh takes about 2 to 4 minutes.')
  })

  it('says a speed in km/h and a flow in l/s beside the field', () => {
    expect(besideWords(byId(form, 'speed'), '20')).toBe('72 km/h')
    expect(besideWords(byId(form, 'speed'), 'fast')).toBeNull()
    expect(besideWords(byId(form, 'density'), '1.2')).toBeNull()
    const file = text({ ...THROUGH, inlets: [{ name: 'in', faces: ['manifold/air/F1'], flow_m3s: 0.0006 }] })
    expect(besideWords(byId(formFor(file), 'inlets.0'), '0.0006')).toBe('0.6 l/s')
  })
})
