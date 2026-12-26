import { BotHomes } from './channels/bot-home.js'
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
import { httpTimeouts } from './shared/http-timeouts.js'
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
import { ExternalAccess, mountRemoteRoutes, type OnRoutes } from './app/external.js'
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
import { Captures, type CaptureMenus } from './capture/captures.js'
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
/** Used to check the scrcpy jar that the desktop app ships with. */
export { SCRCPY_JAR_SHA256, defaultScrcpyJarPath } from '@pitter/orca-client'
export type { BrowserAgents } from './browser/browser-agent.js'
export { ROUTE_HEADER, type RouteFailure, type RouteProxy } from './browser/browser-route.js'
export type { BrowserHost, BrowserHostEvents } from './browser/browser-host.js'
export type { BrowserService } from './browser/browser.js'
export { siteOf } from './browser/browser-site.js'

export type PitterServerOptions = {
  calendar?: CalendarService
  dataDir: string
  /** Where each bot keeps its folder. Without it, channel bots work directly in the linked worktree. */
  botsDir?: string
  sessionToken: string
  /** Default 47800. If it is taken, the next free port. 0 means any free port. */
  port?: number
  webRoot?: string
  /** To allow another origin during development, such as Vite. */
  extraOrigins?: string[]
  orca?: OrcaDeps
  log?: (line: string) => void
  /** Local port for external access only (default 47801, 0 for a free port). */
  externalPort?: number
  /** Local port where the pitter command on other devices comes in (default 47803, 0 for a free port). */
  cliPort?: number
  /** How often to retry when that door could not be opened (default 30 seconds). */
  cliRetryMs?: number
  /** Folder of the command bundle to install on other devices. Without it, installing is not possible. */
  cliBundle?: string
  /** Runs the tailscale CLI. Defaults to this computer's CLI; null means none. */
  tailscale?: TailscaleExec | null
  /** Local port the Cloudflare tunnel service points to (default 47802, 0 for a free port). */
  cloudflarePort?: number
  /** Runs cloudflared (for tests). Defaults to this computer's cloudflared. */
  cloudflared?: Cloudflared
  /** fetch that gets the Access public keys (certs) (for tests). */
  accessFetch?: typeof fetch
  /** Length of one minute (ms) in the phone-size restore delay. e2e shortens it. */
  phoneMinuteMs?: number
  /** Path of the scrcpy-server jar. The bundled app (desktop) has no vendor folder, so it passes a path in its resources folder. */
  scrcpyJarPath?: string
  /** macOS notifications (shown by Electron main). */
  onAlert?: (a: DesktopAlert) => void
  /** When the number of agents working on this computer changes. Used to prevent sleep. */
  onLocalWork?: (working: number) => void
  /** Sleep prevention on this computer. When passed, phones can see and change it too. */
  awake?: Awake
  /** Language of the macOS notification text. Default en. */
  alertLang?: () => 'en' | 'ko'
  /** fetch that sends to push services (for tests). */
  pushFetch?: typeof fetch
  /** Request sent to APNs (replaced in tests). */
  pushApns?: Post
  /** Interval of the 80% usage check (ms). Default 5 minutes. */
  usagePollMs?: number
  /** What opens browser pages (Electron main). Without it the browser is unavailable. */
  browser?: BrowserHost
  /** Home folder to look in for other browsers to import from. Tests pass another place so real data is not read. */
  browsersHome?: string
  /** Pitter daemon file inside this app. If a connected daemon differs from it, an update is suggested. */
  daemonFile?: string
  /** Keychain that locks connection secrets. Without it, secrets are not saved. */
  secrets?: SecretBox
  /** Mail. Without the bundled cleaning thread the feature is off. The rest is for tests. */
  mail?: Pick<MailOptions, 'cleaner' | 'endpoints' | 'times'>
  /** Video engine (vengine) executable. Without it, video features are reported as unavailable. */
  videoEngine?: string
  /** Bundled 3D scene kit folder. Without it, scenes are reported as unable to open. */
  sceneKit?: string
  /** Knowledge folder and bundled files. Without them the knowledge feature stays off. */
  knowledge?: KnowledgeFiles
  /** Runs the video engine (for tests). */
  videoSpawn?: EngineSpawn
  /** Reads the desktop menus as text. Only the desktop app provides it. */
  menus?: CaptureMenus
  /** Reports the assembled routes (for tests) to compare with the command table. */
  onRoutes?: OnRoutes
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

/** orca sees the Pitter server as one device (a desktop client). */
export const PITTER_CLIENT_ID = 'krill-desktop'

/** Phone-size setting (design 6.4). By default it is restored 5 minutes after the phone leaves. */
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
      if (!local) throw new LogError('Not connected to orca on this computer.')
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
  // The screen rereads the list and the open terminals on a single notification.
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
    // State from while it was disconnected is stale, so it is not shown.
    terminals: (id) => {
      const daemon = daemons.get(id)
      return daemon?.state === 'connected' ? terminalAgents(id, daemon.sessions) : []
    },
    // The assistant's own repository is always hidden, but the assistant must be visible.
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
    // The video engine is created below. By the time a node runs, it exists.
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
      // Nothing is sent to the main conversation. Continue the session this run opened, or create a new one (with the instructions in the first message).
      dispatch: async (member, ref, text, open) => {
        if (open) {
          await agents.send(open.hostId, open.sessionId, text)
          return open
        }
        if (!ref) throw new Error(`${member.name} has no default team space to use`)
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
  // Baseline: runs already waiting when the server starts are not announced.
  alerter.onWorkflows(workflows.snapshot())
  workflows.on('workflows', (snap: WorkflowsSnapshot) => alerter.onWorkflows(snap))
  workflows.on('notice', (text: string) => alerter.onNotice(text))
  watcher.on('agents', (hostId: string, sessions: AgentSummary[]) => alerter.onAgents(hostId, sessions))
  if (opts.onLocalWork) {
    let last = 0
    const count = () => {
      const local = hosts.summaries().find((h) => h.isLocal)
      // When disconnected the state is unknown, so it does not count as working.
      const now = local?.state === 'connected' ? watcher.list(local.id).filter((s) => s.status === 'working').length : 0
      if (now === last) return
      last = now
      opts.onLocalWork!(now)
    }
    watcher.on('agents', count)
    hosts.on('hosts', count)
  }
  // Usage: read only when something can receive the 80% alert (a phone subscription or macOS notifications), or when a workflow that hands out work by limit is on.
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
            log(`could not read usage: ${h.id.slice(0, 8)}: ${e instanceof Error ? e.message : String(e)}`),
          )
      } catch {
        // A device that dropped in the meantime waits for the next round
      }
    }
  }
  const usagePoll = setInterval(() => readUsage(), opts.usagePollMs ?? 5 * 60_000)
  usagePoll.unref()
  // When a device attaches or a workflow is turned on, read once without waiting for the next round.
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
  // When switching to or from phone size, redraw screens watching the same Pitter terminal at the new size.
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
  /** The session where the assignee works on that ticket. A session opened by a workflow comes first; otherwise the assignee's main conversation. */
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
    // The member the session is tied to, or else the ticket's assignee.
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
  /** Sends an element picked in the browser to an open chat. */
  const sendPicked = async ({ hostId, sessionId, text, images = [] }: BrowserSend) => {
    if (!watcher.find(hostId, sessionId))
      throw new BrowserError('session_gone', 'That chat is closed or does not exist.')
    if (images.length && !hosts.capabilities(hostId).includes('agent-session.attachments.v1'))
      throw new BrowserError('no_images', 'orca on this device cannot receive chat images. Send it without the image.')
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
      // A terminal agent has no chat to show the card in.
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
      // As the user decided, ask Claude, in a new session for every question.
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
    ...(opts.botsDir ? { homes: new BotHomes({ dir: opts.botsDir, hosts, deps }) } : {}),
    tasks: () => saved.all(),
    asks: (t) => watcher.find(t.hostId, t.sessionId)?.status === 'attention',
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
    ...(opts.onRoutes ? { onRoutes: opts.onRoutes } : {}),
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
  // The pitter command uses a different token from the screen. Attach it before static file handling.
  const cliToken = randomBytes(32).toString('hex')
  const messages = new CliMessages(hosts, lookup, deps, log, {
    teams,
    open: (hostId, sessionId) => !!watcher.find(hostId, sessionId),
  })
  const cliTerminals = new CliTerminals(hosts, lookup, deps, store, log)
  const taskWatch = new TaskWatch({ tasks: saved, hosts, watcher, deps, log })
  const tasks = new CliTasks(hosts, lookup, messages, deps, saved, taskWatch, (owner, to, agent) =>
    channels.worker(owner, to, agent),
  )
  const halts = new ChatHalt({
    hosts,
    watcher,
    deps,
    note: (id, e) =>
      log(`could not check the chat list: ${id.slice(0, 8)}: ${e instanceof Error ? e.constructor.name : typeof e}`),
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
  // The bot of the session that called the tool command. Looked up in sessions opened by a channel and sessions tied to a member. A chat after /clear is looked up again by its first ID.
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
    capture: new Captures(browserAgents, { webRoot: opts.webRoot, menus: opts.menus }),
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
  // The Mac window and phones use the same admin API. On phones it sits behind the extra lock.
  const mountAdmin = (a: Hono) => {
    mountHostAdminRoutes(a, hosts, log)
    mountComputerSettingRoutes(a, computerLinks)
    mountRemoteRoutes(a, external, remote)
    mountDaemonRoutes(a, hosts, daemons)
    mountCliDeviceRoutes(a, hosts, cliDevices, cliRemote)
    mountCloudflareRoutes(a, cloudflare)
  }
  mountAdmin(app)
  opts.onRoutes?.('local', app.routes)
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
  const server = createServer(httpTimeouts, getRequestListener(app.fetch))
  server.on('upgrade', ws.handleUpgrade)
  port = await listen(server, opts.port ?? 47800)
  try {
    writeCliConnection(opts.dataDir, { v: 1, url: `http://127.0.0.1:${port}`, token: cliToken })
  } catch (e) {
    // Only the command is unavailable; the app still starts.
    log(
      `could not write the pitter command connection details: ${(e as NodeJS.ErrnoException).code ?? 'unknown error'}`,
    )
  }
  hosts.start()
  mail?.start()
  taskWatch.start()
  daemons.start()
  await external.resume()
  await cloudflare.resume()
  await cliRemote.sync()
  log(`server started: http://127.0.0.1:${port}`)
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
      // The screen must finish first so that leftover timers do not read a deleted space.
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
