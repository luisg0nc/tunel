import { describe, expect, it } from 'vitest'
import { readFlow, type ThroughFlow } from './study'

const EXAMPLE = `{
  "format": 1, "type": "through", "items": ["manifold"], "body": "air", "of_build": 12,
  "inlets":  [{ "name": "in", "faces": ["manifold/air/F1"], "speed_ms": 6 }],
  "outlets": [{ "name": "left", "faces": ["manifold/air/F4"], "pressure_pa": 0 },
              { "name": "right", "faces": ["manifold/air/F5"], "pressure_pa": 0 }],
  "air": { "density": 1.225, "viscosity": 1.5e-5 }, "mesh": "quick", "note": "" }`

const BASE = JSON.parse(EXAMPLE) as Record<string, any>
const text = (over: Record<string, unknown>): string => JSON.stringify({ ...BASE, ...over })
const inlet = (over: Record<string, unknown>) => ({ inlets: [{ ...BASE.inlets[0], ...over }] })
const outlet = (i: number, over: Record<string, unknown>) => ({ outlets: BASE.outlets.map((one: object, at: number) => (at === i ? { ...one, ...over } : one)) })
const through = (file: string): ThroughFlow => {
  const { flow, problems } = readFlow(file)
  expect(problems.filter((one) => one.severity === 'error')).toEqual([])
  expect(flow?.type).toBe('through')
  return flow as ThroughFlow
}

/** The problems of a file that is refused: every one has the code `study`, and the file is no flow. */
function errors(file: string): string[] {
  const { flow, problems } = readFlow(file)
  expect(flow).toBeNull()
  expect(problems.every((one) => one.code === 'study')).toBe(true)
  return problems.filter((one) => one.severity === 'error').map((one) => one.message)
}

/** The one problem a file has, which names `key`. */
function one(file: string, key: string): void {
  const found = errors(file)
  expect(found).toHaveLength(1)
  expect(found[0]).toContain(key)
}

describe('readFlow, through', () => {
  it("reads the plan's example whole, with no problem", () => {
    const { flow, problems } = readFlow(EXAMPLE)
    expect(problems).toEqual([])
    expect(flow).toEqual({
      type: 'through',
      items: ['manifold'],
      body: 'air',
      bodies: { manifold: 'air' },
      of_build: 12,
      builds: { manifold: 12 },
      inlets: [{ name: 'in', faces: ['manifold/air/F1'], speed_ms: 6, flow_m3s: null, pressure_pa: null }],
      outlets: [
        { name: 'left', faces: ['manifold/air/F4'], speed_ms: null, flow_m3s: null, pressure_pa: 0 },
        { name: 'right', faces: ['manifold/air/F5'], speed_ms: null, flow_m3s: null, pressure_pa: 0 }
      ],
      air: { density: 1.225, viscosity: 1.5e-5 },
      mesh: 'quick',
      note: ''
    })
  })

  it('fills the defaults: the air and the quick mesh', () => {
    const { air, mesh, ...rest } = BASE
    void air
    void mesh
    const flow = through(JSON.stringify(rest))
    expect(flow.air).toEqual({ density: 1.225, viscosity: 1.5e-5 })
    expect(flow.mesh).toBe('quick')
  })

  it('takes a face of the form @name as well as F<n>', () => {
    expect(through(text(inlet({ faces: ['manifold/air/@mouth'] }))).inlets[0]!.faces).toEqual(['manifold/air/@mouth'])
  })

  it('warns of an of_build that is not there, and says the first build taken; with one it says nothing', () => {
    const { of_build, ...rest } = BASE
    void of_build
    const { flow, problems } = readFlow(JSON.stringify(rest))
    expect((flow as ThroughFlow).of_build).toBeNull()
    expect(problems).toEqual([{ code: 'study', severity: 'warning', message: expect.stringContaining('no of_build') }])
    expect(readFlow(EXAMPLE).problems).toEqual([])
  })

  describe('of several parts', () => {
    const PARTS = {
      format: 1, type: 'through', items: ['duct', 'pipe'], body: 'air', of_build: { duct: 12, pipe: 4 },
      inlets: [{ name: 'in', faces: ['duct/air/F1'], speed_ms: 6 }],
      outlets: [{ name: 'out', faces: ['pipe/air/F2'], pressure_pa: 0 }]
    }
    const parts = (over: Record<string, unknown>): string => JSON.stringify({ ...PARTS, ...over })

    it('reads faces of any part, one body named for all, and the build of each', () => {
      const { flow, problems } = readFlow(parts({}))
      expect(problems).toEqual([])
      expect(flow).toMatchObject({
        items: ['duct', 'pipe'], body: 'air', bodies: { duct: 'air', pipe: 'air' }, of_build: 12, builds: { duct: 12, pipe: 4 },
        inlets: [{ faces: ['duct/air/F1'] }], outlets: [{ faces: ['pipe/air/F2'] }]
      })
    })

    it("takes each part's body where they differ, and holds each face to its part's", () => {
      const flow = through(parts({ body: { duct: 'air', pipe: 'bore' }, outlets: [{ name: 'out', faces: ['pipe/bore/F2'], pressure_pa: 0 }] }))
      expect(flow.bodies).toEqual({ duct: 'air', pipe: 'bore' })
      expect(flow.body).toBe('air')
      one(parts({ body: { duct: 'air', pipe: 'bore' } }), 'pipe/air/F2 is not of bore, the body of pipe')
    })

    it('refuses a body that leaves a part out, names one that is not a part, or is no name', () => {
      one(parts({ body: { duct: 'air' } }), 'body must name the body of each part: pipe has none.')
      one(parts({ body: { duct: 'air', pipe: 'air', hose: 'air' } }), 'body names hose, which is not in items.')
      one(parts({ body: { duct: 'air', pipe: 7 } }), 'body.pipe')
    })

    it('refuses a face of an item that is not one of the parts', () => {
      one(parts({ outlets: [{ name: 'out', faces: ['hose/air/F2'], pressure_pa: 0 }] }), '"hose/air/F2" is no face of duct or pipe')
    })

    it('refuses one of_build number for several parts, and warns of each part with no build named', () => {
      one(parts({ of_build: 12 }), 'of_build must name the build of each part, such as {"duct": 12, "pipe": 4}')
      one(parts({ of_build: { duct: 12, hose: 3 } }), 'of_build names hose, which is not in items.')
      one(parts({ of_build: { duct: 0 } }), 'of_build.duct must be a whole number of at least 1.')
      const { flow, problems } = readFlow(parts({ of_build: { duct: 12 } }))
      expect((flow as ThroughFlow).builds).toEqual({ duct: 12, pipe: null })
      expect(problems).toEqual([{ code: 'study', severity: 'warning', message: 'flow.json: no of_build for pipe: tunel took the build of pipe it first solves as the build its faces are of.' }])
    })

    it('refuses an of_build object for one part only where it names another item', () => {
      expect(through(text({ of_build: { manifold: 12 } })).of_build).toBe(12)
      one(text({ of_build: { duct: 12 } }), 'of_build names duct, which is not in items.')
    })
  })

  describe('each limit breached is one problem that names the key', () => {
    it('items: 1 to 4 parts, each once', () => {
      one(text({ items: [] }), 'items')
      one(text({ items: ['manifold', 'a', 'b', 'c', 'd'] }), 'items must be a list of 1 to 4 item ids')
      one(text({ items: 'manifold' }), 'items')
      one(text({ items: ['manifold', 'manifold'] }), 'listed twice')
    })

    it('body: a name of a part of the item, which the faces are of', () => {
      const { body, ...rest } = BASE
      void body
      one(JSON.stringify(rest), 'body')
      one(text({ body: 7 }), 'body')
      one(text({ body: 'a/b' }), 'body')
      // A face of another body is no face of this one.
      one(text({ body: 'shell' }), 'is not of shell')
    })

    it('of_build: a whole number of 1 or more', () => {
      one(text({ of_build: 0 }), 'of_build')
      one(text({ of_build: 1.5 }), 'of_build')
      one(text({ of_build: '12' }), 'of_build')
      expect(through(text({ of_build: 1 })).of_build).toBe(1)
    })

    it('inlets and outlets: 1 to 8 of each', () => {
      one(text({ inlets: [] }), 'inlets')
      one(text({ outlets: [] }), 'outlets')
      one(text({ inlets: 'in' }), 'inlets')
      const many = (n: number, at: number) => Array.from({ length: n }, (_, i) => ({ name: `i${i}`, faces: [`manifold/air/F${at + i}`], pressure_pa: 0 }))
      one(text({ inlets: many(9, 100) }), 'inlets')
      one(text({ outlets: many(9, 200) }), 'outlets')
      expect(through(text({ inlets: many(8, 100), outlets: many(8, 200).map((o) => ({ ...o, name: `o${o.name}` })) })).inlets).toHaveLength(8)
    })

    it('name: 1 to 40 characters on one line, and each name once among both', () => {
      one(text(inlet({ name: '' })), 'inlets[0].name')
      one(text(inlet({ name: 'x'.repeat(41) })), 'inlets[0].name')
      one(text(inlet({ name: 'a\nb' })), 'inlets[0].name')
      one(text(inlet({ name: 3 })), 'inlets[0].name')
      one(text(outlet(1, { name: 'left' })), '"left"')
      // An outlet may not take an inlet's name either.
      one(text(outlet(0, { name: 'in' })), '"in"')
      expect(through(text(inlet({ name: 'x'.repeat(40) }))).inlets[0]!.name).toHaveLength(40)
    })

    it('faces: 1 to 32 refs of the item and its body', () => {
      one(text(inlet({ faces: [] })), 'inlets[0].faces')
      one(text(inlet({ faces: 'manifold/air/F1' })), 'inlets[0].faces')
      one(text(inlet({ faces: ['manifold/air/F1x'] })), 'inlets[0].faces')
      one(text(inlet({ faces: ['other/air/F1'] })), 'is no face of manifold')
      one(text(inlet({ faces: [7] })), 'inlets[0].faces')
      const refs = (n: number) => Array.from({ length: n }, (_, i) => `manifold/air/F${100 + i}`)
      one(text(inlet({ faces: refs(33) })), 'inlets[0].faces')
      expect(through(text(inlet({ faces: refs(32) }))).inlets[0]!.faces).toHaveLength(32)
    })

    it('no face in two sets, and none twice in one, naming the face and the sets', () => {
      const found = errors(text(outlet(0, { faces: ['manifold/air/F1'] })))
      expect(found).toHaveLength(1)
      expect(found[0]).toContain('manifold/air/F1')
      expect(found[0]).toContain('in')
      expect(found[0]).toContain('left')
      one(text(inlet({ faces: ['manifold/air/F1', 'manifold/air/F1'] })), 'manifold/air/F1')
    })

    it('air and mesh as an outside study has them', () => {
      one(text({ mesh: 'coarse' }), 'mesh')
      one(text({ air: { density: 0.4, viscosity: 1.5e-5 } }), 'air.density')
      expect(through(text({ mesh: 'fine' })).mesh).toBe('fine')
    })

    it('note: at most 200 characters', () => {
      one(text({ note: 'x'.repeat(201) }), 'note')
    })
  })

  describe('what an opening gives', () => {
    it('an inlet: speed_ms over 0 and at most 102, flow_m3s over 0, or pressure_pa, and no other', () => {
      one(text(inlet({ speed_ms: 0 })), 'inlets[0].speed_ms')
      one(text(inlet({ speed_ms: 102.5 })), 'inlets[0].speed_ms')
      one(text(inlet({ speed_ms: '6' })), 'inlets[0].speed_ms')
      expect(through(text(inlet({ speed_ms: 102 }))).inlets[0]!.speed_ms).toBe(102)
      one(text(inlet({ speed_ms: undefined, flow_m3s: 0 })), 'inlets[0].flow_m3s')
      one(text(inlet({ speed_ms: undefined, flow_m3s: -1 })), 'inlets[0].flow_m3s')
      expect(through(text(inlet({ speed_ms: undefined, flow_m3s: 0.01 }))).inlets[0]).toMatchObject({ speed_ms: null, flow_m3s: 0.01, pressure_pa: null })
      one(text(inlet({ speed_ms: undefined, pressure_pa: 'high' })), 'inlets[0].pressure_pa')
      expect(through(text(inlet({ speed_ms: undefined, pressure_pa: 60 }))).inlets[0]).toMatchObject({ speed_ms: null, flow_m3s: null, pressure_pa: 60 })
    })

    it('an inlet with two of its three numbers, or none, says exactly one', () => {
      for (const over of [{ flow_m3s: 0.01 }, { pressure_pa: 10 }, { flow_m3s: 0.01, pressure_pa: 10 }]) {
        const found = errors(text(inlet(over)))
        expect(found).toHaveLength(1)
        expect(found[0]).toContain('inlets[0]')
        expect(found[0]).toContain('exactly one of speed_ms, flow_m3s or pressure_pa')
      }
      const none = errors(text(inlet({ speed_ms: undefined })))
      expect(none).toHaveLength(1)
      expect(none[0]).toContain('exactly one of speed_ms, flow_m3s or pressure_pa')
    })

    it('an outlet: pressure_pa or flow_m3s over 0, exactly one, and no speed', () => {
      expect(through(text(outlet(0, { pressure_pa: undefined, flow_m3s: 0.005 }))).outlets[0]).toMatchObject({ speed_ms: null, flow_m3s: 0.005, pressure_pa: null })
      one(text(outlet(0, { pressure_pa: undefined, flow_m3s: 0 })), 'outlets[0].flow_m3s')
      const both = errors(text(outlet(0, { flow_m3s: 0.005 })))
      expect(both).toHaveLength(1)
      expect(both[0]).toContain('outlets[0]')
      expect(both[0]).toContain('exactly one of pressure_pa or flow_m3s')
      const speed = errors(text(outlet(0, { speed_ms: 3 })))
      expect(speed[0]).toContain('outlets[0]')
      expect(speed[0]).toContain('exactly one of pressure_pa or flow_m3s')
      one(text(outlet(0, { pressure_pa: null })), 'outlets[0]')
    })

    it('pressure may be negative, and is a number of reason', () => {
      expect(through(text(outlet(0, { pressure_pa: -250 }))).outlets[0]!.pressure_pa).toBe(-250)
      one(text(outlet(0, { pressure_pa: 1e9 })), 'outlets[0].pressure_pa')
    })

    it('at least one opening must give a pressure, with nothing else wrong', () => {
      const none = text({ ...inlet({}), ...outlet(0, { pressure_pa: undefined, flow_m3s: 0.005 }), outlets: [{ name: 'left', faces: ['manifold/air/F4'], flow_m3s: 0.01178 }] })
      expect(errors(none)).toEqual(['flow.json: At least one opening must give a pressure.'])
    })

    it('one pressure at an inlet is enough, with every outlet a flow', () => {
      const file = text({ ...inlet({ speed_ms: undefined, pressure_pa: 80 }), outlets: [{ name: 'left', faces: ['manifold/air/F4'], flow_m3s: 0.01 }] })
      expect(through(file).inlets[0]!.pressure_pa).toBe(80)
    })

    it('flows at every opening are no sum to check: only the missing pressure is said', () => {
      const flows = (into: number, out: number) =>
        text({ inlets: [{ name: 'in', faces: ['manifold/air/F1'], flow_m3s: into }], outlets: [{ name: 'left', faces: ['manifold/air/F4'], flow_m3s: out }] })
      expect(errors(flows(0.0118, 0.0105))).toEqual(['flow.json: At least one opening must give a pressure.'])
    })

    it('fixed outflows are fine when the only pressure is at an inlet, and so is one pressure outlet among flows', () => {
      const flows = text({ ...inlet({ speed_ms: undefined, pressure_pa: 80 }), outlets: [{ name: 'left', faces: ['manifold/air/F4'], flow_m3s: 0.01 }, { name: 'right', faces: ['manifold/air/F5'], flow_m3s: 0.002 }] })
      expect(through(flows).outlets).toHaveLength(2)
      const one = text({ outlets: [{ name: 'left', faces: ['manifold/air/F4'], flow_m3s: 0.003 }, { name: 'right', faces: ['manifold/air/F5'], pressure_pa: 0 }] })
      expect(through(one).outlets).toHaveLength(2)
    })

    describe('air that would pass Mach 0.3 at an inlet', () => {
      // 6000 Pa over the lowest outlet pressure is 98.9 m/s in air of 1.225 kg/m3; 7000 Pa is 107 m/s.
      const driven = (pressure: number, outlets: Array<Record<string, unknown>> = [{ name: 'left', faces: ['manifold/air/F4'], pressure_pa: 0 }]) => text({ ...inlet({ speed_ms: undefined, pressure_pa: pressure }), outlets })

      it('is refused for a pressure inlet, with the speed and the pressure it comes from', () => {
        const found = errors(driven(7000))
        expect(found).toHaveLength(1)
        expect(found[0]).toBe('flow.json: inlets[0].pressure_pa: 7000 Pa over the lowest outlet pressure, 0 Pa, drives the air at about 107 m/s, past Mach 0.3 (102 m/s). Give a lower pressure.')
        expect(through(driven(6000)).inlets[0]!.pressure_pa).toBe(6000)
      })

      it('is held to the air as the file says it, and to the lowest pressure of the outlets that give one', () => {
        expect(errors(text({ ...inlet({ speed_ms: undefined, pressure_pa: 6000 }), air: { density: 0.5, viscosity: 1.5e-5 } }))[0]).toContain('about 155 m/s')
        // A lower outlet makes the drop larger; an outlet that gives a flow is no pressure to count.
        const two = [{ name: 'left', faces: ['manifold/air/F4'], pressure_pa: 0 }, { name: 'right', faces: ['manifold/air/F5'], pressure_pa: -2000 }]
        expect(errors(driven(6000, two))[0]).toContain('over the lowest outlet pressure, -2000 Pa')
        const flows = [{ name: 'left', faces: ['manifold/air/F4'], flow_m3s: 0.01 }]
        expect(through(driven(60000, flows)).inlets[0]!.pressure_pa).toBe(60000)
      })

      it('is no refusal where the inlet is not above the outlets', () => {
        expect(through(driven(-5000)).inlets[0]!.pressure_pa).toBe(-5000)
      })

      it('says each inlet that is too fast', () => {
        const two = text({
          inlets: [{ name: 'a', faces: ['manifold/air/F1'], pressure_pa: 8000 }, { name: 'b', faces: ['manifold/air/F2'], pressure_pa: 9000 }],
          outlets: [{ name: 'left', faces: ['manifold/air/F4'], pressure_pa: 0 }]
        })
        const found = errors(two)
        expect(found).toHaveLength(2)
        expect(found[0]).toContain('inlets[0]')
        expect(found[1]).toContain('inlets[1]')
      })
    })

    it('a flow that is not at every opening is no sum to check', () => {
      const file = text({ outlets: [{ name: 'left', faces: ['manifold/air/F4'], pressure_pa: 0 }, { name: 'right', faces: ['manifold/air/F5'], flow_m3s: 99 }] })
      expect(through(file).outlets).toHaveLength(2)
    })
  })

  describe('what each type has', () => {
    it('refuses wind, ground and reference in a through study, naming the key', () => {
      for (const [key, value] of [['wind', { speed_ms: 5, ahead: [1, 0, 0] }], ['ground', { at: 'lowest' }], ['reference', { area_mm2: null, length_mm: null }]] as const) {
        const found = errors(text({ [key]: value }))
        expect(found).toHaveLength(1)
        expect(found[0]).toContain(key)
        expect(found[0]).toContain('through')
      }
    })

    it('refuses inlets, outlets, body and of_build in an outside study, naming the key', () => {
      const outside = { format: 1, items: ['body'], wind: { speed_ms: 10, ahead: [1, 0, 0] } }
      for (const [key, value] of [['inlets', BASE.inlets], ['outlets', BASE.outlets], ['body', 'air'], ['of_build', 3]] as const) {
        const found = errors(JSON.stringify({ ...outside, [key]: value }))
        expect(found).toHaveLength(1)
        expect(found[0]).toContain(key)
        expect(found[0]).toContain('outside')
      }
      // An outside study that says its type does the same.
      expect(errors(JSON.stringify({ ...outside, type: 'outside', inlets: BASE.inlets }))[0]).toContain('inlets')
    })

    it('does not warn of the keys of the other type as unknown: it refuses them', () => {
      const { problems } = readFlow(text({ wind: { speed_ms: 5, ahead: [1, 0, 0] } }))
      expect(problems.filter((one) => one.message.includes('is not a key tunel knows'))).toEqual([])
    })

    it('warns of a key neither type knows, and still reads the file', () => {
      const { flow, problems } = readFlow(text({ colour: 'red' }))
      expect(flow).not.toBeNull()
      expect(problems.map((one) => one.message)).toEqual([expect.stringContaining('colour is not a key tunel knows.')])
    })

    it('refuses a type that is neither, in words', () => {
      expect(errors(text({ type: 'inside' }))).toEqual(['flow.json: type must be "outside" or "through".'])
    })

    it('reports each of several faults, not the first only', () => {
      expect(errors(text({ mesh: 'coarse', items: [], ...inlet({ speed_ms: 0 }) })).length).toBe(3)
    })
  })
})
