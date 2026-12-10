// tunel is written to move into a repository of its own: nothing in this folder reaches outside it but `@molda/sdk`,
// zod, three and Node. Its tests and its build also use the tools that run them.
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'

const TOOLKIT = fileURLToPath(new URL('..', import.meta.url))
const SOURCE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/
/** Not ours to read: what is installed and built, and the engine, which is Python. */
const SKIPPED = new Set(['node_modules', 'dist', 'engine'])
const PACKAGES = /^(?:@molda\/sdk|zod|three)(?:\/.*)?$|^node:/
const TOOLS: Array<[RegExp, RegExp]> = [
  [/(?:\.test\.(?:ts|mjs)|^vitest\.config\.ts)$/, /^vitest(?:\/.*)?$/],
  [/^build\.mjs$/, /^esbuild$/],
  // The check by hand against the real engine, which bundles `main/engine.ts` for Node to read.
  [/^test\/real-solve\.mjs$/, /^esbuild$/]
]
const IMPORTS = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)['"]([^'"\n]+)['"]/gm

/** The imports of a file, by its path from the toolkit's folder, that it may not make. */
function outside(file: string, text: string): string[] {
  return [...text.matchAll(IMPORTS)]
    .map((found) => found[1]!)
    .filter((named) => {
      if (named.startsWith('.')) {
        const way = relative(TOOLKIT, resolve(TOOLKIT, dirname(file), named))
        return way === '..' || way.startsWith(`..${sep}`)
      }
      return !PACKAGES.test(named) && !TOOLS.some(([files, allowed]) => files.test(file) && allowed.test(named))
    })
    .map((named) => `${file}: ${named}`)
}

function sources(folder = ''): string[] {
  return readdirSync(resolve(TOOLKIT, folder), { withFileTypes: true }).flatMap((entry) => {
    const path = folder ? `${folder}/${entry.name}` : entry.name
    if (entry.isDirectory()) return SKIPPED.has(entry.name) || entry.name.startsWith('.') ? [] : sources(path)
    return SOURCE.test(entry.name) ? [path] : []
  })
}

// Written so that this file's own imports are not taken for them.
const sample = (named: string): string => `import { a } from ${JSON.stringify(named)}`.replaceAll('"', "'")

describe('the guard', () => {
  test.each(['../../torno/main/api', '../../../host/src/shared/app', 'semver', 'fs', 'yaml'])('refuses %s', (named) => {
    expect(outside('main/a.ts', sample(named))).toEqual([`main/a.ts: ${named}`])
  })

  test.each(['./engine', '../toolkit.json', '@molda/sdk', '@molda/sdk/ui', 'zod', 'three', 'three/addons/loaders/GLTFLoader.js', 'node:fs/promises'])('takes %s', (named) => {
    expect(outside('main/a.ts', sample(named))).toEqual([])
  })

  test("takes a tool only in the files it runs", () => {
    expect(outside('main/a.test.ts', sample('vitest'))).toEqual([])
    expect(outside('test/site.test.mjs', sample('vitest'))).toEqual([])
    expect(outside('build.mjs', sample('esbuild'))).toEqual([])
    expect(outside('main/a.ts', sample('vitest'))).toEqual(['main/a.ts: vitest'])
  })
})

test('no file of tunel imports from outside it but what it may', () => {
  const files = sources()
  // Fails rather than pass on nothing if the walk ever looks in the wrong place.
  expect(files).toEqual(expect.arrayContaining(['main/index.ts', 'ui/index.ts', 'test/fake-engine.mjs', 'build.mjs']))
  // This file's own samples aside.
  const others = files.filter((file) => file !== 'main/imports.test.ts')
  expect(others.flatMap((file) => outside(file, readFileSync(resolve(TOOLKIT, file), 'utf8')))).toEqual([])
})
