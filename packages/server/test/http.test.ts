import { SendOutcomeUnknown } from '@pitter/orca-client'
import { toApiError } from '../src/shared/http.js'
import { afterEach, expect, test } from 'vitest'
import { startTestServer } from './helpers.js'

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})

test('세션 토큰 없는 요청은 401', async () => {
  const { server } = await startTestServer()
  close = server.close
  const r = await fetch(`${server.url}/api/v1/hosts`)
  expect(r.status).toBe(401)
})

test('기기를 추가하면 연결 상태와 함께 목록에 나온다', async () => {
  const { server, auth } = await startTestServer()
  close = server.close
  const add = await fetch(`${server.url}/api/v1/hosts`, {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ name: '맥미니', pairingCode: 'orca://pair?secret-code-123' }),
  })
  expect(add.status).toBe(200)
  const hosts = (await (await fetch(`${server.url}/api/v1/hosts`, { headers: auth })).json()) as unknown[]
  expect(hosts).toEqual([
    expect.objectContaining({
      name: '맥미니',
      isLocal: false,
      state: 'connected',
      appVersion: '1.4.310',
      verified: true,
    }),
  ])
})

test('페어링 코드를 로그에 쓰지 않는다', async () => {
  const { server, auth, logs } = await startTestServer({
    pairFromCode: async () => {
      throw new Error('ticket rejected')
    },
  })
  close = server.close
  const r = await fetch(`${server.url}/api/v1/hosts`, {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'x', pairingCode: 'orca://pair?secret-code-123' }),
  })
  expect(r.status).toBe(400)
  expect(JSON.stringify(await r.json())).not.toContain('secret-code-123')
  expect(logs.length).toBeGreaterThan(0)
  expect(logs.join('\n')).not.toContain('secret-code-123')
})

test('기기 트리는 숨긴 저장소를 빼고 live 터미널만 담는다', async () => {
  const { server, auth } = await startTestServer({
    listRepos: async () => [
      { id: 'repo-1', name: 'krill', path: '/p/krill', hidden: false },
      { id: 'repo-h', name: 'krill-conformance', path: '/p/krill-conformance', hidden: true },
    ],
    listTerminals: async () => [
      { handle: 'term-1', worktreeId: 'wt-1', title: 'zsh', live: true },
      { handle: 'term-2', worktreeId: 'wt-1', title: 'old', live: false },
    ],
  })
  close = server.close
  const add = (await (
    await fetch(`${server.url}/api/v1/hosts`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'm', pairingCode: 'orca://pair?x' }),
    })
  ).json()) as { id: string }
  const tree = await (await fetch(`${server.url}/api/v1/hosts/${add.id}/tree`, { headers: auth })).json()
  expect(tree).toEqual([
    {
      id: 'repo-1',
      name: 'krill',
      worktrees: [
        {
          id: 'wt-1',
          rootPath: '/p/krill',
          branch: 'main',
          isMain: true,
          displayName: 'main',
          terminals: [{ id: 'term-1', title: 'zsh' }],
        },
      ],
    },
  ])
})

test('기기 이름을 로그에 쓰지 않는다', async () => {
  const { server, auth, logs } = await startTestServer()
  close = server.close
  const r = await fetch(`${server.url}/api/v1/hosts`, {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ name: '비밀기기이름', pairingCode: 'orca://pair?c' }),
  })
  const { id } = (await r.json()) as { id: string }
  await fetch(`${server.url}/api/v1/hosts/${id}`, { method: 'DELETE', headers: auth })
  expect(logs.some((l) => l.includes(id.slice(0, 8)))).toBe(true)
  expect(logs.join('\n')).not.toContain('비밀기기이름')
})

test('Enter 확인 유실만 별도 코드로 알리고 오류 원문은 보내지 않는다', () => {
  const cause = new Error('private details')
  const submit = toApiError(new SendOutcomeUnknown('terminal.send', cause, 'terminal-submit'))
  expect(submit.body.code).toBe('terminal_submit_unknown')
  expect(JSON.stringify(submit)).not.toContain('private details')
  expect(toApiError(new SendOutcomeUnknown('terminal.send', cause)).body.code).toBe('outcome_unknown')
})
