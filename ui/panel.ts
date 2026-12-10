// The Result panel of a study: the verdict, the conditions it was solved in, the forces on each item and on all of
// them, how far to trust it, and a line when the project has moved on since (with Build again). It draws what the main
// side tells of the build on show (`window.ts`), and asks again when the study builds, when its state changes and when
// an item moves. In Compare each side draws its own build and says nothing of the project as it is now.

import type { UiHost, ViewContext } from '@molda/sdk/ui'
import type { FlowChanges, FlowSide, ThroughChanges, ThroughSide } from '../main/diff'
import type { Forces } from '../main/protocol'
import type { FlowShown, ThroughDrawn } from '../main/window'
import { aheadWords, figure, flowIn, groundWords, kmh, liftWords, SIDE_WORDS, signed } from '../main/words'

const CSS = `
.tunel-result {
  display: flex;
  flex-direction: column;
  gap: 8px;
  color: var(--ink);
  font-family: var(--font-ui);
}
.tunel-result p, .tunel-result dl, .tunel-result dd {
  margin: 0;
}
.tunel-result dl {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 4px 12px;
}
.tunel-result dt {
  color: var(--muted);
}
.tunel-result dd {
  overflow-wrap: anywhere;
}
.tunel-verdict {
  font-weight: 600;
}
.tunel-quiet {
  color: var(--muted);
}
.tunel-stale {
  color: var(--warn);
}
.tunel-result table {
  border-collapse: collapse;
  width: 100%;
}
.tunel-result th, .tunel-result td {
  padding: 2px 6px;
  text-align: right;
  border-bottom: 1px solid var(--line);
  font-weight: 400;
  white-space: nowrap;
}
.tunel-result th {
  color: var(--muted);
}
.tunel-result th:first-child, .tunel-result td:first-child {
  text-align: left;
  font-weight: 600;
}
.tunel-result tr:last-child td {
  font-weight: 600;
  border-bottom: 0;
}
.tunel-result table.tunel-openings tr:last-child td:not(:first-child) {
  font-weight: 400;
}
.tunel-result td.tunel-differs {
  font-weight: 700;
  color: var(--ink);
}
.tunel-result td.tunel-gone {
  text-align: left;
  color: var(--muted);
  font-weight: 400;
}
.tunel-views {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.tunel-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
`

type Drawn = NonNullable<FlowShown['drawn']>

const HEAD = ['', 'Drag', 'Lift or downforce', `Side (${SIDE_WORDS})`, 'Cd', 'Cl']

/** One row of the forces table. */
function rowOf(name: string, f: Forces): string[] {
  const { word, n } = liftWords(f.lift_n)
  return [name, `${figure(f.drag_n)} N`, `${word} ${figure(n)} N`, `${signed(f.side_n)} N`, figure(f.cd), figure(f.cl)]
}

const OPENING_HEAD = ['', 'Flow', 'Speed', 'Pressure', 'Share']

type Opening = ThroughSide['openings'][number]

/** One row of the openings' table: the name and kind, then the numbers a person reads. */
const openingRow = ({ name, kind, flow_l_s, speed_ms, pressure_pa, share }: Opening): string[] => [
  `${name} (${kind})`,
  `${figure(flow_l_s)} l/s`,
  `${figure(speed_ms)} m/s`,
  `${figure(pressure_pa)} Pa`,
  share === null ? '' : `${figure(share * 100)}%`
]

const isThroughSide = (value: unknown): value is ThroughSide => {
  const side = value as Partial<ThroughSide> | null | undefined
  return typeof side?.number === 'number' && typeof side.drop_pa === 'number' && Array.isArray(side.openings)
}

/** In Compare of two studies of air through a part, the side that is not this one; null where `diff` gave none to read. */
function otherThrough(compare: ViewContext['compare']): ThroughSide | null {
  const data = compare?.data as Partial<ThroughChanges> | null | undefined
  if (!compare || data?.through !== true || !isThroughSide(data.from) || !isThroughSide(data.to)) return null
  return compare.side === 'from' ? data.to : data.from
}

const isSide = (value: unknown): value is FlowSide => {
  const side = value as Partial<FlowSide> | null | undefined
  return typeof side?.number === 'number' && typeof side.forces?.total === 'object' && side.forces.total !== null && typeof side.forces.items === 'object' && side.forces.items !== null
}

/** In Compare, both sides' forces, this side's as `mine` and the other's as `other`; null where `diff` gave none to read. */
function sidesOf(compare: ViewContext['compare']): { mine: FlowSide; other: FlowSide } | null {
  const data = compare?.data as Partial<FlowChanges> | null | undefined
  if (!compare || !isSide(data?.from) || !isSide(data.to)) return null
  return compare.side === 'from' ? { mine: data.from, other: data.to } : { mine: data.to, other: data.from }
}

/** The conditions the study was solved in, as "name" and "value". */
function conditions({ result, stand }: Drawn): Array<[string, string]> {
  const { wind, ground, reference } = result
  // The way the thing goes and the ground are the study's, in the project's frame: what the engine answers of them is
  // in the first item's frame, which is turned and lifted as that item is.
  return [
    ['Wind', `${figure(kmh(wind.speed_ms))} km/h (${figure(wind.speed_ms)} m/s)`],
    ['Ahead', aheadWords(stand)],
    ['Ground', groundWords(ground, stand)],
    ['Reference', `${figure(reference.area_mm2 / 1e6)} m2 of frontal area (${reference.measured ? 'measured' : 'from flow.json'}), ${figure(reference.length_mm)} mm long`]
  ]
}

function mount(host: UiHost, el: HTMLElement, ctx: ViewContext): () => void {
  const doc = el.ownerDocument
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, words = '', className = ''): HTMLElementTagNameMap[K] => {
    const made = doc.createElement(tag)
    if (words) made.textContent = words
    if (className) made.className = className
    return made
  }
  const body = make('div', '', 'tunel-result')
  el.replaceChildren(make('style', CSS), body)

  const item = ctx.item.id
  /** What is on show, so that the same again leaves the panel, and the focus in it, alone. */
  let onShow = ''
  /** Marks the switch of the view the host says is drawn; set by the switches when they are on show. */
  let chosen: ((name: string | null) => void) | null = null

  function say(words: string): void {
    onShow = words
    body.replaceChildren(make('p', words, 'tunel-quiet'))
  }

  function again(): HTMLElement {
    const row = make('div', '', 'tunel-actions')
    const button = make('button', 'Build again', 'molda-button molda-button-line')
    button.type = 'button'
    // A press that is refused leaves the line, and the button, for another.
    button.addEventListener('click', () => void host.call('rebuild', { item }).catch(() => {}))
    row.append(button)
    return row
  }

  /** The sides of Compare, as `diff` told them, or none. */
  const sides = sidesOf(ctx.compare)

  /** The choice of what the item's own view draws, which the person makes here: pressure, friction or flow lines. */
  function views(drawn: { views: Array<{ name: string; label: string }> }): HTMLElement | null {
    // Compare draws the main content on both sides, whatever is chosen.
    if (ctx.compare || drawn.views.length === 0) return null
    const group = make('div', '', 'tunel-views')
    group.setAttribute('role', 'group')
    group.setAttribute('aria-label', 'View')
    const buttons = new Map<string | null, HTMLButtonElement>()
    for (const [name, label] of [[null, 'Pressure'], ...drawn.views.map(({ name, label }) => [name, label] as const)] as Array<[string | null, string]>) {
      const button = make('button', label, 'molda-button molda-button-line')
      button.type = 'button'
      // A view the host refuses (the build has changed under it) leaves the choice as it was.
      button.addEventListener('click', () => {
        try {
          host.scene.alternates.show(item, name)
        } catch {
          // The choice stays.
        }
      })
      buttons.set(name, button)
      group.append(button)
    }
    const mark = (chosen: string | null): void => {
      for (const [name, button] of buttons) button.setAttribute('aria-pressed', String(name === chosen))
    }
    try {
      mark(host.scene.alternates.get(item))
    } catch {
      mark(null)
    }
    chosen = (name) => mark(name)
    return group
  }

  function forces(drawn: Drawn): HTMLElement {
    const { items, total } = drawn.result.forces
    const grid = make('table')
    const head = make('tr')
    for (const cell of HEAD) head.append(make('th', cell))
    const top = make('thead')
    top.append(head)
    grid.append(top)
    const rows = make('tbody')
    const others = sides?.other.forces
    const mineNumber = sides?.mine.number
    const draw = (id: string, f: Forces, against: Forces | undefined): void => {
      const cells = rowOf(id, f)
      const was = against ? rowOf(id, against) : null
      const row = make('tr')
      // An item the other side has not is said in its name; the figures of a row with nothing to be set against stay plain.
      if (others && !against && id !== 'All') cells[0] = `${id} (not in #${sides!.other.number})`
      cells.forEach((cell, at) => row.append(make('td', cell, was && at > 0 && was[at] !== cell ? 'tunel-differs' : '')))
      rows.append(row)
    }
    for (const [id, f] of Object.entries(items)) draw(id, f, others?.items[id])
    // An item that only the other side has: a row that says so, so that the two tables list the same items.
    if (others && sides) {
      for (const id of Object.keys(others.items)) {
        if (items[id]) continue
        const row = make('tr')
        row.append(make('td', id))
        const gone = make('td', `not in #${mineNumber}`, 'tunel-gone')
        gone.colSpan = HEAD.length - 1
        row.append(gone)
        rows.append(row)
      }
    }
    draw('All', total, others?.total)
    grid.append(rows)
    return grid
  }

  /** The openings of a build of air through a part, one row each, with what differs from the other side of Compare in bold. */
  function openings(drawn: ThroughDrawn, other: ThroughSide | null): HTMLElement {
    const { result } = drawn
    const grid = make('table', '', 'tunel-openings')
    const head = make('tr')
    for (const cell of OPENING_HEAD) head.append(make('th', cell))
    const top = make('thead')
    top.append(head)
    grid.append(top)
    const rows = make('tbody')
    const mine: Opening[] = result.openings.map((one) => ({
      name: one.name,
      kind: one.kind,
      flow_l_s: one.flow_m3s * 1000,
      speed_ms: one.speed_ms,
      pressure_pa: one.pressure_pa,
      total_pa: one.total_pa,
      share: one.kind === 'outlet' ? (result.split[one.name] ?? null) : null
    }))
    for (const one of mine) {
      const cells = openingRow(one)
      const against = other?.openings.find((there) => there.name === one.name)
      const was = against ? openingRow(against) : null
      // An opening the other side has not is said in its name; a row with nothing to be set against stays plain.
      if (other && !against) cells[0] = `${cells[0]} (not in #${other.number})`
      const row = make('tr')
      cells.forEach((cell, at) => row.append(make('td', cell, was && at > 0 && was[at] !== cell ? 'tunel-differs' : '')))
      rows.append(row)
    }
    // An opening that only the other side has: a row that says so, so that the two tables list the same openings.
    if (other) {
      for (const there of other.openings) {
        if (mine.some((one) => one.name === there.name)) continue
        const row = make('tr')
        row.append(make('td', there.name))
        const gone = make('td', `not in #${drawn.build}`, 'tunel-gone')
        gone.colSpan = OPENING_HEAD.length - 1
        row.append(gone)
        rows.append(row)
      }
    }
    grid.append(rows)
    return grid
  }

  function drawThrough(shown: FlowShown, drawn: ThroughDrawn): void {
    const stale = ctx.compare ? null : shown.outOfDate
    const now = JSON.stringify([shown, stale])
    if (now === onShow) return
    onShow = now
    chosen = null
    const other = otherThrough(ctx.compare)
    const { result } = drawn
    const switches = views(drawn)
    const list = make('dl')
    const dropAgainst = other && figure(other.drop_pa) !== figure(result.drop_pa)
    const flow = flowIn(result.openings) * 1000
    const lines: Array<[string, string, boolean]> = [
      ['Pressure drop', `${figure(result.drop_pa)} Pa`, Boolean(dropAgainst)],
      ['Flow in', `${figure(flow)} l/s`, Boolean(other && figure(other.flow_l_s) !== figure(flow))],
      ['Reynolds number', figure(result.reynolds), false],
      [Object.keys(drawn.parts).length > 1 ? 'Parts' : 'Part', Object.entries(drawn.parts).map(([id, build]) => `${id} #${build}`).join(', '), false],
      // Where two parts meet: the air that crosses from the first into the second, and its pressure there.
      ...(result.meets ?? []).map((one): [string, string, boolean] => [
        `${one.a} to ${one.b}`,
        `${figure(one.flow_m3s * 1000)} l/s, ${figure(one.pressure_pa)} Pa (${figure(one.total_pa)} Pa total)`,
        false
      ])
    ]
    for (const [name, value, differs] of lines) list.append(make('dt', name), make('dd', value, differs ? 'tunel-differs' : ''))
    body.replaceChildren(
      make('p', drawn.verdict, 'tunel-verdict'),
      ...(switches === null ? [] : [switches]),
      ...(stale === null ? [] : [make('p', `Out of date: ${stale}.`, 'tunel-stale'), again()]),
      list,
      openings(drawn, other),
      ...(other ? [make('p', `In bold: what differs from #${other.number}.`, 'tunel-quiet')] : []),
      ...drawn.trust.map((line) => make('p', line, 'tunel-quiet'))
    )
  }

  function draw(shown: FlowShown): void {
    if (shown.through) return drawThrough(shown, shown.through)
    const { drawn } = shown
    if (!drawn) return say('Nothing built yet.')
    // In Compare a side is a build of its own, and a press would change what one side of the comparison shows.
    const stale = ctx.compare ? null : shown.outOfDate
    const now = JSON.stringify([shown, stale])
    if (now === onShow) return
    onShow = now
    chosen = null
    const switches = views(drawn)
    const list = make('dl')
    for (const [name, value] of conditions(drawn)) list.append(make('dt', name), make('dd', value))
    body.replaceChildren(
      make('p', drawn.verdict, 'tunel-verdict'),
      ...(switches === null ? [] : [switches]),
      ...(stale === null ? [] : [make('p', `Out of date: ${stale}.`, 'tunel-stale'), again()]),
      list,
      forces(drawn),
      ...(sides ? [make('p', `In bold: what differs from #${sides.other.number}.`, 'tunel-quiet')] : []),
      ...(drawn.dropped > 0 ? [make('p', `${drawn.dropped} more item${drawn.dropped === 1 ? ' is' : 's are'} in the build, not listed here.`, 'tunel-quiet')] : []),
      ...drawn.trust.map((line) => make('p', line, 'tunel-quiet'))
    )
  }

  let mounted = true
  /** Each load counts it up: an answer to an earlier one is let be. */
  let turn = 0

  async function load(): Promise<void> {
    const mine = ++turn
    const current = (): boolean => mounted && mine === turn
    const build = ctx.build?.number
    if (build === undefined) return say('Nothing built yet.')
    try {
      const shown = await host.call<FlowShown>('study', { item, build })
      if (current()) draw(shown)
    } catch {
      if (current()) say(`The result of build #${build} cannot be read.`)
    }
  }

  say(ctx.build ? 'Reading the result.' : 'Nothing built yet.')
  /** A choice made anywhere (the person's press here, the host going back to the main content) is marked at once. */
  let heard: (() => void) | null = null
  try {
    // Compare draws the main content, so it has no switches and no choice to follow.
    if (!ctx.compare) heard = host.scene.alternates.on(item, (name) => chosen?.(name))
  } catch {
    // No project is open: nothing is chosen.
  }
  const off = [
    ...(heard ? [heard] : []),
    ctx.onBuild(() => void load()),
    // In Compare nothing is said of the project as it is now, so nothing of it is listened to.
    ...(ctx.compare
      ? []
      : [
          // A change of what the study waits for (`behind`) comes with the study's state.
          host.builds.on(item, () => void load()),
          // A move of an item is no build, so the main side says it (`moveWatch`).
          host.on('moved', (body) => {
            const moved = body as { project?: unknown; item?: unknown } | null
            if (moved?.project === ctx.project.id && moved.item === item) void load()
          })
        ])
  ]
  void load()
  return () => {
    mounted = false
    for (const stop of off) stop()
    el.replaceChildren()
  }
}

export const resultPanel = (host: UiHost) => ({ mount: (el: HTMLElement, ctx: ViewContext): (() => void) => mount(host, el, ctx) })
