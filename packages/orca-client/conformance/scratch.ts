// 적합성 시험용 작업 공간. orca RPC만 쓰므로 원격 기기에도 그대로 쓴다.
// 저장소 `krill-conformance`는 한 번 만들고 숨겨 둔 채 다시 쓴다(지울 때 orca가 파일까지 지우지 않으므로).
// 실행마다 워크트리 하나를 만들고, 끝나면 그 워크트리만 지운다.
import { randomBytes } from 'node:crypto'
import type { OrcaConnection } from '../src/index.js'
import { raw } from './raw.js'

export const SCRATCH_REPO = 'krill-conformance'
/** 같은 기기에서 다른 세션도 시험 중이면 PITTER_SCRATCH_PREFIX로 이름을 나눠 서로의 것을 지우지 않는다. */
export const WORKTREE_PREFIX = process.env.PITTER_SCRATCH_PREFIX ?? 'krill-conf-'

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

/**
 * 남은 시험 워크트리를 지운다. 지우기 전에 대상을 출력한다.
 * orca가 지우지 못한 워크트리(예: 터미널 데몬이 없어 PTY를 못 멈춤)는 남기고 stuck으로 돌려준다.
 */
export async function cleanScratchWorktrees(conn: OrcaConnection): Promise<{ removed: string[]; stuck: Worktree[] }> {
  const repo = await findScratchRepo(conn)
  if (!repo) return { removed: [], stuck: [] }
  const { worktrees } = (await raw(conn, 'worktree.list', { repo: `id:${repo.id}` })) as { worktrees: Worktree[] }
  const removed: string[] = []
  const stuck: Worktree[] = []
  for (const w of worktrees.filter((x) => isScratchWorktree(x, repo.id))) {
    const name = w.path.replace(/\\/g, '/').split('/').at(-1)
    console.log(`시험 워크트리 삭제: ${name}`)
    try {
      await raw(conn, 'worktree.rm', { worktree: `id:${w.id}`, force: true, deleteBranch: true })
      removed.push(w.id)
    } catch (e) {
      console.log(
        `시험 워크트리 삭제 실패(남김): ${name} — ${e instanceof Error ? e.message.split(':').slice(0, 2).join(':') : e}`,
      )
      stuck.push(w)
    }
  }
  return { removed, stuck }
}

export async function destroyScratchWorktrees(conn: OrcaConnection): Promise<string[]> {
  return (await cleanScratchWorktrees(conn)).removed
}

/** 시험 워크트리를 준비한다. 지우지 못하고 남은 것이 있으면 새로 만들지 않고 그것을 다시 쓴다(쌓이지 않게). */
export async function prepareScratchWorktree(conn: OrcaConnection): Promise<Worktree> {
  const { stuck } = await cleanScratchWorktrees(conn)
  if (stuck[0]) {
    console.log('지우지 못한 시험 워크트리를 다시 쓴다.')
    return stuck[0]
  }
  return await createScratchWorktree(conn)
}
