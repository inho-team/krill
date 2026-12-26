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

test('registers with a code and attaches again after a server restart', async () => {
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

test('sends neither the code nor the token to an address outside the tailnet', async () => {
  const { daemon, links } = await setup()
  const l = links()
  for (const address of ['192.168.0.2', '8.8.8.8', '100.63.0.1', '100.128.0.1', '10.0.0.1'])
    await expect(l.link('h1', daemon.codeText(address))).rejects.toMatchObject({ code: 'not_tailnet' })
  await expect(l.link('h1', 'orca://pair?x')).rejects.toMatchObject({ code: 'bad_code' })
})

test('gives the reason when the code is wrong or the daemon is off, and leaves the previous connection alone', async () => {
  const { daemon, links } = await setup()
  const l = links()
  await l.link('h1', daemon.codeText())
  const wrong = daemon.codeText().replace(daemon.state.code, 'other')
  await expect(l.link('h1', wrong)).rejects.toMatchObject({ code: 'refused' })
  expect(l.get('h1')).toBeDefined()
  await daemon.stop()
  await expect(l.link('h1', daemon.codeText())).rejects.toMatchObject({ code: 'unreachable' })
})

test("removing the connection also revokes the daemon's token, even when the daemon is off", async () => {
  const { daemon, store, links } = await setup()
  const l = links()
  await l.link('h1', daemon.codeText())
  await l.unlink('h1')
  expect(daemon.state.token).toBe('revoked')
  expect(l.get('h1')).toBeUndefined()
  expect(store.daemons.list()).toEqual([])
  daemon.state.token = 'again'
  await l.link('h1', daemon.codeText())
  await daemon.stop()
  await l.unlink('h1')
  expect(store.daemons.list()).toEqual([])
})

test('connecting through the local window API shows in the device state, and deleting the device deletes it too', async () => {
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
  expect((await put('missing', daemon.codeText())).status).toBe(404)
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
  await until(() => expect(daemon.state.token).toBe('revoked'))
  expect(logs.join()).not.toContain('good-token')
})

const SCREEN = { platform: 'darwin', screen: { enabled: false } }

test('turning on the screen in the local window changes daemon.screen in the device state', async () => {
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
  expect((await put('{"enabled":"on"}')).status).toBe(400)
  expect(daemon.screenPuts).toEqual([])
  expect(await (await put('{"enabled":true}')).json()).toEqual({ ok: true })
  expect(daemon.screenPuts).toEqual([{ enabled: true }])
  await vi.waitFor(async () => expect(await daemonOf()).toMatchObject({ screen: { enabled: true } }))
  expect((await daemonOf()) as object).not.toHaveProperty('terminals')
  expect((await api('/hosts/missing/daemon/screen', { method: 'PUT', body: '{"enabled":true}' })).status).toBe(404)
  expect(logs.join()).not.toContain('good-token')
})

test('when the daemon cannot be reached, keeps the screen state and gives daemon_screen_failed', async () => {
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
  // The same whether the daemon refuses or cannot be reached at all.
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
