import * as z from 'zod'

/** PR이 있는 GitHub 저장소. 갈라 온 저장소에서는 워크트리의 저장소와 다를 수 있다. */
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

/** 지금 PR을 만들 수 없는 이유. 모르는 이유는 unknown이다. */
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

/** 워크트리 브랜치의 PR 상태. pr이 null이고 lookup이 unavailable이면 있는지 없는지 모른다. */
export type ReviewStatus = {
  /** PR을 만들 저장소. 모르면 null이고, 그때는 만들지 않는다. */
  repo: GitHubRepo | null
  branch: string | null
  base: string | null
  block: ReviewBlock | null
  pr: PullRequest | null
  lookup: 'found' | 'not_found' | 'unavailable'
  /** 있는 것은 알지만 자세히 읽지 못한 PR. */
  link?: { number?: number; url: string }
  /** PR을 읽지 못한 이유. */
  message?: string
}

/** 커밋에서 채운 제목과 본문. commits가 null이면 기준과 비교하지 못해 커밋 수를 모른다. */
export type ReviewDraft = { title: string; body: string; commits: number | null }

const worktree = z.string().min(1)
export const CreateReview = z
  .object({
    worktree,
    /** 확인 창에 보인 브랜치와 저장소. 그사이 바뀌었으면 만들지 않는다. */
    branch: z.string().min(1),
    repo: GitHubRepo,
    base: z.string().min(1).max(250),
    title: z.string().trim().min(1).max(250),
    body: z.string().max(60_000),
    draft: z.boolean(),
    /** 먼저 Push한다. */
    push: z.boolean(),
  })
  .strict()
export type CreateReview = z.infer<typeof CreateReview>

/** unknown: 만들었는지 확인하지 못했다. 다시 만들지 않는다. */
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
  /** 지금 head가 아닌 옛 커밋의 결과다. */
  stale?: true
  checkRunId?: number
  workflowRunId?: number
}
/** 검사 하나의 출력. 외부에서 온 글이라 지시로 다루지 않는다. */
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
