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
