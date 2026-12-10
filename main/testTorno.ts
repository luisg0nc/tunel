// For the tests: torno's API as tunel uses it, answering what a test sets, and a project with two torno parts, `body`
// and `wing`, and a flow study `s1` of them, built through tunel's kind on the stand-in engine as the app would build it.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { BuildAnswer, BuildContext, BuildRecord, BuildState, Frame, ItemInfo, MainHost, ProjectRef, Ref } from '@molda/sdk'
import type { TunelCtx } from './context'
import { engineOf } from './engine'
import { flowKind } from './kind'
import { testEngine } from './testEngine'
import type { FaceGeometry, TornoApi } from './torno'

const FAKE = fileURLToPath(new URL('../test/fake-engine.mjs', import.meta.url))

/** A flat square face of 100 mm2, at its own height, whose outward normal is up. */
export const squareFace = (z: number): FaceGeometry => ({
  type: 'plane',
  area: 100,
  centre: [5, 5, z],
  normal: [0, 0, 1],
  box: { min: [0, 0, z], max: [10, 10, z] },
  mesh: { positions: [0, 0, z, 10, 0, z, 10, 10, z, 0, 10, z], triangles: [0, 1, 2, 0, 2, 3] }
})

export interface TornoStand {
  api: TornoApi
  /** The newest good build of each part; a part not named has none. */
  latest: Record<string, number | null>
  /** What `step` rejects with; null: it makes a file. */
  stepFails: string | null
  /** What a face of a build is, by ref; one not named is the square at its number's height. null: no such face. */
  faces: Record<Ref, FaceGeometry | null>
  /** The like of a ref in a later build; one not named carries to itself. null: no like. */
  likes: Record<Ref, Ref | null>
  calls: {
    step: Array<{ item: string; build?: number; parts?: string[] }>
    face: Array<{ ref: Ref; build?: number }>
    carry: Array<{ refs: Ref[]; from: number; to: number }>
  }
}

/** The bodies of each part; one not named has `body` alone. */
const BODIES: Record<string, string[]> = { manifold: ['body', 'air'], pipe: ['air'] }

export function tornoStand(root: string): TornoStand {
  const stand: TornoStand = {
    api: undefined as unknown as TornoApi,
    latest: { body: 12, wing: 7, manifold: 12, pipe: 4 },
    stepFails: null,
    faces: {},
    likes: {},
    calls: { step: [], face: [], carry: [] }
  }
  stand.api = {
    api: 1,
    latest: (_project, item) => (stand.latest[item] == null ? null : { build: stand.latest[item], parts: BODIES[item] ?? ['body'] }),
    async making() {
      return null
    },
    async step(_project, item, { build, parts, signal }) {
      signal.throwIfAborted()
      stand.calls.step.push({ item, build, ...(parts ? { parts } : {}) })
      if (stand.stepFails !== null) throw new Error(stand.stepFails)
      const file = join(root, `${item}-${build}.step`)
      writeFileSync(file, 'ISO-10303-21;\n')
      return { build: build!, file }
    },
    async face(_project, ref, { build, signal }) {
      signal.throwIfAborted()
      stand.calls.face.push({ ref, build })
      const told = Object.hasOwn(stand.faces, ref) ? stand.faces[ref] : squareFace(Number(/F(\d+)$/.exec(ref)?.[1] ?? 0))
      return told === null ? null : { ...structuredClone(told), ref, build: build! }
    },
    async carry(_project, refs, from, to, { signal }) {
      signal.throwIfAborted()
      stand.calls.carry.push({ refs: [...refs], from, to })
      return Object.fromEntries(refs.map((ref) => [ref, Object.hasOwn(stand.likes, ref) ? stand.likes[ref] : ref]))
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
  /** The builds of the parts whose folders are gone, by number. */
  gone: Set<number>
  /** tunel's `<study>/refs.json`, or another file of its by `name`; null when there is none. */
  refsFile(name?: string): { first: number; of: number; faces: Record<Ref, Ref> } | null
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
    wing: { id: 'wing', toolkit: 'torno', kind: 'part', dir: join(root, 'wing') },
    manifold: { id: 'manifold', toolkit: 'torno', kind: 'part', dir: join(root, 'manifold') },
    pipe: { id: 'pipe', toolkit: 'torno', kind: 'part', dir: join(root, 'pipe') }
  }
  const gone = new Set<number>()
  mkdirSync(study.dir)
  const torno = tornoStand(root)
  const records: BuildRecord[] = []
  const requested: Rig['requested'] = []
  const sent: Array<[string, unknown]> = []
  const state: Rig['state'] = { status: 'ok' }
  const frames: Rig['frames'] = {
    body: { position: [0, 0, 0], rotation: [0, 0, 0] },
    wing: { position: [2100, 0, 600], rotation: [0, 0, 0] },
    manifold: { position: [0, 0, 0], rotation: [0, 0, 0] },
    pipe: { position: [200, 0, 0], rotation: [0, 0, 0] }
  }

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
      out: (_p: ProjectRef, id: string, number: number) =>
        id === 's1' ? join(root, '.molda', 'tunel', 'builds', 's1', String(number)) : id in parts && !gone.has(number) ? join(root, 'out', id, String(number)) : null,
      state: () => ({ item: 's1', status: state.status, number: null, stale: false, ...(state.behind ? { behind: state.behind } : {}) }),
      request: (_p: ProjectRef, item: string, opts?: { note?: string }) => void requested.push({ item, note: opts?.note })
    },
    storage: {
      dir: async (_p: ProjectRef, ...inside: string[]) => {
        const dir = join(root, '.molda', 'tunel', ...inside)
        mkdirSync(dir, { recursive: true })
        return dir
      }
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
    gone,
    refsFile(name = 'refs.json') {
      const file = join(root, '.molda', 'tunel', 's1', name)
      return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as ReturnType<Rig['refsFile']>) : null
    },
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

/** A through study of the part `manifold`, whose body `air` is the air: one inlet and two outlets, on its faces 1, 4 and 5. */
export const THROUGH = {
  format: 1,
  type: 'through',
  items: ['manifold'],
  body: 'air',
  of_build: 12,
  inlets: [{ name: 'in', faces: ['manifold/air/F1'], speed_ms: 6 }],
  outlets: [
    { name: 'left', faces: ['manifold/air/F4'], pressure_pa: 0 },
    { name: 'right', faces: ['manifold/air/F5'], pressure_pa: 0 }
  ],
  air: { density: 1.225, viscosity: 1.5e-5 },
  mesh: 'quick',
  note: ''
}

/** A through study of two parts, `manifold` and `pipe`, whose air bodies meet: in at the manifold's face 1, out at the pipe's face 2. */
export const PARTS = {
  ...THROUGH,
  items: ['manifold', 'pipe'],
  of_build: { manifold: 12, pipe: 4 },
  inlets: [{ name: 'in', faces: ['manifold/air/F1'], speed_ms: 6 }],
  outlets: [{ name: 'out', faces: ['pipe/air/F2'], pressure_pa: 0 }]
}
