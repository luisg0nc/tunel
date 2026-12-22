// The Study panel: the values of a study's flow.json that the person may change without asking Claude, each as the file
// has it now. A change is staged: nothing is written until Apply, whose press asks the main side, and the host writes
// the file for the person (SDK 1.3). Reset puts the fields back to the file. The panel follows the file: when it changes
// outside (Claude, an editor, a Go back), the fields show it, and what the person staged that still differs stays staged
// and marked. On a MOLDA with no way to write it, the values are facts, and Claude changes them.

import type { UiHost, ViewContext } from '@molda/sdk/ui'
import type { FlowFile } from '../main/studyEdit'
import { besideWords, changeWords, costWords, differs, formOf, problemsOf, type Control, type Staged, type StudyForm } from '../main/studyForm'

const CSS = `
.tunel-study {
  display: flex;
  flex-direction: column;
  gap: 12px;
  container-type: inline-size;
  color: var(--ink);
  font-family: var(--font-ui);
}
.tunel-study p, .tunel-study dl, .tunel-study dd, .tunel-study fieldset {
  margin: 0;
}
.tunel-study dl {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 4px 12px;
}
.tunel-study dt {
  color: var(--muted);
}
.tunel-study dd {
  overflow-wrap: break-word;
}
/* In a narrow column a fact's value goes under its name. */
@container (max-width: 240px) {
  .tunel-study dl {
    grid-template-columns: minmax(0, 1fr);
    gap: 0;
  }
  .tunel-study dd + dt {
    margin-top: 4px;
  }
}
.tunel-study .tunel-quiet {
  color: var(--muted);
}
.tunel-fields {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}
.tunel-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.tunel-field .molda-field-label {
  min-width: 0;
}
.tunel-entry {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.tunel-entry .molda-field {
  flex: 0 1 140px;
  width: 140px;
  min-width: 0;
  font-family: var(--font-ui);
  font-variant-numeric: tabular-nums;
}
.tunel-unit {
  flex: none;
  color: var(--muted);
  font-weight: 400;
  white-space: nowrap;
}
.tunel-study fieldset {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  padding: 0;
  border: 0;
}
.tunel-study legend {
  padding: 0;
  margin-bottom: 2px;
}
.tunel-option {
  display: grid;
  grid-template-columns: auto 1fr;
  column-gap: 8px;
  align-items: baseline;
  cursor: pointer;
}
.tunel-option input {
  margin: 0;
  accent-color: var(--ink);
  transform: translateY(1px);
}
.tunel-option-line {
  grid-column: 2;
  color: var(--muted);
}
.tunel-mark {
  display: inline-block;
  flex: none;
  width: 7px;
  height: 7px;
  margin-right: 6px;
  border-radius: 999px;
  background: var(--accent);
  vertical-align: 1px;
}
.tunel-mark[hidden] {
  display: none;
}
.tunel-facts {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-top: 12px;
  border-top: 1px solid var(--line);
}
.tunel-why {
  color: var(--fail);
  overflow-wrap: anywhere;
}
.tunel-more summary {
  color: var(--ink-2);
  font-weight: 600;
  cursor: pointer;
}
.tunel-more[open] summary {
  margin-bottom: 12px;
}
.tunel-change {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-top: 12px;
  border-top: 1px solid var(--line);
  overflow-wrap: anywhere;
}
.tunel-study .tunel-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.tunel-said {
  overflow-wrap: anywhere;
}
.tunel-said-fail {
  color: var(--fail);
}
`

/** What the line says while nothing is staged. */
export const NOTHING_STAGED = 'Change a value, then Apply. Nothing is written before.'
export const OLD_MOLDA = 'Changing these here needs MOLDA 1.3.'
const WRITTEN = 'Written. The study builds again.'
const CHANGED_SINCE = 'flow.json changed since: the fields show it as it is now. What you changed that still differs stays.'

/** Each mount's own ids, so that two panels on one page name no field alike. */
let mounts = 0

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e))

function mount(host: UiHost, el: HTMLElement, ctx: ViewContext): () => void {
  const doc = el.ownerDocument
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, words = '', className = ''): HTMLElementTagNameMap[K] => {
    const made = doc.createElement(tag)
    if (words) made.textContent = words
    if (className) made.className = className
    return made
  }
  const body = make('div', '', 'tunel-study')
  el.replaceChildren(make('style', CSS), body)
  const item = ctx.item.id
  const prefix = `tunel-study-${++mounts}`

  if (ctx.compare) {
    // A side of Compare is a build: the file as it is now is changed on the study's own page.
    body.append(make('p', "The study's values are changed on its own page, not in Compare. Each side's Result says what it was solved with.", 'tunel-quiet'))
    return () => el.replaceChildren()
  }

  let file: FlowFile | null = null
  let form: StudyForm | null = null
  /** The values the person changed, by control: only those that differ from the file. */
  let staged: Staged = {}
  /** What the panel last said under Apply: the host's refusal, or that it was written. */
  let said: { words: string; fail: boolean } | null = null
  let writing = false
  /** What is drawn, so that a file read again with the same shape keeps the fields, and the focus in them. */
  let shape = ''

  /** The parts of each control's row that change as values are staged. */
  interface Row {
    control: Control
    box: HTMLElement
    mark: HTMLElement
    inputs: HTMLInputElement[]
    beside: HTMLElement | null
    was: HTMLElement
    why: HTMLElement
  }
  let rows: Row[] = []
  let line: HTMLElement | null = null
  let cost: HTMLElement | null = null
  let rest: HTMLElement | null = null
  let apply: HTMLButtonElement | null = null
  let reset: HTMLButtonElement | null = null
  let told: HTMLElement | null = null

  const differing = (): Staged => Object.fromEntries(Object.entries(staged).filter(([id, raw]) => rows.some((row) => row.control.id === id && differs(row.control, raw))))

  function stage(control: Control, raw: string): void {
    if (differs(control, raw)) staged[control.id] = raw
    else delete staged[control.id]
    said = null
    refresh()
  }

  function numberRow(control: Control): Row {
    const id = `${prefix}-${control.id}`
    const box = make('div', '', 'tunel-field')
    const label = make('label', '', 'molda-field-label')
    label.htmlFor = id
    const mark = make('span', '', 'tunel-mark')
    mark.setAttribute('aria-hidden', 'true')
    const name = make('span', control.label)
    // One line: the mark of a staged value, then the name.
    const head = make('span')
    head.append(mark, name)
    label.append(head)
    const entry = make('div', '', 'tunel-entry')
    const input = make('input', '', 'molda-field')
    input.id = id
    input.type = 'text'
    input.inputMode = 'decimal'
    input.autocomplete = 'off'
    input.spellcheck = false
    input.value = control.value
    const unit = make('span', control.unit, 'tunel-unit')
    unit.id = `${id}-unit`
    entry.append(input, unit)
    const beside = make('p', '', 'tunel-quiet')
    beside.id = `${id}-beside`
    const was = make('p', '', 'tunel-quiet')
    was.id = `${id}-was`
    const why = make('p', '', 'tunel-why')
    why.id = `${id}-why`
    input.setAttribute('aria-describedby', [unit.id, beside.id, was.id, why.id].join(' '))
    box.append(label, entry, beside, was, why)
    const row: Row = { control, box, mark, inputs: [input], beside, was, why }
    // The row's control is the file's as it was read last, so each change is held to that.
    input.addEventListener('input', () => stage(row.control, input.value))
    // Enter stages what is typed, and applies nothing: Apply is a press of its own.
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return
      e.preventDefault()
      stage(row.control, input.value)
    })
    return row
  }

  function choiceRow(control: Control): Row {
    const id = `${prefix}-${control.id}`
    const box = make('fieldset', '', 'tunel-field')
    const legend = make('legend', '', 'molda-field-label')
    const mark = make('span', '', 'tunel-mark')
    mark.setAttribute('aria-hidden', 'true')
    const head = make('span')
    head.append(mark, make('span', control.label))
    legend.append(head)
    box.append(legend)
    const was = make('p', '', 'tunel-quiet')
    was.id = `${id}-was`
    const why = make('p', '', 'tunel-why')
    why.id = `${id}-why`
    box.setAttribute('aria-describedby', `${was.id} ${why.id}`)
    const row: Row = { control, box, mark, inputs: [], beside: null, was, why }
    row.inputs = control.choices.map((choice) => {
      const option = make('label', '', 'tunel-option')
      const input = make('input')
      input.type = 'radio'
      input.name = id
      input.value = choice.value
      input.checked = choice.value === control.value
      input.addEventListener('change', () => {
        if (input.checked) stage(row.control, choice.value)
      })
      option.append(input, make('span', choice.label))
      if (choice.line) option.append(make('span', choice.line, 'tunel-option-line'))
      box.append(option)
      return input
    })
    box.append(was, why)
    return row
  }

  /** Draws the panel anew for a file of another shape: other controls, facts or ways to change it. */
  function draw(): void {
    rows = []
    line = cost = rest = told = apply = reset = null
    if (!file || !form) return
    // What the panel does not change, last: the Result panel says most of it too.
    const facts = make('div', '', 'tunel-facts')
    const list = make('dl')
    for (const [name, value] of form.facts) list.append(make('dt', name), make('dd', value))
    facts.append(make('p', 'Not changed here', 'tunel-quiet'), list)
    if (!file.writable) {
      // An older MOLDA: what the file says, and why it is not changed here.
      const values = make('dl')
      for (const control of form.controls) {
        const value = control.kind === 'choice' ? (control.choices.find((one) => one.value === control.value)?.label ?? control.value) : control.value
        values.append(make('dt', control.label), make('dd', control.unit ? `${value} ${control.unit}` : value))
      }
      body.replaceChildren(values, make('p', OLD_MOLDA, 'tunel-quiet'), list)
      return
    }
    rows = form.controls.map((control) => (control.kind === 'number' ? numberRow(control) : choiceRow(control)))
    const fields = make('div', '', 'tunel-fields')
    fields.append(...rows.filter((row) => !row.control.more).map((row) => row.box))
    const folded = rows.filter((row) => row.control.more)
    const more = make('details', '', 'tunel-more')
    if (folded.length > 0) {
      const inside = make('div', '', 'tunel-fields')
      inside.append(...folded.map((row) => row.box))
      more.append(make('summary', 'More'), inside)
    }
    const change = make('div', '', 'tunel-change')
    change.setAttribute('aria-live', 'polite')
    line = make('p')
    cost = make('p', '', 'tunel-quiet')
    rest = make('p', '', 'tunel-why')
    change.append(line, cost, rest)
    const actions = make('div', '', 'tunel-actions')
    apply = make('button', 'Apply', 'molda-button molda-button-ink')
    apply.type = 'button'
    reset = make('button', 'Reset', 'molda-button')
    reset.type = 'button'
    actions.append(apply, reset)
    told = make('p', '', 'tunel-said')
    told.setAttribute('role', 'status')
    // The press is the person's yes: the call is made in it, before anything is awaited, so that the host writes.
    apply.addEventListener('click', () => {
      const values = differing()
      if (!file?.sha256 || writing || Object.keys(values).length === 0) return
      const asked = host.call<{ sha256: string }>('flowWrite', { item, was: file.sha256, values })
      writing = true
      said = null
      refresh()
      void asked
        .then(
          () => (said = { words: WRITTEN, fail: false }),
          (e: unknown) => (said = { words: message(e), fail: true })
        )
        .then(() => {
          writing = false
          refresh()
          // Read again whatever came of it: after a refusal for a file that changed, the fields show what it says now.
          return load()
        })
    })
    reset.addEventListener('click', () => {
      staged = {}
      said = null
      for (const row of rows) put(row, row.control.value)
      refresh()
    })
    body.replaceChildren(fields, ...(folded.length > 0 ? [more] : []), change, actions, told, facts)
  }

  /** A row's fields set to a value: a number's text, a choice's option. */
  function put(row: Row, value: string): void {
    if (row.control.kind === 'choice') for (const input of row.inputs) input.checked = input.value === value
    else row.inputs[0]!.value = value
  }

  /** What changes with what is staged: the marks, the words beside each field, the line, Apply and Reset. */
  function refresh(): void {
    if (!file || !form || !apply || !reset || !line || !cost || !rest || !told) return
    const now = differing()
    const problems = problemsOf(file.text, form, now)
    for (const row of rows) {
      const raw = now[row.control.id]
      const changed = raw !== undefined
      row.box.classList.toggle('tunel-staged', changed)
      row.mark.hidden = !changed
      row.was.textContent = changed ? `In the file: ${shownValue(row.control, row.control.value)}` : ''
      row.was.hidden = !changed
      const why = problems.at[row.control.id] ?? ''
      row.why.textContent = why
      row.why.hidden = why === ''
      for (const input of row.inputs) {
        if (why) input.setAttribute('aria-invalid', 'true')
        else input.removeAttribute('aria-invalid')
      }
      if (row.beside) {
        const words = besideWords(row.control, row.inputs[0]!.value)
        row.beside.textContent = words ?? ''
        row.beside.hidden = words === null
      }
    }
    const changes = changeWords(form, now)
    line.textContent = changes.length === 0 ? NOTHING_STAGED : `Will change: ${changes.join('; ')}.`
    line.className = changes.length === 0 ? 'tunel-quiet' : ''
    const costs = costWords(form, now)
    cost.textContent = costs ?? ''
    cost.hidden = costs === null
    rest.textContent = problems.rest.length === 0 ? '' : `flow.json has a problem no field here changes: ${problems.rest.join(' ')}`
    rest.hidden = problems.rest.length === 0
    const invalid = Object.keys(problems.at).length > 0 || problems.rest.length > 0
    apply.disabled = writing || changes.length === 0 || invalid
    apply.setAttribute('aria-busy', String(writing))
    reset.disabled = writing || Object.keys(now).length === 0
    told.textContent = said?.words ?? ''
    told.className = `tunel-said${said?.fail ? ' tunel-said-fail' : ' tunel-quiet'}`
  }

  const shownValue = (control: Control, value: string): string =>
    control.kind === 'choice' ? (control.choices.find((one) => one.value === value)?.label ?? value) : control.unit ? `${value} ${control.unit}` : value

  let mounted = true
  /** Each load counts it up: an answer to an earlier one is let be. */
  let turn = 0

  async function load(): Promise<void> {
    const mine = ++turn
    let got: FlowFile
    try {
      got = await host.call<FlowFile>('flowFile', { item })
    } catch (e) {
      if (!mounted || mine !== turn) return
      file = form = null
      shape = ''
      body.replaceChildren(make('p', `flow.json cannot be read: ${message(e)}`, 'tunel-quiet'))
      return
    }
    if (!mounted || mine !== turn) return
    if (file && got.text === file.text && got.sha256 === file.sha256 && got.writable === file.writable) return
    const before = file
    const read = formOf(got.text)
    file = got
    if ('why' in read) {
      form = null
      shape = ''
      body.replaceChildren(make('p', `${read.why} Ask Claude to put it right.`, 'tunel-quiet'))
      return
    }
    form = read.form
    // What was staged and no longer differs from the file, or has no control now, is let go.
    const kept: Staged = {}
    for (const control of form.controls) {
      const raw = staged[control.id]
      if (raw !== undefined && differs(control, raw)) kept[control.id] = raw
    }
    const changedUnder = before !== null && Object.keys(staged).length > 0 && said === null
    staged = kept
    const now = JSON.stringify([file.writable, form.facts, form.controls.map(({ id, label, unit, kind, choices, more }) => [id, label, unit, kind, choices, more])])
    if (now !== shape) {
      shape = now
      draw()
    }
    // Each field shows the file, but where the person staged a value that still differs.
    for (const row of rows) {
      row.control = form.controls.find((one) => one.id === row.control.id) ?? row.control
      const raw = staged[row.control.id]
      if (raw !== undefined) put(row, raw)
      else if (row.control.kind === 'choice' || differs(row.control, row.inputs[0]!.value)) put(row, row.control.value)
    }
    if (changedUnder && Object.keys(staged).length > 0) said = { words: CHANGED_SINCE, fail: false }
    refresh()
  }

  body.append(make('p', 'Reading flow.json.', 'tunel-quiet'))
  const off = [
    ctx.onBuild(() => void load()),
    host.builds.on(item, () => void load()),
    // The host asks the kind what a study reads after each change of its file (`studyEdit.ts`).
    host.on('flowChanged', (sent) => {
      const changed = sent as { project?: unknown; item?: unknown } | null
      if (changed?.project === ctx.project.id && changed.item === item) void load()
    })
  ]
  void load()
  return () => {
    mounted = false
    for (const stop of off) stop()
    el.replaceChildren()
  }
}

export const studyPanel = (host: UiHost) => ({ mount: (el: HTMLElement, ctx: ViewContext): (() => void) => mount(host, el, ctx) })
