import { expect, test, vi } from 'vitest'

const calls: { method: string; params: Record<string, unknown> }[] = []
let reply: unknown
vi.mock('../src/rpc.js', async (orig) => ({
  ...(await orig<typeof import('../src/rpc.js')>()),
  ensureClientHome: () => {},
  callOrcaRaw: async (_conn: unknown, method: string, params: Record<string, unknown>) => {
    calls.push({ method, params })
    return { id: 'x', ok: true, result: reply }
  },
}))
const { rememberCodexPicks } = await import('../src/agent-session.js')

test('일반 Codex 대화의 모델과 강도를 세션에 묶어 한 번에 저장한다', async () => {
  reply = { ok: true }
  await rememberCodexPicks({}, 's1', 'm', 'high')
  expect(calls).toEqual([
    {
      method: 'settings.mutateNativeChatSessionOptions',
      params: {
        type: 'apply-picks',
        agent: 'codex',
        sessionId: 's1',
        picks: [
          { optionId: 'model', modelId: 'm', value: 'm' },
          { optionId: 'effort', modelId: 'm', value: 'high' },
        ],
      },
    },
  ])
  reply = { ok: false }
  await expect(rememberCodexPicks({}, 's1', 'm')).rejects.toThrow()
})
