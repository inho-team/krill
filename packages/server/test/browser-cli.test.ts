import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CliConnection, type CliBrowserSpace } from '@pitter/protocol'
import { afterEach, expect, test } from 'vitest'
import { startPitterServer } from '../src/index.js'
import { fakeBrowser } from './fake-browser.js'
import { fakeOrca } from './fake-orca.js'
import { TOKEN } from './helpers.js'

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})
async function rig(withHost = true) {
  const fake = fakeBrowser()
  const dataDir = mkdtempSync(join(tmpdir(), 'krill-browser-srv-'))
  const server = await startPitterServer({
    dataDir,
    sessionToken: TOKEN,
    port: 0,
    externalPort: 0,
    tailscale: null,
    orca: fakeOrca().deps,
    log: () => {},
    ...(withHost ? { browser: fake.host } : {}),
  })
  close = server.close
  const { token } = CliConnection.parse(JSON.parse(readFileSync(join(dataDir, 'cli.json'), 'utf8')))
  const req = (method: string, path: string, body?: unknown, auth = token, signal?: AbortSignal) =>
    fetch(`${server.url}${path}`, {
      method,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${auth}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(signal ? { signal } : {}),
    })
  const create = async () =>
    ((await (await req('POST', B, { name: '조사', me: 's1' })).json()) as { space: CliBrowserSpace }).space.id
  return { server, fake, req, create }
}
const B = '/cli/v1/browser/spaces'

/** 실행을 열고 첫 줄의 runId를 읽는다. 연결은 그대로 둔다. */
async function open(res: Response) {
  const reader = res.body!.getReader()
  const { value } = await reader.read()
  return (JSON.parse(new TextDecoder().decode(value)) as { runId: string }).runId
}

test('공간을 만들고 보고 끝낸다', async () => {
  const { req, create } = await rig()
  const id = await create()
  const list = async (q: string) =>
    ((await (await req('GET', `${B}${q}`)).json()) as { spaces: CliBrowserSpace[] }).spaces
  expect(await list('?me=s1')).toMatchObject([{ id, name: '조사', state: 'agent', running: false, pages: [] }])
  expect(await list('')).toEqual([])
  expect((await req('POST', B, { name: ' ' })).status).toBe(400)
  expect((await req('POST', `${B}/${id}/finish`, {})).status).toBe(200)
  expect((await req('POST', `${B}/${id}/finish`, {})).status).toBe(404)
})

test('연결이 끊기면 실행이 끝난다', async () => {
  const { req, create, server } = await rig()
  const id = await create()
  const stop = new AbortController()
  const runId = await open(await req('POST', `${B}/${id}/runs`, {}, undefined, stop.signal))
  expect((await req('POST', `${B}/${id}/runs`, {})).status).toBe(409)
  expect(server.browser.snapshot().spaces[0]!.running).toBe(true)
  stop.abort()
  await expect.poll(() => server.browser.snapshot().spaces[0]!.running).toBe(false)
  const late = await req('POST', `/cli/v1/browser/runs/${runId}/actions`, { open: 'example.com' })
  expect([late.status, ((await late.json()) as { code: string }).code]).toEqual([409, 'run_ended'])
  await open(await req('POST', `${B}/${id}/runs`, {}))
})

test('모르는 동작은 이유와 함께 거절한다', async () => {
  const { req, create } = await rig()
  const runId = await open(await req('POST', `${B}/${await create()}/runs`, {}))
  for (const body of [
    { page: 'p1', action: { do: 'cdp', method: 'Network.getAllCookies' } },
    { page: 'me-p1', action: { do: 'back' } },
    {},
  ]) {
    const r = await req('POST', `/cli/v1/browser/runs/${runId}/actions`, body)
    expect([r.status, ((await r.json()) as { code: string }).code]).toEqual([400, 'bad_request'])
  }
})

test('명령 토큰과 화면 토큰은 서로의 경로를 쓸 수 없다', async () => {
  const { req, create } = await rig()
  const id = await create()
  expect((await req('GET', `${B}?me=s1`, undefined, TOKEN)).status).toBe(401)
  expect((await req('DELETE', `/api/v1/browser/spaces/${id}`)).status).toBe(401)
  expect((await req('DELETE', `/api/v1/browser/spaces/${id}`, undefined, TOKEN)).status).toBe(200)
})

test('로그인을 부탁하고 기다리는 것은 명령이, 승인하고 돌려주는 것은 화면만 한다', async () => {
  const { req, create, server, fake } = await rig()
  const id = await create()
  const code = async (r: Response) => [r.status, ((await r.json()) as { code?: string }).code]
  expect(await code(await req('POST', `${B}/${id}/login`, { site: 'co.kr' }))).toEqual([400, 'bad_request'])
  expect((await req('POST', `${B}/${id}/login`, { site: 'app.example.com' })).status).toBe(200)
  expect(await code(await req('POST', `${B}/${id}/runs`, {}))).toEqual([409, 'waiting_approval'])
  expect(await code(await req('GET', `${B}/${id}/wait?timeout=9999`))).toEqual([400, 'bad_request'])
  expect(await (await req('GET', `${B}/${id}/wait?timeout=0`)).json()).toMatchObject({ space: { state: 'waiting' } })
  const ask = server.browser.snapshot().spaces[0]!.ask!.id
  const ui = `/api/v1/browser/spaces/${id}`
  // 명령 토큰으로는 화면의 경로를 부를 수 없고, 명령 쪽에는 그런 경로가 없다.
  for (const [path, body] of [
    ['answer', { ask, allow: true }],
    ['take', {}],
    ['return', {}],
  ] as const) {
    expect((await req('POST', `${ui}/${path}`, body)).status).toBe(401)
    expect((await req('POST', `${B}/${id}/${path}`, body)).status).toBe(404)
  }
  expect(fake.calls).toEqual([])
  const waiting = req('GET', `${B}/${id}/wait?timeout=5`)
  expect((await req('POST', `${ui}/answer`, { ask, allow: true }, TOKEN)).status).toBe(200)
  expect(await (await waiting).json()).toMatchObject({
    space: { state: 'agent' },
    answer: { kind: 'login', site: 'example.com' },
  })
  expect(fake.calls).toEqual([`copy me ${id} example.com`])
  expect((await req('POST', `${ui}/take`, {}, TOKEN)).status).toBe(200)
  expect(await code(await req('POST', `${B}/${id}/finish`, {}))).toEqual([409, 'user_in_control'])
  expect(await code(await req('POST', `${B}/${id}/handoff`, { reason: 'a' }))).toEqual([409, 'user_in_control'])
  expect((await req('POST', `${ui}/return`, {}, TOKEN)).status).toBe(200)
  expect((await req('POST', `${B}/${id}/finish`, { keep: true })).status).toBe(200)
  expect(server.browser.snapshot().spaces[0]).toMatchObject({ state: 'user', kept: true })
})

test('페이지를 띄울 수 없는 환경이면 쓸 수 없다고 답한다', async () => {
  const { req } = await rig(false)
  const r = await req('POST', B, { name: 'a' })
  expect([r.status, ((await r.json()) as { code: string }).code]).toEqual([503, 'browser_unavailable'])
})
