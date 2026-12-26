import type {
  CreatedReview,
  GitHubRepo,
  GitStatus,
  PullRequest,
  ReviewBlock,
  ReviewCheck,
  ReviewCheckDetails,
} from '@pitter/protocol'
import * as z from 'zod'
import { OrcaRpcError } from './errors.js'
import { callOrca, type OrcaConnection } from './rpc.js'

const RepoShape = z.object({ owner: z.string(), repo: z.string(), host: z.string().optional() }).passthrough()
const repoOf = (r: z.infer<typeof RepoShape>): GitHubRepo => ({
  owner: r.owner,
  repo: r.repo,
  ...(r.host ? { host: r.host } : {}),
})

const SummaryShape = z.object({ number: z.number().optional(), url: z.string() }).passthrough()
const BLOCKS = [
  'dirty',
  'detached_head',
  'default_branch',
  'no_upstream',
  'needs_push',
  'needs_sync',
  'auth_required',
  'fork_head_unsupported',
  'unsupported_provider',
  'existing_review',
  'base_not_on_remote',
] as const satisfies ReviewBlock[]
const blockOf = (s: string): ReviewBlock => BLOCKS.find((b) => b === s) ?? 'unknown'

const EligibilityShape = z
  .object({
    provider: z.string(),
    review: SummaryShape.nullable(),
    canCreate: z.boolean(),
    // Unknown values are shown as unknown, so that the whole PR row does not disappear when a newer orca adds reasons.
    blockedReason: z.string().nullable(),
    reviewLookupOutcome: z.enum(['found', 'not_found', 'unavailable']),
    defaultBaseRef: z.string().nullish(),
  })
  .passthrough()

const InfoShape = z
  .object({
    number: z.number(),
    title: z.string(),
    state: z.enum(['open', 'closed', 'merged', 'draft']),
    url: z.string(),
    status: z.enum(['pending', 'success', 'failure', 'neutral']),
    headSha: z.string().optional(),
    baseRefName: z.string().optional(),
    githubRepository: RepoShape.optional(),
  })
  .passthrough()
// Older orca versions do not know readOutcome and give only the PR.
const ForBranchShape = z.union([
  z.object({ review: InfoShape.nullable(), readOutcome: z.string() }).passthrough(),
  InfoShape.nullable(),
])

const CreateShape = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), number: z.number(), url: z.string() }).passthrough(),
  z
    .object({
      ok: z.literal(false),
      code: z.enum([
        'auth_required',
        'unsupported_provider',
        'already_exists',
        'validation',
        'timeout',
        'unknown_completion',
        'push_failed',
        'unknown',
      ]),
      error: z.string(),
      reason: z.string().optional(),
      existingReview: SummaryShape.optional(),
    })
    .passthrough(),
])

const ChecksShape = z.array(
  z
    .object({
      name: z.string(),
      status: z.enum(['queued', 'in_progress', 'completed']),
      conclusion: z
        .enum(['success', 'failure', 'cancelled', 'timed_out', 'neutral', 'skipped', 'pending', 'action_required'])
        .nullable(),
      url: z.string().nullable(),
      startedAt: z.string().optional(),
      completedAt: z.string().optional(),
      notLatestCommitSha: z.string().optional(),
      checkRunId: z.number().optional(),
      workflowRunId: z.number().optional(),
    })
    .passthrough(),
)
const text = z.string().nullable()
const DetailsShape = z
  .object({
    name: z.string(),
    title: text,
    summary: text,
    text,
    annotations: z.array(z.object({ path: text, startLine: z.number().nullable(), message: z.string() }).passthrough()),
    jobs: z.array(
      z
        .object({
          name: z.string(),
          conclusion: text,
          logTail: text,
          steps: z.array(z.object({ name: z.string(), conclusion: text }).passthrough()),
        })
        .passthrough(),
    ),
  })
  .passthrough()
const RerunShape = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), count: z.number() }).passthrough(),
  z.object({ ok: z.literal(false), error: z.string() }).passthrough(),
])

const sel = (id: string) => `id:${id}`
/** Goes through orca and GitHub, so it takes longer than ordinary calls. */
const SLOW = { timeoutMs: 60_000 }
const FAILED = new Set(['failure', 'timed_out', 'cancelled'])

export type ReviewEligibility = {
  provider: string
  block: ReviewBlock | null
  review: { number?: number; url: string } | null
  lookup: 'found' | 'not_found' | 'unavailable'
  base: string | null
}

/** PRs and CI. orca asks GitHub with that device's gh. */
export const orcaReviews = {
  /** GitHub address of the repository. null if it is not a GitHub repository. */
  repo: async (conn: OrcaConnection, repoId: string): Promise<GitHubRepo | null> => {
    const r = await callOrca(conn, 'github.repoSlug', { repo: sel(repoId) }, RepoShape.nullable())
    return r && repoOf(r)
  },

  eligibility: async (
    conn: OrcaConnection,
    a: { repoId: string; worktreeId: string; branch: string; base?: string; status: GitStatus },
  ): Promise<ReviewEligibility> => {
    const r = await callOrca(
      conn,
      'hostedReview.getCreationEligibility',
      {
        repo: sel(a.repoId),
        worktree: sel(a.worktreeId),
        branch: a.branch,
        base: a.base ?? null,
        hasUncommittedChanges: a.status.changes.length > 0,
        hasUpstream: a.status.hasUpstream,
        ahead: a.status.ahead,
        behind: a.status.behind,
        currentHeadOid: a.status.head,
      },
      EligibilityShape,
      SLOW,
    )
    return {
      provider: r.provider,
      block: r.canCreate ? null : blockOf(r.blockedReason ?? ''),
      review: r.review && {
        url: r.review.url,
        ...(r.review.number !== undefined ? { number: r.review.number } : {}),
      },
      lookup: r.reviewLookupOutcome,
      base: r.defaultBaseRef ?? null,
    }
  },

  /** The PR of a branch. With fresh, orca's cached answer is not used. */
  forBranch: async (
    conn: OrcaConnection,
    a: { repoId: string; branch: string; head: string | null; fresh?: boolean },
  ): Promise<PullRequest | null> => {
    const reply = await callOrca(
      conn,
      'hostedReview.forBranch',
      {
        repo: sel(a.repoId),
        branch: a.branch,
        currentHeadOid: a.head,
        reportReadOutcome: true,
        active: true,
        ...(a.fresh ? { force: true, userRefresh: true } : {}),
      },
      ForBranchShape,
      SLOW,
    )
    const r =
      reply && 'readOutcome' in reply
        ? (reply.review as z.infer<typeof InfoShape> | null)
        : (reply as z.infer<typeof InfoShape> | null)
    return (
      r && {
        number: r.number,
        title: r.title,
        url: r.url,
        state: r.state,
        checks: r.status,
        ...(r.headSha ? { head: r.headSha } : {}),
        ...(r.baseRefName ? { base: r.baseRefName } : {}),
        ...(r.githubRepository ? { repo: repoOf(r.githubRepository) } : {}),
      }
    )
  },

  /** Creates a PR. If the result is not known it is unknown, and the caller checks by looking up the branch's PR. */
  create: async (
    conn: OrcaConnection,
    a: {
      repoId: string
      worktreeId: string
      branch: string
      base: string
      title: string
      body: string
      draft: boolean
    },
  ): Promise<CreatedReview> => {
    const r = await callOrca(
      conn,
      'hostedReview.create',
      {
        repo: sel(a.repoId),
        worktree: sel(a.worktreeId),
        provider: 'github',
        head: a.branch,
        base: a.base,
        title: a.title,
        body: a.body,
        draft: a.draft,
      },
      CreateShape,
      { timeoutMs: 120_000 },
    )
    if (r.ok) return { state: 'created', number: r.number, url: r.url }
    if (r.code === 'already_exists' && r.existingReview) {
      const { number, url } = r.existingReview
      return { state: 'exists', url, ...(number !== undefined ? { number } : {}) }
    }
    if (r.code === 'timeout' || r.code === 'unknown_completion' || r.code === 'already_exists')
      return { state: 'unknown' }
    const reason =
      r.reason !== undefined && blockOf(r.reason) !== 'unknown'
        ? blockOf(r.reason)
        : r.code === 'push_failed' || r.code === 'validation'
          ? r.code
          : blockOf(r.code)
    return { state: 'failed', reason, message: r.error }
  },

  checks: async (
    conn: OrcaConnection,
    a: { repoId: string; number: number; head?: string | undefined; repo?: GitHubRepo | undefined; fresh?: boolean },
  ): Promise<ReviewCheck[]> => {
    const list = await callOrca(
      conn,
      'github.prChecks',
      {
        repo: sel(a.repoId),
        prNumber: a.number,
        ...(a.head ? { headSha: a.head } : {}),
        ...(a.repo ? { prRepo: a.repo } : {}),
        ...(a.fresh ? { noCache: true, userRefresh: true } : {}),
      },
      ChecksShape,
      SLOW,
    )
    return list.map((c) => ({
      name: c.name,
      status: c.status,
      conclusion: c.conclusion,
      url: c.url,
      ...(c.startedAt ? { startedAt: c.startedAt } : {}),
      ...(c.completedAt ? { completedAt: c.completedAt } : {}),
      ...(c.notLatestCommitSha ? { stale: true as const } : {}),
      ...(c.checkRunId ? { checkRunId: c.checkRunId } : {}),
      ...(c.workflowRunId ? { workflowRunId: c.workflowRunId } : {}),
    }))
  },

  /** Output of one check. null if GitHub gives no details. */
  check: async (
    conn: OrcaConnection,
    a: {
      repoId: string
      name: string
      url: string | null
      checkRunId?: number | undefined
      workflowRunId?: number | undefined
      repo?: GitHubRepo | undefined
    },
  ): Promise<ReviewCheckDetails | null> => {
    const d = await callOrca(
      conn,
      'github.prCheckDetails',
      {
        repo: sel(a.repoId),
        checkName: a.name,
        url: a.url,
        ...(a.checkRunId ? { checkRunId: a.checkRunId } : {}),
        ...(a.workflowRunId ? { workflowRunId: a.workflowRunId } : {}),
        ...(a.repo ? { prRepo: a.repo } : {}),
      },
      DetailsShape.nullable(),
      SLOW,
    )
    return (
      d && {
        name: d.name,
        title: d.title,
        summary: d.summary,
        text: d.text,
        annotations: d.annotations.map((x) => ({ path: x.path, line: x.startLine, message: x.message })),
        jobs: d.jobs.map((j) => ({
          name: j.name,
          failedSteps: j.steps.filter((s) => s.conclusion && FAILED.has(s.conclusion)).map((s) => s.name),
          log: j.logTail,
        })),
      }
    )
  },

  /** Reruns only the failed checks. Gives the number rerun. */
  rerun: async (
    conn: OrcaConnection,
    a: { repoId: string; number: number; head?: string | undefined; repo?: GitHubRepo | undefined },
  ): Promise<number> => {
    const method = 'github.rerunPRChecks'
    const r = await callOrca(
      conn,
      method,
      {
        repo: sel(a.repoId),
        prNumber: a.number,
        failedOnly: true,
        ...(a.head ? { headSha: a.head } : {}),
        ...(a.repo ? { prRepo: a.repo } : {}),
      },
      RerunShape,
      SLOW,
    )
    if (!r.ok) throw new OrcaRpcError(method, 'rerun_failed', r.error)
    return r.count
  },
}
export type OrcaReviews = typeof orcaReviews
