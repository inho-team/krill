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

test('MCP 기본값을 변경해도 기존 프로젝트, 숨긴 프로젝트, 폴더의 선택을 유지한다', async () => {
  const base = { later: true, on: [], off: ['old'] }
  const list = {
    servers: [
      { id: 'server', name: 'Tools', transport: 'command', agentsOff: [], sharedProcess: false, workspaces: base },
    ],
    agentFiles: {},
    projectBoundBotHomeKeys: ['folder:managed'],
  }
  const repos = {
    repos: [
      { id: 'a', displayName: 'A' },
      { id: 'hidden', displayName: 'Hidden', hiddenAt: 1 },
      { id: 'ssh', displayName: 'SSH', connectionId: 'other' },
    ],
  }
  const folders = {
    folderWorkspaces: [
      { id: 'b', name: 'B' },
      { id: 'managed', name: 'Managed' },
    ],
  }
  const workspaces = { later: false, on: ['a', 'hidden', 'folder:b', 'folder:managed'], off: [] }
  responses.push(list, repos, folders, {}, { ...list, servers: [{ ...list.servers[0], workspaces }] }, repos, folders)
  const result = await tools.change(conn, { kind: 'workspace', id: 'server', target: null, enabled: false })
  expect(rpc.mock.calls[3]?.slice(1, 3)).toEqual(['mcpServers.setWorkspaces', { id: 'server', base, workspaces }])
  expect(result.items[0]).toMatchObject({
    scope: {
      later: false,
      projects: [
        { name: 'A', enabled: true },
        { name: 'B', enabled: true },
      ],
    },
  })
  for (const target of ['hidden', 'ssh', 'folder:managed', 'unknown']) {
    responses.push(list, repos, folders)
    await expect(tools.change(conn, { kind: 'workspace', id: 'server', target, enabled: false })).rejects.toThrow()
  }
  expect(rpc.mock.calls.filter((c) => c[1] === 'mcpServers.setWorkspaces')).toHaveLength(1)
})
test('MCP 프로젝트 하나만 끄고 기존 예외를 유지하며 폴더 목록이 없으면 저장을 중단한다', async () => {
  const base = { later: true, on: [], off: ['other'] }
  const list = {
    servers: [
      { id: 'server', name: 'Tools', transport: 'http', agentsOff: [], sharedProcess: false, workspaces: base },
    ],
    agentFiles: {},
  }
  const repos = { repos: [{ id: 'a', displayName: 'A' }] }
  const edit = { kind: 'workspace', id: 'server', target: 'a', enabled: false } as const
  responses.push(list, repos, null)
  await expect(tools.change(conn, edit)).rejects.toThrow()
  responses.push(list, repos, { folderWorkspaces: [] }, {}, { servers: [], agentFiles: {} })
  await tools.change(conn, edit)
  expect(rpc.mock.calls[6]?.[2]).toEqual({
    id: 'server',
    base,
    workspaces: { later: true, on: [], off: ['other', 'a'] },
  })
})

const accounts = {
  claude: { accounts: [] },
  codex: {
    activeAccountId: 'account1',
    accounts: [
      { id: 'account1', email: 'private@example.org', displayName: 'Studio', home: 'private' },
      { id: 'account2', managedHomeRuntime: 'wsl' },
      { id: 'account3', displayName: 'private@example.org' },
    ],
  },
  devin: { accounts: [{ id: 'account4', label: 'Review' }] },
}
const providerSettings = {
  hostSettingWrites: ['providerAccountOrder', 'pausedAccounts'],
  providerAccountOrder: { codex: ['account1', 'account2', 'account3'] },
  pausedAccounts: { devin: ['another'] },
}
test('계정 이메일과 ID를 내보내지 않고 WSL의 순서를 유지한다', async () => {
  const state = { settings: providerSettings }
  responses.push(accounts, state)
  const data = await tools.get(conn, 'providers')
  if (data.page !== 'providers') throw new Error()
  expect(data.items).toHaveLength(3)
  expect(JSON.stringify(data)).not.toMatch(/private|account[1-4]/)
  expect(data.items[0]).toMatchObject({ active: true, up: false, down: true })
  const { id, version } = data.items[0]!
  const order = ['account3', 'account2', 'account1']
  responses.push(accounts, state, state, accounts, {
    settings: { ...providerSettings, providerAccountOrder: { codex: order } },
  })
  const after = await tools.change(conn, { kind: 'moveProvider', id, version, direction: 'down' })
  expect(rpc.mock.calls[4]?.slice(1, 3)).toEqual(['settings.update', { providerAccountOrder: { codex: order } }])
  expect(after.items[1]?.name).toBe('Studio')
})
test('선택한 공급자의 자동 전환만 수정하고 오래된 요청과 지원하지 않는 기기를 거부한다', async () => {
  const state = { settings: providerSettings }
  responses.push(accounts, state)
  const data = await tools.get(conn, 'providers')
  if (data.page !== 'providers') throw new Error()
  const { id, version } = data.items[2]!
  const edit = { kind: 'pauseProvider', id, version, paused: true } as const
  const pausedAccounts = { devin: ['another', 'account4'] }
  const updated = { settings: { ...providerSettings, pausedAccounts } }
  responses.push(accounts, state, state, accounts, updated)
  await tools.change(conn, edit)
  expect(rpc.mock.calls[4]?.slice(1, 3)).toEqual(['settings.update', { pausedAccounts }])
  responses.push(accounts, updated, accounts, { settings: { ...providerSettings, hostSettingWrites: [] } })
  await expect(tools.change(conn, edit)).rejects.toThrow()
  await expect(tools.change(conn, edit)).rejects.toThrow()
  expect(rpc.mock.calls.filter((c) => c[1] === 'settings.update')).toHaveLength(1)
})

test('작업 저장소는 프로젝트별로 묶고 원격 위치 선택과 향후 추가 자동 포함을 구분한다', async () => {
  const auto = { settings: { defaultRepoSelection: null } }
  const fixed = { settings: { defaultRepoSelection: ['remote'] } }
  const upstream = { owner: 'private', repo: 'private' }
  const rows = {
    repos: [
      { id: 'remote', displayName: 'Demo', executionHostId: 'ssh:private', upstream },
      { id: 'local', displayName: 'Demo', path: 'private', upstream },
      { id: 'no', displayName: 'No', gitRemoteIdentity: null },
      { id: 'hidden', displayName: 'Hidden', hiddenAt: 1234 },
      { id: 'folder', displayName: 'Folder', kind: 'folder' },
      { id: 'pending', displayName: 'Pending' },
    ],
  }
  responses.push(auto, rows)
  const scope = await tools.get(conn, 'taskRepos')
  if (scope.page !== 'taskRepos') throw new Error()
  expect(scope.selected).toEqual(['local', 'pending'])
  expect(scope.items[0]?.sources.map((s) => s.remote)).toEqual([false, true])
  expect(JSON.stringify(scope)).not.toContain('private')
  const edit = { kind: 'taskSelection', page: 'taskRepos', revision: scope.revision } as const
  for (const selection of [['remote', 'local'], ['hidden'], ['no'], ['folder']]) {
    responses.push(auto, rows)
    await expect(tools.change(conn, { ...edit, selection })).rejects.toThrow()
  }
  for (const selection of [[], ['local', 'local']])
    await expect(tools.change(conn, { ...edit, selection })).rejects.toThrow()
  responses.push(fixed, rows)
  await expect(tools.change(conn, { ...edit, selection: ['pending'] })).rejects.toThrow()
  expect(rpc.mock.calls.some((c) => c[1] === 'settings.update')).toBe(false)
  responses.push(auto, rows, fixed, fixed, rows)
  const saved = await tools.change(conn, { ...edit, selection: ['remote'] })
  if (saved.page !== 'taskRepos') throw new Error()
  expect(saved).toMatchObject({ all: false, selected: ['remote'] })
  responses.push(fixed, rows, auto, auto, rows)
  const next = await tools.change(conn, { ...edit, revision: saved.revision, selection: null })
  expect(next).toMatchObject({ all: true, selected: ['local', 'pending'] })
  expect(rpc.mock.calls.filter((c) => c[1] === 'settings.update').map((c) => c[2])).toEqual([
    fixed.settings,
    auto.settings,
  ])
})

test('Linear 팀은 현재 워크스페이스에서만 조회하고 연결 실패와 사라진 팀을 구분한다', async () => {
  const initial = { settings: { defaultLinearTeamSelection: ['old', 'one'] } }
  const status = { connected: true, selectedWorkspaceId: 'chosen', activeWorkspaceId: 'other' }
  const teams = [
    { id: 'one', key: 'ONE', name: 'A', workspaceName: 'Example', url: 'private' },
    { id: 'two', key: 'TWO', name: 'B' },
  ]
  responses.push({ settings: {} }, initial, { connected: false }, initial, status, teams)
  expect(await tools.get(conn, 'taskTeams')).toMatchObject({ state: 'unsupported' })
  expect(await tools.get(conn, 'taskTeams')).toMatchObject({ state: 'disconnected' })
  const scope = await tools.get(conn, 'taskTeams')
  if (scope.page !== 'taskTeams') throw new Error()
  expect(scope).toMatchObject({ selected: ['one'], missing: 1, all: false })
  expect(JSON.stringify(scope)).not.toContain('private')
  expect(rpc.mock.calls.at(-1)?.[2]).toEqual({ workspaceId: 'chosen' })
  const edit = { kind: 'taskSelection', page: 'taskTeams', revision: scope.revision, selection: ['two'] } as const
  responses.push(initial, { ...status, selectedWorkspaceId: 'changed' }, teams)
  await expect(tools.change(conn, { ...edit, selection: ['two'] })).rejects.toThrow()
  const updated = { settings: { defaultLinearTeamSelection: ['two'] } }
  responses.push(initial, status, teams, updated, updated, status, teams)
  expect(await tools.change(conn, { ...edit, selection: ['two'] })).toMatchObject({ selected: ['two'], missing: 0 })
  expect(rpc.mock.calls.filter((c) => c[1] === 'settings.update').map((c) => c[2])).toEqual([updated.settings])
})

const sshRef = { id: 'dev', generation: 5 }
const sshTarget = {
  host: 'dev.example.test',
  username: 'dev',
  port: 22,
  label: 'Dev',
  allowRemoteCliControl: false,
  identityAgent: '/tmp/agent',
  identitiesOnly: true,
  relayGracePeriodSeconds: 120,
  remoteRuntime: 'pinned-node' as const,
}
const sshRow = {
  ...sshRef,
  ...sshTarget,
  connected: false,
  proxyCommand: 'private proxy command',
  password: 'not for clients',
  source: 'ssh-config',
}
const sshList = { targets: [sshRow] }
async function inspect() {
  responses.push({ targets: [sshRow, { id: 'other', host: 'hidden.example.test' }] }, sshList)
  const page = await tools.change(conn, { kind: 'sshInspect', ...sshRef })
  if (page.page !== 'ssh' || !page.detail) throw new Error('missing detail')
  expect(page.detail).toMatchObject({ ...sshRef, target: sshTarget, hasProxy: true, imported: true })
  expect(JSON.stringify(page)).not.toMatch(/private proxy|password|hidden.example/)
  return page.detail.revision
}
test('SSH 목록에서는 주소를 숨기고 선택한 호스트 편집 시에만 기존 설정을 보존한다', async () => {
  responses.push(sshList)
  expect(await tools.get(conn, 'ssh')).toEqual({ page: 'ssh', items: [{ ...sshRef, name: 'Dev', connected: false }] })
  const revision = await inspect()
  for (const clearProxy of [false, true]) {
    responses.push(sshList, { target: sshRow }, sshList)
    const target = { ...sshTarget, label: 'Changed' }
    await tools.change(conn, { kind: 'sshUpdate', ...sshRef, revision, target, clearProxy })
    expect(rpc.mock.calls.at(-2)?.slice(1, 3)).toEqual([
      'ssh.updateTarget',
      { targetId: 'dev', target: clearProxy ? target : { ...target, proxyCommand: sshRow.proxyCommand } },
    ])
  }
})
test('변경되거나 관리되는 SSH 호스트와 연결 중인 호스트는 삭제하지 않는다', async () => {
  const revision = await inspect()
  for (const overrides of [
    { port: 23 },
    { generation: 6 },
    { managedServer: true },
    { connected: true },
    { connectionStatus: 'reconnecting' },
    { proxyCommand: 'another' },
  ]) {
    responses.push({ targets: [{ ...sshRow, ...overrides }] })
    await expect(tools.change(conn, { kind: 'sshRemove', ...sshRef, revision })).rejects.toThrow()
  }
  expect(rpc.mock.calls.some((c) => c[1] === 'ssh.removeTarget')).toBe(false)
  responses.push(sshList, { removed: true }, { targets: [] })
  expect(await tools.change(conn, { kind: 'sshRemove', ...sshRef, revision })).toEqual({ page: 'ssh', items: [] })
  expect(rpc.mock.calls.at(-2)?.slice(1, 3)).toEqual(['ssh.removeTarget', { targetId: 'dev' }])
})
test('SSH 등록은 자동 연결하지 않고 진단에는 공개 상태만 담는다', async () => {
  responses.push({ target: sshRow }, sshList, sshList, {
    state: { targetId: 'dev', status: 'auth-failed', remotePlatform: 'linux', reconnectAttempt: 3, error: 'private' },
  })
  await tools.change(conn, { kind: 'sshAdd', target: sshTarget })
  expect(rpc.mock.calls[0]?.slice(1, 3)).toEqual(['ssh.addTarget', { target: sshTarget }])
  const page = await tools.change(conn, { kind: 'sshState', id: 'dev' })
  expect(page).toMatchObject({ diagnostics: { id: 'dev', status: 'auth-failed', attempt: 3, platform: 'linux' } })
  expect(JSON.stringify(page)).not.toMatch(/private|example.test/)
  expect(rpc.mock.calls.map((c) => c[1])).toEqual([
    'ssh.addTarget',
    'ssh.listTargetSummaries',
    'ssh.listTargetSummaries',
    'ssh.getState',
  ])
})
