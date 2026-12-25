import type { IncomingMessage } from 'node:http'
import type { EventEmitter } from 'node:events'
import type { HeldFiles } from './agent-files.js'
import type { AgentRelay } from './agent-relay.js'
import type { AgentStatusWatcher } from './agent-status.js'
import type { AskWatcher } from './asks.js'
import type { DeviceService } from './devices.js'
import type { BrowserScreens } from './browser-screen.js'
import type { BrowserService } from './browser.js'
import type { ComputerControl } from './computer-control.js'
import type { HostsService } from './hosts-service.js'
import type { TeamsService } from './teams.js'
import type { NotesService } from './notes.js'
import type { TicketsService } from './tickets.js'
import type { WorkflowsService } from './workflows.js'
import type { PhoneFit } from './phone-fit.js'
import type { OrcaDeps } from './orca-deps.js'
import type { TerminalRelay } from './terminal-relay.js'
import type { DaemonLinks } from './daemon-links.js'
import type { Terminals } from './terminals.js'
import type { VideoService } from './video.js'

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
  /** 영상 작업. */
  video?: VideoService
  /** 에이전트 공간의 화면. 있으면 /api/v1/browser-ws도 받는다. */
  screens?: BrowserScreens
  /** 기기의 Pitter 데몬. /api/v1/screen-ws가 그 화면에 붙는다. */
  daemons: DaemonLinks
  deps: OrcaDeps
  files: HeldFiles
  /** 업그레이드 요청을 누가 보냈는지. undefined면 401. */
  authorize: (req: IncomingMessage, url: URL) => WsIdentity | undefined
  allowedOrigins: () => string[]
  log: (line: string) => void
}

export type WsIdentity = { kind: 'local' } | { kind: 'device'; id: string }
