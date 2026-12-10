import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { MainHost } from '@molda/sdk'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { flowKind } from './kind'
import { registerStudyEdit, type FlowFile } from './studyEdit'
import { FLOW, rig, type Rig } from './testTorno'

let r: Rig
const handlers: Record<string, (body: unknown, ctx: { project: unknown }) => unknown> = {}
/** What `writeSource` was asked, and what it refuses with when set. */
let writes: Array<{ item: string; path: string; text: string; was: string }>
let refuses: string | null

const sha = (text: string): string => createHash('sha256').update(text).digest('hex')
const file = (): string => readFileSync(join(r.study.dir, 'flow.json'), 'utf8')

beforeEach(() => {
  r = rig()
  writes = []
  refuses = null
  const items = r.ctx.host.items as MainHost['items']
  Object.assign(r.ctx.host.ui, { handle: (op: string, fn: (typeof handlers)[string]) => void (handlers[op] = fn) })
  // As the host does it: the file whole, over the bytes that were read, and nothing for another toolkit's item.
  Object.assign(items, {
    readSource: async (_p: unknown, id: string, path: string) => {
      if (id !== 's1') throw new Error(`${id} is no item of tunel`)
      const text = readFileSync(join(r.study.dir, path), 'utf8')
      return { text, sha256: sha(text) }
    },
    writeSource: async (_p: unknown, id: string, edit: { path: string; text: string; was: string }) => {
      writes.push({ item: id, ...edit })
      if (refuses !== null) throw new Error(refuses)
      if (sha(file()) !== edit.was) throw new Error('flow.json changed since it was read: nothing is written. Read it again, and show what it says now')
      writeFileSync(join(r.study.dir, edit.path), edit.text)
      return { sha256: sha(edit.text) }
    }
  })
  registerStudyEdit(r.ctx)
})
afterEach(() => r.close())

const read = (item = 's1') => handlers.flowFile!({ item }, { project: r.project }) as Promise<FlowFile>
const write = (body: unknown) => handlers.flowWrite!(body, { project: r.project }) as Promise<{ sha256: string }>

describe('what the panel is told of the study file', () => {
  it('is its text and its hash, read through the host, and that it may be changed here', async () => {
    r.write(FLOW)
    expect(await read()).toEqual({ text: file(), sha256: sha(file()), writable: true })
  })

  it('on a MOLDA with no writeSource is the text, read from the folder, and that it may not be changed here', async () => {
    r.write(FLOW)
    delete (r.ctx.host.items as Partial<MainHost['items']>).readSource
    delete (r.ctx.host.items as Partial<MainHost['items']>).writeSource
    expect(await read()).toEqual({ text: file(), sha256: null, writable: false })
  })

  it('refuses an item that is not a study of tunel, and no project', async () => {
    r.write(FLOW)
    await expect(read('body')).rejects.toThrow('body is not a flow study.')
    await expect(read('Nope')).rejects.toThrow()
    await expect(Promise.resolve().then(() => handlers.flowFile!({ item: 's1' }, { project: null }))).rejects.toThrow('No project is open')
  })
})

describe('the write the panel asks for in the press of Apply', () => {
  it('changes only the values asked for, over the hash the panel read, and keeps the rest of the file as written', async () => {
    const written = `{\n    "format": 1, "items": ["body", "wing"],\n    "wind": { "speed_ms": 27.8, "ahead": "+x" },\n    "mine": "kept",\n    "mesh": "quick",\n    "note": "as Claude wrote it"\n}`
    r.write(written)
    const answer = await write({ item: 's1', was: sha(written), values: { speed: '20', mesh: 'normal' } })
    expect(file()).toBe(written.replace('27.8', '20').replace('"quick"', '"normal"'))
    expect(answer).toEqual({ sha256: sha(file()) })
    expect(writes).toEqual([{ item: 's1', path: 'flow.json', text: file(), was: sha(written) }])
  })

  it('refuses a value the check that reads a study refuses, in its words, and writes nothing', async () => {
    r.write(FLOW)
    const before = file()
    await expect(write({ item: 's1', was: sha(before), values: { speed: '300' } })).rejects.toThrow('flow.json: wind.speed_ms must be a number over 0, at most 102 m/s.')
    await expect(write({ item: 's1', was: sha(before), values: { mesh: 'huge' } })).rejects.toThrow('flow.json: mesh must be one of quick, normal, fine.')
    expect(writes).toEqual([])
    expect(file()).toBe(before)
  })

  it('refuses a value for anything that is no control: the parts, the faces, the build, the type', async () => {
    r.write(FLOW)
    for (const values of [{ items: '["x"]' }, { type: 'through' }, { of_build: '3' }, { speed: 20 }]) {
      await expect(write({ item: 's1', was: sha(file()), values })).rejects.toThrow(/is not a value the Study panel changes|takes/)
    }
    expect(writes).toEqual([])
  })

  it("passes on the host's refusal as it gives it: a turn, a job, a long build, the toolkit switched off", async () => {
    r.write(FLOW)
    for (const words of [
      'Claude is working, or waits for you in the chat: change it when its turn has ended',
      's1 is being built, and a change would lose that build: cancel it first, or wait for it to end',
      'tunel is switched off in this project: nothing is written'
    ]) {
      refuses = words
      await expect(write({ item: 's1', was: sha(file()), values: { speed: '20' } })).rejects.toThrow(words)
    }
  })

  it('is refused by the host where the file changed since the panel read it', async () => {
    r.write(FLOW)
    const was = sha(file())
    r.write({ ...FLOW, mesh: 'fine' })
    await expect(write({ item: 's1', was, values: { speed: '20' } })).rejects.toThrow('flow.json changed since it was read')
    expect(JSON.parse(file())).toEqual({ ...FLOW, mesh: 'fine' })
  })

  it('says that a MOLDA before 1.3 cannot change the file here', async () => {
    r.write(FLOW)
    delete (r.ctx.host.items as Partial<MainHost['items']>).writeSource
    await expect(write({ item: 's1', was: sha(file()), values: { speed: '20' } })).rejects.toThrow('Changing the study here needs MOLDA 1.3 or later.')
  })

  it('refuses a body that is not one: no hash, values that are not text', async () => {
    r.write(FLOW)
    await expect(write({ item: 's1', values: { speed: '20' } })).rejects.toThrow()
    await expect(write({ item: 's1', was: sha(file()), values: ['20'] })).rejects.toThrow()
  })
})

describe('the file followed', () => {
  it('is told to the window each time the kind is asked what a study reads, which the host does after a change of its file', async () => {
    r.write(FLOW)
    await flowKind(r.ctx).reads!(r.study, { project: r.project, signal: new AbortController().signal })
    expect(r.sent).toContainEqual(['flowChanged', { project: 'p1', item: 's1' }])
  })
})
