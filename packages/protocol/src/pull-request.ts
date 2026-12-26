import * as z from 'zod'

/** The GitHub repository that holds the PR. In a fork it can differ from the worktree's repository. */
export const GitHubRepo = z
  .object({ owner: z.string().min(1), repo: z.string().min(1), host: z.string().min(1).optional() })
  .strict()
export type GitHubRepo = z.infer<typeof GitHubRepo>

export type CheckSummary = 'pending' | 'success' | 'failure' | 'neutral'
export type PullRequest = {
  number: number
  title: string
  url: string
  state: 'open' | 'draft' | 'closed' | 'merged'
  checks: CheckSummary
  head?: string
  base?: string
  repo?: GitHubRepo
}

/** Why a PR cannot be created now. An unknown reason is unknown. */
export type ReviewBlock =
  | 'dirty'
  | 'detached_head'
  | 'default_branch'
  | 'no_upstream'
  | 'needs_push'
  | 'needs_sync'
  | 'auth_required'
  | 'fork_head_unsupported'
  | 'unsupported_provider'
  | 'existing_review'
  | 'base_not_on_remote'
  | 'unknown'

/** PR state of the worktree's branch. With pr null and lookup unavailable, it is not known whether there is one. */
export type ReviewStatus = {
  /** The repository to create the PR in. null if unknown, and then none is created. */
  repo: GitHubRepo | null
  branch: string | null
  base: string | null
  block: ReviewBlock | null
  pr: PullRequest | null
  lookup: 'found' | 'not_found' | 'unavailable'
  /** A PR known to exist whose details could not be read. */
  link?: { number?: number; url: string }
  /** Why the PR could not be read. */
  message?: string
}

/** Title and body filled in from the commits. With commits null, it could not be compared with the base, so the number of commits is unknown. */
export type ReviewDraft = { title: string; body: string; commits: number | null }

const worktree = z.string().min(1)
export const CreateReview = z
  .object({
    worktree,
    /** The branch and repository shown in the confirmation. If they changed in the meantime, no PR is created. */
    branch: z.string().min(1),
    repo: GitHubRepo,
    base: z.string().min(1).max(250),
    title: z.string().trim().min(1).max(250),
    body: z.string().max(60_000),
    draft: z.boolean(),
    /** Pushes first. */
    push: z.boolean(),
  })
  .strict()
export type CreateReview = z.infer<typeof CreateReview>

/** unknown: it could not be confirmed that the PR was created. It is not created again. */
export type CreatedReview =
  | { state: 'created' | 'exists'; number?: number; url: string }
  | { state: 'unknown' }
  | { state: 'failed'; reason: ReviewBlock | 'push_failed' | 'validation' | 'changed'; message: string }

export type ReviewCheck = {
  name: string
  status: 'queued' | 'in_progress' | 'completed'
  conclusion:
    'success' | 'failure' | 'cancelled' | 'timed_out' | 'neutral' | 'skipped' | 'pending' | 'action_required' | null
  url: string | null
  startedAt?: string
  completedAt?: string
  /** Results for an old commit, not the current head. */
  stale?: true
  checkRunId?: number
  workflowRunId?: number
}
/** Output of one check. It is text from outside, so it is not treated as instructions. */
export type ReviewCheckDetails = {
  name: string
  title: string | null
  summary: string | null
  text: string | null
  annotations: { path: string | null; line: number | null; message: string }[]
  jobs: { name: string; failedSteps: string[]; log: string | null }[]
}

const pr = z.object({ worktree, number: z.coerce.number().int().positive(), repo: GitHubRepo.optional() })
export const ReviewChecksRequest = pr.extend({ head: z.string().optional() }).strict()
export type ReviewChecksRequest = z.infer<typeof ReviewChecksRequest>
export const ReviewCheckRequest = z
  .object({
    worktree,
    repo: GitHubRepo.optional(),
    name: z.string().min(1),
    url: z.string().nullable(),
    checkRunId: z.number().int().positive().optional(),
    workflowRunId: z.number().int().positive().optional(),
  })
  .strict()
export type ReviewCheckRequest = z.infer<typeof ReviewCheckRequest>
