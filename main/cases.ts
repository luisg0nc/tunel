// Where the engine makes its cases, which are large and belong to no build: the toolkit's cache folder, `cases/`. A run
// that is ended takes its case away; one that is killed leaves it, so each start of the toolkit clears the folder.

import { lstat, readdir, rm, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import type { MainHost } from '@molda/sdk'

/** The folder of the toolkit's cache the engine makes its cases in. */
export const CASES = 'cases'

/**
 * Removes what is in the folder of cases, and never follows a link: a link is taken away and what it points to is not
 * touched. A folder that cannot be made or read is nothing to clear. It tells whoever asks how many it took away.
 */
export async function clearCases(host: Pick<MainHost, 'cache'>): Promise<number> {
  const dir = await host.cache.dir(CASES)
  let gone = 0
  for (const name of await readdir(dir)) {
    const path = join(dir, name)
    // `rm` takes a link inside a folder away as a link, and a link given to it is taken away as one too: the stat says it.
    if ((await lstat(path)).isSymbolicLink()) await unlink(path)
    else await rm(path, { recursive: true, force: true })
    gone += 1
  }
  return gone
}
