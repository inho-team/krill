import { expect, test, vi } from 'vitest'
import { assistantWorktree } from '../src/listing.js'
import { callOrca } from '../src/rpc.js'
vi.mock('../src/rpc.js', () => ({ callOrca: vi.fn() }))

test('creates the assistant repository only once, hides it, and uses only its main worktree', async () => {
  const name = 'krill-assistant-11111111-1111-4111-8111-111111111111'
  const path = '/projects/' + name
  const rpc = vi.mocked(callOrca)
  const repo = { id: 'owned', path }
  const user = { id: 'user', path: '/projects/other' }
  const main = { repoId: repo.id, path, id: 'owned::' + path, branch: 'main', isMainWorktree: true }
  const tree = {
    worktrees: [{ ...main, id: 'other', repoId: 'user' }, { ...main, id: 'branch', isMainWorktree: false }, main],
  }
  rpc
    .mockResolvedValueOnce({ parentPath: '/projects' })
    .mockResolvedValueOnce({ repos: [user] })
    .mockResolvedValueOnce({ repo })
    .mockResolvedValueOnce({ repos: [user, repo] })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce(tree)
    .mockResolvedValueOnce({ parentPath: '/projects' })
    .mockResolvedValueOnce({ repos: [user, { ...repo, hiddenAt: 1 }] })
    .mockResolvedValueOnce(tree)
  for (let i = 0; i < 2; i++) expect(await assistantWorktree({}, name)).toBe(main.id)
  expect(rpc.mock.calls.filter((c) => c[1] === 'repo.create').map((c) => c[2])).toEqual([
    { name, parentPath: '/projects', kind: 'git' },
  ])
  expect(rpc.mock.calls.filter((c) => c[1] === 'repo.setHidden').map((c) => c[2])).toEqual([
    { repo: 'id:owned', hidden: true },
  ])
  await expect(assistantWorktree({}, '../other')).rejects.toThrow('assistant')
})
