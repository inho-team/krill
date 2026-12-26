import type { WindowsShell } from '@pitter/protocol'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { FromDaemon, ToDaemon, type ScreenInfo, type Session } from '@pitter/daemon/protocol'
import { WebSocketServer, type WebSocket } from 'ws'

export type TestShells = {
  posixShells?: string[]
  supportsWslDistro?: boolean
  windowsShells?: WindowsShell[]
}

/** A fake daemon for tests. Formats are checked with the same definitions as the real one. */
export async function fakeDaemon(
  over: {
    windowsShells?: WindowsShell[]
    platform?: string
    terminals?: boolean
    screen?: ScreenInfo
    /** Takes the screen connection attached to /v1/screen. Without it, that path is handled as a control connection too. */
    onScreen?: (ws: WebSocket) => void
  } = {},
) {
  const got: ToDaemon[] = []
  const state = {
    shells: {} as TestShells,
    token: 'good-token',
    code: 'good-code',
    sessions: [] as Session[],
    refuse: undefined as string | undefined,
    silent: false,
    refuseSize: false,
    /** Does not send the list after creating. The real daemon may also send the answer first. */
    holdList: false,
    app: undefined as string | undefined,
    build: undefined as number | undefined,
    updateStatus: 202,
    /** The screen state sent with hello. Without it, it is a daemon without the screen module. */
    screen: over.screen,
    /** The status code given to PUT /v1/screen */
    screenStatus: 200,
    /** If false, hello says that it does not take terminals. */
    terminals: over.terminals,
  }
  const screenPuts: { enabled: boolean }[] = []
  const updates: { body: string; sha256: string }[] = []
  const sockets = new Set<WebSocket>()
  let tries = 0
  const send = (m: FromDaemon, to: Iterable<WebSocket> = sockets) => {
    for (const ws of to) ws.send(JSON.stringify(FromDaemon.parse(m)))
  }
  const http = createServer(async (req, res) => {
    let body = ''
    for await (const c of req) body += String(c)
    if (req.method === 'POST' && req.url === '/v1/claim') {
      const ok = (JSON.parse(body) as { code: string }).code === state.code
      return void res.writeHead(ok ? 200 : 403).end(JSON.stringify(ok ? { id: 'c1', token: state.token } : {}))
    }
    if (req.method === 'POST' && req.url === '/v1/update') {
      if (req.headers.authorization !== `Bearer ${state.token}`) return void res.writeHead(401).end('{}')
      updates.push({ body, sha256: String(req.headers['x-krill-sha256']) })
      return void res.writeHead(state.updateStatus).end('{}')
    }
    if (req.method === 'PUT' && req.url === '/v1/screen') {
      if (req.headers.authorization !== `Bearer ${state.token}`) return void res.writeHead(401).end('{}')
      screenPuts.push(JSON.parse(body) as { enabled: boolean })
      if (state.screenStatus !== 200) return void res.writeHead(state.screenStatus).end('{}')
      const { enabled } = screenPuts.at(-1)!
      state.screen = { ...state.screen, enabled }
      send({ type: 'screen', screen: state.screen })
      return void res.writeHead(200).end(JSON.stringify(state.screen))
    }
    if (req.method === 'DELETE' && req.headers.authorization === `Bearer ${state.token}`) {
      state.token = 'revoked'
      return void res.writeHead(200).end('{}')
    }
    res.writeHead(404).end()
  })
  const wss = new WebSocketServer({ noServer: true, autoPong: true })
  http.on('upgrade', (req, socket, head) => {
    tries++
    const status = req.headers.authorization !== `Bearer ${state.token}` ? '401 Unauthorized' : state.refuse
    if (status) return void socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
    if (over.onScreen && req.url === '/v1/screen') return void wss.handleUpgrade(req, socket, head, over.onScreen)
    wss.handleUpgrade(req, socket, head, (ws) => {
      sockets.add(ws)
      ws.on('close', () => sockets.delete(ws))
      ws.on('message', (raw) => {
        const m = ToDaemon.parse(JSON.parse(String(raw)))
        got.push(m)
        if (state.silent) return
        if (m.type === 'create') {
          if (m.cwd.includes('missing'))
            return send({ type: 'reply', reqId: m.reqId, ok: false, message: 'no such folder' })
          const s = session(`s${state.sessions.length + 1}`, m)
          state.sessions.push(s)
          send({ type: 'reply', reqId: m.reqId, ok: true, session: s }, [ws])
          if (!state.holdList) send({ type: 'sessions', sessions: state.sessions })
        } else if (m.type === 'attach') {
          const s = state.sessions.find((x) => x.id === m.id)
          if (!s) return send({ type: 'gone', id: m.id }, [ws])
          const { cols, rows, gap } = s
          send({ type: 'snapshot', id: s.id, serialized: `screen ${s.id}`, cols, rows, gap }, [ws])
          if (!s.alive) send({ type: 'exit', id: s.id, ...(s.exitCode === undefined ? {} : { exitCode: 0 }) }, [ws])
        } else if (m.type === 'resize') {
          if (state.refuseSize)
            return send({ type: 'reply', reqId: m.reqId, ok: false, message: 'bad size', failure: 'bad_size' }, [ws])
          const s = state.sessions.find((x) => x.id === m.id)!
          Object.assign(s, { cols: m.cols, rows: m.rows })
          send({ type: 'resized', id: m.id, cols: m.cols, rows: m.rows })
          send({ type: 'reply', reqId: m.reqId, ok: true }, [ws])
        } else if (m.type === 'close') {
          state.sessions = state.sessions.filter((x) => x.id !== m.id)
          send({ type: 'exit', id: m.id })
          send({ type: 'reply', reqId: m.reqId, ok: true }, [ws])
          send({ type: 'sessions', sessions: state.sessions })
        }
      })
      const platform = over.platform ?? 'win32'
      const app = { ...(state.app ? { app: state.app } : {}), ...(state.build ? { build: state.build } : {}) }
      const hello = {
        ...state.shells,
        ...(state.terminals === false ? { terminals: false } : {}),
        ...(state.screen ? { screen: state.screen } : {}),
      }
      send({ type: 'hello', v: 1, platform, ...app, ...hello, sessions: state.sessions }, [ws])
    })
  })
  const listen = (port: number) => new Promise<void>((r) => http.listen(port, '127.0.0.1', r))
  await listen(0)
  const port = (http.address() as AddressInfo).port
  const drop = () => sockets.forEach((ws) => ws.terminate())
  return {
    port,
    got,
    state,
    updates,
    screenPuts,
    send,
    sockets,
    tries: () => tries,
    drop,
    ping: () => sockets.forEach((ws) => ws.ping()),
    raw: (text: string) => sockets.forEach((ws) => ws.send(text)),
    closeSockets: (code: number) => sockets.forEach((ws) => ws.close(code)),
    codeText: (address = '127.0.0.1') => `krill-daemon://${address}:${port}/${state.code}`,
    stop: async () => {
      drop()
      http.closeAllConnections()
      await new Promise((r) => http.close(r))
    },
    restart: () => listen(port),
  }
}

export const session = (id: string, over: Partial<Session> = {}): Session => ({
  id,
  pid: 1,
  cwd: 'C:\\p\\krill',
  shell: 'powershell.exe',
  title: 'PowerShell',
  createdAt: '2026-12-19T00:00:00.000Z',
  alive: true,
  gap: false,
  cols: 80,
  rows: 24,
  ...(over.worktreeId ? { worktreeId: over.worktreeId } : {}),
  ...pick(over),
})

function pick({ cwd, cols, rows, alive, gap, title, exitCode, agent }: Partial<Session>): Partial<Session> {
  return Object.fromEntries(
    Object.entries({ cwd, cols, rows, alive, gap, title, exitCode, agent }).filter(([, v]) => v !== undefined),
  )
}
