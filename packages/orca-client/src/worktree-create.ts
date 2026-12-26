import type { SetupChoice } from '@pitter/protocol'
import * as z from 'zod'
import { transportError } from './errors.js'
import { expectShape } from './expect-shape.js'
import { callOrcaRaw, resultOf, type OrcaConnection } from './rpc.js'

export type NewWorktree = {
  id: string
  branch: string
  path: string
  /** The setup script was skipped. orca does not tell when it was run. */
  setupSkipped: boolean
  /** Branched from a different base than the requested one. */
  baseChanged: boolean
}

/** Long enough to wait for a large repository to download. */
const CREATE_MS = 200_000

const Shape = z.object({
  worktree: z.object({ id: z.string().min(1), branch: z.string(), path: z.string() }),
  warning: z.string().optional(),
  setupTrustMismatch: z.unknown().optional(),
  baseFallback: z.unknown().optional(),
})

/**
 * Creates a new worktree and branch. orca keeps the creation record for 20 minutes.
 * With replay, only that record is checked and nothing new is created (retry_not_replayable if there is none).
 */
export async function createWorktree(
  conn: OrcaConnection,
  a: { setup?: SetupChoice; repoId: string; name: string; baseBranch: string; requestId: string; replay: boolean },
): Promise<NewWorktree> {
  const method = 'worktree.create'
  const params = {
    repo: `id:${a.repoId}`,
    name: a.name,
    baseBranch: a.baseBranch,
    ...(a.setup === 'skip'
      ? { setupDecision: 'skip' }
      : a.setup
        ? { setupDecision: 'run', approvedSetupHash: a.setup.approvedSetupHash }
        : {}),
    clientMutationId: a.requestId,
    ...(a.replay ? { clientMutationReplayOnly: true } : {}),
  }
  const response = await callOrcaRaw(conn, method, params, { timeoutMs: CREATE_MS }).catch((e: unknown) => {
    throw transportError(method, e)
  })
  const r = expectShape(method, resultOf(method, response), Shape)
  return {
    id: r.worktree.id,
    branch: r.worktree.branch.replace(/^refs\/heads\//, ''),
    path: r.worktree.path,
    // If it differs from what was approved it comes as setupTrustMismatch; if skipped because of settings it comes only as warning text.
    setupSkipped: Boolean(r.setupTrustMismatch) || /setup (hook )?skipped|setup did not run/i.test(r.warning ?? ''),
    baseChanged: Boolean(r.baseFallback),
  }
}
