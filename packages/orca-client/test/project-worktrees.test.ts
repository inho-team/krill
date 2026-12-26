import { expect, test, vi } from 'vitest'
import { orcaProjectPreferences } from '../src/project-preferences.js'
import { callOrca, type OrcaConnection } from '../src/rpc.js'
vi.mock('../src/rpc.js', () => ({ callOrca: vi.fn() }))
const conn = {} as OrcaConnection
const rpc = vi.mocked(callOrca)
const repo = { id: 'p', displayName: 'test', badgeColor: '#123456' }
test('does not save if the dictionary or links were changed on another screen', async () => {
  rpc.mockClear()
  const repos = [{ ...repo, dictationTerms: [{ term: 'Other' }], symlinkPaths: ['local'] }]
  rpc.mockResolvedValueOnce({ repos }).mockResolvedValueOnce({ repos })
  await expect(
    orcaProjectPreferences.change(conn, {
      id: 'p',
      previousTerms: [],
      updates: { dictationTerms: [{ term: 'Test' }] },
    }),
  ).rejects.toThrow(/dictionary/)
  await expect(
    orcaProjectPreferences.change(conn, { id: 'p', previousLinks: [], updates: { symlinkPaths: ['config'] } }),
  ).rejects.toThrow(/paths/)
  expect(rpc.mock.calls.map((c) => c[1])).toEqual(['repo.list', 'repo.list'])
})
test("checks the device's branch list and sends only the changed fields", async () => {
  rpc.mockClear()
  const updates = { worktreeBaseRef: 'origin/release' }
  rpc
    .mockResolvedValueOnce({ repos: [repo] })
    .mockResolvedValueOnce({ refs: ['refs/remotes/origin/release'] })
    .mockResolvedValueOnce({ repo: { ...repo, ...updates } })
  await orcaProjectPreferences.change(conn, { id: 'p', updates })
  expect(rpc.mock.calls[2]?.slice(1, 3)).toEqual(['repo.update', { repo: 'id:p', updates }])
})
test('reads a response without the per-project path as using the device setting', async () => {
  rpc.mockClear()
  rpc.mockResolvedValueOnce({ repos: [{ ...repo, worktreeBasePath: 'old' }] }).mockResolvedValueOnce({ repo })
  const saved = await orcaProjectPreferences.change(conn, { id: 'p', updates: { worktreeBasePath: '' } })
  expect(saved.values.worktreeBasePath).toBe('')
})
test('preserves the parent path and order of project groups and breaks cycles', async () => {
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
test('saves the icon of a plain folder, and reports if the device ignored the reset', async () => {
  rpc.mockReset()
  const folder = { ...repo, kind: 'folder' }
  const repoIcon = { type: 'letters', text: 'PT' } as const
  rpc.mockResolvedValueOnce({ repos: [folder] }).mockResolvedValueOnce({ repo: { ...folder, repoIcon } })
  const saved = await orcaProjectPreferences.change(conn, { id: 'p', updates: { repoIcon } })
  expect(saved.values.repoIcon).toEqual(repoIcon)
  expect(rpc.mock.calls[1]?.[2]).toEqual({ repo: 'id:p', updates: { repoIcon } })
  rpc.mockResolvedValueOnce({ repos: [{ ...folder, repoIcon }] }).mockResolvedValueOnce({
    repo: { ...folder, repoIcon: { type: 'image', source: 'github', src: 'https://github.com/example.png' } },
  })
  await expect(orcaProjectPreferences.change(conn, { id: 'p', updates: { repoIcon: null } })).rejects.toThrow(/reset/)
})
