import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { getRequestListener } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { AgentRelay } from './agent-relay.js'
import { AgentStatusWatcher } from './agent-status.js'
import { DeviceService } from './devices.js'
import { HostsService } from './hosts-service.js'
import { ExternalAccess, mountRemoteRoutes } from './external.js'
import { createApi, sessionTokenApiAuth } from './http.js'
import { realOrcaDeps, type OrcaDeps } from './orca-deps.js'
import { PHONE_CLIENT_ID, PhoneFit } from './phone-fit.js'
import { openStore } from './store.js'
import { TeamsService } from './teams.js'
import { TicketsService } from './tickets.js'
import { WorkflowsService } from './workflows.js'
import { WorkflowEngine, type TicketEvent } from './workflow-engine.js'
import { composeFirstMessage } from '@krill/protocol'
import { TerminalRelay } from './terminal-relay.js'
import { RemoteAccess } from './remote.js'
import { createTailscale, systemTailscaleExec, type TailscaleExec } from './tailscale.js'
import { createWsHandler, sessionTokenAuth } from './ws.js'

export type { OrcaDeps } from './orca-deps.js'
/** 데스크톱이 함께 싣는 scrcpy jar를 확인할 때 쓴다. */
export { SCRCPY_JAR_SHA256, defaultScrcpyJarPath } from '@krill/orca-client'

export type KrillServerOptions = {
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
  /** tailscale CLI 실행기. 기본은 이 컴퓨터의 CLI, null이면 없음. */
  tailscale?: TailscaleExec | null
  /** 폰 크기 복원 지연의 1분 길이(ms). e2e에서 줄인다. */
  phoneMinuteMs?: number
  /** scrcpy-server jar 경로. 묶은 앱(데스크톱)은 vendor 폴더가 없어 자원 폴더 경로를 넘긴다. */
  scrcpyJarPath?: string
}

export type KrillServer = { url: string; port: number; close(): Promise<void> }

/** orca가 krill 서버를 한 기기(데스크톱 클라이언트)로 본다. */
export const KRILL_CLIENT_ID = 'krill-desktop'

/** 폰 크기 설정(설계 6.4). 기본은 폰이 떠나고 5분 뒤 복원. */
export function phoneSettings(store: { getSetting<T>(k: string, f: T): T }) {
  return {
    keepPhoneSize: store.getSetting('keepPhoneSize', false),
    restoreMinutes: store.getSetting('restoreMinutes', 5),
  }
}

export async function startKrillServer(opts: KrillServerOptions): Promise<KrillServer> {
  const log = opts.log ?? ((line: string) => console.log(`[krill] ${line}`))
  const deps = opts.orca ?? realOrcaDeps()
  deps.setOrcaClientHome(join(opts.dataDir, 'orca-client'))
  const store = openStore(opts.dataDir)
  const hosts = new HostsService(store, deps, log)
  const teams = new TeamsService(store)
  const tickets = new TicketsService(store, teams)
  const workflows = new WorkflowsService(store, {
    team: (id) => teams.team(id),
    member: (id) => teams.member(id),
    people: (ids) => ids.flatMap((id) => teams.snapshot().members.filter((m) => m.id === id)),
  })
  teams.on('memberDeleted', (id: string) => {
    tickets.unassign(id)
    workflows.dropOwner('member', id)
  })
  teams.on('teamDeleted', (id: string) => workflows.dropOwner('team', id))
  const relay = new TerminalRelay({
    deps,
    connection: (id) => hosts.connection(id),
    clientId: KRILL_CLIENT_ID,
    onStreamEnd: (hostId, why) => {
      if (why.reason !== 'end') hosts.reportFailure(hostId, why.error ?? why.reason ?? 'stream closed')
    },
  })
  const watcher = new AgentStatusWatcher({ deps, connection: (id) => hosts.connection(id), log })
  hosts.on('hosts', (list) => watcher.sync(list))
  const agents = new AgentRelay({
    deps,
    connection: (id) => hosts.connection(id),
    capabilities: (id) => hosts.capabilities(id),
    clientId: KRILL_CLIENT_ID,
    log,
  })
  const runner = new WorkflowEngine({
    workflows,
    tickets,
    teams,
    agents: {
      // 묶인 세션이 살아 있으면 거기에 보내고, 아니면 새 세션(첫 메시지에 지시문)을 만들어 묶는다.
      dispatch: async (member, ref, text) => {
        const b = member.session
        if (b && watcher.find(b.hostId, b.sessionId)) {
          await agents.send(b.hostId, b.sessionId, text)
          return { hostId: b.hostId, sessionId: b.sessionId }
        }
        if (!ref) throw new Error(`${member.name}에게 쓸 팀 기본 스페이스가 없다`)
        const { sessionId, fence } = await deps.createAgentSession(hosts.connection(ref.hostId), {
          worktreeId: ref.worktreeId,
          agent: member.engine,
          text: composeFirstMessage(member.instructions, text),
          ...(member.model ? { model: member.model } : {}),
        })
        agents.setFence(ref.hostId, sessionId, fence)
        teams.bindSession(member.id, { ...ref, sessionId })
        return { hostId: ref.hostId, sessionId }
      },
      status: (hostId, sessionId) => watcher.find(hostId, sessionId)?.status,
    },
    newId: () => randomUUID(),
    now: Date.now,
    fetch,
    log,
  })
  runner.recover()
  tickets.on('ticketEvent', (ev: TicketEvent) => runner.onTicket(ev))
  watcher.on('agents', () => runner.onAgents())
  const ticker = setInterval(() => runner.tick(Date.now()), 15_000)
  ticker.unref()
  const phoneFit = new PhoneFit({
    resize: (hostId, terminalId, size) =>
      deps.resizeForClient(hosts.connection(hostId), terminalId, PHONE_CLIENT_ID, size),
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
  const app = createApi(hosts, {
    devices,
    auth: sessionTokenApiAuth(opts.sessionToken),
    log,
    store,
    teams,
    tickets,
    workflows,
    runner,
  })
  const remote = new RemoteAccess(store)
  const wsDeps = {
    hosts,
    relay,
    agents,
    watcher,
    phoneFit,
    teams,
    tickets,
    workflows,
    devices,
    deps,
    clientId: KRILL_CLIENT_ID,
    log,
  }
  const external = new ExternalAccess({
    store,
    remote,
    hosts,
    teams,
    tickets,
    workflows,
    runner,
    devices,
    tailscale: createTailscale(opts.tailscale === undefined ? systemTailscaleExec() : opts.tailscale),
    createWs: (authorize, allowedOrigins) => createWsHandler({ ...wsDeps, authorize, allowedOrigins }),
    port: opts.externalPort ?? 47801,
    ...(opts.webRoot ? { webRoot: opts.webRoot } : {}),
    log,
  })
  mountRemoteRoutes(app, external, remote)
  if (opts.webRoot) {
    app.use('/*', serveStatic({ root: opts.webRoot }))
    app.get('*', serveStatic({ root: opts.webRoot, path: 'index.html' }))
  }

  let port = 0
  const origins = () => [`http://127.0.0.1:${port}`, `http://localhost:${port}`, ...(opts.extraOrigins ?? [])]
  const ws = createWsHandler({ ...wsDeps, authorize: sessionTokenAuth(opts.sessionToken), allowedOrigins: origins })
  const server = createServer(getRequestListener(app.fetch))
  server.on('upgrade', ws.handleUpgrade)
  port = await listen(server, opts.port ?? 47800)
  hosts.start()
  await external.resume()
  log(`서버 시작: http://127.0.0.1:${port}`)
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    close: async () => {
      clearInterval(ticker)
      devices.closeAll()
      await phoneFit.closeAll()
      await external.close()
      watcher.stopAll()
      hosts.stop()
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
