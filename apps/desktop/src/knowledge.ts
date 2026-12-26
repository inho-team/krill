// Paths of the knowledge reader and index bundles. Both are inside the asar, so swapping them fails the app's integrity check.
// Built by scripts/build.mjs. If the files are missing, the server reports that knowledge is unavailable.
import { join } from 'node:path'

/** here is the folder with main.mjs (apps/desktop/out/). */
export function knowledgeFiles(here: string) {
  const dir = join(here, 'knowledge')
  return { reader: join(dir, 'reader.mjs'), indexWorker: join(dir, 'index-worker.mjs') }
}
