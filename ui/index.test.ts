import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { SceneToolDef, UiHost } from '@molda/sdk/ui'
import { describe, expect, it } from 'vitest'
import { activate } from './index'

const TOOLKIT = fileURLToPath(new URL('..', import.meta.url))

function registered() {
  const panels: string[] = []
  const layers: string[] = []
  const tools: Array<{ kind: string; tool: SceneToolDef }> = []
  const host = {
    panels: { register: (kind: string, id: string) => void panels.push(`${kind}/${id}`) },
    scene: {
      layers: { register: (kind: string) => void layers.push(kind) },
      tools: { register: (kind: string, tool: SceneToolDef) => void tools.push({ kind, tool }) }
    }
  } as unknown as UiHost
  activate(host)
  return { panels, layers, tools }
}

describe("tunel's window", () => {
  it('has the result and study panels, the layer of the flow and of the cut, and the three tools of the cut for a study', () => {
    const { panels, layers, tools } = registered()
    expect(panels).toEqual(['flow/result', 'flow/study'])
    expect(layers).toEqual(['flow', 'flow'])
    expect(tools.map(({ kind, tool }) => [kind, tool.id])).toEqual([['flow', 'cut'], ['flow', 'cut-axis'], ['flow', 'cut-value']])
  })

  // The icon rules of docs/toolkits.md: a regular file under 16 KB that starts as an SVG, on a 24 by 24 viewBox. The build
  // copies each into `dist/icons/`, which is where the tools name them.
  it('names icons that are files here, under the rules, and that the build copies', () => {
    for (const { tool } of registered().tools) {
      const name = tool.icon.replace(/^dist\/icons\//, '')
      const file = join(TOOLKIT, 'icons', 'tools', name)
      expect(lstatSync(file).isFile()).toBe(true)
      const svg = readFileSync(file, 'utf8')
      expect(Buffer.byteLength(svg)).toBeLessThan(16 * 1024)
      expect(svg).toMatch(/^<svg [^>]*viewBox="0 0 24 24"/)
      expect(svg).not.toMatch(/<script|<image|href=|url\(|\son[a-z]+=/)
    }
    expect(readFileSync(join(TOOLKIT, 'build.mjs'), 'utf8')).toContain("icons/tools/")
  })
})
