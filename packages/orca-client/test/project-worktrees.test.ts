import { expect, test, vi } from 'vitest'
import { orcaProjectPreferences } from '../src/project-preferences.js'
import { callOrca, type OrcaConnection } from '../src/rpc.js'
vi.mock('../src/rpc.js', () => ({ callOrca: vi.fn() }))
const conn = {} as OrcaConnection
const rpc = vi.mocked(callOrca)
const repo = { id: 'p', displayName: 'test', badgeColor: '#123456' }
test('사전이나 링크가 다른 화면에서 바뀌면 저장하지 않는다', async () => {
  rpc.mockClear()
  const repos = [{ ...repo, dictationTerms: [{ term: 'Other' }], symlinkPaths: ['local'] }]
  rpc.mockResolvedValueOnce({ repos }).mockResolvedValueOnce({ repos })
  await expect(
    orcaProjectPreferences.change(conn, {
      id: 'p',
      previousTerms: [],
      updates: { dictationTerms: [{ term: 'Test' }] },
    }),
  ).rejects.toThrow(/사전/)
  await expect(
    orcaProjectPreferences.change(conn, { id: 'p', previousLinks: [], updates: { symlinkPaths: ['config'] } }),
  ).rejects.toThrow(/경로/)
  expect(rpc.mock.calls.map((c) => c[1])).toEqual(['repo.list', 'repo.list'])
})
test('기기의 브랜치 목록을 확인하고 변경한 필드만 보낸다', async () => {
  rpc.mockClear()
  const updates = { worktreeBaseRef: 'origin/release' }
  rpc
    .mockResolvedValueOnce({ repos: [repo] })
    .mockResolvedValueOnce({ refs: ['refs/remotes/origin/release'] })
    .mockResolvedValueOnce({ repo: { ...repo, ...updates } })
  await orcaProjectPreferences.change(conn, { id: 'p', updates })
  expect(rpc.mock.calls[2]?.slice(1, 3)).toEqual(['repo.update', { repo: 'id:p', updates }])
})
test('프로젝트별 경로가 사라진 응답을 기기 설정 사용으로 해석한다', async () => {
  rpc.mockClear()
  rpc.mockResolvedValueOnce({ repos: [{ ...repo, worktreeBasePath: 'old' }] }).mockResolvedValueOnce({ repo })
  const saved = await orcaProjectPreferences.change(conn, { id: 'p', updates: { worktreeBasePath: '' } })
  expect(saved.values.worktreeBasePath).toBe('')
})
test('프로젝트 그룹의 상위 경로와 순서를 보존하고 순환을 끊는다', async () => {
  rpc.mockReset()
  rpc.mockResolvedValueOnce({ repos: [{ ...repo, projectGroupId: 'b', projectGroupOrder: 4 }] }).mockResolvedValueOnce({
    groups: [
      { id: 'a', name: 'Studio', parentGroupId: 'b' },
      { id: 'b', name: 'Apps', parentGroupId: 'a' },
    ],
  })
  expect(await orcaProjectPreferences.list(conn)).toMatchObject([
    { groupName: 'Studio / Apps', groupId: 'b', order: 4 },
  ])
  expect(rpc.mock.calls.map((c) => c[1])).toEqual(['repo.list', 'projectGroup.list'])
})
test('일반 폴더의 아이콘을 저장하고 기기가 초기화를 무시하면 알린다', async () => {
  rpc.mockReset()
  const folder = { ...repo, kind: 'folder' }
  const repoIcon = { type: 'letters', text: '피터' } as const
  rpc.mockResolvedValueOnce({ repos: [folder] }).mockResolvedValueOnce({ repo: { ...folder, repoIcon } })
  const saved = await orcaProjectPreferences.change(conn, { id: 'p', updates: { repoIcon } })
  expect(saved.values.repoIcon).toEqual(repoIcon)
  expect(rpc.mock.calls[1]?.[2]).toEqual({ repo: 'id:p', updates: { repoIcon } })
  rpc.mockResolvedValueOnce({ repos: [{ ...folder, repoIcon }] }).mockResolvedValueOnce({
    repo: { ...folder, repoIcon: { type: 'image', source: 'github', src: 'https://github.com/example.png' } },
  })
  await expect(orcaProjectPreferences.change(conn, { id: 'p', updates: { repoIcon: null } })).rejects.toThrow(/초기화/)
})
