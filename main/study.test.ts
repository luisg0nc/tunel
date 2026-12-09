import { describe, expect, it } from 'vitest'
import { FLOW_MAX_BYTES, type OutsideFlow, itemsNamed, readFlow, template } from './study'

const EXAMPLE = `{
  "format": 1,
  "type": "outside",
  "items": ["body", "wing"],
  "wind": { "speed_ms": 27.8, "ahead": [1, 0, 0], "yaw_deg": 0, "pitch_deg": 0 },
  "ground": { "at": "lowest", "moving": true },
  "air": { "density": 1.225, "viscosity": 1.5e-5 },
  "mesh": "quick",
  "reference": { "area_mm2": null, "length_mm": null },
  "note": "100 km/h, track ride height"
}`

/** What a file reads as, an outside study. */
const outside = (file: string): OutsideFlow => readFlow(file).flow as OutsideFlow

const BASE = JSON.parse(EXAMPLE) as Record<string, unknown>
const text = (over: Record<string, unknown>): string => JSON.stringify({ ...BASE, ...over })
const wind = (over: Record<string, unknown>) => ({ wind: { ...(BASE.wind as object), ...over } })

/** The problems of a file that is refused: every one has the code `study`, and the file is no flow. */
function errors(file: string): string[] {
  const { flow, problems } = readFlow(file)
  expect(flow).toBeNull()
  expect(problems.every((one) => one.code === 'study')).toBe(true)
  return problems.filter((one) => one.severity === 'error').map((one) => one.message)
}

describe('readFlow', () => {
  it("reads the spec's example whole, with no problem", () => {
    const { flow, problems } = readFlow(EXAMPLE)
    expect(problems).toEqual([])
    expect(flow).toEqual({
      type: 'outside',
      items: ['body', 'wing'],
      wind: { speed_ms: 27.8, ahead: [1, 0, 0], yaw_deg: 0, pitch_deg: 0 },
      ground: { at: 'lowest', moving: true },
      air: { density: 1.225, viscosity: 1.5e-5 },
      mesh: 'quick',
      reference: { area_mm2: null, length_mm: null },
      note: '100 km/h, track ride height'
    })
  })

  it('fills the defaults: yaw 0, pitch 0, mesh quick, the air, no reference, free air', () => {
    const { flow, problems } = readFlow(JSON.stringify({ format: 1, items: ['body'], wind: { speed_ms: 10, ahead: [0, 1, 0] } }))
    expect(problems).toEqual([])
    expect(flow).toEqual({
      type: 'outside',
      items: ['body'],
      wind: { speed_ms: 10, ahead: [0, 1, 0], yaw_deg: 0, pitch_deg: 0 },
      ground: null,
      air: { density: 1.225, viscosity: 1.5e-5 },
      mesh: 'quick',
      reference: { area_mm2: null, length_mm: null }
    })
  })

  it('makes ahead a unit vector, and takes an axis word for one', () => {
    expect(outside(text(wind({ ahead: [3, 4, 0] }))).wind.ahead).toEqual([0.6, 0.8, 0])
    expect(outside(text(wind({ ahead: '-y' }))).wind.ahead).toEqual([0, -1, 0])
  })

  it('takes a ground at a height, still or moving, and a ground of null as none', () => {
    expect(outside(text({ ground: { at: -40.5, moving: false } })).ground).toEqual({ at: -40.5, moving: false })
    expect(outside(text({ ground: { at: 12 } })).ground).toEqual({ at: 12, moving: true })
    expect(outside(text({ ground: {} })).ground).toEqual({ at: 'lowest', moving: true })
    expect(outside(text({ ground: null })).ground).toBeNull()
  })

  it('takes a reference and a note', () => {
    const flow = outside(text({ reference: { area_mm2: 1_850_000, length_mm: 4200 } }))
    expect(flow.reference).toEqual({ area_mm2: 1_850_000, length_mm: 4200 })
  })

  it('keeps an item that is the type "outside" unsaid as outside', () => {
    const { type, ...rest } = BASE
    void type
    expect(readFlow(JSON.stringify(rest)).flow!.type).toBe('outside')
  })

  describe('each limit breached is one problem that names the key', () => {
    const one = (file: string, key: string): void => {
      const found = errors(file)
      expect(found).toHaveLength(1)
      expect(found[0]).toContain(key)
    }

    it('items', () => {
      one(text({ items: [] }), 'items')
      one(text({ items: 'body' }), 'items')
      one(text({ items: ['body', 'body'] }), 'items')
      one(text({ items: ['Body'] }), 'items')
      one(text({ items: [3] }), 'items')
      one(text({ items: Array.from({ length: 17 }, (_, i) => `part-${i}`) }), 'items')
      expect(readFlow(text({ items: Array.from({ length: 16 }, (_, i) => `part-${i}`) })).flow!.items).toHaveLength(16)
    })

    it('wind.speed_ms: over 0 and at most 102', () => {
      one(text(wind({ speed_ms: 0 })), 'wind.speed_ms')
      one(text(wind({ speed_ms: -3 })), 'wind.speed_ms')
      one(text(wind({ speed_ms: 102.5 })), 'wind.speed_ms')
      one(text(wind({ speed_ms: '27' })), 'wind.speed_ms')
      expect(readFlow(text(wind({ speed_ms: 102 }))).flow).not.toBeNull()
    })

    it('wind.yaw_deg and wind.pitch_deg: within 45', () => {
      one(text(wind({ yaw_deg: 45.5 })), 'wind.yaw_deg')
      one(text(wind({ yaw_deg: -46 })), 'wind.yaw_deg')
      one(text(wind({ pitch_deg: 60 })), 'wind.pitch_deg')
      expect(readFlow(text(wind({ yaw_deg: -45, pitch_deg: 45 }))).flow).not.toBeNull()
    })

    it('ground.at, ground.moving', () => {
      one(text({ ground: { at: 'floor' } }), 'ground.at')
      one(text({ ground: { at: null } }), 'ground.at')
      one(text({ ground: { at: 'lowest', moving: 'yes' } }), 'ground.moving')
      one(text({ ground: 'lowest' }), 'ground')
    })

    it('mesh', () => {
      one(text({ mesh: 'coarse' }), 'mesh')
      for (const mesh of ['quick', 'normal', 'fine']) expect(readFlow(text({ mesh })).flow!.mesh).toBe(mesh)
    })

    it('air.density from 0.5 to 2, air.viscosity from 1e-6 to 1e-4', () => {
      one(text({ air: { density: 0.4, viscosity: 1.5e-5 } }), 'air.density')
      one(text({ air: { density: 2.1, viscosity: 1.5e-5 } }), 'air.density')
      one(text({ air: { density: 1.2, viscosity: 1e-7 } }), 'air.viscosity')
      one(text({ air: { density: 1.2, viscosity: 2e-4 } }), 'air.viscosity')
      expect(readFlow(text({ air: { density: 0.5, viscosity: 1e-4 } })).flow).not.toBeNull()
      // A key left out has its default.
      expect(readFlow(text({ air: { density: 1.1 } })).flow!.air).toEqual({ density: 1.1, viscosity: 1.5e-5 })
    })

    it('reference.area_mm2 and reference.length_mm: null or over 0', () => {
      one(text({ reference: { area_mm2: 0, length_mm: null } }), 'reference.area_mm2')
      one(text({ reference: { area_mm2: null, length_mm: -1 } }), 'reference.length_mm')
      one(text({ reference: { area_mm2: 'big', length_mm: null } }), 'reference.area_mm2')
    })

    it('note: at most 200 characters', () => {
      one(text({ note: 'x'.repeat(201) }), 'note')
      one(text({ note: 7 }), 'note')
      expect(readFlow(text({ note: 'x'.repeat(200) })).flow!.note).toHaveLength(200)
    })
  })

  describe('the way the thing travels', () => {
    it('refuses an ahead of no length, and one that is not three numbers', () => {
      expect(errors(text(wind({ ahead: [0, 0, 0] })))).toEqual(['flow.json: wind.ahead must be three numbers that are not all zero, or +x, -x, +y, -y, +z or -z.'])
      expect(errors(text(wind({ ahead: [1, 0] })))).toHaveLength(1)
      expect(errors(text(wind({ ahead: 'up' })))).toHaveLength(1)
      expect(errors(text({ wind: { speed_ms: 5 } }))[0]).toContain('wind.ahead')
    })

    it('refuses an ahead within 5 degrees of straight up or down when there is a ground', () => {
      const words = 'flow.json: The ground is flat under the thing: it cannot travel straight up.'
      expect(errors(text(wind({ ahead: [0, 0, 1] })))).toEqual([words])
      expect(errors(text(wind({ ahead: [0, 0, -1] })))).toEqual([words])
      // 4 degrees off up is still too near; 6 degrees off is not.
      expect(errors(text(wind({ ahead: [Math.sin((4 * Math.PI) / 180), 0, Math.cos((4 * Math.PI) / 180)] })))).toEqual([words])
      expect(readFlow(text(wind({ ahead: [Math.sin((6 * Math.PI) / 180), 0, Math.cos((6 * Math.PI) / 180)] }))).flow).not.toBeNull()
    })

    it('takes straight up in free air', () => {
      expect(outside(text({ ground: null, ...wind({ ahead: [0, 0, 1] }) })).wind.ahead).toEqual([0, 0, 1])
    })
  })

  it('refuses a type that is neither outside nor through, in words, and an outside body with through\'s keys', () => {
    expect(errors(text({ type: 'inside' }))).toEqual(['flow.json: type must be "outside" or "through".'])
    expect(errors(text({ type: 'through' }))[0]).toContain('"outside"')
  })

  it('warns of a key it does not know, at any depth, and still reads the file', () => {
    const { flow, problems } = readFlow(text({ colour: 'red', wind: { ...(BASE.wind as object), gust: 3 }, ground: { at: 'lowest', moving: true, rough: 1 } }))
    expect(flow).not.toBeNull()
    expect(problems.map((one) => [one.severity, one.code])).toEqual([['warning', 'study'], ['warning', 'study'], ['warning', 'study']])
    const said = problems.map((one) => one.message).join('\n')
    for (const key of ['colour', 'wind.gust', 'ground.rough']) expect(said).toContain(`${key} is not a key tunel knows.`)
  })

  it('says why a file cannot be read at all, as one problem', () => {
    expect(errors('')).toEqual([expect.stringContaining('is not JSON')])
    expect(errors('[1, 2]')).toEqual(['flow.json must be a JSON object.'])
    expect(errors(JSON.stringify({ format: 2, items: ['a'] }))).toEqual(['flow.json: format must be 1.'])
    expect(errors(text({ wind: 3 }))).toEqual([expect.stringContaining('wind')])
  })

  it('does not read a file over 64 KiB', () => {
    expect(FLOW_MAX_BYTES).toBe(65_536)
    expect(errors(text({ note: 'x'.repeat(FLOW_MAX_BYTES) }))).toEqual(['flow.json is over 64 KiB, so it is not read.'])
  })

  it('has no file, no flow: the problem is in words', () => {
    const { flow, problems } = readFlow(null)
    expect(flow).toBeNull()
    expect(problems).toEqual([{ code: 'study', severity: 'error', message: 'flow.json is missing.' }])
  })

  it('reports each of several faults, not the first only', () => {
    expect(errors(text({ mesh: 'coarse', items: [], ...wind({ speed_ms: 0 }) })).length).toBe(3)
  })
})

describe('itemsNamed', () => {
  it('lists the ids a file names, whatever else is wrong with it', () => {
    expect(itemsNamed(EXAMPLE)).toEqual(['body', 'wing'])
    expect(itemsNamed(text({ mesh: 'coarse', wind: 3 }))).toEqual(['body', 'wing'])
  })

  it('leaves out what is no id and what repeats, and stops at 16', () => {
    expect(itemsNamed(text({ items: ['a', 'B', 3, 'a', 'c-1'] }))).toEqual(['a', 'c-1'])
    expect(itemsNamed(text({ items: Array.from({ length: 20 }, (_, i) => `p${i}`) }))).toHaveLength(16)
  })

  it('is empty for a file it cannot read, one too large, and none', () => {
    expect(itemsNamed(null)).toEqual([])
    expect(itemsNamed('{')).toEqual([])
    expect(itemsNamed('[]')).toEqual([])
    expect(itemsNamed(text({ items: 'body' }))).toEqual([])
    expect(itemsNamed(text({ note: 'x'.repeat(FLOW_MAX_BYTES) }))).toEqual([])
  })
})

describe('template', () => {
  it('is a flow.json that reads whole, for the items given', () => {
    const file = template(['body', 'wing'])
    expect(file.endsWith('\n')).toBe(true)
    const { flow, problems } = readFlow(file)
    expect(problems).toEqual([])
    expect(flow!.items).toEqual(['body', 'wing'])
    expect(flow).toMatchObject({ mesh: 'quick', ground: { at: 'lowest', moving: true }, wind: { ahead: [1, 0, 0] } })
  })
})
