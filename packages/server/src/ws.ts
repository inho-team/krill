import { terminalImages } from './terminal-images.js'
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import type { EventEmitter } from 'node:events'
import {
  type Alert,
  ClientMessage,
  composeFirstMessage,
  type AgentSummary,
  type BrowserSnapshot,
  type ComputerSnapshot,
  type HostSummary,
  type NotesSnapshot,
  type ServerMessage,
  type TeamsSnapshot,
  type TicketsSnapshot,
  type WorkflowsSnapshot,
} from '@pitter/protocol'
import { WebSocketServer, type WebSocket } from 'ws'
import { terminalWatches } from './terminal-live.js'
import { terminalConversation } from './terminal-chat.js'
import { instructions } from './assistant.js'
import {
  workspaceSkills,
  agentCommands,
  agentPermissionModes,
  olderAgentPage,
  readToolOutput,
} from '@pitter/orca-client'
import { sendWithFiles, startSession, type HeldFiles } from './agent-files.js'
import type { AgentRelay } from './agent-relay.js'
import { withCalls } from './calls.js'
import type { AgentStatusWatcher } from './agent-status.js'
import type { AskWatcher } from './asks.js'
import { deviceSocket } from './device-ws.js'
import type { DeviceService } from './devices.js'
import type { BrowserScreens } from './browser-screen.js'
import { browserSocket } from './browser-ws.js'
import type { BrowserService } from './browser.js'
import type { ComputerControl } from './computer-control.js'
import type { HostsService } from './hosts-service.js'
import type { TeamsService } from './teams.js'
import type { NotesService } from './notes.js'
import type { TicketsService } from './tickets.js'
import type { WorkflowsService } from './workflows.js'
import { sameToken, toApiError } from './http.js'
import { InputQueue } from './input-queue.js'
import { type FitEvent, type PhoneFit } from './phone-fit.js'
import type { OrcaDeps } from './orca-deps.js'
import type { TerminalRelay, Viewer } from './terminal-relay.js'
import { isDaemonTerminal, type DaemonLinks } from './daemon-links.js'
import { screenSocket } from './screen-ws.js'
import type { Terminals } from './terminals.js'

export type WsOptions = {
  hosts: HostsService
  relay: TerminalRelay
  terminals: Terminals
  agents: AgentRelay
  watcher: AgentStatusWatcher
  asks: AskWatcher
  phoneFit: PhoneFit
  teams: TeamsService
  tickets: TicketsService
  notes: NotesService
  workflows: WorkflowsService
  /** 기기 칸. 있으면 /api/v1/device-ws도 받는다. */
  devices?: DeviceService
  /** 알림기('alert' 이벤트). 화면에 그대로 전한다. */
  alerts?: EventEmitter
  /** 보지 않는 터미널의 벨을 알림기에 넘긴다. */
  onBell?: (hostId: string, terminalId: string) => void
  /** 브라우저 탭과 공간. 기기에는 공간만 보낸다. */
  browser?: BrowserService
  /** 앱 조작의 카드와 허용. */
  computer?: ComputerControl
  /** 에이전트 공간의 화면. 있으면 /api/v1/browser-ws도 받는다. */
  screens?: BrowserScreens
  /** 기기의 krill 데몬. /api/v1/screen-ws가 그 화면에 붙는다. */
  daemons: DaemonLinks
  deps: OrcaDeps
  files: HeldFiles
  /** 업그레이드 요청을 누가 보냈는지. undefined면 401. */
  authorize: (req: IncomingMessage, url: URL) => WsIdentity | undefined
  allowedOrigins: () => string[]
  log: (line: string) => void
}

export type WsIdentity = { kind: 'local' } | { kind: 'device'; id: string }

/** 로컬 창: 쿼리의 세션 토큰. */
export const sessionTokenAuth =
  (token: string) =>
  (_req: IncomingMessage, url: URL): WsIdentity | undefined =>
    sameToken(url.searchParams.get('token') ?? undefined, token) ? { kind: 'local' } : undefined

/**
 * /api/v1/ws, /api/v1/device-ws, /api/v1/browser-ws, /api/v1/screen-ws 업그레이드를 받는다. 네 경로 모두
 * 인증(로컬 토큰 또는 기기 쿠키)과 Origin(브라우저가 보낼 때)을 같은 방식으로 확인하고, 기기를 해제하면 모두 4401로 끊는다.
 */
export function createWsHandler(opts: WsOptions) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 })
  // 기기를 해제하면 그 기기의 열린 화면을 끊는다.
  const deviceSockets = new Map<string, Set<WebSocket>>()

  // 화면마다 이어 준 데몬 연결. 해제하면 웹이 닫기에 답하기를 기다리지 않고 끊는다.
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
      opts.log(`WebSocket 거절: 다른 출처 ${origin}`)
      return reject(socket, 403, 'Forbidden')
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      // 너무 큰 메시지나 깨진 프레임은 이 연결만 끊는다(ws가 닫는다). 듣지 않으면 서버 전체에 예외가 난다.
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
      if (devicePath) deviceSocket(ws, opts.devices!, url.searchParams.get('session'), () => revoked.has(ws))
      else if (browserPath) browserSocket(ws, opts.screens!, url.searchParams.get('page'), () => revoked.has(ws))
      else if (screenPath) {
        const open = () => {
          const daemon = opts.daemons.openScreen(url.searchParams.get('host') ?? '')
          if (daemon) daemonScreens.set(ws, daemon)
          return daemon
        }
        screenSocket(ws, open, () => revoked.has(ws))
      } else session(ws, who)
    })
  }

  // 해제한 기기의 소켓. 닫기가 끝나기 전에 온 메시지도 받지 않는다.
  const revoked = new WeakSet<WebSocket>()

  const session = (ws: WebSocket, who: WsIdentity) => {
    // 등록한 기기는 화면 폭과 상관없이 늘 폰으로 붙는다(데스크톱 viewport를 움직이지 않게).
    const device = who.kind === 'device'
    // 이 화면이 폰으로 붙인 터미널. 폰 크기가 풀린 뒤에도 그 크기 변경을 데스크톱 viewport로 보내지 않는다.
    const phoneTerms = new Set<string>()
    // 터미널마다 attach 세대. attach가 기다리는 사이 detach·끊김이 오면 늦게 끝난 attach를 버린다.
    const attachGen = new Map<string, number>()
    let closed = false
    const send = (m: ServerMessage) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m))
    }
    /** 사용자가 @로 부른 팀과 팀원의 정보를 글에 붙인다. */
    const calling = (
      text: string,
      place?: { hostId: string; worktreeId: string },
      self?: { hostId: string; sessionId: string },
    ) =>
      withCalls(text, {
        people: opts.teams.snapshot(),
        place,
        ...(self ? { self } : {}),
        open: (hostId, sessionId) => !!opts.watcher.find(hostId, sessionId),
      })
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
          opts.teams.assistant.matches(hostId, s.sessionId) ? { ...s, title: 'Pitter' } : s,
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
    const { browser, computer } = opts
    const onPages = (snap: BrowserSnapshot) =>
      send({
        v: 1,
        type: 'browser.changed',
        ...(device ? { available: snap.available, pages: [], spaces: snap.spaces } : snap),
      })
    browser?.on('pages', onPages)
    const onComputer = (snap: ComputerSnapshot) => send({ v: 1, type: 'computer.changed', ...snap })
    computer?.on('computer', onComputer)
    // 구독 해제에 따른 빈 세션 목록보다 기기의 연결 상태를 먼저 보낸다.
    opts.hosts.prependListener('hosts', onHosts)
    opts.hosts.on('tree', onTree)
    opts.watcher.on('agents', onAgents)
    onHosts(opts.hosts.summaries())
    // 다시 붙은 화면도 끊긴 동안 바뀐 팀·팀원을 받는다.
    onTeams(opts.teams.snapshot())
    onTickets(opts.tickets.snapshot())
    onNotes(opts.notes.snapshot())
    onWorkflows(opts.workflows.snapshot())
    if (browser) onPages(browser.snapshot())
    if (computer) onComputer(computer.snapshot())
    for (const h of opts.watcher.hosts()) {
      onAgents(h, opts.watcher.list(h), opts.watcher.available(h))
      void opts.watcher.reconcile(h)
    }

    const fail = (e: unknown, reqId?: string) => {
      const { body } = toApiError(e)
      send({ v: 1, type: 'error', ...(reqId ? { reqId } : {}), ...body })
    }

    // 네트워크 단절로 닫힘 이벤트가 오지 않는 연결도 정리한다.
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
        send({ v: 1, type: 'error', code: 'bad_request', message: `모르는 메시지: ${(e as Error).message}` })
        return
      }
      void handle(parsed).catch((e) => fail(e, 'reqId' in parsed ? parsed.reqId : undefined))
    })

    const handle = async (m: ClientMessage) => {
      switch (m.type) {
        case 'terminal.watchChat':
          return watches.start(m)
        case 'terminal.unwatchChat':
          return watches.stop(m, m.watchId)
        case 'terminal.chat': {
          const { hostId, terminalId, reqId, action } = m
          // 화면에서 응답을 기다리는 시간이 지난 뒤에는 새 입력을 시작하지 않는다.
          const deadline = Date.now() + (action.kind === 'send' && action.files?.length ? 295000 : 55000)
          const key = hostId + '\u0000' + terminalId
          const generation = attachGen.get(key)
          const conn = isDaemonTerminal(terminalId) ? undefined : opts.hosts.connection(hostId)
          const current = () =>
            !!conn && connected() && generation === attachGen.get(key) && opts.hosts.connection(hostId) === conn
          const result = !conn
            ? null
            : await terminalConversation(
                conn,
                opts.hosts.capabilities(hostId),
                terminalId,
                action,
                () => Date.now() < deadline && connected(),
                action.kind === 'send' && action.files ? opts.files.take(action.files) : [],
              )
          const conversation =
            action.kind !== 'read' ? result : result && conn && current() ? images.register(m, conn, result) : null
          send({ v: 1, type: 'terminal.conversation', reqId, hostId, terminalId, conversation })
          return
        }
        case 'terminal.quick': {
          const { hostId, reqId, add, change } = m
          if (add && change) throw new Error('한 번에 한 명령만 변경할 수 있습니다.')
          const conn = opts.hosts.connection(hostId)
          const commands = await opts.deps.quickCommands(conn, add, change)
          if (opts.hosts.connection(hostId) !== conn) throw new Error('연결이 바뀌었습니다.')
          send({ v: 1, type: 'terminal.quickResult', hostId, reqId, commands })
          return
        }
        case 'terminal.buffer': {
          const { hostId, terminalId, reqId, action } = m
          if (isDaemonTerminal(terminalId) || !opts.relay.attached(viewer, hostId, terminalId))
            throw new Error('연결된 Orca 터미널이 아닙니다.')
          const conn = opts.hosts.connection(hostId)
          await opts.deps.changeTerminalBuffer(conn, terminalId, action)
          if (opts.hosts.connection(hostId) !== conn) throw new Error('연결이 바뀌었습니다.')
          await opts.relay.refresh(hostId, terminalId, 'buffer')
          send({ v: 1, type: 'terminal.bufferDone', reqId, hostId, terminalId })
          return
        }
        case 'terminal.setPaneTitle': {
          const { reqId, hostId, terminalId } = m
          if (isDaemonTerminal(terminalId)) throw new Error('데몬 터미널에는 제목을 지정할 수 없습니다.')
          const conn = opts.hosts.connection(hostId)
          const title = await opts.deps.setPaneTitle(conn, terminalId, m.title)
          if (opts.hosts.connection(hostId) !== conn) throw new Error('연결이 바뀌었습니다.')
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
          const daemon = isDaemonTerminal(m.terminalId)
          if (daemon) {
            // 데몬의 스냅샷은 그때 크기로 온다. 크기를 먼저 맞추고 붙는다.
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
        default:
          await handleAgent(m)
      }
    }

    type AgentMessage = Extract<ClientMessage, { type: `agent.${string}` }>
    const handleAgent = async (m: ClientMessage) => {
      if (!m.type.startsWith('agent.')) return
      const a = m as AgentMessage
      const conn = opts.hosts.connection(a.hostId)
      const capabilities = opts.hosts.capabilities(a.hostId)
      const target = { conn, hostId: a.hostId, capabilities }
      switch (a.type) {
        case 'agent.assistant': {
          if (!opts.hosts.summaries().some((h) => h.id === a.hostId && h.isLocal && h.state === 'connected'))
            throw new Error('비서는 연결된 로컬 기기에서만 시작할 수 있습니다.')
          const main = await opts.teams.assistant.start(async (name) => {
            const worktreeId = await opts.deps.assistantWorktree(conn, name)
            const first = {
              worktreeId,
              agent: 'codex',
              model: 'gpt-6.2-sol',
              effort: 'high',
              text: instructions + '\n\n[Pitter 사용자 요청]\n' + calling(a.text),
              ...(a.permissionMode ? { permissionMode: a.permissionMode } : {}),
            }
            const { sessionId, fence } = await startSession(opts.deps, target, first, opts.files.take(a.files))
            opts.agents.setFence(a.hostId, sessionId, fence)
            return { hostId: a.hostId, worktreeId, sessionId }
          })
          send({ v: 1, type: 'agent.created', reqId: a.reqId, hostId: a.hostId, sessionId: main.sessionId })
          return
        }
        case 'agent.create': {
          // 팀원으로 시작하면 지시문과 성격을 첫 메시지 앞에 붙이고, 만든 세션을 팀원에 묶는다.
          const member = a.memberId ? opts.teams.member(a.memberId) : undefined
          const first = {
            worktreeId: a.worktreeId,
            agent: a.agent,
            text: member ? composeFirstMessage(member, calling(a.text, a)) : calling(a.text, a),
            ...(a.model ? { model: a.model } : {}),
            ...(a.effort ? { effort: a.effort } : {}),
            ...(a.permissionMode ? { permissionMode: a.permissionMode } : {}),
          }
          const { sessionId, fence } = await startSession(opts.deps, target, first, opts.files.take(a.files))
          send({ v: 1, type: 'agent.created', reqId: a.reqId, hostId: a.hostId, sessionId })
          opts.agents.setFence(a.hostId, sessionId, fence)
          if (member) opts.teams.bindSession(member.id, { hostId: a.hostId, worktreeId: a.worktreeId, sessionId })
          return
        }
        case 'agent.toolOutput': {
          const output = capabilities.includes('agent-session.item-detail.v1')
            ? await readToolOutput(conn, a.sessionId, a.itemId, a.revision)
            : null
          send({
            v: 1,
            type: 'agent.toolResult',
            reqId: a.reqId,
            hostId: a.hostId,
            sessionId: a.sessionId,
            itemId: a.itemId,
            revision: a.revision,
            output,
          })
          return
        }
        case 'agent.skills': {
          const catalog = await workspaceSkills(conn, a.worktreeId, a.agent)
          send({ ...a, type: 'agent.skillsResult', catalog })
          return
        }
        case 'agent.commands': {
          const catalog = await agentCommands(conn, a.sessionId)
          send({
            v: 1,
            type: 'agent.commandsResult',
            reqId: a.reqId,
            hostId: a.hostId,
            sessionId: a.sessionId,
            catalog,
          })
          return
        }
        case 'agent.older': {
          const page = await opts.agents.older(viewer, a.hostId, a.sessionId, a.cursor.epoch, () =>
            olderAgentPage(conn, a.sessionId, a.cursor),
          )
          send({ v: 1, type: 'agent.olderPage', hostId: a.hostId, sessionId: a.sessionId, reqId: a.reqId, ...page })
          return
        }
        case 'agent.attach':
          await opts.agents.attach(viewer, a.hostId, a.sessionId)
          return
        case 'agent.detach':
          opts.agents.detach(viewer, a.hostId, a.sessionId)
          return
        case 'agent.send':
          await sendWithFiles(
            opts.deps,
            opts.agents,
            target,
            a.sessionId,
            calling(a.text, opts.watcher.find(a.hostId, a.sessionId), a),
            opts.files.take(a.files),
          )
          if (a.reqId) send({ v: 1, type: 'agent.done', reqId: a.reqId })
          return
        case 'agent.stop': {
          const st = opts.agents.state(a.hostId, a.sessionId)
          await opts.deps.stopAgent(conn, a.sessionId, st.fence, {
            ...(st.turnId ? { turnId: st.turnId } : {}),
            conversationStop: capabilities.includes('agent-session.conversation-stop.v1'),
          })
          return
        }
        case 'agent.approve':
          await opts.deps.respondApproval(conn, a.sessionId, opts.agents.state(a.hostId, a.sessionId).fence, {
            itemId: a.itemId,
            revision: a.revision,
            optionId: a.optionId,
          })
          if (a.reqId) send({ v: 1, type: 'agent.done', reqId: a.reqId })
          return
        case 'agent.answer':
          await opts.deps.respondQuestion(
            conn,
            a.sessionId,
            opts.agents.state(a.hostId, a.sessionId).fence,
            { itemId: a.itemId, revision: a.revision, answers: a.answers },
            { structured: capabilities.includes('agent-session.question-answers.v1') },
          )
          send({ v: 1, type: 'agent.done', reqId: a.reqId })
          return
        case 'agent.queue':
          await opts.agents.changeQueue(
            a.hostId,
            a.sessionId,
            a.action.op === 'edit'
              ? { ...a.action, text: calling(a.action.text, opts.watcher.find(a.hostId, a.sessionId), a) }
              : a.action,
          )
          send({ v: 1, type: 'agent.done', reqId: a.reqId })
          return
        case 'agent.options': {
          if (a.sessionId) {
            const { models, current } = await opts.deps.agentOptions(conn, a.sessionId)
            // 지금 권한을 알려 주지 않는 채팅에서는 고를 수도 없다.
            const permissionModes = current.permissionMode && a.agent ? agentPermissionModes(a.agent, capabilities) : []
            send({ v: 1, type: 'agent.optionsResult', reqId: a.reqId, models, current, permissionModes })
          } else {
            if (!a.agent) throw new Error('agent.options: sessionId 또는 agent가 필요하다')
            const permissionModes = agentPermissionModes(a.agent, capabilities)
            // 비서는 첫 말을 보낼 때 워크트리가 생기므로 그 전에는 모델 목록이 없다.
            const models = a.worktreeId ? await opts.deps.agentModelCatalog(conn, a.agent, a.worktreeId) : []
            send({ v: 1, type: 'agent.optionsResult', reqId: a.reqId, models, current: {}, permissionModes })
          }
          return
        }
        case 'agent.setOption':
          await opts.deps.setAgentOption(
            conn,
            a.sessionId,
            opts.agents.state(a.hostId, a.sessionId).fence,
            a.key,
            a.value,
          )
          if (a.reqId) send({ v: 1, type: 'agent.done', reqId: a.reqId })
          return
        case 'agent.close':
          if (opts.teams.assistant.matches(a.hostId, a.sessionId))
            throw new Error('비서 메인 세션은 닫을 수 없습니다. 탭만 닫으세요.')
          opts.agents.detach(viewer, a.hostId, a.sessionId)
          await opts.deps.closeAgentSession(conn, a.sessionId)
          return
        case 'agent.launchTerminal': {
          if (!opts.watcher.available(a.hostId).includes(a.agent))
            throw new Error('이 기기에서 사용할 수 없는 에이전트입니다.')
          const result = await opts.deps.launchTerminalAgent(conn, capabilities, a)
          send({ v: 1, type: 'agent.terminalLaunched', reqId: a.reqId, hostId: a.hostId, ...result })
          return
        }
        case 'agent.terminal': {
          const summary = opts.watcher.find(a.hostId, a.sessionId)
          if (!summary?.worktreeId) throw new Error(`agent.terminal: 세션의 워크트리를 모른다: ${a.sessionId}`)
          const provider = await opts.deps.agentProviderSession(conn, a.sessionId)
          if (!provider) throw new Error('agent.terminal: orca가 이 세션의 provider 세션 id를 주지 않았다')
          const command = resumeCommand(summary.agent, provider.id)
          if (!command) throw new Error(`agent.terminal: ${summary.agent}는 터미널로 이어 갈 수 없다`)
          const { handle } = await opts.deps.createTerminal(conn, summary.worktreeId, summary.agent, command)
          send({ v: 1, type: 'agent.terminalOpened', reqId: a.reqId, hostId: a.hostId, terminalId: handle })
          return
        }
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
      computer?.off('computer', onComputer)
      opts.hosts.off('hosts', onHosts)
      opts.hosts.off('tree', onTree)
      opts.watcher.off('agents', onAgents)
      opts.relay.detachAll(viewer)
      opts.agents.detachAll(viewer)
      stopAsks?.()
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
        // 닫기에 답하지 않는 클라이언트는 곧 끊는다(ws 기본 30초를 기다리지 않는다).
        setTimeout(() => ws.terminate(), 1000).unref()
      }
      deviceSockets.delete(id)
    },
    // 열린 화면 소켓도 끊는다(ws 서버 close는 연결된 클라이언트를 닫지 않는다).
    close: () => {
      for (const c of wss.clients) c.terminate()
      wss.close()
    },
  }
}

/** provider 세션 id로 CLI 이어가기 명령을 만든다(orca의 터미널로 보기와 같은 방식). */
export function resumeCommand(agent: string, providerId: string): string | undefined {
  if (!/^[A-Za-z0-9._:-]{1,200}$/.test(providerId)) return undefined
  if (agent === 'claude') return `claude --resume ${providerId}`
  if (agent === 'codex') return `codex resume ${providerId}`
  return undefined
}
