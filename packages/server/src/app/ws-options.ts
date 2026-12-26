import type { MailService } from '../mail/mail.js'
import type { SceneService } from '../scenes/scenes.js'
import type { IncomingMessage } from 'node:http'
import type { EventEmitter } from 'node:events'
import { type HeldFiles } from '../agents/agent-files.js'
import type { AgentRelay } from '../agents/agent-relay.js'
import type { AgentStatusWatcher } from '../agents/agent-status.js'
import type { AskWatcher } from '../agents/asks.js'
import type { WorkFloor } from '../agents/work-floor.js'
import type { DeviceService } from '../devices/devices.js'
import type { BrowserScreens } from '../browser/browser-screen.js'
import type { BrowserService } from '../browser/browser.js'
import type { ComputerControl } from '../computer/computer-control.js'
import type { HostsService } from '../hosts/hosts-service.js'
import type { TeamsService } from '../teams/teams.js'
import type { NotesService } from '../git/notes.js'
import type { TicketsService } from '../teams/tickets.js'
import type { WorkflowsService } from '../workflows/workflows.js'
import { type PhoneFit } from '../terminals/phone-fit.js'
import type { OrcaDeps } from '../orca/orca-deps.js'
import type { TerminalRelay } from '../terminals/terminal-relay.js'
import { type DaemonLinks } from '../hosts/daemon-links.js'
import type { Transfers } from '../connections/transfers.js'
import type { SshTerminals } from '../connections/ssh-terminals.js'
import type { Terminals } from '../terminals/terminals.js'
import type { VideoService } from '../video/video.js'
import type { KnowledgeService } from '../knowledge/knowledge.js'

export type WsOptions = {
  onBell?: (hostId: string, terminalId: string) => void
  pickWrites: Map<string, Promise<void>>
  rememberCodex(): boolean
  hosts: HostsService
  relay: TerminalRelay
  terminals: Terminals
  /** 저장한 서버의 SSH 터미널. */
  connections?: SshTerminals
  /** 저장한 서버와 주고받는 전송. */
  transfers?: Transfers
  /** Mail. Its news goes to the desktop window only. */
  mail?: MailService | undefined
  agents: AgentRelay
  watcher: AgentStatusWatcher
  asks: AskWatcher
  work: WorkFloor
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
  /** 영상 작업. */
  video?: VideoService
  scenes?: SceneService
  /** 지식. 바뀌었다는 것과 개수만 보낸다. */
  knowledge?: KnowledgeService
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
