// @vitest-environment jsdom
import { createHash } from 'node:crypto'
import type { BuildState } from '@molda/sdk'
import type { UiHost } from '@molda/sdk/ui'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FlowFile } from '../main/studyEdit'
import { formOf, stagedText } from '../main/studyForm'
import { FLOW, THROUGH } from '../main/testFlows'
import { NOTHING_STAGED, OLD_MOLDA, studyPanel } from './study'
import { viewContext } from './testUi'

const text = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`
const sha = (value: string): string => createHash('sha256').update(value).digest('hex')

/** As much of the UI's host as the panel asks for, with the study's file kept as the main side and the host would keep it. */
function studyRig(first = text(FLOW)) {
  const building = new Set<{ item: string; fn: (state: BuildState) => void }>()
  const hearing = new Set<{ event: string; fn: (body: unknown) => void }>()
  const rig = {
    file: { text: first, sha256: sha(first), writable: true } as FlowFile,
    /** Whether a press of the person's is being dealt: set around a click, as the window's own watch does. */
    pressing: false,
    calls: [] as Array<{ op: string; body: unknown; pressed: boolean }>,
    /** What the write is refused with, as the host words it; null: it writes. */
    refuses: null as string | null,
    /** The file changes as if saved by Claude or an editor. */
    save(next: string): void {
      rig.file = { ...rig.file, text: next, sha256: sha(next) }
    },
    send(event: string, body: unknown): void {
      for (const one of [...hearing]) if (one.event === event) one.fn(body)
    },
    stand(item: string): void {
      for (const one of [...building]) if (one.item === item) one.fn({ item, status: 'pending', number: null, stale: false })
    },
    listening: (): number => building.size + hearing.size,
    host: undefined as unknown as UiHost
  }
  rig.host = {
    toolkit: { id: 'tunel', version: '0.4.0' },
    call: async (op: string, body: unknown) => {
      // Asked as the call is made, before anything is awaited: whether it is made inside the press.
      rig.calls.push({ op, body, pressed: rig.pressing })
      await Promise.resolve()
      if (op === 'flowFile') return structuredClone(rig.file)
      if (op === 'flowWrite') {
        if (rig.refuses !== null) throw new Error(rig.refuses)
        const { was, values } = body as { was: string; values: Record<string, string> }
        if (was !== rig.file.sha256) throw new Error('flow.json changed since it was read: nothing is written. Read it again, and show what it says now')
        const read = formOf(rig.file.text)
        if (!('form' in read)) throw new Error(read.why)
        rig.save(stagedText(rig.file.text, read.form, values))
        return { sha256: rig.file.sha256 }
      }
      throw new Error(`no handler for ${op}`)
    },
    builds: {
      on: (item: string, fn: (state: BuildState) => void) => {
        const one = { item, fn }
        building.add(one)
        return () => void building.delete(one)
      }
    },
    on: (event: string, fn: (body: unknown) => void) => {
      const one = { event, fn }
      hearing.add(one)
      return () => void hearing.delete(one)
    }
  } as unknown as UiHost
  return rig
}

async function mounted(rig = studyRig(), view = viewContext()) {
  const el = document.createElement('div')
  document.body.append(el)
  const unmount = studyPanel(rig.host).mount(el, view.ctx)
  await vi.waitFor(() => expect(el.textContent).not.toContain('Reading flow.json'))
  return { el, unmount, rig, view }
}

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

/** The field a label names, through the label's `for` or the legend of its group. */
function field(el: HTMLElement, name: string): HTMLInputElement {
  const label = [...el.querySelectorAll('label')].find((one) => one.htmlFor && one.textContent === name)
  if (!label) throw new Error(`no field ${name}`)
  return el.ownerDocument.getElementById(label.htmlFor) as HTMLInputElement
}
function radio(el: HTMLElement, group: string, option: string): HTMLInputElement {
  const set = [...el.querySelectorAll('fieldset')].find((one) => one.querySelector('legend')?.textContent === group)
  if (!set) throw new Error(`no group ${group}`)
  return [...set.querySelectorAll('label')].find((one) => one.querySelector('span')?.textContent === option)!.querySelector('input')!
}
const type = (input: HTMLInputElement, value: string): void => {
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
}
const button = (el: HTMLElement, name: string): HTMLButtonElement => [...el.querySelectorAll('button')].find((one) => one.textContent === name)!
const words = (el: HTMLElement): string => el.querySelector('.tunel-study')?.textContent ?? ''
const line = (el: HTMLElement): string => el.querySelector('.tunel-change')!.textContent ?? ''
const said = (el: HTMLElement): HTMLElement => el.querySelector('[role="status"]')!
/** What a field's description says: its unit, what it is in another unit, what the file has and why it is not valid. */
const described = (el: HTMLElement, input: Element): string =>
  (input.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => el.ownerDocument.getElementById(id))
    .filter((one): one is HTMLElement => one !== null && !one.hidden && one.textContent !== '')
    .map((one) => one.textContent)
    .join(' | ')
function press(rig: ReturnType<typeof studyRig>, target: HTMLElement): void {
  rig.pressing = true
  target.click()
  rig.pressing = false
}
const writes = (rig: ReturnType<typeof studyRig>) => rig.calls.filter((one) => one.op === 'flowWrite')

describe('the Study panel of a study round the parts', () => {
  it('shows each value as the file has it, with its unit, and the speed in km/h beside it', async () => {
    const { el } = await mounted()
    expect(field(el, 'Wind speed').value).toBe('27.8')
    expect(described(el, field(el, 'Wind speed'))).toBe('m/s | 100 km/h')
    expect(radio(el, 'Mesh', 'quick').checked).toBe(true)
    expect(radio(el, 'Ground', 'Moving with the air').checked).toBe(true)
    expect(words(el)).toContain('For the number to use. About half an hour, an estimate.')
    // Under More, folded: the yaw, the pitch and the air.
    const more = el.querySelector('details')!
    expect(more.open).toBe(false)
    expect(more.querySelector('summary')!.textContent).toBe('More')
    expect([...more.querySelectorAll('label')].map((one) => one.textContent)).toEqual(['Yaw', 'Pitch', 'Air density', 'Air viscosity'])
    expect(field(el, 'Air density').value).toBe('1.225')
    expect(described(el, field(el, 'Air viscosity'))).toBe('m2/s')
  })

  it('says the parts, the way ahead, the ground and the reference as facts, with no field for them', async () => {
    const { el } = await mounted()
    const facts = [...el.querySelectorAll('dt')].map((dt) => `${dt.textContent}: ${dt.nextElementSibling!.textContent}`)
    expect(facts).toEqual(['Air: round the parts', 'Parts: body, wing', 'Ahead: +x', 'Ground at: the lowest point of the parts', 'Reference: measured by tunel'])
    expect(el.querySelectorAll('input[type="text"]')).toHaveLength(5)
    expect(words(el)).not.toContain('track ride height')
  })

  it('with nothing staged says how it works, and has Apply and Reset off', async () => {
    const { el } = await mounted()
    expect(line(el)).toBe(NOTHING_STAGED)
    expect(button(el, 'Apply').disabled).toBe(true)
    expect(button(el, 'Reset').disabled).toBe(true)
    expect(el.querySelectorAll('.tunel-staged')).toHaveLength(0)
  })

  it('stages a change without writing it: the line says what will change and what it costs, and the field is marked', async () => {
    const { el, rig } = await mounted()
    type(field(el, 'Wind speed'), '20')
    press(rig, radio(el, 'Mesh', 'normal'))
    expect(line(el)).toBe('Will change: wind 27.8 to 20 m/s; mesh quick to normal.A normal mesh takes about half an hour, an estimate.')
    expect(described(el, field(el, 'Wind speed'))).toBe('m/s | 72 km/h | In the file: 27.8 m/s')
    expect(el.querySelectorAll('.tunel-staged')).toHaveLength(2)
    expect(button(el, 'Apply').disabled).toBe(false)
    expect(button(el, 'Reset').disabled).toBe(false)
    expect(writes(rig)).toEqual([])
  })

  it('takes a value typed back to the file’s as no change', async () => {
    const { el } = await mounted()
    type(field(el, 'Wind speed'), '20')
    type(field(el, 'Wind speed'), '27,80')
    expect(line(el)).toBe(NOTHING_STAGED)
    expect(button(el, 'Apply').disabled).toBe(true)
  })

  it("says why a value is not valid beside its field, in the check's own words, and has Apply off", async () => {
    const { el } = await mounted()
    const speed = field(el, 'Wind speed')
    for (const raw of ['300', 'fast', '']) {
      type(speed, raw)
      expect(speed.getAttribute('aria-invalid')).toBe('true')
      expect(described(el, speed)).toContain('wind.speed_ms must be a number over 0, at most 102 m/s.')
      expect(button(el, 'Apply').disabled).toBe(true)
    }
    type(field(el, 'Yaw'), '60')
    expect(described(el, field(el, 'Yaw'))).toContain('wind.yaw_deg must be a number from -45 to 45.')
    type(speed, '30')
    type(field(el, 'Yaw'), '5')
    expect(speed.hasAttribute('aria-invalid')).toBe(false)
    expect(button(el, 'Apply').disabled).toBe(false)
  })

  it('says a ground under a thing that travels straight up beside the ground', async () => {
    const { el, rig } = await mounted(studyRig(text({ ...FLOW, wind: { ...FLOW.wind, ahead: '+z' }, ground: null })))
    press(rig, radio(el, 'Ground', 'Still'))
    const ground = el.querySelector('fieldset[aria-describedby*="ground"]')!
    expect(described(el, ground)).toContain('The ground is flat under the thing: it cannot travel straight up.')
    expect(button(el, 'Apply').disabled).toBe(true)
  })

  it('stages, and never applies, on Enter in a field', async () => {
    const { el, rig } = await mounted()
    const speed = field(el, 'Wind speed')
    speed.value = '22'
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    rig.pressing = true
    speed.dispatchEvent(enter)
    rig.pressing = false
    expect(enter.defaultPrevented).toBe(true)
    expect(line(el)).toContain('wind 27.8 to 22 m/s')
    expect(writes(rig)).toEqual([])
  })

  it('Reset puts the fields back to the file', async () => {
    const { el, rig } = await mounted()
    type(field(el, 'Wind speed'), '20')
    press(rig, radio(el, 'Ground', 'Still'))
    press(rig, button(el, 'Reset'))
    expect(field(el, 'Wind speed').value).toBe('27.8')
    expect(radio(el, 'Ground', 'Moving with the air').checked).toBe(true)
    expect(line(el)).toBe(NOTHING_STAGED)
    expect(writes(rig)).toEqual([])
  })
})

describe('Apply', () => {
  it('asks the main side in the press itself, before anything is awaited, with what differs and the hash it read', async () => {
    const { el, rig } = await mounted()
    const was = rig.file.sha256
    type(field(el, 'Wind speed'), '20')
    press(rig, radio(el, 'Mesh', 'normal'))
    type(field(el, 'Yaw'), '0')
    press(rig, button(el, 'Apply'))
    expect(writes(rig)).toEqual([{ op: 'flowWrite', body: { item: 's1', was, values: { speed: '20', mesh: 'normal' } }, pressed: true }])
    expect(button(el, 'Apply').disabled).toBe(true)
    await vi.waitFor(() => expect(said(el).textContent).toBe('Written. The study builds again.'))
    // Read again: the file has the values, and nothing is staged.
    await vi.waitFor(() => expect(line(el)).toBe(NOTHING_STAGED))
    expect(field(el, 'Wind speed').value).toBe('20')
    expect(radio(el, 'Mesh', 'normal').checked).toBe(true)
    expect(JSON.parse(rig.file.text)).toEqual({ ...FLOW, wind: { ...FLOW.wind, speed_ms: 20 }, mesh: 'normal' })
  })

  it("shows the host's refusal as it gives it, and keeps what is staged", async () => {
    for (const words of [
      'Claude is working, or waits for you in the chat: change it when its turn has ended',
      'A job is running for s1: cancel it, or wait for it to end',
      's1 is being built, and a change would lose that build: cancel it first, or wait for it to end',
      'tunel is switched off in this project: nothing is written'
    ]) {
      const { el, rig, unmount } = await mounted()
      rig.refuses = words
      type(field(el, 'Wind speed'), '20')
      press(rig, button(el, 'Apply'))
      await vi.waitFor(() => expect(said(el).textContent).toBe(words))
      expect(said(el).classList.contains('tunel-said-fail')).toBe(true)
      expect(field(el, 'Wind speed').value).toBe('20')
      expect(line(el)).toContain('wind 27.8 to 20 m/s')
      expect(button(el, 'Apply').disabled).toBe(false)
      unmount()
    }
  })

  it('where the file changed since it was read, says so, reads it again and keeps what still differs', async () => {
    const { el, rig } = await mounted()
    type(field(el, 'Wind speed'), '20')
    press(rig, radio(el, 'Mesh', 'normal'))
    // Claude saves a mesh of normal and a ground that stands still.
    rig.save(text({ ...FLOW, mesh: 'normal', ground: { at: 'lowest', moving: false } }))
    press(rig, button(el, 'Apply'))
    await vi.waitFor(() => expect(radio(el, 'Ground', 'Still').checked).toBe(true))
    expect(said(el).textContent).toBe('flow.json changed since it was read: nothing is written. Read it again, and show what it says now')
    // The mesh is the file's now and no longer staged; the speed still differs, and stays.
    expect(line(el)).toBe('Will change: wind 27.8 to 20 m/s.A normal mesh takes about half an hour, an estimate.')
    expect(field(el, 'Wind speed').value).toBe('20')
    expect(el.querySelectorAll('.tunel-staged')).toHaveLength(1)
    // A second press writes over the file as it is now.
    press(rig, button(el, 'Apply'))
    await vi.waitFor(() => expect(said(el).textContent).toBe('Written. The study builds again.'))
    expect(JSON.parse(rig.file.text)).toEqual({ ...FLOW, wind: { ...FLOW.wind, speed_ms: 20 }, mesh: 'normal', ground: { at: 'lowest', moving: false } })
  })
})

describe('the file followed', () => {
  it('shows what a save outside the panel made it, keeping what the person staged where it still differs', async () => {
    const { el, rig } = await mounted()
    type(field(el, 'Wind speed'), '20')
    type(field(el, 'Air density'), '1.2')
    rig.save(text({ ...FLOW, air: { ...FLOW.air, density: 1.2 }, mesh: 'fine' }))
    rig.send('flowChanged', { project: 'p1', item: 's1' })
    await vi.waitFor(() => expect(radio(el, 'Mesh', 'fine').checked).toBe(true))
    expect(field(el, 'Wind speed').value).toBe('20')
    expect(field(el, 'Air density').value).toBe('1.2')
    expect(line(el)).toBe('Will change: wind 27.8 to 20 m/s.A fine mesh takes hours, an estimate.')
    expect(said(el).textContent).toBe('flow.json changed since: the fields show it as it is now. What you changed that still differs stays.')
  })

  it('reads it again when the study builds and when its state changes, and not for another study', async () => {
    const { el, rig, view } = await mounted()
    rig.save(text({ ...FLOW, wind: { ...FLOW.wind, speed_ms: 15 } }))
    rig.send('flowChanged', { project: 'p1', item: 'other' })
    rig.send('flowChanged', { project: 'p2', item: 's1' })
    await new Promise((done) => setTimeout(done, 10))
    expect(field(el, 'Wind speed').value).toBe('27.8')
    rig.stand('s1')
    await vi.waitFor(() => expect(field(el, 'Wind speed').value).toBe('15'))
    rig.save(text({ ...FLOW, wind: { ...FLOW.wind, speed_ms: 16 } }))
    view.built(4)
    await vi.waitFor(() => expect(field(el, 'Wind speed').value).toBe('16'))
  })

  it('keeps the focus in a field when the file is read again', async () => {
    const { el, rig } = await mounted()
    const speed = field(el, 'Wind speed')
    speed.focus()
    type(speed, '2')
    rig.save(text({ ...FLOW, mesh: 'normal' }))
    rig.send('flowChanged', { project: 'p1', item: 's1' })
    await vi.waitFor(() => expect(radio(el, 'Mesh', 'normal').checked).toBe(true))
    expect(document.activeElement).toBe(speed)
    expect(speed.value).toBe('2')
  })

  it('stops listening when it is unmounted', async () => {
    const { rig, unmount } = await mounted()
    expect(rig.listening()).toBe(2)
    unmount()
    expect(rig.listening()).toBe(0)
  })
})

describe('a study through parts', () => {
  it("has a field for each opening's value, in the form the file gives it, and the mesh", async () => {
    const file = text({ ...THROUGH, inlets: [{ name: 'in', faces: ['manifold/air/F1'], flow_m3s: 0.0006 }] })
    const { el, rig } = await mounted(studyRig(file))
    expect(field(el, 'in: inlet flow').value).toBe('0.0006')
    expect(described(el, field(el, 'in: inlet flow'))).toBe('m3/s | 0.6 l/s')
    expect(field(el, 'left: outlet pressure').value).toBe('0')
    expect(words(el)).not.toContain('manifold/air/F1')
    type(field(el, 'right: outlet pressure'), '25')
    expect(line(el)).toBe('Will change: right 0 to 25 Pa.A quick mesh takes about 2 to 4 minutes.')
    press(rig, button(el, 'Apply'))
    await vi.waitFor(() => expect(JSON.parse(rig.file.text).outlets[1]).toEqual({ name: 'right', faces: ['manifold/air/F5'], pressure_pa: 25 }))
  })
})

describe('what the panel cannot change', () => {
  it('on a MOLDA before 1.3 shows the values as facts, says why, and offers no control', async () => {
    const rig = studyRig()
    rig.file = { ...rig.file, sha256: null, writable: false }
    const { el } = await mounted(rig)
    expect(el.querySelectorAll('input, button, select, textarea')).toHaveLength(0)
    const facts = [...el.querySelectorAll('dt')].map((dt) => `${dt.textContent}: ${dt.nextElementSibling!.textContent}`)
    expect(facts).toContain('Wind speed: 27.8 m/s')
    expect(facts).toContain('Mesh: quick')
    expect(facts).toContain('Ground: Moving with the air')
    expect(words(el)).toContain(OLD_MOLDA)
  })

  it('says why a file it cannot read is not shown', async () => {
    const { el } = await mounted(studyRig('{ "format": 2 }'))
    expect(words(el)).toBe('flow.json: format must be 1. Ask Claude to put it right.')
    expect(el.querySelectorAll('input')).toHaveLength(0)
  })

  it('says why the file could not be had', async () => {
    const rig = studyRig()
    rig.host.call = async () => {
      throw new Error('flow.json is not UTF-8 text')
    }
    const el = document.createElement('div')
    studyPanel(rig.host).mount(el, viewContext().ctx)
    await vi.waitFor(() => expect(words(el)).toBe('flow.json cannot be read: flow.json is not UTF-8 text'))
  })

  it('in Compare has no field', async () => {
    const el = document.createElement('div')
    const rig = studyRig()
    studyPanel(rig.host).mount(el, viewContext(3, { side: 'from', other: 4, data: null }).ctx)
    expect(el.querySelectorAll('input, button')).toHaveLength(0)
    expect(rig.calls).toEqual([])
    expect(el.textContent).toContain('not in Compare')
  })
})

describe('keys and names', () => {
  it('names every field by its label or its group, and describes it by what is beside it', async () => {
    const { el } = await mounted()
    for (const input of el.querySelectorAll<HTMLInputElement>('input[type="text"]')) {
      const label = [...el.querySelectorAll('label')].find((one) => one.htmlFor === input.id)
      expect(label?.textContent).toBeTruthy()
      for (const id of input.getAttribute('aria-describedby')!.split(' ')) expect(document.getElementById(id)).not.toBeNull()
    }
    for (const input of el.querySelectorAll<HTMLInputElement>('input[type="radio"]')) {
      expect(input.closest('fieldset')!.querySelector('legend')!.textContent).toBeTruthy()
      expect(input.closest('label')!.textContent).toBeTruthy()
    }
    // Plain elements the keys reach as they are: buttons, fields, the radios and the fold.
    expect([...el.querySelectorAll('button')].every((one) => one.type === 'button')).toBe(true)
    expect(el.querySelectorAll('[tabindex]')).toHaveLength(0)
    expect(el.querySelector('summary')).not.toBeNull()
  })
})
