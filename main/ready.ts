// What tunel needs on this computer, found before it fails: uv, the engine's Python environment, gmsh, which comes with
// that environment, and OpenFOAM, which the person installs. Making the environment is the person's action: nothing else
// ever fetches anything. One check is optional: whether the environment was made from the lock there is now, which stops
// nothing, as the engine may still run in an older one.

import type { ReadinessCheck } from '@molda/sdk'
import type { Engine } from './engine'
import type { Versions } from './protocol'

/** The id of the environment check's action. */
export const MAKE = 'make'
const CURRENT_CHECK = 'environment-current'
/** The checks that may fail with the rest of tunel working. Every answer has all of them. */
export const OPTIONAL = [CURRENT_CHECK]

const MAKE_ACTION = { id: MAKE, label: 'Make it now' }

const NO_UV = 'Not found on PATH. Install it from docs.astral.sh/uv, then reopen MOLDA.'
const NOT_MADE = "Not made yet. The first time fetches gmsh's wheel, about 100 MB, so it needs the network."
const AFTER_ENVIRONMENT = 'It is looked for once the Python environment is ready.'
const WHERE = "Install ESI's OpenFOAM v2406 or newer (openfoam.com/download), or set TUNEL_OPENFOAM to its folder, then check again."

export interface ReadyDeps {
  /** Whether uv is there, as the app tells it (`host.engine.uv`). */
  uv: { found: boolean; version?: string; bundled?: true }
  /** The engine's environment, as the app tells it (`host.engine.environment`). */
  environment: { made: boolean; current: boolean }
  /** The engine's `ping`. */
  ping(): ReturnType<Engine['ping']>
  /** The engine's `versions`. */
  versions(): ReturnType<Engine['versions']>
  /** Why the environment could not be made the last time it was tried. */
  failed?: string
}

const lastLine = (words: string): string => words.trim().split('\n').at(-1)!.trim()
const said = (e: unknown): string => lastLine(e instanceof Error ? e.message : String(e))
const sentence = (words: string): string => `${words.replace(/\.$/, '')}.`

export async function checkReady(deps: ReadyDeps): Promise<ReadinessCheck[]> {
  const { found, version, bundled } = deps.uv
  // Which uv is in use is said when it is not the computer's own.
  const says = version && bundled ? `${version}, comes with MOLDA` : version
  const uv: ReadinessCheck = { id: 'uv', label: 'uv', ok: found, ...(says ? { found: says } : {}), ...(found ? {} : { fix: NO_UV }) }
  // Not tried without them: `uv run` would make an empty environment where there is none.
  if (!found || !deps.environment.made) return [uv, unmade(deps), currentCheck(deps), ...waiting()]

  // Both at once: together they have the time the app gives a check.
  const [pong, versions] = await Promise.allSettled([deps.ping(), deps.versions()])
  const label = 'Python environment'
  if (pong.status === 'rejected') {
    const why = `tunel's Python environment did not start: ${said(pong.reason)}`
    const fix = deps.failed === undefined ? why : `${sentence(why)} It could not be made again either: ${deps.failed}`
    return [uv, { id: 'environment', label, ok: false, fix, action: MAKE_ACTION }, currentCheck(deps), ...waiting()]
  }
  const environment: ReadinessCheck = { id: 'environment', label, ok: true, found: `${pong.value.engine} ${pong.value.version}` }
  return [uv, environment, currentCheck(deps), gmshCheck(versions), solverCheck(versions)]
}

/** Whether the environment was made from the engine's lock as it is now. */
function currentCheck({ uv, environment: { made, current } }: ReadyDeps): ReadinessCheck {
  const check = { id: CURRENT_CHECK }
  if (!made) {
    return { ...check, label: "Python environment's version is not known yet", ok: false, fix: 'It is looked at once the Python environment is made.', waitsFor: 'environment' }
  }
  if (current) return { ...check, label: 'Python environment is up to date', ok: true }
  return { ...check, label: 'Python environment is made for an older version', ok: false, fix: 'Make it again.', ...(uv.found ? { action: MAKE_ACTION } : {}) }
}

function unmade({ uv, environment, failed }: ReadyDeps): ReadinessCheck {
  const check = { id: 'environment', label: 'Python environment' }
  if (environment.made) return { ...check, ok: false, fix: 'It starts once uv is there.' }
  const fix = failed === undefined ? NOT_MADE : `tunel's Python environment could not be made: ${failed}`
  // With uv there, one that is not made is a first-run step the button does. With no uv there is nothing to press.
  return { ...check, ok: false, fix, ...(uv.found ? { setup: true as const, action: MAKE_ACTION } : {}) }
}

const GMSH = { id: 'gmsh', label: 'gmsh' }
/** The id is no name of the solver: its label, which the person reads, is. */
const SOLVER = { id: 'solver', label: 'OpenFOAM' }

/** The two checks that ask the engine, while there is none to ask: they wait for the environment. */
const waiting = (): ReadinessCheck[] => {
  const later = { ok: false, fix: AFTER_ENVIRONMENT, waitsFor: 'environment' }
  return [
    { ...GMSH, ...later },
    { ...SOLVER, ...later }
  ]
}

function gmshCheck(asked: PromiseSettledResult<Versions>): ReadinessCheck {
  if (asked.status === 'rejected') return { ...GMSH, ok: false, fix: `gmsh could not be looked for: ${said(asked.reason)}` }
  const { gmsh } = asked.value
  if (typeof gmsh === 'string') return { ...GMSH, ok: true, found: gmsh }
  return {
    ...GMSH,
    ok: false,
    fix: "gmsh came with tunel's environment and did not start. Install the system libraries it needs with your distribution's package manager, or make the environment again."
  }
}

/** ESI's, or the Foundation's, as `versions` found it; what is not usable says why and how to mend it. */
function solverCheck(asked: PromiseSettledResult<Versions>): ReadinessCheck {
  if (asked.status === 'rejected') return { ...SOLVER, ok: false, fix: `OpenFOAM could not be looked for: ${said(asked.reason)}` }
  const { solver } = asked.value
  if (!solver.found) return { ...SOLVER, ok: false, fix: `OpenFOAM was not found on this computer. ${WHERE}` }
  if (solver.flavour === 'foundation') {
    return { ...SOLVER, ok: false, found: `Foundation ${solver.version}`, fix: `tunel does not run the Foundation's OpenFOAM yet. ${WHERE}` }
  }
  const found = `ESI ${solver.version}`
  if (!solver.usable) return { ...SOLVER, ok: false, found, fix: `${sentence(solver.why ?? 'It cannot be used')} ${WHERE}` }
  return { ...SOLVER, ok: true, found }
}
