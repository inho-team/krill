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
import { instructions } from './assistant.js'
import { agentPermissionModes } from '@pitter/orca-client'
import { sendWithFiles, startSession, type HeldFiles } from './agent-files.js'
import type { AgentRelay } from './agent-relay.js'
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
  pickWrites: Map<string, Promise<void>>
  rememberCodex(): boolean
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
        case 'terminal.open': {
          const terminalId = await opts.terminals.open(m.hostId, m.worktreeId, m.title)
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
          const k = `${m.hostId}\u0000${m.terminalId}`
          attachGen.set(k, (attachGen.get(k) ?? 0) + 1)
          phoneTerms.delete(k)
          opts.relay.detach(viewer, m.hostId, m.terminalId)
          opts.phoneFit.detach(viewer, m.hostId, m.terminalId)
          return
        }
        case 'terminal.close':
          opts.relay.detach(viewer, m.hostId, m.terminalId)
          await opts.terminals.close(m.hostId, m.terminalId)
          if (m.reqId !== undefined) send({ v: 1, type: 'terminal.closed', reqId: m.reqId })
          return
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
      // 설정 저장 실패로 이미 성공한 전송이나 옵션 변경을 다시 시도하지 않는다.
      const remember = (sessionId: string, model?: string, effort?: string) => {
        if ((!model && !effort) || !opts.rememberCodex()) return
        const host = a.hostId
        const previous = opts.pickWrites.get(host) ?? Promise.resolve()
        const write = previous
          .then(async () => {
            if (
              !opts.rememberCodex() ||
              opts.teams.assistant.matches(host, sessionId) ||
              opts.teams.snapshot().members.some((m) => m.session?.hostId === host && m.session.sessionId === sessionId)
            )
              return
            if (!model) {
              const { current } = await opts.deps.agentOptions(conn, sessionId)
              if (current.effort !== effort || !current.model) return
              model = current.model
            }
            await opts.deps.rememberCodexPicks(conn, sessionId, model, effort)
          })
          .catch(() =>
            send({
              v: 1,
              type: 'error',
              code: 'settings_write_failed',
              message: '현재 대화에 적용했지만 다음 Codex 채팅을 위한 선택을 기기에 저장하지 못했습니다.',
            }),
          )
          .finally(() => {
            if (opts.pickWrites.get(host) === write) opts.pickWrites.delete(host)
          })
        opts.pickWrites.set(host, write)
      }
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
              text: instructions + '\n\n[Pitter 사용자 요청]\n' + a.text,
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
            text: member ? composeFirstMessage(member, a.text) : a.text,
            ...(a.model ? { model: a.model } : {}),
            ...(a.effort ? { effort: a.effort } : {}),
            ...(a.permissionMode ? { permissionMode: a.permissionMode } : {}),
          }
          const { sessionId, fence } = await startSession(opts.deps, target, first, opts.files.take(a.files))
          send({ v: 1, type: 'agent.created', reqId: a.reqId, hostId: a.hostId, sessionId })
          opts.agents.setFence(a.hostId, sessionId, fence)
          if (!member && a.agent === 'codex') remember(sessionId, a.model, a.effort)
          if (member) opts.teams.bindSession(member.id, { hostId: a.hostId, worktreeId: a.worktreeId, sessionId })
          return
        }
        case 'agent.attach':
          await opts.agents.attach(viewer, a.hostId, a.sessionId, a.promptSuggestions)
          return
        case 'agent.detach':
          opts.agents.detach(viewer, a.hostId, a.sessionId)
          return
        case 'agent.send':
          await sendWithFiles(opts.deps, opts.agents, target, a.sessionId, a.text, opts.files.take(a.files))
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
          await opts.agents.changeQueue(a.hostId, a.sessionId, a.action)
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
          if (a.key !== 'permissionMode' && opts.watcher.find(a.hostId, a.sessionId)?.agent === 'codex')
            remember(a.sessionId, a.key === 'model' ? a.value : undefined, a.key === 'effort' ? a.value : undefined)
          return
        case 'agent.close':
          if (opts.teams.assistant.matches(a.hostId, a.sessionId))
            throw new Error('비서 메인 세션은 닫을 수 없습니다. 탭만 닫으세요.')
          opts.agents.detach(viewer, a.hostId, a.sessionId)
          await opts.deps.closeAgentSession(conn, a.sessionId)
          return
        case 'agent.launchTerminal': {
          if (!capabilities.includes('agent.launch.v2') || !capabilities.includes('agent.launch.surface.v1'))
            throw new Error(
              '이 기기는 에이전트 실행 위치를 지정할 수 없습니다. 채팅을 선택하거나 Orca를 업데이트하세요.',
            )
          if (!(await opts.deps.listAgents(conn)).includes(a.agent))
            throw new Error('이 기기에서 사용할 수 없는 에이전트입니다.')
          const { handle, warning } = await opts.deps.launchTerminalAgent(conn, a.worktreeId, a.agent)
          send({
            v: 1,
            type: 'agent.terminalOpened',
            reqId: a.reqId,
            hostId: a.hostId,
            terminalId: handle,
            ...(warning ? { warning } : {}),
          })
          return
        }
        case 'agent.forkTerminal':
        case 'agent.terminal': {
          const summary = opts.watcher.find(a.hostId, a.sessionId)
          if (!summary?.worktreeId) throw new Error(`agent.terminal: 세션의 워크트리를 모른다: ${a.sessionId}`)
          const provider = await opts.deps.agentProviderSession(conn, a.sessionId)
          if (!provider) throw new Error('agent.terminal: orca가 이 세션의 provider 세션 id를 주지 않았다')
          const command = resumeCommand(summary.agent, provider.id, a.type === 'agent.forkTerminal')
          if (!command) throw new Error(`agent.terminal: ${summary.agent}는 터미널로 이어 갈 수 없다`)
          const { handle } = await opts.deps.createTerminal(conn, summary.worktreeId, summary.agent, command)
          send({ v: 1, type: 'agent.terminalOpened', reqId: a.reqId, hostId: a.hostId, terminalId: handle })
          return
        }
      }
    }

    ws.on('close', () => {
      closed = true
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
export function resumeCommand(agent: string, providerId: string, fork = false): string | undefined {
  if (!/^[A-Za-z0-9._:][A-Za-z0-9._:-]{0,199}$/.test(providerId)) return undefined
  if (fork) {
    if (agent === 'codex') return `codex fork ${providerId}`
    if (agent === 'claude' || agent === 'grok') return `${agent} --resume ${providerId} --fork-session`
    return undefined
  }
  if (agent === 'claude') return `claude --resume ${providerId}`
  if (agent === 'codex') return `codex resume ${providerId}`
  return undefined
}
