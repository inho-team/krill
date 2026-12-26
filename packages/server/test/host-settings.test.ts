import { expect, test } from 'vitest'
import { rig } from './settings-rig.js'
test('agent run settings pass on only confirmed requests and hide values contained in device errors', async () => {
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

test('checks project Git action requests and does not cache the commands', async () => {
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

test('the per-device shell API allows only known shell names on Windows', async () => {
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

test('checks the time range of the browser memory saver and keeps the setting after it is turned off', async () => {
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

test('hook commands are read only when asked for explicitly, and saving checks the confirmation and the format', async () => {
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

test('project connections and fork sync need confirmation and a separate request, and are not cached', async () => {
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
test('does not cache the display rules, and refuses keys that are not allowed and relative paths', async () => {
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

test('with previews off or a local address, passes nothing to the device and does not record the URL', async () => {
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

test('SSH settings refuse passwords and device-only fields and do not expose addresses in errors', async () => {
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

test('registering an automation passes on only allowed input and hides the instructions in device errors', async () => {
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

test('dictation settings refuse unknown values and wrong keys', async () => {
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
