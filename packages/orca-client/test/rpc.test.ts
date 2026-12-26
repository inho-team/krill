import { startTerminalAgent } from '../src/launch-preferences.js'
import { expect, test, vi } from 'vitest'
import { orca } from '../src/orca-runtime.js'
import { callOrcaRaw, setOrcaClientHome } from '../src/rpc.js'

test('puts the request ID in the envelope only when there is one', async () => {
  setOrcaClientHome('/tmp/krill-rpc-test')
  vi.spyOn(orca, 'configureRemoteRuntimeE2EEV2HostLatch').mockReturnValue(undefined)
  const send = vi.spyOn(orca, 'sendRemoteRuntimeRequestOnSocket').mockResolvedValue({ id: 'x', ok: true, result: 1 })
  await callOrcaRaw({}, 'agent.send', {}, { requestId: 'req-1' })
  await callOrcaRaw({}, 'agent.list', {})
  expect(send.mock.calls.map((c) => c[4])).toEqual([{ orchestrationRequestId: 'req-1' }, undefined])
})

test('a terminal launch request specifies an existing worktree and execution location, and refuses a chat response', async () => {
  setOrcaClientHome('/tmp/krill-rpc-test')
  vi.spyOn(orca, 'configureRemoteRuntimeE2EEV2HostLatch').mockReturnValue(undefined)
  const send = vi.spyOn(orca, 'sendRemoteRuntimeRequestOnSocket').mockClear()
  send.mockResolvedValueOnce({
    id: '1',
    ok: true,
    result: { outcome: { kind: 'terminal', handle: 'term1' }, warning: 'note' },
  })
  await expect(startTerminalAgent({}, 'wt1', 'opencode')).resolves.toEqual({ handle: 'term1', warning: 'note' })
  expect(send.mock.calls[0]?.slice(1, 3)).toEqual([
    'agent.launch',
    { agent: 'opencode', surface: 'terminal', target: { kind: 'existing', worktree: 'id:wt1' } },
  ])
  expect(send.mock.calls[0]?.[7]).toContain('agent.launch.v2')
  send.mockResolvedValueOnce({ id: '2', ok: true, result: { outcome: { kind: 'structured', handle: 'session' } } })
  await expect(startTerminalAgent({}, 'wt1', 'codex')).rejects.toThrow()
  await expect(startTerminalAgent({}, 'wt1', 'unknown-agent')).rejects.toThrow()
  expect(send).toHaveBeenCalledTimes(2)
})
