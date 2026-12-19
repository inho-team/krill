import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { ClientMessage, type HostSummary, type ServerMessage } from '@krill/protocol'
import { WebSocketServer, type WebSocket } from 'ws'
import type { HostsService } from './hosts-service.js'
import { sameToken, toApiError } from './http.js'
import { InputQueue } from './input-queue.js'
import type { OrcaDeps } from './orca-deps.js'
import type { TerminalRelay, Viewer } from './terminal-relay.js'

export type WsOptions = {
  hosts: HostsService
  relay: TerminalRelay
  deps: OrcaDeps
  sessionToken: string
  allowedOrigins: () => string[]
  clientId: string
  log: (line: string) => void
}

/** /api/v1/ws 업그레이드를 받는다. 세션 토큰(쿼리)과 Origin(브라우저가 보낼 때)을 확인한다. */
export function createWsHandler(opts: WsOptions) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 })

  const reject = (socket: Duplex, status: number, text: string) => {
    socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
    socket.destroy()
  }

  const handleUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    if (url.pathname !== '/api/v1/ws') return reject(socket, 404, 'Not Found')
    if (!sameToken(url.searchParams.get('token') ?? undefined, opts.sessionToken))
      return reject(socket, 401, 'Unauthorized')
    const origin = req.headers.origin
    if (origin !== undefined && !opts.allowedOrigins().includes(origin)) {
      opts.log(`WebSocket 거절: 다른 출처 ${origin}`)
      return reject(socket, 403, 'Forbidden')
    }
    wss.handleUpgrade(req, socket, head, (ws) => session(ws))
  }

  const session = (ws: WebSocket) => {
    const send = (m: ServerMessage) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m))
    }
    const viewer: Viewer = { send, bufferedAmount: () => ws.bufferedAmount }
    const inputs = new Map<string, InputQueue>()
    const onHosts = (hosts: HostSummary[]) => send({ v: 1, type: 'hosts.changed', hosts })
    const onTree = (hostId: string) => send({ v: 1, type: 'tree.changed', hostId })
    opts.hosts.on('hosts', onHosts)
    opts.hosts.on('tree', onTree)
    onHosts(opts.hosts.summaries())

    const fail = (e: unknown, reqId?: string) => {
      const { body } = toApiError(e)
      send({ v: 1, type: 'error', ...(reqId ? { reqId } : {}), ...body })
    }

    ws.on('message', (raw) => {
      let parsed: ClientMessage
      try {
        const r = ClientMessage.safeParse(JSON.parse(String(raw)))
        if (!r.success) throw new Error(r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; '))
        parsed = r.data
      } catch (e) {
        send({ v: 1, type: 'error', code: 'bad_request', message: `모르는 메시지: ${(e as Error).message}` })
        return
      }
      void handle(parsed).catch((e) => fail(e, 'reqId' in parsed ? parsed.reqId : undefined))
    })

    const handle = async (m: ClientMessage) => {
      switch (m.type) {
        case 'terminal.open': {
          const { handle } = await opts.deps.createTerminal(opts.hosts.connection(m.hostId), m.worktreeId, m.title)
          send({ v: 1, type: 'terminal.opened', reqId: m.reqId, hostId: m.hostId, terminalId: handle })
          return
        }
        case 'terminal.attach':
          await opts.relay.attach(viewer, m.hostId, m.terminalId, m.cols, m.rows)
          return
        case 'terminal.input': {
          const k = `${m.hostId}\u0000${m.terminalId}`
          let q = inputs.get(k)
          if (!q) {
            const conn = opts.hosts.connection(m.hostId)
            q = new InputQueue(
              (data) => opts.deps.sendInput(conn, m.terminalId, data, opts.clientId),
              (e) => fail(e),
            )
            inputs.set(k, q)
          }
          q.push(m.data)
          return
        }
        case 'terminal.resize':
          await opts.deps.updateViewport(opts.hosts.connection(m.hostId), m.terminalId, m.cols, m.rows, opts.clientId)
          return
        case 'terminal.detach':
          opts.relay.detach(viewer, m.hostId, m.terminalId)
          return
        case 'terminal.close':
          opts.relay.detach(viewer, m.hostId, m.terminalId)
          await opts.deps.closeTerminal(opts.hosts.connection(m.hostId), m.terminalId)
          return
      }
    }

    ws.on('close', () => {
      opts.hosts.off('hosts', onHosts)
      opts.hosts.off('tree', onTree)
      opts.relay.detachAll(viewer)
    })
  }

  return { handleUpgrade, close: () => wss.close() }
}
