import { expect, onTestFinished, test, vi } from 'vitest'
import { fakeDaemon, session } from './fake-daemon.js'
import { screen, startTestServer } from './helpers.js'

test('데스크톱과 폰이 같은 Pitter 터미널을 함께 쓰고, 폰이 떠나면 크기가 돌아온다', async () => {
  const daemon = await fakeDaemon()
  const { server, auth } = await startTestServer({
    listWorktrees: async () => ({
      truncated: false,
      worktrees: [{ id: 'wt-1', repoId: 'repo-1', branch: 'main', path: 'C:\\p', isMain: true }],
    }),
  })
  onTestFinished(async () => {
    await server.close()
    await daemon.stop()
  })
  const api = async (path: string, method: string, body: object) =>
    (await fetch(`${server.url}/api/v1${path}`, { method, headers: auth, body: JSON.stringify(body) })).json()
  const { id: hostId } = (await api('/hosts', 'POST', { name: 'win', pairingCode: 'x' })) as { id: string }
  const [desk, phone] = [await screen(server.url), await screen(server.url)]
  await api(`/hosts/${hostId}/daemon`, 'PUT', { code: daemon.codeText() })
  const hosts = () => desk.ofType('hosts.changed').at(-1)?.hosts[0]
  await vi.waitFor(() => expect(hosts()).toMatchObject({ daemon: { state: 'connected' } }))

  desk.send({ type: 'terminal.open', reqId: 'r1', hostId, worktreeId: 'wt-1' })
  const { terminalId } = await vi.waitFor(() => {
    const [m] = desk.ofType('terminal.opened')
    if (!m) throw new Error('아직')
    return m
  })
  expect(terminalId).toBe('krill:s1')
  const ref = { hostId, terminalId }
  desk.send({ type: 'terminal.attach', reqId: 'r2', ...ref, cols: 110, rows: 30 })
  await vi.waitFor(() => expect(desk.ofType('terminal.snapshot')).toHaveLength(1))
  // 크기를 먼저 맞춘 뒤 스냅샷을 받는다.
  expect(desk.ofType('terminal.snapshot')[0]).toMatchObject({ cols: 110, rows: 30, answered: true })
  expect(desk.ofType('terminal.snapshot')[0]).not.toHaveProperty('gap')
  phone.send({ type: 'terminal.attach', reqId: 'r3', ...ref, cols: 40, rows: 20, phone: true })
  await vi.waitFor(() => expect(phone.ofType('terminal.snapshot').at(-1)).toMatchObject({ cols: 40, rows: 20 }))
  expect(desk.ofType('terminal.fit').at(-1)).toMatchObject({ mode: 'phone', cols: 40 })

  phone.send({ type: 'terminal.input', ...ref, data: '가' })
  await vi.waitFor(() => expect(daemon.got).toContainEqual({ type: 'input', id: 's1', data: '가' }))
  daemon.send({ type: 'data', id: 's1', data: '출력' })
  for (const s of [desk, phone]) await vi.waitFor(() => expect(s.ofType('terminal.data').at(-1)?.data).toBe('출력'))

  phone.ws.close()
  desk.send({ type: 'terminal.restore', ...ref })
  await vi.waitFor(() => expect(daemon.state.sessions[0]).toMatchObject({ cols: 110, rows: 30 }))
  // 폰 크기일 때도, 돌아온 뒤에도 데스크톱은 그 크기의 스냅샷을 받는다.
  await vi.waitFor(() => expect(desk.ofType('terminal.snapshot').map((m) => m.cols)).toEqual([110, 40, 110]))
  desk.send({ type: 'terminal.close', reqId: 'r4', ...ref })
  await vi.waitFor(() => expect(desk.ofType('terminal.closed')).toMatchObject([{ reqId: 'r4' }]))
  expect(daemon.state.sessions).toEqual([])
  expect(desk.ofType('error')).toEqual([])
})

test('데몬 터미널의 에이전트가 화면과 알림에 나가고, 끊겼다 돌아와도 또 알리지 않는다', async () => {
  const daemon = await fakeDaemon()
  const { server, auth } = await startTestServer()
  onTestFinished(async () => {
    await server.close()
    await daemon.stop()
  })
  const api = async (path: string, method: string, body: object) =>
    (await fetch(`${server.url}/api/v1${path}`, { method, headers: auth, body: JSON.stringify(body) })).json()
  const { id: hostId } = (await api('/hosts', 'POST', { name: 'win', pairingCode: 'x' })) as { id: string }
  const desk = await screen(server.url)
  const show = (state: 'working' | 'blocked') => {
    daemon.state.sessions = [session('s1', { agent: { state, app: 'codex', at: 1 } })]
    daemon.send({ type: 'sessions', sessions: daemon.state.sessions })
  }
  const agents = () =>
    desk
      .ofType('agents.changed')
      .at(-1)
      ?.sessions.map((s) => [s.terminalId, s.status])
  await api(`/hosts/${hostId}/daemon`, 'PUT', { code: daemon.codeText() })
  await vi.waitFor(() => expect(daemon.sockets.size).toBe(1))
  show('working')
  await vi.waitFor(() => expect(agents()).toEqual([['krill:s1', 'working']]))
  show('blocked')
  await vi.waitFor(() => expect(desk.ofType('alert').map((m) => m.alert.kind)).toEqual(['needsYou']))

  daemon.drop()
  await vi.waitFor(() => expect(agents()).toEqual([]))
  await vi.waitFor(() => expect(agents()).toEqual([['krill:s1', 'attention']]), 5000)
  expect(desk.ofType('alert')).toHaveLength(1)
})
