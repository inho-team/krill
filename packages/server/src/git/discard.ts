import type { OrcaConnection } from '@pitter/orca-client'
import type { DiscardableChange, DiscardRequest, GitChange } from '@pitter/protocol'
import { settled } from '../shared/errors.js'
import { hashContents, sha256 } from './git-contents.js'
import type { OrcaDeps } from '../orca/orca-deps.js'

type Git = OrcaDeps['git']

/** 확인한 뒤 고른 파일이 바뀌었다. 버리지 않았다. */
export class DiscardChanged extends Error {
  constructor(readonly files: DiscardableChange[]) {
    super('확인한 뒤 파일이 바뀌었다.')
  }
}

const same = (a: Pick<GitChange, 'path' | 'area'>, b: Pick<GitChange, 'path' | 'area'>) =>
  a.path === b.path && a.area === b.area

/** 버릴 수 있는 변경과 지금 상태(token). 풀지 않은 충돌은 뺀다. */
export async function discardable(git: Git, conn: OrcaConnection, worktreeId: string): Promise<DiscardableChange[]> {
  const changes = (await git.status(conn, worktreeId)).changes.filter((c) => !c.conflict)
  const contents = await hashContents(git, conn, worktreeId, changes)
  return changes.map((c, i) => ({
    ...c,
    token: sha256(JSON.stringify([c.status, c.oldPath, c.added, c.removed, contents[i]])),
  }))
}

/** 고른 변경이 모두 확인한 그대로일 때만 버린다. kept는 스테이지에서 내리기만 한 파일이다. */
export async function discard(
  git: Git,
  conn: OrcaConnection,
  { worktree, files }: DiscardRequest,
): Promise<{ kept: string[] }> {
  const now = await discardable(git, conn, worktree)
  const chosen = files.flatMap((f) => now.filter((c) => same(c, f) && c.token === f.token))
  if (chosen.length !== files.length) throw new DiscardChanged(now)
  const staged = chosen.filter((c) => c.area === 'staged')
  return await git
    .discard(conn, worktree, {
      paths: chosen.filter((c) => c.area !== 'staged').map((c) => c.path),
      // orca는 이름 바꾸기를 옛 경로 지우기와 새 경로 더하기로 나눠 본다.
      stagedPaths: staged.flatMap((c) => (c.status === 'R' && c.oldPath ? [c.path, c.oldPath] : [c.path])),
    })
    .catch((e: unknown) => {
      throw settled('git.bulkDiscard', e)
    })
}
