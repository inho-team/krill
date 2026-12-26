import * as z from 'zod'
import { gitName } from './cli-task.js'
import type { ApiError } from './errors.js'

export const PinWorktree = z.strictObject({ worktree: z.string().min(1).max(4096), pinned: z.boolean() })
export const SetupQuery = z.strictObject({ id: z.string().min(1).max(4096), baseBranch: gitName })
export type SetupQuery = z.infer<typeof SetupQuery>
export type SetupPreview = { command: string; revision: string; approvedSetupHash: string }
export const SetupChoice = z.union([
  z.literal('skip'),
  z.strictObject({
    decision: z.literal('run'),
    revision: z.string().regex(/^[a-f0-9]{64}$/),
    approvedSetupHash: z.union([z.literal('local-only'), z.string().regex(/^[a-f0-9]{64}$/)]),
  }),
])
export type SetupChoice = z.infer<typeof SetupChoice>
/** The base a new worktree branches from. With defaultRef null, the user has to choose. */
export type BaseRefs = {
  setupPolicy?: 'ask' | 'skip-by-default' | 'run-by-default'
  projectRef?: string
  defaultRef: string | null
  refs: string[]
}

export const CreateWorktree = z
  .object({
    setup: SetupChoice.optional(),
    requestId: z.uuid(),
    repoId: z.string().min(1),
    name: gitName,
    baseBranch: gitName,
    /** Only checks whether the same request already created one, without creating a new one. */
    replay: z.boolean().optional(),
  })
  .strict()
export type CreateWorktree = z.infer<typeof CreateWorktree>

export type CreatedWorktree = {
  worktreeId: string
  branch: string
  /** The repository's setup script was skipped. */
  setupSkipped: boolean
  /** It branched from somewhere other than the chosen base. */
  baseChanged: boolean
}

/** Whether the name can be used for creating. */
export const isWorktreeName = (name: string): boolean => gitName.safeParse(name).success

/** State read by the server before deleting. The screen shows it and asks for confirmation. */
export type RemovalCheck = {
  name: string
  /** null means HEAD is detached, so the commits may not be on any branch. */
  branch: string | null
  /** Uncommitted files. */
  changes: number
  /** Unpushed commits. null if there is no upstream. */
  unpushed: number | null
  /** Files ignored by git that exist only in this folder (.env and so on). null if it could not be checked. */
  localOnly: { count: number; samples: string[]; complete: boolean } | null
  /** Whether changes is complete. */
  complete: boolean
  sessions: number
  terminals: number
  /** Number of servers running in this folder (open ports). They are ended together when deleting. Absent if it could not be read. */
  servers?: number
  /** A value that sums up the state that was seen. The server reads the state again when deleting and compares. */
  token: string
}

/**
 * True if something would be lost for good or could not be checked. Shared by the screen and the server.
 * Commits are not lost if the branch is kept, so they only count when the branch is deleted too or HEAD is detached.
 * With merged, commits do not count even if the branch is deleted. orca keeps branches that it could not confirm as merged.
 */
export function needsForce(c: Omit<RemovalCheck, 'token'>, deleteBranch: boolean, merged = false): boolean {
  const commits = ((deleteBranch && !merged) || c.branch === null) && c.unpushed !== 0
  return c.changes > 0 || !c.complete || !c.localOnly || c.localOnly.count > 0 || !c.localOnly.complete || commits
}

export const RemoveWorktree = z
  .object({
    worktree: z.string().min(1),
    token: z.string().min(1),
    deleteBranch: z.boolean(),
    force: z.boolean(),
    /** Finishing up merged work. With uncommitted changes it is not deleted, even with force. */
    merged: z.boolean().optional(),
  })
  .strict()
export type RemoveWorktree = z.infer<typeof RemoveWorktree>

export type RemovedWorktree = {
  /** removing: the device received it but is still deleting. */
  state: 'removed' | 'removing'
  branch: 'deleted' | 'kept' | 'unknown'
  /** The repository's cleanup script was not run. */
  scriptSkipped: boolean
  warning?: string
  /** Ports of servers that could not be ended. */
  portsLeft?: number[]
}

/** Worktrees that are merged and can be cleaned up. */
export type TidyCandidate = {
  worktreeId: string
  repo: string
  name: string
  branch: string
  pr?: number
  /** Size last measured by orca. */
  bytes?: number
}
/** Not deleted because the state changed after it was checked (409). */
export type RemovalChanged = ApiError & { check: RemovalCheck }
