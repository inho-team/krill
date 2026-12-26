import { DEFAULT_SETTINGS, type EngineUsage } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { rig } from './settings-rig.js'
test('settings start at defaults and PATCH keeps other fields', async () => {
  const { req } = await rig()
  expect(await (await req('/api/v1/settings')).json()).toEqual(DEFAULT_SETTINGS)
  const r = await req('/api/v1/settings', { method: 'PATCH', body: JSON.stringify({ notify: { dnd: true } }) })
  expect(r.status).toBe(200)
  const after = (await (await req('/api/v1/settings')).json()) as typeof DEFAULT_SETTINGS
  expect(after.notify).toEqual({ ...DEFAULT_SETTINGS.notify, dnd: true })
  expect(after.theme).toBe('dark')
  const input = {
    theme: 'light',
    chatSendShortcut: 'mod-enter',
    cursorBlink: false,
    cursorStyle: 'bar',
    scrollback: 10000,
  }
  await req('/api/v1/settings', { method: 'PATCH', body: JSON.stringify(input) })
  const again = (await (await req('/api/v1/settings')).json()) as typeof DEFAULT_SETTINGS
  expect(again).toMatchObject({ ...input, notify: { dnd: true } })
})

test('saves the Claude cache display time and the app rail settings, and refuses a request that mixes in a bad value', async () => {
  const { req } = await rig()
  const patch = (body: unknown) => req('/api/v1/settings', { method: 'PATCH', body: JSON.stringify(body) })
  const read = async () => (await req('/api/v1/settings')).json()
  expect(await read()).toMatchObject({
    promptCacheTimerEnabled: false,
    promptCacheTtlMs: 300000,
    showTasksButton: true,
    showPluginsButton: false,
  })
  const input = {
    promptCacheTimerEnabled: true,
    promptCacheTtlMs: 3600000,
    showTasksButton: false,
    showPluginsButton: true,
    showAutomationsButton: false,
    showMobileButton: false,
  }
  expect((await patch(input)).status).toBe(200)
  expect(await read()).toMatchObject(input)
  expect((await patch({ promptCacheTtlMs: 60000, showTasksButton: true })).status).toBe(400)
  expect((await patch({ showPluginsButton: 'false' })).status).toBe(400)
  expect(await read()).toMatchObject(input)
})

test('bad settings PATCH is a bad request', async () => {
  const { req } = await rig()
  const r = await req('/api/v1/settings', { method: 'PATCH', body: JSON.stringify({ theme: 'x' }) })
  expect(r.status).toBe(400)
  expect(await r.json()).toMatchObject({ code: 'bad_request' })
})

test('usage comes from orca and refresh=1 asks orca to refresh', async () => {
  const engines: EngineUsage[] = [{ engine: 'claude', status: 'ok', plan: 'max', windows: [] }]
  const seen: unknown[] = []
  const { req } = await rig({
    usage: {
      history: async (_c, q) => {
        seen.push(q)
        return { stats: null }
      },
      get: async (_c, o) => {
        seen.push(o)
        return engines
      },
    },
  })
  const host = (await (
    await req('/api/v1/hosts', { method: 'POST', body: JSON.stringify({ name: 'mac', pairingCode: 'orca://pair?x' }) })
  ).json()) as { id: string }
  const r = await req(`/api/v1/hosts/${host.id}/usage`)
  expect(await r.json()).toEqual({ hostId: host.id, engines })
  await req(`/api/v1/hosts/${host.id}/usage?refresh=1`)
  expect(seen).toEqual([{ refresh: false }, { refresh: true }])
  const send = (input: object) =>
    req('/api/v1/hosts/' + host.id + '/usage/history', { method: 'POST', body: JSON.stringify(input) })
  for (const invalid of [
    { op: 'stats', method: 'refresh' },
    { op: 'track', provider: 'claude', enabled: 1 },
    { op: 'read', provider: 'codex', scope: 'all', range: '365d' },
    { op: 'refresh', provider: 'unknown' },
  ])
    expect((await send(invalid)).status).toBe(400)
  expect(seen).toHaveLength(2)
  const response = await send({ op: 'stats' })
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(await response.json()).toEqual({ stats: null })
  expect(seen.at(-1)).toEqual({ op: 'stats' })
  expect((await req('/api/v1/hosts/nope/usage')).status).toBe(404)
})

test('host summaries carry latency', async () => {
  const { req } = await rig()
  await req('/api/v1/hosts', { method: 'POST', body: JSON.stringify({ name: 'mac', pairingCode: 'orca://pair?x' }) })
  await new Promise((r) => setTimeout(r, 20))
  const list = (await (await req('/api/v1/hosts')).json()) as { latencyMs?: number }[]
  expect(list[0]?.latencyMs).toBe(12)
})

test('device settings go only to the given connection, and keys that are not allowed and bulk writes are refused', async () => {
  const changes: unknown[] = []
  const { req } = await rig({
    hostPreferences: {
      get: async () => ({ values: { autoName: true }, writable: ['autoName'] }),
      patch: async (_, change) => {
        changes.push(change)
        if (change.reviewBots)
          return {
            values: { reviewBots: change.reviewBots.isBot ? [change.reviewBots.author] : [] },
            writable: ['reviewBots'],
          }
        return { values: { autoName: change.autoName }, writable: ['autoName'] }
      },
    },
  })
  const host = (await (
    await req('/api/v1/hosts', { method: 'POST', body: JSON.stringify({ name: 'test', pairingCode: 'orca://pair?x' }) })
  ).json()) as { id: string }
  const path = `/api/v1/hosts/${host.id}/preferences`
  expect(await (await req(path)).json()).toMatchObject({ values: { autoName: true } })
  for (const change of [
    {},
    { autoName: false, refreshBase: true },
    { agentDefaultEnv: {} },
    { autoName: 1 },
    { reviewBots: ['bot'] },
    { reviewBots: { author: ' ', isBot: true } },
    { reviewBots: { author: 'a'.repeat(256), isBot: true } },
    { reviewBots: { author: 'bot', isBot: true, extra: 1 } },
  ]) {
    expect((await req(path, { method: 'PATCH', body: JSON.stringify(change) })).status).toBe(400)
  }
  expect((await req('/api/v1/hosts/missing/preferences')).status).toBe(404)
  expect((await req(path, { method: 'PATCH', body: JSON.stringify({ autoName: false }) })).status).toBe(200)
  const res = await req(path, {
    method: 'PATCH',
    body: JSON.stringify({ reviewBots: { author: ' Review-Agent ', isBot: true } }),
  })
  expect(await res.json()).toMatchObject({ values: { reviewBots: ['review-agent'] } })
  expect(changes).toEqual([{ autoName: false }, { reviewBots: { author: 'review-agent', isBot: true } }])
})
test('project and agent settings refuse commands to run and arbitrary permission changes', async () => {
  const { req } = await rig()
  for (const [route, input] of [
    ['project-preferences', { id: 'demo', updates: { hookSettings: {} } }],
    ['launch-preferences', { kind: 'permissions', agent: 'codex' }],
  ] as const) {
    const path = '/api/v1/hosts/missing/' + route
    expect((await req(path)).status).toBe(404)
    expect((await req(path, { method: 'PATCH', body: JSON.stringify(input) })).status).toBe(400)
  }
})

test('quick commands are returned only on a separate request and are not cached', async () => {
  const { req } = await rig()
  const h = (await (
    await req('/api/v1/hosts', { method: 'POST', body: JSON.stringify({ name: 'test', pairingCode: 'orca://pair?x' }) })
  ).json()) as { id: string }
  const path = '/api/v1/hosts/' + h.id + '/quick-commands'
  const r = await req(path)
  expect(r.headers.get('Cache-Control')).toBe('no-store')
  expect(await r.json()).toEqual({ items: [], agents: [] })
  expect((await req(path, { method: 'PATCH', body: JSON.stringify({ before: null, next: null }) })).status).toBe(400)
  expect((await req('/api/v1/settings', { method: 'PATCH', body: JSON.stringify({ quickCommands: [] }) })).status).toBe(
    400,
  )
})

test('device tools accept only allowed pages and change commands, and are not cached', async () => {
  const { req } = await rig()
  const h = (await (
    await req('/api/v1/hosts', { method: 'POST', body: JSON.stringify({ name: 'test', pairingCode: 'orca://pair?x' }) })
  ).json()) as { id: string }
  const path = '/api/v1/hosts/' + h.id + '/device-tools'
  const response = await req(path + '/profiles')
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(await response.json()).toEqual({ page: 'profiles', items: [] })
  expect((await req(path + '/unknown')).status).toBe(400)
  for (const input of [
    {
      kind: 'mcpManage',
      action: { op: 'catalogAdd', entry: 'github', name: 'github', url: 'https://example.org', credential: 'fake' },
    },
    { kind: 'mcpManage', action: { op: 'catalogAdd', entry: 'github', name: 'github', credential: 'fake\nheader' } },
    { kind: 'mcpManage', action: { op: 'add', source: 'https://example.org' } },
    { kind: 'mcpManage', action: { op: 'files', agent: 'codex', allowed: true } },
    { kind: 'mcpManage', action: { op: 'finish', token: 'bad', query: 'state=test' } },
    { kind: 'mcpManage', action: { op: 'remove', name: 'demo', id: 'bad' } },
    {
      kind: 'mcpManage',
      action: {
        op: 'update',
        id: 'server01',
        name: 'docs',
        newName: 'docs',
        version: 'a'.repeat(64),
        location: { url: 'https://user:pass@example.org' },
        secrets: [],
      },
    },
    { kind: 'runNow' },
    { kind: 'pluginInstall', source: { kind: 'git', input: 'https://user:pass@example.org/demo' } },
    { kind: 'pluginInstall', source: { kind: 'catalog', pluginKey: '../demo' } },
    { kind: 'pluginInstall', source: { kind: 'local-path', path: '/tmp/demo' }, approvalFingerprint: 'forged' },
    { kind: 'pluginDev', action: 'load', path: '../dev' },
    { kind: 'pluginDev', action: 'load', path: '/tmp/dev', approvalFingerprint: 'forged' },
    { kind: 'pluginDev', action: 'unload', path: '/tmp/dev', pluginKey: 'demo.other' },
    { kind: 'pluginDev', action: 'unload', path: '/tmp/abc\nxyz' },
    { kind: 'pluginApprove', token: 'invalid' },
    { kind: 'plugin', id: 'a', enabled: true, version: '1', approve: true },
    { kind: 'create', label: 'test', scope: 'imported' },
  ]) {
    expect((await req(path, { method: 'PATCH', body: JSON.stringify(input) })).status).toBe(400)
  }
})

test('cleanup records are not cached, and project rules are accepted only in the allowed structure', async () => {
  const { req } = await rig()
  const h = (await (
    await req('/api/v1/hosts', { method: 'POST', body: JSON.stringify({ name: 'test', pairingCode: 'orca://pair?x' }) })
  ).json()) as { id: string }
  const path = '/api/v1/hosts/' + h.id + '/cleanup-rules'
  const report = await req(path + '/report')
  expect(report.headers.get('Cache-Control')).toBe('no-store')
  expect(await report.json()).toEqual({ runs: [], running: false, nextRunAt: null })
  const data = { before: {}, rules: {}, project: { id: 'x', mode: 'run-now', before: null } }
  expect((await req(path + '/save', { method: 'POST', body: JSON.stringify(data) })).status).toBe(400)
})
