// Bundles the toolkit's two modules, each into one file with what it imports inside it: `dist/main.js`, which runs in
// the app's main process, and `dist/ui.js`, which runs in its window. Each has to be one file: when the app reloads a
// toolkit, only that file is read again. three.js stays out of the second: the window has the app's own copy. The
// engine is not built: uv runs it from `engine/`. The scene tools' icons are copied into `dist/icons/`.

import { cpSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const shared = {
  absWorkingDir: fileURLToPath(new URL('.', import.meta.url)),
  bundle: true,
  format: 'esm',
  logLevel: 'warning'
}

await build({ ...shared, entryPoints: ['main/index.ts'], outfile: 'dist/main.js', platform: 'node', target: 'node22' })
await build({ ...shared, entryPoints: ['ui/index.ts'], outfile: 'dist/ui.js', platform: 'browser', target: 'es2023', external: ['three', 'three/addons/*'] })

// The scene tools' icons go in `dist/` too: the manifest does not name them, and `molda-pack` takes `dist/` and what it names.
cpSync(new URL('icons/tools/', import.meta.url), new URL('dist/icons/', import.meta.url), { recursive: true })
