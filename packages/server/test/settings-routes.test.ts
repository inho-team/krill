import { DEFAULT_SETTINGS, type EngineUsage } from '@pitter/protocol'
import { afterEach, expect, test } from 'vitest'
import { startTestServer } from './helpers.js'

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})

async function rig(over: Parameters<typeof startTestServer>[0] = {}) {
  const t = await startTestServer(over)
  close = t.server.close
  const req = (path: string, init: RequestInit = {}) =>
    fetch(`${t.server.url}${path}`, {
      ...init,
      headers: { ...t.auth, 'content-type': 'application/json', ...init.headers },
    })
  return { ...t, req }
}

test('settings start at defaults and PATCH keeps other fields', async () => {
  const { req } = await rig()
  expect(await (await req('/api/v1/settings')).json()).toEqual(DEFAULT_SETTINGS)
  const r = await req('/api/v1/settings', { method: 'PATCH', body: JSON.stringify({ notify: { dnd: true } }) })
  expect(r.status).toBe(200)
  const after = (await (await req('/api/v1/settings')).json()) as typeof DEFAULT_SETTINGS
  expect(after.notify).toEqual({ ...DEFAULT_SETTINGS.notify, dnd: true })
  expect(after.theme).toBe('dark')
  const input = { theme: 'light', sendKey: 'modEnter', cursorBlink: false, cursorStyle: 'bar', scrollback: 10000 }
  await req('/api/v1/settings', { method: 'PATCH', body: JSON.stringify(input) })
  const again = (await (await req('/api/v1/settings')).json()) as typeof DEFAULT_SETTINGS
  expect(again).toMatchObject({ ...input, notify: { dnd: true } })
})

test('Claude 캐시 표시 시간과 앱 레일 설정을 저장하고 잘못된 값이 섞인 요청은 거부한다', async () => {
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

test('기기 설정은 지정한 연결로만 전달하고 허용하지 않은 키와 일괄 쓰기를 거절한다', async () => {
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
test('프로젝트와 에이전트 설정에서 실행 명령과 임의 권한 변경을 거부한다', async () => {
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

test('빠른 명령은 별도 요청에서만 반환하고 캐시하지 않는다', async () => {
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

test('기기 도구는 허용한 페이지와 변경 명령만 받아들이고 캐시하지 않는다', async () => {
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

test('정리 기록은 캐시하지 않고 프로젝트별 규칙도 허용한 구조만 받는다', async () => {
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

test('에이전트 실행 설정은 확인한 요청만 전달하고 기기 오류에 포함된 값을 숨긴다', async () => {
  const { req, logs } = await rig({
    launchPreferences: {
      chatPermissions: async () => ({ kind: 'legacy', mode: 'ask' }),
      changeChatPermission: async (_, edit) => ({ kind: 'legacy', mode: edit.mode }),
      details: async (_, agent) => ({ agent, revision: 'a'.repeat(64) }),
      changeDetails: async () => {
        throw new Error('private-token')
      },
      get: async () => ({ defaultAgent: null, canChoose: false, agents: [] }),
      change: async () => {
        throw new Error('unused')
      },
    },
  })
  const host = (await (
    await req('/api/v1/hosts', { method: 'POST', body: JSON.stringify({ name: 'mac', pairingCode: 'orca://pair?x' }) })
  ).json()) as { id: string }
  const path = '/api/v1/hosts/' + host.id + '/launch-preferences/details'
  const permissions = path.replace('/details', '/chat-permissions')
  expect(await (await req(permissions)).json()).toEqual({ kind: 'legacy', mode: 'ask' })
  const select = (confirmed: boolean) =>
    req(permissions, { method: 'PATCH', body: JSON.stringify({ before: 'ask', mode: 'auto', confirmed }) })
  expect((await select(false)).status).toBe(400)
  expect(await (await select(true)).json()).toEqual({ kind: 'legacy', mode: 'auto' })
  const r = await req(path + '/codex')
  expect(r.status).toBe(200)
  expect(r.headers.get('cache-control')).toBe('no-store')
  const input = { kind: 'setVariable', agent: 'codex', revision: 'a'.repeat(64), name: 'TOKEN', value: 'private-token' }
  const patch = (v: unknown) => req(path, { method: 'PATCH', body: JSON.stringify(v) })
  expect((await patch(input)).status).toBe(400)
  expect((await patch({ ...input, confirmed: true, name: '__proto__' })).status).toBe(400)
  const failure = await patch({ ...input, confirmed: true })
  expect(failure.ok).toBe(false)
  expect(await failure.text()).not.toContain('private-token')
  expect(logs.join('')).not.toContain('private-token')
})

test('프로젝트별 Git 작업 요청을 검증하고 명령을 캐시하지 않는다', async () => {
  const { req } = await rig()
  const h = (await (
    await req('/api/v1/hosts', { method: 'POST', body: JSON.stringify({ name: 'test', pairingCode: 'orca://pair?x' }) })
  ).json()) as { id: string }
  const path = '/api/v1/hosts/' + h.id + '/project-preferences/action'
  const q = { id: 'one', agent: 'codex', action: 'commitMessage', revision: 'a'.repeat(64) }
  const lookup = (input: unknown) => req(path + '/models', { method: 'POST', body: JSON.stringify(input) })
  const catalog = await lookup(q)
  expect(catalog.status).toBe(200)
  expect(catalog.headers.get('Cache-Control')).toBe('no-store')
  expect(await catalog.json()).toMatchObject({ agent: 'codex', origin: 'spec' })
  for (const extra of [
    { action: 'fixChecks' },
    { revision: '' },
    { agentCmdOverrides: { codex: 'invalid' } },
    { worktree: 'other' },
  ])
    expect((await lookup({ ...q, ...extra })).status).toBe(400)
  const r = await req(path + '?id=one&action=commitMessage')
  expect(r.status).toBe(200)
  expect(r.headers.get('Cache-Control')).toBe('no-store')
  const input = {
    id: 'one',
    action: 'commitMessage',
    revision: 'a'.repeat(64),
    fields: { commandInputTemplate: '{basePrompt}' },
    confirmed: true,
  }
  const patch = (v: unknown) => req(path, { method: 'PATCH', body: JSON.stringify(v) })
  for (const bad of [
    { confirmed: false },
    { fields: { launchPreferences: { permissionMode: 'full-access' } } },
    { fields: { agentArgs: '\0' } },
    { action: 'conversationName' },
    { fields: { surface: 'chat' } },
    { fields: { commandInputTemplate: '  ' } },
  ]) {
    expect((await patch({ ...input, ...bad })).status).toBe(400)
  }
  const saved = await patch(input)
  expect(saved.headers.get('Cache-Control')).toBe('no-store')
  expect(await saved.json()).toMatchObject({ fields: input.fields })
})

test('기기별 셸 API는 Windows에서 알려진 셸 이름만 허용한다', async () => {
  const { req, fake } = await rig()
  const host = (await (
    await req('/api/v1/hosts', { method: 'POST', body: JSON.stringify({ name: 'pc', pairingCode: 'orca://pair?x' }) })
  ).json()) as { id: string }
  const url = '/api/v1/hosts/' + host.id + '/terminal-shell'
  const patch = (shell: unknown) => req(url, { method: 'PATCH', body: JSON.stringify({ shell }) })
  expect((await patch('cmd.exe')).status).toBe(400)
  const conn = fake.conns[0]!
  if (conn.state.kind !== 'connected') throw new Error('not connected')
  conn.state.capabilities = ['terminal.create-shell-selection.v1', 'session-tabs.terminal-shell-choices.v1']
  conn.state.windows = { gitBashAvailable: false }
  expect((await patch('cmd.exe /c echo')).status).toBe(400)
  expect((await patch('git-bash')).status).toBe(400)
  expect((await patch('wsl.exe')).status).toBe(200)
  expect(await (await req(url)).json()).toMatchObject({ shell: 'wsl.exe', provider: 'orca' })
  expect(await (await patch(null)).json()).toMatchObject({ shell: null })
})

test('브라우저 메모리 절약의 시간 범위를 검증하고 끈 뒤에도 설정을 유지한다', async () => {
  const { req } = await rig()
  const patch = (hours: number) =>
    req('/api/v1/settings', {
      method: 'PATCH',
      body: JSON.stringify({ browserGuestWorktreeRetentionBudget: false, browserMemorySaverHours: hours }),
    })
  for (const n of [1, 168, 8]) expect((await patch(n)).status).toBe(200)
  for (const n of [0, 2.5, 169]) expect((await patch(n)).status).toBe(400)
  expect(await (await req('/api/v1/settings')).json()).toMatchObject({
    browserGuestWorktreeRetentionBudget: false,
    browserMemorySaverHours: 8,
  })
})

test('훅 명령은 명시적으로 요청할 때만 읽고 저장 확인과 형식을 검사한다', async () => {
  const { req } = await rig()
  const h = (await (
    await req('/api/v1/hosts', { method: 'POST', body: JSON.stringify({ name: 'one', pairingCode: 'orca://pair?x' }) })
  ).json()) as { id: string }
  const path = '/api/v1/hosts/' + h.id + '/project-preferences/hooks'
  const send = (body: unknown, method = 'POST') => req(path, { method, body: JSON.stringify(body) })
  expect((await send({ id: 'one' })).status).toBe(400)
  const got = await send({ id: 'one', readScripts: true })
  expect(got.status).toBe(200)
  expect(got.headers.get('Cache-Control')).toBe('no-store')
  const input = {
    id: 'one',
    revision: 'a'.repeat(64),
    fields: { setupRunPolicy: 'ask', commandSourcePolicy: 'auto', setup: 'private', archive: '' },
  }
  for (const bad of [
    input,
    { ...input, confirmed: true, fields: { ...input.fields, other: 'abc' } },
    { ...input, confirmed: true, fields: { ...input.fields, setup: 'private\0' } },
  ]) {
    const r = await send(bad, 'PATCH')
    expect(r.status).toBe(400)
    expect(await r.text()).not.toContain('private')
  }
  const saved = await send({ ...input, confirmed: true }, 'PATCH')
  expect(saved.status).toBe(200)
  expect(saved.headers.get('Cache-Control')).toBe('no-store')
})

test('프로젝트별 연결과 포크 동기화는 확인과 별도 요청을 요구하고 캐시하지 않는다', async () => {
  const { req } = await rig()
  const h = (await (
    await req('/api/v1/hosts', { method: 'POST', body: JSON.stringify({ name: 'test', pairingCode: 'orca://pair?x' }) })
  ).json()) as { id: string }
  const send = (route: string, method: string, input: unknown) =>
    req('/api/v1/hosts/' + h.id + '/project-preferences/' + route, { method, body: JSON.stringify(input) })
  const get = await send('integrations', 'POST', { id: 'one' })
  expect(get.status).toBe(200)
  expect(get.headers.get('Cache-Control')).toBe('no-store')
  const edit = { id: 'one', key: 'ghAccount', previous: null, value: { host: 'github.com', user: 'test' } }
  for (const bad of [
    edit,
    { ...edit, confirmed: true, value: { ...edit.value, token: 'private' } },
    { ...edit, confirmed: true, key: 'upstream' },
  ]) {
    const r = await send('integrations', 'PATCH', bad)
    expect(r.status).toBe(400)
    expect(await r.text()).not.toContain('private')
  }
  expect((await send('integrations', 'PATCH', { ...edit, confirmed: true })).status).toBe(200)
  const sync = { id: 'one', upstream: { owner: 'test', repo: 'test' } }
  expect((await send('fork-sync', 'POST', sync)).status).toBe(400)
  expect((await send('fork-sync', 'POST', { ...sync, confirmed: true, worktree: 'other' })).status).toBe(400)
  expect((await send('fork-sync', 'POST', { ...sync, confirmed: true })).status).toBe(200)
})
test('표시 규칙을 캐시하지 않고 허용하지 않은 키와 상대 경로를 거부한다', async () => {
  const { req } = await rig()
  const h = (await (
    await req('/api/v1/hosts', { method: 'POST', body: JSON.stringify({ name: 'one', pairingCode: 'orca://pair?x' }) })
  ).json()) as { id: string }
  const path = '/api/v1/hosts/' + h.id + '/project-preferences/visibility'
  const post = await req(path, { method: 'POST', body: '{}' })
  expect(post.headers.get('Cache-Control')).toBe('no-store')
  for (const fields of [
    { sources: [], builtIn: { other: 'show' }, custom: {} },
    { sources: [{ id: 'a', rootPath: '../dev' }], builtIn: {}, custom: {} },
  ]) {
    expect(
      (await req(path, { method: 'PATCH', body: JSON.stringify({ revision: 'a'.repeat(64), fields }) })).status,
    ).toBe(400)
  }
})

test('미리보기를 끄거나 로컬 주소를 요청하면 기기에 전달하지 않고 URL을 기록하지 않는다', async () => {
  const { req, fake, logs } = await rig()
  const host = (await (
    await req('/api/v1/hosts', { method: 'POST', body: JSON.stringify({ name: 'mac', pairingCode: 'orca://pair?x' }) })
  ).json()) as { id: string }
  const preview = (url: string) =>
    req('/api/v1/hosts/' + host.id + '/link-preview', { method: 'POST', body: JSON.stringify({ url }) })
  const url = 'https://example.org/?q=private-query'
  await preview('http://127.0.0.1')
  const result = await preview(url + '#part')
  expect(result.headers.get('cache-control')).toBe('no-store')
  await req('/api/v1/settings', { method: 'PATCH', body: JSON.stringify({ nativeChatLinkPreviews: false }) })
  expect(await (await preview(url)).json()).toBeNull()
  expect(fake.agentCalls.filter((x) => x.method === 'readLinkPreview')).toEqual([
    { method: 'readLinkPreview', args: [url] },
  ])
  expect(logs.join('')).not.toContain('private-query')
})

test('SSH 설정은 비밀번호와 기기 전용 필드를 거부하고 오류에 주소를 노출하지 않는다', async () => {
  const { req } = await rig({
    deviceTools: {
      get: async () => ({ page: 'ssh', items: [] }),
      change: async () => {
        throw new Error('private.example.test')
      },
    },
  })
  const h = (await (
    await req('/api/v1/hosts', { method: 'POST', body: JSON.stringify({ name: 'test', pairingCode: 'orca://pair?x' }) })
  ).json()) as { id: string }
  const send = (over: object) =>
    req('/api/v1/hosts/' + h.id + '/device-tools', {
      method: 'PATCH',
      body: JSON.stringify({
        kind: 'sshAdd',
        target: { label: 'test', host: 'example.test', username: '', port: 22, allowRemoteCliControl: false, ...over },
      }),
    })
  for (const over of [
    { password: 'secret' },
    { identityFile: '-----BEGIN OPENSSH PRIVATE KEY-----' },
    { generation: 2 },
    { port: 0 },
    { port: 65536 },
    { relayGracePeriodSeconds: 59 },
    { relayGracePeriodSeconds: 604801 },
    { remoteRuntime: 'custom' },
    { host: '-invalid' },
    { proxyCommand: 'a\nb' },
  ]) {
    expect((await send(over)).status).toBe(400)
  }
  const r = await send({ relayGracePeriodSeconds: 0 })
  expect(r.status).not.toBe(400)
  expect(r.ok).toBe(false)
  expect(r.headers.get('Cache-Control')).toBe('no-store')
  expect(await r.text()).not.toContain('private.example.test')
})

test('자동화 등록은 허용한 입력만 전달하고 기기 오류에서 작업 지시문을 숨긴다', async () => {
  const { req } = await rig({
    deviceTools: {
      get: async () => ({ page: 'automations', items: [] }),
      change: async () => {
        throw new Error('sensitive request')
      },
    },
  })
  const h = (await (
    await req('/api/v1/hosts', { method: 'POST', body: JSON.stringify({ name: 'test', pairingCode: 'orca://pair?x' }) })
  ).json()) as { id: string }
  const submit = (override: object) =>
    req('/api/v1/hosts/' + h.id + '/device-tools', {
      method: 'PATCH',
      body: JSON.stringify({
        kind: 'scheduleCreate',
        creationKey: '510c965d-73ef-41e6-9fcc-5b9e7c85968a',
        draft: {
          name: 'test',
          agentId: 'codex',
          repoId: 'demo',
          enabled: false,
          dtstart: 10,
          timezone: 'Asia/Seoul',
          rrule: 'FREQ=DAILY',
          missedRunGraceMinutes: 720,
          prompt: 'sensitive request',
          workspace: { mode: 'existing', id: 'main', reuseSession: false },
          ...override,
        },
      }),
    })
  for (const over of [
    { prompt: '  ' },
    { agentArgs: 'flags' },
    { precheck: { command: 'test' } },
    { workspace: { mode: 'new_per_run', setupDecision: 'run' } },
    { timezone: 'Unknown/place' },
    { missedRunGraceMinutes: 0 },
    { destination: { selector: { kind: 'self' } } },
  ]) {
    expect((await submit(over)).status).toBe(400)
  }
  const response = await submit({})
  expect(response.ok).toBe(false)
  expect(response.status).not.toBe(400)
  expect(await response.text()).not.toContain('sensitive request')
})

test('받아쓰기 설정은 알 수 없는 값과 잘못된 키를 거부한다', async () => {
  const { req } = await rig()
  const h = (await (
    await req('/api/v1/hosts', { method: 'POST', body: JSON.stringify({ name: 'test', pairingCode: 'orca://pair?x' }) })
  ).json()) as { id: string }
  const send = (edit: object) =>
    req('/api/v1/hosts/' + h.id + '/speech/settings', { method: 'PATCH', body: JSON.stringify(edit) })
  for (const edit of [
    { op: 'enabled', enabled: true, apiKey: 'test-only' },
    { op: 'mode', mode: 'bad' },
    { op: 'keySet', apiKey: ' ', configured: true },
  ]) {
    const r = await send(edit)
    expect(r.status).toBe(400)
    expect(await r.text()).not.toContain('test-only')
  }
  const response = await send({ op: 'mode', mode: 'auto' })
  expect(response.status).toBe(200)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
})
