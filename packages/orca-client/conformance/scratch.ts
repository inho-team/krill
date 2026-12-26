// Workspace for conformance tests. Uses only orca RPCs, so it works the same on remote devices.
// The repository `krill-conformance` is created once, kept hidden and reused (because orca does not delete the files when removing it).
// Each run creates one worktree and deletes only that worktree at the end.
import { randomBytes } from 'node:crypto'
import type { OrcaConnection } from '../src/index.js'
import { raw } from './raw.js'

export const SCRATCH_REPO = 'krill-conformance'
/** If another session is testing on the same device, use PITTER_SCRATCH_PREFIX to separate names so that they do not delete each other's. */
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
  if (!repo) throw new Error('The test repository was not found even after repo.create.')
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

/** Whether it is a test worktree: belongs to the test repository, its name starts with the test prefix, and it is not the main worktree. */
export function isScratchWorktree(w: Worktree, repoId: string): boolean {
  const base = w.path.replace(/\\/g, '/').split('/').at(-1) ?? ''
  return w.repoId === repoId && !w.isMainWorktree && base.startsWith(WORKTREE_PREFIX)
}

/**
 * Deletes leftover test worktrees. Prints the targets before deleting.
 * Worktrees orca could not delete (for example when a PTY cannot be stopped because there is no terminal daemon) are kept and returned as stuck.
 */
export async function cleanScratchWorktrees(conn: OrcaConnection): Promise<{ removed: string[]; stuck: Worktree[] }> {
  const repo = await findScratchRepo(conn)
  if (!repo) return { removed: [], stuck: [] }
  const { worktrees } = (await raw(conn, 'worktree.list', { repo: `id:${repo.id}` })) as { worktrees: Worktree[] }
  const removed: string[] = []
  const stuck: Worktree[] = []
  for (const w of worktrees.filter((x) => isScratchWorktree(x, repo.id))) {
    const name = w.path.replace(/\\/g, '/').split('/').at(-1)
    console.log(`Deleting test worktree: ${name}`)
    try {
      await raw(conn, 'worktree.rm', { worktree: `id:${w.id}`, force: true, deleteBranch: true })
      removed.push(w.id)
    } catch (e) {
      console.log(
        `Failed to delete test worktree (kept): ${name} — ${e instanceof Error ? e.message.split(':').slice(0, 2).join(':') : e}`,
      )
      stuck.push(w)
    }
  }
  return { removed, stuck }
}

export async function destroyScratchWorktrees(conn: OrcaConnection): Promise<string[]> {
  return (await cleanScratchWorktrees(conn)).removed
}

/** Prepares a test worktree. If one is left that could not be deleted, reuses it instead of creating a new one (so they do not pile up). */
export async function prepareScratchWorktree(conn: OrcaConnection): Promise<Worktree> {
  const { stuck } = await cleanScratchWorktrees(conn)
  if (stuck[0]) {
    console.log('Reusing a test worktree that could not be deleted.')
    return stuck[0]
  }
  return await createScratchWorktree(conn)
}
