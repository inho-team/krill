import * as z from 'zod'
import { OrcaRpcError, transportError } from './errors.js'
import { expectShape, UnexpectedOrcaResponse } from './expect-shape.js'
import { callOrca, callOrcaRaw, resultOf, type OrcaConnection } from './rpc.js'

export type WorktreeRemoval = {
  /** removing: the device accepted it but is still deleting. */
  state: 'removed' | 'removing'
  branch: 'deleted' | 'kept' | 'unknown'
  /** The repository has a cleanup script but it was not run. The orca app asks whether to trust it before running, and Pitter has no such confirmation. */
  scriptSkipped: boolean
  warning?: string
}

/** Waits for a large folder to be deleted and for the device to finish deletions it accepted earlier (same as the orca app). */
const REMOVE_MS = 180_000

const Shape = z.object({
  removed: z.boolean().optional(),
  removing: z.literal(true).optional(),
  branchDeleteOutcome: z.enum(['deleted', 'skipped', 'preserved', 'checked-out', 'not-found', 'detached']).optional(),
  archiveHookSkipped: z.unknown().optional(),
  warning: z.string().optional(),
})
const Refused = z.object({ refused: z.unknown(), message: z.string() })

/**
 * Deletes a worktree. Without force, orca refuses when there are uncommitted changes.
 * allowUnverifiedPtyStop, which skips the refusal that a terminal could not be stopped, is not sent.
 */
export async function removeWorktree(
  conn: OrcaConnection,
  a: { worktreeId: string; deleteBranch: boolean; force: boolean },
): Promise<WorktreeRemoval> {
  const method = 'worktree.rm'
  const params = {
    worktree: `id:${a.worktreeId}`,
    force: a.force,
    deleteBranch: a.deleteBranch,
    waitForBackgroundRemoval: true,
  }
  const response = await callOrcaRaw(conn, method, params, { timeoutMs: REMOVE_MS }).catch((e: unknown) => {
    throw transportError(method, e)
  })
  const result = resultOf(method, response)
  const refused = Refused.safeParse(result)
  if (refused.success) throw new OrcaRpcError(method, 'refused', refused.data.message, refused.data.refused)
  const r = expectShape(method, result, Shape)
  if (!r.removed && !r.removing)
    throw new UnexpectedOrcaResponse(method, result, [
      { code: 'custom', path: ['removed'], message: 'cannot tell whether it was deleted', input: r.removed },
    ])
  const outcome = r.branchDeleteOutcome
  return {
    state: r.removing ? 'removing' : 'removed',
    branch: outcome === undefined ? 'unknown' : outcome === 'deleted' || outcome === 'not-found' ? 'deleted' : 'kept',
    scriptSkipped: r.archiveHookSkipped !== undefined,
    ...(r.warning ? { warning: r.warning } : {}),
  }
}

export type AtRiskFiles = { count: number; samples: string[]; paths: string[]; complete: boolean }

const AtRiskShape = z.object({
  count: z.number(),
  samplePaths: z.array(z.string()),
  paths: z.array(z.string()).optional(),
  complete: z.boolean(),
})

/** Files git ignores that exist only in this folder and would be lost with it (.env and so on). */
export async function atRiskFiles(conn: OrcaConnection, worktreeId: string): Promise<AtRiskFiles> {
  const r = await callOrca(conn, 'git.atRiskLocalFiles', { worktree: `id:${worktreeId}` }, AtRiskShape, {
    timeoutMs: 30_000,
  })
  return {
    count: r.count,
    samples: r.samplePaths,
    paths: r.paths ?? r.samplePaths,
    // If the list is missing, there is no way to tell what changed when checking again.
    complete: r.complete && (r.paths?.length ?? 0) === r.count,
  }
}
