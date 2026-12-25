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

test('orca가 병합됐고 지워도 된다고 본 것만 고르고, 읽기만 하는 미리보기로 묻는다', async () => {
  reply = {
    evaluatedAt: 1,
    rows: [
      row('done', { action: 'delete', reason: 'merged' }, { prNumber: 7, sizeBytes: 9 }),
      row('busy', { action: 'keep', cause: 'agent-running', reason: 'merged' }),
      // 프로젝트별 규칙이 있는 저장소는 다른 까닭으로도 답한다.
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
