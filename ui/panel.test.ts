// @vitest-environment jsdom
import { KIT_CLASSES, THEME_TOKENS } from '@molda/sdk/ui'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resultPanel } from './panel'
import { KEPT_RESULT, shown, uiRig, viewContext } from './testUi'

async function mounted(rig = uiRig(), view = viewContext()) {
  const el = document.createElement('div')
  const unmount = resultPanel(rig.host).mount(el, view.ctx)
  await vi.waitFor(() => expect(words(el)).not.toContain('Reading the result'))
  return { el, unmount, rig, view }
}

/** The conditions, each as "name: value". */
const rows = (el: HTMLElement): string[] => [...el.querySelectorAll('dt')].map((dt) => `${dt.textContent}: ${dt.nextElementSibling!.textContent}`)
/** The forces table, each row's cells. */
const table = (el: HTMLElement): string[][] => [...el.querySelectorAll('tr')].map((tr) => [...tr.children].map((cell) => cell.textContent ?? ''))
/** What the panel says, without its style. */
const words = (el: HTMLElement): string => el.querySelector('.tunel-result')?.textContent ?? ''
const button = (el: HTMLElement, name: string): HTMLButtonElement | undefined => [...el.querySelectorAll('button')].find((one) => one.textContent === name)

afterEach(() => vi.restoreAllMocks())

describe('the Result panel', () => {
  it('says the verdict, the conditions, and how far to trust it', async () => {
    const { el } = await mounted()
    expect(words(el)).toContain('Settled: drag 310 N, downforce 88 N at 100 km/h (normal).')
    expect(rows(el)).toEqual([
      'Wind: 100 km/h (27.8 m/s)',
      'Ahead: +x',
      "Ground: at -40 mm along up, in the project's frame, moving with the air",
      'Reference: 1.85 m2 of frontal area (measured), 4200 mm long'
    ])
    expect(words(el)).toContain('Mesh normal: 3012340 cells, wall layers on 82 percent of the skin')
    expect(words(el)).not.toContain('Out of date')
    expect(button(el, 'Build again')).toBeUndefined()
  })

  it('has a free-air study say there is no ground', async () => {
    const rig = uiRig()
    rig.shown = shown(3, {}, { ...KEPT_RESULT, ground: null })
    expect(rows((await mounted(rig)).el)).toContain('Ground: none, free air')
  })

  it('has a standing ground say so', async () => {
    const rig = uiRig()
    rig.shown = shown(3, {}, { ...KEPT_RESULT, ground: { offset_mm: 0, moving: false } })
    expect(rows((await mounted(rig)).el)).toContain("Ground: at -40 mm along up, in the project's frame, standing still")
  })

  it('says a ground under the lowest point as that, whatever offset the engine saw from the first item', async () => {
    const rig = uiRig()
    rig.shown = shown(3, {}, { ...KEPT_RESULT, ground: { offset_mm: -540, moving: true } })
    rig.shown.drawn!.stand = { ...rig.shown.drawn!.stand, ground_at: null }
    const got = rows((await mounted(rig)).el)
    expect(got).toContain('Ground: under the lowest point of the parts, moving with the air')
    expect(got.join(' ')).not.toContain('540')
  })

  it("says the study's own ahead and ground when the first item is turned 90 degrees about z and lifted 500 mm, not what the engine saw", async () => {
    const rig = uiRig()
    // The engine answers in the first item's frame: the air along its -x, a ground 540 below it.
    rig.shown = shown(3, {}, { ...KEPT_RESULT, wind: { speed_ms: 27.8, direction: [0, -1, 0] }, ground: { offset_mm: -540, moving: true } })
    rig.shown.drawn!.frames = { body: { position: [0, 0, 500], rotation: [0, 0, 90] }, wing: { position: [0, 2100, 1100], rotation: [0, 0, 90] } }
    rig.shown.drawn!.stand = { ahead: [1, 0, 0], yaw_deg: 10, pitch_deg: 0, air: [-0.985, -0.174, 0], ground_at: -40 }
    const got = rows((await mounted(rig)).el)
    expect(got).toContain('Ahead: +x, yaw 10 degrees')
    expect(got).toContain("Ground: at -40 mm along up, in the project's frame, moving with the air")
    expect(got.join(' ')).not.toMatch(/-y|540|\(0, 1/)
  })

  it('lists the drag, the lift or downforce and the side force of each item and of all, with the coefficients', async () => {
    const { el } = await mounted()
    expect(table(el)).toEqual([
      ['', 'Drag', 'Lift or downforce', 'Side (positive to the right of the way of travel)', 'Cd', 'Cl'],
      ['body', '250 N', 'downforce 60 N', '+0.4 N', '0.287', '-0.0687'],
      ['wing', '60 N', 'downforce 28 N', '+0.4 N', '0.0687', '-0.0321'],
      ['All', '310 N', 'downforce 88 N', '+0.4 N', '0.355', '-0.101']
    ])
  })

  it('shows the sign of a side force, so that the right and the left are told apart', async () => {
    const rig = uiRig()
    const total = { ...KEPT_RESULT.forces.total, side_n: -12.3 }
    rig.shown = shown(3, {}, { ...KEPT_RESULT, forces: { ...KEPT_RESULT.forces, total } })
    expect(table((await mounted(rig)).el).at(-1)![3]).toBe('-12.3 N')
  })

  it('says a lift is a lift', async () => {
    const rig = uiRig()
    const total = { ...KEPT_RESULT.forces.total, lift_n: 12 }
    rig.shown = shown(3, {}, { ...KEPT_RESULT, forces: { ...KEPT_RESULT.forces, total } })
    expect(table((await mounted(rig)).el).at(-1)![2]).toBe('lift 12 N')
  })

  it('says how many items it does not list, when the record left some out', async () => {
    const rig = uiRig()
    rig.shown.drawn!.dropped = 3
    expect(words((await mounted(rig)).el)).toContain('3 more items are in the build, not listed here.')
  })

  it('says it is out of date, why, and builds the study again as it is', async () => {
    const rig = uiRig()
    rig.shown = shown(3, { outOfDate: 'an item moved' })
    const { el } = await mounted(rig)
    expect(words(el)).toContain('Out of date: an item moved.')
    button(el, 'Build again')!.click()
    expect(rig.calls.at(-1)).toEqual(['rebuild', { item: 's1' }])
  })

  it('leaves the line and the button when a press is refused', async () => {
    const rig = uiRig()
    rig.shown = shown(3, { outOfDate: 'an item moved' })
    const { el } = await mounted(rig)
    rig.fails = true
    button(el, 'Build again')!.click()
    await Promise.resolve()
    expect(button(el, 'Build again')).toBeDefined()
  })

  it('says nothing is built yet, for a study with no build', async () => {
    const rig = uiRig()
    const { el } = await mounted(rig, viewContext(null))
    expect(words(el)).toBe('Nothing built yet.')
    expect(rig.calls).toEqual([])
  })

  it('says it cannot read a build, and a build that is no good one', async () => {
    const rig = uiRig()
    rig.fails = true
    expect(words((await mounted(rig)).el)).toBe('The result of build #3 cannot be read.')
    const none = uiRig()
    none.shown = { drawn: null, outOfDate: null }
    expect(words((await mounted(none)).el)).toBe('Nothing built yet.')
  })

  it('reads again when the study builds, when its state changes and when an item moves, and not for others', async () => {
    const { el, rig, view } = await mounted()
    const asked = (): number => rig.calls.filter(([op]) => op === 'study').length
    expect(asked()).toBe(1)
    rig.shown = shown(4, { outOfDate: 'an item moved' })
    view.built(4)
    await vi.waitFor(() => expect(words(el)).toContain('Out of date: an item moved.'))
    rig.shown = shown(4)
    rig.stand('s1', 'ok', 4)
    await vi.waitFor(() => expect(words(el)).not.toContain('Out of date'))
    rig.shown = shown(4, { outOfDate: 'an item moved' })
    rig.send('moved', { project: 'p1', item: 's1' })
    await vi.waitFor(() => expect(words(el)).toContain('Out of date'))
    const before = asked()
    rig.send('moved', { project: 'p1', item: 'other' })
    rig.send('moved', { project: 'p2', item: 's1' })
    rig.stand('other', 'ok', 1)
    await new Promise((done) => setTimeout(done, 20))
    expect(asked()).toBe(before)
  })

  it('leaves the panel and its focus alone when the same is asked again', async () => {
    const rig = uiRig()
    rig.shown = shown(3, { outOfDate: 'an item moved' })
    const { el } = await mounted(rig)
    const again = button(el, 'Build again')!
    again.focus()
    rig.send('moved', { project: 'p1', item: 's1' })
    await new Promise((done) => setTimeout(done, 20))
    expect(button(el, 'Build again')).toBe(again)
  })

  it('draws a build of Compare from its own side and says no line of being out of date', async () => {
    const rig = uiRig()
    rig.shown = shown(3, { outOfDate: 'an item moved' })
    const view = viewContext(3, { side: 'from', other: 2, data: null } as never)
    const { el } = await mounted(rig, view)
    expect(words(el)).toContain('Settled: drag 310 N')
    expect(words(el)).not.toContain('Out of date')
    expect(rig.listening()).toBe(0)
  })

  describe('the switches of the views', () => {
    const switches = (el: HTMLElement) => el.querySelector<HTMLElement>('[role=group][aria-label="View"]')
    const press = (el: HTMLElement, name: string) => [...switches(el)!.querySelectorAll('button')].find((one) => one.textContent === name)!

    it('has a button for the pressure and one for each view the build answered, the pressure pressed at first', async () => {
      const { el } = await mounted()
      expect([...switches(el)!.querySelectorAll('button')].map((one) => [one.textContent, one.getAttribute('aria-pressed')])).toEqual([['Pressure', 'true'], ['Friction', 'false'], ['Flow lines', 'false']])
    })

    it('draws the view a press names, and the pressure again for the first, and follows a choice made elsewhere', async () => {
      const { el, rig } = await mounted()
      press(el, 'Friction').click()
      expect(rig.chosen).toBe('friction')
      expect(press(el, 'Friction').getAttribute('aria-pressed')).toBe('true')
      expect(press(el, 'Pressure').getAttribute('aria-pressed')).toBe('false')
      press(el, 'Pressure').click()
      expect(rig.chosen).toBeNull()
      // The choice goes back to the main content with the first build that lacks the view, which the panel is told.
      press(el, 'Flow lines').click()
      rig.host.scene.alternates.show('s1', null)
      expect(press(el, 'Pressure').getAttribute('aria-pressed')).toBe('true')
      expect(press(el, 'Flow lines').getAttribute('aria-pressed')).toBe('false')
    })

    it('starts on the choice that is already made', async () => {
      const rig = uiRig()
      rig.chosen = 'lines'
      const { el } = await mounted(rig)
      expect(press(el, 'Flow lines').getAttribute('aria-pressed')).toBe('true')
    })

    it('says nothing, and keeps the choice, when the host refuses a view', async () => {
      const { el, rig } = await mounted()
      rig.refuses = 'no such view'
      expect(() => press(el, 'Friction').click()).not.toThrow()
      expect(press(el, 'Pressure').getAttribute('aria-pressed')).toBe('true')
    })

    it('is not there for a build of slice 1, nor in Compare, where the main content is drawn on both sides', async () => {
      const bare = uiRig()
      bare.shown = shown(3, { drawn: { ...shown().drawn!, views: [] } })
      expect(switches((await mounted(bare)).el)).toBeNull()
      const view = viewContext(3, { side: 'to', other: 2, data: null } as never)
      expect(switches((await mounted(uiRig(), view)).el)).toBeNull()
    })

    it('stops listening to the choice when it is unmounted', async () => {
      const { unmount, rig } = await mounted()
      unmount()
      expect(rig.listening()).toBe(0)
    })
  })

  describe('in Compare, against the other side', () => {
    const forces = KEPT_RESULT.forces
    const side = (number: number, items: Record<string, typeof forces.total>, total = forces.total) => ({ number, settled: 'settled', mesh: 'normal', forces: { total, items } })
    const body = forces.items.body!
    const wing = forces.items.wing!
    const less = { ...body, drag_n: body.drag_n - 10, cd: (body.drag_n - 10) / 873 }

    // The side drawn is the one the main side answers for its build, as `study` does: the same forces `diff` kept.
    async function compared(from: ReturnType<typeof side>, to: ReturnType<typeof side>, mine: 'to' | 'back' = 'to') {
      const own = mine === 'to' ? to : from
      const rig = uiRig()
      rig.shown = shown(own.number, {}, { ...KEPT_RESULT, forces: own.forces })
      const [here, other] = mine === 'to' ? (['to', from.number] as const) : (['from', to.number] as const)
      const view = viewContext(own.number, { side: here, other, data: { from, to } } as never)
      return mounted(rig, view)
    }
    const bold = (el: HTMLElement): string[] => [...el.querySelectorAll('.tunel-differs')].map((cell) => cell.textContent ?? '')

    it('sets in bold the figures that differ from the other side, and says so', async () => {
      const { el } = await compared(side(2, { body, wing }), side(3, { body: less, wing }))
      // The body's drag, and the coefficient that goes with it: the totals are the same here, and so is all else.
      expect(bold(el)).toEqual(['240 N', '0.275'])
      expect(words(el)).toContain('In bold: what differs from #2.')
    })

    it('says an item the other side has not as "not in #n", and an item only the other has as a row that says so', async () => {
      const { el } = await compared(side(2, { body }), side(3, { body, wing }))
      expect(table(el).map((row) => row[0])).toEqual(['', 'body', 'wing (not in #2)', 'All'])
      const other = await compared(side(2, { body, wing }), side(3, { body }))
      const rows = table(other.el)
      expect(rows.map((row) => row[0])).toEqual(['', 'body', 'wing', 'All'])
      expect(rows[2]).toEqual(['wing', 'not in #3'])
    })

    it('draws a side whose data it cannot read as it draws any build, with no bold', async () => {
      const view = viewContext(3, { side: 'to', other: 2, data: { from: 1 } } as never)
      const { el } = await mounted(uiRig(), view)
      expect(bold(el)).toEqual([])
      expect(words(el)).not.toContain('In bold')
    })
  })

  it('lets go of everything it listened to, and empties itself, when it is unmounted', async () => {
    const { el, unmount, rig } = await mounted()
    expect(rig.listening()).toBeGreaterThan(0)
    unmount()
    expect(rig.listening()).toBe(0)
    expect(el.childElementCount).toBe(0)
  })

  it("does not draw an answer that comes after it was unmounted", async () => {
    const rig = uiRig()
    const el = document.createElement('div')
    const unmount = resultPanel(rig.host).mount(el, viewContext().ctx)
    unmount()
    await new Promise((done) => setTimeout(done, 20))
    expect(el.childElementCount).toBe(0)
  })

  it("uses the app's own tokens and button classes, and no colour of its own", async () => {
    const rig = uiRig()
    rig.shown = shown(3, { outOfDate: 'an item moved' })
    const { el } = await mounted(rig)
    expect(button(el, 'Build again')!.className.split(' ').every((name) => (KIT_CLASSES as readonly string[]).includes(name))).toBe(true)
    const css = el.querySelector('style')!.textContent!
    const tokens = [...css.matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1]!)
    expect(tokens.length).toBeGreaterThan(0)
    for (const token of tokens) expect(THEME_TOKENS as readonly string[]).toContain(token)
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(/i)
  })
})
