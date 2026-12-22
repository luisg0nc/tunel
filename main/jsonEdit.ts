// A change of some values of a JSON file that keeps the rest of it as it was written: the order of the keys, the keys
// tunel does not know, the spacing, the new lines, a byte order mark and the last new line. Only the text of each value
// asked for is replaced. A key that is not there is put after the last key of its object, spaced as that one is. Pure,
// and with no Node in it, so that the panel previews a change with the same code that makes it.

/** Where a value is: the keys of objects and the indexes of lists, from the top. */
export type JsonPath = Array<string | number>

export interface JsonChange {
  path: JsonPath
  /** Any JSON value. A new object or list is written on one line. */
  value: unknown
}

interface Span {
  start: number
  end: number
}
type Node =
  | (Span & { kind: 'object'; members: Array<{ key: string; keyStart: number; keyEnd: number; value: Node }> })
  | (Span & { kind: 'list'; items: Node[] })
  | (Span & { kind: 'scalar' })

const BOM = '﻿'
const SPACE = /[ \t\n\r]/

/** Where each value of `text`, which JSON.parse has read, starts and ends. */
function spans(text: string, from: number): Node {
  let at = from
  const skip = (): void => {
    while (at < text.length && SPACE.test(text[at]!)) at++
  }
  const string = (): void => {
    // At the opening quote: on to the one that ends it, past each escaped character.
    at++
    while (text[at] !== '"') at += text[at] === '\\' ? 2 : 1
    at++
  }
  const value = (): Node => {
    skip()
    const start = at
    const first = text[at]
    if (first === '{') {
      at++
      const members: Extract<Node, { kind: 'object' }>['members'] = []
      skip()
      while (text[at] !== '}') {
        const keyStart = at
        string()
        const keyEnd = at
        skip()
        at++ // the colon
        members.push({ key: JSON.parse(text.slice(keyStart, keyEnd)) as string, keyStart, keyEnd, value: value() })
        skip()
        if (text[at] === ',') at++
        skip()
      }
      at++
      return { kind: 'object', start, end: at, members }
    }
    if (first === '[') {
      at++
      const items: Node[] = []
      skip()
      while (text[at] !== ']') {
        items.push(value())
        skip()
        if (text[at] === ',') at++
        skip()
      }
      at++
      return { kind: 'list', start, end: at, items }
    }
    if (first === '"') string()
    else while (at < text.length && !SPACE.test(text[at]!) && !',]}'.includes(text[at]!)) at++
    return { kind: 'scalar', start, end: at }
  }
  return value()
}

/** A value as JSON on one line, an object as `{ "key": value }`. */
function inline(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(inline).join(', ')}]`
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value)
    return entries.length === 0 ? '{}' : `{ ${entries.map(([key, one]) => `${JSON.stringify(key)}: ${inline(one)}`).join(', ')} }`
  }
  return JSON.stringify(value)
}

/** The value under the rest of a path that is not there yet: `{ "a": { "b": value } }` for `["a", "b"]`. */
function nested(rest: JsonPath, value: unknown): unknown {
  return rest.reduceRight((inside, key) => (typeof key === 'number' ? [inside] : { [key]: inside }), value)
}

const pathWords = (path: JsonPath): string => path.map((key, i) => (typeof key === 'number' ? `[${key}]` : i === 0 ? key : `.${key}`)).join('')

function editOne(text: string, start: number, { path, value }: JsonChange): string {
  const replace = (span: Span, by: string): string => text.slice(0, span.start) + by + text.slice(span.end)
  let node = spans(text, start)
  for (let i = 0; i < path.length; i++) {
    const key = path[i]!
    if (node.kind === 'object' && typeof key === 'string') {
      // The last of a key said twice is the one JSON.parse reads.
      const member = node.members.findLast((one) => one.key === key)
      if (member) {
        node = member.value
        continue
      }
      const put = `${JSON.stringify(key)}: ${inline(nested(path.slice(i + 1), value))}`
      const last = node.members.at(-1)
      if (!last) return replace(node, `{ ${put} }`)
      // Spaced as the last key is: what comes before it, and between it and its value.
      let before = last.keyStart
      while (before > node.start && SPACE.test(text[before - 1]!)) before--
      const lead = text.slice(before, last.keyStart)
      const colon = text.slice(last.keyEnd, last.value.start)
      return text.slice(0, last.value.end) + `,${lead}${JSON.stringify(key)}${colon}${inline(nested(path.slice(i + 1), value))}` + text.slice(last.value.end)
    }
    if (node.kind === 'list' && typeof key === 'number') {
      const item = node.items[key]
      if (!item) throw new Error(`${pathWords(path.slice(0, i + 1))} is not in the file`)
      node = item
      continue
    }
    if (typeof key === 'number') throw new Error(`${pathWords(path.slice(0, i))} is not a list`)
    // A value of another shape where an object is wanted: the object takes its place.
    return replace(node, inline(nested(path.slice(i), value)))
  }
  return replace(node, inline(value))
}

/**
 * `text` with each change made, in order, and nothing else changed. It throws for text that is not JSON, and for a
 * path through a list to an index the list has not.
 */
export function editJson(text: string, changes: JsonChange[]): string {
  const start = text.startsWith(BOM) ? BOM.length : 0
  let edited = text
  for (const change of changes) {
    JSON.parse(edited.slice(start))
    edited = editOne(edited, start, change)
  }
  JSON.parse(edited.slice(start))
  return edited
}
