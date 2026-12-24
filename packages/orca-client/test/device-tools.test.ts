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

test('서비스별 오류를 분리하고 계정과 URL의 민감한 정보를 보내지 않는다', async () => {
  responses.push(
    {
      connected: true,
      viewer: { email: 'private' },
      workspaces: [{ id: 'a', organizationName: 'Demo', email: 'private' }],
    },
    { connected: true, sites: [{ id: 's', siteUrl: 'https://jira.example.org/private', email: 'private' }] },
    null,
  )
  const data = await tools.get(conn, 'integrations')
  expect(data.items).toMatchObject([
    { state: 'configured', choices: [{ name: 'Demo' }] },
    { choices: [{ name: 'jira.example.org' }] },
    { state: 'unavailable' },
  ])
  expect(JSON.stringify(data)).not.toContain('private')
  responses.push({ connected: true, workspaces: [] })
  await expect(tools.change(conn, { kind: 'selectService', id: 'unknown', service: 'linear' })).rejects.toThrow()
  expect(rpc).toHaveBeenCalledTimes(4)
})
test('권한과 에뮬레이터 검사에서 로컬 경로와 기기 식별자를 생략한다', async () => {
  responses.push(
    { sessionLocked: true, helperAppPath: 'private', permissions: [{ id: 'accessibility', status: 'not-granted' }] },
    {
      platform: 'darwin',
      devices: [{ udid: 'private', name: 'Phone', runtime: 'iOS', isAvailable: true }],
      simctl: { ok: true },
      serveSim: { ok: true },
      android: { sdkFound: true, sdkPath: 'private' },
    },
  )
  const a = await tools.get(conn, 'permissions')
  expect(a.items).toMatchObject([{ state: 'locked' }])
  const b = await tools.get(conn, 'emulator')
  expect(b.items).toHaveLength(4)
  expect(JSON.stringify([a, b])).not.toContain('private')
})
test('공유 링크를 새로 확인하고 선택한 봇만 중지한다', async () => {
  const result = { status: 'ok', value: [{ id: 'link', name: 'Review', createdAt: 'date', url: 'private' }] }
  responses.push(result, result, { status: 'ok', value: true }, { status: 'ok', value: [] })
  expect(JSON.stringify(await tools.get(conn, 'links'))).not.toContain('private')
  const after = await tools.change(conn, { kind: 'stopLink', id: 'link', createdAt: 'date' })
  expect(rpc.mock.calls[2]?.slice(1, 3)).toEqual(['bots.share.stop', { shareId: 'link' }])
  expect(after.items).toHaveLength(0)
})
