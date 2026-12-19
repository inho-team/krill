// 적합성 시험용 작업 공간. orca RPC만 쓰므로 원격 기기에도 그대로 쓴다.
// 저장소 `krill-conformance`는 한 번 만들고 숨겨 둔 채 다시 쓴다(지울 때 orca가 파일까지 지우지 않으므로).
// 실행마다 워크트리 하나를 만들고, 끝나면 그 워크트리만 지운다.
import { randomBytes } from 'node:crypto'
import type { OrcaConnection } from '../src/index.js'
import { raw } from './raw.js'

export const SCRATCH_REPO = 'krill-conformance'
const WORKTREE_PREFIX = 'krill-conf-'

type Repo = { id: string; path: string; displayName?: string; hidden?: boolean }
type Worktree = { id: string; repoId: string; path: string; isMainWorktree: boolean; branch: string }

async function findScratchRepo(conn: OrcaConnection): Promise<Repo | undefined> {
  const { repos } = (await raw(conn, 'repo.list', {})) as { repos: Repo[] }
  return repos.find((r) => r.path.replace(/\\/g, '/').endsWith(`/${SCRATCH_REPO}`))
}

export async function ensureScratchRepo(conn: OrcaConnection): Promise<Repo> {
  const found = await findScratchRepo(conn)
  if (found) return found
  const { parentPath } = (await raw(conn, 'repo.defaultCreateParent')) as { parentPath: string }
  const created = (await raw(conn, 'repo.create', { parentPath, name: SCRATCH_REPO, kind: 'git' })) as {
    repo?: Repo
  }
  const repo = created.repo ?? (await findScratchRepo(conn))
  if (!repo) throw new Error('repo.create 뒤에도 시험 저장소를 찾지 못했다.')
  await raw(conn, 'repo.setHidden', { repo: `id:${repo.id}`, hidden: true })
  return repo
}

export async function createScratchWorktree(conn: OrcaConnection): Promise<Worktree> {
  const repo = await ensureScratchRepo(conn)
  const name = `${WORKTREE_PREFIX}${randomBytes(3).toString('hex')}`
  const result = (await raw(conn, 'worktree.create', { repo: `id:${repo.id}`, name, setup: 'skip' })) as {
    worktree: Worktree
  }
  return result.worktree
}

/** 시험 워크트리인지: 시험 저장소의 것이고, 이름이 시험 접두사로 시작하고, 본 워크트리가 아니다. */
export function isScratchWorktree(w: Worktree, repoId: string): boolean {
  const base = w.path.replace(/\\/g, '/').split('/').at(-1) ?? ''
  return w.repoId === repoId && !w.isMainWorktree && base.startsWith(WORKTREE_PREFIX)
}

/** 남은 시험 워크트리를 지운다. 지우기 전에 대상을 출력한다. */
export async function destroyScratchWorktrees(conn: OrcaConnection): Promise<string[]> {
  const repo = await findScratchRepo(conn)
  if (!repo) return []
  const { worktrees } = (await raw(conn, 'worktree.list', { repo: `id:${repo.id}` })) as { worktrees: Worktree[] }
  const targets = worktrees.filter((w) => isScratchWorktree(w, repo.id))
  for (const w of targets) {
    console.log(`시험 워크트리 삭제: ${w.path.replace(/\\/g, '/').split('/').at(-1)}`)
    await raw(conn, 'worktree.rm', { worktree: `id:${w.id}`, force: true, deleteBranch: true })
  }
  return targets.map((w) => w.id)
}
