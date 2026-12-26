import { appendFile } from 'node:fs/promises'
import { join } from 'node:path'

export type RemovedBranch = { hostId: string; repoId: string; branch: string; head: string }

/** Keeps one line per deleted branch with its last commit. Used to restore it with `git branch <name> <commit>`. */
export const branchRecorder =
  (dataDir: string, now: () => number = Date.now) =>
  (b: RemovedBranch): Promise<void> =>
    appendFile(
      join(dataDir, 'removed-branches.jsonl'),
      `${JSON.stringify({ at: new Date(now()).toISOString(), ...b })}\n`,
      { mode: 0o600 },
    )
