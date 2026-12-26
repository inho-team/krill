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
test('leaves identifying info and the session store out of accounts and profiles', async () => {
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
test('does not change a plugin waiting for approval or an agent that is not allowed', async () => {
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
test('for automations, checks the edit time, sets the run device condition and changes only the enabled state', async () => {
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
test('if the SSH target changed, does not connect and asks for a fresh read', async () => {
  responses.push({ targets: [{ id: 'h', label: 'H', connected: false, generation: 2 }] })
  await expect(tools.change(conn, { kind: 'connect', id: 'h', generation: 1 })).rejects.toThrow()
  expect(rpc).toHaveBeenCalledTimes(1)
})

test('separates errors per service and does not send sensitive info from accounts and URLs', async () => {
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
test('omits local paths and device identifiers from the permission and emulator checks', async () => {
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
test('checks a share link again and stops only the chosen bot', async () => {
  const result = { status: 'ok', value: [{ id: 'link', name: 'Review', createdAt: 'date', url: 'private' }] }
  responses.push(result, result, { status: 'ok', value: true }, { status: 'ok', value: [] })
  expect(JSON.stringify(await tools.get(conn, 'links'))).not.toContain('private')
  const after = await tools.change(conn, { kind: 'stopLink', id: 'link', createdAt: 'date' })
  expect(rpc.mock.calls[2]?.slice(1, 3)).toEqual(['bots.share.stop', { shareId: 'link' }])
  expect(after.items).toHaveLength(0)
})

test('changing the MCP default keeps the choices of existing projects, hidden projects and folders', async () => {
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
test('turns off a single MCP project while keeping existing exceptions, and aborts saving without a folder list', async () => {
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
test('does not export account emails and IDs, and keeps the WSL order', async () => {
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
test("edits only the chosen provider's automatic switching, and rejects stale requests and unsupported devices", async () => {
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

test('groups task repositories by project and distinguishes choosing a remote location from automatically including future additions', async () => {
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

test('queries Linear teams only in the current workspace, and distinguishes a connection failure from a missing team', async () => {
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
test('hides addresses in the SSH list and preserves existing settings only when editing the chosen host', async () => {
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
test('does not delete changed or managed SSH hosts or connected hosts', async () => {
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
test('registering SSH does not connect automatically, and diagnostics contain only public state', async () => {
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
