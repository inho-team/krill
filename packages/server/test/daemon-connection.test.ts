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

test('붙으면 목록을 받고 터미널을 만들고 본다', async () => {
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
  conn.input(s.id, '가')
  await conn.resize(s.id, 50, 10)
  stream.close()
  await until(() => expect(daemon.got.map((m) => m.type)).toEqual(['create', 'attach', 'input', 'resize', 'detach']))
  daemon.send({ type: 'data', id: s.id, data: '늦은 출력' })
  await conn.closeSession(s.id)
  expect(v.got).not.toContain('늦은 출력')
  await expect(conn.create({ cwd: 'C:\\없는', cols: 80, rows: 24 })).rejects.toThrow('폴더가 없다')
})

test('끊기면 간격을 두고 다시 붙고, 보던 터미널은 새 스냅샷을 받는다', async () => {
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

test('끊긴 동안의 입력과 만들기는 실패하고, 뒤늦게 전달되지 않는다', async () => {
  const { daemon, conn } = await open()
  daemon.state.sessions = [session('s1')]
  conn.start()
  await until(() => expect(conn.state).toBe('connected'))
  daemon.state.silent = true
  const waiting = conn.create({ cwd: 'C:\\p', cols: 80, rows: 24 }).catch((e: Error) => e.message)
  await until(() => expect(daemon.got).toHaveLength(1))
  await daemon.stop()
  expect(await waiting).toContain('Pitter 데몬에 연결할 수 없다')
  expect(() => conn.input('s1', 'rm -rf x')).toThrow('Pitter 데몬에 연결할 수 없다')
  await expect(conn.create({ cwd: 'C:\\p', cols: 80, rows: 24 })).rejects.toThrow('Pitter 데몬에 연결할 수 없다')
  await daemon.restart()
  await until(() => expect(conn.state).toBe('connected'))
  expect(daemon.got).toHaveLength(1)
})

test('소식이 끊긴 연결은 버리고 다시 붙는다', async () => {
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

test('해제되면 다시 시도하지 않는다', async () => {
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

test('끝났거나 없는 터미널은 끝으로 알린다', async () => {
  const { daemon, conn } = await open()
  daemon.state.sessions = [session('s1', { alive: false, exitCode: 0, gap: true })]
  conn.start()
  const [dead, none] = [sink(), sink()]
  conn.open('s1', dead)
  conn.open('없음', none)
  await until(() => expect(none.got).toEqual([{ end: { reason: 'end' } }]))
  expect(dead.got).toEqual([{ snapshot: expect.objectContaining({ gap: true }) }, { end: { reason: 'end' } }])
})

test('모르는 메시지는 조용히 넘기지 않는다', async () => {
  const { daemon, conn, logs } = await open()
  conn.start()
  await until(() => expect(conn.state).toBe('connected'))
  daemon.raw(JSON.stringify({ type: '새 기능', secret: '비밀' }))
  await until(() => expect(logs.join()).toContain('새 기능'))
  expect(logs.join()).not.toContain('비밀')
  await until(() => expect(daemon.tries()).toBeGreaterThan(1))
})

test('다시 붙은 화면은 첫 스냅샷보다 먼저 온 옛 출력을 받지 않는다', async () => {
  const { daemon, conn } = await open()
  daemon.state.sessions = [session('s1')]
  conn.start()
  const old = sink()
  const stream = conn.open('s1', old)
  await until(() => expect(old.got).toHaveLength(1))
  // 데몬이 새 요청을 처리하기 전에 보낸 출력이 새 화면 앞에 닿는다.
  daemon.state.silent = true
  stream.close()
  const v = sink()
  conn.open('s1', v)
  await until(() => expect(daemon.got.filter((m) => m.type === 'attach')).toHaveLength(2))
  daemon.send({ type: 'data', id: 's1', data: '\x1b[6n' })
  daemon.send({ type: 'resized', id: 's1', cols: 40, rows: 20 })
  daemon.send({ type: 'snapshot', id: 's1', serialized: '새 화면', cols: 40, rows: 20, gap: false })
  daemon.send({ type: 'data', id: 's1', data: '다음' })
  await until(() => expect(v.got).toContain('다음'))
  expect(v.got).toEqual([{ snapshot: expect.objectContaining({ serialized: '새 화면' }) }, '다음'])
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
    message: '크기가 잘못됐다',
    daemonFailure: 'bad_size',
  })
  // A daemon from before the reason was added.
  expect(await failed(conn.create({ ...create, cwd: 'C:\\없는' }))).toEqual({
    code: 'internal',
    message: '폴더가 없다',
    daemonFailure: 'failed',
  })
  expect(toApiError(new Error('x')).body).toEqual({ code: 'internal', message: 'x' })
})
