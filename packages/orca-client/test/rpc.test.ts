import { launchTerminalAgent } from '../src/launch-preferences.js'
import { expect, test, vi } from 'vitest'
import { orca } from '../src/orca-runtime.js'
import { callOrcaRaw, setOrcaClientHome } from '../src/rpc.js'

test('요청 ID가 있을 때만 봉투에 넣는다', async () => {
  setOrcaClientHome('/tmp/krill-rpc-test')
  vi.spyOn(orca, 'configureRemoteRuntimeE2EEV2HostLatch').mockReturnValue(undefined)
  const send = vi.spyOn(orca, 'sendRemoteRuntimeRequestOnSocket').mockResolvedValue({ id: 'x', ok: true, result: 1 })
  await callOrcaRaw({}, 'agent.send', {}, { requestId: 'req-1' })
  await callOrcaRaw({}, 'agent.list', {})
  expect(send.mock.calls.map((c) => c[4])).toEqual([{ orchestrationRequestId: 'req-1' }, undefined])
})

test('터미널 실행 요청은 기존 워크트리와 실행 위치를 지정하고 채팅 응답을 거절한다', async () => {
  setOrcaClientHome('/tmp/krill-rpc-test')
  vi.spyOn(orca, 'configureRemoteRuntimeE2EEV2HostLatch').mockReturnValue(undefined)
  const send = vi.spyOn(orca, 'sendRemoteRuntimeRequestOnSocket').mockClear()
  send.mockResolvedValueOnce({
    id: '1',
    ok: true,
    result: { outcome: { kind: 'terminal', handle: 'term1' }, warning: 'note' },
  })
  await expect(launchTerminalAgent({}, 'wt1', 'opencode')).resolves.toEqual({ handle: 'term1', warning: 'note' })
  expect(send.mock.calls[0]?.slice(1, 3)).toEqual([
    'agent.launch',
    { agent: 'opencode', surface: 'terminal', target: { kind: 'existing', worktree: 'id:wt1' } },
  ])
  expect(send.mock.calls[0]?.[7]).toContain('agent.launch.v2')
  send.mockResolvedValueOnce({ id: '2', ok: true, result: { outcome: { kind: 'structured', handle: 'session' } } })
  await expect(launchTerminalAgent({}, 'wt1', 'codex')).rejects.toThrow()
  await expect(launchTerminalAgent({}, 'wt1', 'unknown-agent')).rejects.toThrow()
  expect(send).toHaveBeenCalledTimes(2)
})
