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
  /** SSH terminals of saved servers. */
  connections?: SshTerminals
  /** Transfers to and from saved servers. */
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
  /** Device pane. When present, /api/v1/device-ws is accepted too. */
  devices?: DeviceService
  /** The alerter ('alert' events). Passed to the screen as is. */
  alerts?: EventEmitter
  /** Browser tabs and spaces. Devices are sent only the spaces. */
  browser?: BrowserService
  /** App control cards and permissions. */
  computer?: ComputerControl
  /** Video jobs. */
  video?: VideoService
  scenes?: SceneService
  /** Knowledge. Sends only that it changed, and the counts. */
  knowledge?: KnowledgeService
  /** Screens of agent spaces. When present, /api/v1/browser-ws is accepted too. */
  screens?: BrowserScreens
  /** krill daemons on devices. /api/v1/screen-ws attaches to their screens. */
  daemons: DaemonLinks
  deps: OrcaDeps
  files: HeldFiles
  /** Who sent the upgrade request. undefined means 401. */
  authorize: (req: IncomingMessage, url: URL) => WsIdentity | undefined
  allowedOrigins: () => string[]
  log: (line: string) => void
}

export type WsIdentity = { kind: 'local' } | { kind: 'device'; id: string }
