import type {
  GitAction,
  GitActionResult,
  GitBranch,
  GitChangeStatus,
  GitCommit,
  GitCompare,
  GitCompareFile,
  GitComparePoints,
  GitDiff,
  GitHistory,
  GitRef,
  GitStatus,
} from '@pitter/protocol'
import * as z from 'zod'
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
        })
        .passthrough(),
    ),
    conflictOperation: z.string(),
    head: z.string().nullish(),
    branch: z.string().nullish(),
    upstreamStatus: z
      .object({ hasUpstream: z.boolean(), ahead: z.number(), behind: z.number() })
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

const sel = (worktreeId: string) => `id:${worktreeId}`
const Any = z.unknown()
const shortBranch = (b: string | null | undefined) => (b ? b.replace(/^refs\/heads\//, '') : null)

export function parseGitStatus(result: unknown): GitStatus {
  const r = expectShape('git.status', result, StatusShape)
  return {
    branch: shortBranch(r.branch),
    head: r.head ?? null,
    hasUpstream: r.upstreamStatus?.hasUpstream ?? false,
    ahead: r.upstreamStatus?.ahead ?? 0,
    behind: r.upstreamStatus?.behind ?? 0,
    operation: r.conflictOperation,
    ...(r.didHitLimit || r.readError !== undefined ? { incomplete: true as const } : {}),
    changes: r.entries.map((e) => ({
      path: e.path,
      status: STATUS[e.status]!,
      area: e.area,
      ...(e.oldPath !== undefined ? { oldPath: e.oldPath } : {}),
      ...(e.added !== undefined ? { added: e.added } : {}),
      ...(e.removed !== undefined ? { removed: e.removed } : {}),
      ...(e.conflictStatus === 'unresolved' ? { conflict: true } : {}),
    })),
  }
}

/** 커밋 목록. author·authorEmail은 버린다(이름·이메일을 화면·로그에 남기지 않는다). */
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
      { code: 'custom', path: ['summary'], message: '비교한 커밋이 없다', input: s },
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

/** cherry-pick·revert·브랜치 만들기 결과. 거절은 오류, 충돌·빈 커밋은 note로 알린다. */
function outcome(method: string, result: z.infer<typeof OutcomeShape>): GitActionResult {
  if (result.outcome === 'refused') throw new OrcaRpcError(method, 'refused', result.message ?? 'refused')
  if (result.outcome === 'landed') return { ok: true }
  return { ok: true, note: result.outcome }
}

/**
 * 변경을 버린다. orca는 stagedPaths가 있으면 filePaths를 보지 않으므로 나눠 부른다.
 * 스테이지한 것을 먼저 버리면, 작업 중 변경이 남은 파일은 스테이지에서 내리기만 하고 그 변경이 남는다.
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
  // 옛 orca는 stagedPaths를 모르고 지나친다. 버린 것으로 알리지 않는다.
  if (!r.discardedStaged)
    throw new OrcaRpcError(
      method,
      'unsupported',
      '이 기기의 orca는 스테이지한 변경을 버리지 못한다. orca를 업데이트한다.',
    )
  return { kept: r.keptWorktreePaths ?? [] }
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
    case 'pull': {
      const r = await callOrca(conn, 'git.pull', { worktree }, PullShape)
      return r.autostashConflict ? { ok: true, note: 'autostash-conflict' } : { ok: true }
    }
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
    case 'rebaseOnto': {
      const r = await callOrca(conn, 'git.rebaseFromBase', { worktree, baseRef: a.commitId }, PullShape)
      return r.autostashConflict ? { ok: true, note: 'autostash-conflict' } : { ok: true }
    }
  }
}

/** orca git RPC를 krill 형식으로 감싼다. */
export const orcaGit = {
  status: async (conn: OrcaConnection, worktreeId: string) =>
    parseGitStatus(await callOrca(conn, 'git.status', { worktree: sel(worktreeId) }, Any)),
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
  diff: async (conn: OrcaConnection, worktreeId: string, path: string, staged: boolean) =>
    parseGitDiff(await callOrca(conn, 'git.diff', { worktree: sel(worktreeId), filePath: path, staged }, Any)),
  /** 기준과 갈라진 뒤 커밋한 변경 목록. */
  compare: async (conn: OrcaConnection, worktreeId: string, base: string) =>
    parseGitCompare(await callOrca(conn, 'git.branchCompare', { worktree: sel(worktreeId), baseRef: base }, Any)),
  compareDiff: async (
    conn: OrcaConnection,
    worktreeId: string,
    a: GitComparePoints & { path: string; oldPath?: string },
  ) =>
    parseGitDiff(
      await callOrca(
        conn,
        'git.branchDiff',
        {
          worktree: sel(worktreeId),
          filePath: a.path,
          compare: { mergeBase: a.mergeBase, headOid: a.head },
          ...(a.oldPath ? { oldPath: a.oldPath } : {}),
        },
        Any,
      ),
      'git.branchDiff',
    ),
  discard,
  act,
}
export type OrcaGit = typeof orcaGit
