// @vitest-environment jsdom
import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLayer } from './layer'
import { KEPT_RESULT, KEPT_THROUGH, shown, throughShown, uiRig } from './testUi'

// jsdom draws on no canvas, and says so at length when asked for one.
beforeEach(() => vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null))
afterEach(() => vi.restoreAllMocks())

type Rig = ReturnType<typeof uiRig>

async function drawn(rig: Rig = uiRig(), attach = createLayer(rig.host)) {
  const at = rig.attach(attach)
  await vi.waitFor(() => expect(at.group.children.length).toBeGreaterThan(0))
  return { ...at, rig }
}

const named = (group: THREE.Object3D, name: string): THREE.Object3D => {
  const found = group.getObjectByName(name)
  if (!found) throw new Error(`nothing is named ${name}`)
  return found
}

const labels = (group: THREE.Object3D): string[] => {
  const found: string[] = []
  group.traverse((one) => {
    if (one.name === 'chip') found.push(one.userData.text as string)
  })
  return found
}

const boxOf = (object: THREE.Object3D): THREE.Box3 => {
  object.updateWorldMatrix(true, true)
  return new THREE.Box3().setFromObject(object, true)
}

/** The arrow's two ends, as it was made. */
const ends = (arrow: THREE.Object3D): { from: THREE.Vector3; to: THREE.Vector3 } => {
  const { from, to } = arrow.userData as { from: number[]; to: number[] }
  return { from: new THREE.Vector3(...from), to: new THREE.Vector3(...to) }
}

// The result's length is 4200 mm, its air moves along -x, and the forces' centre is (1900, 0, 310).
const LENGTH = 4200

describe('the wind', () => {
  it('is an arrow ahead of the items, along the way the air moves, with its speed', async () => {
    const { group } = await drawn()
    const wind = named(group, 'wind')
    const { from, to } = ends(named(wind, 'arrow'))
    // The air moves along -x, so ahead of the items is +x of them, and the arrow points back at them.
    expect(to.x).toBeCloseTo(1900 + 0.7 * LENGTH, 3)
    expect(from.x).toBeCloseTo(to.x + 0.3 * LENGTH, 3)
    expect(to.clone().sub(from).normalize().toArray()).toEqual([-1, 0, 0].map((n) => expect.closeTo(n, 6)))
    expect(to.y).toBeCloseTo(0, 6)
    expect(to.z).toBeCloseTo(310, 6)
    expect(labels(wind)).toEqual(['100 km/h'])
  })

  it('follows a wind that is turned', async () => {
    const rig = uiRig()
    rig.shown = shown(3, {}, { ...KEPT_RESULT, wind: { speed_ms: 10, direction: [0, 0, -1] } })
    const { group } = await drawn(rig)
    const { from, to } = ends(named(named(group, 'wind'), 'arrow'))
    expect(to.clone().sub(from).normalize().z).toBeCloseTo(-1, 6)
    expect(from.z).toBeGreaterThan(to.z)
    expect(labels(named(group, 'wind'))).toEqual(['36 km/h'])
  })
})

describe('the ground', () => {
  it('is a grid across the way up, at its offset along up, under the forces', async () => {
    const { group } = await drawn()
    const grid = named(named(group, 'ground'), 'grid') as THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>
    const at = grid.geometry.getAttribute('position')
    expect(at.count).toBe(2 * 2 * 13)
    for (let i = 0; i < at.count; i++) expect(at.getZ(i)).toBeCloseTo(-40, 4)
    const box = boxOf(grid)
    expect((box.min.x + box.max.x) / 2).toBeCloseTo(1900, 3)
    expect(box.max.x - box.min.x).toBeCloseTo(12 * (LENGTH / 4), 3)
    expect(grid.material.transparent).toBe(true)
    expect(grid.material.opacity).toBeLessThan(0.6)
  })

  it('is not there for free air', async () => {
    const rig = uiRig()
    rig.shown = shown(3, {}, { ...KEPT_RESULT, ground: null })
    const { group } = await drawn(rig)
    expect(group.getObjectByName('ground')).toBeUndefined()
  })

  it('lies across a way up that is not z', async () => {
    const rig = uiRig()
    rig.shown = shown(3, {}, { ...KEPT_RESULT, up: [0, 1, 0], ground: { offset_mm: 100, moving: true } })
    const { group } = await drawn(rig)
    const at = (named(named(group, 'ground'), 'grid') as THREE.LineSegments).geometry.getAttribute('position')
    for (let i = 0; i < at.count; i++) expect(at.getY(i)).toBeCloseTo(100, 4)
  })
})

describe('the forces', () => {
  it("is an arrow from each item's centre of force, along the force, the strongest at 0.35 of the length, with its size", async () => {
    const { group } = await drawn()
    const body = named(group, 'force:body')
    const { from, to } = ends(named(body, 'arrow'))
    expect(from.toArray()).toEqual([1800, 0, 300])
    // The body's force is the strongest: (-250.2, 0.4, -60).
    expect(to.clone().sub(from).length()).toBeCloseTo(0.35 * LENGTH, 3)
    const along = to.clone().sub(from).normalize()
    expect(along.x).toBeLessThan(-0.95)
    expect(along.z).toBeLessThan(0)
    expect(labels(body)).toEqual(['body 257 N'])
  })

  it('draws a weaker force shorter, in proportion', async () => {
    const { group } = await drawn()
    const a = ends(named(named(group, 'force:body'), 'arrow'))
    const b = ends(named(named(group, 'force:wing'), 'arrow'))
    const ratio = b.to.clone().sub(b.from).length() / a.to.clone().sub(a.from).length()
    expect(ratio).toBeCloseTo(Math.hypot(60, 0.4, 28) / Math.hypot(250.2, 0.4, 60), 3)
  })

  it('draws no force that is none', async () => {
    const rig = uiRig()
    const items = structuredClone(KEPT_RESULT.forces.items)
    items.wing!.force_n = [0, 0, 0]
    rig.shown = shown(3, {}, { ...KEPT_RESULT, forces: { ...KEPT_RESULT.forces, items } })
    const { group } = await drawn(rig)
    expect(group.getObjectByName('force:wing')).toBeUndefined()
    expect(group.getObjectByName('force:body')).toBeDefined()
  })

  it('is solid fills in the accent, drawn over everything and never picked', async () => {
    const { group } = await drawn()
    const arrow = named(named(group, 'force:body'), 'arrow')
    for (const mesh of arrow.children as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[]) {
      expect(mesh.material.depthTest).toBe(false)
      expect(mesh.renderOrder).toBeGreaterThan(100)
      expect(mesh.material.color.getHexString()).toBe('f5c400')
    }
    const hits: THREE.Intersection[] = []
    ;(arrow.children[0] as THREE.Mesh).raycast(new THREE.Raycaster(), hits)
    expect(hits).toEqual([])
  })

  it('has the length it needs when the result gives none', async () => {
    const rig = uiRig()
    rig.shown = shown(3, {}, { ...KEPT_RESULT, reference: { ...KEPT_RESULT.reference, length_mm: 0 } })
    const { group } = await drawn(rig)
    const { from, to } = ends(named(named(group, 'force:body'), 'arrow'))
    expect(to.clone().sub(from).length()).toBeCloseTo(350, 3)
  })
})

describe('the openings of air through a part', () => {
  const through = (more: Parameters<typeof throughShown>[3] = {}): Rig => {
    const rig = uiRig()
    rig.shown = throughShown(3, {}, KEPT_THROUGH, more)
    return rig
  }
  // The centres are (0, 0, 50), (400, -50, 50) and (400, 50, 50): the furthest apart are 403 mm, so each arrow is 0.25 of that.
  const LONG = 0.25 * Math.hypot(400, 50)

  it('has an arrow for each opening, named, and none of the wind, the ground or the forces', async () => {
    const { group } = await drawn(through())
    expect(group.children.map((one) => one.name)).toEqual(['opening:in', 'opening:left', 'opening:right'])
    for (const name of ['wind', 'ground', 'force:body']) expect(group.getObjectByName(name)).toBeUndefined()
    expect(labels(group)).toEqual(['in 11.8 l/s', 'left 6.13 l/s', 'right 5.65 l/s'])
  })

  it('points an inlet into the part, ending at its middle, and an outlet out of it, from its middle', async () => {
    const { group } = await drawn(through())
    const inlet = ends(named(named(group, 'opening:in'), 'arrow'))
    expect(inlet.to.toArray()).toEqual([0, 0, 50])
    expect(inlet.to.clone().sub(inlet.from).length()).toBeCloseTo(LONG, 3)
    // The inlet faces out along -x, so what comes in goes along +x.
    expect(inlet.to.clone().sub(inlet.from).normalize().x).toBeCloseTo(1, 6)
    const outlet = ends(named(named(group, 'opening:left'), 'arrow'))
    expect(outlet.from.toArray()).toEqual([400, -50, 50])
    expect(outlet.to.clone().sub(outlet.from).normalize().y).toBeCloseTo(-1, 6)
    expect(outlet.to.clone().sub(outlet.from).length()).toBeCloseTo(LONG, 3)
  })

  it('draws the label at the arrow\'s free end: the tail of what comes in, the head of what goes out', async () => {
    const { group } = await drawn(through())
    const chipOf = (name: string): THREE.Vector3 => (named(group, `opening:${name}`).getObjectByName('chip') as THREE.Sprite).position
    expect(chipOf('in').x).toBeCloseTo(-LONG, 3)
    expect(chipOf('left').y).toBeCloseTo(-50 - LONG, 3)
  })

  it('draws the inlets in ink and the outlets in the accent, as solid fills over everything', async () => {
    const { group } = await drawn(through())
    const colour = (name: string): string => ((named(named(group, `opening:${name}`), 'arrow').children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>).material.color.getHexString())
    expect(colour('in')).toBe('1d1b18')
    expect(colour('left')).toBe('f5c400')
    const mesh = named(named(group, 'opening:in'), 'arrow').children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>
    expect(mesh.material.depthTest).toBe(false)
  })

  it('draws only the label for an opening whose faces face apart, at its middle', async () => {
    const rig = through()
    rig.shown.through!.places[1]!.normal = null
    const { group } = await drawn(rig)
    const left = named(group, 'opening:left')
    expect(left.getObjectByName('arrow')).toBeUndefined()
    expect((left.getObjectByName('chip') as THREE.Sprite).position.toArray()).toEqual([400, -50, 50])
  })

  it('sizes a single opening by its own area, and a name it has no place for is not drawn', async () => {
    const rig = through()
    rig.shown.through!.places = [rig.shown.through!.places[0]!]
    const { group } = await drawn(rig)
    expect(group.children.map((one) => one.name)).toEqual(['opening:in'])
    const { from, to } = ends(named(named(group, 'opening:in'), 'arrow'))
    expect(to.clone().sub(from).length()).toBeCloseTo(0.25 * 4 * Math.sqrt(1963.5), 3)
  })

  it('reads again for another build, and draws a study that turns from one shape to the other', async () => {
    const rig = through()
    const { group } = await drawn(rig)
    rig.shown = shown(4)
    rig.built(4)
    await vi.waitFor(() => expect(group.getObjectByName('wind')).toBeDefined())
    expect(group.getObjectByName('opening:in')).toBeUndefined()
    rig.shown = throughShown(5)
    rig.built(5)
    await vi.waitFor(() => expect(group.getObjectByName('opening:in')).toBeDefined())
    expect(group.getObjectByName('wind')).toBeUndefined()
  })

  it('has the probe on the skin of the part, and says its pressure in Pa', async () => {
    const rig = through()
    const { group } = await drawn(rig)
    rig.probed = { cp: null, pa: 41.2, shear_pa: 1.3, node: 'manifold', point: [100, 0, 100], t: 4900 }
    rig.move('s1/manifold', null, 100)
    await vi.waitFor(() => expect(labels(group)).toContain('41.2 Pa, shear 1.3 Pa'))
  })
})

describe('what it reads', () => {
  it('asks for the build its scene says, and again when the scene says another', async () => {
    const { rig, group } = await drawn()
    expect(rig.calls).toEqual([['study', { item: 's1', build: 3 }]])
    rig.shown = shown(4)
    rig.built(4)
    await vi.waitFor(() => expect(rig.calls).toHaveLength(2))
    expect(rig.calls[1]).toEqual(['study', { item: 's1', build: 4 }])
    expect(group.children.length).toBeGreaterThan(0)
  })

  it('draws nothing for a scene with no build, and nothing of an older build for one that cannot be read', async () => {
    const { rig, group } = await drawn()
    rig.built(null)
    await vi.waitFor(() => expect(group.children).toHaveLength(0))
    rig.fails = true
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    rig.built(5)
    await vi.waitFor(() => expect(error).toHaveBeenCalled())
    expect(group.children).toHaveLength(0)
  })

  it('does not wait for a second look at the same build', async () => {
    const rig = uiRig()
    const attach = createLayer(rig.host)
    await drawn(rig, attach)
    const again = rig.attach(attach)
    // Drawn at once from what was read, with no answer to wait for.
    expect(again.group.children.length).toBeGreaterThan(0)
  })

  it('draws a new answer in place of the old, and tells the scene', async () => {
    const { rig } = await drawn()
    const before = rig.redraws
    rig.shown = shown(4)
    rig.built(4)
    await vi.waitFor(() => expect(rig.redraws).toBeGreaterThan(before))
  })

  it('draws nothing for a build that is no good one', async () => {
    const rig = uiRig()
    rig.shown = { drawn: null, outOfDate: null }
    const at = rig.attach(createLayer(rig.host))
    await vi.waitFor(() => expect(rig.calls).toHaveLength(1))
    expect(at.group.children).toHaveLength(0)
  })
})

describe('an alternate content', () => {
  it('has no arrows, and asks for nothing', () => {
    const rig = uiRig()
    rig.alternate = 'wire'
    const { group, detach } = rig.attach(createLayer(rig.host))
    expect(group.children).toHaveLength(0)
    expect(rig.calls).toEqual([])
    expect(rig.listening()).toBe(0)
    detach()
  })
})

describe('the probe', () => {
  const answer = (t: number, point: [number, number, number] = [1500, 0, 5000 - t]) => ({ cp: -0.42, pa: -196, shear_pa: 1.3, node: 'body', point, t })
  const probes = (rig: Rig): unknown[] => rig.calls.filter(([op]) => op === 'probe').map(([, body]) => body)
  /** The words of the probe's label, if there is one: it is the chip that says Cp. */
  const said = (group: THREE.Object3D): string[] => labels(group).filter((text) => text.startsWith('Cp '))

  it('asks of the ray when the pointer is over an item\'s skin, and says the values at the point', async () => {
    const { rig, group } = await drawn()
    // Past the end of the arrows: the body's force reaches back to about x = 370.
    rig.probed = answer(4900, [100, 0, 100])
    rig.move('s1/body', null, 100)
    await vi.waitFor(() => expect(said(group)).toEqual(['Cp -0.42, -196 Pa, shear 1.3 Pa']))
    expect(probes(rig)).toEqual([{ study: 's1', build: 3, ray: { origin: [100, 0, 5000], direction: [0, 0, -1] }, node: 'body' }])
    expect(group.children.filter((one) => one.name === 'chip').at(-1)!.position.toArray()).toEqual([100, 0, 100])
  })

  // Review Focus 4: the ground's grid and the arrows are not picked, so a pointer over one has no skin to ask of.
  it('asks nothing for a pointer that is on no skin, as over the ground\'s grid, and shows nothing', async () => {
    const { rig, group } = await drawn()
    rig.probed = answer(4900, [1500, 0, 100])
    rig.move(null, null, 1500)
    rig.move('s1/F3', null, 1500)
    await new Promise((done) => setTimeout(done, 120))
    expect(probes(rig)).toEqual([])
    expect(said(group)).toEqual([])
  })

  it('shows nothing where one of its own arrows is in front of the skin the ray meets, and the values where it is behind', async () => {
    const { rig, group } = await drawn()
    // The body's force runs from (1800, 0, 300) back along -x, a little down: the ray at x = 1500 meets it near z = 300.
    rig.probed = answer(4900, [1500, 0, 100])
    rig.move('s1/body', null, 1500)
    await vi.waitFor(() => expect(probes(rig)).toHaveLength(1))
    await new Promise((done) => setTimeout(done, 20))
    expect(said(group)).toEqual([])
    // A skin at 1000 mm up is over the arrow.
    rig.probed = answer(4000, [1500, 0, 1000])
    rig.move('s1/body', null, 1500)
    await vi.waitFor(() => expect(said(group)).toHaveLength(1), { timeout: 2000 })
  })

  it('is taken off with the layer, label and all', async () => {
    const { rig, group, detach } = await drawn()
    rig.probed = answer(4000, [1500, 0, 1000])
    rig.move('s1/body', null, 1500)
    await vi.waitFor(() => expect(said(group)).toHaveLength(1))
    detach()
    expect(group.children).toHaveLength(0)
    expect(rig.pointers.size).toBe(0)
  })
})

describe('the friction alternate', () => {
  it('has no arrows, a target of the skin\'s box, and asks of the ray when the pointer is on it', async () => {
    const rig = uiRig()
    rig.alternate = 'friction'
    rig.box = { min: [0, 0, 0], max: [250, 100, 100] }
    rig.probed = { cp: 0.12, pa: 58.7, shear_pa: 3.2, node: 'wing', point: [200, 50, 100], t: 4900 }
    const { group } = rig.attach(createLayer(rig.host))
    await vi.waitFor(() => expect(rig.targets.size).toBe(1))
    const [hit] = [...rig.targets] as THREE.Mesh[]
    expect(group.children).toEqual([hit])
    // The target covers the skin's box, and is not drawn.
    const box = new THREE.Box3().setFromObject(hit)
    expect(box.min.toArray().every((n, k) => n <= [0, 0, 0][k]!)).toBe(true)
    expect(box.max.toArray().every((n, k) => n >= [250, 100, 100][k]!)).toBe(true)
    expect((hit.material as THREE.Material).visible).toBe(false)
    expect(rig.calls).toEqual([['skinBox', { study: 's1', build: 3 }]])
    rig.move(null, hit, 200)
    await vi.waitFor(() => expect(labels(group)).toEqual(['Cp 0.12, 58.7 Pa, shear 3.2 Pa']))
    expect(rig.calls.at(-1)).toEqual(['probe', { study: 's1', build: 3, ray: { origin: [200, 0, 5000], direction: [0, 0, -1] } }])
  })

  it('has nothing to hear the pointer by for a build with no skin, and no probe then', async () => {
    const rig = uiRig()
    rig.alternate = 'friction'
    const { group } = rig.attach(createLayer(rig.host))
    await vi.waitFor(() => expect(rig.calls).toHaveLength(1))
    await new Promise((done) => setTimeout(done, 20))
    expect(rig.targets.size).toBe(0)
    expect(group.children).toHaveLength(0)
  })

  it('takes its target and its words off with the layer, and frees the target', async () => {
    const rig = uiRig()
    rig.alternate = 'friction'
    rig.box = { min: [0, 0, 0], max: [250, 100, 100] }
    const { group, detach } = rig.attach(createLayer(rig.host))
    await vi.waitFor(() => expect(rig.targets.size).toBe(1))
    const [hit] = [...rig.targets] as THREE.Mesh[]
    const freed = vi.spyOn(hit.geometry, 'dispose')
    detach()
    expect(rig.targets.size).toBe(0)
    expect(group.children).toHaveLength(0)
    expect(freed).toHaveBeenCalled()
    expect(rig.pointers.size).toBe(0)
  })

  it('draws no arrow, and the flow lines have no layer at all', async () => {
    const rig = uiRig()
    rig.alternate = 'lines'
    const { group } = rig.attach(createLayer(rig.host))
    expect(group.children).toHaveLength(0)
    expect(rig.listening()).toBe(0)
    expect(rig.calls).toEqual([])
  })
})

describe('letting go', () => {
  it('takes the arrows off and listens to nothing more', async () => {
    const { group, detach, rig } = await drawn()
    expect(rig.listening()).toBeGreaterThan(0)
    detach()
    expect(group.children).toHaveLength(0)
    expect(rig.listening()).toBe(0)
    rig.built(9)
    expect(group.children).toHaveLength(0)
  })

  it('frees what it made', async () => {
    const { group, detach } = await drawn()
    const geometries: THREE.BufferGeometry[] = []
    group.traverse((one) => {
      const { geometry } = one as THREE.Mesh
      if (geometry && !(one as THREE.Sprite).isSprite) geometries.push(geometry)
    })
    const freed = geometries.map((one) => vi.spyOn(one, 'dispose'))
    detach()
    expect(freed.length).toBeGreaterThan(0)
    for (const spy of freed) expect(spy).toHaveBeenCalled()
  })

  it('does not draw an answer that comes after it was let go', async () => {
    const rig = uiRig()
    const at = rig.attach(createLayer(rig.host))
    at.detach()
    await new Promise((done) => setTimeout(done, 20))
    expect(at.group.children).toHaveLength(0)
  })
})

describe('its sizes', () => {
  it('keep the words and the dots the same size on screen, whatever the camera is', async () => {
    const { group } = await drawn()
    const chip = named(group, 'wind').getObjectByName('chip') as THREE.Sprite
    expect(chip.onBeforeRender).toBeTypeOf('function')
    expect(chip.frustumCulled).toBe(false)
  })
})
