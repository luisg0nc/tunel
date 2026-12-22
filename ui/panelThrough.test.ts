// @vitest-environment jsdom
import { KIT_CLASSES, THEME_TOKENS } from '@molda/sdk/ui'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ThroughChanges, ThroughSide } from '../main/diff'
import { resultPanel } from './panel'
import { KEPT_THROUGH, throughShown, uiRig, viewContext } from './testUi'

async function mounted(rig = uiRig(), view = viewContext()) {
  const el = document.createElement('div')
  const unmount = resultPanel(rig.host).mount(el, view.ctx)
  await vi.waitFor(() => expect(words(el)).not.toContain('Reading the result'))
  return { el, unmount, rig, view }
}

const rows = (el: HTMLElement): string[] => [...el.querySelectorAll('dt')].map((dt) => `${dt.textContent}: ${dt.nextElementSibling!.textContent}`)
const table = (el: HTMLElement): string[][] => [...el.querySelectorAll('tr')].map((tr) => [...tr.children].map((cell) => cell.textContent ?? ''))
const words = (el: HTMLElement): string => el.querySelector('.tunel-result')?.textContent ?? ''
const button = (el: HTMLElement, name: string): HTMLButtonElement | undefined => [...el.querySelectorAll('button')].find((one) => one.textContent === name)

afterEach(() => vi.restoreAllMocks())

function through() {
  const rig = uiRig()
  rig.shown = throughShown()
  return rig
}

describe('the Result panel of air through a part', () => {
  it('says the verdict, the drop, the flow and the part, and how far to trust it', async () => {
    const { el } = await mounted(through())
    expect(words(el)).toContain('Settled: 58.7 Pa lost at 11.8 l/s (normal).')
    expect(rows(el)).toEqual(['Pressure drop: 58.7 Pa', 'Flow in: 11.8 l/s', 'Reynolds number: 20000', 'Part: manifold #12'])
    expect(words(el)).toContain('Mesh normal: 812340 cells')
    expect(words(el)).not.toContain('Out of date')
    expect(words(el)).not.toContain('Drag')
  })

  it('of several parts, names each and says what crossed where two of them meet', async () => {
    const rig = uiRig()
    const meets = [{ a: 'manifold', b: 'pipe', area_mm2: 1963.5, flow_m3s: 0.0118, pressure_pa: 22.4, total_pa: 31.6 }]
    rig.shown = throughShown(3, {}, { ...KEPT_THROUGH, meets }, { parts: { manifold: 12, pipe: 4 } })
    const { el } = await mounted(rig)
    expect(rows(el)).toEqual([
      'Pressure drop: 58.7 Pa',
      'Flow in: 11.8 l/s',
      'Reynolds number: 20000',
      'Parts: manifold #12, pipe #4',
      'manifold to pipe: 11.8 l/s, 22.4 Pa (31.6 Pa total)'
    ])
  })

  it('lists each opening with its flow, speed, pressure and, for an outlet, its share of what leaves', async () => {
    const { el } = await mounted(through())
    expect(table(el)).toEqual([
      ['', 'Flow', 'Speed', 'Pressure', 'Share'],
      ['in (inlet)', '11.8 l/s', '6 m/s', '41.2 Pa', ''],
      ['left (outlet)', '6.13 l/s', '5.1 m/s', '0 Pa', '52%'],
      ['right (outlet)', '5.65 l/s', '5.1 m/s', '0 Pa', '48%']
    ])
  })

  it('says why it is not to be trusted, in the words of the main side', async () => {
    const rig = uiRig()
    rig.shown = throughShown(3, {}, { ...KEPT_THROUGH, reynolds: 3000, settled: 'nearly' })
    const { el } = await mounted(rig)
    expect(words(el)).toContain('Nearly settled: the pressure drop still moved')
    expect(words(el)).toContain('Slow flow: solved as turbulent, the drop may be overstated.')
  })

  it('says it is out of date, why, and builds the study again as it is', async () => {
    const rig = uiRig()
    rig.shown = throughShown(3, { outOfDate: 'manifold built since' })
    const { el } = await mounted(rig)
    expect(words(el)).toContain('Out of date: manifold built since.')
    button(el, 'Build again')!.click()
    expect(rig.calls.at(-1)).toEqual(['rebuild', { item: 's1' }])
  })

  it('has the switches of the views, as an outside study does', async () => {
    const { el } = await mounted(through())
    const group = el.querySelector<HTMLElement>('[role=group][aria-label="View"]')!
    expect([...group.querySelectorAll('button')].map((one) => [one.textContent, one.getAttribute('aria-pressed')])).toEqual([['Pressure', 'true'], ['Friction', 'false'], ['Flow lines', 'false']])
  })

  it('says nothing is built for a build with neither shape, and reads again when a study turns from one shape to the other', async () => {
    const rig = uiRig()
    rig.shown = { drawn: null, outOfDate: null }
    const { el, view } = await mounted(rig)
    expect(words(el)).toBe('Nothing built yet.')
    rig.shown = throughShown(4)
    view.built(4)
    await vi.waitFor(() => expect(words(el)).toContain('58.7 Pa lost'))
  })

  it('uses the app\'s own tokens and button classes, and no colour of its own', async () => {
    const rig = uiRig()
    rig.shown = throughShown(3, { outOfDate: 'manifold built since' })
    const { el } = await mounted(rig)
    expect(button(el, 'Build again')!.className.split(' ').every((name) => (KIT_CLASSES as readonly string[]).includes(name))).toBe(true)
    const css = el.querySelector('style')!.textContent!
    for (const token of [...css.matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1]!)) expect(THEME_TOKENS as readonly string[]).toContain(token)
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(/i)
  })

  describe('in Compare, against the other side', () => {
    const side = (number: number, drop_pa: number, openings: ThroughSide['openings'], flow_l_s = 11.8): ThroughSide => ({ number, settled: 'settled', mesh: 'normal', drop_pa, flow_l_s, openings })
    const open = (name: string, kind: 'inlet' | 'outlet', flow_l_s: number, pressure_pa = 0, speed_ms = 5.1, share: number | null = kind === 'outlet' ? 0.5 : null): ThroughSide['openings'][number] => ({ name, kind, flow_l_s, speed_ms, pressure_pa, total_pa: 0, share })
    const bold = (el: HTMLElement): string[] => [...el.querySelectorAll('.tunel-differs')].map((cell) => cell.textContent ?? '')

    // The build drawn is the `to` side's, as `study` answers it: the numbers `diff` kept of it.
    async function compared(from: ThroughSide, to: ThroughSide) {
      const rig = uiRig()
      const openings = to.openings.map((one) => ({ name: one.name, kind: one.kind, area_mm2: 1000, flow_m3s: one.flow_l_s / 1000, speed_ms: one.speed_ms, pressure_pa: one.pressure_pa, total_pa: one.total_pa, back_share: 0 }))
      const split = Object.fromEntries(to.openings.filter((one) => one.share !== null).map((one) => [one.name, one.share!]))
      const result = { ...KEPT_THROUGH, drop_pa: to.drop_pa, openings, split, reynolds: 20000 }
      rig.shown = throughShown(to.number, {}, result)
      const data: ThroughChanges = { through: true, from, to }
      return mounted(rig, viewContext(to.number, { side: 'to', other: from.number, data } as never))
    }

    const same = [open('in', 'inlet', 11.8, 41.2, 6), open('left', 'outlet', 6.13), open('right', 'outlet', 5.65)]

    it('sets in bold the figures that differ from the other side, and says so', async () => {
      const { el } = await compared(side(2, 58.7, same), side(3, 61.2, same))
      // The drop differs, in the list and nowhere else; every opening is the same as the other side's.
      expect(bold(el)).toEqual(['61.2 Pa'])
      expect(words(el)).toContain('In bold: what differs from #2.')
    })

    it('sets in bold the cells of an opening that differs', async () => {
      const left = open('left', 'outlet', 4.2, 3, 5.1, 0.42)
      const { el } = await compared(side(2, 58.7, same), side(3, 58.7, [same[0]!, left, same[2]!]))
      expect(bold(el)).toEqual(['4.2 l/s', '3 Pa', '42%'])
    })

    it('says an opening the other side has not as "not in #n", and one only the other has as a row that says so', async () => {
      const { el } = await compared(side(2, 58.7, same.slice(0, 2)), side(3, 58.7, same))
      expect(table(el).map((row) => row[0])).toEqual(['', 'in (inlet)', 'left (outlet)', 'right (outlet) (not in #2)'])
      const other = await compared(side(2, 58.7, same), side(3, 58.7, same.slice(0, 2)))
      const rows = table(other.el)
      expect(rows.map((row) => row[0])).toEqual(['', 'in (inlet)', 'left (outlet)', 'right'])
      expect(rows[3]).toEqual(['right', 'not in #3'])
    })

    it('draws data it cannot read as it draws any build, with no bold', async () => {
      const rig = uiRig()
      rig.shown = throughShown()
      const view = viewContext(3, { side: 'to', other: 2, data: { from: 1 } } as never)
      const { el } = await mounted(rig, view)
      expect(bold(el)).toEqual([])
      expect(words(el)).not.toContain('In bold')
    })

    it('draws a side of Compare with no switches and no line of being out of date', async () => {
      const rig = uiRig()
      rig.shown = throughShown(3, { outOfDate: 'manifold built since' })
      const { el } = await mounted(rig, viewContext(3, { side: 'to', other: 2, data: null } as never))
      expect(words(el)).not.toContain('Out of date')
      expect(el.querySelector('[role=group]')).toBeNull()
      expect(rig.listening()).toBe(0)
    })
  })
})
