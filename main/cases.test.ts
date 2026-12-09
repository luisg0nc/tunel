import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { MainHost } from '@molda/sdk'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CASES, clearCases } from './cases'

let root: string
let asked: string[]
const host = (): Pick<MainHost, 'cache'> =>
  ({
    cache: {
      dir: async (...names: string[]) => {
        asked.push(names.join('/'))
        const dir = join(root, 'cache', ...names)
        mkdirSync(dir, { recursive: true })
        return dir
      }
    }
  }) as unknown as Pick<MainHost, 'cache'>

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'molda-tunel-cases-'))
  asked = []
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('the folder of cases', () => {
  it('is cases, in the toolkit\'s cache', async () => {
    expect(CASES).toBe('cases')
    await clearCases(host())
    expect(asked).toEqual(['cases'])
  })

  it('takes away what a killed run left, files and folders, and leaves the folder', async () => {
    const dir = join(root, 'cache', CASES)
    mkdirSync(join(dir, 'case-1234', 'constant', 'polyMesh'), { recursive: true })
    writeFileSync(join(dir, 'case-1234', 'constant', 'polyMesh', 'points'), 'x')
    writeFileSync(join(dir, 'stray'), 'x')
    expect(await clearCases(host())).toBe(2)
    expect(existsSync(dir)).toBe(true)
    expect(existsSync(join(dir, 'case-1234'))).toBe(false)
    expect(existsSync(join(dir, 'stray'))).toBe(false)
  })

  it('does nothing where there is nothing, and where the folder was never made', async () => {
    expect(await clearCases(host())).toBe(0)
    expect(await clearCases(host())).toBe(0)
  })

  it('follows no link: a link is taken away and what it points at stays, whole and in it', async () => {
    const elsewhere = join(root, 'elsewhere')
    mkdirSync(join(elsewhere, 'inner'), { recursive: true })
    writeFileSync(join(elsewhere, 'inner', 'keep'), 'mine')
    writeFileSync(join(root, 'file'), 'mine')
    const dir = join(root, 'cache', CASES)
    mkdirSync(join(dir, 'case-1'), { recursive: true })
    symlinkSync(elsewhere, join(dir, 'to-folder'))
    symlinkSync(join(root, 'file'), join(dir, 'to-file'))
    // A link inside a case, too.
    symlinkSync(elsewhere, join(dir, 'case-1', 'inside'))
    expect(await clearCases(host())).toBe(3)
    expect(() => lstatSync(join(dir, 'to-folder'))).toThrow()
    expect(readFileSync(join(elsewhere, 'inner', 'keep'), 'utf8')).toBe('mine')
    expect(readFileSync(join(root, 'file'), 'utf8')).toBe('mine')
  })
})
