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

const FILE = '// 새 데몬'
const HASH = createHash('sha256').update(FILE).digest('hex')
const OURS = HASH.slice(0, 12)
const until = (f: () => void | Promise<void>) => vi.waitFor(f, { timeout: 8000, interval: 10 })

/** 앱에 든 데몬 파일이 있는 Pitter 서버에 app 버전의 데몬을 붙인다. */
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

test('앱에 든 것과 다른 버전이면 업데이트가 있다고 알린다', async () => {
  expect((await (await setup('000000000000')).summary())?.update).toBe('available')
  expect((await (await setup(OURS)).summary())?.update).toBeUndefined()
  // 원격으로 바꿀 수 없는 데몬(launcher 없이 켬)
  expect((await (await setup(undefined)).summary())?.update).toBe('manual')
  // 앱에 데몬 파일이 없으면 알리지 않는다.
  const none = await setup('000000000000', { daemonFile: join(tmpdir(), '없는-데몬.mjs') })
  expect((await none.summary())?.update).toBeUndefined()
  expect((await none.update()).status).toBe(400)
})

test('업데이트하면 파일과 해시를 보내고, 새 버전으로 다시 붙으면 끝난다', async () => {
  const { daemon, update, summary, logs } = await setup('000000000000')
  let done = false
  const result = update().then((r) => ((done = true), r))
  await until(() => expect(daemon.updates).toEqual([{ body: FILE, sha256: HASH }]))
  await until(async () => expect((await summary())?.update).toBe('updating'))
  // 두 번 눌러도 한 번만 보낸다.
  expect((await update()).status).toBe(400)
  expect(daemon.updates).toHaveLength(1)
  expect(done).toBe(false)
  daemon.state.app = OURS
  daemon.drop()
  expect((await result).status).toBe(200)
  expect(await summary()).toEqual({ state: 'connected' })
  expect(logs.join()).not.toContain(daemon.state.token)
})

test('앞 버전으로 되돌아왔으면 실패로 알린다', async () => {
  const { daemon, update, summary } = await setup('000000000000')
  const result = update()
  await until(() => expect(daemon.updates).toHaveLength(1))
  daemon.drop()
  const r = await result
  expect(r.status).toBe(400)
  expect(await r.json()).toMatchObject({ code: 'daemon_update_reverted' })
  // 다시 시도할 수 있다.
  expect((await summary())?.update).toBe('available')
})

test('앱에 든 데몬이 더 오래됐으면 업데이트 대신 앱이 오래됐다고 알린다', async () => {
  const old = await setup('000000000000', {}, { ours: 100, theirs: 200 })
  expect((await old.summary())?.update).toBe('app_older')
  const r = await old.update()
  expect(r.status).toBe(400)
  expect(await r.json()).toMatchObject({ code: 'daemon_update_older' })
  expect(old.daemon.updates).toEqual([])
  // 번호가 없는 앱은 번호가 있는 데몬보다 오래됐다.
  expect((await (await setup('000000000000', {}, { theirs: 200 })).summary())?.update).toBe('app_older')
  for (const builds of [{ ours: 200, theirs: 100 }, { ours: 200, theirs: 200 }, { ours: 200 }])
    expect((await (await setup('000000000000', {}, builds)).summary())?.update).toBe('available')
})

test('데몬이 더 오래된 파일이라고 거절하면 그렇게 알린다', async () => {
  const { daemon, update } = await setup('000000000000')
  daemon.state.updateStatus = 412
  expect(await (await update()).json()).toMatchObject({ code: 'daemon_update_older' })
})

test('새 버전이 켜졌는지 끝내 모르면 되돌아갔다고 하지 않는다', async () => {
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

test('데몬이 거절하면 이유와 함께 실패로 알린다', async () => {
  const { daemon, update, summary } = await setup('000000000000')
  daemon.state.updateStatus = 409
  const r = await update()
  expect(r.status).toBe(400)
  expect(await r.json()).toMatchObject({ code: 'daemon_update_failed', message: expect.stringContaining('409') })
  expect((await summary())?.update).toBe('available')
})

test('업데이트 중에 연결을 해제하면 바로 실패로 끝난다', async () => {
  const { daemon, update, api, hostId, summary } = await setup('000000000000')
  const result = update()
  await until(() => expect(daemon.updates).toHaveLength(1))
  await api(`/hosts/${hostId}/daemon`, 'DELETE')
  expect((await result).status).toBe(400)
  expect(await summary()).toBeUndefined()
})

test('업데이트 중에도 보던 터미널은 닫히지 않는다', async () => {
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

test('새 버전이 붙자마자 죽고 앞 버전으로 돌아오면 실패로 알린다', async () => {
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
