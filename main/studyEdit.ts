// What the Study panel asks of the main side: the study's flow.json as it is now, and, in the press of its Apply, the
// person's change of some of its values, which the host writes for them (`items.writeSource`, SDK 1.3). tunel never
// writes in an item's folder itself. Only the values staged change, by `studyForm.ts`, and the new text is held to
// `readFlow`, as every build of it is, before the host is asked.

import { z } from 'zod'
import type { TunelCtx } from './context'
import { flowText } from './kind'
import { FLOW_FILE, readFlow } from './study'
import { formOf, stagedText } from './studyForm'

/** What the panel is told of the file: its text, its hash (null where it was read without the host), and whether it may be changed here. */
export interface FlowFile {
  text: string
  sha256: string | null
  writable: boolean
}

const ITEM_ID = /^[a-z][a-z0-9-]{0,39}$/
const named = z.object({ item: z.string().regex(ITEM_ID) })
const change = named.extend({
  was: z.string(),
  values: z.record(z.string(), z.string({ error: 'values takes the text of each field' }))
})

export function registerStudyEdit(ctx: TunelCtx): void {
  const { host } = ctx

  /** The item, held to being one of tunel's studies in the open project. */
  const studyOf = (project: Parameters<typeof host.items.get>[0] | null, body: unknown) => {
    if (!project) throw new Error('No project is open')
    const { item } = named.parse(body)
    const found = host.items.get(project, item)
    if (found?.toolkit !== 'tunel' || found.kind !== 'flow') throw new Error(`${item} is not a flow study.`)
    return { project, item: found }
  }

  host.ui.handle('flowFile', async (body, { project }): Promise<FlowFile> => {
    const { project: open, item } = studyOf(project, body)
    const { readSource, writeSource } = host.items
    if (readSource) {
      const { text, sha256 } = await readSource(open, item.id, FLOW_FILE)
      return { text, sha256, writable: typeof writeSource === 'function' }
    }
    // A MOLDA before 1.3: the values are shown, and changed by Claude alone.
    const text = await flowText(item)
    if (text === null) throw new Error(`${FLOW_FILE} is missing.`)
    return { text, sha256: null, writable: false }
  })

  // Reached only by the press of the panel's Apply, which is the person's yes: what it names, and nothing else, is written.
  host.ui.handle('flowWrite', async (body, { project }) => {
    const { project: open, item } = studyOf(project, body)
    const { was, values } = change.parse(body)
    const { readSource, writeSource } = host.items
    if (!readSource || !writeSource) throw new Error('Changing the study here needs MOLDA 1.3 or later.')
    const now = await readSource(open, item.id, FLOW_FILE)
    const read = formOf(now.text)
    if ('why' in read) throw new Error(read.why)
    const ids = new Set(read.form.controls.map((one) => one.id))
    for (const id of Object.keys(values)) if (!ids.has(id)) throw new Error(`${id} is not a value the Study panel changes.`)
    const text = stagedText(now.text, read.form, values)
    const refused = readFlow(text).problems.filter((one) => one.severity === 'error')
    if (refused.length > 0) throw new Error(`Nothing is written: ${refused.map((one) => one.message).join(' ')}`)
    // Over the bytes the panel read: a save since then is the host's to refuse, and the panel reads the file again.
    return writeSource(open, item.id, { path: FLOW_FILE, text, was })
  })
}
