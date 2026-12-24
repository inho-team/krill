import { expect, test, vi, beforeEach } from 'vitest'
import { callOrca, type OrcaConnection } from '../src/rpc.js'
import { orcaDeviceTools as tools } from '../src/device-tools.js'
vi.mock('../src/rpc.js', () => ({ callOrca: vi.fn() }))
const conn = {} as OrcaConnection
const responses: unknown[] = []
const rpc = vi.mocked(callOrca)
beforeEach(() => {
  responses.length = 0
  rpc.mockReset().mockImplementation(async (_conn, _method, _args, schema) => schema.parse(responses.shift()))
})
test('계정과 프로필에서 식별 정보와 세션 저장소를 제외한다', async () => {
  responses.push({
    state: 'signed-in',
    userId: 'secret',
    email: 'private',
    storage: { kind: 'os-keychain', key: 'hidden' },
    organizations: [{ orgId: 'a', name: 'A' }],
  })
  expect(await tools.get(conn, 'account')).toEqual({
    page: 'account',
    state: 'signed-in',
    storage: 'os-keychain',
    current: null,
    items: [{ id: 'a', name: 'A' }],
  })
  for (const profile of [{ scope: 'default' }, { scope: 'imported' }, { scope: 'isolated', owner: { id: 'secret' } }]) {
    responses.push({ profiles: [{ ...profile, id: 'x', label: 'X', partition: 'private' }] })
    await expect(tools.change(conn, { kind: 'remove', id: 'x', label: 'X' })).rejects.toThrow()
  }
  expect(rpc.mock.calls.map((c) => c[1])).toEqual(['orcaAccount.status', ...Array(3).fill('browser.profileList')])
})
test('승인 대기 중인 플러그인과 허용하지 않은 에이전트를 변경하지 않는다', async () => {
  responses.push([
    { pluginKey: 'p', version: '1', publisher: 'test', name: 'P', needsReconsent: true, status: 'disabled' },
  ])
  await expect(tools.change(conn, { kind: 'plugin', id: 'p', version: '1', enabled: true })).rejects.toThrow()
  const mcp = {
    servers: [
      {
        id: 'm',
        name: 'M',
        transport: 'command',
        agentsOff: ['grok', 'codex'],
        sharedProcess: false,
        detail: 'secret',
      },
    ],
    agentFiles: { grok: false },
  }
  responses.push(mcp, mcp, {}, mcp)
  await expect(tools.change(conn, { kind: 'agent', id: 'm', agent: 'grok', enabled: true })).rejects.toThrow()
  const res = await tools.change(conn, { kind: 'agent', id: 'm', agent: 'codex', enabled: true })
  expect(JSON.stringify(res)).not.toContain('secret')
  expect(rpc.mock.calls[3]?.slice(1, 3)).toEqual([
    'mcpServers.setAgentEnabled',
    { id: 'm', agent: 'codex', enabled: true },
  ])
})
test('자동화는 수정 시각을 확인하고 실행 기기 조건을 지정해 활성 상태만 바꾼다', async () => {
  const selector = { kind: 'ssh', targetId: 't', targetGeneration: 3 }
  const list = {
    automations: [
      {
        id: 'a',
        name: 'A',
        enabled: true,
        updatedAt: 2,
        nextRunAt: 3,
        timezone: 'UTC',
        agentId: 'codex',
        prompt: 'secret',
      },
    ],
    items: [{ automationId: 'a', selector }],
  }
  responses.push(list, list, {}, list)
  await expect(tools.change(conn, { kind: 'schedule', id: 'a', updatedAt: 1, enabled: false })).rejects.toThrow()
  const res = await tools.change(conn, { kind: 'schedule', id: 'a', updatedAt: 2, enabled: false })
  expect(JSON.stringify(res)).not.toContain('secret')
  expect(rpc.mock.calls[2]?.slice(1, 3)).toEqual([
    'automation.update',
    { id: 'a', updates: { enabled: false }, expectedOwner: { selector } },
  ])
})
test('SSH 대상이 바뀌면 연결하지 않고 새로 조회하도록 한다', async () => {
  responses.push({ targets: [{ id: 'h', label: 'H', connected: false, generation: 2 }] })
  await expect(tools.change(conn, { kind: 'connect', id: 'h', generation: 1 })).rejects.toThrow()
  expect(rpc).toHaveBeenCalledTimes(1)
})
