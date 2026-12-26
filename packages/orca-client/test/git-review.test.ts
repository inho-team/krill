import { beforeEach, expect, test, vi } from 'vitest'

const calls: { method: string; params: Record<string, unknown> }[] = []
let replies: unknown[] = []
vi.mock('../src/rpc.js', async (orig) => {
  const real = await orig<typeof import('../src/rpc.js')>()
  return {
    ...real,
    ensureClientHome: () => {},
    callOrca: async (_conn: unknown, method: string, params: Record<string, unknown>, schema: unknown) => {
      calls.push({ method, params })
      const { expectShape } = await import('../src/expect-shape.js')
      const r = replies.shift()
      if (r instanceof Error) throw r
      return expectShape(method, r, schema as never)
    },
  }
})

const { orcaGit } = await import('../src/git.js')
const { orcaFiles } = await import('../src/files.js')
const { UnexpectedOrcaResponse } = await import('../src/expect-shape.js')

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)

beforeEach(() => {
  calls.length = 0
  replies = []
})

const summary = (over: object = {}) => ({
  baseRef: 'main',
  baseOid: B,
  compareRef: 'HEAD',
  headOid: A,
  mergeBase: B,
  changedFiles: 1,
  status: 'ready',
  ...over,
})

test('compare lists committed files with the points to open them at', async () => {
  replies = [
    {
      summary: summary(),
      entries: [
        { path: 'b.md', oldPath: 'a.md', status: 'renamed', added: 1, removed: 2 },
        { path: 'gone.md', status: 'deleted' },
      ],
    },
    { kind: 'text', originalContent: 'a\n', modifiedContent: 'b\n' },
  ]
  expect(await orcaGit.compare({}, 'wt-1', 'main')).toEqual({
    state: 'ready',
    base: 'main',
    mergeBase: B,
    head: A,
    files: [
      { path: 'b.md', oldPath: 'a.md', status: 'R', added: 1, removed: 2 },
      { path: 'gone.md', status: 'D' },
    ],
  })
  await orcaGit.compareDiff({}, 'wt-1', { path: 'b.md', oldPath: 'a.md', mergeBase: B, head: A })
  expect(calls).toEqual([
    { method: 'git.branchCompare', params: { worktree: 'id:wt-1', baseRef: 'main' } },
    {
      method: 'git.branchDiff',
      params: { worktree: 'id:wt-1', filePath: 'b.md', oldPath: 'a.md', compare: { mergeBase: B, headOid: A } },
    },
  ])
})

test('asks about ignored paths and raises an unknown answer as an error', async () => {
  replies = [['dist', 'a b.log'], { paths: [] }]
  expect(await orcaGit.ignored({}, 'wt-1', ['dist', 'src', 'a b.log'])).toEqual(['dist', 'a b.log'])
  expect(calls).toEqual([
    { method: 'git.checkIgnored', params: { worktree: 'id:wt-1', paths: ['dist', 'src', 'a b.log'] } },
  ])
  await expect(orcaGit.ignored({}, 'wt-1', ['src'])).rejects.toThrow('git.checkIgnored')
})

test('compare keeps the reason when it is not ready and rejects a status it does not know', async () => {
  replies = [
    { summary: summary({ status: 'no-merge-base', mergeBase: null, errorMessage: 'no common commit' }), entries: [] },
    { summary: summary({ status: 'later' }), entries: [] },
    { summary: summary({ mergeBase: null }), entries: [] },
  ]
  expect(await orcaGit.compare({}, 'wt-1', 'main')).toEqual({
    state: 'blocked',
    base: 'main',
    reason: 'no-merge-base',
    message: 'no common commit',
  })
  await expect(orcaGit.compare({}, 'wt-1', 'main')).rejects.toBeInstanceOf(UnexpectedOrcaResponse)
  await expect(orcaGit.compare({}, 'wt-1', 'main')).rejects.toBeInstanceOf(UnexpectedOrcaResponse)
})

test('discards unstaged changes first and staged ones separately', async () => {
  replies = [{ ok: true }, { ok: true, discardedStaged: true, keptWorktreePaths: ['b'] }]
  expect(await orcaGit.discard({}, 'wt-1', { paths: ['a'], stagedPaths: ['a', 'b'] })).toEqual({ kept: ['b'] })
  expect(calls).toEqual([
    { method: 'git.bulkDiscard', params: { worktree: 'id:wt-1', filePaths: ['a'] } },
    { method: 'git.bulkDiscard', params: { worktree: 'id:wt-1', filePaths: [], stagedPaths: ['a', 'b'] } },
  ])
})

test('does not claim to have discarded on older orca versions that cannot discard staged changes', async () => {
  replies = [{ ok: true }]
  await expect(orcaGit.discard({}, 'wt-1', { paths: [], stagedPaths: ['a'] })).rejects.toMatchObject({
    code: 'unsupported',
  })
})

test('reads the stopped operation and the ways to resolve each conflict', async () => {
  const entry = (path: string, over: object) => ({
    path,
    status: 'modified',
    area: 'unstaged',
    conflictStatus: 'unresolved',
    ...over,
  })
  replies = [
    {
      entries: [
        entry('both', { conflictKind: 'both_modified' }),
        entry('gone', { conflictKind: 'both_deleted', status: 'deleted' }),
        entry('one', { conflictKind: 'deleted_by_them' }),
        entry('sub', { conflictKind: 'both_modified', submoduleRoot: 'sub' }),
        entry('old', {}),
        entry('done', { conflictStatus: 'resolved_locally', conflictKind: 'both_modified' }),
      ],
      conflictOperation: 'revert',
      operationRunIdentity: null,
    },
  ]
  const s = await orcaGit.status({}, 'wt-1')
  expect(s).toMatchObject({ operation: 'revert', run: null })
  expect(s.changes.map((c) => c.conflict)).toEqual([['resolved'], ['delete'], ['keep', 'delete'], [], [], undefined])
})

const PAUSED = { entries: [], conflictOperation: 'rebase', operationRunIdentity: 'r', head: A }
const STOP = { head: A, step: '1', incarnation: 'i' }
const GO = { op: 'continue', operation: 'rebase', head: A, run: 'r' } as const

test('continues a rebase only if it is still stopped at the point that was seen', async () => {
  replies = [PAUSED, { outcome: 'inspected', stop: STOP }, { outcome: 'empty', stop: STOP }]
  expect(await orcaGit.act({}, 'wt-1', GO)).toEqual({ ok: true, note: 'rebase-empty' })
  expect(calls[2]).toEqual({
    method: 'git.continueRebase',
    params: { worktree: 'id:wt-1', action: 'continue', expected: STOP },
  })
  calls.length = 0
  replies = [PAUSED, { outcome: 'inspected', stop: { ...STOP, head: B } }]
  expect(await orcaGit.act({}, 'wt-1', GO)).toEqual({ ok: true, note: 'stale' })
  replies = [{ ...PAUSED, operationRunIdentity: 'other' }]
  expect(await orcaGit.act({}, 'wt-1', GO)).toEqual({ ok: true, note: 'stale' })
  expect(calls.some((c) => (c.params as { action?: string }).action === 'continue')).toBe(false)
  replies = [PAUSED, { outcome: 'inspected', stop: STOP }, { outcome: 'failed', message: 'hook said no' }]
  await expect(orcaGit.act({}, 'wt-1', GO)).rejects.toThrow('hook said no')
})

test('a format request sends only the device-local worktree and the source text, and an empty result does not lose content', async () => {
  replies = [
    { kind: 'formatted', text: 'a = 1\n' },
    { kind: 'skipped' },
    { kind: 'formatted', text: '  ' },
    { kind: 'bad' },
  ]
  const format = () => orcaFiles.format({}, 'wt', { path: 'a.toml', content: 'a=1' })
  expect(await format()).toEqual({ kind: 'formatted', text: 'a = 1\n' })
  expect(calls[0]).toEqual({
    method: 'files.formatText',
    params: { worktree: 'id:wt', relativePath: 'a.toml', expectedExecutionHostId: 'local', content: 'a=1' },
  })
  expect(await format()).toEqual({ kind: 'skipped' })
  await expect(format()).rejects.toThrow('empty text')
  await expect(format()).rejects.toBeInstanceOf(UnexpectedOrcaResponse)
})

test('git.blame passes the shallow HEAD marker and validates line intervals', async () => {
  const knownHeadOid = A + '+shallow'
  const ready = {
    kind: 'ready',
    headOid: B,
    headText: 'x\ny\n',
    commits: [{ oid: A, author: 'Alex', authorEmail: '', summary: 'add', authorTime: 1 }],
    ranges: [1, 2, 0],
  }
  replies = [ready, { kind: 'unchanged' }]
  expect(await orcaGit.blame({}, 'wt', 'a b.md', knownHeadOid)).toEqual(ready)
  expect(calls[0]).toEqual({ method: 'git.blame', params: { worktree: 'id:wt', filePath: 'a b.md', knownHeadOid } })
  expect(await orcaGit.blame({}, 'wt', 'a b.md', B)).toEqual({ kind: 'unchanged' })
  for (const ranges of [
    [1, 1],
    [1, 0, 0],
    [1, 1, 1],
    [1, 2, 0, 2, 1, 0],
    [0, 1, 0],
    [1, 3, 0],
  ]) {
    replies = [{ ...ready, ranges }]
    await expect(orcaGit.blame({}, 'wt', 'x')).rejects.toThrow(UnexpectedOrcaResponse)
  }
})

test('a commit draft inherits the device settings, and the agent is not called if the project turns it off', async () => {
  const target = { worktree: { id: 'wt', repoId: 'r' } }
  replies = [target, { repo: { id: 'r' } }, { settings: { sourceControlAi: { enabled: false } } }]
  expect(await orcaGit.commitDraft({}, 'wt')).toEqual({ kind: 'disabled' })
  replies = [target, { repo: { id: 'r', sourceControlAi: { enabled: false } } }]
  expect(await orcaGit.commitDraft({}, 'wt')).toEqual({ kind: 'disabled' })
  replies = [target, { repo: { id: 'r', connectionId: 'ssh' } }]
  expect(await orcaGit.commitDraft({}, 'wt')).toEqual({ kind: 'unavailable' })
  expect(calls.map((c) => c.method)).not.toContain('git.generateCommitMessage')
})
test('generates a draft with the project settings, without passing a command directly or committing', async () => {
  const target = { worktree: { id: 'wt', repoId: 'r' } }
  replies = [
    target,
    { repo: { id: 'r', sourceControlAi: { enabled: true } } },
    { success: true, message: 'title\r\n\r\nbody\r\nsecond', agentLabel: 'Codex', other: 'private' },
  ]
  expect(await orcaGit.commitDraft({}, 'wt')).toEqual({
    kind: 'ready',
    title: 'title',
    description: 'body\nsecond',
    agent: 'Codex',
  })
  expect(calls).toEqual([
    { method: 'worktree.show', params: { worktree: 'id:wt' } },
    { method: 'repo.show', params: { repo: 'id:r' } },
    { method: 'git.generateCommitMessage', params: { worktree: 'id:wt' } },
  ])
  replies = [
    target,
    { repo: { id: 'r' } },
    { settings: { sourceControlAi: { enabled: true } } },
    { success: false, error: 'private' },
  ]
  expect(await orcaGit.commitDraft({}, 'wt')).toEqual({ kind: 'failed' })
})

test('forwards the encoding inside both diff RPCs', async () => {
  replies = Array(2).fill({ kind: 'text', originalContent: '', modifiedContent: '한글' })
  const encoding = { fileEncoding: 'euckr', guessFileEncoding: false } as const
  await orcaGit.diff({}, 'wt-1', 'a.md', false, encoding)
  await orcaGit.compareDiff({}, 'wt-1', { path: 'b.md', oldPath: 'a.md', mergeBase: B, head: A }, encoding)
  expect(calls).toMatchObject([
    { method: 'git.diff', params: { encoding } },
    { method: 'git.branchDiff', params: { encoding } },
  ])
})
