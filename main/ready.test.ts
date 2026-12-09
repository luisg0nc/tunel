import { describe, expect, it, vi } from 'vitest'
import type { Versions } from './protocol'
import { checkReady, MAKE, OPTIONAL, type ReadyDeps } from './ready'

const made = { made: true, current: true }
const notMade = { made: false, current: false }

const ESI = { found: true, flavour: 'esi', version: 'v2606', api: 2606, dir: '/x', mpi: true, usable: true, why: null } as const
const versions = (over: Partial<Versions> = {}): Versions => ({ engine: 'tunel_kernel', version: '1.0.0', protocol: 1, gmsh: '4.15.2', solver: ESI, ...over })

function deps(over: Partial<ReadyDeps> = {}): ReadyDeps {
  return {
    uv: { found: true, version: '0.9.1' },
    environment: made,
    ping: async () => ({ engine: 'tunel_kernel', version: '1.0.0', protocol: 1 }),
    versions: async () => versions(),
    ...over
  }
}

const byId = async (id: string, over: Partial<ReadyDeps> = {}) => (await checkReady(deps(over))).find((one) => one.id === id)!

const make = { id: MAKE, label: 'Make it now' }
const NOT_MADE = "Not made yet. The first time fetches gmsh's wheel, about 100 MB, so it needs the network."
const AFTER = 'It is looked for once the Python environment is ready.'
const waitingGmsh = { id: 'gmsh', label: 'gmsh', ok: false, fix: AFTER, waitsFor: 'environment' }
const waitingSolver = { id: 'solver', label: 'OpenFOAM', ok: false, fix: AFTER, waitsFor: 'environment' }
const WHERE = "Install ESI's OpenFOAM v2406 or newer (openfoam.com/download), or set TUNEL_OPENFOAM to its folder, then check again."

describe('checkReady', () => {
  it('says when the uv in use is the one that came with MOLDA', async () => {
    expect(await byId('uv', { uv: { found: true, version: '0.13.10', bundled: true } })).toStrictEqual({ id: 'uv', label: 'uv', ok: true, found: '0.13.10, comes with MOLDA' })
  })

  it('finds uv, the environment, gmsh and OpenFOAM, each with its version', async () => {
    expect(await checkReady(deps())).toStrictEqual([
      { id: 'uv', label: 'uv', ok: true, found: '0.9.1' },
      { id: 'environment', label: 'Python environment', ok: true, found: 'tunel_kernel 1.0.0' },
      { id: 'environment-current', label: 'Python environment is up to date', ok: true },
      { id: 'gmsh', label: 'gmsh', ok: true, found: '4.15.2' },
      { id: 'solver', label: 'OpenFOAM', ok: true, found: 'ESI v2606' }
    ])
  })

  it('lets the check of the lock alone fail, and names the solver by no word of its own in an id', async () => {
    expect(OPTIONAL).toEqual(['environment-current'])
    for (const check of await checkReady(deps())) expect(check.id).not.toMatch(/openfoam/i)
  })

  it('with an environment not made, answers one first-run step, the rest waiting for it, and runs nothing', async () => {
    const [ping, ask] = [vi.fn(), vi.fn()]
    expect(await checkReady(deps({ environment: notMade, ping, versions: ask }))).toStrictEqual([
      { id: 'uv', label: 'uv', ok: true, found: '0.9.1' },
      { id: 'environment', label: 'Python environment', ok: false, fix: NOT_MADE, setup: true, action: make },
      { id: 'environment-current', label: "Python environment's version is not known yet", ok: false, fix: 'It is looked at once the Python environment is made.', waitsFor: 'environment' },
      waitingGmsh,
      waitingSolver
    ])
    for (const run of [ping, ask]) expect(run).not.toHaveBeenCalled()
  })

  it('with no uv, says where to get it, offers nothing to press and runs nothing', async () => {
    const [ping, ask] = [vi.fn(), vi.fn()]
    const checks = await checkReady(deps({ uv: { found: false }, environment: notMade, ping, versions: ask }))
    expect(checks[0]).toStrictEqual({ id: 'uv', label: 'uv', ok: false, fix: 'Not found on PATH. Install it from docs.astral.sh/uv, then reopen MOLDA.' })
    expect(checks[1]).toStrictEqual({ id: 'environment', label: 'Python environment', ok: false, fix: NOT_MADE })
    expect(checks.slice(3)).toStrictEqual([waitingGmsh, waitingSolver])
    for (const run of [ping, ask]) expect(run).not.toHaveBeenCalled()
  })

  it('says why the environment could not be made the last time', async () => {
    expect(await byId('environment', { environment: notMade, failed: 'no network' })).toMatchObject({
      fix: "tunel's Python environment could not be made: no network",
      setup: true
    })
  })

  it('with an environment made and no uv, starts nothing', async () => {
    expect(await byId('environment', { uv: { found: false } })).toStrictEqual({ id: 'environment', label: 'Python environment', ok: false, fix: 'It starts once uv is there.' })
  })

  it('offers to make again an environment that does not start', async () => {
    const checks = await checkReady(deps({ ping: async () => Promise.reject(new Error('Traceback\nModuleNotFoundError: no module')) }))
    expect(checks[1]).toStrictEqual({
      id: 'environment',
      label: 'Python environment',
      ok: false,
      fix: "tunel's Python environment did not start: ModuleNotFoundError: no module",
      action: make
    })
    expect(checks.slice(3)).toStrictEqual([waitingGmsh, waitingSolver])
  })

  it('says an environment made from another lock is old, which stops nothing', async () => {
    expect(await byId('environment-current', { environment: { made: true, current: false } })).toStrictEqual({
      id: 'environment-current',
      label: 'Python environment is made for an older version',
      ok: false,
      fix: 'Make it again.',
      action: make
    })
  })

  it('says how to mend a gmsh that does not start', async () => {
    expect(await byId('gmsh', { versions: async () => versions({ gmsh: null }) })).toStrictEqual({
      id: 'gmsh',
      label: 'gmsh',
      ok: false,
      fix: "gmsh came with tunel's environment and did not start. Install the system libraries it needs with your distribution's package manager, or make the environment again."
    })
  })

  describe('the solver', () => {
    it('says where to get ESI’s OpenFOAM when none is found', async () => {
      expect(await byId('solver', { versions: async () => versions({ solver: { found: false } }) })).toStrictEqual({
        id: 'solver',
        label: 'OpenFOAM',
        ok: false,
        fix: `OpenFOAM was not found on this computer. ${WHERE}`
      })
    })

    it("says tunel does not run the Foundation's yet, and what was found", async () => {
      const solver = { ...ESI, flavour: 'foundation', version: '13', usable: false, why: 'x' } as const
      expect(await byId('solver', { versions: async () => versions({ solver }) })).toStrictEqual({
        id: 'solver',
        label: 'OpenFOAM',
        ok: false,
        found: 'Foundation 13',
        fix: `tunel does not run the Foundation's OpenFOAM yet. ${WHERE}`
      })
    })

    it('says what is wrong with an ESI install that cannot be used, in the engine’s words', async () => {
      const solver = { ...ESI, version: 'v2312', api: 2312, usable: false, why: 'ESI v2312 is too old: v2406 or newer is needed.' }
      expect(await byId('solver', { versions: async () => versions({ solver }) })).toStrictEqual({
        id: 'solver',
        label: 'OpenFOAM',
        ok: false,
        found: 'ESI v2312',
        fix: `ESI v2312 is too old: v2406 or newer is needed. ${WHERE}`
      })
    })

    it('is fine with a usable one', async () => {
      expect(await byId('solver')).toMatchObject({ ok: true, found: 'ESI v2606' })
    })
  })

  it('says why neither could be looked for', async () => {
    const checks = await checkReady(deps({ versions: async () => Promise.reject(new Error('it did not answer in 15 s')) }))
    expect(checks.slice(3)).toStrictEqual([
      { id: 'gmsh', label: 'gmsh', ok: false, fix: 'gmsh could not be looked for: it did not answer in 15 s' },
      { id: 'solver', label: 'OpenFOAM', ok: false, fix: 'OpenFOAM could not be looked for: it did not answer in 15 s' }
    ])
  })
})
