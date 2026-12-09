// The Result panel of a study: the verdict, the conditions it was solved in, the forces on each item and on all of
// them, how far to trust it, and a line when the project has moved on since (with Build again). It draws what the main
// side tells of the build on show (`window.ts`), and asks again when the study builds, when its state changes and when
// an item moves. In Compare each side draws its own build and says nothing of the project as it is now.

import type { UiHost, ViewContext } from '@molda/sdk/ui'
import type { Forces } from '../main/protocol'
import type { FlowShown } from '../main/window'
import { aheadWords, figure, groundWords, kmh, liftWords, SIDE_WORDS, signed } from '../main/words'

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

  function forces(drawn: Drawn): HTMLElement {
    const { items, total } = drawn.result.forces
    const grid = make('table')
    const head = make('tr')
    for (const cell of HEAD) head.append(make('th', cell))
    const top = make('thead')
    top.append(head)
    grid.append(top)
    const rows = make('tbody')
    for (const cells of [...Object.entries(items).map(([id, f]) => rowOf(id, f)), rowOf('All', total)]) {
      const row = make('tr')
      for (const cell of cells) row.append(make('td', cell))
      rows.append(row)
    }
    grid.append(rows)
    return grid
  }

  function draw(shown: FlowShown): void {
    const { drawn } = shown
    if (!drawn) return say('Nothing built yet.')
    // In Compare a side is a build of its own, and a press would change what one side of the comparison shows.
    const stale = ctx.compare ? null : shown.outOfDate
    const now = JSON.stringify([shown, stale])
    if (now === onShow) return
    onShow = now
    const list = make('dl')
    for (const [name, value] of conditions(drawn)) list.append(make('dt', name), make('dd', value))
    body.replaceChildren(
      make('p', drawn.verdict, 'tunel-verdict'),
      ...(stale === null ? [] : [make('p', `Out of date: ${stale}.`, 'tunel-stale'), again()]),
      list,
      forces(drawn),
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
  const off = [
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
