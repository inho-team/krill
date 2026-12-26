import { OrcaRpcError, type OrcaConnection } from '@pitter/orca-client'
import type {
  CreatedReview,
  CreateReview,
  GitCommit,
  GitHubRepo,
  ReviewCheck,
  ReviewCheckDetails,
  ReviewCheckRequest,
  ReviewChecksRequest,
  ReviewDraft,
  ReviewStatus,
} from '@pitter/protocol'
import type { HostsService } from '../hosts/hosts-service.js'
import type { OrcaDeps } from '../orca/orca-deps.js'

type At = { conn: OrcaConnection; repoId: string; worktreeId: string }

const idsOf = ({ repoId, worktreeId }: At) => ({ repoId, worktreeId })

/** It is unknown which repository this worktree belongs to. */
export class ReviewRefused extends Error {}

/** The base is shown and sent as the remote's branch name. orca gives it in the form `origin/main`. */
const branchName = (ref: string) => ref.replace(/^(refs\/remotes\/)?origin\//, '').replace(/^refs\/heads\//, '')
const sameRepo = (a: GitHubRepo, b: GitHubRepo) =>
  `${a.host ?? ''}/${a.owner}/${a.repo}`.toLowerCase() === `${b.host ?? ''}/${b.owner}/${b.repo}`.toLowerCase()

/** PRs and CI. A create is sent only once; if the result is unknown, it is checked by finding the branch's PR. */
export class ReviewService {
  constructor(
    private readonly hosts: HostsService,
    private readonly deps: OrcaDeps,
  ) {}

  /** A read made every 60 seconds. fresh is when the user refreshes. */
  async status(hostId: string, worktreeId: string, fresh = false): Promise<ReviewStatus> {
    const at = await this.at(hostId, worktreeId)
    const status = await this.deps.git.status(at.conn, worktreeId)
    const none = { repo: null, branch: status.branch, base: null, pr: null, lookup: 'unavailable' } as const
    if (!status.branch) return { ...none, block: 'detached_head' }
    const branch = status.branch
    const [repo, e] = await Promise.all([
      this.deps.reviews.repo(at.conn, at.repoId),
      this.deps.reviews.eligibility(at.conn, { ...idsOf(at), branch, status }),
    ])
    if (!repo || e.provider !== 'github') return { ...none, block: 'unsupported_provider' }
    const seen = {
      repo,
      branch,
      base: e.base && branchName(e.base),
      block: e.block,
      lookup: e.lookup,
      ...(e.review ? { link: e.review } : {}),
    }
    // If confirmed missing, do not ask again. If unknown, ask again to get the reason.
    if (e.lookup === 'not_found') return { ...seen, pr: null }
    try {
      const pr = await this.deps.reviews.forBranch(at.conn, {
        repoId: at.repoId,
        branch,
        head: status.head,
        ...(fresh ? { fresh } : {}),
      })
      return { ...seen, pr, lookup: pr ? 'found' : e.lookup }
    } catch (error) {
      if (!(error instanceof OrcaRpcError)) throw error
      const auth = /\(auth\)|authentication/i.test(error.message)
      return { ...seen, pr: null, ...(auth ? { block: 'auth_required' as const } : {}), message: error.message }
    }
  }

  /** Fills in the title and body from the commits since it forked from the base. */
  async draft(hostId: string, worktreeId: string, base: string): Promise<ReviewDraft> {
    const { conn } = await this.at(hostId, worktreeId)
    const [remote, history] = await Promise.all([
      this.deps.git.compare(conn, worktreeId, `origin/${base}`),
      this.deps.git.history(conn, worktreeId, { limit: 100, all: false }),
    ])
    if (remote.state !== 'ready') return { title: '', body: '', commits: null }
    return draftOf(since(history.commits, remote.head, remote.mergeBase))
  }

  async create(hostId: string, a: CreateReview): Promise<CreatedReview> {
    const at = await this.at(hostId, a.worktree)
    const [status, repo] = await Promise.all([
      this.deps.git.status(at.conn, a.worktree),
      this.deps.reviews.repo(at.conn, at.repoId),
    ])
    if (status.branch !== a.branch || !repo || !sameRepo(repo, a.repo))
      return { state: 'failed', reason: 'changed', message: 'The branch or repository changed after it was reviewed.' }
    if (a.push) {
      try {
        await this.deps.git.act(at.conn, a.worktree, { op: 'push' })
      } catch (e) {
        if (!(e instanceof OrcaRpcError)) throw e
        return { state: 'failed', reason: 'push_failed', message: e.message }
      }
    }
    const input = { ...idsOf(at), branch: a.branch, base: a.base, title: a.title, body: a.body, draft: a.draft }
    // Even if the format differs or the connection drops, it may have been created on GitHub.
    const made = await this.deps.reviews.create(at.conn, input).catch((e: unknown): CreatedReview => {
      if (e instanceof OrcaRpcError && e.code === 'method_not_found') throw e
      return { state: 'unknown' }
    })
    if (made.state !== 'unknown') return made
    const found = await this.deps.reviews
      .forBranch(at.conn, { repoId: at.repoId, branch: a.branch, head: status.head, fresh: true })
      .catch(() => null)
    const open = found && (found.state === 'open' || found.state === 'draft')
    return open ? { state: 'created', number: found.number, url: found.url } : made
  }

  async checks(hostId: string, a: ReviewChecksRequest, fresh: boolean): Promise<ReviewCheck[]> {
    const { conn, repoId } = await this.at(hostId, a.worktree)
    return await this.deps.reviews.checks(conn, { repoId, number: a.number, head: a.head, repo: a.repo, fresh })
  }

  async check(hostId: string, a: ReviewCheckRequest): Promise<ReviewCheckDetails | null> {
    const { conn, repoId } = await this.at(hostId, a.worktree)
    const { worktree: _, ...rest } = a
    return await this.deps.reviews.check(conn, { repoId, ...rest })
  }

  async rerun(hostId: string, a: ReviewChecksRequest): Promise<{ count: number }> {
    const { conn, repoId } = await this.at(hostId, a.worktree)
    return { count: await this.deps.reviews.rerun(conn, { repoId, number: a.number, head: a.head, repo: a.repo }) }
  }

  private async at(hostId: string, worktreeId: string): Promise<At> {
    const repo = await this.hosts.repoOf(hostId, worktreeId)
    if (!repo) throw new ReviewRefused('This worktree is not in the list.')
    return { conn: this.hosts.connection(hostId), repoId: repo.id, worktreeId }
  }
}

/** Commits from head back to just before mergeBase (newest first). Follows only the first parent, to leave out commits of other merged branches. */
export function since(commits: GitCommit[], head: string, mergeBase: string): GitCommit[] {
  const byId = new Map(commits.map((c) => [c.id, c]))
  const out: GitCommit[] = []
  for (let c = byId.get(head); c && c.id !== mergeBase; c = byId.get(c.parents[0] ?? '')) out.push(c)
  return out
}

export function draftOf(commits: GitCommit[]): ReviewDraft {
  // Trailers added by tools are not copied into the PR body.
  const rest = (c: GitCommit) =>
    c.message
      .slice(c.subject.length)
      .split('\n')
      .filter((l) => !/^(co-authored-by|signed-off-by):/i.test(l.trim()))
      .join('\n')
      .trim()
  const first = commits.at(-1)
  if (!first) return { title: '', body: '', commits: 0 }
  const body =
    commits.length === 1
      ? rest(first)
      : commits
          .toReversed()
          .map((c) => `- ${c.subject}`)
          .join('\n')
  return { title: first.subject.slice(0, 250), body, commits: commits.length }
}
