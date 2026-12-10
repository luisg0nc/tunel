import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type MainHost, parseManifest, type ReadinessCheck, SDK_VERSION } from '@molda/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import manifest from '../toolkit.json'
import { activate, deactivate } from './index'
import { MAKE } from './ready'
import { type RawSpec, testEngine } from './testEngine'

const FAKE = fileURLToPath(new URL('../test/fake-engine.mjs', import.meta.url))
const TOOLKIT = fileURLToPath(new URL('..', import.meta.url))

/** The cache folder of a fake host: the real one is `<MOLDA's cache>/toolkits/<id>/`. */
let cacheRoot: string

beforeEach(() => {
  cacheRoot = mkdtempSync(join(tmpdir(), 'molda-tunel-index-'))
})

afterEach(async () => {
  await deactivate()
  vi.unstubAllEnvs()
  rmSync(cacheRoot, { recursive: true, force: true })
})

describe('the manifest', () => {
  it('reads whole, with nothing to warn about', () => {
    const parsed = parseManifest(manifest)
    expect(parsed).toMatchObject({ ok: true })
    expect(parsed).not.toHaveProperty('warnings')
  })

  it('says what the plan gives', () => {
    expect(manifest).toStrictEqual({
      id: 'tunel',
      name: 'tunel',
      version: '0.4.0',
      sdk: '^1.3.0',
      description: 'Flow studies of torno parts in a wind tunnel on this computer: the drag, the lift and the pressure on the skin, solved with OpenFOAM',
      icon: { light: 'icons/tunel.svg' },
      items: [{ kind: 'flow', name: 'Flow study' }],
      dependsOn: ['torno'],
      main: 'dist/main.js',
      ui: 'dist/ui.js',
      panels: [
        { id: 'result', kind: 'flow', name: 'Result' },
        { id: 'study', kind: 'flow', name: 'Study' }
      ],
      skill: 'skill',
      // The image's digest is written by a release, from what the image workflow printed.
      container: { image: 'ghcr.io/luisg0nc/tunel-engine', digests: { 'linux/amd64': manifest.container.digests['linux/amd64'] }, megabytes: 634 }
    })
    expect(SDK_VERSION).toMatch(/^1\./)
  })

  // gmsh has no wheel for Linux on arm64, so there is no image for it; MPI fits in a container's own shared memory.
  it('offers its image for amd64 alone, by digest, with no network and no more shared memory', () => {
    expect(manifest.container.digests['linux/amd64']).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(Object.keys(manifest.container.digests)).toEqual(['linux/amd64'])
    expect(manifest.container).not.toHaveProperty('network')
    expect(manifest.container).not.toHaveProperty('shm')
  })

  // The logo rules of docs/toolkits.md: a regular `.svg` file under 64 KB that starts as an SVG, with `xmlns` and a
  // square `viewBox`, which runs and fetches nothing.
  it('names a logo that passes the logo rules', () => {
    const path = join(TOOLKIT, manifest.icon.light)
    expect(path.endsWith('.svg')).toBe(true)
    expect(lstatSync(path).isFile()).toBe(true)
    const svg = readFileSync(path, 'utf8')
    expect(Buffer.byteLength(svg)).toBeLessThan(64 * 1024)
    const [, root] = /^(?:\s|<\?xml[^>]*\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>)*<svg\s([^>]*)>/i.exec(svg)!
    expect(root).toContain('xmlns="http://www.w3.org/2000/svg"')
    const [, width, height] = /viewBox="0 0 (\d+) (\d+)"/.exec(root!)!
    expect(width).toBe(height)
    expect(svg).not.toMatch(/<script|<style|<image|href=|url\(|\son[a-z]+=|currentColor/)
  })

  it('has a skill folder with the skill, and names OpenFOAM only as the program it runs', () => {
    expect(lstatSync(join(TOOLKIT, 'skill', 'tunel-study', 'SKILL.md')).isFile()).toBe(true)
    // The word is in no id: the toolkit's, its kind's, its tools' and its package's names.
    expect(JSON.stringify([manifest.id, manifest.items, manifest.panels]).toLowerCase()).not.toContain('openfoam')
    expect(JSON.parse(readFileSync(join(TOOLKIT, 'package.json'), 'utf8')).name).toBe('molda-toolkit-tunel')
  })
})

type Action = Parameters<MainHost['readiness']['onAction']>[1]

/** The part of a host that activating uses. torno is what `api` says it provides. */
function fakeHost(api: unknown = { api: 1 }) {
  const actions = new Map<string, Action>()
  const optional: string[] = []
  const specs: RawSpec[] = []
  const tools: string[] = []
  const handled: string[] = []
  const contributed: unknown[] = []
  const kinds: string[] = []
  const checks: string[] = []
  const logged: string[] = []
  const sync = vi.fn(async (_spec: { project: string }, say: (line: string) => void) => say('Resolved'))
  const uv = vi.fn(async () => ({ found: true, version: '0.9.1' }))
  const environment = vi.fn(async () => ({ made: false, current: false, dir: '/nowhere' }))
  let check!: () => Promise<ReadinessCheck[]>
  const members = {
    toolkit: { id: 'tunel', dir: TOOLKIT, version: '0.1.0' },
    use: (id: string) => (id === 'torno' ? api : null),
    log: (message: string) => void logged.push(message),
    cache: {
      dir: async (...names: string[]) => {
        const dir = join(cacheRoot, ...names)
        mkdirSync(dir, { recursive: true })
        return dir
      }
    },
    items: { registerKind: (kind: { kind: string }) => void kinds.push(kind.kind) },
    ui: { handle: (op: string) => void handled.push(op), send: vi.fn() },
    brief: { registerCheck: (check: { id: string }) => void checks.push(check.id) },
    tools: { register: (tool: { name: string }) => void tools.push(tool.name) },
    session: { contribute: (part: unknown) => void contributed.push(part) },
    readiness: {
      register: (run: typeof check, opts?: { optional?: string[] }) => {
        check = run
        optional.push(...(opts?.optional ?? []))
      },
      onAction: (id: string, run: Action) => actions.set(id, run)
    },
    engine: {
      start: (spec: RawSpec) => {
        specs.push(spec)
        return testEngine.start(spec as never)
      },
      python: () => {
        throw new Error('not made')
      },
      uv,
      environment,
      sync
    }
  }
  // A member of the SDK's host that this fake does not have is an error at once, in words, never a quiet undefined: a
  // call of one that is not there must fail the test that makes it.
  const host = new Proxy(members, {
    get(target, key, receiver) {
      if (typeof key === 'symbol' || key in target) return Reflect.get(target, key, receiver)
      throw new Error(`the fake host has no \`${key}\`: add it to fakeHost, as the SDK's MainHost has it`)
    }
  }) as unknown as MainHost
  return { host, logged, actions, optional, specs, sync, uv, environment, tools, handled, contributed, kinds, checks, check: () => check() }
}

/** Lets the work `activate` starts in the background end. */
async function settle(): Promise<void> {
  await deactivate()
}

describe('activate', () => {
  it("throws, in words, without torno's API 1", () => {
    expect(() => activate(fakeHost({ api: 2 }).host)).toThrow("tunel needs torno's API 1; this torno gives 2")
    expect(() => activate(fakeHost(null).host)).toThrow("tunel needs torno's API 1; this torno gives none")
  })

  it("registers the flow kind, the tools, the prompt's lines and what the window asks", () => {
    const { host, kinds, tools, handled, contributed, checks } = fakeHost()
    activate(host)
    expect(kinds).toEqual(['flow'])
    expect(checks).toEqual(['drag-under', 'downforce-at-least', 'lift-at-least', 'cd-under', 'pressure-drop-under', 'flow-at-least'])
    expect(tools).toEqual(['result', 'studies', 'rebuild'])
    expect(handled.sort()).toEqual(['flowFile', 'flowWrite', 'probe', 'rebuild', 'skinBox', 'study'])
    expect(contributed).toHaveLength(1)
  })

  it('clears the cases a killed run left, at once, and logs nothing of it', async () => {
    const { host, logged } = fakeHost()
    const left = join(cacheRoot, 'cases', 'case-1')
    mkdirSync(left, { recursive: true })
    writeFileSync(join(left, 'points'), 'x')
    activate(host)
    await settle()
    expect(existsSync(left)).toBe(false)
    expect(logged).toEqual([])
  })

  it('writes to the app\'s log with host.log when the cases cannot be cleared, and goes on', async () => {
    const { host, logged, kinds } = fakeHost()
    // A file where the folder of cases should be: the folder cannot be made.
    writeFileSync(join(cacheRoot, 'cases'), 'in the way')
    activate(host)
    await settle()
    expect(logged).toHaveLength(1)
    expect(logged[0]).toMatch(/^tunel: its cases could not be cleared: /)
    expect(kinds).toEqual(['flow'])
  })

  it('fails at once for a member the fake host lacks, so a slip like a missing host.log fails a test', () => {
    const { host } = fakeHost()
    expect(() => (host as unknown as { nothing: unknown }).nothing).toThrow('the fake host has no `nothing`')
  })

  it('registers its readiness, the lock check optional, and the action that makes the environment', async () => {
    const { host, actions, optional, sync, check } = fakeHost()
    activate(host)
    expect(optional).toEqual(['environment-current'])
    expect((await check()).map((one) => one.id)).toEqual(['uv', 'environment', 'environment-current', 'gmsh', 'solver'])
    const lines: string[] = []
    await actions.get(MAKE)!((line) => lines.push(line), new AbortController().signal)
    expect(sync).toHaveBeenCalledWith({ project: 'engine' }, expect.any(Function), expect.any(AbortSignal))
    expect(lines).toEqual(['Resolved'])
  })

  it('says why the environment could not be made, once it has been tried', async () => {
    const { host, actions, sync, check } = fakeHost()
    activate(host)
    sync.mockRejectedValueOnce(new Error('no network'))
    await expect(actions.get(MAKE)!(() => {}, new AbortController().signal)).rejects.toThrow('no network')
    expect((await check())[1]).toMatchObject({ fix: "tunel's Python environment could not be made: no network" })
  })

  it('in a container, asks for Docker and the image in place of uv, and gets the image with the same action', async () => {
    const { host, uv, environment, actions, sync, check } = fakeHost()
    Object.assign(host.engine, {
      where: () => 'container',
      runtime: async () => ({ found: true, kind: 'docker', version: '29.8.1', usable: true })
    })
    environment.mockResolvedValue({
      made: false,
      current: false,
      dir: '/nowhere',
      problem: 'The image is not here yet: press Get the image.',
      image: { ref: `ghcr.io/luisg0nc/tunel-engine@sha256:${'0'.repeat(64)}`, megabytes: 700 }
    } as never)
    activate(host)
    const checks = await check()
    expect(checks.map((one) => one.id)).toEqual(['container', 'image', 'environment', 'environment-current', 'gmsh', 'solver'])
    expect(checks[1]).toMatchObject({ ok: false, setup: true, action: { id: MAKE, label: 'Get the image, about 700 MB' } })
    expect(uv).not.toHaveBeenCalled()
    await actions.get(MAKE)!(() => {}, new AbortController().signal)
    expect(sync).toHaveBeenCalledWith({ project: 'engine' }, expect.any(Function), expect.any(AbortSignal))
  })

  it('is ready on the stand-in, with no uv and no environment', async () => {
    vi.stubEnv('MOLDA_TEST', '1')
    vi.stubEnv('MOLDA_TUNEL_ENGINE', FAKE)
    const { host, uv, environment, specs, check } = fakeHost()
    activate(host)
    expect((await check()).filter((one) => !one.ok)).toEqual([])
    expect(uv).not.toHaveBeenCalled()
    expect(environment).not.toHaveBeenCalled()
    expect(specs.map((spec) => spec.command.slice(1))).toEqual([[FAKE, 'ping'], [FAKE, 'versions']])
  })

  it('pays the stand-in no mind outside a test run', async () => {
    vi.stubEnv('MOLDA_TEST', '')
    vi.stubEnv('MOLDA_TUNEL_ENGINE', FAKE)
    const { host, uv, specs, check } = fakeHost()
    activate(host)
    await check()
    expect(uv).toHaveBeenCalled()
    expect(specs).toEqual([])
  })
})
