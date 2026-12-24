import { beforeEach, test, expect, vi } from 'vitest'
import type { OrcaConnection } from '../src/rpc.js'
import { orcaProjectPreferences as api } from '../src/project-preferences.js'
const rpc = vi.hoisted(() => vi.fn())
vi.mock('../src/rpc.js', () => ({
  callOrca: async (c: unknown, m: string, p: unknown, schema: { parse(v: unknown): unknown }) =>
    schema.parse(await rpc(c, m, p)),
}))
const conn = {} as OrcaConnection
const id = 'one'
const gh = { host: 'github.com', user: 'Example_1' }
const upstream = { host: 'enterprise.example', owner: 'org', repo: 'kit' }
const row = { id, kind: 'git', upstream }
const project = { id: '42', siteId: 'a', key: 'DEMO', name: 'Demo' }
const binding = { id, key: 'ghAccount', previous: null, value: gh, confirmed: true } as const
const jira = { id, key: 'defaultJiraProject', previous: null, value: project, confirmed: true } as const
const worktree = { repoId: id, id: 'wt1', path: '/tmp/one', branch: 'main', isMainWorktree: true }
let replies: Record<string, unknown>
beforeEach(() => {
  replies = {
    'repo.list': { repos: [row] },
    'github.listBindableAccounts': {
      capability: 'supported',
      accounts: [{ ...gh, active: true, source: 'keyring', envToken: 'private', scopes: ['private'] }],
    },
    'github.repoIssueSource': { ...upstream, private: true },
    'github.validateAccountBinding': { ok: true, binding: gh },
    'jira.readStatus': { connected: true, viewer: { email: 'private' } },
    'jira.listProjects': [
      { ...project, siteName: 'one', email: 'private' },
      { ...project, siteId: 'b', siteName: 'two' },
    ],
    'worktree.list': { worktrees: [worktree] },
    'git.forkSync': { status: 'blocked', reason: 'diverged', ahead: 1, behind: 2, originRemote: 'private' },
    'repo.update': { repo: { ...row, ghAccount: gh, defaultJiraProject: project } },
  }
  rpc.mockReset().mockImplementation((_c, m) => replies[m])
})
test('프로젝트에 맞는 계정과 사이트를 읽고 계정 진단과 개인 정보는 제외한다', async () => {
  const data = await api.integrations(conn, { id, refresh: true })
  expect(JSON.stringify(data)).not.toContain('private')
  expect(data.accounts?.items[0]).toMatchObject(gh)
  expect(data.jira?.items).toHaveLength(2)
  expect(data.issueSource).toEqual(upstream)
  expect(rpc).toHaveBeenCalledWith(conn, 'github.listBindableAccounts', { repo: 'id:one', refreshCapability: true })
  replies['jira.readStatus'] = { connected: true, credentialError: 'private' }
  const partial = await api.integrations(conn, { id })
  expect(partial.jira).toBeUndefined()
  expect(partial.accounts?.items).toHaveLength(1)
})
test('저장 전 GitHub CLI 계정을 다시 검증하고 단일 필드만 변경한다', async () => {
  expect((await api.changeBinding(conn, binding)).ghAccount).toEqual(gh)
  expect(rpc).toHaveBeenCalledWith(conn, 'github.validateAccountBinding', { repo: 'id:one', ...gh })
  expect(rpc).toHaveBeenLastCalledWith(conn, 'repo.update', { repo: 'id:one', updates: { ghAccount: gh } })
  replies['repo.list'] = { repos: [{ ...row, ghAccount: gh }] }
  replies['repo.update'] = { repo: row }
  await api.changeBinding(conn, { ...binding, previous: gh, value: null })
  expect(rpc).toHaveBeenLastCalledWith(conn, 'repo.update', { repo: 'id:one', updates: { ghAccount: null } })
})
test('환경 변수 로그인, 모호한 계정, 미지원 CLI, 검증 실패, 기존 연결 변경을 거절한다', async () => {
  const a = { ...gh, active: true, source: 'keyring' }
  for (const bad of [
    { capability: 'unknown', accounts: [a] },
    { capability: 'supported', accounts: [a, a] },
    { capability: 'supported', accounts: [{ ...a, source: 'env' }] },
  ]) {
    replies['github.listBindableAccounts'] = bad
    await expect(api.changeBinding(conn, binding)).rejects.toThrow()
  }
  replies['github.listBindableAccounts'] = { capability: 'supported', accounts: [a] }
  replies['github.validateAccountBinding'] = { ok: false, message: 'private' }
  await expect(api.changeBinding(conn, binding)).rejects.toThrow()
  replies['repo.list'] = { repos: [{ ...row, ghAccount: gh }] }
  await expect(api.changeBinding(conn, binding)).rejects.toThrow()
  expect(rpc.mock.calls.some((c) => c[1] === 'repo.update')).toBe(false)
})
test('Jira는 사이트와 프로젝트 ID를 함께 확인하며 다른 사이트와 오래된 응답을 거절한다', async () => {
  expect((await api.changeBinding(conn, jira)).defaultJiraProject).toEqual(project)
  expect(rpc).toHaveBeenCalledWith(conn, 'jira.listProjects', { siteId: 'a', strict: true })
  expect(rpc).toHaveBeenLastCalledWith(conn, 'repo.update', {
    repo: 'id:one',
    updates: { defaultJiraProject: project },
  })
  replies['repo.update'] = { repo: row }
  await expect(api.changeBinding(conn, jira)).rejects.toThrow()
  replies['jira.listProjects'] = [{ ...project, siteId: 'b' }]
  await expect(api.changeBinding(conn, jira)).rejects.toThrow()
  expect(rpc.mock.calls.at(-1)?.[1]).toBe('jira.listProjects')
})
test('기본 워크트리와 업스트림 호스트까지 일치할 때만 포크 동기화를 요청한다', async () => {
  const sync = { id, upstream, confirmed: true } as const
  await expect(api.syncFork(conn, { ...sync, upstream: { ...upstream, host: 'github.com' } })).rejects.toThrow()
  for (const list of [
    { worktrees: [worktree], truncated: true },
    { worktrees: [worktree, worktree] },
    { worktrees: [{ ...worktree, repoId: 'other' }] },
  ]) {
    replies['worktree.list'] = list
    await expect(api.syncFork(conn, sync)).rejects.toThrow()
  }
  expect(rpc.mock.calls.some((c) => c[1] === 'git.forkSync')).toBe(false)
  replies['worktree.list'] = { worktrees: [worktree] }
  expect(await api.syncFork(conn, sync)).toEqual({ status: 'blocked', reason: 'diverged', ahead: 1, behind: 2 })
  expect(rpc).toHaveBeenLastCalledWith(conn, 'git.forkSync', { worktree: 'id:wt1', expectedUpstream: upstream })
})
