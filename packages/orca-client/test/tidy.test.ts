import { expect, test, vi } from 'vitest'

const calls: { method: string; params: unknown }[] = []
let reply: unknown
vi.mock('../src/rpc.js', async (orig) => ({
  ...(await orig<typeof import('../src/rpc.js')>()),
  callOrca: async (_conn: unknown, method: string, params: unknown, schema: unknown) => {
    calls.push({ method, params })
    const { expectShape } = await import('../src/expect-shape.js')
    return expectShape(method, reply, schema as never)
  },
}))
const { mergedWorktrees } = await import('../src/tidy.js')

const row = (id: string, evaluation: object, over = {}) => ({
  worktreeId: id,
  repoId: 'r',
  repoName: 'app',
  displayName: id,
  branch: `refs/heads/${id}`,
  path: '/x',
  evaluation,
  ...over,
})

test('picks only those orca saw as merged and safe to delete, and asks with a read-only preview', async () => {
  reply = {
    evaluatedAt: 1,
    rows: [
      row('done', { action: 'delete', reason: 'merged' }, { prNumber: 7, sizeBytes: 9 }),
      row('busy', { action: 'keep', cause: 'agent-running', reason: 'merged' }),
      // Repositories with per-project rules also answer with other reasons.
      row('old', { action: 'delete', reason: 'inactive' }),
    ],
  }
  expect(await mergedWorktrees({})).toEqual([
    { worktreeId: 'done', repo: 'app', name: 'done', branch: 'done', pr: 7, bytes: 9 },
  ])
  expect(calls.map((c) => c.method)).toEqual(['workspaceCleanup.preview'])
  reply = { rows: [row('x', { action: 'vanish' })] }
  await expect(mergedWorktrees({})).rejects.toThrow('workspaceCleanup.preview')
})
