import * as z from 'zod'
import { listWorktrees } from './listing.js'
import { callOrca, type OrcaConnection } from './rpc.js'

const AddShape = z
  .object({ repo: z.object({ id: z.string(), hiddenAt: z.number().nullish() }).passthrough() })
  .passthrough()

/**
 * Adds a bot folder on this computer to orca as a hidden project and returns where to open sessions.
 * orca returns the existing project when the same folder is added again.
 */
export async function botFolder(conn: OrcaConnection, path: string, name: string): Promise<string> {
  const { repo } = await callOrca(conn, 'repo.add', { path, kind: 'folder', displayName: name }, AddShape)
  if (typeof repo.hiddenAt !== 'number')
    await callOrca(conn, 'repo.setHidden', { repo: 'id:' + repo.id, hidden: true }, z.unknown())
  const { worktrees } = await listWorktrees(conn, repo.id)
  const place = worktrees.find((w) => w.repoId === repo.id)
  if (!place) throw new Error('repo.add succeeded but worktree.list has no entry for the bot folder.')
  return place.id
}
