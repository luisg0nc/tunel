// tunel's side of its engine, the Python package in `engine/` (its run protocol, protocol 1, is in engine/README.md and
// `protocol.ts`): one process for each op, `python -m tunel_kernel <op> [args]`, each of whose lines on stdout is one JSON
// object. The app starts, owns and ends the process. gmsh and the solver's programs run under it, in the same process
// group, so what ends it ends them.

import { createInterface } from 'node:readline'
import type { Engine as Process, MainHost } from '@molda/sdk'
import type { AnyResult, Result, Stage, Versions } from './protocol'

const PROJECT = 'engine'
const MODULE = 'tunel_kernel'
/**
 * The engine's whole run of one solve: a little past the `run_s` a job gives it (14 100 s), so that its own words of a
 * timeout come first, and inside the 240 minutes a build is given.
 */
export const RUN_MS = 14_200_000
const TOO_LONG = 'The solve ran past its time and was stopped.'
/** How long the last lines of an engine that has gone are waited for. */
const LAST_WORDS_MS = 500
/** What of an engine's stderr is said when it ends with no answer. */
const SAID_LINES = 20

/**
 * A run of the engine that gave no answer. `code` is the engine's own when it said why (`job`, `surface_open`,
 * `overlap`, `no_solver`, `mesh`, `diverged`, `timeout`, `mach`, `crash`). tunel's are `timeout`, `cancelled`, `crash`
 * (it ended with no end line) and `not_ready` (it may not be started now). `stage` is where it was, '' for before the
 * first.
 */
export class EngineFailed extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly stage = ''
  ) {
    super(message)
    this.name = 'EngineFailed'
  }
}

export interface Engine {
  ping(signal: AbortSignal): Promise<{ engine: string; version: string; protocol: number }>
  versions(signal: AbortSignal): Promise<Versions>
  /** Runs one solve; `onStage` hears each stage line. Rejects with `EngineFailed` (code, message, stage) on `{ ok: false }`. */
  /** A solve of either shape of job answers the result of its own: the caller names it, and checks `type`. */
  solve<R extends AnyResult = Result>(job: string, out: string, onStage: (e: Stage) => void, signal: AbortSignal): Promise<R>
}

/**
 * For the tests of the app: a Node program that speaks as the engine does (`test/fake-engine.mjs`), run in its place.
 * It is heard under `MOLDA_TEST=1` alone.
 */
export const standInOf = (env: Record<string, string | undefined> = process.env): string | undefined =>
  env.MOLDA_TEST === '1' ? env.MOLDA_TUNEL_ENGINE : undefined

type Line = Record<string, unknown>

const isRecord = (value: unknown): value is Line => typeof value === 'object' && value !== null && !Array.isArray(value)

function parsed(text: string): Line | null {
  try {
    const value: unknown = JSON.parse(text)
    return isRecord(value) ? value : null
  } catch {
    return null
  }
}

const cancelled = (signal: AbortSignal, stage: string): EngineFailed =>
  new EngineFailed(
    'cancelled',
    (signal.reason as { name?: unknown } | undefined)?.name === 'TimeoutError' ? "tunel's engine did not answer in time." : "The run of tunel's engine was cancelled.",
    stage
  )

function noAnswer(proc: Process, { code, signal }: { code: number | null; signal: string | null }): string {
  const said = proc.stderrTail().trim().split('\n').slice(-SAID_LINES).join('\n')
  const how = signal ? `it was ended by ${signal}` : code === null ? 'it did not run' : `it exited with status ${code}`
  return `tunel's engine ended with no answer: ${said || how}`
}

export function engineOf(host: MainHost, standIn?: string, runMs = RUN_MS): Engine {
  /**
   * What an op is run with. With nothing synced, nothing is ever downloaded by it: until the environment is made, by the
   * person's action, the app refuses, in words. `process.execPath` is the app's own Electron, which runs as Node when
   * told to.
   */
  const spec = (args: string[]): { command: string[]; env: Record<string, string> } =>
    standIn
      ? { command: [process.execPath, standIn, ...args], env: { ELECTRON_RUN_AS_NODE: '1' } }
      : host.engine.python({ project: PROJECT, module: MODULE, args, sync: false })

  /**
   * One process, until it has gone: the line that `isAnswer` took for its end. It rejects, with the process gone, for
   * one whose signal aborts, that takes longer than `limitMs`, that says `ok: false` or that ends with no answer.
   */
  async function run(
    args: string[],
    signal: AbortSignal,
    isAnswer: (line: Line) => boolean,
    { limitMs, onLine }: { limitMs?: number; onLine?: (line: Line) => void } = {}
  ): Promise<Line> {
    let stage = ''
    if (signal.aborted) throw cancelled(signal, stage)
    let proc: Process
    try {
      const { command, env } = spec(args)
      // Python writes no bytecode: it would leave __pycache__ in the toolkit's `engine/src`.
      proc = host.engine.start({ command, cwd: host.toolkit.dir, env: { ...env, PYTHONDONTWRITEBYTECODE: '1' } })
    } catch (e) {
      throw new EngineFailed('not_ready', e instanceof Error ? e.message : String(e))
    }
    let answer: Line | undefined
    const lines = createInterface({ input: proc.stdout })
    lines.on('line', (text) => {
      const line = parsed(text)
      if (!line) return
      if (line.ok === false || isAnswer(line)) {
        answer = line
        return
      }
      if (typeof line.stage === 'string') stage = line.stage
      onLine?.(line)
    })
    const read = new Promise<void>((done) => lines.once('close', done))

    let stopped: EngineFailed | undefined
    const stop = (why: EngineFailed): void => {
      stopped ??= why
      void proc.dispose()
    }
    const abort = (): void => stop(cancelled(signal, stage))
    signal.addEventListener('abort', abort, { once: true })
    const timer = limitMs === undefined ? undefined : setTimeout(() => stop(new EngineFailed('timeout', TOO_LONG, stage)), limitMs)
    let late: NodeJS.Timeout | undefined
    try {
      const how = await proc.exited
      // What it wrote may be read after it has gone.
      await Promise.race([read, new Promise<void>((done) => (late = setTimeout(done, LAST_WORDS_MS)))])
      if (stopped) throw stopped
      if (!answer) throw new EngineFailed('crash', noAnswer(proc, how), stage)
      if (answer.ok === false) {
        throw new EngineFailed(String(answer.code ?? 'crash'), String(answer.message ?? 'The engine refused without saying why.'), String(answer.at ?? stage))
      }
      return answer
    } finally {
      clearTimeout(timer)
      clearTimeout(late)
      signal.removeEventListener('abort', abort)
      await proc.dispose()
    }
  }

  return {
    async ping(signal) {
      return (await run(['ping'], signal, (line) => typeof line.protocol === 'number')) as Awaited<ReturnType<Engine['ping']>>
    },
    async versions(signal) {
      return (await run(['versions'], signal, (line) => line.ok === true)) as unknown as Versions
    },
    async solve<R extends AnyResult = Result>(job: string, out: string, onStage: (e: Stage) => void, signal: AbortSignal): Promise<R> {
      const end = await run(['solve', '--job', job, '--out', out], signal, (line) => line.ok === true, {
        limitMs: runMs,
        onLine: (line) => {
          if (line.event !== 'stage' || typeof line.stage !== 'string' || typeof line.line !== 'string') return
          try {
            onStage({ stage: line.stage, line: line.line, ...(typeof line.fraction === 'number' ? { fraction: line.fraction } : {}) })
          } catch (e) {
            console.error(e)
          }
        }
      })
      return end.result as R
    }
  }
}
