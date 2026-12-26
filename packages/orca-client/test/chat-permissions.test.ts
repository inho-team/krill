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
test('applies the supported scope per chat and does not expose the real launch arguments', async () => {
  call.mockResolvedValueOnce(modern).mockResolvedValueOnce(launch)
  const result = await chatPermissions({})
  if (result.kind !== 'agents') throw new Error('missing')
  expect(result.rows.find((r) => r.agent === 'codex')).toMatchObject({ choice: 'ask', fellBackFrom: 'accept-edits' })
  expect(result.rows.find((r) => r.agent === 'claude')).toMatchObject({ choice: 'own', fellBackFrom: null })
  expect(result.rows).toHaveLength(23)
  expect(JSON.stringify(result)).not.toContain('private')
})
test('does not write the shared permission on a newer device or on an older device whose value changed', async () => {
  call.mockResolvedValueOnce(modern).mockResolvedValueOnce(launch)
  await expect(changeChatPermission({}, edit)).rejects.toThrow()
  call.mockResolvedValueOnce({}).mockResolvedValueOnce(legacy)
  await expect(changeChatPermission({}, { ...edit, before: 'auto' })).rejects.toThrow()
  call.mockResolvedValueOnce(modern).mockResolvedValueOnce({ settings: {} })
  expect(await chatPermissions({})).toEqual({ kind: 'unavailable' })
  expect(call.mock.calls.map((c) => c[1])).not.toContain('settings.update')
})
test('on an older version writes only the shared permission and checks the value the device returns after saving', async () => {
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
