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

test('saves the model and effort of an ordinary Codex conversation to the session in one call', async () => {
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
