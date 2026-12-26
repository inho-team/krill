import type { TidyCandidate } from '@pitter/protocol'
import * as z from 'zod'
import { callOrca, type OrcaConnection } from './rpc.js'

/**
 * Hypothetical rules that ask only about merged ones. preview neither saves these rules nor deletes anything.
 * Separate from orca's automatic cleanup settings. For repositories with per-project rules, orca answers with those rules.
 */
const MERGED_ONLY = {
  botWorkspaces: { enabled: false },
  merged: { enabled: true },
  unchanged: { enabled: false, afterDays: 1 },
  inactive: { enabled: false, afterDays: 30, action: 'delete' },
  automationRuns: { enabled: false },
  orchestrationWorkers: { enabled: false },
  // Files that exist only in this folder are shown separately by Pitter before deleting.
  keepWhen: 'uncommitted',
} as const

const Shape = z.object({
  rows: z.array(
    z
      .object({
        worktreeId: z.string(),
        repoName: z.string(),
        displayName: z.string(),
        branch: z.string(),
        prNumber: z.number().optional(),
        sizeBytes: z.number().optional(),
        evaluation: z.object({ action: z.enum(['keep', 'delete', 'archive']), reason: z.string().optional() }),
      })
      .passthrough(),
  ),
})

/** Worktrees that are merged and that orca considers safe to delete. Excluded if there is a running agent or terminal, or uncommitted changes. */
export async function mergedWorktrees(conn: OrcaConnection): Promise<TidyCandidate[]> {
  const { rows } = await callOrca(conn, 'workspaceCleanup.preview', { rules: MERGED_ONLY }, Shape, {
    timeoutMs: 120_000,
  })
  return rows
    .filter((r) => r.evaluation.action === 'delete' && r.evaluation.reason === 'merged')
    .map((r) => ({
      worktreeId: r.worktreeId,
      repo: r.repoName,
      name: r.displayName,
      branch: r.branch.replace(/^refs\/heads\//, ''),
      ...(r.prNumber === undefined ? {} : { pr: r.prNumber }),
      ...(r.sizeBytes === undefined ? {} : { bytes: r.sizeBytes }),
    }))
}
