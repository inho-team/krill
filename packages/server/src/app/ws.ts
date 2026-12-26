import type { WsOptions, WsIdentity } from './ws-options.js'
import { terminalImages } from '../terminals/terminal-images.js'
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import {
  type Alert,
  ClientMessage,
  type AgentSummary,
  type BrowserSnapshot,
  type ComputerSnapshot,
  type HostSummary,
  type KnowledgeServerMessage,
  type NotesSnapshot,
  type ServerMessage,
  type TeamsSnapshot,
  type TicketsSnapshot,
  type SceneSnapshot,
  type VideoSnapshot,
  type WorkflowsSnapshot,
} from '@pitter/protocol'
import { WebSocketServer, type WebSocket } from 'ws'
import { terminalWatches } from '../terminals/terminal-live.js'
import { terminalConversation } from '../terminals/terminal-chat.js'
import { handleAgent } from './agent-ws.js'
export { resumeCommand } from './agent-ws.js'
import { deviceSocket } from '../devices/device-ws.js'
import { browserSocket } from '../browser/browser-ws.js'
import { sameToken, toApiError } from '../shared/http.js'
import { InputQueue } from '../terminals/input-queue.js'
import { type FitEvent } from '../terminals/phone-fit.js'
import type { Viewer } from '../terminals/terminal-relay.js'
import { isPitterTerminal, isSshTerminal } from '../shared/terminal-id.js'
import { screenSocket } from '../computer/screen-ws.js'
export type { WsOptions, WsIdentity } from './ws-options.js'

/** Local window: the session token in the query. */
export const sessionTokenAuth =
  (token: string) =>
  (_req: IncomingMessage, url: URL): WsIdentity | undefined =>
    sameToken(url.searchParams.get('token') ?? undefined, token) ? { kind: 'local' } : undefined

/**
 * Accepts upgrades on /api/v1/ws, /api/v1/device-ws, /api/v1/browser-ws and /api/v1/screen-ws. All four routes
 * check authentication (local token or device cookie) and Origin (when a browser sends it) the same way, and all are closed with 4401 when the device is revoked.
 */
export function createWsHandler(opts: WsOptions) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 })
  // Revoking a device disconnects its open screens.
  const deviceSockets = new Map<string, Set<WebSocket>>()

  // Daemon connections made for each screen. On revoke, cut them without waiting for the web side to answer the close.
  const daemonScreens = new WeakMap<WebSocket, WebSocket>()

  const reject = (socket: Duplex, status: number, text: string) => {
    socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
    socket.destroy()
  }

  const handleUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const devicePath = url.pathname === '/api/v1/device-ws' && opts.devices !== undefined
    const browserPath = url.pathname === '/api/v1/browser-ws' && opts.screens !== undefined
    const screenPath = url.pathname === '/api/v1/screen-ws'
    if (url.pathname !== '/api/v1/ws' && !devicePath && !browserPath && !screenPath)
      return reject(socket, 404, 'Not Found')
    const who = opts.authorize(req, url)
    if (!who) return reject(socket, 401, 'Unauthorized')
    const origin = req.headers.origin
    if (origin !== undefined && !opts.allowedOrigins().includes(origin)) {
      opts.log(`WebSocket refused: other origin ${origin}`)
      return reject(socket, 403, 'Forbidden')
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      // An oversized message or broken frame closes only this connection (ws closes it). Without a listener it would raise an exception for the whole server.
      ws.on('error', () => undefined)
      if (who.kind === 'device') {
        const set = deviceSockets.get(who.id) ?? new Set()
        set.add(ws)
        deviceSockets.set(who.id, set)
        ws.once('close', () => {
          set.delete(ws)
          if (set.size === 0 && deviceSockets.get(who.id) === set) deviceSockets.delete(who.id)
        })
      }
      const { searchParams: q } = url
      const gone = () => revoked.has(ws)
      if (devicePath)
        deviceSocket(ws, opts.devices!, q.get('session'), gone, who.kind === 'device', q.get('h264') === '1')
      else if (browserPath) {
        const device = who.kind === 'device' ? who.id : undefined
        browserSocket(ws, opts.screens!, q.get('page'), gone, q.get('cursor') === '1', device, q.get('files') === '1')
      } else if (screenPath) {
        const open = () => {
          const daemon = opts.daemons.openScreen(url.searchParams.get('host') ?? '')
          if (daemon) daemonScreens.set(ws, daemon)
          return daemon
        }
        screenSocket(ws, open, () => revoked.has(ws))
      } else session(ws, who)
    })
  }

  // Socket of a revoked device. Messages that arrive before the close completes are not accepted either.
  const revoked = new WeakSet<WebSocket>()

  const session = (ws: WebSocket, who: WsIdentity) => {
    // A registered device always attaches as a phone regardless of screen width (so it does not move the desktop viewport).
    const device = who.kind === 'device'
    // Terminals this screen attached as a phone. Even after phone size is released, their size changes are not sent to the desktop viewport.
    const phoneTerms = new Set<string>()
    // Attach generation per terminal. If a detach or disconnect arrives while an attach is waiting, the late attach is dropped.
    const attachGen = new Map<string, number>()
    let closed = false
    const send = (m: ServerMessage) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m))
    }
    const connected = () => !closed && !revoked.has(ws) && ws.readyState === ws.OPEN
    const images = terminalImages(opts.hosts, connected)
    const watches = terminalWatches(
      (id) => opts.hosts.connection(id),
      (id) => opts.hosts.capabilities(id),
      send,
      connected,
      images,
    )
    const viewer: Viewer = { send, bufferedAmount: () => ws.bufferedAmount }
    const inputs = new Map<string, InputQueue>()
    let stopAsks: (() => void) | undefined
    let stopWork: (() => void) | undefined
    const onFit = (e: FitEvent) => send({ v: 1, type: 'terminal.fit', ...e })
    opts.phoneFit.on('fit', onFit)
    const onHosts = (hosts: HostSummary[]) => send({ v: 1, type: 'hosts.changed', hosts })
    const onTree = (hostId: string) => send({ v: 1, type: 'tree.changed', hostId })
    const onAgents = (hostId: string, sessions: AgentSummary[], available: string[]) =>
      send({
        v: 1,
        type: 'agents.changed',
        hostId,
        sessions: sessions.map((s) =>
          opts.teams.assistant.matches(hostId, s.sessionId) ? { ...s, title: opts.teams.assistant.bot.name } : s,
        ),
        available,
      })
    const onTeams = (snap: TeamsSnapshot) => send({ v: 1, type: 'teams.changed', ...snap })
    opts.teams.on('teams', onTeams)
    const onTickets = (snap: TicketsSnapshot) => send({ v: 1, type: 'tickets.changed', ...snap })
    opts.tickets.on('tickets', onTickets)
    const onNotes = (snap: NotesSnapshot) => send({ v: 1, type: 'notes.changed', ...snap })
    opts.notes.on('notes', onNotes)
    const onWorkflows = (snap: WorkflowsSnapshot) => send({ v: 1, type: 'workflows.changed', ...snap })
    opts.workflows.on('workflows', onWorkflows)
    const onNotice = (text: string) => send({ v: 1, type: 'workflow.notice', text })
    opts.workflows.on('notice', onNotice)
    const onAlert = (alert: Alert) => send({ v: 1, type: 'alert', alert })
    opts.alerts?.on('alert', onAlert)
    const { browser, computer, video, knowledge } = opts
    const onPages = (snap: BrowserSnapshot) =>
      send({
        v: 1,
        type: 'browser.changed',
        ...(device ? { available: snap.available, pages: [], spaces: snap.spaces } : snap),
      })
    browser?.on('pages', onPages)
    const onComputer = (snap: ComputerSnapshot) => send({ v: 1, type: 'computer.changed', ...snap })
    computer?.on('computer', onComputer)
    const onVideo = (snap: VideoSnapshot) => send({ v: 1, type: 'video.changed', ...snap })
    video?.on('video', onVideo)
    const scenes = device ? undefined : opts.scenes
    const onScenes = (snap: SceneSnapshot) => send({ v: 1, type: 'scenes.changed', ...snap })
    scenes?.on('scenes', onScenes)
    const onKnowledge = (m: KnowledgeServerMessage) => send(m)
    knowledge?.on('knowledge', onKnowledge)
    const onConnections = () => send({ v: 1, type: 'connections.changed' })
    opts.connections?.on('changed', onConnections)
    const onTransfers = () => send({ v: 1, type: 'transfers.changed' })
    opts.transfers?.on('changed', onTransfers)
    const mail = device ? undefined : opts.mail
    const onMail = () => send({ v: 1, type: 'mail.changed' })
    mail?.on('changed', onMail)
    // Send the device's connection state before the empty session list caused by unsubscribing.
    opts.hosts.prependListener('hosts', onHosts)
    opts.hosts.on('tree', onTree)
    opts.watcher.on('agents', onAgents)
    onHosts(opts.hosts.summaries())
    // A reattached screen also gets the teams and members that changed while it was disconnected.
    onTeams(opts.teams.snapshot())
    onTickets(opts.tickets.snapshot())
    onNotes(opts.notes.snapshot())
    onWorkflows(opts.workflows.snapshot())
    if (browser) onPages(browser.snapshot())
    if (computer) onComputer(computer.snapshot())
    if (video) onVideo(video.snapshot())
    if (scenes) onScenes(scenes.snapshot())
    if (knowledge) onKnowledge(knowledge.message())
    for (const h of opts.watcher.hosts()) {
      onAgents(h, opts.watcher.list(h), opts.watcher.available(h))
      void opts.watcher.reconcile(h)
    }

    const fail = (e: unknown, reqId?: string) => {
      const { body } = toApiError(e)
      send({ v: 1, type: 'error', ...(reqId ? { reqId } : {}), ...body })
    }

    // Also clean up connections whose close event never arrives because the network was cut.
    let alive = true
    ws.on('pong', () => {
      alive = true
    })
    const heartbeat = setInterval(() => {
      if (ws.readyState !== ws.OPEN) return
      if (!alive) return ws.terminate()
      alive = false
      ws.ping()
    }, 20000)
    heartbeat.unref()
    ws.once('close', () => clearInterval(heartbeat))
    ws.on('message', (raw) => {
      if (revoked.has(ws) || ws.readyState !== ws.OPEN) return
      let parsed: ClientMessage
      try {
        const r = ClientMessage.safeParse(JSON.parse(String(raw)))
        if (!r.success) throw new Error(r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; '))
        parsed = r.data
      } catch (e) {
        send({ v: 1, type: 'error', code: 'bad_request', message: `Unknown message: ${(e as Error).message}` })
        return
      }
      void handle(parsed).catch((e) => fail(e, 'reqId' in parsed ? parsed.reqId : undefined))
    })

    const handle = async (m: ClientMessage) => {
      // Phone-size notices carry the terminal id, so knowing the id must not be enough to attach to a production server.
      if (device && 'terminalId' in m && m.terminalId && isSshTerminal(m.terminalId))
        if (!opts.connections?.allows(m.terminalId, who.id))
          throw new Error('This terminal opens only after the admin lock is opened.')
      switch (m.type) {
        case 'terminal.watchChat':
          return watches.start(m)
        case 'terminal.unwatchChat':
          return watches.stop(m, m.watchId)
        case 'terminal.chat': {
          const { hostId, terminalId, reqId, action } = m
          // Once the screen has given up waiting for a response, do not start new input.
          const deadline = Date.now() + (action.kind === 'send' && action.files?.length ? 295000 : 55000)
          const key = hostId + '\u0000' + terminalId
          const generation = attachGen.get(key)
          const conn = isPitterTerminal(terminalId) ? undefined : opts.hosts.connection(hostId)
          const current = () =>
            !!conn && connected() && generation === attachGen.get(key) && opts.hosts.connection(hostId) === conn
          const result = !conn
            ? null
            : await terminalConversation(
                conn,
                opts.hosts.capabilities(hostId),
                terminalId,
                action,
                () => Date.now() < deadline && (action.kind === 'stop' ? current() : connected()),
                action.kind === 'send' && action.files ? opts.files.take(action.files) : [],
              )
          const conversation =
            action.kind !== 'read' ? result : result && conn && current() ? images.register(m, conn, result) : null
          send({ v: 1, type: 'terminal.conversation', reqId, hostId, terminalId, conversation })
          return
        }
        case 'terminal.quick': {
          const { hostId, reqId, add, change } = m
          if (add && change) throw new Error('Only one command can be changed at a time.')
          const conn = opts.hosts.connection(hostId)
          const commands = await opts.deps.quickCommands(conn, add, change)
          if (opts.hosts.connection(hostId) !== conn) throw new Error('The connection changed.')
          send({ v: 1, type: 'terminal.quickResult', hostId, reqId, commands })
          return
        }
        case 'terminal.buffer': {
          const { hostId, terminalId, reqId, action } = m
          if (isPitterTerminal(terminalId) || !opts.relay.attached(viewer, hostId, terminalId))
            throw new Error('This is not a connected Orca terminal.')
          const conn = opts.hosts.connection(hostId)
          await opts.deps.changeTerminalBuffer(conn, terminalId, action)
          if (opts.hosts.connection(hostId) !== conn) throw new Error('The connection changed.')
          await opts.relay.refresh(hostId, terminalId, 'buffer')
          send({ v: 1, type: 'terminal.bufferDone', reqId, hostId, terminalId })
          return
        }
        case 'terminal.setPaneTitle': {
          const { reqId, hostId, terminalId } = m
          if (isPitterTerminal(terminalId)) throw new Error('This terminal cannot be given a title.')
          const conn = opts.hosts.connection(hostId)
          const title = await opts.deps.setPaneTitle(conn, terminalId, m.title)
          if (opts.hosts.connection(hostId) !== conn) throw new Error('The connection changed.')
          send({ v: 1, type: 'terminal.paneTitle', reqId, hostId, terminalId, title })
          return
        }
        case 'terminal.open': {
          const terminalId = await opts.terminals.open(m.hostId, m.worktreeId, m.title, m.cwd)
          send({ v: 1, type: 'terminal.opened', reqId: m.reqId, hostId: m.hostId, terminalId })
          return
        }
        case 'terminal.attach': {
          const k = `${m.hostId}\u0000${m.terminalId}`
          const gen = (attachGen.get(k) ?? 0) + 1
          attachGen.set(k, gen)
          const phone = m.phone === true || device
          if (phone) phoneTerms.add(k)
          else phoneTerms.delete(k)
          const daemon = isPitterTerminal(m.terminalId)
          if (daemon) {
            // The daemon's snapshot comes at the size of that moment. Match the size first, then attach.
            if (phone) await opts.phoneFit.attach(viewer, m.hostId, m.terminalId, { cols: m.cols, rows: m.rows })
            else await opts.terminals.viewport(m.hostId, m.terminalId, m.cols, m.rows)
            if (closed || attachGen.get(k) !== gen) return
          }
          await opts.relay.attach(viewer, m.hostId, m.terminalId, m.cols, m.rows)
          if (closed || attachGen.get(k) !== gen) return
          if (phone && !daemon)
            await opts.phoneFit.attach(viewer, m.hostId, m.terminalId, { cols: m.cols, rows: m.rows })
          else if (!phone) {
            const fit = opts.phoneFit.state(m.hostId, m.terminalId)
            if (fit) send({ v: 1, type: 'terminal.fit', ...fit })
          }
          return
        }
        case 'terminal.restore':
          await opts.phoneFit.restore(m.hostId, m.terminalId)
          return
        case 'terminal.input': {
          const k = `${m.hostId}\u0000${m.terminalId}`
          let q = inputs.get(k)
          if (!q) {
            q = new InputQueue(
              (data) => opts.terminals.input(m.hostId, m.terminalId, data),
              (e) => fail(e),
            )
            inputs.set(k, q)
          }
          q.push(m.data)
          return
        }
        case 'terminal.resize':
          if (phoneTerms.has(`${m.hostId}\u0000${m.terminalId}`))
            return opts.phoneFit.resize(viewer, m.hostId, m.terminalId, { cols: m.cols, rows: m.rows })
          await opts.terminals.viewport(m.hostId, m.terminalId, m.cols, m.rows)
          return
        case 'terminal.detach': {
          watches.stop(m)
          images.clear(m)
          const k = `${m.hostId}\u0000${m.terminalId}`
          attachGen.set(k, (attachGen.get(k) ?? 0) + 1)
          phoneTerms.delete(k)
          opts.relay.detach(viewer, m.hostId, m.terminalId)
          opts.phoneFit.detach(viewer, m.hostId, m.terminalId)
          return
        }
        case 'terminal.bell':
          opts.onBell?.(m.hostId, m.terminalId)
          return
        case 'terminal.close': {
          const k = m.hostId + '\u0000' + m.terminalId
          attachGen.set(k, (attachGen.get(k) ?? 0) + 1)
          watches.stop(m)
          images.clear(m)
          opts.relay.detach(viewer, m.hostId, m.terminalId)
          await opts.terminals.close(m.hostId, m.terminalId)
          if (m.reqId !== undefined) send({ v: 1, type: 'terminal.closed', reqId: m.reqId })
          return
        }
        case 'asks.watch':
          stopAsks?.()
          stopAsks = m.on && !closed ? opts.asks.watch((asks) => send({ v: 1, type: 'asks.changed', asks })) : undefined
          return
        case 'work.watch':
          stopWork?.()
          stopWork =
            m.on && !closed ? opts.work.watch((cards) => send({ v: 1, type: 'work.changed', cards })) : undefined
          return
        default:
          await handleAgent(opts, viewer, m)
      }
    }

    ws.on('close', () => {
      closed = true
      watches.close()
      images.clear()
      opts.teams.off('teams', onTeams)
      opts.tickets.off('tickets', onTickets)
      opts.notes.off('notes', onNotes)
      opts.workflows.off('workflows', onWorkflows)
      opts.workflows.off('notice', onNotice)
      opts.alerts?.off('alert', onAlert)
      browser?.off('pages', onPages)
      video?.off('video', onVideo)
      scenes?.off('scenes', onScenes)
      knowledge?.off('knowledge', onKnowledge)
      opts.connections?.off('changed', onConnections)
      opts.transfers?.off('changed', onTransfers)
      mail?.off('changed', onMail)
      computer?.off('computer', onComputer)
      opts.hosts.off('hosts', onHosts)
      opts.hosts.off('tree', onTree)
      opts.watcher.off('agents', onAgents)
      opts.relay.detachAll(viewer)
      opts.agents.detachAll(viewer)
      stopAsks?.()
      stopWork?.()
      opts.phoneFit.off('fit', onFit)
      opts.phoneFit.detachAll(viewer)
    })
  }

  return {
    handleUpgrade,
    closeDevice: (id: string) => {
      for (const ws of deviceSockets.get(id) ?? []) {
        revoked.add(ws)
        ws.close(4401, 'device revoked')
        daemonScreens.get(ws)?.terminate()
        // Soon disconnect clients that do not answer the close (do not wait for the ws default of 30 seconds).
        setTimeout(() => ws.terminate(), 1000).unref()
      }
      deviceSockets.delete(id)
    },
    // Disconnect open screen sockets too (closing the ws server does not close connected clients).
    close: () => {
      for (const c of wss.clients) c.terminate()
      wss.close()
    },
  }
}
