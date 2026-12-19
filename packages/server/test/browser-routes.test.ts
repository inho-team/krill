import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BrowserPage, RemoteStatus, ServerMessage } from '@krill/protocol'
import { afterEach, expect, test } from 'vitest'
import WebSocket from 'ws'
import { startKrillServer } from '../src/index.js'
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
  const server = await startKrillServer({
    dataDir: mkdtempSync(join(tmpdir(), 'krill-browser-srv-')),
    sessionToken: TOKEN,
    port: 0,
    externalPort: 0,
    tailscale: async (args) => (args[0] === 'status' ? JSON.stringify({ Self: { DNSName: 'mac.tail1.ts.net.' } }) : ''),
    orca: fakeOrca().deps,
    log: () => {},
    ...(withHost ? { browser: fake.host } : {}),
  })
  close = server.close
  const call = async <T>(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = { authorization: `Bearer ${TOKEN}` },
    base = server.url,
  ) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: r.status, headers: r.headers, body: (await r.json().catch(() => ({}))) as T }
  }
  return { server, fake, call }
}

/** 받은 메시지를 모은다. until이 참이 되면 끝난다. */
function listen(url: string, headers: Record<string, string> = {}) {
  const got: ServerMessage[] = []
  const ws = new WebSocket(url, { headers })
  ws.on('message', (m) => got.push(JSON.parse(String(m)) as ServerMessage))
  return { got, ws, opened: new Promise((r) => ws.once('open', r)) }
}
const P = '/api/v1/browser/pages'

test('로컬 화면은 탭을 열고 옮기고 닫으며, 바뀐 목록을 WebSocket으로 받는다', async () => {
  const { server, fake, call } = await rig()
  const l = listen(`${server.url.replace('http', 'ws')}/api/v1/ws?token=${TOKEN}`)
  await l.opened
  await expect
    .poll(() => l.got.filter((m) => m.type === 'browser.changed'))
    .toEqual([{ v: 1, type: 'browser.changed', available: true, pages: [], spaces: [] }])
  const opened = await call<BrowserPage>('POST', P, { url: 'example.com' })
  expect(opened).toMatchObject({ status: 200, body: { id: 'me-p1', url: 'https://example.com/' } })
  await expect
    .poll(() => l.got.filter((m) => m.type === 'browser.changed').at(-1))
    .toMatchObject({ pages: [{ id: 'me-p1' }] })
  expect((await call('POST', `${P}/me-p1/navigate`, { url: 'example.org' })).status).toBe(200)
  expect((await call('POST', `${P}/me-p1/back`)).status).toBe(200)
  expect((await call('POST', `${P}/me-p1/reload`)).status).toBe(200)
  expect((await call('DELETE', `${P}/me-p1`)).status).toBe(200)
  expect(fake.calls).toEqual([
    'open me-p1 user https://example.com/',
    'navigate me-p1 https://example.org/',
    'back me-p1',
    'reload me-p1',
    'close me-p1',
  ])
  l.ws.close()
})

test('거절 이유를 코드로 답한다', async () => {
  const { server, call } = await rig()
  expect(await call('POST', P, { url: 'example.com' }, {})).toMatchObject({ status: 401 })
  expect(await call('POST', P, { url: 'file:///etc/hosts' })).toMatchObject({ status: 400, body: { code: 'bad_url' } })
  expect(await call('POST', P, { url: server.url })).toMatchObject({ status: 400, body: { code: 'blocked_url' } })
  expect(await call('POST', P, { nope: 1 })).toMatchObject({ status: 400, body: { code: 'bad_request' } })
  expect(await call('DELETE', `${P}/me-p9`)).toMatchObject({ status: 404, body: { code: 'page_closed' } })
})

test('호스트가 없는 환경은 쓸 수 없다고 답한다', async () => {
  const { call } = await rig(false)
  expect(await call('POST', P, { url: 'example.com' })).toMatchObject({
    status: 503,
    body: { code: 'browser_unavailable' },
  })
})

test('외부 포트의 등록한 기기에는 내 탭 목록도 경로도 없다', async () => {
  const { server, call } = await rig()
  const { body: st } = await call<RemoteStatus>('PATCH', '/api/v1/remote', { enabled: true })
  const ext = `http://127.0.0.1:${st.port}`
  const { body: c } = await call<{ code: string }>('POST', '/api/v1/remote/code')
  const paired = await call('POST', '/api/v1/pair', { code: c.code, name: 'iPhone' }, {}, ext)
  const cookie = (paired.headers.get('set-cookie') ?? '').split(';')[0]!
  expect((await call('GET', '/api/v1/hosts', undefined, { cookie }, ext)).status).toBe(200)
  expect((await call('POST', P, { url: 'example.com' }, { cookie }, ext)).status).toBe(404)
  const space = server.browser.createSpace('조사').id
  for (const path of ['take', 'return', 'answer'])
    expect((await call('POST', `/api/v1/browser/spaces/${space}/${path}`, {}, { cookie }, ext)).status).toBe(404)
  const l = listen(`${ext.replace('http', 'ws')}/api/v1/ws`, { cookie, origin: ext })
  await l.opened
  server.browser.openMine('example.com')
  server.browser.openPage(space, 'example.com')
  // 같은 소켓으로 뒤에 보낸 것이 왔으면 그 앞의 것도 이미 왔다.
  await call('POST', '/api/v1/tickets', { title: '표시' })
  await expect.poll(() => JSON.stringify(l.got)).toContain('표시')
  expect(l.got.some((m) => m.type === 'browser.changed')).toBe(false)
  l.ws.close()
})
