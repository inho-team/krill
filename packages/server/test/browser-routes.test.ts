import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  BROWSER_PREFS,
  UNLOCK_HEADER,
  type BrowserMine,
  type BrowserPage,
  type RemoteStatus,
  type ServerMessage,
  type Unlocked,
} from '@pitter/protocol'
import { afterEach, expect, test, vi } from 'vitest'
import { BrowserScreens } from '../src/browser/browser-screen.js'
import WebSocket from 'ws'
import { startPitterServer } from '../src/index.js'
import { fakeBrowser } from './fake-browser.js'
import { fakeOrca } from './fake-orca.js'
import { TOKEN } from './helpers.js'

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})

async function rig(withHost = true, orca = fakeOrca().deps) {
  const fake = fakeBrowser()
  const dataDir = mkdtempSync(join(tmpdir(), 'krill-browser-srv-'))
  const started = await startPitterServer({
    dataDir,
    sessionToken: TOKEN,
    port: 0,
    externalPort: 0,
    tailscale: async (args) => (args[0] === 'status' ? JSON.stringify({ Self: { DNSName: 'mac.tail1.ts.net.' } }) : ''),
    orca,
    log: () => {},
    ...(withHost ? { browser: fake.host } : {}),
  })
  const server = { ...started, dataDir }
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

/** Collects received messages. Ends when until becomes true. */
function listen(url: string, headers: Record<string, string> = {}) {
  const got: ServerMessage[] = []
  const ws = new WebSocket(url, { headers })
  ws.on('message', (m) => got.push(JSON.parse(String(m)) as ServerMessage))
  return { got, ws, opened: new Promise((r) => ws.once('open', r)) }
}
const P = '/api/v1/browser/pages'

test('a local screen opens, moves and closes tabs, and gets the changed list over WebSocket', async () => {
  const { server, fake, call } = await rig()
  const l = listen(`${server.url.replace('http', 'ws')}/api/v1/ws?token=${TOKEN}`)
  await l.opened
  await expect
    .poll(() => l.got.filter((m) => m.type === 'browser.changed'))
    .toEqual([
      {
        v: 1,
        type: 'browser.changed',
        available: true,
        prefs: BROWSER_PREFS,
        profiles: [],
        pages: [],
        spaces: [],
        downloads: [],
        search: 'google',
      },
    ])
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

test('find, search, browsing history and downloads are handled by routes', async () => {
  const { server, fake, call } = await rig()
  server.browser.openMine('example.com')
  fake.events.state('me-p1', { title: 'Example', loading: false })
  expect(await call('POST', `${P}/me-p1/act`, { do: 'find', text: 'sky' })).toMatchObject({
    status: 200,
    body: { active: 1, total: 3 },
  })
  expect((await call('POST', `${P}/me-p1/act`, { do: 'launch' })).status).toBe(400)
  expect((await call('PUT', '/api/v1/browser/search', { engine: 'bing' })).status).toBe(200)
  expect((await call('POST', `${P}/me-p1/navigate`, { url: 'sky color' })).status).toBe(400)
  expect((await call('POST', `${P}/me-p1/navigate`, { url: 'sky color', typed: true })).status).toBe(200)
  expect(fake.calls.at(-1)).toMatch(/^navigate me-p1 https:\/\/www\.bing\.com\/search/)
  const H = '/api/v1/browser/history'
  expect(await call('GET', `${H}?q=${encodeURIComponent('Example')}`)).toMatchObject({
    body: { visits: [{ url: 'https://example.com/' }] },
  })
  await call('DELETE', `${H}?url=${encodeURIComponent('https://example.com/')}`)
  expect((await call('GET', H)).body).toEqual({ visits: [] })
  fake.events.downloads([{ id: 'd1', name: 'a', received: 1, total: 1, state: 'done' }])
  expect((await call('POST', '/api/v1/browser/downloads/d1', { do: 'reveal' })).status).toBe(200)
  expect((await call('POST', '/api/v1/browser/downloads/d2', { do: 'reveal' })).status).toBe(409)
  await call('DELETE', `${P}/me-p1`)
  expect((await call('POST', '/api/v1/browser/reopen')).body).toMatchObject({ page: { id: 'me-p2' } })
})

test('a phone cannot do things that touch the Mac window or files, even in a space it took over', async () => {
  const { server, fake, call } = await rig()
  const { from } = await phone(call)
  const { id } = server.browserAgents.create({ name: 'Research' })
  const p = server.browser.openPage(id, 'https://example.com/')
  await server.browserAgents.take(id, true)
  for (const body of [{ do: 'devtools' }, { do: 'external' }, { do: 'trust' }, { do: 'view', id: 'tablet' }])
    expect((await from('POST', `${P}/${p.id}/act`, body)).status).toBe(400)
  expect((await from('POST', `${P}/${p.id}/act`, { do: 'forward' })).status).toBe(200)
  expect(fake.calls.filter((c) => c.startsWith('act'))).toEqual([`act ${p.id} {"do":"forward"}`])
})

test('answers the reason for a refusal as a code', async () => {
  const { server, call } = await rig()
  expect(await call('POST', P, { url: 'example.com' }, {})).toMatchObject({ status: 401 })
  expect(await call('POST', P, { url: 'file:///etc/hosts' })).toMatchObject({ status: 400, body: { code: 'bad_url' } })
  expect(await call('POST', P, { url: server.url })).toMatchObject({ status: 400, body: { code: 'blocked_url' } })
  // The port where commands from other devices arrive is Pitter's too.
  expect(await call('POST', P, { url: 'http://127.0.0.1:47803/' })).toMatchObject({
    status: 400,
    body: { code: 'blocked_url' },
  })
  expect(await call('POST', P, { nope: 1 })).toMatchObject({ status: 400, body: { code: 'bad_request' } })
  expect(await call('DELETE', `${P}/me-p9`)).toMatchObject({ status: 404, body: { code: 'page_closed' } })
})

test('a failed page action keeps its code and message and adds the reason', async () => {
  const { fake, call } = await rig()
  await call('POST', P, { url: 'https://a.example/' })
  fake.events.state('me-p1', { url: 'https://a.example/', loading: false })
  // The page changes while the next element is being read.
  fake.inspected = {
    on: () => () => {},
    send: async (method, params) => {
      if (method === 'Page.getFrameTree')
        return { frameTree: { frame: { id: 'f', loaderId: 'l', url: 'https://a.example/' } } }
      if (method === 'Page.createIsolatedWorld') return { executionContextId: 1 }
      if (method === 'DOM.resolveNode')
        return (params as { backendNodeId: number }).backendNodeId === 1 ? { object: { objectId: 'o' } } : {}
      if (method === 'Runtime.callFunctionOn') return { result: { objectId: 'next' } }
      if (method === 'DOM.describeNode') return { node: { backendNodeId: 2 } }
      return {}
    },
  }
  expect(await call('POST', `${P}/me-p1/pick/step`, { from: 'f:1', to: 'parent' })).toMatchObject({
    status: 500,
    body: { code: 'internal', message: 'Could not read the picked element', browserFailure: 'stale_ref' },
  })
})

test('answers that it is unavailable where there is no host', async () => {
  const { call } = await rig(false)
  expect(await call('POST', P, { url: 'example.com' })).toMatchObject({
    status: 503,
    body: { code: 'browser_unavailable' },
  })
})

/** Opens the external port and registers one phone. */
async function phone(call: Awaited<ReturnType<typeof rig>>['call']) {
  const { body: st } = await call<RemoteStatus>('PATCH', '/api/v1/remote', { enabled: true })
  const ext = `http://127.0.0.1:${st.port}`
  const { body: c } = await call<{ code: string }>('POST', '/api/v1/remote/code')
  const paired = await call('POST', '/api/v1/pair', { code: c.code, name: 'iPhone' }, {}, ext)
  const cookie = (paired.headers.get('set-cookie') ?? '').split(';')[0]!
  const from = <T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    call<T>(method, path, body, { cookie, ...headers }, ext)
  return { ext, cookie, from }
}
const S = '/api/v1/browser/spaces'

test('a phone cannot see, open or move my tabs', async () => {
  const { server, fake, call } = await rig()
  const { ext, cookie, from } = await phone(call)
  server.browser.openMine('example.com')
  fake.calls.length = 0
  for (const [method, path, body] of [
    ['POST', P, { url: 'example.com' }],
    ['POST', `${P}/me-p1/navigate`, { url: 'example.org' }],
    ['POST', `${P}/me-p1/back`],
    ['POST', `${P}/me-p1/reload`],
    ['DELETE', `${P}/me-p1`],
    ['POST', '/api/v1/browser/login/reset'],
    ['POST', `${P}/me-p1/pick`],
    ['POST', `${P}/me-p1/pick/step`, { from: 'f:1', to: 'parent' }],
    ['POST', `${P}/me-p1/pick/at`, { x: 0.5, y: 0.5 }],
    ['PUT', `${P}/me-p1/marks`, { marks: [] }],
    ['POST', `${P}/me-p1/act`, { do: 'forward' }],
    ['GET', '/api/v1/browser/history'],
    ['DELETE', '/api/v1/browser/history'],
    ['POST', '/api/v1/browser/reopen'],
    ['PUT', '/api/v1/browser/search', { engine: 'bing' }],
    ['POST', '/api/v1/browser/downloads/d1', { do: 'reveal' }],
  ] as const)
    expect((await from(method, path, body)).status).toBe(404)
  expect(fake.calls).toEqual([])
  const l = listen(`${ext.replace('http', 'ws')}/api/v1/ws`, { cookie, origin: ext })
  await l.opened
  fake.events.login('locked')
  fake.events.state('me-p1', { title: 'secret title' })
  server.browserAgents.create({ name: 'Research' })
  const last = () => l.got.filter((m) => m.type === 'browser.changed').at(-1)
  await expect.poll(() => last()?.spaces.length).toBe(1)
  expect(last()).toEqual({ v: 1, type: 'browser.changed', available: true, pages: [], spaces: [expect.anything()] })
  expect(JSON.stringify(l.got)).not.toMatch(/secret title|me-p1|locked/)
  l.ws.close()
})

test('a phone takes a space over remotely, moves it, gives it back, answers and finishes', async () => {
  const { server, fake, call } = await rig()
  const { from } = await phone(call)
  const agents = server.browserAgents
  const { id } = agents.create({ name: 'Research' })
  server.browser.openPage(id, 'example.com')
  const page = `${id}-p1`
  fake.calls.length = 0
  expect((await from('POST', `${P}/${page}/reload`)).status).toBe(404)
  // Whatever the phone writes, it takes over as a remote.
  expect((await from('POST', `${S}/${id}/take`, { remote: false })).status).toBe(200)
  expect(server.browser.snapshot().spaces[0]).toMatchObject({ state: 'user', remote: true })
  expect((await from('POST', `${P}/${page}/navigate`, { url: 'example.org' })).status).toBe(200)
  expect((await from('POST', `${P}/${page}/back`)).status).toBe(200)
  expect((await from('POST', `${P}/${page}/reload`)).status).toBe(200)
  expect(fake.calls).toEqual([
    `control ${id} remote`,
    `navigate ${page} https://example.org/`,
    `back ${page}`,
    `reload ${page}`,
  ])
  expect((await from('POST', `${S}/${id}/return`, {})).status).toBe(200)
  agents.handoff(id, 'log in')
  const ask = server.browser.snapshot().spaces[0]!.ask!.id
  expect((await from('POST', `${S}/${id}/answer`, { ask, allow: true })).status).toBe(200)
  expect(server.browser.snapshot().spaces[0]).toMatchObject({ state: 'user', remote: true })
  expect((await from('DELETE', `${S}/${id}`)).status).toBe(200)
  expect(server.browser.snapshot().spaces).toEqual([])
})

test('a late request from the phone after the Mac took over changes neither the page nor who is in control', async () => {
  const { server, fake, call } = await rig()
  const { from } = await phone(call)
  const { id } = server.browserAgents.create({ name: 'Research' })
  server.browser.openPage(id, 'example.com')
  await from('POST', `${S}/${id}/take`, {})
  await call('POST', `${S}/${id}/take`)
  fake.calls.length = 0
  const page = `${P}/${id}-p1`
  for (const [path, body] of [
    [`${page}/navigate`, { url: 'example.org' }],
    [`${page}/back`],
    [`${page}/reload`],
    [`${S}/${id}/return`, {}],
  ] as const)
    expect(await from('POST', path, body)).toMatchObject({ status: 409, body: { code: 'elsewhere' } })
  expect(fake.calls).toEqual([])
  expect(server.browser.snapshot().spaces[0]).toMatchObject({ state: 'user' })
  expect((await call('POST', `${page}/reload`)).status).toBe(200)
})

test('a local screen takes over saying whether it is the Mac window or an ordinary browser', async () => {
  const { server, call } = await rig()
  const { id } = server.browserAgents.create({ name: 'Research' })
  const remote = () => server.browser.snapshot().spaces[0]!.remote
  await call('POST', `${S}/${id}/take`)
  expect(remote()).toBeUndefined()
  await call('POST', `${S}/${id}/take`, { remote: true })
  expect(remote()).toBe(true)
  expect((await call('POST', `${S}/${id}/take`, { remote: 1 })).status).toBe(400)
})

const MINE = '/api/v1/browser/mine'
const PIN = '482913'

test('only a phone with the admin lock open sees and borrows my tabs, and other phones do not know about that tab', async () => {
  const { server, fake, call } = await rig()
  const a = await phone(call)
  const b = await phone(call)
  server.browser.openMine('example.com')
  const list = async (p: typeof a, headers?: Record<string, string>) =>
    (await p.from<BrowserMine>('GET', MINE, undefined, headers)).body
  expect(await list(a)).toEqual({ available: true, pages: [], here: [], locked: true })
  for (const [method, path, body] of [
    ['POST', MINE, { url: 'example.org' }],
    ['POST', `${MINE}/reopen`],
    ['POST', `${MINE}/me-p1/take`],
    ['DELETE', `${MINE}/me-p1`],
  ] as const)
    expect(await a.from(method, path, body), path).toMatchObject({ status: 403, body: { code: 'locked' } })

  await call('PUT', '/api/v1/admin-lock/pin', { pin: PIN })
  const { token } = (await a.from<Unlocked>('POST', '/api/v1/unlock/pin', { pin: PIN })).body
  const open = { [UNLOCK_HEADER]: token }
  expect((await list(a, open)).pages.map((p) => p.id)).toEqual(['me-p1'])
  // The unlock ticket belongs to that phone.
  expect(await list(b, open)).toMatchObject({ pages: [], locked: true })
  // Even with the lock open, it cannot move a tab before borrowing it.
  expect((await a.from('POST', `${P}/me-p1/navigate`, { url: 'example.org' }, open)).status).toBe(404)
  expect((await a.from('POST', `${MINE}/me-p1/take`, undefined, open)).status).toBe(200)

  // After borrowing, it works without the ticket.
  expect(await list(a)).toMatchObject({ here: ['me-p1'], pages: [{ id: 'me-p1', remote: true }] })
  expect((await a.from('POST', `${P}/me-p1/navigate`, { url: 'example.org' })).status).toBe(200)
  expect((await a.from('POST', `${P}/me-p1/act`, { do: 'forward' })).status).toBe(200)
  expect((await a.from('POST', `${P}/me-p1/act`, { do: 'devtools' })).status).toBe(400)
  expect((await b.from('POST', `${P}/me-p1/navigate`, { url: 'evil.example' })).status).toBe(404)
  for (const [path, body] of [
    ['at', { x: 0.5, y: 0.5 }],
    ['step', { from: 'f:1', to: 'parent' }],
  ] as const)
    expect((await b.from('POST', `${P}/me-p1/pick/${path}`, body)).status).toBe(404)
  expect((await a.from('POST', `${P}/me-p1/pick/at`, { x: 2, y: 0 })).status).toBe(400)
  expect((await b.from('POST', `${MINE}/me-p1/return`)).status).toBe(404)
  expect((await b.from('DELETE', `${MINE}/me-p1`)).status).toBe(403)
  expect(fake.calls).not.toContain('navigate me-p1 https://evil.example/')

  expect((await a.from('POST', `${MINE}/me-p1/return`)).status).toBe(200)
  expect(await list(a)).toMatchObject({ here: [], pages: [] })
  expect(fake.calls.at(-1)).toBe('reclaim me-p1')
})

test('a lent tab returns when the computer takes it, the PIN changes or the registration is revoked', async () => {
  const { server, call } = await rig()
  const a = await phone(call)
  await call('PUT', '/api/v1/admin-lock/pin', { pin: PIN })
  const unlock = async (pin: string) => ({
    [UNLOCK_HEADER]: (await a.from<Unlocked>('POST', '/api/v1/unlock/pin', { pin })).body.token,
  })
  const lent = () => server.browser.snapshot().pages.some((p) => p.remote)
  const { page } = (await a.from<{ page: BrowserPage }>('POST', MINE, { url: 'example.com' }, await unlock(PIN))).body
  expect(page).toMatchObject({ url: 'https://example.com/', remote: true })
  expect((await a.from('POST', `${P}/${page.id}/reclaim`)).status).toBe(404)
  expect((await call('POST', `${P}/${page.id}/reclaim`)).status).toBe(200)
  await expect.poll(lent).toBe(false)

  await a.from('POST', `${MINE}/${page.id}/take`, undefined, await unlock(PIN))
  expect(lent()).toBe(true)
  await call('PUT', '/api/v1/admin-lock/pin', { pin: '905271' })
  await expect.poll(lent).toBe(false)

  await a.from('POST', `${MINE}/${page.id}/take`, undefined, await unlock('905271'))
  expect(lent()).toBe(true)
  const { body } = await call<{ id: string }[]>('GET', '/api/v1/devices')
  await call('DELETE', `/api/v1/devices/${body[0]!.id}`)
  await expect.poll(lent).toBe(false)
})

test('only the local window and registered phones get the screen stream, and revoking cuts it at once', async () => {
  const { server, call } = await rig()
  const { ext, cookie } = await phone(call)
  const { id } = server.browserAgents.create({ name: 'Research' })
  server.browser.openPage(id, 'example.com')
  server.browser.openMine('example.com')
  const at = (base: string, page: string, query = '') =>
    `${base.replace('http', 'ws')}/api/v1/browser-ws?page=${encodeURIComponent(page)}${query}`
  const open = (url: string, headers: Record<string, string> = {}) =>
    new Promise<{ status: number; closed?: Promise<number> }>((done) => {
      const ws = new WebSocket(url, { headers })
      const closed = new Promise<number>((r) => ws.once('close', r))
      ws.once('open', () => done({ status: 101, closed }))
      ws.once('unexpected-response', (_q, r) => done({ status: r.statusCode! }))
      ws.once('error', () => {})
    })
  const page = `${id}-p1`
  expect((await open(at(server.url, page))).status).toBe(401)
  const cli = JSON.parse(readFileSync(join(server.dataDir, 'cli.json'), 'utf8')) as { token: string }
  expect((await open(at(server.url, page, `&token=${cli.token}`))).status).toBe(401)
  expect((await open(at(ext, page, `&token=${TOKEN}`), { origin: ext })).status).toBe(401)
  expect((await open(at(ext, page), { cookie, origin: 'https://evil.example' })).status).toBe(403)
  expect((await open(at(server.url, page, `&token=${TOKEN}`))).status).toBe(101)
  expect(await (await open(at(ext, 'me-p1'), { cookie, origin: ext })).closed).toBe(4404)
  // The marks for a screen that answers the cursor and one that can upload files come in the address.
  const attach = vi.spyOn(BrowserScreens.prototype, 'attach')
  await open(at(ext, page, '&cursor=1'), { cookie, origin: ext })
  await open(at(ext, page, '&files=1'), { cookie, origin: ext })
  const ok = await open(at(ext, page), { cookie, origin: ext })
  expect(ok.status).toBe(101)
  expect(attach.mock.calls.map(([, v, device]) => [v.arrives, v.files, !!device])).toEqual([
    [true, false, true],
    [false, true, true],
    [false, false, true],
  ])
  attach.mockRestore()
  const { body } = await call<{ id: string }[]>('GET', '/api/v1/devices')
  await call('DELETE', `/api/v1/devices/${body[0]!.id}`)
  expect(await ok.closed).toBe(4401)
})

test('sends a picked element to the chat exactly as the text seen on screen, with the picture', async () => {
  const orca = fakeOrca()
  const { call } = await rig(true, orca.deps)
  const added = await call<{ id: string }>('POST', '/api/v1/hosts', {
    name: 'Test device',
    pairingCode: 'orca://pair?x',
  })
  const hostId = added.body.id
  await expect.poll(() => orca.statusSubs.length).toBe(1)
  orca.statusSubs[0]!.sink.onSnapshot([
    { hostId, sessionId: 's1', agent: 'claude', title: 'Chat', status: 'idle', updatedAt: 1 } as never,
  ])
  const body = { hostId, sessionId: 's1', text: 'Please reduce the margin\n\nMaterial' }
  const send = (b: object) => call<{ code?: string }>('POST', '/api/v1/browser/send', b)
  const did = () => orca.agentCalls.filter((c) => ['send', 'upload'].includes(c.method)).map((c) => c.args)
  expect((await send(body)).status).toBe(200)
  expect(did()).toEqual([['s1', 0, body.text]])
  // If orca cannot take a picture, the text is not sent either.
  expect(await send({ ...body, images: ['AAAA'] })).toMatchObject({ status: 409, body: { code: 'no_images' } })
  expect(did()).toHaveLength(1)
  Object.assign(orca.conns[0]!.state, { capabilities: ['agent-session.attachments.v1'] })
  await expect.poll(async () => (await send({ ...body, images: ['AAAA'] })).status).toBe(200)
  expect(did().slice(1)).toEqual([
    [{ sessionId: 's1', name: 'pitter-page-1.png', base64: 'AAAA' }],
    ['s1', 5, body.text, ['/store/el.png']],
  ])
  expect(await send({ ...body, sessionId: 'missing' })).toMatchObject({ status: 404, body: { code: 'session_gone' } })
  expect((await send({ ...body, extra: 1 })).status).toBe(400)
  // A registered phone sends the same way.
  const { ext, from } = await phone(call)
  expect((await from('POST', '/api/v1/browser/send', body)).status).toBe(200)
  expect(did()).toHaveLength(4)
  expect((await call('POST', '/api/v1/browser/send', body, {}, ext)).status).toBe(401)
})

test('closing the server with a screen attached does not let a leftover timer read a deleted space', async () => {
  const { server, fake } = await rig()
  const { id } = server.browserAgents.create({ name: 'Research' })
  server.browser.openPage(id, 'example.com')
  const ws = new WebSocket(
    `${server.url.replace('http', 'ws')}/api/v1/browser-ws?page=${encodeURIComponent(`${id}-p1`)}&token=${TOKEN}`,
  )
  await new Promise((r) => ws.once('open', r))
  ws.on('error', () => {})
  // When the space changes, the screen sets a redraw timer.
  server.browser.openPage(id, 'example.org')
  // Lets the redraw timer run while waiting for cleanup after the space is deleted (the order seen when CI was slow).
  const drop = fake.host.dropSpace
  fake.host.dropSpace = async (sid) => {
    await new Promise((r) => setTimeout(r, 500))
    return drop(sid)
  }
  const errors: unknown[] = []
  const caught = (e: unknown) => void errors.push(e)
  process.on('uncaughtException', caught)
  try {
    await server.close()
    close = undefined
    await new Promise((r) => setTimeout(r, 300))
  } finally {
    process.off('uncaughtException', caught)
  }
  expect(errors).toEqual([])
})
