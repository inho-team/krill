import {
  GitBlame,
  PausedOperation,
  type ConflictFix,
  type GitAction,
  type GitActionResult,
  type GitBranch,
  type GitChangeStatus,
  type GitCommit,
  type GitCompare,
  type GitCompareFile,
  type GitComparePoints,
  type DiffEncodingOptions,
  type GitDiff,
  type GitHistory,
  type GitRef,
  type GitStatus,
} from '@pitter/protocol'
import * as z from 'zod'
import { commitDraft } from './commit-draft.js'
import { OrcaRpcError } from './errors.js'
import { expectShape, UnexpectedOrcaResponse } from './expect-shape.js'
import { callOrca, type OrcaConnection } from './rpc.js'

const STATUS: Record<string, GitChangeStatus> = {
  modified: 'M',
  added: 'A',
  deleted: 'D',
  renamed: 'R',
  copied: 'C',
  untracked: 'U',
}

const StatusShape = z
  .object({
    entries: z.array(
      z
        .object({
          path: z.string(),
          status: z.enum(['modified', 'added', 'deleted', 'renamed', 'copied', 'untracked']),
          area: z.enum(['staged', 'unstaged', 'untracked']),
          oldPath: z.string().optional(),
          added: z.number().optional(),
          removed: z.number().optional(),
          conflictStatus: z.enum(['unresolved', 'resolved_locally']).optional(),
          conflictKind: z.string().optional(),
          submoduleRoot: z.string().optional(),
        })
        .passthrough(),
    ),
    conflictOperation: z.string(),
    operationRunIdentity: z.string().nullish(),
    head: z.string().nullish(),
    branch: z.string().nullish(),
    upstreamStatus: z
      .object({
        hasUpstream: z.boolean(),
        upstreamName: z.string().nullish(),
        upstreamOid: z.string().nullish(),
        ahead: z.number(),
        behind: z.number(),
      })
      .passthrough()
      .optional(),
    didHitLimit: z.boolean().optional(),
    readError: z.string().optional(),
  })
  .passthrough()

const RefShape = z
  .object({
    id: z.string(),
    name: z.string(),
    category: z.enum(['branches', 'remote branches', 'tags', 'commits']).optional(),
  })
  .passthrough()

const HistoryShape = z
  .object({
    items: z.array(
      z
        .object({
          id: z.string(),
          parentIds: z.array(z.string()),
          subject: z.string(),
          message: z.string(),
          displayId: z.string().optional(),
          timestamp: z.number().optional(),
          references: z.array(RefShape).optional(),
        })
        .passthrough(),
    ),
    currentRef: RefShape.nullish(),
    hasMore: z.boolean().optional(),
  })
  .passthrough()

const LocalBranchesShape = z.object({ current: z.string().nullish(), branches: z.array(z.string()) }).passthrough()
const RefsShape = z.array(RefShape)

const DiffShape = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), originalContent: z.string(), modifiedContent: z.string() }).passthrough(),
  z.object({ kind: z.literal('binary'), tooLarge: z.boolean().optional() }).passthrough(),
])

const CompareShape = z
  .object({
    summary: z
      .object({
        baseRef: z.string(),
        headOid: z.string().nullable(),
        mergeBase: z.string().nullable(),
        status: z.enum(['ready', 'invalid-base', 'unborn-head', 'no-merge-base', 'loading', 'error']),
        errorMessage: z.string().optional(),
      })
      .passthrough(),
    entries: z.array(
      z
        .object({
          path: z.string(),
          status: z.enum(['modified', 'added', 'deleted', 'renamed', 'copied']),
          oldPath: z.string().optional(),
          added: z.number().optional(),
          removed: z.number().optional(),
        })
        .passthrough(),
    ),
  })
  .passthrough()

const OkShape = z.object({ ok: z.literal(true) }).passthrough()
const CommitShape = z.object({ success: z.boolean(), error: z.string().optional() }).passthrough()
const DiscardShape = OkShape.extend({
  discardedStaged: z.literal(true).optional(),
  keptWorktreePaths: z.array(z.string()).optional(),
})
const PullShape = OkShape.extend({ autostashConflict: z.boolean().optional() })
const OutcomeShape = z
  .object({
    outcome: z.enum(['landed', 'conflicted', 'refused', 'landed-with-warning', 'empty']),
    message: z.string().optional(),
  })
  .passthrough()

const StopShape = z.object({
  head: z.string().nullable(),
  step: z.string().nullable(),
  incarnation: z.string().nullable(),
})
const ContinueRebaseShape = z
  .object({
    outcome: z.enum([
      'inspected',
      'completed',
      'completed_autostash_conflict',
      'conflicted',
      'empty',
      'stopped',
      'failed',
      'not_rebasing',
      'stale',
    ]),
    message: z.string().optional(),
    stop: StopShape.optional(),
  })
  .passthrough()
const ContinueShape = z.union([OkShape, OutcomeShape])
const RESOLUTION: Record<ConflictFix, string> = {
  resolved: 'mark_resolved',
  keep: 'keep_file',
  delete: 'keep_deletion',
}
/** Writes that create a commit also run hooks. orca sets no deadline either, so this waits a long time. */
const COMMIT_MS = 5 * 60_000
/** Time orca allows for the rebase after fetching the remote (REBASE_FROM_BASE_RPC_TIMEOUT_MS). */
const REBASE_MS = 135_000
/** The marker orca puts in front of the error message when the stopped operation changed after it was checked. */
const RUN_CHANGED = 'ORCA_OPERATION_RUN_CHANGED'
/** Without declaring this, orca reports a stopped revert as unknown. */
const REVERT_CAPABILITY = 'git.conflict-operation.revert.v1'
const STALE: GitActionResult = { ok: true, note: 'stale' }

const sel = (worktreeId: string) => `id:${worktreeId}`
const Any = z.unknown()
const shortBranch = (b: string | null | undefined) => (b ? b.replace(/^refs\/heads\//, '') : null)

/** Same rule as orca's getConflictResolutions. */
function fixesOf(e: z.infer<typeof StatusShape>['entries'][number]): ConflictFix[] {
  if (!e.conflictKind || e.submoduleRoot !== undefined) return []
  if (e.status === 'deleted') return ['delete']
  if (e.conflictKind === 'deleted_by_us' || e.conflictKind === 'deleted_by_them') return ['keep', 'delete']
  return ['resolved']
}

export function parseGitStatus(result: unknown): GitStatus {
  const r = expectShape('git.status', result, StatusShape)
  return {
    branch: shortBranch(r.branch),
    head: r.head ?? null,
    ...(r.upstreamStatus?.hasUpstream && r.upstreamStatus.upstreamName
      ? { upstreamName: r.upstreamStatus.upstreamName.replace(/^refs\/remotes\//, '') }
      : {}),
    ...(r.upstreamStatus?.upstreamOid ? { upstreamOid: r.upstreamStatus.upstreamOid } : {}),
    hasUpstream: r.upstreamStatus?.hasUpstream ?? false,
    ahead: r.upstreamStatus?.ahead ?? 0,
    behind: r.upstreamStatus?.behind ?? 0,
    operation: r.conflictOperation,
    ...(r.operationRunIdentity !== undefined ? { run: r.operationRunIdentity } : {}),
    ...(r.didHitLimit || r.readError !== undefined ? { incomplete: true as const } : {}),
    changes: r.entries.map((e) => ({
      path: e.path,
      status: STATUS[e.status]!,
      area: e.area,
      ...(e.oldPath !== undefined ? { oldPath: e.oldPath } : {}),
      ...(e.added !== undefined ? { added: e.added } : {}),
      ...(e.removed !== undefined ? { removed: e.removed } : {}),
      ...(e.conflictStatus === 'unresolved' ? { conflict: fixesOf(e) } : {}),
    })),
  }
}

/** Commit list. author and authorEmail are dropped (names and emails are not left on screen or in logs). */
export function parseGitHistory(result: unknown): GitHistory {
  const r = expectShape('git.history', result, HistoryShape)
  const current = r.currentRef?.category === 'branches' ? r.currentRef.id : undefined
  const ref = (x: z.infer<typeof RefShape>): GitRef | undefined => {
    if (x.category === 'branches') return { name: x.name, kind: x.id === current ? 'head' : 'local' }
    if (x.category === 'remote branches') return { name: x.name, kind: 'remote' }
    if (x.category === 'tags') return { name: x.name, kind: 'tag' }
    return undefined
  }
  return {
    hasMore: r.hasMore ?? false,
    commits: r.items.map((c): GitCommit => ({
      id: c.id,
      shortId: c.displayId ?? c.id.slice(0, 7),
      parents: c.parentIds,
      subject: c.subject,
      message: c.message,
      time: c.timestamp ?? 0,
      refs: (c.references ?? []).map(ref).filter((x): x is GitRef => x !== undefined),
    })),
  }
}

export function parseGitBranches(local: unknown, refs: unknown): GitBranch[] {
  const l = expectShape('git.localBranches', local, LocalBranchesShape)
  const remote = expectShape('git.refs', refs, RefsShape)
    .filter((r) => r.category === 'remote branches' && !r.name.endsWith('/HEAD'))
    .map((r): GitBranch => ({ name: r.name, kind: 'remote', current: false }))
  return [...l.branches.map((name): GitBranch => ({ name, kind: 'local', current: name === l.current })), ...remote]
}

export function parseGitDiff(result: unknown, method = 'git.diff'): GitDiff {
  const r = expectShape(method, result, DiffShape)
  return r.kind === 'text'
    ? { kind: 'text', original: r.originalContent, modified: r.modifiedContent }
    : { kind: 'binary', tooLarge: r.tooLarge ?? false }
}

export function parseGitCompare(result: unknown): GitCompare {
  const { summary: s, entries } = expectShape('git.branchCompare', result, CompareShape)
  if (s.status !== 'ready')
    return {
      state: 'blocked',
      base: s.baseRef,
      reason: s.status,
      ...(s.errorMessage ? { message: s.errorMessage } : {}),
    }
  if (!s.mergeBase || !s.headOid)
    throw new UnexpectedOrcaResponse('git.branchCompare', result, [
      { code: 'custom', path: ['summary'], message: 'there is no compared commit', input: s },
    ])
  return {
    state: 'ready',
    base: s.baseRef,
    mergeBase: s.mergeBase,
    head: s.headOid,
    files: entries.map((e) => ({
      path: e.path,
      status: STATUS[e.status] as GitCompareFile['status'],
      ...(e.oldPath !== undefined ? { oldPath: e.oldPath } : {}),
      ...(e.added !== undefined ? { added: e.added } : {}),
      ...(e.removed !== undefined ? { removed: e.removed } : {}),
    })),
  }
}

/** Result of cherry-pick, revert or creating a branch. Refusals are errors; conflicts and empty commits are reported in note. */
function outcome(method: string, result: z.infer<typeof OutcomeShape>): GitActionResult {
  if (result.outcome === 'refused') throw new OrcaRpcError(method, 'refused', result.message ?? 'refused')
  if (result.outcome === 'landed') return { ok: true }
  return { ok: true, note: result.outcome }
}

/**
 * Discards changes. orca ignores filePaths when stagedPaths is present, so the calls are split.
 * Discarding staged ones first only unstages files that still have working changes, and those changes remain.
 */
async function discard(
  conn: OrcaConnection,
  worktreeId: string,
  a: { paths: string[]; stagedPaths: string[] },
): Promise<{ kept: string[] }> {
  const method = 'git.bulkDiscard'
  const worktree = sel(worktreeId)
  if (a.paths.length) await callOrca(conn, method, { worktree, filePaths: a.paths }, DiscardShape)
  if (!a.stagedPaths.length) return { kept: [] }
  const r = await callOrca(conn, method, { worktree, filePaths: [], stagedPaths: a.stagedPaths }, DiscardShape)
  // Older orca versions do not know stagedPaths and skip it. That is not reported as discarded.
  if (!r.discardedStaged)
    throw new OrcaRpcError(method, 'unsupported', "'orca on this device cannot discard staged changes. Update orca.'")
  return { kept: r.keptWorktreePaths ?? [] }
}

/** Continues a stopped operation. Does nothing if it is not at the point the screen saw. */
async function resume(
  conn: OrcaConnection,
  worktreeId: string,
  a: Extract<GitAction, { op: 'continue' }>,
): Promise<GitActionResult> {
  const worktree = sel(worktreeId)
  const timeoutMs = COMMIT_MS
  const now = await orcaGit.status(conn, worktreeId)
  if (now.operation !== a.operation || now.head !== a.head || (now.run ?? null) !== (a.run ?? null)) return STALE
  if (a.operation === 'merge') {
    const r = await callOrca(conn, 'git.completeMerge', { worktree }, CommitShape, { timeoutMs })
    if (!r.success) throw new OrcaRpcError('git.completeMerge', 'commit_failed', r.error ?? 'commit failed')
    return { ok: true }
  }
  if (a.operation !== 'rebase') {
    const method = 'git.sequencerContinue'
    const r = await callOrca(conn, method, { worktree, operation: a.operation }, ContinueShape, { timeoutMs })
    return 'outcome' in r ? outcome(method, r as z.infer<typeof OutcomeShape>) : { ok: true }
  }
  const method = 'git.continueRebase'
  const at = await callOrca(conn, method, { worktree, action: 'inspect' }, ContinueRebaseShape)
  if (at.stop?.head !== a.head) return STALE
  const params = { worktree, action: 'continue', expected: at.stop }
  const r = await callOrca(conn, method, params, ContinueRebaseShape, { timeoutMs })
  switch (r.outcome) {
    case 'completed':
      return { ok: true }
    case 'completed_autostash_conflict':
      return { ok: true, note: 'autostash-conflict' }
    case 'conflicted':
      return { ok: true, note: 'conflicted' }
    // During a rebase, orca does not skip empty commits for us.
    case 'empty':
      return { ok: true, note: 'rebase-empty' }
    case 'stopped':
      return { ok: true, note: 'stopped' }
    case 'stale':
    case 'not_rebasing':
      return STALE
    default:
      throw new OrcaRpcError(method, r.outcome, r.message ?? r.outcome)
  }
}

/** Aborts a stopped operation and returns to the state before it started. If run is given, only when it is that operation. */
async function abort(
  conn: OrcaConnection,
  worktreeId: string,
  a: Extract<GitAction, { op: 'abort' }>,
): Promise<GitActionResult> {
  const [method, extra] =
    a.operation === 'merge'
      ? ['git.abortMerge', {}]
      : a.operation === 'rebase'
        ? ['git.abortRebase', {}]
        : ['git.sequencerAbort', { operation: a.operation }]
  const params = { worktree: sel(worktreeId), ...extra, ...(a.run ? { expectedRunIdentity: a.run } : {}) }
  try {
    await callOrca(conn, method as string, params, OkShape, { timeoutMs: 60_000 })
    return { ok: true }
  } catch (e) {
    if (e instanceof OrcaRpcError && e.message.includes(RUN_CHANGED)) return STALE
    throw e
  }
}

/** pull and rebase raise an error when they stop on a conflict. If it really stopped, that is reported instead of the error. */
async function orConflicted(conn: OrcaConnection, worktreeId: string, run: () => Promise<GitActionResult>) {
  try {
    return await run()
  } catch (e) {
    if (!(e instanceof OrcaRpcError)) throw e
    const now = await orcaGit.status(conn, worktreeId).catch(() => undefined)
    const stopped = PausedOperation.safeParse(now?.operation).success && now!.changes.some((c) => c.conflict)
    if (stopped) return { ok: true as const, note: 'conflicted' }
    throw e
  }
}

async function act(conn: OrcaConnection, worktreeId: string, a: GitAction): Promise<GitActionResult> {
  const worktree = sel(worktreeId)
  switch (a.op) {
    case 'stage':
      await callOrca(conn, 'git.bulkStage', { worktree, filePaths: a.paths }, OkShape)
      return { ok: true }
    case 'unstage':
      await callOrca(conn, 'git.bulkUnstage', { worktree, filePaths: a.paths }, OkShape)
      return { ok: true }
    case 'commit': {
      const r = await callOrca(conn, 'git.commit', { worktree, message: a.message }, CommitShape)
      if (!r.success) throw new OrcaRpcError('git.commit', 'commit_failed', r.error ?? 'commit failed')
      if (a.push) await callOrca(conn, 'git.push', { worktree }, OkShape)
      return { ok: true }
    }
    case 'push':
      await callOrca(conn, 'git.push', { worktree }, OkShape)
      return { ok: true }
    case 'pull':
      return orConflicted(conn, worktreeId, async () => {
        const r = await callOrca(conn, 'git.pull', { worktree }, PullShape)
        return r.autostashConflict ? { ok: true, note: 'autostash-conflict' } : { ok: true }
      })
    case 'fetch':
      await callOrca(conn, 'git.fetch', { worktree }, OkShape)
      return { ok: true }
    case 'switch':
      await callOrca(conn, 'git.switchBranch', { worktree, target: { kind: a.kind, name: a.name } }, OkShape)
      return { ok: true }
    case 'createBranch':
      return outcome(
        'git.createBranch',
        await callOrca(conn, 'git.createBranch', { worktree, name: a.name, startPoint: a.startPoint }, OutcomeShape),
      )
    case 'checkout':
      await callOrca(conn, 'git.checkout', { worktree, branch: a.commitId, detached: true }, OkShape)
      return { ok: true }
    case 'cherryPick':
      return outcome(
        'git.cherryPick',
        await callOrca(conn, 'git.cherryPick', { worktree, commitId: a.commitId }, OutcomeShape),
      )
    case 'revert':
      return outcome('git.revert', await callOrca(conn, 'git.revert', { worktree, commitId: a.commitId }, OutcomeShape))
    case 'rebaseOnto':
      return orConflicted(conn, worktreeId, async () => {
        const r = await callOrca(conn, 'git.rebaseFromBase', { worktree, baseRef: a.base }, PullShape, {
          timeoutMs: REBASE_MS,
        })
        return r.autostashConflict ? { ok: true, note: 'autostash-conflict' } : { ok: true }
      })
    case 'continue':
      return resume(conn, worktreeId, a)
    case 'abort':
      return abort(conn, worktreeId, a)
  }
}

/** Wraps the orca git RPC in the Pitter format. */
export const orcaGit = {
  status: async (conn: OrcaConnection, worktreeId: string) =>
    parseGitStatus(
      await callOrca(conn, 'git.status', { worktree: sel(worktreeId) }, Any, { capabilities: [REVERT_CAPABILITY] }),
    ),
  history: async (conn: OrcaConnection, worktreeId: string, opts: { limit: number; all: boolean }) =>
    parseGitHistory(
      await callOrca(
        conn,
        'git.history',
        { worktree: sel(worktreeId), limit: Math.min(200, opts.limit), refs: opts.all ? 'all' : 'head' },
        Any,
      ),
    ),
  branches: async (conn: OrcaConnection, worktreeId: string) => {
    const worktree = sel(worktreeId)
    const [local, refs] = [
      await callOrca(conn, 'git.localBranches', { worktree }, Any),
      await callOrca(conn, 'git.refs', { worktree }, Any),
    ]
    return parseGitBranches(local, refs)
  },
  commitDraft,
  blame: async (conn: OrcaConnection, worktreeId: string, path: string, knownHeadOid?: string) =>
    callOrca(
      conn,
      'git.blame',
      { worktree: sel(worktreeId), filePath: path, ...(knownHeadOid ? { knownHeadOid } : {}) },
      GitBlame,
    ),
  diff: async (
    conn: OrcaConnection,
    worktreeId: string,
    path: string,
    staged: boolean,
    encoding?: DiffEncodingOptions,
  ) =>
    parseGitDiff(
      await callOrca(
        conn,
        'git.diff',
        { worktree: sel(worktreeId), filePath: path, staged, ...(encoding ? { encoding } : {}) },
        Any,
      ),
    ),
  /** The given paths that git ignores. */
  ignored: async (conn: OrcaConnection, worktreeId: string, paths: string[]): Promise<string[]> =>
    callOrca(conn, 'git.checkIgnored', { worktree: sel(worktreeId), paths }, z.array(z.string())),
  /** List of changes committed since diverging from the base. */
  compare: async (conn: OrcaConnection, worktreeId: string, base: string) =>
    parseGitCompare(await callOrca(conn, 'git.branchCompare', { worktree: sel(worktreeId), baseRef: base }, Any)),
  compareDiff: async (
    conn: OrcaConnection,
    worktreeId: string,
    a: GitComparePoints & { path: string; oldPath?: string },
    encoding?: DiffEncodingOptions,
  ) =>
    parseGitDiff(
      await callOrca(
        conn,
        'git.branchDiff',
        {
          worktree: sel(worktreeId),
          filePath: a.path,
          ...(encoding ? { encoding } : {}),
          compare: { mergeBase: a.mergeBase, headOid: a.head },
          ...(a.oldPath ? { oldPath: a.oldPath } : {}),
        },
        Any,
      ),
      'git.branchDiff',
    ),
  discard,
  /** Resolves one conflict. resolved does not check whether conflict markers remain, so check before calling. */
  resolve: async (conn: OrcaConnection, worktreeId: string, path: string, fix: ConflictFix): Promise<void> => {
    const params = { worktree: sel(worktreeId), filePath: path, resolution: RESOLUTION[fix] }
    await callOrca(conn, 'git.resolveConflict', params, OkShape, { timeoutMs: 60_000 })
  },
  act,
}
export type OrcaGit = typeof orcaGit
