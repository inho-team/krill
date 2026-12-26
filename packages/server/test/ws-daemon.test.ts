import { expect, onTestFinished, test, vi } from 'vitest'
import { fakeDaemon, session } from './fake-daemon.js'
import { screen, startTestServer } from './helpers.js'

test('a desktop and a phone share the same Pitter terminal, and the size returns when the phone leaves', async () => {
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
    if (!m) throw new Error('not yet')
    return m
  })
  expect(terminalId).toBe('krill:s1')
  const ref = { hostId, terminalId }
  desk.send({ type: 'terminal.attach', reqId: 'r2', ...ref, cols: 110, rows: 30 })
  await vi.waitFor(() => expect(desk.ofType('terminal.snapshot')).toHaveLength(1))
  // The size is fitted first and then the snapshot arrives.
  expect(desk.ofType('terminal.snapshot')[0]).toMatchObject({ cols: 110, rows: 30, answered: true })
  expect(desk.ofType('terminal.snapshot')[0]).not.toHaveProperty('gap')
  phone.send({ type: 'terminal.attach', reqId: 'r3', ...ref, cols: 40, rows: 20, phone: true })
  await vi.waitFor(() => expect(phone.ofType('terminal.snapshot').at(-1)).toMatchObject({ cols: 40, rows: 20 }))
  expect(desk.ofType('terminal.fit').at(-1)).toMatchObject({ mode: 'phone', cols: 40 })

  phone.send({ type: 'terminal.input', ...ref, data: 'é' })
  await vi.waitFor(() => expect(daemon.got).toContainEqual({ type: 'input', id: 's1', data: 'é' }))
  daemon.send({ type: 'data', id: 's1', data: 'output' })
  for (const s of [desk, phone]) await vi.waitFor(() => expect(s.ofType('terminal.data').at(-1)?.data).toBe('output'))

  phone.ws.close()
  desk.send({ type: 'terminal.restore', ...ref })
  await vi.waitFor(() => expect(daemon.state.sessions[0]).toMatchObject({ cols: 110, rows: 30 }))
  // Both at the phone size and after returning, the desktop gets a snapshot of that size.
  await vi.waitFor(() => expect(desk.ofType('terminal.snapshot').map((m) => m.cols)).toEqual([110, 40, 110]))
  desk.send({ type: 'terminal.close', reqId: 'r4', ...ref })
  await vi.waitFor(() => expect(desk.ofType('terminal.closed')).toMatchObject([{ reqId: 'r4' }]))
  expect(daemon.state.sessions).toEqual([])
  expect(desk.ofType('error')).toEqual([])
})

test('an agent in a daemon terminal reaches the screen and the alerts, and does not alert again after a disconnect and return', async () => {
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
