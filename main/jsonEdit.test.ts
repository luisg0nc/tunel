import { describe, expect, it } from 'vitest'
import { editJson } from './jsonEdit'

const FILE = `{
  "format": 1,
  "type": "outside",
  "items": ["body", "wing"],
  "wind": { "speed_ms": 27.8, "ahead": [1, 0, 0] },
  "mine": { "kept": [1, 2, { "deep": true }] },
  "ground": {
    "at": "lowest",
    "moving": true
  },
  "mesh": "quick",
  "note": "100 km/h, \\"track\\" ride height"
}
`

describe('a JSON file edited in place', () => {
  it('changes only the values asked for, and keeps the order, the unknown keys, the spacing, the note and the last new line', () => {
    const edited = editJson(FILE, [
      { path: ['wind', 'speed_ms'], value: 20 },
      { path: ['mesh'], value: 'normal' }
    ])
    expect(edited).toBe(FILE.replace('27.8', '20').replace('"quick"', '"normal"'))
  })

  it('changes a value inside an object that spans lines', () => {
    expect(editJson(FILE, [{ path: ['ground', 'moving'], value: false }])).toBe(FILE.replace('"moving": true', '"moving": false'))
  })

  it('puts a key that is not there after the last one of its object, spaced as that one is', () => {
    expect(editJson(FILE, [{ path: ['wind', 'yaw_deg'], value: 10 }])).toBe(FILE.replace('"ahead": [1, 0, 0] }', '"ahead": [1, 0, 0], "yaw_deg": 10 }'))
    expect(editJson(FILE, [{ path: ['ground', 'at'], value: 120 }])).toBe(FILE.replace('"at": "lowest"', '"at": 120'))
    const air = editJson(FILE, [{ path: ['air', 'density'], value: 1.2 }])
    expect(air).toBe(FILE.replace('"note": "100 km/h, \\"track\\" ride height"', '"note": "100 km/h, \\"track\\" ride height",\n  "air": { "density": 1.2 }'))
    expect(JSON.parse(air).air).toEqual({ density: 1.2 })
  })

  it('keeps a file of tabs, of no spaces, or of one line as it is spaced', () => {
    const tabs = '{\n\t"mesh": "quick",\n\t"wind": {\n\t\t"speed_ms": 5\n\t}\n}'
    expect(editJson(tabs, [{ path: ['wind', 'pitch_deg'], value: -2 }])).toBe('{\n\t"mesh": "quick",\n\t"wind": {\n\t\t"speed_ms": 5,\n\t\t"pitch_deg": -2\n\t}\n}')
    const tight = '{"mesh":"quick","wind":{"speed_ms":5}}'
    expect(editJson(tight, [{ path: ['wind', 'speed_ms'], value: 7.5 }, { path: ['air', 'viscosity'], value: 1.8e-5 }])).toBe(
      '{"mesh":"quick","wind":{"speed_ms":7.5},"air":{ "viscosity": 0.000018 }}'
    )
  })

  it('puts an object where there was null, or a value of another shape', () => {
    const free = '{ "ground": null, "mesh": "quick" }'
    expect(editJson(free, [{ path: ['ground'], value: { at: 'lowest', moving: false } }])).toBe('{ "ground": { "at": "lowest", "moving": false }, "mesh": "quick" }')
    expect(editJson(free, [{ path: ['ground', 'moving'], value: true }])).toBe('{ "ground": { "moving": true }, "mesh": "quick" }')
    expect(editJson('{ "ground": { "at": 3 } }', [{ path: ['ground'], value: null }])).toBe('{ "ground": null }')
  })

  it('fills an empty object', () => {
    expect(editJson('{ "air": {} }\n', [{ path: ['air', 'density'], value: 1 }])).toBe('{ "air": { "density": 1 } }\n')
    expect(editJson('{}', [{ path: ['mesh'], value: 'fine' }])).toBe('{ "mesh": "fine" }')
  })

  it('reaches into a list by its index', () => {
    const through = '{\n  "inlets": [\n    { "name": "in", "faces": ["m/air/F1"], "speed_ms": 6 }\n  ],\n  "outlets": [{ "name": "a", "pressure_pa": 0 }, { "name": "b", "pressure_pa": 0 }]\n}\n'
    const edited = editJson(through, [
      { path: ['inlets', 0, 'speed_ms'], value: 8 },
      { path: ['outlets', 1, 'pressure_pa'], value: -12.5 }
    ])
    expect(edited).toBe(through.replace('"speed_ms": 6', '"speed_ms": 8').replace('{ "name": "b", "pressure_pa": 0 }', '{ "name": "b", "pressure_pa": -12.5 }'))
  })

  it('keeps a byte order mark, and writes a string as JSON does', () => {
    const marked = '﻿{ "mesh": "quick" }'
    expect(editJson(marked, [{ path: ['mesh'], value: 'say "fine"\n' }])).toBe('﻿{ "mesh": "say \\"fine\\"\\n" }')
  })

  it('changes the last of a key the file has twice, the one JSON.parse reads', () => {
    expect(editJson('{ "mesh": "quick", "mesh": "fine" }', [{ path: ['mesh'], value: 'normal' }])).toBe('{ "mesh": "quick", "mesh": "normal" }')
  })

  it('reads strings with escapes, braces and brackets in them as strings', () => {
    const tricky = '{ "note": "a } ] \\\\\\" [ {", "mesh": "quick" }'
    expect(editJson(tricky, [{ path: ['mesh'], value: 'fine' }])).toBe('{ "note": "a } ] \\\\\\" [ {", "mesh": "fine" }')
  })

  it('refuses text that is not JSON, and a list index that is not there', () => {
    expect(() => editJson('{ "mesh": }', [{ path: ['mesh'], value: 'fine' }])).toThrow()
    expect(() => editJson('{ "inlets": [] }', [{ path: ['inlets', 0, 'speed_ms'], value: 1 }])).toThrow(/inlets\[0\]/)
  })
})
