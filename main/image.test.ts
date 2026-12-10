// The image tunel's engine may run in (`engine/Containerfile`), as MOLDA's guide asks of it: a base pinned by its
// digest, the engine's environment at /opt/venv made from the lock with uv at the version MOLDA pins, the lock's hash
// as a label, no entrypoint, none of the engine's code, and the licences with where each program's source is. The
// image is no product of OpenCFD's, so no name of ours says theirs.

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

const at = (path: string): URL => new URL(path, import.meta.url)
const text = (path: string): string => readFileSync(at(path), 'utf8')
const FILE = text('../engine/Containerfile')
const SOURCES = text('../engine/image/SOURCES')

/** The Containerfile's instructions, a line each: continuations joined, comments and blank lines left out. */
const instructions = FILE.replace(/\\\n/g, ' ')
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line !== '' && !line.startsWith('#'))
const named = (word: string): string[] => instructions.filter((line) => line.split(/\s+/)[0]!.toUpperCase() === word)

const BASE = /^FROM opencfd\/openfoam-default:2512@sha256:[0-9a-f]{64} AS base$/
const UV_JSON = '../../../scripts/uv.json'

describe('engine/Containerfile', () => {
  test("starts from ESI's image by its digest, and every other stage from one before it", () => {
    const froms = named('FROM')
    expect(froms[0]).toMatch(BASE)
    const stages = new Set<string>()
    for (const from of froms) {
      const [, image, stage] = /^FROM (\S+)(?: AS (\S+))?$/.exec(from) ?? []
      expect(image, from).toBeDefined()
      if (!stages.has(image!)) expect(image).toMatch(/@sha256:[0-9a-f]{64}$/)
      if (stage) stages.add(stage)
    }
  })

  test('has no entrypoint and no command: MOLDA names the engine at each run', () => {
    expect(named('ENTRYPOINT')).toEqual(['ENTRYPOINT []'])
    expect(named('CMD')).toEqual([])
    expect(named('USER')).toEqual([])
  })

  test("copies the lock and the project's file, never the engine's code", () => {
    const copied = [...named('COPY'), ...named('ADD')].join('\n')
    expect(copied).not.toMatch(/engine\/src|engine\/tests|\bmain\/|\bui\//)
    expect(copied).toContain('engine/pyproject.toml engine/uv.lock')
    expect(FILE).not.toMatch(/^\s*COPY \.\s/m)
  })

  test('makes /opt/venv from the lock alone, frozen, with no project installed', () => {
    const sync = instructions.find((line) => line.includes(' sync '))!
    expect(sync).toMatch(/uv sync --frozen --no-install-project(\s|$)/)
    expect(sync).toContain('UV_PROJECT_ENVIRONMENT=/opt/venv')
    expect(sync).toContain('UV_PYTHON_DOWNLOADS=never')
  })

  test('takes uv by its checksum, at the version MOLDA pins where MOLDA is at hand', () => {
    const version = /^ARG UV_VERSION=(\d+\.\d+\.\d+)$/m.exec(FILE)?.[1]
    const add = named('ADD').find((line) => line.includes('astral-sh/uv'))!
    const [, sha, url] = /^ADD --checksum=sha256:([0-9a-f]{64}) (\S+) /.exec(add) ?? []
    expect(version).toBeDefined()
    expect(url).toBe('https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/uv-x86_64-unknown-linux-musl.tar.gz')
    // Inside MOLDA's tree the pin is at hand: the image's uv is the one a package of MOLDA carries.
    if (!existsSync(at(UV_JSON))) return
    // One file for Linux, or since MOLDA ran on the Mac too, one for each platform.
    type File = { url: string; sha256: string }
    const pin = JSON.parse(text(UV_JSON)) as { version: string; platforms?: Record<string, File> } & Partial<File>
    const linux = (pin.platforms?.['linux-x64'] ?? pin) as File
    expect(version).toBe(pin.version)
    expect(url!.replace('${UV_VERSION}', version!)).toBe(linux.url)
    expect(sha).toBe(linux.sha256)
  })

  test("labels the image with the lock's hash, and refuses to build with a hash that is not the lock's", () => {
    expect(named('LABEL').join('\n')).toMatch(/\bme\.luisg\.molda\.lock="?\$\{LOCK_SHA256\}"?/)
    expect(FILE).toMatch(/echo "\$\{LOCK_SHA256\}  \/opt\/engine\/uv\.lock" \| sha256sum -c/)
  })

  test('works as any user: what it holds is readable by all', () => {
    expect(FILE).toMatch(/chmod -R a\+rX \/opt\/venv \/licenses/)
  })

  test('carries the licences and says where the source of each GPL program is', () => {
    expect(FILE).toContain('engine/image/SOURCES /licenses/SOURCES')
    const gmsh = /"gmsh==(\d+\.\d+\.\d+)"/.exec(text('../engine/pyproject.toml'))![1]
    expect(SOURCES).toContain(`gmsh ${gmsh}`)
    expect(SOURCES).toContain(`gmsh-${gmsh}-source.tgz`)
    const digest = /@(sha256:[0-9a-f]{64})/.exec(named('FROM')[0]!)![1]!
    expect(SOURCES).toContain(digest)
    expect(SOURCES).toContain('OpenFOAM-v2512')
    expect(SOURCES).toMatch(/apt-get source/)
  })
})

describe('names', () => {
  /** Every file and folder of the toolkit that is pushed, by its path. */
  function paths(folder = '..'): string[] {
    return readdirSync(at(folder), { withFileTypes: true }).flatMap((entry) => {
      if (['node_modules', 'dist', '.git', '.venv', '__pycache__', '.pytest_cache'].includes(entry.name)) return []
      const path = `${folder}/${entry.name}`
      return entry.isDirectory() ? [path, ...paths(path)] : [path]
    })
  }

  test("no file or folder is named after OpenCFD's product, and the image is tunel's", () => {
    expect(paths().filter((path) => /openfoam/i.test(path.replace(/^\.\.\//, '')))).toEqual([])
    const manifest = JSON.parse(text('../toolkit.json')) as { container?: { image: string } }
    expect(manifest.container?.image).toBe('ghcr.io/luisg0nc/tunel-engine')
  })
})
