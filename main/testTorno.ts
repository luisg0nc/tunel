// For the tests: torno's API as tunel uses it, answering what a test sets, and a project with two torno parts, `body`
// and `wing`, and a flow study `s1` of them, built through tunel's kind on the stand-in engine as the app would build it.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { BuildAnswer, BuildContext, BuildRecord, BuildState, Frame, ItemInfo, MainHost, ProjectRef } from '@molda/sdk'
import type { TunelCtx } from './context'
import { engineOf } from './engine'
import { flowKind } from './kind'
import { testEngine } from './testEngine'
import type { TornoApi } from './torno'

const FAKE = fileURLToPath(new URL('../test/fake-engine.mjs', import.meta.url))

export interface TornoStand {
  api: TornoApi
  /** The newest good build of each part; a part not named has none. */
  latest: Record<string, number | null>
  /** What `step` rejects with; null: it makes a file. */
  stepFails: string | null
  calls: { step: Array<{ item: string; build?: number }> }
}

export function tornoStand(root: string): TornoStand {
  const stand: TornoStand = {
    api: undefined as unknown as TornoApi,
    latest: { body: 12, wing: 7 },
    stepFails: null,
    calls: { step: [] }
  }
  stand.api = {
    api: 1,
    latest: (_project, item) => (stand.latest[item] == null ? null : { build: stand.latest[item], parts: ['body'] }),
    async making() {
      return null
    },
    async step(_project, item, { build, signal }) {
      signal.throwIfAborted()
      stand.calls.step.push({ item, build })
      if (stand.stepFails !== null) throw new Error(stand.stepFails)
      const file = join(root, `${item}-${build}.step`)
      writeFileSync(file, 'ISO-10303-21;\n')
      return { build: build!, file }
    },
    async face() {
      return null
    },
    async carry(_project, refs) {
      return Object.fromEntries(refs.map((ref) => [ref, ref]))
    }
  }
  return stand
}

/** The study as the spec has it: two parts in a wind of 100 km/h on a road. */
export const FLOW = {
  format: 1,
  type: 'outside',
  items: ['body', 'wing'],
  wind: { speed_ms: 27.8, ahead: [1, 0, 0], yaw_deg: 0, pitch_deg: 0 },
  ground: { at: 'lowest', moving: true },
  air: { density: 1.225, viscosity: 1.5e-5 },
  mesh: 'quick',
  reference: { area_mm2: null, length_mm: null },
  note: '100 km/h, track ride height'
}

export interface Built {
  answer: BuildAnswer
  out: string
  /** Each progress line, as the app words it. */
  progress: string[]
}

export interface Rig {
  root: string
  project: ProjectRef
  /** The study `s1`. */
  study: ItemInfo
  parts: Record<string, ItemInfo>
  torno: TornoStand
  ctx: TunelCtx
  /** The records of `s1`, newest first. */
  records: BuildRecord[]
  /** What `builds.state` says of `s1`. */
  state: { status: BuildState['status']; behind?: string[] }
  /** The builds of `s1` that were asked for, with their notes. */
  requested: Array<{ item: string; note?: string }>
  /** Where each part stands in the project; a part with null is not placed. */
  frames: Record<string, Frame | null>
  /** What tunel sent its window, in order. */
  sent: Array<[string, unknown]>
  /** Writes `flow.json`: an object as JSON, a string as it is. */
  write(flow: unknown): void
  /** Builds `s1` as the app does, handed each part's newest good build in `torno.latest`. */
  build(given?: { signal?: AbortSignal; onProgress?: (line: string) => void }): Promise<Built>
  close(): void
}

export function rig(): Rig {
  const root = mkdtempSync(join(tmpdir(), 'molda-tunel-'))
  const project: ProjectRef = { id: 'p1', dir: root, name: 'wind' }
  const study: ItemInfo = { id: 's1', toolkit: 'tunel', kind: 'flow', dir: join(root, 's1') }
  const parts: Record<string, ItemInfo> = {
    body: { id: 'body', toolkit: 'torno', kind: 'part', dir: join(root, 'body') },
    wing: { id: 'wing', toolkit: 'torno', kind: 'part', dir: join(root, 'wing') }
  }
  mkdirSync(study.dir)
  const torno = tornoStand(root)
  const records: BuildRecord[] = []
  const requested: Rig['requested'] = []
  const sent: Array<[string, unknown]> = []
  const state: Rig['state'] = { status: 'ok' }
  const frames: Rig['frames'] = { body: { position: [0, 0, 0], rotation: [0, 0, 0] }, wing: { position: [2100, 0, 600], rotation: [0, 0, 0] } }

  const host = {
    ui: { send: (event: string, body: unknown) => void sent.push([event, body]) },
    toolkit: { id: 'tunel', dir: fileURLToPath(new URL('..', import.meta.url)), version: '0.1.0' },
    items: {
      get: (_p: ProjectRef, id: string) => [study, ...Object.values(parts)].find((one) => one.id === id) ?? null,
      list: () => [study, ...Object.values(parts)],
      frame: (_p: ProjectRef, id: string) => (id === 's1' ? frames.body : (frames[id] ?? null))
    },
    builds: {
      latest: (_p: ProjectRef, id: string, most = 1) => (id === 's1' ? records.slice(0, most) : []),
      out: (_p: ProjectRef, id: string, number: number) => (id === 's1' ? join(root, '.molda', 'tunel', 'builds', 's1', String(number)) : null),
      state: () => ({ item: 's1', status: state.status, number: null, stale: false, ...(state.behind ? { behind: state.behind } : {}) }),
      request: (_p: ProjectRef, item: string, opts?: { note?: string }) => void requested.push({ item, note: opts?.note })
    },
    cache: { dir: async (...names: string[]) => join(root, 'cache', 'tunel', ...names) },
    engine: { start: testEngine.start },
    log: () => {}
  } as unknown as MainHost
  const ctx: TunelCtx = { host, torno: torno.api, engine: engineOf(host, FAKE), lines: [] }
  let number = 0

  const one: Rig = {
    root,
    project,
    study,
    parts,
    torno,
    ctx,
    records,
    state,
    requested,
    frames,
    sent,
    write(value) {
      writeFileSync(join(study.dir, 'flow.json'), typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`)
    },
    async build(given = {}) {
      number += 1
      const out = join(root, '.molda', 'tunel', 'builds', 's1', String(number))
      mkdirSync(out, { recursive: true })
      const file = join(study.dir, 'flow.json')
      const sources: Record<string, string> = existsSync(file) ? { 'flow.json': createHash('sha256').update(readFileSync(file)).digest('hex') } : {}
      const progress: string[] = []
      const context: BuildContext = {
        project,
        number,
        signal: given.signal ?? new AbortController().signal,
        out,
        sources,
        shared: {},
        skipped: [],
        reads: Object.fromEntries(
          Object.entries(torno.latest)
            .filter(([, build]) => build != null)
            .map(([id, build]) => [id, { number: build!, out: join(root, 'out', id, String(build)) }])
        ),
        progress: (line, fraction) => {
          progress.push(fraction === undefined ? line : `${line} (${Math.floor(fraction * 100)}%)`)
          given.onProgress?.(line)
        }
      }
      const answer = await flowKind(ctx).build!(study, context)
      if (!context.signal.aborted) {
        records.unshift({
          item: 's1', number, status: answer.ok ? 'ok' : 'failed', startedAt: '', endedAt: '', verdict: answer.verdict, problems: answer.problems ?? [],
          sources, kept: true, counts: { error: 0, warning: 0, info: 0 }, ...(answer.data === undefined ? {} : { data: answer.data }),
          ...(answer.scene ? { scene: answer.scene } : {}), ...(answer.alternates ? { alternates: answer.alternates } : {})
        })
      }
      return { answer, out, progress }
    },
    close: () => rmSync(root, { recursive: true, force: true })
  }
  return one
}
