// For the tests of what reads a solved study: the rig of `testTorno.ts` with what those register on the host.

import type { ItemInfo, SessionPart, ToolDef, ToolReply } from '@molda/sdk'
import { type Rig, rig } from './testTorno'

export interface SolvedRig extends Rig {
  tools: Map<string, ToolDef>
  /** What the toolkit contributed to the session, in order. */
  contributed: SessionPart[]
  /** The project's items, which a test may take from or add to. */
  items: ItemInfo[]
  tool(name: string, input?: Record<string, unknown>): Promise<ToolReply>
}

export function solvedRig(): SolvedRig {
  const base = rig()
  const tools = new Map<string, ToolDef>()
  const contributed: SessionPart[] = []
  const items = [base.study, ...Object.values(base.parts)]
  const host = base.ctx.host
  Object.assign(host.items, { list: () => items, get: (_p: unknown, id: string) => items.find((one) => one.id === id) ?? null })
  Object.assign(host, {
    tools: { register: (def: ToolDef) => tools.set(def.name, def) },
    session: { contribute: (part: SessionPart) => contributed.push(part) }
  })
  return Object.assign(base, {
    tools,
    contributed,
    items,
    tool: async (name: string, input: Record<string, unknown> = {}) =>
      tools.get(name)!.run(input, { project: base.project, signal: new AbortController().signal })
  })
}
