import { expect, onTestFinished, test, vi } from 'vitest'
import { DaemonConnection } from '../src/hosts/daemon-connection.js'
import { toApiError } from '../src/shared/http.js'
import { fakeDaemon, session } from './fake-daemon.js'

const until = (f: () => void) => vi.waitFor(f, { timeout: 5000, interval: 10 })

async function open(over: { silenceMs?: number; token?: string } = {}) {
  const daemon = await fakeDaemon()
  const logs: string[] = []
  const conn = new DaemonConnection({
    address: '127.0.0.1',
    port: daemon.port,
    token: over.token ?? daemon.state.token,
    backoffMs: [20, 40],
    silenceMs: over.silenceMs ?? 5000,
    log: (l) => logs.push(l),
  })
  onTestFinished(async () => {
    conn.stop()
    await daemon.stop()
  })
  return { daemon, conn, logs }
}

function sink() {
  const got: unknown[] = []
  return {
    got,
    onSnapshot: (s: object) => got.push({ snapshot: s }),
    onData: (data: string) => got.push(data),
    onResize: (r: object) => got.push({ resize: r }),
    onEnd: (why: object) => got.push({ end: why }),
  }
}

test('once attached, gets the list and creates and watches a terminal', async () => {
  const { daemon, conn } = await open()
  let states = 0
  conn.on('state', () => states++)
  conn.start()
  expect(conn.state).toBe('connecting')
  await until(() => expect(conn.state).toBe('connected'))
  expect(conn.platform).toBe('win32')
  expect(states).toBe(1)
  const s = await conn.create({ cwd: 'C:\\p', worktreeId: 'w1', cols: 80, rows: 24 })
  await until(() => expect(conn.sessions).toEqual([s]))
  const v = sink()
  const stream = conn.open(s.id, v)
  await until(() => expect(v.got).toEqual([{ snapshot: expect.objectContaining({ answered: true, gap: false }) }]))
  daemon.send({ type: 'data', id: s.id, data: 'x' })
  daemon.send({ type: 'resized', id: s.id, cols: 60, rows: 20 })
  await until(() => expect(v.got.slice(1)).toEqual(['x', { resize: expect.objectContaining({ cols: 60, rows: 20 }) }]))
  conn.input(s.id, 'a')
  await conn.resize(s.id, 50, 10)
  stream.close()
  await until(() => expect(daemon.got.map((m) => m.type)).toEqual(['create', 'attach', 'input', 'resize', 'detach']))
  daemon.send({ type: 'data', id: s.id, data: 'late output' })
  await conn.closeSession(s.id)
  expect(v.got).not.toContain('late output')
  await expect(conn.create({ cwd: 'C:\\missing', cols: 80, rows: 24 })).rejects.toThrow('no such folder')
})

test('when disconnected, attaches again after a delay, and watched terminals get a new snapshot', async () => {
  const { daemon, conn } = await open()
  daemon.state.sessions = [session('s1')]
  conn.start()
  const v = sink()
  conn.open('s1', v)
  await until(() => expect(v.got).toHaveLength(1))
  await daemon.stop()
  await until(() => expect(conn).toMatchObject({ state: 'disconnected', reason: 'unreachable' }))
  expect(conn.sessions).toHaveLength(1)
  await daemon.restart()
  await until(() => expect(v.got).toHaveLength(2))
  expect(v.got[1]).toHaveProperty('snapshot')
  expect(conn).toMatchObject({ state: 'connected', reason: undefined })
})

test('input and creation fail while disconnected and are not delivered late', async () => {
  const { daemon, conn } = await open()
  daemon.state.sessions = [session('s1')]
  conn.start()
  await until(() => expect(conn.state).toBe('connected'))
  daemon.state.silent = true
  const waiting = conn.create({ cwd: 'C:\\p', cols: 80, rows: 24 }).catch((e: Error) => e.message)
  await until(() => expect(daemon.got).toHaveLength(1))
  await daemon.stop()
  expect(await waiting).toContain('Could not connect to the Pitter daemon')
  expect(() => conn.input('s1', 'rm -rf x')).toThrow('Could not connect to the Pitter daemon')
  await expect(conn.create({ cwd: 'C:\\p', cols: 80, rows: 24 })).rejects.toThrow(
    'Could not connect to the Pitter daemon',
  )
  await daemon.restart()
  await until(() => expect(conn.state).toBe('connected'))
  expect(daemon.got).toHaveLength(1)
})

test('drops a connection that has gone silent and attaches again', async () => {
  const { daemon, conn } = await open({ silenceMs: 150 })
  conn.start()
  await until(() => expect(conn.state).toBe('connected'))
  for (let i = 0; i < 6; i++) {
    daemon.ping()
    await new Promise((r) => setTimeout(r, 50))
  }
  expect(daemon.tries()).toBe(1)
  await until(() => expect(daemon.tries()).toBeGreaterThan(1))
})

test('does not try again once revoked', async () => {
  const { daemon, conn } = await open({ token: 'old-token' })
  conn.start()
  await until(() => expect(conn).toMatchObject({ state: 'disconnected', reason: 'unauthorized' }))
  await new Promise((r) => setTimeout(r, 150))
  expect(daemon.tries()).toBe(1)
  const other = await open()
  other.conn.start()
  await until(() => expect(other.conn.state).toBe('connected'))
  other.daemon.closeSockets(4401)
  await until(() => expect(other.conn.reason).toBe('unauthorized'))
})

test('reports a finished or missing terminal as ended', async () => {
  const { daemon, conn } = await open()
  daemon.state.sessions = [session('s1', { alive: false, exitCode: 0, gap: true })]
  conn.start()
  const [dead, none] = [sink(), sink()]
  conn.open('s1', dead)
  conn.open('missing', none)
  await until(() => expect(none.got).toEqual([{ end: { reason: 'end' } }]))
  expect(dead.got).toEqual([{ snapshot: expect.objectContaining({ gap: true }) }, { end: { reason: 'end' } }])
})

test('does not pass over an unknown message silently', async () => {
  const { daemon, conn, logs } = await open()
  conn.start()
  await until(() => expect(conn.state).toBe('connected'))
  daemon.raw(JSON.stringify({ type: 'new feature', secret: 'secret' }))
  await until(() => expect(logs.join()).toContain('new feature'))
  expect(logs.join()).not.toContain('secret')
  await until(() => expect(daemon.tries()).toBeGreaterThan(1))
})

test('a screen that attached again does not get old output that came before the first snapshot', async () => {
  const { daemon, conn } = await open()
  daemon.state.sessions = [session('s1')]
  conn.start()
  const old = sink()
  const stream = conn.open('s1', old)
  await until(() => expect(old.got).toHaveLength(1))
  // Output the daemon sent before handling the new request arrives ahead of the new screen.
  daemon.state.silent = true
  stream.close()
  const v = sink()
  conn.open('s1', v)
  await until(() => expect(daemon.got.filter((m) => m.type === 'attach')).toHaveLength(2))
  daemon.send({ type: 'data', id: 's1', data: '\x1b[6n' })
  daemon.send({ type: 'resized', id: 's1', cols: 40, rows: 20 })
  daemon.send({ type: 'snapshot', id: 's1', serialized: 'new screen', cols: 40, rows: 20, gap: false })
  daemon.send({ type: 'data', id: 's1', data: 'next' })
  await until(() => expect(v.got).toContain('next'))
  expect(v.got).toEqual([{ snapshot: expect.objectContaining({ serialized: 'new screen' }) }, 'next'])
})

test('screens get the reason of a failed request next to the original code and message', async () => {
  const { daemon, conn } = await open()
  const failed = (work: Promise<unknown>) =>
    work.then(
      () => undefined,
      (e: unknown) => toApiError(e).body,
    )
  const create = { cwd: 'C:\\p', cols: 80, rows: 24 }
  expect(await failed(conn.create(create))).toMatchObject({ code: 'internal', daemonFailure: 'unreachable' })
  conn.start()
  await until(() => expect(conn.state).toBe('connected'))
  daemon.state.refuseSize = true
  expect(await failed(conn.resize('s1', 1, 1))).toEqual({
    code: 'internal',
    message: 'bad size',
    daemonFailure: 'bad_size',
  })
  // A daemon from before the reason was added.
  expect(await failed(conn.create({ ...create, cwd: 'C:\\missing' }))).toEqual({
    code: 'internal',
    message: 'no such folder',
    daemonFailure: 'failed',
  })
  expect(toApiError(new Error('x')).body).toEqual({ code: 'internal', message: 'x' })
})
