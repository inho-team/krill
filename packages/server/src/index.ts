import { ChannelService } from './channels/channels.js'
import { BotTools } from './channels/bot-tools.js'
import { chat } from './channels/channel-chat.js'
import { KnowledgeService, type KnowledgeFiles } from './knowledge/knowledge.js'
export { defaultKnowledgeDir } from './knowledge/folder.js'
export type { ReaderSpawn } from './knowledge/reader-process.js'
import type { CalendarService } from './schedule/calendar.js'
export { GoogleCalendar, type GoogleAuth } from './schedule/google-calendar.js'
export { CalendarAuthError } from './schedule/calendar.js'
import { remind } from './schedule/schedule.js'
import { homedir } from 'node:os'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { getRequestListener } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { BrowserRoutes } from './browser/browser-route.js'
import type { BrowserHost, PageConsole } from './browser/browser-host.js'
import { BrowserService } from './browser/browser.js'
import { BrowserError } from './browser/browser-url.js'
import { BrowserAgents } from './browser/browser-agent.js'
import { LentTabs } from './browser/browser-lent.js'
import { BrowserScreens } from './browser/browser-screen.js'
import { BrowserUploads } from './browser/browser-uploads.js'
import { BrowserImporter } from './browser/browser-import/index.js'
import { RemotePicker } from './browser/browser-pick-at.js'
import { BrowserPicker } from './browser/browser-pick.js'
import { BrowserSessions } from './browser/browser-sessions.js'
import { mountBrowserRoutes } from './browser/browser-routes.js'
import { ComputerControl } from './computer/computer-control.js'
import { ComputerLinks } from './computer/computer-links.js'
import { mountComputerRoutes, mountComputerSettingRoutes } from './computer/computer-routes.js'
import { HeldFiles } from './agents/agent-files.js'
import type { ReadImage } from './agents/visual-routes.js'
import { AgentRelay } from './agents/agent-relay.js'
import { AgentStatusWatcher } from './agents/agent-status.js'
import { terminalAgents } from './terminals/terminal-agents.js'
import { DeviceService } from './devices/devices.js'
import { createCliRoutes, removeCliConnection, writeCliConnection } from './cli/cli-access.js'
import { CliDevices } from './cli/cli-devices.js'
import { CliLookup } from './callers/cli-lookup.js'
import { DaemonLinks } from './hosts/daemon-links.js'
import { isPitterTerminal, isSshHost } from './shared/terminal-id.js'
import { ConnectionsStore } from './connections/connections-store.js'
import type { SecretBox } from './shared/secret-box.js'
import { mountConnectionRoutes } from './connections/connection-routes.js'
import { SshTerminals } from './connections/ssh-terminals.js'
import { mountRemoteFileRoutes } from './connections/remote-file-routes.js'
import { RemoteSessions } from './connections/remote-sessions.js'
import { Transfers } from './connections/transfers.js'
import { MailService, type MailOptions } from './mail/mail.js'
import { mountMailRoutes } from './mail/mail-routes.js'
import { mountDaemonRoutes } from './hosts/daemon-routes.js'
import { CliMessages } from './callers/cli-messages.js'
import { ChatHalt } from './tasks/chat-halt.js'
import { CliSessions } from './tasks/cli-sessions.js'
import { CliTasks } from './tasks/cli-tasks.js'
import { CliRemote, mountCliDeviceRoutes } from './cli/cli-remote.js'
import { CliTerminals } from './cli/cli-terminals.js'
import type { Hono } from 'hono'
import { HostsService } from './hosts/hosts-service.js'
import { ExternalAccess, mountRemoteRoutes } from './app/external.js'
import { createApi, mountHostAdminRoutes, sessionTokenApiAuth } from './app/http.js'
import { sameToken } from './shared/http.js'
import { realOrcaDeps, type OrcaDeps } from './orca/orca-deps.js'
import { PhoneFit, type FitEvent } from './terminals/phone-fit.js'
import { openStore } from './storage/store.js'
import { TaskStore } from './tasks/task-store.js'
import { TaskWatch } from './tasks/task-watch.js'
import { TeamsService } from './teams/teams.js'
import { VideoService, type EngineSpawn } from './video/video.js'
import { NotesService } from './git/notes.js'
import { mountReviewRoutes } from './git/review-routes.js'
import { TicketsService } from './teams/tickets.js'
import { WorkflowsService } from './workflows/workflows.js'
import { UsageGate } from './workflows/usage-gate.js'
import { WorkflowEngine, type TicketEvent } from './workflows/workflow-engine.js'
import { DesignChecks } from './design/design-check.js'
import { SceneShots } from './scenes/scene-shot.js'
import { SceneService } from './scenes/scenes.js'
import {
  type BrowserSnapshot,
  type ComputerSnapshot,
  composeFirstMessage,
  memberOf,
  parseTicketKey,
  type AgentSummary,
  type WhoAmI,
  type WorkflowsSnapshot,
  type HostSummary,
  type BrowserSend,
} from '@pitter/protocol'
import { TerminalRelay } from './terminals/terminal-relay.js'
import { Terminals } from './terminals/terminals.js'
import { mountMachineRoutes } from './hosts/machine-routes.js'
import { mountLogRoutes } from './devices/log-routes.js'
import { LogError, LogService } from './devices/logs.js'
import { mountWorktreeRoutes } from './git/worktree-routes.js'
import { branchRecorder } from './git/removed-branches.js'
import { WorktreeService } from './git/worktree-service.js'
import type { Awake } from './agents/awake-routes.js'
import { RemoteAccess } from './remote/remote.js'
import { AdminLock } from './remote/admin-lock.js'
import { mountAdminLockRoutes } from './remote/admin-lock-routes.js'
import { CLI_HTTPS_PORT, createTailscale, systemTailscaleExec, type TailscaleExec } from './remote/tailscale.js'
export type { TailscaleExec }
import { AskWatcher } from './agents/asks.js'
import { WorkFloor } from './agents/work-floor.js'
import { createWsHandler, sessionTokenAuth } from './app/ws.js'
import type { Post } from './remote/native-push.js'
import { PushService } from './remote/push.js'
import { Alerter, type DesktopAlert } from './remote/alerts.js'
import { readSettings } from './hosts/settings-routes.js'
import { CloudflareAccess, mountCloudflareRoutes } from './remote/cloudflare.js'
import { createCloudflared, systemCloudflaredBin, type Cloudflared } from './remote/cloudflared.js'

export type { OrcaDeps } from './orca/orca-deps.js'
/** 데스크톱이 함께 싣는 scrcpy jar를 확인할 때 쓴다. */
export { SCRCPY_JAR_SHA256, defaultScrcpyJarPath } from '@pitter/orca-client'
export type { BrowserAgents } from './browser/browser-agent.js'
export { ROUTE_HEADER, type RouteFailure, type RouteProxy } from './browser/browser-route.js'
export type { BrowserHost, BrowserHostEvents } from './browser/browser-host.js'
export type { BrowserService } from './browser/browser.js'
export { siteOf } from './browser/browser-site.js'

export type PitterServerOptions = {
  calendar?: CalendarService
  dataDir: string
  sessionToken: string
  /** 기본 47800. 사용 중이면 다음 빈 포트. 0이면 아무 빈 포트. */
  port?: number
  webRoot?: string
  /** 개발 중 Vite 같은 다른 출처를 허용할 때. */
  extraOrigins?: string[]
  orca?: OrcaDeps
  log?: (line: string) => void
  /** 외부 전용 로컬 포트(기본 47801, 0이면 빈 포트). */
  externalPort?: number
  /** 다른 기기의 pitter 명령이 들어오는 로컬 포트(기본 47803, 0이면 빈 포트). */
  cliPort?: number
  /** 그 문을 열지 못했을 때 다시 해 보는 간격(기본 30초). */
  cliRetryMs?: number
  /** 다른 기기에 설치할 명령 묶음 폴더. 없으면 설치할 수 없다. */
  cliBundle?: string
  /** tailscale CLI 실행기. 기본은 이 컴퓨터의 CLI, null이면 없음. */
  tailscale?: TailscaleExec | null
  /** Cloudflare 터널 서비스가 가리킬 로컬 포트(기본 47802, 0이면 빈 포트). */
  cloudflarePort?: number
  /** cloudflared 실행기(시험용). 기본은 이 컴퓨터의 cloudflared. */
  cloudflared?: Cloudflared
  /** Access 공개키(certs)를 받는 fetch(시험용). */
  accessFetch?: typeof fetch
  /** 폰 크기 복원 지연의 1분 길이(ms). e2e에서 줄인다. */
  phoneMinuteMs?: number
  /** scrcpy-server jar 경로. 묶은 앱(데스크톱)은 vendor 폴더가 없어 자원 폴더 경로를 넘긴다. */
  scrcpyJarPath?: string
  /** 맥 OS 알림(Electron main이 띄운다). */
  onAlert?: (a: DesktopAlert) => void
  /** 이 컴퓨터에서 일하는 에이전트 수가 바뀔 때. 절전 방지가 쓴다. */
  onLocalWork?: (working: number) => void
  /** 이 컴퓨터의 절전 방지. 넘기면 폰에서도 보고 바꾼다. */
  awake?: Awake
  /** 맥 알림 문구의 언어. 기본 en. */
  alertLang?: () => 'en' | 'ko'
  /** 푸시 서비스로 보내는 fetch(시험용). */
  pushFetch?: typeof fetch
  /** APNs로 보내는 요청(시험에서 바꾼다). */
  pushApns?: Post
  /** 사용량 80% 점검 간격(ms). 기본 5분. */
  usagePollMs?: number
  /** 브라우저 페이지를 띄우는 쪽(Electron main). 없으면 브라우저를 쓸 수 없다. */
  browser?: BrowserHost
  /** 가져올 다른 브라우저를 찾는 홈 폴더. 시험은 실제 자료를 읽지 않도록 다른 곳을 준다. */
  browsersHome?: string
  /** 이 앱에 든 Pitter 데몬 파일. 연결한 데몬이 이것과 다르면 업데이트를 권한다. */
  daemonFile?: string
  /** 연결의 비밀값을 잠그는 키체인. 없으면 비밀값을 저장하지 않는다. */
  secrets?: SecretBox
  /** Mail. Without the bundled cleaning thread the feature is off. The rest is for tests. */
  mail?: Pick<MailOptions, 'cleaner' | 'endpoints' | 'times'>
  /** 영상 엔진(vengine) 실행 파일. 없으면 영상 기능을 쓸 수 없다고 알린다. */
  videoEngine?: string
  /** 묶은 3D 장면 키트 폴더. 없으면 장면을 열 수 없다고 알린다. */
  sceneKit?: string
  /** 지식 폴더와 묶은 파일. 없으면 지식 기능을 켜지 않는다. */
  knowledge?: KnowledgeFiles
  /** 영상 엔진 실행기(시험용). */
  videoSpawn?: EngineSpawn
}

export type PitterServer = {
  url: string
  port: number
  browser: BrowserService
  browserAgents: BrowserAgents
  /** Reseals the connection secrets one by one. A secret stays as it is when the callback returns nothing. */
  resealSecrets(reseal: (data: Buffer) => Promise<Buffer | undefined>): Promise<void>
  /** The computer woke up from sleep. */
  wake(): void
  close(): Promise<void>
}

/** orca가 Pitter 서버를 한 기기(데스크톱 클라이언트)로 본다. */
export const PITTER_CLIENT_ID = 'krill-desktop'

/** 폰 크기 설정(설계 6.4). 기본은 폰이 떠나고 5분 뒤 복원. */
export function phoneSettings(store: { getSetting<T>(k: string, f: T): T }) {
  return {
    keepPhoneSize: store.getSetting('keepPhoneSize', false),
    restoreMinutes: store.getSetting('restoreMinutes', 5),
  }
}

export async function startPitterServer(opts: PitterServerOptions): Promise<PitterServer> {
  const deps = opts.orca ?? realOrcaDeps()
  const logs = new LogService({
    logcat: (device, lines) => {
      const local = hosts.summaries().find((h) => h.isLocal)
      if (!local) throw new LogError('이 컴퓨터의 orca에 연결되지 않았다.')
      return deps.emulator.logcat(hosts.connection(local.id), device, lines)
    },
  })
  const write = opts.log ?? ((line: string) => console.log(`[pitter] ${line}`))
  const log = (line: string) => {
    logs.own(line)
    write(line)
  }
  deps.setOrcaClientHome(join(opts.dataDir, 'orca-client'))
  const store = openStore(opts.dataDir)
  const daemons = new DaemonLinks(store, log, opts.daemonFile)
  const hosts = new HostsService(store, deps, log, undefined, daemons)
  const teams = new TeamsService(store)
  const tickets = new TicketsService(store, teams)
  const notes = new NotesService(store)
  hosts.on('hosts', (list: HostSummary[]) => notes.keepHosts(list.map((h) => h.id)))
  const workflows = new WorkflowsService(store, {
    team: (id) => teams.team(id),
    member: (id) => teams.member(id),
    people: (ids) => ids.flatMap((id) => teams.snapshot().members.filter((m) => m.id === id)),
  })
  const botTools = new BotTools(store, Date.now, (id) => teams.snapshot().members.find((m) => m.id === id)?.name)
  teams.on('memberDeleted', (id: string) => {
    botTools.dropOwner(id)
    tickets.unassign(id)
    workflows.dropOwner('member', id)
  })
  teams.on('teamWorkflow', (id: string) => workflows.retemplate(id))
  teams.on('teamDeleted', (id: string) => workflows.dropOwner('team', id))
  const connections = new ConnectionsStore(store, opts.secrets)
  const ssh = new SshTerminals({ store: connections, log })
  // 화면은 목록과 열린 터미널을 한 알림으로 다시 읽는다.
  connections.on('changed', () => ssh.emit('changed'))
  const remoteFiles = new RemoteSessions(ssh.opener)
  const transfers = new Transfers(store, remoteFiles)
  connections.on('removed', (id) => void transfers.removed(id))
  const fileServices = { opener: ssh.opener, sessions: remoteFiles, transfers }
  const mail = opts.mail && new MailService({ ...opts.mail, store, box: opts.secrets, dataDir: opts.dataDir, log })
  const terminals = new Terminals({ deps, hosts, daemons, ssh, clientId: PITTER_CLIENT_ID })
  const worktrees = new WorktreeService(hosts, deps, terminals, notes, branchRecorder(opts.dataDir))
  const relay = new TerminalRelay({
    deps,
    connection: (id) => hosts.connection(id),
    clientId: PITTER_CLIENT_ID,
    openStream: (...args) => terminals.openStream(...args),
    onStreamEnd: (hostId, why) => {
      if (why.reason !== 'end' && !isSshHost(hostId))
        hosts.reportFailure(hostId, why.error ?? why.reason ?? 'stream closed')
    },
  })
  const watcher = new AgentStatusWatcher({
    deps,
    connection: (id) => hosts.connection(id),
    log,
    // 끊긴 동안의 상태는 낡은 것이라 보이지 않는다.
    terminals: (id) => {
      const daemon = daemons.get(id)
      return daemon?.state === 'connected' ? terminalAgents(id, daemon.sessions) : []
    },
    // 비서의 전용 저장소는 늘 숨겨져 있지만 비서는 보여야 한다.
    hidden: (s) => hosts.isHidden(s.hostId, s.worktreeId) && !teams.assistant.matches(s.hostId, s.sessionId),
  })
  daemons.on('state', (id) => watcher.refresh(id))
  daemons.on('sessions', (id) => watcher.refresh(id))
  hosts.on('hosts', (list) => watcher.sync(list))
  hosts.on('hidden', (id: string) => watcher.rehide(id))
  const agents = new AgentRelay({
    deps,
    connection: (id) => hosts.connection(id),
    capabilities: (id) => hosts.capabilities(id),
    clientId: PITTER_CLIENT_ID,
    log,
  })
  const suggestions = (enabled: boolean) => agents.setPromptSuggestions(enabled)
  suggestions(readSettings(store).nativeChatPromptSuggestions)
  const asks = new AskWatcher({ watcher, relay: agents, log })
  const saved = new TaskStore(store)
  const work = new WorkFloor({
    watcher,
    relay: agents,
    task: (hostId, sessionId) => saved.all().findLast((x) => x.hostId === hostId && x.sessionId === sessionId)?.title,
    log,
  })
  const chatImage: ReadImage = async (hostId, sessionId, itemId, index) => {
    const path = agents.imagePath(hostId, sessionId, itemId, index)
    const worktreeId = watcher.find(hostId, sessionId)?.worktreeId
    return path && worktreeId ? deps.readChatImage(hosts.connection(hostId), worktreeId, path) : { ok: false }
  }
  const usage = new UsageGate(() => readSettings(store).usage)
  const runner: WorkflowEngine = new WorkflowEngine({
    work: (...args) => channels.processWork(...args),
    chat: (m, text, signal) => channels.processChat(m, text, signal),
    allowance: (hostId, engine) => usage.allowance(hostId, engine),
    workflows,
    tickets,
    teams,
    // 영상 엔진은 아래에서 만든다. 노드가 돌 때는 이미 있다.
    video: {
      start: (q) => video.create({ kind: 'render', episode: q.episode, ...(q.final ? { final: true } : {}) }).id,
      wait: async (id, signal) => {
        const job = await video.until(id, signal)
        if (!job) return { status: 'aborted' }
        const said = job.error?.message.trim().split(/\r?\n/).at(-1)
        return { status: job.status as 'done' | 'failed' | 'canceled', ...(said ? { error: said } : {}) }
      },
      cancel: (id) => void video.cancel(id),
    },
    agents: {
      // 메인 대화에는 보내지 않는다. 이 실행이 연 세션을 이어 쓰거나 새 세션(첫 메시지에 지시문)을 만든다.
      dispatch: async (member, ref, text, open) => {
        if (open) {
          await agents.send(open.hostId, open.sessionId, text)
          return open
        }
        if (!ref) throw new Error(`${member.name}에게 쓸 팀 기본 스페이스가 없다`)
        const { sessionId, fence } = await deps.createAgentSession(hosts.connection(ref.hostId), {
          worktreeId: ref.worktreeId,
          agent: member.engine,
          text: composeFirstMessage(member, text),
          ...(member.model ? { model: member.model } : {}),
          ...(member.effort ? { effort: member.effort } : {}),
        })
        agents.setFence(ref.hostId, sessionId, fence)
        const made = { hostId: ref.hostId, worktreeId: ref.worktreeId, sessionId }
        teams.addWork(member.id, made)
        return made
      },
      status: (hostId, sessionId) => watcher.find(hostId, sessionId)?.status,
    },
    newId: () => randomUUID(),
    now: Date.now,
    fetch,
    log,
  })
  const push = new PushService({
    store,
    keyDir: join(opts.dataDir, 'push-keys'),
    ...(opts.pushFetch ? { fetch: opts.pushFetch } : {}),
    ...(opts.pushApns ? { apns: opts.pushApns } : {}),
    log,
  })
  const botName = (s: { hostId: string; sessionId: string }) => memberOf(teams.snapshot().members, s)?.name
  const sessionName = (s: AgentSummary) => botName(s) ?? s.title
  const alerter = new Alerter({
    settings: () => readSettings(store),
    push,
    ...(opts.onAlert ? { desktop: opts.onAlert } : {}),
    lang: opts.alertLang ?? (() => 'en'),
    now: Date.now,
    sessionName,
    botName,
    log,
  })
  // 기준선: 서버가 켜질 때 이미 기다리던 실행에는 알리지 않는다.
  alerter.onWorkflows(workflows.snapshot())
  workflows.on('workflows', (snap: WorkflowsSnapshot) => alerter.onWorkflows(snap))
  workflows.on('notice', (text: string) => alerter.onNotice(text))
  watcher.on('agents', (hostId: string, sessions: AgentSummary[]) => alerter.onAgents(hostId, sessions))
  if (opts.onLocalWork) {
    let last = 0
    const count = () => {
      const local = hosts.summaries().find((h) => h.isLocal)
      // 연결이 끊기면 상태를 알 수 없으므로 일하는 것으로 치지 않는다.
      const now = local?.state === 'connected' ? watcher.list(local.id).filter((s) => s.status === 'working').length : 0
      if (now === last) return
      last = now
      opts.onLocalWork!(now)
    }
    watcher.on('agents', count)
    hosts.on('hosts', count)
  }
  // 사용량: 80% 알림을 받을 곳(폰 구독 또는 맥 알림)이 있거나, 한도를 보고 일을 맡길 워크플로우가 켜져 있을 때만 읽는다.
  const readUsage = (onlyNew = false) => {
    const alert = readSettings(store).usage.alert80 && (push.has() || !!opts.onAlert)
    const gate = usage.wanted() && workflows.list().some((w) => w.on)
    if (!alert && !gate) return
    for (const h of hosts.summaries()) {
      if (h.state !== 'connected' || (onlyNew && (!gate || !usage.claim(h.id)))) continue
      try {
        const u = hosts.usageFor(h.id)
        void u.usage
          .get(u.conn, {})
          .then((engines) => {
            usage.set(h.id, engines)
            if (alert) alerter.onUsage(h.id, h.name, engines)
          })
          .catch((e: unknown) =>
            log(`사용량 읽기 실패: ${h.id.slice(0, 8)}: ${e instanceof Error ? e.message : String(e)}`),
          )
      } catch {
        // 그사이 끊긴 기기는 다음 차례에
      }
    }
  }
  const usagePoll = setInterval(() => readUsage(), opts.usagePollMs ?? 5 * 60_000)
  usagePoll.unref()
  // 기기가 붙거나 워크플로우를 켜면 다음 차례를 기다리지 않고 한 번 읽는다.
  hosts.on('hosts', () => readUsage(true))
  workflows.on('workflows', () => readUsage(true))
  runner.recover()
  tickets.on('ticketEvent', (ev: TicketEvent) => runner.onTicket(ev))
  watcher.on('agents', () => runner.onAgents())
  const ticker = setInterval(() => {
    runner.tick(Date.now())
    remind(
      store,
      new Date(),
      (text) => alerter.onNotice(text),
      (item) =>
        item.memberId
          ? runner.startCalendarAgent({ ...item, id: item.id!, memberId: item.memberId })
          : runner.startScheduled(
              item.workflowId!,
              item.ticketId,
              item.id!,
              item.time,
              [item.title, item.note].filter(Boolean).join('\n'),
            ),
    )
  }, 15_000)
  ticker.unref()
  const phoneFit = new PhoneFit({
    resize: (hostId, terminalId, size) => terminals.fit(hostId, terminalId, size),
    settings: () => phoneSettings(store),
    log,
    ...(opts.phoneMinuteMs ? { minuteMs: opts.phoneMinuteMs } : {}),
  })
  const devices = new DeviceService({
    deps,
    connection: (id) => hosts.connection(id),
    log,
    ...(opts.scrcpyJarPath ? { scrcpyJarPath: opts.scrcpyJarPath } : {}),
  })
  // 폰 크기로 바뀌거나 돌아올 때, 같은 Pitter 터미널을 보던 화면을 새 크기로 다시 그린다.
  phoneFit.on('fit', ({ hostId, terminalId }: FitEvent) => {
    if (isPitterTerminal(terminalId)) void relay.refresh(hostId, terminalId).catch(() => undefined)
  })
  let port = 0
  const browserRoutes = new BrowserRoutes({
    remote: (id) => hosts.summaries().find((h) => h.id === id)?.isLocal === false,
    open: (id) => deps.openTunnel(hosts.connection(id)),
  })
  const browser = new BrowserService({
    memoryPolicy: () => readSettings(store),
    store,
    ...(opts.browser ? { host: opts.browser } : {}),
    readDoc: (doc, a, signal) => {
      const h = hosts.gitFor(doc.hostId)
      return h.files.docChunk(h.conn, doc.worktreeId, a, signal)
    },
    routes: browserRoutes,
    pitterPorts: () =>
      [port, opts.externalPort ?? 47801, opts.cloudflarePort ?? 47802, opts.cliPort ?? 47803].filter((p) => p > 0),
  })
  browser.on('pages', (snap: BrowserSnapshot) => alerter.onSpaces(snap.spaces))
  browser.on('pages', (snap: BrowserSnapshot) => logs.keepPages(snap.pages.map((p) => p.id)))
  browser.on('console', (id: string, m: PageConsole) => logs.page(id, m))
  const ticketOf = (key: string | undefined) => {
    const n = key === undefined ? undefined : parseTicketKey(key)
    return n ? tickets.snapshot().tickets.find((t) => t.number === n) : undefined
  }
  const assigneeOf = (key: string | undefined) => {
    const id = ticketOf(key)?.assigneeId
    return id ? teams.snapshot().members.find((m) => m.id === id) : undefined
  }
  /** 담당이 그 티켓을 하는 세션. 워크플로가 연 세션이 먼저고, 없으면 담당의 메인 대화다. */
  const ticketSession = (key: string) => {
    const member = assigneeOf(key)
    const runs = workflows.snapshot().runs.filter((r) => r.ticketId === ticketOf(key)?.id)
    const works = runs.flatMap((r) => r.sessions?.findLast((s) => s.memberId === member?.id) ?? [])
    return works.at(-1) ?? member?.session
  }
  const browserSessions = new BrowserSessions({
    local: () => hosts.summaries().find((h) => h.isLocal)?.id,
    root: async (hostId, me) => deps.agentRoot(hosts.connection(hostId), me),
    isChat: (hostId, sessionId) => !!watcher.find(hostId, sessionId),
    assignee: ticketSession,
    send: async (hostId, id, text, requestId) => deps.sendToAgent(hosts.connection(hostId), { id, text, requestId }),
    changed: () => {
      browser.refresh()
      video.refresh()
    },
    log,
  })
  const browserAgents = new BrowserAgents({
    browser,
    store,
    session: (me) => browserSessions.of(me),
    resumed: (s) => void browserSessions.tell(s),
    // 세션이 묶인 팀원, 없으면 티켓의 담당 팀원.
    who: ({ me, ticket }) => {
      const at = browserSessions.of(me)
      const bound = at && memberOf(teams.snapshot().members, at)
      return (bound ?? assigneeOf(ticket))?.name
    },
  })
  const lentTabs = new LentTabs(browser)
  const files = new HeldFiles()
  const uploads = new BrowserUploads(browser, join(opts.dataDir, 'browser-uploads'), (ids) => files.take(ids))
  const screens = new BrowserScreens(browser, browserAgents, lentTabs, uploads)
  const picker = new RemotePicker(browser, browserAgents, lentTabs)
  /** 브라우저에서 고른 요소를 열린 채팅에 보낸다. */
  const sendPicked = async ({ hostId, sessionId, text, images = [] }: BrowserSend) => {
    if (!watcher.find(hostId, sessionId)) throw new BrowserError('session_gone', '닫혔거나 없는 채팅이다.')
    if (images.length && !hosts.capabilities(hostId).includes('agent-session.attachments.v1'))
      throw new BrowserError('no_images', '이 기기의 orca는 채팅 그림을 받지 못한다. 그림을 빼고 보낸다.')
    const paths: string[] = []
    for (const [i, base64] of images.entries()) {
      const name = `pitter-page-${i + 1}.png`
      paths.push(await deps.uploadAgentImage(hosts.connection(hostId), { sessionId, name, base64 }))
    }
    await agents.send(hostId, sessionId, text, paths)
  }
  const lookup = new CliLookup(hosts, log)
  const computerLinks = new ComputerLinks(store, hosts, deps, log)
  const computer = new ComputerControl({
    links: computerLinks,
    lookup,
    computer: deps.computer,
    root: async (hostId, me) => deps.agentRoot(hosts.connection(hostId), me),
    chats: {
      // 터미널 에이전트에는 카드를 띄울 채팅이 없다.
      has: (hostId, sessionId) => {
        const s = watcher.find(hostId, sessionId)
        return !!s && s.terminalId === undefined
      },
      ready: (hostId) => watcher.ready(hostId),
    },
    tell: async ({ hostId, sessionId }, text) =>
      void (await deps.sendToAgent(hosts.connection(hostId), { id: sessionId, text, requestId: randomUUID() })),
    log,
  })
  watcher.on('agents', (hostId: string) => computer.onAgents(hostId))
  computer.on('computer', ({ asks }: ComputerSnapshot) =>
    alerter.onComputer(asks, ({ hostId, sessionId }) => {
      const s = watcher.find(hostId, sessionId)
      return s && sessionName(s)
    }),
  )
  const video = new VideoService({
    store,
    engine: opts.videoEngine,
    themesDir: join(opts.dataDir, 'video', 'themes'),
    session: (me) => browserSessions.of(me),
    ...(opts.videoSpawn ? { spawn: opts.videoSpawn } : {}),
    log,
  })
  const scenes = new SceneService({ store, dir: join(opts.dataDir, 'scenes'), kitDir: opts.sceneKit, log })
  const knowledge =
    opts.knowledge &&
    new KnowledgeService({
      // 사용자가 정한 대로 Claude로, 물을 때마다 새 세션에서 묻는다.
      ai: (prompt, signal) => chat({ engine: 'claude' }, '', prompt, signal),
      ...opts.knowledge,
      store,
      dataDir: opts.dataDir,
      takeFile: (id) => files.take([id])[0]!,
      log,
    })
  void knowledge?.start()
  const channels = new ChannelService({
    toolGuide: (memberId) => botTools.guide(memberId),
    workflows,
    runner,
    teams: () => teams.snapshot().teams,
    store,
    hosts,
    deps,
    members: () => teams.snapshot().members,
    allowed: (host, engine) => usage.allowance(host, engine) === 'ok',
  })
  const app = createApi(hosts, {
    channels,
    botTools,
    calendar: opts.calendar,
    devices,
    auth: sessionTokenApiAuth(opts.sessionToken),
    store,
    files,
    teams,
    tickets,
    workflows,
    runner,
    chatImage,
    suggestions,
    video,
    scenes,
    ...(knowledge ? { knowledge } : {}),
  })
  const remote = new RemoteAccess(store)
  const lock = new AdminLock(store, remote)
  remote.on('revoked', (id: string) => push.dropDevice(id))
  remote.on('revoked', (id: string) => void lentTabs.giveBackAll(id))
  lock.onReset = () => void lentTabs.giveBackAll()
  const pickWrites = new Map<string, Promise<void>>()
  const wsDeps = {
    pickWrites,
    rememberCodex: () => readSettings(store).rememberCodexChatPicks,
    hosts,
    files,
    relay,
    terminals,
    connections: ssh,
    transfers,
    mail,
    agents,
    watcher,
    asks,
    work,
    phoneFit,
    teams,
    tickets,
    notes,
    workflows,
    devices,
    alerts: alerter,
    onBell: (hostId: string, terminalId: string) =>
      void alerter.onBell(`${hostId}-${terminalId}`, async () => {
        const open = ssh.list().find((x) => x.terminalId === terminalId)
        if (open) return { title: connections.get(open.connectionId).name }
        for (const { worktrees } of await hosts.tree(hostId))
          for (const w of worktrees) {
            const at = w.terminals.find((x) => x.id === terminalId)
            if (at) return { worktree: w.displayName, title: at.paneTitle || at.title }
          }
        return {}
      }),
    browser,
    computer,
    video,
    scenes,
    ...(knowledge ? { knowledge } : {}),
    screens,
    daemons,
    deps,
    log,
  }
  const tailscaleExec = opts.tailscale === undefined ? systemTailscaleExec() : opts.tailscale
  const review = { hosts, notes, agents, deps }
  const external = new ExternalAccess({
    connections: { store: connections, terminals: ssh, files: fileServices },
    botTools,
    channels,
    review,
    calendar: opts.calendar,
    store,
    files,
    remote,
    lock,
    hosts,
    worktrees,
    awake: opts.awake,
    logs,
    teams,
    tickets,
    workflows,
    runner,
    chatImage,
    suggestions,
    devices,
    push,
    browser: { service: browser, agents: browserAgents, lent: lentTabs, picker, send: sendPicked },
    computer,
    video,
    ...(knowledge ? { knowledge } : {}),
    tailscale: createTailscale(tailscaleExec),
    createWs: (authorize, allowedOrigins) => createWsHandler({ ...wsDeps, authorize, allowedOrigins }),
    port: opts.externalPort ?? 47801,
    ...(opts.webRoot ? { webRoot: opts.webRoot } : {}),
    log,
  })
  app.get('/api/v1/whoami', (c) => c.json({ kind: 'local' } satisfies WhoAmI))
  mountAdminLockRoutes(app, lock)
  mountWorktreeRoutes(app, worktrees)
  mountMachineRoutes(app, hosts)
  mountLogRoutes(app, logs)
  mountReviewRoutes(app, review)
  mountComputerRoutes(app, computer)
  mountConnectionRoutes(app, connections, ssh)
  mountRemoteFileRoutes(app, fileServices)
  if (mail) mountMailRoutes(app, mail)
  mountBrowserRoutes(app, browser, browserAgents, {
    lent: lentTabs,
    picker: new BrowserPicker(browser, browserAgents),
    ...(opts.browser ? { importer: new BrowserImporter({ browser, home: opts.browsersHome ?? homedir() }) } : {}),
    send: sendPicked,
  })
  // pitter 명령은 화면과 다른 토큰을 쓴다. 정적 파일 처리보다 먼저 붙인다.
  const cliToken = randomBytes(32).toString('hex')
  const messages = new CliMessages(hosts, lookup, deps, log, {
    teams,
    open: (hostId, sessionId) => !!watcher.find(hostId, sessionId),
  })
  const cliTerminals = new CliTerminals(hosts, lookup, deps, store, log)
  const taskWatch = new TaskWatch({ tasks: saved, hosts, watcher, deps, log })
  const tasks = new CliTasks(hosts, lookup, messages, deps, saved, taskWatch)
  const halts = new ChatHalt({
    hosts,
    watcher,
    deps,
    note: (id, e) =>
      log(`채팅 목록 확인 실패: ${id.slice(0, 8)}: ${e instanceof Error ? e.constructor.name : typeof e}`),
  })
  const sessions = new CliSessions({
    hosts,
    lookup,
    messages,
    deps,
    halts,
    store,
    tasks: saved,
    assistant: () => teams.assistant.session,
  })
  // 도구 명령을 부른 세션의 봇. 채널이 연 세션과 팀원에 묶인 세션에서 찾는다. /clear한 채팅은 첫 ID로 다시 찾는다.
  const botOf = async (caller: { hostId: string | undefined }, me: string) => {
    const find = (sessionId: string) =>
      channels.snapshot().sessions.find((s) => s.hostId === caller.hostId && s.sessionId === sessionId)?.memberId ??
      memberOf(teams.snapshot().members, { hostId: caller.hostId, sessionId })?.id
    if (!caller.hostId) return undefined
    const direct = find(me)
    if (direct) return direct
    const root = await deps.agentRoot(hosts.connection(caller.hostId), me).catch(() => undefined)
    return root && root !== me ? find(root) : undefined
  }
  const cli = {
    tickets,
    teams,
    lookup,
    messages,
    sessions,
    tasks,
    terminals: cliTerminals,
    browser: browserAgents,
    computer,
    video,
    scenes: { service: scenes, shots: new SceneShots(scenes, browserAgents) },
    design: new DesignChecks(browserAgents),
    tools: { service: botTools, botOf },
  }
  app.route(
    '/cli/v1',
    createCliRoutes(cli, (token) => (sameToken(token, cliToken) ? lookup.local() : undefined)),
  )
  const cliDevices = new CliDevices(store, hosts)
  const cliRemote = new CliRemote({
    devices: cliDevices,
    services: cli,
    store,
    tailscale: createTailscale(tailscaleExec, CLI_HTTPS_PORT),
    port: opts.cliPort ?? 47803,
    bundleDir: opts.cliBundle,
    retryMs: opts.cliRetryMs ?? 30_000,
    log,
  })
  const cloudflare = new CloudflareAccess({
    store,
    ext: external,
    cloudflared:
      opts.cloudflared ??
      createCloudflared({ bin: systemCloudflaredBin(), log, pidFile: join(opts.dataDir, 'cloudflared.pid') }),
    port: opts.cloudflarePort ?? 47802,
    ...(opts.accessFetch ? { fetch: opts.accessFetch } : {}),
    log,
  })
  // 관리 API는 맥 창과 폰이 같은 것을 쓴다. 폰에서는 추가 잠금 뒤에 놓인다.
  const mountAdmin = (a: Hono) => {
    mountHostAdminRoutes(a, hosts, log)
    mountComputerSettingRoutes(a, computerLinks)
    mountRemoteRoutes(a, external, remote)
    mountDaemonRoutes(a, hosts, daemons)
    mountCliDeviceRoutes(a, hosts, cliDevices, cliRemote)
    mountCloudflareRoutes(a, cloudflare)
  }
  mountAdmin(app)
  external.setAdmin(mountAdmin, cloudflare)
  if (opts.webRoot) {
    app.use('/*', serveStatic({ root: opts.webRoot }))
    app.get('*', serveStatic({ root: opts.webRoot, path: 'index.html' }))
  }

  const origins = () => [`http://127.0.0.1:${port}`, `http://localhost:${port}`, ...(opts.extraOrigins ?? [])]
  const ws = createWsHandler({
    ...wsDeps,
    authorize: sessionTokenAuth(opts.sessionToken),
    allowedOrigins: origins,
  })
  const server = createServer(getRequestListener(app.fetch))
  server.on('upgrade', ws.handleUpgrade)
  port = await listen(server, opts.port ?? 47800)
  try {
    writeCliConnection(opts.dataDir, { v: 1, url: `http://127.0.0.1:${port}`, token: cliToken })
  } catch (e) {
    // 명령만 못 쓸 뿐 앱은 계속 켠다.
    log(`pitter 명령 접속 정보를 쓰지 못했다: ${(e as NodeJS.ErrnoException).code ?? '알 수 없는 오류'}`)
  }
  hosts.start()
  mail?.start()
  taskWatch.start()
  daemons.start()
  await external.resume()
  await cloudflare.resume()
  await cliRemote.sync()
  log(`서버 시작: http://127.0.0.1:${port}`)
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    browser,
    browserAgents,
    resealSecrets: (reseal) => connections.reseal(reseal),
    wake: () => mail?.wake(),
    close: async () => {
      channels.close()
      mail?.close()
      await transfers.close()
      remoteFiles.close()
      ssh.close()
      taskWatch.stop()
      video.close()
      await knowledge?.close()
      computer.close()
      // 화면이 먼저 끝나야 남은 타이머가 지운 공간을 읽지 않는다.
      screens.close()
      await browserAgents.close()
      await browser.close()
      await browserRoutes.close()
      removeCliConnection(opts.dataDir, cliToken)
      clearInterval(ticker)
      devices.closeAll()
      logs.close()
      clearInterval(usagePoll)
      await phoneFit.closeAll()
      await cloudflare.close()
      await cliRemote.close()
      await external.close()
      watcher.stopAll()
      hosts.stop()
      daemons.stop()
      ws.close()
      server.closeAllConnections()
      await new Promise<void>((r) => server.close(() => r()))
      store.close()
    },
  }
}

async function listen(server: ReturnType<typeof createServer>, first: number): Promise<number> {
  for (let p = first; ; p++) {
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(p, '127.0.0.1', () => {
          server.off('error', reject)
          resolve()
        })
      })
      return (server.address() as AddressInfo).port
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE' || first === 0 || p > first + 50) throw e
    }
  }
}
