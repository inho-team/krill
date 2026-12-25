import { createHash } from 'node:crypto'
import type { OrcaConnection } from '@pitter/orca-client'
import type { GitChange } from '@pitter/protocol'
import type { OrcaDeps } from '../orca/orca-deps.js'

/** 내용까지 견줄 변경 파일 수. 넘치면 이름과 상태만 견준다. */
const MAX_CONTENTS = 200
const PARALLEL = 8

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')

/** 바뀐 파일마다 내용의 해시. 읽지 못한 파일은 null이고 이름과 상태로만 견준다. */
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
