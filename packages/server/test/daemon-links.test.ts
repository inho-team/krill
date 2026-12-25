import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { DaemonLinks } from '../src/hosts/daemon-links.js'
import { openStore } from '../src/storage/store.js'
import { fakeDaemon } from './fake-daemon.js'
import { startTestServer } from './helpers.js'

const until = (f: () => void) => vi.waitFor(f, { timeout: 5000, interval: 10 })

async function setup() {
  const daemon = await fakeDaemon()
  const store = openStore(mkdtempSync(join(tmpdir(), 'krill-links-')))
  const logs: string[] = []
  const links = () => {
    const l = new DaemonLinks(store, (line) => logs.push(line))
    onTestFinished(() => l.stop())
    return l
  }
  onTestFinished(async () => {
    await daemon.stop()
    store.close()
  })
  return { daemon, store, logs, links }
}

test('코드로 등록하고, 서버를 다시 켜도 붙는다', async () => {
  const { daemon, logs, links } = await setup()
  const first = links()
  await first.link('h1', daemon.codeText())
  await until(() => expect(first.get('h1')?.state).toBe('connected'))
  expect(first.get('h2')).toBeUndefined()
  first.stop()
  const second = links()
  second.start()
  await until(() => expect(second.get('h1')?.state).toBe('connected'))
  for (const secret of [daemon.state.code, daemon.state.token]) expect(logs.join()).not.toContain(secret)
})

test('테일넷이 아닌 주소에는 코드도 토큰도 보내지 않는다', async () => {
  const { daemon, links } = await setup()
  const l = links()
  for (const address of ['192.168.0.2', '8.8.8.8', '100.63.0.1', '100.128.0.1', '10.0.0.1'])
    await expect(l.link('h1', daemon.codeText(address))).rejects.toMatchObject({ code: 'not_tailnet' })
  await expect(l.link('h1', 'orca://pair?x')).rejects.toMatchObject({ code: 'bad_code' })
})

test('코드가 틀렸거나 데몬이 꺼져 있으면 이유를 알리고, 전 연결은 그대로 둔다', async () => {
  const { daemon, links } = await setup()
  const l = links()
  await l.link('h1', daemon.codeText())
  const wrong = daemon.codeText().replace(daemon.state.code, 'other')
  await expect(l.link('h1', wrong)).rejects.toMatchObject({ code: 'refused' })
  expect(l.get('h1')).toBeDefined()
  await daemon.stop()
  await expect(l.link('h1', daemon.codeText())).rejects.toMatchObject({ code: 'unreachable' })
})

test('연결을 해제하면 데몬의 토큰도 해제한다. 데몬이 꺼져 있어도 된다', async () => {
  const { daemon, store, links } = await setup()
  const l = links()
  await l.link('h1', daemon.codeText())
  await l.unlink('h1')
  expect(daemon.state.token).toBe('해제됨')
  expect(l.get('h1')).toBeUndefined()
  expect(store.daemons.list()).toEqual([])
  daemon.state.token = 'again'
  await l.link('h1', daemon.codeText())
  await daemon.stop()
  await l.unlink('h1')
  expect(store.daemons.list()).toEqual([])
})

test('로컬 창 API로 연결하면 기기 상태에 보이고, 기기를 지우면 함께 지운다', async () => {
  const daemon = await fakeDaemon()
  const { server, auth, logs } = await startTestServer()
  onTestFinished(async () => {
    await server.close()
    await daemon.stop()
  })
  const api = (path: string, init: RequestInit = {}) => fetch(`${server.url}/api/v1${path}`, { ...init, headers: auth })
  const host = (await (
    await api('/hosts', { method: 'POST', body: JSON.stringify({ name: 'win', pairingCode: 'x' }) })
  ).json()) as { id: string }
  const put = (id: string, code: string) =>
    api(`/hosts/${id}/daemon`, { method: 'PUT', body: JSON.stringify({ code }) })
  expect((await put('없음', daemon.codeText())).status).toBe(404)
  const bad = await put(host.id, 'krill-daemon://1.1.1.1:1/secret-code')
  expect(bad.status).toBe(400)
  const body = await bad.text()
  expect(JSON.parse(body)).toMatchObject({ code: 'daemon_not_tailnet' })
  expect(body).not.toContain('secret-code')
  expect((await put(host.id, daemon.codeText())).status).toBe(200)
  await vi.waitFor(async () => {
    const [h] = (await (await api('/hosts')).json()) as object[]
    expect(h).toMatchObject({ daemon: { state: 'connected' } })
  })
  expect((await api(`/hosts/${host.id}`, { method: 'DELETE' })).status).toBe(200)
  await until(() => expect(daemon.state.token).toBe('해제됨'))
  expect(logs.join()).not.toContain('good-token')
})

const SCREEN = { platform: 'darwin', screen: { enabled: false } }

test('로컬 창에서 화면을 켜면 기기 상태의 daemon.screen이 바뀐다', async () => {
  const daemon = await fakeDaemon(SCREEN)
  const { server, auth, logs } = await startTestServer()
  onTestFinished(async () => {
    await server.close()
    await daemon.stop()
  })
  const api = (path: string, init: RequestInit = {}) => fetch(`${server.url}/api/v1${path}`, { ...init, headers: auth })
  const host = (await (
    await api('/hosts', { method: 'POST', body: JSON.stringify({ name: 'mac', pairingCode: 'x' }) })
  ).json()) as { id: string }
  await api(`/hosts/${host.id}/daemon`, { method: 'PUT', body: JSON.stringify({ code: daemon.codeText() }) })
  const daemonOf = async () => ((await (await api('/hosts')).json()) as { daemon?: object }[])[0]!.daemon
  await vi.waitFor(async () =>
    expect(await daemonOf()).toMatchObject({ state: 'connected', screen: { enabled: false } }),
  )
  const put = (body: string) => api(`/hosts/${host.id}/daemon/screen`, { method: 'PUT', body })
  expect((await put('{"enabled":"켜"}')).status).toBe(400)
  expect(daemon.screenPuts).toEqual([])
  expect(await (await put('{"enabled":true}')).json()).toEqual({ ok: true })
  expect(daemon.screenPuts).toEqual([{ enabled: true }])
  await vi.waitFor(async () => expect(await daemonOf()).toMatchObject({ screen: { enabled: true } }))
  expect((await daemonOf()) as object).not.toHaveProperty('terminals')
  expect((await api('/hosts/없음/daemon/screen', { method: 'PUT', body: '{"enabled":true}' })).status).toBe(404)
  expect(logs.join()).not.toContain('good-token')
})

test('데몬에 닿지 않으면 화면 상태를 바꾸지 않고 daemon_screen_failed를 준다', async () => {
  const daemon = await fakeDaemon(SCREEN)
  const { server, auth } = await startTestServer()
  onTestFinished(async () => {
    await server.close()
    await daemon.stop()
  })
  const api = (path: string, init: RequestInit = {}) => fetch(`${server.url}/api/v1${path}`, { ...init, headers: auth })
  const host = (await (
    await api('/hosts', { method: 'POST', body: JSON.stringify({ name: 'mac', pairingCode: 'x' }) })
  ).json()) as { id: string }
  await api(`/hosts/${host.id}/daemon`, { method: 'PUT', body: JSON.stringify({ code: daemon.codeText() }) })
  const daemonOf = async () => ((await (await api('/hosts')).json()) as { daemon?: object }[])[0]!.daemon
  await vi.waitFor(async () => expect(await daemonOf()).toMatchObject({ screen: { enabled: false } }))
  const put = () => api(`/hosts/${host.id}/daemon/screen`, { method: 'PUT', body: '{"enabled":true}' })
  // 데몬이 거절해도, 아예 닿지 않아도 같다.
  daemon.state.screenStatus = 503
  let res = await put()
  expect(res.status).toBe(400)
  expect(await res.json()).toMatchObject({ code: 'daemon_screen_failed' })
  daemon.state.screenStatus = 200
  await daemon.stop()
  res = await put()
  expect(res.status).toBe(400)
  expect(await res.json()).toMatchObject({ code: 'daemon_screen_failed' })
  expect(await daemonOf()).toMatchObject({ screen: { enabled: false } })
})
