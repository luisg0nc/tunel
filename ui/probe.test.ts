import type { Vec3 } from '@molda/sdk'
import type { Layer, LayerPointer } from '@molda/sdk/ui'
import { Group, Object3D } from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProbeAnswer } from '../main/probe'
import { attachProbe, probeWords, type ProbeAsk } from './probe'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const found = (point: Vec3, more: Partial<ProbeAnswer> = {}): ProbeAnswer => ({ cp: -0.4213, pa: -196.4, shear_pa: 1.304, node: 'body', point, t: 400, ...more })
const RAY = { origin: [0, 0, 500], direction: [0, 0, -1] }

interface Options {
  alternate?: string | null
  answer?: (body: ProbeAsk) => Promise<ProbeAnswer | null>
  /** The layer's own objects that are in front, as far as the pointer's ray is concerned: the distance, or null. */
  front?: (t: number) => boolean
}

/** A layer of `s1` with the probe on it, drawing build 4, whose answers are the test's to give. */
function probed({ alternate = null, answer = async ({ ray }) => found([ray.origin[0]!, 0, 100]), front = () => false }: Options = {}) {
  const listeners = new Set<(e: LayerPointer) => void>()
  const layer: Layer = {
    group: new Group(),
    onPointer: (fn) => (listeners.add(fn), () => void listeners.delete(fn)),
    targets: { add: () => {}, remove: () => {} },
    redraw: vi.fn()
  }
  const asked: ProbeAsk[] = []
  const drawn = { build: 4 as number | null }
  const disposed: Object3D[] = []
  const target = new Object3D()
  const detach = attachProbe(layer, {
    study: 's1',
    alternate,
    nodes: () => ['body', 'wing'],
    target: alternate === null ? null : target,
    build: () => drawn.build,
    ask: (body) => (asked.push(body), answer(body)),
    behind: (_ray, t) => front(t),
    label: (text, at) => {
      const object = new Object3D()
      object.userData = { text }
      object.position.set(...at)
      return object
    },
    dispose: (object) => void disposed.push(object)
  })
  const send = (type: LayerPointer['type'], ref: string | null, point: Vec3 | null, on: Object3D | null = null, x = 0): void => {
    const ray = { origin: [x, 0, 500] as Vec3, direction: RAY.direction as Vec3 }
    for (const fn of listeners) fn({ type, ref, point, target: on, ray } as LayerPointer)
  }
  return {
    layer,
    asked,
    drawn,
    disposed,
    detach,
    listeners,
    target,
    send,
    /** The pointer is over the skin of `node` at x: what a main content's pick says. */
    over: (x: number, node = 'body') => send('move', `s1/${node}`, [x, 0, 100], null, x),
    /** The pointer is over the box a friction alternate listens by. */
    inBox: (x: number) => send('move', null, null, target, x),
    leave: () => send('move', null, null),
    labels: () => layer.group.children.map((one) => one.userData.text as string),
    pass: (ms = 0) => vi.advanceTimersByTimeAsync(ms)
  }
}

describe('the words', () => {
  it('say the pressure coefficient, the pressure and the wall shear, three figures of each', () => {
    expect(probeWords({ cp: -0.4213, pa: -196.4, shear_pa: 1.304 })).toBe('Cp -0.421, -196 Pa, shear 1.3 Pa')
    expect(probeWords({ cp: 1.25, pa: 7, shear_pa: null })).toBe('Cp 1.25, 7 Pa')
    expect(probeWords({ cp: 1, pa: 0, shear_pa: 0 })).toBe('Cp 1, 0 Pa, shear 0 Pa')
    // A study of air through a part has no coefficient: its pressure is in Pa alone.
    expect(probeWords({ cp: null, pa: 41.23, shear_pa: 1.304 })).toBe('41.2 Pa, shear 1.3 Pa')
    expect(probeWords({ cp: null, pa: -12, shear_pa: null })).toBe('-12 Pa')
    expect(probeWords({ cp: 0.00012345, pa: 12345.6, shear_pa: 0.5 })).toBe('Cp 0.000123, 12300 Pa, shear 0.5 Pa')
  })
})

describe('the probe on the main content', () => {
  it('draws the words at the point of the skin, and asks of the build drawn, the ray and the item the pick was on', async () => {
    const p = probed()
    p.over(5)
    await p.pass()
    expect(p.asked).toEqual([{ study: 's1', build: 4, ray: { origin: [5, 0, 500], direction: [0, 0, -1] }, node: 'body' }])
    expect(p.labels()).toEqual(['Cp -0.421, -196 Pa, shear 1.3 Pa'])
    expect(p.layer.group.children[0]!.position.toArray()).toEqual([5, 0, 100])
    expect(p.layer.redraw).toHaveBeenCalled()
  })

  it('asks at most 20 times a second, with one question out at a time, of where the pointer ended', async () => {
    const waiting: Array<() => void> = []
    const p = probed({ answer: ({ ray }) => new Promise((done) => waiting.push(() => done(found([ray.origin[0]!, 0, 100])))) })
    p.over(1)
    await p.pass(200)
    p.over(2)
    p.over(3)
    await p.pass(200)
    expect(p.asked).toHaveLength(1)
    waiting[0]!()
    await p.pass(200)
    expect(p.asked.map((one) => one.ray.origin[0])).toEqual([1, 3])
  })

  // Review Focus 4: what the pointer is on that is no skin gives nothing, and never a value from the nearest skin.
  it.each<[string, (p: ReturnType<typeof probed>) => void]>([
    ['the ground\'s grid or an arrow, which a pick says nothing of', (p) => p.send('move', null, [3, 0, 3])],
    ['nothing at all', (p) => p.leave()],
    ['a ref that is no item of the study', (p) => p.send('move', 's1/F3', [5, 0, 100])],
    ['a ref of another study', (p) => p.send('move', 's2/body', [5, 0, 100])],
    ['a press let go off it', (p) => p.send('up', null, null)]
  ])('shows nothing, and asks nothing, over %s', async (_what, goes) => {
    const p = probed()
    p.over(5)
    await p.pass()
    const label = p.layer.group.children[0]!
    goes(p)
    expect(p.labels()).toEqual([])
    expect(p.disposed).toEqual([label])
    await p.pass(500)
    expect(p.asked).toHaveLength(1)
  })

  it('does not ask at all for what is no skin, from the start', async () => {
    const p = probed()
    p.send('move', null, [3, 0, 3])
    p.send('move', 's1/F3', [3, 0, 3])
    await p.pass(500)
    expect(p.asked).toEqual([])
  })

  it('shows nothing where one of the layer\'s own arrows is in front of the skin, and the words where it is behind', async () => {
    let t = 400
    const p = probed({ front: (hit) => hit > t })
    // An arrow at 300 along the ray is nearer than a skin at 400.
    t = 300
    p.over(1)
    await p.pass(100)
    expect(p.asked).toHaveLength(1)
    expect(p.labels()).toEqual([])
    // At 450 it is behind the skin.
    t = 450
    p.over(2)
    await p.pass(100)
    expect(p.labels()).toHaveLength(1)
  })

  it('keeps the words through a press and a release on the skin', async () => {
    const p = probed()
    p.over(5)
    await p.pass()
    p.send('down', 's1/body', [5, 0, 100])
    p.send('up', 's1/body', [5, 0, 100])
    expect(p.labels()).toHaveLength(1)
  })

  it('draws nothing for an answer that comes after the pointer has gone, nor of a build no longer drawn', async () => {
    let answer!: () => void
    const p = probed({ answer: ({ ray }) => new Promise((done) => (answer = () => done(found([ray.origin[0]!, 0, 100])))) })
    p.over(1)
    await p.pass()
    p.leave()
    answer()
    await p.pass(100)
    expect(p.labels()).toEqual([])
    p.over(2)
    await p.pass(100)
    p.drawn.build = 5
    answer()
    await p.pass(100)
    expect(p.labels()).toEqual([])
  })

  it('takes the words away for no skin under the ray, and for a question that fails', async () => {
    let next: () => Promise<ProbeAnswer | null> = async () => found([1, 0, 100])
    const p = probed({ answer: () => next() })
    p.over(1)
    await p.pass(100)
    expect(p.labels()).toHaveLength(1)
    next = async () => null
    p.over(2)
    await p.pass(100)
    expect(p.labels()).toEqual([])
    next = async () => found([1, 0, 100])
    p.over(1)
    await p.pass(100)
    next = () => Promise.reject(new Error('no'))
    p.over(2)
    await p.pass(100)
    expect(p.labels()).toEqual([])
  })

  it('asks nothing while no build is drawn', async () => {
    const p = probed()
    p.drawn.build = null
    p.over(1)
    await p.pass(100)
    expect(p.asked).toEqual([])
  })

  it('hears nothing once taken off', async () => {
    const p = probed()
    p.over(1)
    await p.pass()
    p.over(2)
    p.detach()
    await p.pass(500)
    expect(p.listeners.size).toBe(0)
    expect(p.asked).toHaveLength(1)
    expect(p.labels()).toEqual([])
  })
})

describe('the probe on friction', () => {
  it('hears the pointer by its target alone, and asks of the ray with no item named', async () => {
    const p = probed({ alternate: 'friction' })
    p.inBox(7)
    await p.pass()
    expect(p.asked).toEqual([{ study: 's1', build: 4, ray: { origin: [7, 0, 500], direction: [0, 0, -1] } }])
    expect(p.labels()).toEqual(['Cp -0.421, -196 Pa, shear 1.3 Pa'])
  })

  it('shows nothing off the target, and ignores a pointer over what is the skin of the main content', async () => {
    const p = probed({ alternate: 'friction' })
    p.over(5)
    p.leave()
    await p.pass(500)
    expect(p.asked).toEqual([])
    p.inBox(5)
    await p.pass(100)
    expect(p.labels()).toHaveLength(1)
    p.leave()
    expect(p.labels()).toEqual([])
  })

  it('shows nothing where the ray meets no skin inside the box', async () => {
    const p = probed({ alternate: 'friction', answer: async () => null })
    p.inBox(5)
    await p.pass(100)
    expect(p.asked).toHaveLength(1)
    expect(p.labels()).toEqual([])
  })
})
