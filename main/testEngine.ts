// For the tests: what `host.engine.start` does, as far as the client can tell. MOLDA does this itself,
// and its own tests hold it to the rest: a toolkit imports no file of the host's.

import { spawn } from 'node:child_process'
import type { Engine, MainHost } from '@molda/sdk'

const TAIL_LINES = 200
const GRACE_MS = 2000
const LAST_WORDS_MS = 500

export type RawSpec = Parameters<MainHost['engine']['start']>[0]

function startRaw({ command: [file, ...args], cwd, env }: RawSpec): Engine {
  const child = spawn(file, args, { cwd, env: { ...(process.env as Record<string, string>), ...env }, detached: true, stdio: 'pipe' })
  const signalGroup = (signal: NodeJS.Signals): void => {
    if (child.pid === undefined || child.pid <= 1) return
    try {
      process.kill(-child.pid, signal)
    } catch {
      // The group has gone.
    }
  }
  let tail = ''
  const hear = (text: string): void => {
    tail = (tail + text).split('\n').slice(-TAIL_LINES - 1).join('\n')
  }
  let gone = false
  let leave!: (how: { code: number | null; signal: string | null }) => void
  const exited = new Promise<{ code: number | null; signal: string | null }>((done) => (leave = done))
  child.stdin.on('error', () => {})
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', hear)
  child.on('error', (e) => {
    if (child.pid !== undefined) return
    gone = true
    hear(`could not run ${file}: ${e.message}\n`)
    leave({ code: null, signal: null })
  })
  child.on('exit', (code, signal) => {
    signalGroup('SIGKILL')
    gone = true
    child.stdin.destroy()
    if (child.stderr.readableEnded) return leave({ code, signal })
    const late = setTimeout(() => leave({ code, signal }), LAST_WORDS_MS)
    child.stderr.once('end', () => {
      clearTimeout(late)
      leave({ code, signal })
    })
  })
  const goneWithin = (ms: number): Promise<boolean> =>
    new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), ms)
      void exited.then(() => {
        clearTimeout(timer)
        resolve(true)
      })
    })
  let disposing: Promise<void> | undefined
  return {
    stdin: child.stdin,
    stdout: child.stdout,
    stderrTail: () => tail.replace(/\n$/, ''),
    exited,
    dispose: () =>
      (disposing ??= (async () => {
        if (gone) return void (await exited)
        child.stdin.end()
        if (await goneWithin(GRACE_MS)) return
        signalGroup('SIGTERM')
        if (await goneWithin(GRACE_MS)) return
        signalGroup('SIGKILL')
        await goneWithin(GRACE_MS)
      })())
  }
}

export const testEngine = { start: startRaw as unknown as MainHost['engine']['start'] }
