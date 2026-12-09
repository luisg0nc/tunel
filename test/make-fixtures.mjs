// Writes `fixtures/solved/`: the skin of one cube, as the stand-in engine answers it for a job with one item named
// `body`. Run it again when `glb.mjs` changes: `node test/make-fixtures.mjs`.

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { refsOf, skin } from './glb.mjs'

const folder = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'solved')
mkdirSync(folder, { recursive: true })
writeFileSync(join(folder, 'flow.glb'), skin(['body']))
writeFileSync(join(folder, 'flow.refs.json'), `${JSON.stringify(refsOf(['body']))}\n`)
