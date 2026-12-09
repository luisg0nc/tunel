// `@molda/sdk` comes from a file on a release of MOLDA's repository, never from a registry. Standing alone,
// `package.json` names that address as the dependency, and nothing else passes. Inside MOLDA's workspace, known by its
// `sdk/` two folders up, it may name a range instead, which is linked to `sdk/`, with the address in `pnpm.overrides`,
// which wins over the range without a word. Either way this holds the version in the address to what the toolkit says
// it is written against.

import { existsSync, readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

const at = (path: string): URL => new URL(path, import.meta.url)
const read = (path: string): unknown => JSON.parse(readFileSync(at(path), 'utf8'))
const manifest = read('../package.json') as {
  devDependencies: Record<string, string>
  pnpm?: { overrides?: Record<string, string> }
}
const toolkit = read('../toolkit.json') as { sdk: string }

const RELEASED = /^https:\/\/github\.com\/luisg0nc\/molda\/releases\/download\/sdk-v(\d+\.\d+\.\d+)\/molda-sdk-\1\.tgz$/
const WORKSPACE_SDK = '../../../sdk/package.json'
const inWorkspace = existsSync(at(WORKSPACE_SDK)) && (read(WORKSPACE_SDK) as { name?: string }).name === '@molda/sdk'
const named = manifest.devDependencies['@molda/sdk']!
const override = manifest.pnpm?.overrides?.['@molda/sdk']
const address = override ?? named

test('the SDK is a released file: the dependency itself, or in the workspace an override of the very version the range names', () => {
  if (!inWorkspace) expect(override, 'standing alone, the dependency is the address, with no override').toBeUndefined()
  expect(address).toMatch(RELEASED)
  if (override !== undefined) expect(named).toBe(`^${RELEASED.exec(override)![1]}`)
})

test("the manifest's sdk range takes the version in the address", () => {
  const [major, minor, patch] = RELEASED.exec(address)![1]!.split('.').map(Number) as [number, number, number]
  expect(toolkit.sdk).toMatch(/^\^[1-9]\d*\.\d+\.\d+$/)
  const [from, fromMinor, fromPatch] = toolkit.sdk.slice(1).split('.').map(Number) as [number, number, number]
  expect(major).toBe(from)
  expect(minor > fromMinor || (minor === fromMinor && patch >= fromPatch)).toBe(true)
})
