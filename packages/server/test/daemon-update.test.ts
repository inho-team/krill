import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HostSummary } from '@pitter/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { DaemonLinks } from '../src/hosts/daemon-links.js'
import { openStore } from '../src/storage/store.js'
import { fakeDaemon, session } from './fake-daemon.js'
import { screen, startTestServer } from './helpers.js'

const FILE = '// new daemon'
const HASH = createHash('sha256').update(FILE).digest('hex')
const OURS = HASH.slice(0, 12)
const until = (f: () => void | Promise<void>) => vi.waitFor(f, { timeout: 8000, interval: 10 })

/** Attaches a daemon of the app version to a Pitter server that has the daemon file from the app. */
async function setup(
  app: string | undefined,
  over: { daemonFile?: string } = {},
  builds: { ours?: number; theirs?: number } = {},
) {
  const daemonFile = join(mkdtempSync(join(tmpdir(), 'krill-app-')), 'daemon.mjs')
  writeFileSync(daemonFile, builds.ours ? `// krill-daemon build=${builds.ours}\n${FILE}` : FILE)
  const daemon = await fakeDaemon()
  daemon.state.app = app
  daemon.state.build = builds.theirs
  const { server, auth, logs } = await startTestServer({}, { daemonFile, ...over })
  onTestFinished(async () => {
    await server.close()
    await daemon.stop()
  })
  const api = (path: string, method = 'GET', body?: object) =>
    fetch(`${server.url}/api/v1${path}`, {
      method,
      headers: auth,
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
  const { id } = (await (await api('/hosts', 'POST', { name: 'win', pairingCode: 'x' })).json()) as { id: string }
  await api(`/hosts/${id}/daemon`, 'PUT', { code: daemon.codeText() })
  const summary = async () => ((await (await api('/hosts')).json()) as HostSummary[])[0]?.daemon
  await until(async () => expect((await summary())?.state).toBe('connected'))
  return { daemon, server, logs, hostId: id, api, summary, update: () => api(`/hosts/${id}/daemon/update`, 'POST') }
}

test('tells that there is an update when the version differs from the one in the app', async () => {
  expect((await (await setup('000000000000')).summary())?.update).toBe('available')
  expect((await (await setup(OURS)).summary())?.update).toBeUndefined()
  // A daemon that cannot be changed remotely (started without the launcher)
  expect((await (await setup(undefined)).summary())?.update).toBe('manual')
  // Says nothing when the app has no daemon file.
  const none = await setup('000000000000', { daemonFile: join(tmpdir(), 'missing-daemon.mjs') })
  expect((await none.summary())?.update).toBeUndefined()
  expect((await none.update()).status).toBe(400)
})

test('an update sends the file and the hash, and is done when the new version attaches', async () => {
  const { daemon, update, summary, logs } = await setup('000000000000')
  let done = false
  const result = update().then((r) => ((done = true), r))
  await until(() => expect(daemon.updates).toEqual([{ body: FILE, sha256: HASH }]))
  await until(async () => expect((await summary())?.update).toBe('updating'))
  // Pressing twice sends it only once.
  expect((await update()).status).toBe(400)
  expect(daemon.updates).toHaveLength(1)
  expect(done).toBe(false)
  daemon.state.app = OURS
  daemon.drop()
  expect((await result).status).toBe(200)
  expect(await summary()).toEqual({ state: 'connected' })
  expect(logs.join()).not.toContain(daemon.state.token)
})

test('reports a failure when it came back to the earlier version', async () => {
  const { daemon, update, summary } = await setup('000000000000')
  const result = update()
  await until(() => expect(daemon.updates).toHaveLength(1))
  daemon.drop()
  const r = await result
  expect(r.status).toBe(400)
  expect(await r.json()).toMatchObject({ code: 'daemon_update_reverted' })
  // It can be tried again.
  expect((await summary())?.update).toBe('available')
})

test('when the daemon in the app is older, says the app is old instead of offering an update', async () => {
  const old = await setup('000000000000', {}, { ours: 100, theirs: 200 })
  expect((await old.summary())?.update).toBe('app_older')
  const r = await old.update()
  expect(r.status).toBe(400)
  expect(await r.json()).toMatchObject({ code: 'daemon_update_older' })
  expect(old.daemon.updates).toEqual([])
  // An app without a number is older than a daemon with one.
  expect((await (await setup('000000000000', {}, { theirs: 200 })).summary())?.update).toBe('app_older')
  for (const builds of [{ ours: 200, theirs: 100 }, { ours: 200, theirs: 200 }, { ours: 200 }])
    expect((await (await setup('000000000000', {}, builds)).summary())?.update).toBe('available')
})

test('says so when the daemon refuses the file as older', async () => {
  const { daemon, update } = await setup('000000000000')
  daemon.state.updateStatus = 412
  expect(await (await update()).json()).toMatchObject({ code: 'daemon_update_older' })
})

test('does not say it went back when it never learns whether the new version started', async () => {
  const daemonFile = join(mkdtempSync(join(tmpdir(), 'krill-app-')), 'daemon.mjs')
  writeFileSync(daemonFile, FILE)
  const daemon = await fakeDaemon()
  daemon.state.app = '000000000000'
  const links = new DaemonLinks(
    openStore(mkdtempSync(join(tmpdir(), 'krill-links-'))),
    () => undefined,
    daemonFile,
    300,
  )
  onTestFinished(async () => {
    links.stop()
    await daemon.stop()
  })
  await links.link('h1', daemon.codeText())
  await until(() => expect(links.get('h1')?.state).toBe('connected'))
  await expect(links.update('h1')).rejects.toMatchObject({ code: 'update_timeout' })
})

test('reports a failure with the reason when the daemon refuses', async () => {
  const { daemon, update, summary } = await setup('000000000000')
  daemon.state.updateStatus = 409
  const r = await update()
  expect(r.status).toBe(400)
  expect(await r.json()).toMatchObject({ code: 'daemon_update_failed', message: expect.stringContaining('409') })
  expect((await summary())?.update).toBe('available')
})

test('ends as a failure at once when the connection is removed during an update', async () => {
  const { daemon, update, api, hostId, summary } = await setup('000000000000')
  const result = update()
  await until(() => expect(daemon.updates).toHaveLength(1))
  await api(`/hosts/${hostId}/daemon`, 'DELETE')
  expect((await result).status).toBe(400)
  expect(await summary()).toBeUndefined()
})

test('a watched terminal does not close during an update', async () => {
  const { daemon, server, hostId, update } = await setup('000000000000')
  daemon.state.sessions = [session('s1')]
  daemon.send({ type: 'sessions', sessions: daemon.state.sessions })
  const view = await screen(server.url)
  view.send({ type: 'terminal.attach', reqId: 'r1', hostId, terminalId: 'krill:s1', cols: 80, rows: 24 })
  await until(() => expect(view.ofType('terminal.snapshot')).toHaveLength(1))
  const result = update()
  await until(() => expect(daemon.updates).toHaveLength(1))
  daemon.state.app = OURS
  daemon.drop()
  expect((await result).status).toBe(200)
  await until(() => expect(view.ofType('terminal.snapshot').length).toBeGreaterThan(1))
  expect(view.ofType('terminal.ended')).toEqual([])
})

test('reports a failure when the new version dies right after attaching and the earlier one comes back', async () => {
  const { daemon, update } = await setup('000000000000')
  const result = update()
  await until(() => expect(daemon.updates).toHaveLength(1))
  const tries = daemon.tries()
  daemon.state.app = OURS
  daemon.drop()
  await until(() => expect(daemon.tries()).toBe(tries + 1))
  await until(() => expect(daemon.sockets.size).toBe(1))
  await new Promise((r) => setTimeout(r, 300))
  daemon.state.app = '000000000000'
  daemon.drop()
  const r = await result
  expect(r.status).toBe(400)
  expect(await r.json()).toMatchObject({ code: 'daemon_update_reverted' })
})
