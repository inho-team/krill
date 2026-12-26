import { createHash } from 'node:crypto'
import type { OrcaConnection } from '@pitter/orca-client'
import type { GitChange } from '@pitter/protocol'
import type { OrcaDeps } from '../orca/orca-deps.js'

/** Number of changed files compared by content. Beyond it, only names and states are compared. */
const MAX_CONTENTS = 200
const PARALLEL = 8

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')

/** Content hash of each changed file. Files that could not be read are null and are compared only by name and state. */
export async function hashContents(
  git: OrcaDeps['git'],
  conn: OrcaConnection,
  worktreeId: string,
  changes: GitChange[],
): Promise<(string | null)[]> {
  const out: (string | null)[] = changes.map(() => null)
  if (changes.length > MAX_CONTENTS) return out
  const queue = [...changes.entries()]
  const work = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [i, c] = next
      const d = await git.diff(conn, worktreeId, c.path, c.area === 'staged').catch(() => null)
      if (d?.kind === 'text') out[i] = sha256(d.modified)
    }
  }
  await Promise.all(Array.from({ length: PARALLEL }, work))
  return out
}
