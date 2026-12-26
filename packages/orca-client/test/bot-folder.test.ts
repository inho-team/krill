import { expect, test, vi } from 'vitest'
import { botFolder } from '../src/bot-folder.js'
import { callOrca } from '../src/rpc.js'
vi.mock('../src/rpc.js', () => ({ callOrca: vi.fn() }))

test('adds a bot folder as a hidden project and does not hide it twice', async () => {
  const rpc = vi.mocked(callOrca)
  const path = '/home/me/.pitter/bots/b1'
  const tree = { worktrees: [{ id: 'r::' + path, repoId: 'r', path, branch: '', isMainWorktree: true }] }
  rpc
    .mockResolvedValueOnce({ repo: { id: 'r' } })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce(tree)
    .mockResolvedValueOnce({ repo: { id: 'r', hiddenAt: 1 } })
    .mockResolvedValueOnce(tree)
  for (let i = 0; i < 2; i++) expect(await botFolder({} as never, path, 'Robin')).toBe('r::' + path)
  expect(rpc.mock.calls.map((c) => c[1])).toEqual([
    'repo.add',
    'repo.setHidden',
    'worktree.list',
    'repo.add',
    'worktree.list',
  ])
  expect(rpc.mock.calls[0]?.[2]).toEqual({ path, kind: 'folder', displayName: 'Robin' })
})
