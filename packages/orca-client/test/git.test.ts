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

const { orcaGit, parseGitStatus } = await import('../src/git.js')
const { orcaFiles } = await import('../src/files.js')
const { UnexpectedOrcaResponse } = await import('../src/expect-shape.js')
const { OrcaRpcError } = await import('../src/errors.js')

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)

beforeEach(() => {
  calls.length = 0
  replies = []
})

test('status maps orca entries to krill changes', async () => {
  replies = [
    {
      entries: [
        { path: 'probe.txt', status: 'added', area: 'staged', indexOid: 'x', added: 1, removed: 0 },
        { path: 'README.md', status: 'untracked', area: 'untracked', added: 1 },
        { path: 'b.md', status: 'renamed', area: 'staged', oldPath: 'a.md' },
      ],
      conflictOperation: 'unknown',
      head: A,
      branch: 'refs/heads/feat/x',
      upstreamStatus: {
        hasUpstream: true,
        upstreamName: 'refs/remotes/origin/feat/x',
        upstreamOid: B,
        ahead: 1,
        behind: 2,
      },
    },
  ]
  const s = await orcaGit.status({}, 'wt-1')
  expect(calls[0]).toEqual({ method: 'git.status', params: { worktree: 'id:wt-1' } })
  expect(s).toEqual({
    branch: 'feat/x',
    head: A,
    upstreamName: 'origin/feat/x',
    upstreamOid: B,
    hasUpstream: true,
    ahead: 1,
    behind: 2,
    operation: 'unknown',
    changes: [
      { path: 'probe.txt', status: 'A', area: 'staged', added: 1, removed: 0 },
      { path: 'README.md', status: 'U', area: 'untracked', added: 1 },
      { path: 'b.md', status: 'R', area: 'staged', oldPath: 'a.md' },
    ],
  })
})

test('detached or empty repo status has null branch and head', async () => {
  replies = [{ entries: [], conflictOperation: 'unknown', head: undefined, branch: undefined }]
  const s = await orcaGit.status({}, 'wt-1')
  expect(s).toMatchObject({ branch: null, head: null, hasUpstream: false, ahead: 0, behind: 0, changes: [] })
})

test('unknown status value raises with method name', async () => {
  replies = [
    {
      entries: [{ path: 'x', status: 'weird', area: 'staged' }],
      conflictOperation: 'unknown',
      branch: 'refs/heads/main',
    },
  ]
  const e = await orcaGit.status({}, 'wt-1').catch((x: unknown) => x)
  expect(e).toBeInstanceOf(UnexpectedOrcaResponse)
  expect((e as InstanceType<typeof UnexpectedOrcaResponse>).method).toBe('git.status')
})

test('history drops author fields and classifies refs', async () => {
  replies = [
    {
      items: [
        {
          id: A,
          parentIds: [B],
          subject: 'feat: x',
          message: 'feat: x\n\nbody',
          author: 'Someone',
          authorEmail: 'someone@example.com',
          displayId: 'aaaaaaa',
          timestamp: 1797665522000,
          references: [
            { id: 'refs/heads/feat', name: 'feat', revision: A, category: 'branches' },
            { id: 'refs/remotes/origin/feat', name: 'origin/feat', category: 'remote branches' },
            { id: 'refs/tags/v1', name: 'v1', category: 'tags' },
          ],
        },
        {
          id: B,
          parentIds: [],
          subject: 'init',
          message: 'init',
          displayId: 'bbbbbbb',
          timestamp: 1797652132000,
          references: [{ id: 'refs/heads/main', name: 'main', category: 'branches' }],
        },
      ],
      currentRef: { id: 'refs/heads/feat', name: 'feat', category: 'branches' },
      hasMore: false,
    },
  ]
  const h = await orcaGit.history({}, 'wt-1', { limit: 50, all: true })
  expect(calls[0]).toEqual({ method: 'git.history', params: { worktree: 'id:wt-1', limit: 50, refs: 'all' } })
  expect(JSON.stringify(h)).not.toContain('someone')
  expect(h.commits[0]).toEqual({
    id: A,
    shortId: 'aaaaaaa',
    parents: [B],
    subject: 'feat: x',
    message: 'feat: x\n\nbody',
    time: 1797665522000,
    refs: [
      { name: 'feat', kind: 'head' },
      { name: 'origin/feat', kind: 'remote' },
      { name: 'v1', kind: 'tag' },
    ],
  })
  expect(h.commits[1]!.refs).toEqual([{ name: 'main', kind: 'local' }])
  expect(h.hasMore).toBe(false)
})

test('branches joins local branches and remote refs', async () => {
  replies = [
    { current: 'feat', branches: ['feat', 'main'], committedAt: {}, worktreePaths: {} },
    [
      { id: 'refs/heads/feat', name: 'feat', category: 'branches' },
      { id: 'refs/remotes/origin/main', name: 'origin/main', category: 'remote branches' },
      { id: 'refs/remotes/origin/HEAD', name: 'origin/HEAD', category: 'remote branches' },
      { id: 'refs/tags/v1', name: 'v1', category: 'tags' },
    ],
  ]
  expect(await orcaGit.branches({}, 'wt-1')).toEqual([
    { name: 'feat', kind: 'local', current: true },
    { name: 'main', kind: 'local', current: false },
    { name: 'origin/main', kind: 'remote', current: false },
  ])
})

test('diff returns text or binary', async () => {
  replies = [
    { kind: 'text', originalContent: '', modifiedContent: 'hi\n', originalIsBinary: false, modifiedIsBinary: false },
    {
      kind: 'binary',
      originalContent: '',
      modifiedContent: '',
      originalIsBinary: true,
      modifiedIsBinary: true,
      tooLarge: true,
    },
  ]
  expect(await orcaGit.diff({}, 'wt-1', 'a b.md', true)).toEqual({ kind: 'text', original: '', modified: 'hi\n' })
  expect(calls[0]!.params).toEqual({ worktree: 'id:wt-1', filePath: 'a b.md', staged: true })
  expect(await orcaGit.diff({}, 'wt-1', 'x.png', false)).toEqual({ kind: 'binary', tooLarge: true })
})

test('actions call the matching orca methods', async () => {
  replies = [
    { ok: true },
    { ok: true },
    { success: true },
    { ok: true },
    { ok: true },
    { ok: true, branch: 'main' },
    { outcome: 'landed', branch: 'n', commitId: A },
  ]
  await orcaGit.act({}, 'wt-1', { op: 'stage', paths: ['a', 'b'] })
  await orcaGit.act({}, 'wt-1', { op: 'unstage', paths: ['a'] })
  await orcaGit.act({}, 'wt-1', { op: 'commit', message: 'm', push: true })
  await orcaGit.act({}, 'wt-1', { op: 'fetch' })
  await orcaGit.act({}, 'wt-1', { op: 'switch', name: 'main', kind: 'local' })
  await orcaGit.act({}, 'wt-1', { op: 'createBranch', name: 'n', startPoint: A })
  expect(calls.map((c) => c.method)).toEqual([
    'git.bulkStage',
    'git.bulkUnstage',
    'git.commit',
    'git.push',
    'git.fetch',
    'git.switchBranch',
    'git.createBranch',
  ])
  expect(calls[0]!.params).toEqual({ worktree: 'id:wt-1', filePaths: ['a', 'b'] })
  expect(calls[2]!.params).toEqual({ worktree: 'id:wt-1', message: 'm' })
  expect(calls[5]!.params).toEqual({ worktree: 'id:wt-1', target: { kind: 'local', name: 'main' } })
  expect(calls[6]!.params).toEqual({ worktree: 'id:wt-1', name: 'n', startPoint: A })
})

test('commit actions on a commit id', async () => {
  replies = [{ ok: true }, { outcome: 'landed', commitId: A }, { outcome: 'landed', commitId: A }, { ok: true }]
  await orcaGit.act({}, 'wt-1', { op: 'checkout', commitId: A })
  await orcaGit.act({}, 'wt-1', { op: 'cherryPick', commitId: A })
  await orcaGit.act({}, 'wt-1', { op: 'revert', commitId: A })
  await orcaGit.act({}, 'wt-1', { op: 'rebaseOnto', base: 'origin/main' })
  expect(calls.map((c) => [c.method, c.params])).toEqual([
    ['git.checkout', { worktree: 'id:wt-1', branch: A, detached: true }],
    ['git.cherryPick', { worktree: 'id:wt-1', commitId: A }],
    ['git.revert', { worktree: 'id:wt-1', commitId: A }],
    ['git.rebaseFromBase', { worktree: 'id:wt-1', baseRef: 'origin/main' }],
  ])
})

test('failed commit raises orca error with its message', async () => {
  replies = [{ success: false, error: 'nothing to commit' }]
  const e = await orcaGit.act({}, 'wt-1', { op: 'commit', message: 'm' }).catch((x: unknown) => x)
  expect(e).toBeInstanceOf(OrcaRpcError)
  expect((e as Error).message).toContain('nothing to commit')
})

test('pull with autostash conflict returns a note', async () => {
  replies = [{ ok: true, autostashConflict: true }]
  expect(await orcaGit.act({}, 'wt-1', { op: 'pull' })).toEqual({ ok: true, note: 'autostash-conflict' })
})

test('cherry-pick that stops on conflict reports it', async () => {
  replies = [{ outcome: 'conflicted' }]
  expect(await orcaGit.act({}, 'wt-1', { op: 'cherryPick', commitId: A })).toEqual({ ok: true, note: 'conflicted' })
})

test('files list and read', async () => {
  replies = [
    [
      { name: '.git', isDirectory: false, isSymlink: false },
      { name: 'docs', isDirectory: true, isSymlink: false },
    ],
    { worktree: 'x', relativePath: 'docs/a.md', content: 'a\n', truncated: false, byteLength: 2 },
  ]
  expect(await orcaFiles.list({}, 'wt-1', 'docs')).toEqual([
    { name: '.git', dir: false, link: false },
    { name: 'docs', dir: true, link: false },
  ])
  expect(calls[0]).toEqual({ method: 'files.readDir', params: { worktree: 'id:wt-1', relativePath: 'docs' } })
  expect(await orcaFiles.read({}, 'wt-1', 'docs/a.md')).toEqual({
    path: 'docs/a.md',
    content: 'a\n',
    truncated: false,
    size: 2,
    version: expect.any(String),
  })
})

test('저장은 읽은 판을 조건으로 보내고, 실행 위치를 밝힌다', async () => {
  const file = (content: string, truncated = false) => ({ relativePath: 'a', content, truncated, byteLength: 9 })
  replies = [file('a\n'), { ok: true }, { ok: false, diskConflict: 'missing' }, { ok: false, diskConflict: 'busy' }]
  const { version } = await orcaFiles.read({}, 'wt-1', 'a')
  const saved = await orcaFiles.write({}, 'wt-1', { path: 'a', content: 'b\n', version: version! })
  expect(saved).toEqual({ state: 'saved', version: expect.not.stringMatching(version!) })
  expect(calls[1]).toEqual({
    method: 'files.writeIfUnchanged',
    params: {
      worktree: 'id:wt-1',
      expectedExecutionHostId: 'local',
      relativePath: 'a',
      content: 'b\n',
      diskPrecondition: { expectedSignature: version, requireLosslessUtf8: true },
    },
  })
  const again = { path: 'a', content: 'b\n', version: 'v', recreate: true }
  expect(await orcaFiles.write({}, 'wt-1', again)).toEqual({ state: 'conflict', reason: 'missing' })
  expect(calls[2]!.params).toMatchObject({ diskPrecondition: { allowMissing: true } })
  await expect(orcaFiles.write({}, 'wt-1', again)).rejects.toThrow('files.writeIfUnchanged')
})

test('일부만 읽었거나 UTF-8이 아닌 파일은 고칠 수 없다', async () => {
  replies = [
    { relativePath: 'a', content: 'a', truncated: true, byteLength: 9 },
    { relativePath: 'a', content: 'a\uFFFD', truncated: false, byteLength: 9 },
  ]
  expect(await orcaFiles.read({}, 'wt-1', 'a')).not.toHaveProperty('version')
  const broken = await orcaFiles.read({}, 'wt-1', 'a')
  expect(broken).toMatchObject({ locked: 'encoding' })
  expect(broken).not.toHaveProperty('version')
})

test('unresolved conflict entries are marked', async () => {
  replies = [
    {
      entries: [
        {
          path: 'a',
          status: 'modified',
          area: 'unstaged',
          conflictKind: 'both_modified',
          conflictStatus: 'unresolved',
        },
        {
          path: 'b',
          status: 'modified',
          area: 'unstaged',
          conflictKind: 'both_modified',
          conflictStatus: 'resolved_locally',
        },
      ],
      conflictOperation: 'cherry-pick',
      branch: 'refs/heads/main',
    },
  ]
  const s = await orcaGit.status({}, 'wt-1')
  expect(s.operation).toBe('cherry-pick')
  expect(s.changes.map((c) => c.conflict)).toEqual([['resolved'], undefined])
})

test('binary file read returns a binary marker instead of failing', async () => {
  replies = [new OrcaRpcError('files.read', 'runtime_error', 'binary_file')]
  expect(await orcaFiles.read({}, 'wt-1', 'x.png')).toEqual({
    path: 'x.png',
    content: '',
    truncated: false,
    size: 0,
    binary: true,
  })
})

test('변경 목록이 잘렸거나 git이 읽지 못했으면 전부가 아니라고 표시한다', () => {
  const read = (more: object) => parseGitStatus({ entries: [], conflictOperation: 'unknown', ...more }).incomplete
  expect([read({}), read({ didHitLimit: false }), read({ didHitLimit: true }), read({ readError: 'fatal' })]).toEqual([
    undefined,
    undefined,
    true,
    true,
  ])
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

test('무시되는 경로를 묻고 모르는 답은 오류로 올린다', async () => {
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

test('스테이지하지 않은 변경을 먼저 버리고, 스테이지한 것은 따로 버린다', async () => {
  replies = [{ ok: true }, { ok: true, discardedStaged: true, keptWorktreePaths: ['b'] }]
  expect(await orcaGit.discard({}, 'wt-1', { paths: ['a'], stagedPaths: ['a', 'b'] })).toEqual({ kept: ['b'] })
  expect(calls).toEqual([
    { method: 'git.bulkDiscard', params: { worktree: 'id:wt-1', filePaths: ['a'] } },
    { method: 'git.bulkDiscard', params: { worktree: 'id:wt-1', filePaths: [], stagedPaths: ['a', 'b'] } },
  ])
})

test('스테이지한 변경을 버릴 줄 모르는 옛 orca는 버렸다고 하지 않는다', async () => {
  replies = [{ ok: true }]
  await expect(orcaGit.discard({}, 'wt-1', { paths: [], stagedPaths: ['a'] })).rejects.toMatchObject({
    code: 'unsupported',
  })
})

test('멈춘 작업과, 충돌마다 고를 수 있는 방법을 읽는다', async () => {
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

test('rebase는 본 지점에 그대로 멈춰 있을 때만 이어 한다', async () => {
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

test('포맷 요청은 기기 로컬 워크트리와 원문만 보내며 빈 결과로 내용을 잃지 않는다', async () => {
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
  await expect(format()).rejects.toThrow('빈 글')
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

test('커밋 초안은 기기 설정을 상속하고 프로젝트에서 끄면 에이전트를 호출하지 않는다', async () => {
  const target = { worktree: { id: 'wt', repoId: 'r' } }
  replies = [target, { repo: { id: 'r' } }, { settings: { sourceControlAi: { enabled: false } } }]
  expect(await orcaGit.commitDraft({}, 'wt')).toEqual({ kind: 'disabled' })
  replies = [target, { repo: { id: 'r', sourceControlAi: { enabled: false } } }]
  expect(await orcaGit.commitDraft({}, 'wt')).toEqual({ kind: 'disabled' })
  replies = [target, { repo: { id: 'r', connectionId: 'ssh' } }]
  expect(await orcaGit.commitDraft({}, 'wt')).toEqual({ kind: 'unavailable' })
  expect(calls.map((c) => c.method)).not.toContain('git.generateCommitMessage')
})
test('초안은 프로젝트 설정으로 생성하고 명령을 직접 넘기거나 커밋하지 않는다', async () => {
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
