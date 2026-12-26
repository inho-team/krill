import type { EventEmitter } from 'node:events'
import type { Duplex } from 'node:stream'
import * as orca from '@pitter/orca-client'
import type { HostState, OrcaConnection } from '@pitter/orca-client'
import { localControlPairing, localPairingCode, revokeLocalPairing } from './local-pairing.js'

export type HostConnectionLike = EventEmitter & {
  state: HostState
  start(): void
  stop(): void
  reportFailure(reason: string): void
}

/** The orca features the server uses. Tests replace them with fakes. */
export type OrcaDeps = {
  setOrcaClientHome: typeof orca.setOrcaClientHome
  pairFromCode: typeof orca.pairFromCode
  localPairingCode: () => Promise<string>
  localControlPairing: typeof localControlPairing
  revokeLocalPairing: typeof revokeLocalPairing
  hostConnection: (conn: OrcaConnection) => HostConnectionLike
  assistantWorktree: typeof orca.assistantWorktree
  botFolder: typeof orca.botFolder
  listRepos: typeof orca.listRepos
  listProjectGroups: typeof orca.listProjectGroups
  listWorktrees: typeof orca.listWorktrees
  listTerminals: typeof orca.listTerminals
  startTerminalAgent: typeof orca.startTerminalAgent
  launchTerminalAgent: typeof orca.launchTerminalAgent
  createTerminal: typeof orca.createTerminal
  quickCommands: typeof orca.quickCommands
  changeTerminalBuffer: typeof orca.changeTerminalBuffer
  setPaneTitle: typeof orca.setPaneTitle
  createTerminalAt: typeof orca.createTerminalAt
  closeTerminal: typeof orca.closeTerminal
  sendInput: typeof orca.sendInput
  listTerminalsPage: typeof orca.listTerminalsPage
  createTerminalOnce: typeof orca.createTerminalOnce
  readTerminal: typeof orca.readTerminal
  sendToTerminal: typeof orca.sendToTerminal
  terminalOccupant: typeof orca.terminalOccupant
  closeTerminalChecked: typeof orca.closeTerminalChecked
  updateViewport: typeof orca.updateViewport
  openTerminalStream: typeof orca.openTerminalStream
  listAgents: typeof orca.listAgents
  agentPlaces: typeof orca.agentPlaces
  agentRoot: typeof orca.agentRoot
  listOpenAgents: typeof orca.listOpenAgents
  subscribeAgentStatus: typeof orca.subscribeAgentStatus
  openAgentStream: typeof orca.openAgentStream
  createAgentSession: typeof orca.createAgentSession
  createEmptyAgentSession: typeof orca.createEmptyAgentSession
  createWorktree: typeof orca.createWorktree
  pinWorktree: typeof orca.pinWorktree
  removeWorktree: typeof orca.removeWorktree
  mergedWorktrees: typeof orca.mergedWorktrees
  atRiskFiles: typeof orca.atRiskFiles
  defaultBaseRef: typeof orca.defaultBaseRef
  searchBaseRefs: typeof orca.searchBaseRefs
  sendToAgent: typeof orca.sendToAgent
  waitForAgent: typeof orca.waitForAgent
  readAgent: typeof orca.readAgent
  sendAgentMessage: typeof orca.sendAgentMessage
  clearAgentSession: typeof orca.clearAgentSession
  uploadAgentImage: typeof orca.uploadAgentImage
  attachAgentFiles: typeof orca.attachAgentFiles
  stopAgent: typeof orca.stopAgent
  respondApproval: typeof orca.respondApproval
  respondQuestion: typeof orca.respondQuestion
  changeQueue: typeof orca.changeQueue
  agentOptions: typeof orca.agentOptions
  agentModelCatalog: typeof orca.agentModelCatalog
  rememberCodexPicks: typeof orca.rememberCodexPicks
  setAgentOption: typeof orca.setAgentOption
  closeAgentSession: typeof orca.closeAgentSession
  agentLoad: typeof orca.agentLoad
  holdAgentSession: typeof orca.holdAgentSession
  agentProviderSession: typeof orca.agentProviderSession
  readLinkPreview: typeof orca.readLinkPreview
  readAgentVisual: typeof orca.readAgentVisual
  readChatImage: typeof orca.readChatImage
  resizeForClient: typeof orca.resizeForClient
  git: orca.OrcaGit
  reviews: orca.OrcaReviews
  files: orca.OrcaFiles
  deviceTools: typeof orca.orcaDeviceTools
  quickLibrary: typeof orca.orcaQuickCommands
  cleanupRules: typeof orca.orcaCleanupRules
  launchPreferences: typeof orca.orcaLaunchPreferences
  projectPreferences: typeof orca.orcaProjectPreferences
  hostPreferences: typeof orca.orcaHostPreferences
  terminalFiles: orca.OrcaTerminalFiles
  usage: orca.OrcaUsage
  /** Status bar: ports, resources, agent CLI updates. */
  machine: orca.OrcaMachine
  speech: orca.OrcaSpeech
  /** Called only over the control-only connection. */
  computer: orca.OrcaComputer
  /** Device pane: orca tunnels, emulator RPC, adb over a tunnel, scrcpy. */
  openTunnel: typeof orca.openTunnel
  emulator: orca.OrcaEmulator
  adb: (open: () => Promise<Duplex>) => DeviceAdb
  startScrcpy: (adb: orca.ScrcpyAdb, serial: string, opts: orca.StartScrcpyOptions) => Promise<orca.ScrcpySession>
}

/** The part of adb the device service uses. */
export type DeviceAdb = Pick<orca.AdbClient, 'devices' | 'avdName' | 'shell'> & orca.ScrcpyAdb

export function realOrcaDeps(): OrcaDeps {
  return {
    setOrcaClientHome: orca.setOrcaClientHome,
    pairFromCode: orca.pairFromCode,
    localPairingCode,
    localControlPairing,
    revokeLocalPairing,
    hostConnection: (conn) => orca.HostConnection.forOrca(conn),
    assistantWorktree: orca.assistantWorktree,
    botFolder: orca.botFolder,
    listRepos: orca.listRepos,
    listProjectGroups: orca.listProjectGroups,
    listWorktrees: orca.listWorktrees,
    listTerminals: orca.listTerminals,
    startTerminalAgent: orca.startTerminalAgent,
    launchTerminalAgent: orca.launchTerminalAgent,
    createTerminal: orca.createTerminal,
    quickCommands: orca.quickCommands,
    changeTerminalBuffer: orca.changeTerminalBuffer,
    setPaneTitle: orca.setPaneTitle,
    createTerminalAt: orca.createTerminalAt,
    closeTerminal: orca.closeTerminal,
    sendInput: orca.sendInput,
    listTerminalsPage: orca.listTerminalsPage,
    createTerminalOnce: orca.createTerminalOnce,
    readTerminal: orca.readTerminal,
    sendToTerminal: orca.sendToTerminal,
    terminalOccupant: orca.terminalOccupant,
    closeTerminalChecked: orca.closeTerminalChecked,
    resizeForClient: orca.resizeForClient,
    updateViewport: orca.updateViewport,
    openTerminalStream: orca.openTerminalStream,
    listAgents: orca.listAgents,
    agentPlaces: orca.agentPlaces,
    agentRoot: orca.agentRoot,
    listOpenAgents: orca.listOpenAgents,
    subscribeAgentStatus: orca.subscribeAgentStatus,
    openAgentStream: orca.openAgentStream,
    createAgentSession: orca.createAgentSession,
    createEmptyAgentSession: orca.createEmptyAgentSession,
    createWorktree: orca.createWorktree,
    pinWorktree: orca.pinWorktree,
    removeWorktree: orca.removeWorktree,
    mergedWorktrees: orca.mergedWorktrees,
    atRiskFiles: orca.atRiskFiles,
    defaultBaseRef: orca.defaultBaseRef,
    searchBaseRefs: orca.searchBaseRefs,
    sendToAgent: orca.sendToAgent,
    waitForAgent: orca.waitForAgent,
    readAgent: orca.readAgent,
    sendAgentMessage: orca.sendAgentMessage,
    clearAgentSession: orca.clearAgentSession,
    uploadAgentImage: orca.uploadAgentImage,
    attachAgentFiles: orca.attachAgentFiles,
    stopAgent: orca.stopAgent,
    respondApproval: orca.respondApproval,
    respondQuestion: orca.respondQuestion,
    changeQueue: orca.changeQueue,
    agentOptions: orca.agentOptions,
    agentModelCatalog: orca.agentModelCatalog,
    rememberCodexPicks: orca.rememberCodexPicks,
    setAgentOption: orca.setAgentOption,
    closeAgentSession: orca.closeAgentSession,
    agentLoad: orca.agentLoad,
    holdAgentSession: orca.holdAgentSession,
    agentProviderSession: orca.agentProviderSession,
    readLinkPreview: orca.readLinkPreview,
    readAgentVisual: orca.readAgentVisual,
    readChatImage: orca.readChatImage,
    git: orca.orcaGit,
    reviews: orca.orcaReviews,
    files: orca.orcaFiles,
    deviceTools: orca.orcaDeviceTools,
    quickLibrary: orca.orcaQuickCommands,
    cleanupRules: orca.orcaCleanupRules,
    launchPreferences: orca.orcaLaunchPreferences,
    projectPreferences: orca.orcaProjectPreferences,
    hostPreferences: orca.orcaHostPreferences,
    terminalFiles: orca.orcaTerminalFiles,
    usage: orca.orcaUsage,
    machine: orca.orcaMachine,
    speech: orca.orcaSpeech,
    computer: orca.orcaComputer,
    openTunnel: orca.openTunnel,
    emulator: orca.orcaEmulator,
    adb: (open) => new orca.AdbClient(open),
    startScrcpy: orca.startScrcpy,
  }
}
