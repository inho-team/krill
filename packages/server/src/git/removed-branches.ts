import { appendFile } from 'node:fs/promises'
import { join } from 'node:path'

export type RemovedBranch = { hostId: string; repoId: string; branch: string; head: string }

/** 지운 브랜치와 마지막 커밋을 한 줄씩 남긴다. `git branch <이름> <커밋>`으로 되살릴 때 쓴다. */
export const branchRecorder =
  (dataDir: string, now: () => number = Date.now) =>
  (b: RemovedBranch): Promise<void> =>
    appendFile(
      join(dataDir, 'removed-branches.jsonl'),
      `${JSON.stringify({ at: new Date(now()).toISOString(), ...b })}\n`,
      { mode: 0o600 },
    )
