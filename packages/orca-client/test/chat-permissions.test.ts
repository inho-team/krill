import { beforeEach, expect, test, vi } from 'vitest'
import { callOrca } from '../src/rpc.js'
import { chatPermissions, changeChatPermission } from '../src/chat-permissions.js'

vi.mock('../src/rpc.js', () => ({ callOrca: vi.fn() }))
const call = vi.mocked(callOrca)
const modern = { capabilities: ['agent-session.permission-own.v1'] }
const launch = {
  settings: {
    agentPermission: { default: 'accept-edits', overrides: { claude: 'own' }, userArgs: { claude: 'private' } },
  },
}
const legacy = { settings: { nativeChatPermissionMode: 'ask' } }
const edit = { before: 'ask', mode: 'auto', confirmed: true } as const
beforeEach(() => {
  call.mockReset()
})
test('채팅별 지원 범위를 적용하고 실제 실행 인수를 공개하지 않는다', async () => {
  call.mockResolvedValueOnce(modern).mockResolvedValueOnce(launch)
  const result = await chatPermissions({})
  if (result.kind !== 'agents') throw new Error('missing')
  expect(result.rows.find((r) => r.agent === 'codex')).toMatchObject({ choice: 'ask', fellBackFrom: 'accept-edits' })
  expect(result.rows.find((r) => r.agent === 'claude')).toMatchObject({ choice: 'own', fellBackFrom: null })
  expect(result.rows).toHaveLength(23)
  expect(JSON.stringify(result)).not.toContain('private')
})
test('최신 기기와 값이 바뀐 이전 기기에는 공통 권한을 쓰지 않는다', async () => {
  call.mockResolvedValueOnce(modern).mockResolvedValueOnce(launch)
  await expect(changeChatPermission({}, edit)).rejects.toThrow()
  call.mockResolvedValueOnce({}).mockResolvedValueOnce(legacy)
  await expect(changeChatPermission({}, { ...edit, before: 'auto' })).rejects.toThrow()
  call.mockResolvedValueOnce(modern).mockResolvedValueOnce({ settings: {} })
  expect(await chatPermissions({})).toEqual({ kind: 'unavailable' })
  expect(call.mock.calls.map((c) => c[1])).not.toContain('settings.update')
})
test('구버전에서는 공통 권한만 쓰고 저장 후 기기가 돌려준 값을 확인한다', async () => {
  for (const mode of ['auto', 'ask']) {
    call
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce(legacy)
      .mockResolvedValueOnce(legacy)
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ settings: { nativeChatPermissionMode: mode } })
    const result = changeChatPermission({}, edit)
    if (mode === 'auto') await expect(result).resolves.toEqual({ kind: 'legacy', mode })
    else await expect(result).rejects.toThrow()
    expect(call.mock.calls.at(-3)?.slice(1, 3)).toEqual(['settings.update', { nativeChatPermissionMode: 'auto' }])
  }
})
