import { mcpCatalog, mcpCatalogUrl, mcpCatalogId } from '../src/mcp-catalog.js'
import { beforeEach, expect, test, vi } from 'vitest'
import { mcpReturnQuery, type McpOperation } from '@pitter/protocol'
import { callOrca, type OrcaConnection } from '../src/rpc.js'
import { manageMcp } from '../src/mcp-management.js'
vi.mock('../src/rpc.js', () => ({ callOrca: vi.fn() }))
const rpc = vi.mocked(callOrca)
const responses: unknown[] = []
const conn: OrcaConnection = {}
const invoke = (e: McpOperation) => manageMcp(conn, e)
const target = { id: 'server01', name: 'demo' }
const item = {
  ...target,
  transport: 'http',
  agentsOff: [],
  sharedProcess: false,
  signIn: { state: 'signed-out' },
  detail: 'secret',
}
const list = { servers: [item], agentFiles: { cursor: false } }
const version = 'a'.repeat(64)
const detail = {
  id: target.id,
  version,
  server: {
    name: target.name,
    url: 'https://example.org/secret',
    headers: [{ key: 'Authorization', configured: true, value: 'secret' }],
  },
}
const attempt = {
  state: 'waiting',
  flowId: 'private-flow',
  authorizationUrl: 'https://example.org/auth?state=demo',
  redirectUri: 'http://127.0.0.1:5000/callback',
  expiresAt: Date.now() + 600000,
}
beforeEach(() => {
  responses.length = 0
  rpc.mockReset().mockImplementation(async (_c, _m, _p, schema) => schema.parse(responses.shift()))
})
test('붙여넣기 결과가 바뀌거나 작업 공간이 숨겨졌으면 등록하지 않는다', async () => {
  const servers = [{ name: 'demo', transport: 'http' as const, detail: 'secret' }]
  const e = { op: 'add' as const, source: 'https://example.org', preview: servers, workspace: 'repo' }
  responses.push({ servers: [{ ...servers[0], name: 'demo-2' }] })
  await expect(invoke(e)).rejects.toThrow()
  const repo = { id: 'repo', displayName: 'Demo' }
  responses.push({ servers }, list, { repos: [{ ...repo, hiddenAt: 1 }] }, { folderWorkspaces: [] })
  await expect(invoke(e)).rejects.toThrow()
  responses.push({ servers }, list, { repos: [repo] }, { folderWorkspaces: [] }, {}, list)
  await invoke(e)
  expect(rpc.mock.calls.filter((c) => c[1] === 'mcpServers.add').map((c) => c[2])).toEqual([
    { source: e.source, workspaces: { later: false, on: ['repo'], off: [] } },
  ])
})
test('저장된 명령과 주소, 키 값을 노출하지 않고 변경된 대상에는 키를 전달하지 않는다', async () => {
  responses.push(list, detail, list)
  const view = await invoke({ ...target, op: 'details' })
  expect(JSON.stringify(view)).not.toContain('secret')
  expect(view.details?.keys).toEqual([{ key: 'Authorization', configured: true }])
  const edit = {
    ...target,
    op: 'update' as const,
    newName: 'docs',
    version,
    secrets: [{ key: 'Authorization', keep: true as const }],
  }
  responses.push(list, detail, list, { ...detail, version: 'b'.repeat(64) }, list, detail, {}, list)
  await expect(invoke({ ...edit, location: { url: 'https://other.example.org' } })).rejects.toThrow()
  await expect(invoke(edit)).rejects.toThrow()
  await invoke(edit)
  expect(rpc.mock.calls.filter((c) => c[1] === 'mcpServers.update').map((c) => c[2])).toEqual([
    {
      id: target.id,
      version,
      config: { url: detail.server.url, transport: 'http', name: 'docs', headers: edit.secrets },
    },
  ])
})
test('로그인은 반환 주소와 상태를 확인하고 요청한 기기에서 한 번만 완료한다', async () => {
  responses.push(list, list, attempt, { ...attempt, state: 'done' }, list)
  const result = await invoke({ ...target, op: 'login' })
  expect(JSON.stringify(result)).not.toContain('private-flow')
  const login = result.login!
  const query = 'code=test&state=demo'
  for (const bad of [
    'https://example.org/callback?' + query,
    login.redirectUri + '?state=other',
    login.redirectUri + '?' + query + '&state=demo',
    login.redirectUri + '?' + query + '#x',
  ])
    expect(mcpReturnQuery(bad, login)).toBeNull()
  expect(mcpReturnQuery(login.redirectUri + '?' + query, login)).toBe(query)
  const finish = { op: 'finish' as const, token: login.token, query }
  await expect(manageMcp({}, finish)).rejects.toThrow()
  await expect(invoke({ ...finish, query: 'state=wrong' })).rejects.toThrow()
  expect((await invoke(finish)).loginFailed).toBe(false)
  await expect(invoke(finish)).rejects.toThrow()
  expect(rpc.mock.calls[3]?.slice(1, 3)).toEqual(['mcpServers.signIn.finish', { flowId: attempt.flowId, query }])
})
test('취소된 로그인과 안전하지 않은 로그인 주소를 거부한다', async () => {
  responses.push(list, list, attempt, {}, list, list, list, { ...attempt, authorizationUrl: 'javascript:void(0)' })
  const login = (await invoke({ ...target, op: 'login' })).login!
  await invoke({ op: 'cancel', token: login.token })
  await expect(invoke({ op: 'finish', token: login.token, query: 'state=demo' })).rejects.toThrow()
  await expect(invoke({ ...target, op: 'login' })).rejects.toThrow()
})
test('이동 직전 원본의 삭제 범위를 확인하고 설정 파일 경로를 노출하지 않는다', async () => {
  const entry = {
    name: 'demo',
    transport: 'command' as const,
    agents: ['claude', 'cursor'],
    removesFrom: ['claude'],
    key: 'opaque',
    movable: true,
    projectNames: [],
  }
  const found = { servers: [{ ...entry, detail: 'secret', files: ['secret'] }] }
  responses.push(found, list, found, found, {}, list)
  const result = await invoke({ op: 'discover' })
  expect(JSON.stringify(result)).not.toContain('secret')
  await expect(invoke({ op: 'move', entry: { ...entry, removesFrom: ['cursor'] } })).rejects.toThrow()
  await invoke({ op: 'move', entry })
  expect(rpc.mock.calls.filter((c) => c[1] === 'mcpServers.move').map((c) => c[2])).toEqual([
    { key: 'opaque', agents: ['claude'] },
  ])
})
test('플러그인 서버는 변경하지 않고 검사할 서버와 에이전트를 한정한다', async () => {
  responses.push({ ...list, servers: [{ ...item, plugin: { key: 'test' } }] }, list, {
    problems: { server01: { kind: 'failed', detail: 'secret' } },
  })
  await expect(invoke({ ...target, op: 'remove' })).rejects.toThrow()
  const result = await invoke({
    ...target,
    op: 'check',
    token: crypto.randomUUID(),
    transport: 'http',
    agent: 'claude',
  })
  expect(result.health).toBe('failed')
  expect(JSON.stringify(result)).not.toContain('secret')
  expect(rpc.mock.calls[2]?.[2]).toMatchObject({ scope: 'remote', ids: [target.id], agent: 'claude' })
})
test('다시 시작할 세션 수가 바뀌면 변경을 중지한다', async () => {
  const previous = { count: 4, restartable: 2, busy: 1 }
  responses.push({ ...previous, restartable: 1 }, previous, { restarted: 2, skipped: 2 }, list)
  await expect(invoke({ op: 'restart', previous })).rejects.toThrow()
  expect((await invoke({ op: 'restart', previous })).restarted).toEqual({ restarted: 2, skipped: 2 })
  expect(rpc.mock.calls.filter((c) => c[1] === 'mcpServers.sessions.restart')).toHaveLength(1)
})
test('연결 검사는 요청한 기기의 검사만 취소하고 늦은 응답을 버린다', async () => {
  const token = crypto.randomUUID()
  const deferred = Promise.withResolvers<unknown>()
  rpc.mockResolvedValueOnce(list).mockReturnValueOnce(deferred.promise)
  responses.push(list, {}, list)
  const pending = invoke({ ...target, op: 'check', agent: 'codex', token, transport: 'http' })
  await vi.waitFor(() => expect(rpc.mock.calls[1]?.[1]).toBe('mcpServers.problems'))
  await manageMcp({}, { op: 'cancelCheck', token })
  await invoke({ op: 'cancelCheck', token })
  deferred.resolve({ problems: {} })
  await expect(pending).rejects.toThrow()
  expect(rpc.mock.calls.filter((c) => c[1] === 'mcpServers.cancelProblems').map((c) => c[2])).toEqual([
    { requestId: 'pitter-' + token },
  ])
})

test('추천 서버의 기본 주소와 지역별 주소를 모두 식별한다', () => {
  expect(mcpCatalog).toHaveLength(21)
  const seen = new Set<string>()
  for (const entry of mcpCatalog) {
    const v = entry.variable
    const choices = v && 'choices' in v ? v.choices.map((c) => c.value) : ['']
    for (const value of choices) {
      const url = mcpCatalogUrl(entry, value)!
      expect(new URL(url).protocol).toBe('https:')
      expect(url).not.toContain('{')
      expect(mcpCatalogId({ name: 'my-server', transport: 'http', detail: url })).toBe(entry.id)
      seen.add(url)
    }
    expect(seen.has(mcpCatalogUrl(entry)!)).toBe(true)
  }
  expect(seen.size).toBe(28)
})
test('지역 선택을 제한하고 GitLab 자체 주소에서 사용자 정보와 잘못된 포트를 거부한다', () => {
  const git = mcpCatalog.find((i) => i.id === 'gitlab')!
  expect(mcpCatalogUrl(git, 'https://lab.example.org:9443/team')).toBe('https://lab.example.org:9443/api/v4/mcp')
  for (const v of ['ftp://example.org', 'git.example.org:0', 'https://user:pass@example.org'])
    expect(mcpCatalogUrl(git, v)).toBeNull()
  for (const entry of mcpCatalog.filter((i) => i.id !== 'gitlab'))
    expect(mcpCatalogUrl(entry, 'example.org')).toBeNull()
})
test('GitHub의 고정 주소에서만 토큰을 사용하고 응답에는 인증 정보를 남기지 않는다', async () => {
  const add = { op: 'catalogAdd' as const, entry: 'github', name: 'git', credential: 'Bearer fake-test-value' }
  await expect(invoke({ ...add, entry: 'gitlab' })).rejects.toThrow()
  await expect(invoke({ ...add, site: 'example.org' })).rejects.toThrow()
  await expect(invoke({ ...add, credential: undefined })).rejects.toThrow()
  expect(rpc).not.toHaveBeenCalled()
  responses.push(
    list,
    { server: { headers: [add.credential] } },
    { ...list, servers: [{ ...item, name: 'git', detail: 'https://api.githubcopilot.com/mcp/' }] },
  )
  const result = await invoke(add)
  expect(result.items[0]?.catalogId).toBe('github')
  expect(JSON.stringify(result)).not.toMatch(/fake-test-value|githubcopilot/)
  expect(rpc.mock.calls[1]?.slice(1, 3)).toEqual([
    'mcpServers.add',
    {
      config: {
        name: 'git',
        url: 'https://api.githubcopilot.com/mcp/',
        transport: 'http',
        headers: [{ key: 'Authorization', value: add.credential }],
      },
    },
  ])
})
test('추천 서버는 기존 등록을 재확인하고 선택한 폴더에만 등록한다', async () => {
  const add = {
    op: 'catalogAdd' as const,
    entry: 'datadog',
    site: 'datadoghq.eu',
    name: 'metrics',
    workspace: 'folder:project',
  }
  responses.push({
    ...list,
    servers: [{ ...item, name: 'my-datadog', detail: 'https://mcp.us5.datadoghq.com/v1/mcp' }],
  })
  await expect(invoke(add)).rejects.toThrow()
  responses.push(list, list, { repos: [] }, { folderWorkspaces: [{ id: 'project', name: 'Project' }] }, {}, list)
  await invoke(add)
  expect(rpc.mock.calls.filter((c) => c[1] === 'mcpServers.add').map((c) => c[2])).toEqual([
    {
      config: { name: add.name, url: 'https://mcp.datadoghq.eu/v1/mcp', headers: [], transport: 'http' },
      workspaces: { on: [add.workspace], off: [], later: false },
    },
  ])
})
test('자동 로그인은 같은 기기의 최신 변경 번호로 기다리고 완료하면 요청을 폐기한다', async () => {
  const waiting = { ...attempt, revision: 1 }
  responses.push(
    list,
    list,
    waiting,
    { ...waiting, state: 'finishing', revision: 2 },
    list,
    { ...waiting, state: 'done', revision: 3 },
    list,
  )
  const login = (await invoke({ ...target, op: 'login', routed: true })).login!
  expect(login.routed).toBe(true)
  const poll = { op: 'waitLogin' as const, token: login.token }
  await expect(manageMcp({}, poll)).rejects.toThrow()
  await expect(invoke({ op: 'finish', token: login.token, query: 'state=demo' })).rejects.toThrow()
  const next = await invoke(poll)
  expect(next.login).toEqual(login)
  expect(JSON.stringify(next)).not.toContain('private-flow')
  expect((await invoke(poll)).loginFailed).toBe(false)
  await expect(invoke(poll)).rejects.toThrow()
  expect(rpc.mock.calls.filter((c) => c[1] === 'mcpServers.signIn.wait').map((c) => c[2])).toEqual(
    [1, 2].map((afterRevision) => ({ flowId: attempt.flowId, afterRevision })),
  )
  expect(rpc.mock.calls[2]?.slice(1, 3)).toEqual(['mcpServers.signIn.start', { id: target.id, mode: 'routed' }])
})
test('자동 로그인 취소 후 늦게 도착한 완료 응답을 무시한다', async () => {
  responses.push(list, list, { ...attempt, revision: 1 }, {}, list)
  const login = (await invoke({ ...target, op: 'login', routed: true })).login!
  const result = Promise.withResolvers<unknown>()
  rpc.mockReturnValueOnce(result.promise)
  const pending = invoke({ op: 'waitLogin', token: login.token })
  await invoke({ op: 'cancel', token: login.token })
  result.resolve({ ...attempt, state: 'done', revision: 2 })
  await expect(pending).rejects.toThrow()
})
