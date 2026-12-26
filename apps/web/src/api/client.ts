import { REQUEST_MS, MAIL_MS, withDeadline } from './request-timeout.js'
import type { BrowserDocOpen } from '@pitter/protocol'
import { serverText } from '../i18n/index.js'
import type {
  ExtensionAct,
  ExtensionNews,
  ExtensionReply,
  PasswordAct,
  PasswordOffer,
  PasswordReply,
} from '@pitter/protocol'
import type { SceneSource } from '@pitter/scene'
import type { PagePreview } from '@pitter/protocol'
import type { ChatPermissions, ChangeChatPermission } from '@pitter/protocol'
import type { DesktopOptions } from '@pitter/protocol'
import type { VisibilityState, VisibilityEdit } from '@pitter/protocol'
import type { DictationHeard, HeldFile, SpeechChange, SpeechChangeResult, SpeechSetup } from '@pitter/protocol'
import type { ChannelAction, ChannelSnapshot } from '@pitter/protocol'
import type { BotToolsClient } from '../chrome/BotTools.js'
import type { TerminalFile, TerminalRunning } from '@pitter/protocol'
import type {
  CalendarClient,
  ScheduleChange,
  ScheduleSnapshot,
  SceneSnapshot,
  VideoCheck,
  VideoCheckRequest,
  VideoJob,
  VideoJobCreate,
  VideoLink,
  VideoSnapshot,
  VideoStatus,
} from '@pitter/protocol'
import type {
  AdminLockStatus,
  AgentImage,
  AgentVisual,
  CliDevice,
  CliInstall,
  ApiError,
  BaseRefs,
  CreatedWorktree,
  CreateWorktree,
  RemovalChanged,
  RemovalCheck,
  TidyCandidate,
  RemovedWorktree,
  RemoveWorktree,
  BrowserAct,
  BrowserDownloadAct,
  BrowserFound,
  BrowserImport,
  BrowserImportDone,
  BrowserImportFail,
  BrowserImportSite,
  BrowserImportSource,
  BrowserMark,
  BrowserPage,
  BrowserPickStep,
  BrowserPermissionSet,
  BrowserPlace,
  BrowserPrefsPatch,
  BrowserProfile,
  BrowserSearch,
  BrowserServer,
  BrowserSitePermissions,
  BrowserVisit,
  BrowserScreenInput,
  BrowserScreenMessage,
  BrowserSend,
  PickedElement,
  TicketInput,
  TicketPatch,
  TicketsSnapshot,
  NoteInput,
  NotesSnapshot,
  SendToAgent,
  SentToAgent,
  WorkflowInput,
  WorkflowScope,
  WorkflowsSnapshot,
  FileContent,
  FileEntry,
  GitIgnored,
  CliUpdates,
  MachinePorts,
  MachineResources,
  RunCliUpdateResult,
  StopPortRequest,
  StopPortResult,
  DiscardableChange,
  DiscardRequest,
  DiscardResult,
  GitAction,
  GitActionResult,
  GitBranch,
  GitCompare,
  GitComparePoints,
  CommitDraft,
  GitBlame,
  DiffEncodingOptions,
  GitDiff,
  GitHistory,
  GitStatus,
  ClientMessage,
  DeviceCopied,
  DeviceInput,
  DeviceListResponse,
  DeviceOpenResponse,
  DeviceStatus,
  DeviceSummary,
  HostComputer,
  HostComputerOff,
  HostSummary,
  LogChunk,
  LogRequest,
  HistoryQuery,
  HistoryResult,
  HostUsage,
  ToolChange,
  ToolPage,
  ToolData,
  QuickChange,
  QuickLibrary,
  CleanupReport,
  CleanupRules,
  CleanupDraft,
  CleanupPreview,
  LaunchDetailEdit,
  LaunchDetails,
  LaunchEdit,
  LaunchState,
  GitDefaults,
  GitDefaultsQuery,
  ActionCatalogQuery,
  ActionMenu,
  SetupPreview,
  SetupQuery,
  ProjectIntegrations,
  IntegrationQuery,
  SyncProjectFork,
  ProjectSyncResult,
  BindingEdit,
  HookState,
  EditHooks,
  ProjectActionQuery,
  ProjectActionEdit,
  ProjectActionState,
  ProjectChange,
  ProjectPreferences,
  HostPreferenceChange,
  TerminalShellInfo,
  ShellChoice,
  HostPreferenceState,
  PitterSettings,
  MemberInput,
  MemberPatch,
  PairCode,
  PasskeyAssertion,
  PasskeyCreated,
  PasskeyOptions,
  PushStatus,
  PushSubscribeInput,
  RemoteSettingsPatch,
  CloudflarePatch,
  CloudflareStatus,
  RemoteStatus,
  ScreenInput,
  ScreenStatus,
  ServerMessage,
  SettingsPatch,
  TeamInput,
  TeamPatch,
  TeamsSnapshot,
  TreeRepo,
  Unlocked,
  UnlockStatus,
  WhoAmI,
  CreatedReview,
  CreateReview,
  ReviewCheck,
  ReviewCheckDetails,
  ReviewCheckRequest,
  ReviewChecksRequest,
  ReviewDraft,
  ReviewStatus,
  ResolveConflictRequest,
  ResolveConflictResult,
  ChangeFileResult,
  CreateFileRequest,
  DeleteFileRequest,
  RenameFileRequest,
  FoundFiles,
  FoundText,
  SearchTextRequest,
  AssistantPatch,
  WriteFileRequest,
  FormatFileRequest,
  FormatFileResult,
  WriteFileResult,
} from '@pitter/protocol'
import { createUnlockGate, sendAdmin, type UnlockGate } from '../admin/unlock.js'
import { createConnectionsClient, type ConnectionsClient } from './connections.js'
import { createRemoteFilesClient, type RemoteFilesClient } from './remote-files.js'
import { createMailClient, type MailClient } from './mail.js'
import { createKnowledgeClient, type KnowledgeClient } from './knowledge.js'

/** What the device WS gives the screen: state (JSON), frames (binary, ArrayBuffer), close (close code). */
export type DeviceHandlers = {
  /** State and text copied on the device. */
  status(s: DeviceStatus | DeviceCopied): void
  frame(b: ArrayBuffer): void
  closed(code: number): void
}
/** An open device WS. Sends input and closes. */
export type DeviceConnection = { send(input: DeviceInput): void; close(): void }

/** What the computer screen WS gives. Same shape as the device WS. */
export type ScreenHandlers = {
  status(s: ScreenStatus): void
  frame(b: ArrayBuffer): void
  closed(code: number): void
}
export type ScreenConnection = { send(input: ScreenInput): void; close(): void }

/** What the space screen WS gives: open, prompts and notices (JSON), images (binary), close (close code). */
export type BrowserScreenHandlers = {
  opened(): void
  message(m: BrowserScreenMessage): void
  frame(b: ArrayBuffer): void
  closed(code: number): void
}
export type BrowserScreenConnection = { send(m: BrowserScreenInput): void; close(): void }

/** How the screen talks to the Pitter server. The screen does not know orca formats. */
export interface PitterClient {
  dispose?(): void
  listHosts(): Promise<HostSummary[]>
  tree(hostId: string): Promise<TreeRepo[]>
  addHost(name: string, pairingCode: string): Promise<HostSummary>
  addLocalHost(name: string): Promise<HostSummary>
  removeHost(id: string): Promise<void>
  /** Attaches and detaches the Pitter daemon on a device. */
  daemon: {
    link(hostId: string, code: string): Promise<void>
    unlink(hostId: string): Promise<void>
    /** Switches to the version bundled with this app and waits until it reconnects. */
    update(hostId: string): Promise<void>
    /** Turns screen viewing on or off for that device's daemon. The changed state arrives in the device summary. */
    setScreen(hostId: string, enabled: boolean): Promise<void>
  }
  /** Mac window: sets the remote admin PIN and unlocks locked-out devices. */
  adminLock: {
    status(): Promise<AdminLockStatus>
    setPin(pin: string): Promise<AdminLockStatus>
    clearPin(): Promise<AdminLockStatus>
    reset(deviceId: string): Promise<AdminLockStatus>
  }
  /** Device: releases the remote admin lock. gate asks when an admin request is blocked. */
  unlock: {
    gate: UnlockGate
    status(): Promise<UnlockStatus>
    /** If correct, leaves the unlock token in gate. */
    pin(pin: string): Promise<void>
    /** The challenge for a passkey (Face ID, fingerprint). create is only available after unlocking. */
    passkeyOptions(kind: 'get' | 'create'): Promise<PasskeyOptions>
    /** If correct, leaves the unlock token in gate. */
    passkey(a: PasskeyAssertion): Promise<void>
    registerPasskey(c: PasskeyCreated): Promise<void>
  }
  /** Other devices that use the pitter command. With quiet, does not prompt even when locked (for repeated reads). */
  cliDevices: {
    list(opts?: { quiet?: boolean }): Promise<CliDevice[]>
    /** Creates the install command to run on that device. */
    install(hostId: string): Promise<CliInstall>
    /** Lets it start agents and use terminals beyond its own device. */
    setEverywhere(hostId: string, on: boolean): Promise<void>
    revoke(hostId: string): Promise<void>
  }
  /** App control: answers cards and stops. The changed list arrives as computer.changed. The admin lock applies to per-device settings. */
  computer: {
    answer(askId: string, allow: boolean): Promise<void>
    /** Turns a refusal into permission. */
    permit(useId: string): Promise<void>
    /** Ends all permissions and requests of that chat. */
    stop(chat: { hostId: string; sessionId: string }): Promise<void>
    status(hostId: string): Promise<HostComputer>
    /** Without a code, it means this computer. */
    enable(hostId: string, code?: string): Promise<HostComputer>
    disable(hostId: string): Promise<HostComputerOff>
  }
  send(message: ClientMessage): void
  onMessage(listener: (message: ServerMessage) => void): () => void
  onDisconnect?(cb: () => void): () => void
  /** When the server WebSocket drops and reopens (the server's new session has no attached terminals). */
  onReconnect(cb: () => void): () => void
  /** Whether this screen is the local Mac's window (local) or a registered device (device). */
  whoami(): Promise<WhoAmI>
  /** Remote access settings. */
  remote: {
    status(): Promise<RemoteStatus>
    patch(p: RemoteSettingsPatch): Promise<RemoteStatus>
    code(route?: 'tailscale' | 'cloudflare'): Promise<PairCode>
    devices(): Promise<DeviceSummary[]>
    revoke(id: string): Promise<void>
    /** Publishing through Cloudflare Tunnel + Access. */
    cloudflare(opts?: { quiet?: boolean }): Promise<CloudflareStatus>
    patchCloudflare(p: CloudflarePatch): Promise<CloudflareStatus>
  }
  /** Simulators and emulators (device pane). The device id is `<platform>:<orca device id>`. */
  devices: {
    list(hostId: string): Promise<DeviceListResponse>
    /** Opens a screen session (startup continues in the background and the result arrives as device WS state). */
    open(hostId: string, deviceId: string, opts: { phone?: boolean }): Promise<DeviceOpenResponse>
    shutdown(hostId: string, deviceId: string): Promise<void>
    connect(session: string, handlers: DeviceHandlers): DeviceConnection
  }
  /** A device's computer screen (screen tab). The close codes are SCREEN_CLOSE. */
  screen: {
    connect(hostId: string, handlers: ScreenHandlers): ScreenConnection
  }
  /** Git for the selected worktree (Git panel, mobile Changes). */
  /** Recent lines for the log tab. Read only from this computer's window. */
  logs: { read(req: LogRequest): Promise<LogChunk> }
  /** Device information for the status bar. Quitting and updating require unlocking on external devices. */
  machine: {
    ports(hostId: string): Promise<MachinePorts>
    stopPort(hostId: string, a: StopPortRequest): Promise<StopPortResult>
    resources(hostId: string): Promise<MachineResources>
    updates(hostId: string): Promise<CliUpdates>
    runUpdate(hostId: string, agent: string): Promise<RunCliUpdateResult>
  }
  git: {
    status(hostId: string, worktreeId: string): Promise<GitStatus>
    history(hostId: string, worktreeId: string, opts: { limit: number; all: boolean }): Promise<GitHistory>
    branches(hostId: string, worktreeId: string): Promise<GitBranch[]>
    commitDraft(hostId: string, worktreeId: string): Promise<CommitDraft>
    blame(
      hostId: string,
      worktreeId: string,
      path: string,
      knownHeadOid?: string,
      signal?: AbortSignal,
    ): Promise<GitBlame>
    diff(
      hostId: string,
      worktreeId: string,
      path: string,
      staged: boolean,
      encoding?: DiffEncodingOptions,
    ): Promise<GitDiff>
    /** Changes since diverging from the base branch. Without a base, uses the repository default. */
    compare(hostId: string, worktreeId: string, base?: string, upstream?: string): Promise<GitCompare>
    compareDiff(
      hostId: string,
      worktreeId: string,
      a: GitComparePoints & { path: string; oldPath?: string },
      encoding?: DiffEncodingOptions,
    ): Promise<GitDiff>
    /** Which of the given paths git ignores. */
    ignored(hostId: string, worktreeId: string, paths: string[]): Promise<string[]>
    /** Changes that can be discarded, with their current state. The chosen ones are passed to discard as is. */
    discardable(hostId: string, worktreeId: string): Promise<{ files: DiscardableChange[] }>
    discard(hostId: string, a: DiscardRequest): Promise<DiscardResult>
    act(hostId: string, worktreeId: string, action: GitAction): Promise<GitActionResult>
    /** Resolves one conflict. */
    resolve(hostId: string, a: ResolveConflictRequest): Promise<ResolveConflictResult>
  }
  /** The PR and CI of the worktree branch. */
  review: {
    /** With fresh, the answer remembered by the device is not used. */
    status(hostId: string, worktreeId: string, fresh: boolean): Promise<ReviewStatus>
    draft(hostId: string, worktreeId: string, base: string): Promise<ReviewDraft>
    create(hostId: string, a: CreateReview): Promise<CreatedReview>
    checks(hostId: string, a: ReviewChecksRequest, fresh: boolean): Promise<{ checks: ReviewCheck[] }>
    check(hostId: string, a: ReviewCheckRequest): Promise<{ details: ReviewCheckDetails | null }>
    /** Reruns only the failed checks. */
    rerun(hostId: string, a: ReviewChecksRequest): Promise<{ count: number }>
  }
  /** Creating and removing worktrees. */
  worktrees: {
    pin(hostId: string, worktree: string, pinned: boolean): Promise<{ pinned: boolean }>
    /** Branches that can serve as the base of a new worktree. */
    refs(hostId: string, repoId: string, query: string): Promise<BaseRefs>
    create(hostId: string, w: CreateWorktree): Promise<CreatedWorktree>
    /** Worktrees that are merged and can be cleaned up. */
    merged(hostId: string): Promise<TidyCandidate[]>
    /** Checks what would be lost by removing it. */
    checkRemoval(hostId: string, worktreeId: string): Promise<RemovalCheck>
    /** Removes only if the state is still as checked. If it changed, returns the new state without removing. */
    remove(hostId: string, w: RemoveWorktree): Promise<RemovedWorktree | { state: 'changed'; check: RemovalCheck }>
  }
  /** Worktree files. */
  files: {
    list(hostId: string, worktreeId: string, path: string): Promise<FileEntry[]>
    read(hostId: string, worktreeId: string, path: string): Promise<FileContent>
    /** Saves only if the file has not changed since it was read. */
    format(hostId: string, a: FormatFileRequest): Promise<FormatFileResult>
    write(hostId: string, a: WriteFileRequest): Promise<WriteFileResult>
    create(hostId: string, a: CreateFileRequest): Promise<ChangeFileResult>
    rename(hostId: string, a: RenameFileRequest): Promise<ChangeFileResult>
    /** Bypasses the trash. */
    remove(hostId: string, a: DeleteFileRequest): Promise<ChangeFileResult>
    /** Find by name. */
    find(hostId: string, worktreeId: string, query: string, signal: AbortSignal): Promise<FoundFiles>
    /** Find by content. */
    search(hostId: string, a: SearchTextRequest, signal: AbortSignal): Promise<FoundText>
  }
  linkPreview(hostId: string, url: string, signal: AbortSignal): Promise<PagePreview | null>
  /** One image in a chat answer. Arrives with local images filled in. */
  visual(hostId: string, sessionId: string, file: string, lang: 'ko' | 'en', signal?: AbortSignal): Promise<AgentVisual>
  /** One image attached to a message. The screen does not know paths on the device. */
  terminalImage(hostId: string, key: string, index: number, signal?: AbortSignal): Promise<AgentImage>
  chatImage(hostId: string, sessionId: string, itemId: string, index: number, signal?: AbortSignal): Promise<AgentImage>
  /** Uploads a file to attach in the terminal to that device and returns its path. */
  terminalFile(hostId: string, worktreeId: string | undefined, file: File): Promise<TerminalFile>
  /** Asks whether any program is running before ending it. */
  terminalRunning(hostId: string, terminalId: string): Promise<TerminalRunning>
  /** Renames the terminal. Empty text restores the original name. */
  renameTerminal(hostId: string, terminalId: string, title: string): Promise<void>
  /** Hands a file to attach in chat to the server. The returned id goes into the send request. */
  holdFile(file: File): Promise<HeldFile>
  /** Voice input. The device's orca turns sound into text. */
  speech: {
    manage(h: string, edit: SpeechChange, lang: 'ko' | 'en'): Promise<SpeechChangeResult>
    setup(hostId: string, lang: 'ko' | 'en'): Promise<SpeechSetup>
    /** Turns on dictation in the device's orca and uses this model. */
    use(hostId: string, modelId: string, lang: 'ko' | 'en'): Promise<SpeechSetup>
    download(hostId: string, modelId: string): Promise<void>
    start(hostId: string, a: { id: string; worktreeId?: string }): Promise<void>
    chunk(hostId: string, a: { id: string; seq: number; audio: string }): Promise<DictationHeard>
    finish(hostId: string, id: string): Promise<{ text: string }>
    cancel(hostId: string, id: string): Promise<void>
  }
  /** Pitter settings (shared by the local screen and the phone). */
  settings: {
    terminalShell(id: string): Promise<TerminalShellInfo>
    setTerminalShell(id: string, choice: ShellChoice): Promise<TerminalShellInfo>
    host(id: string): Promise<HostPreferenceState>
    history(id: string, query: HistoryQuery): Promise<HistoryResult>
    tools(id: string, page: ToolPage): Promise<ToolData>
    changeTool(id: string, change: ToolChange): Promise<ToolData>
    quick(id: string): Promise<QuickLibrary>
    changeQuick(id: string, change: QuickChange): Promise<QuickLibrary>
    cleanupReport(id: string): Promise<CleanupReport>
    cleanup(id: string): Promise<CleanupRules>
    previewCleanup(id: string, draft: CleanupDraft): Promise<CleanupPreview>
    saveCleanup(id: string, draft: CleanupDraft): Promise<CleanupRules>
    chatPermissions(id: string): Promise<ChatPermissions>
    changeChatPermission(id: string, edit: ChangeChatPermission): Promise<ChatPermissions>
    launchDetails(id: string, agent: string): Promise<LaunchDetails>
    changeLaunchDetails(id: string, input: LaunchDetailEdit): Promise<LaunchDetails>
    launch(id: string, agent?: string, refresh?: boolean): Promise<LaunchState>
    changeLaunch(id: string, change: LaunchEdit): Promise<LaunchState>
    gitDefaults(id: string, query: GitDefaultsQuery): Promise<GitDefaults>
    actionCatalog(id: string, query: ActionCatalogQuery): Promise<ActionMenu>
    setupPreview(host: string, query: SetupQuery): Promise<SetupPreview>
    integrations(host: string, input: IntegrationQuery): Promise<ProjectIntegrations>
    changeBinding(
      host: string,
      input: BindingEdit,
    ): Promise<Pick<ProjectIntegrations, 'ghAccount' | 'defaultJiraProject' | 'upstream'>>
    syncFork(host: string, input: SyncProjectFork): Promise<ProjectSyncResult>
    visibility(host: string, id?: string): Promise<VisibilityState>
    changeVisibility(host: string, edit: VisibilityEdit): Promise<VisibilityState>
    projectHooks(host: string, id: string): Promise<HookState>
    changeHooks(host: string, edit: EditHooks): Promise<HookState>
    projectAction(id: string, query: ProjectActionQuery): Promise<ProjectActionState>
    changeAction(id: string, edit: ProjectActionEdit): Promise<ProjectActionState>
    projects(id: string): Promise<ProjectPreferences[]>
    changeProject(id: string, change: ProjectChange): Promise<ProjectPreferences>
    changeHost(id: string, change: HostPreferenceChange): Promise<HostPreferenceState>
    get(): Promise<PitterSettings>
    patch(p: SettingsPatch): Promise<PitterSettings>
  }
  /** My browser tabs (desktop app only). The changed list arrives as browser.changed. */
  browser: {
    /** at is where it was opened. Used to choose when each project or worktree has its own profile. */
    open(url: string, at?: BrowserPlace): Promise<BrowserPage>
    /** Previews a worktree file in a new tab. */
    openDoc(doc: BrowserDocOpen): Promise<BrowserPage>
    createProfile(name: string): Promise<BrowserProfile>
    renameProfile(id: string, name: string): Promise<void>
    /** Also removes the saved logins and that profile's tabs. */
    deleteProfile(id: string): Promise<void>
    /** Reopens the current address in another profile. */
    switchProfile(pageId: string, profile: string): Promise<void>
    /** typed: text from the address bar. Searches if it is not an address. */
    /** host: the device of the worktree being viewed. localhost addresses open on that device. */
    navigate(id: string, url: string, typed?: boolean, host?: string): Promise<void>
    /** Forward, stop, find, zoom and so on. Find returns the number of matches. */
    act(id: string, a: BrowserAct): Promise<Partial<BrowserFound>>
    /** Reopens the last closed tab. */
    reopen(): Promise<BrowserPage | null>
    history(q: string, limit: number): Promise<BrowserVisit[]>
    /** Without an address, clears everything. */
    forget(url?: string): Promise<void>
    setSearch(engine: BrowserSearch): Promise<void>
    setPrefs(p: BrowserPrefsPatch): Promise<void>
    /** Frequently visited places. */
    top(): Promise<BrowserVisit[]>
    /** Site icon (image address). undefined if there is none. */
    icon(url: string): Promise<string | undefined>
    permissions(): Promise<BrowserSitePermissions[]>
    setPermission(p: BrowserPermissionSet): Promise<void>
    /** Clears cookies and stored data for all sites. */
    clearData(profile?: string): Promise<void>
    /** Other browsers installed on this Mac. */
    importSources(): Promise<BrowserImportSource[]>
    importSites(source: string, profile: string): Promise<{ sites: BrowserImportSite[]; failed?: BrowserImportFail }>
    import(a: BrowserImport): Promise<BrowserImportDone>
    /** Imports the text of a cookie JSON file into a profile. */
    importFile(text: string, into: string): Promise<BrowserImportDone>
    /** Which of these ports serve web pages. */
    servers(ports: number[]): Promise<BrowserServer[]>
    download(id: string, a: BrowserDownloadAct): Promise<void>
    back(id: string): Promise<void>
    /** Reloads. Opens the tab if it is asleep. */
    reload(id: string): Promise<void>
    close(id: string): Promise<void>
    /** Takes a tab lent to a phone back into this computer's window. */
    reclaim(id: string): Promise<void>
    /** Ends an agent space. Its pages and cookies disappear. */
    finishSpace(id: string): Promise<void>
    /** Takes over an agent space to operate it directly. With remote, operates through screen streaming. */
    takeSpace(id: string, remote?: boolean): Promise<void>
    /** Attaches to the screen stream of a space's page. Input is heard only while taken over remotely. */
    watch(pageId: string, handlers: BrowserScreenHandlers): BrowserScreenConnection
    /** Gives it back. With saveSite, saves that site's login to my browser. */
    returnSpace(id: string, saveSite?: string): Promise<void>
    /** Answers a request seen on screen. */
    answerSpace(id: string, ask: string, allow: boolean): Promise<void>
    /** Lets the user pick an element on the page. null if it ends without a pick. Cancelled through signal. */
    pick(id: string, signal: AbortSignal, copy?: boolean): Promise<PickedElement | null>
    /** The element outside or inside the picked one. null when there is nowhere further to go. */
    pickStep(id: string, step: BrowserPickStep): Promise<PickedElement | null>
    /** Changes the numbers on the page. */
    mark(id: string, marks: BrowserMark[]): Promise<void>
    /** Sends the picked elements and the message to a chat. */
    send(m: BrowserSend): Promise<void>
    /** Deletes logins that cannot be opened and starts saving anew. */
    resetLogin(): Promise<void>
  }
  /** This phone's web push subscription (device cookie only; absent in the Mac window). */
  push: {
    status(): Promise<PushStatus>
    subscribe(input: PushSubscribeInput): Promise<PushStatus>
    unsubscribe(): Promise<PushStatus>
    test(): Promise<void>
  }
  /** The device's engine usage. With refresh, orca asks the provider again. */
  usage(hostId: string, refresh: boolean): Promise<HostUsage>
  /** Tools made by bots. The user reads and approves them. */
  botTools: BotToolsClient
  channels: {
    draft?: (id: string, input: WorkflowInput, request: string) => Promise<WorkflowInput>
    skills(): Promise<{ name: string; description: string }[]>
    list(revision: number): Promise<ChannelSnapshot | null>
    act(action: ChannelAction): Promise<ChannelSnapshot>
  }
  /** Teams and members. Changes return the full snapshot. */
  teams: {
    list(): Promise<TeamsSnapshot>
    createTeam(input: TeamInput): Promise<TeamsSnapshot>
    patchTeam(id: string, patch: TeamPatch): Promise<TeamsSnapshot>
    deleteTeam(id: string): Promise<TeamsSnapshot>
    createMember(input: MemberInput): Promise<TeamsSnapshot>
    patchMember(id: string, patch: MemberPatch): Promise<TeamsSnapshot>
    deleteMember(id: string): Promise<TeamsSnapshot>
    patchAssistant(patch: AssistantPatch): Promise<TeamsSnapshot>
    renewAssistant(): Promise<TeamsSnapshot>
  }
  calendar: CalendarClient
  schedule: { list(): Promise<ScheduleSnapshot>; save(change: ScheduleChange): Promise<ScheduleSnapshot> }
  /** Line notes in the diff view. Changes return the full snapshot, and other screens get notes.changed. */
  notes: {
    create(input: NoteInput): Promise<NotesSnapshot>
    edit(id: string, text: string): Promise<NotesSnapshot>
    delete(id: string): Promise<NotesSnapshot>
  }
  /** Answers after the device accepts it. The included notes count as sent from then on. */
  sendToAgent(hostId: string, a: SendToAgent): Promise<SentToAgent>
  tickets: {
    list(): Promise<TicketsSnapshot>
    create(input: TicketInput): Promise<TicketsSnapshot>
    patch(id: string, patch: TicketPatch): Promise<TicketsSnapshot>
    delete(id: string): Promise<TicketsSnapshot>
  }
  /** Workflows and runs. Changes return the full snapshot. */
  workflows: {
    list(): Promise<WorkflowsSnapshot>
    ensure(scope: WorkflowScope, ownerId: string, process?: WorkflowInput): Promise<WorkflowsSnapshot>
    remove(id: string): Promise<WorkflowsSnapshot>
    save(id: string, input: WorkflowInput): Promise<WorkflowsSnapshot>
    setOn(id: string, on: boolean): Promise<WorkflowsSnapshot>
    run(id: string): Promise<WorkflowsSnapshot>
    decide(runId: string, option: string): Promise<WorkflowsSnapshot>
    cancel(runId: string): Promise<WorkflowsSnapshot>
  }
  /** The video engine. File paths are absolute paths on the computer running the server. */
  /** 3D scenes. The list arrives over the WebSocket (scenes.changed). */
  scenes: {
    /** The scene kit's code. Fetched only once. */
    kit(): Promise<string>
    load(name: string, n: number): Promise<SceneSource>
    remove(name: string): Promise<SceneSnapshot>
  }
  video: {
    snapshot(): Promise<VideoSnapshot>
    check(q: VideoCheckRequest): Promise<VideoCheck>
    create(q: VideoJobCreate): Promise<VideoJob>
    cancel(id: string): Promise<VideoJob>
    /** An address for playing or downloading the output. Expires after a while. */
    link(id: string, name: string): Promise<VideoLink>
  }
  knowledge: KnowledgeClient
  connections: ConnectionsClient
  /** Files and transfers on saved servers. */
  remoteFiles: RemoteFilesClient
  mail: MailClient
}

export class ApiFailure extends Error {
  /** The message is in the language of the screen. */
  readonly error: ApiError
  constructor(error: ApiError) {
    const message = serverText(error.message)
    super(message)
    this.error = { ...error, message }
  }
}

/** Could not reach the Pitter server (network down, Pitter off behind Tailscale, and so on). Kept separate from registration problems. */
export class ServerUnreachable extends Error {}

export type DesktopCommand =
  | 'new-terminal'
  | 'new-browser'
  | 'reopen-tab'
  | 'close-tab'
  | 'tab-forward'
  | 'tab-back'
  | 'tab-commit'
  | 'settings'
  | 'reload'
  | 'quick-move'
  | 'browser-find'
  | 'browser-address'
  | 'browser-history'
  | 'browser-pick'
  | 'browser-copy'

/** Saved passwords. Only in the Mac app's window, never through the server. */
export type PasswordBridge = {
  act<T extends PasswordAct>(a: T): Promise<PasswordReply<T['do']>>
  onOffers(cb: (all: PasswordOffer[]) => void): () => void
  /** A page where the chosen login could not be filled in. */
  onUnfilled(cb: (pageId: string) => void): () => void
}

/** Chrome extensions. Only in the Mac app's window, never through the server. */
export type ExtensionBridge = {
  act<T extends ExtensionAct>(a: T): Promise<ExtensionReply<T['do']>>
  onNews(cb: (n: ExtensionNews) => void): () => void
}

declare global {
  interface Window {
    pitter?: {
      sessionToken: string
      appVersion: string
      platform: string
      /** The path on this computer of a dropped or copied file (local desktop app only). Empty text if it did not come from a file. */
      filePath?(file: File): string
      /** Desktop app menu and shortcut commands (⌘T, ⌘⇧B, ⌘W, ⌘,, ⌘R). Absent in browsers. */
      onCommand?(cb: (cmd: DesktopCommand) => void): () => void
      /** Places a browser tab's page into its spot in the window (Mac app only). */
      browser?: {
        place(pageId: string, bounds: { x: number; y: number; width: number; height: number } | null): void
        /** The current screen (data URL). Empty text if it could not be captured. */
        capture(pageId: string): Promise<string>
        /** Puts the selected text or image (base64 PNG) on the clipboard. Returns whether it worked. Absent in old apps. */
        copy?(what: { text: string } | { png: string }): Promise<boolean>
        /** Inserts dictated text into the field selected on the page. Returns whether it worked. Absent in old apps. */
        insertText?(pageId: string, text: string): Promise<boolean>
        /** The hovered link. Empty text when the pointer leaves. Absent in old apps. */
        onHover?(cb: (pageId: string, url: string) => void): () => void
        /** Focus moved into the placed page. Absent in old apps. */
        onFocus?(cb: (pageId: string, spaceId?: string) => void): () => void
      }
      /** Absent in old apps and remote windows. */
      passwords?: PasswordBridge
      extensions?: ExtensionBridge
      /** A link pressed in a message (Mac app only). Absent in old apps. */
      mail?: { onLink(cb: (url: string) => void): () => void }
      /** Keep awake (desktop app only). */
      network?: { get(): Promise<NetworkState>; save(value: NetworkState['settings']): Promise<NetworkState | null> }
      desktopOptions?: {
        get(): Promise<DesktopState>
        patch(value: Partial<DesktopOptions>): Promise<DesktopState>
        check(): Promise<boolean>
        /** A new version was found or downloaded. Absent in old apps. */
        onUpdate?(cb: (news: AppUpdate | undefined) => void): () => void
      }
      caffeinate?: { get(): Promise<AwakeState>; set(s: AwakeSetting): Promise<AwakeState> }
      /** Remote desktop (Windows): a window attached to Pitter on the local Mac. */
      remote?: boolean
      /** OS notifications (remote desktop only). Not shown while the window is in front. */
      notify?(title: string, body: string, tag: string): void
    }
  }
}

/** A new Pitter version not installed yet. ready means the installer has been downloaded. */
export type AppUpdate = { version: string; ready: boolean }
export type DesktopState = { options: DesktopOptions; canCheck: boolean; update?: AppUpdate | undefined }
export type AwakeSetting = { mode: 'on' | 'agents' | 'off'; screen: boolean }
/** active: whether sleep is being prevented right now. */
export type AwakeState = AwakeSetting & { active: boolean }

/** Session token: the value injected by Electron, or the ?token= query during development. */
export function sessionToken(): string {
  return window.pitter?.sessionToken ?? new URLSearchParams(location.search).get('token') ?? ''
}

/** The phone registers its device with a registration code. The server sets the device cookie. */
export async function claimDevice(code: string, name: string, base = location.origin): Promise<WhoAmI> {
  const r = await fetch(`${base}/api/v1/pair`, {
    signal: AbortSignal.timeout(REQUEST_MS),
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, name }),
  })
  const body = (await r.json()) as unknown
  if (!r.ok) throw new ApiFailure(body as ApiError)
  return body as WhoAmI
}

/**
 * Asks whether this device is already registered through its cookie. 401 or 403 means not registered (undefined).
 * Other failures (502 and so on), network errors and non-JSON responses count as not reaching the server.
 */
export async function deviceWhoami(base = location.origin): Promise<WhoAmI | undefined> {
  let r: Response
  try {
    r = await fetch(`${base}/api/v1/whoami`, { signal: AbortSignal.timeout(REQUEST_MS), credentials: 'same-origin' })
  } catch (e) {
    throw new ServerUnreachable((e as Error).message)
  }
  if (r.status === 401 || r.status === 403) return undefined
  if (!r.ok) throw new ServerUnreachable(`whoami ${r.status}`)
  try {
    return (await r.json()) as WhoAmI
  } catch {
    throw new ServerUnreachable('whoami: response is not JSON')
  }
}

/**
 * With a session token, connects to the server as the local Mac's window (Bearer, ?token); without one, as a registered device (cookie).
 */
export function createHttpClient(
  base = location.origin,
  token = sessionToken(),
  opts: { onRevoked?: () => void; gate?: UnlockGate } = {},
): PitterClient & { dispose(): void } {
  const gate = opts.gate ?? createUnlockGate(sessionStorage)
  const listeners = new Set<(m: ServerMessage) => void>()
  const disconnects = new Set<() => void>()
  const reconnects = new Set<() => void>()
  const queue: string[] = []
  // Keeps the initial list that arrives before the screen subscribes.
  const initial: ServerMessage[] = []
  let kit: Promise<string> | undefined
  let opened = false
  let ws: WebSocket | undefined
  let retry = 0

  let timer: ReturnType<typeof setTimeout> | undefined
  let disposed = false
  let offline = false
  const cancelRetry = () => {
    clearTimeout(timer)
    timer = undefined
  }
  const pause = () => {
    offline = true
    cancelRetry()
  }
  const resume = () => {
    offline = false
    connect()
  }
  const dispose = () => {
    if (disposed) return
    disposed = true
    cancelRetry()
    window.removeEventListener('offline', pause)
    window.removeEventListener('online', resume)
    if (ws) {
      ws.onopen = ws.onmessage = ws.onclose = null
      ws.close()
      ws = undefined
    }
    initial.length = queue.length = 0
    listeners.clear()
    disconnects.clear()
    reconnects.clear()
  }
  const connect = () => {
    cancelRetry()
    if (disposed || offline || ws) return
    const query = token ? `?token=${encodeURIComponent(token)}` : ''
    ws = new WebSocket(`${base.replace(/^http/, 'ws')}/api/v1/ws${query}`)
    ws.onopen = () => {
      retry = 0
      for (const m of queue.splice(0)) ws?.send(m)
      if (opened) for (const l of reconnects) l()
      opened = true
    }
    ws.onmessage = (e) => {
      const message = JSON.parse(String(e.data)) as ServerMessage
      if (!listeners.size) initial.push(message)
      for (const l of listeners) l(message)
    }
    ws.onclose = (e) => {
      ws = undefined
      initial.length = 0
      queue.length = 0
      if (opened || retry === 0) for (const l of disconnects) l()
      opened = true
      // If the device was unregistered (4401), reloads to show the registration screen instead of reconnecting.
      if (e.code === 4401) {
        dispose()
        return (opts.onRevoked ?? (() => location.reload()))()
      }
      // Reconnects when the server (same app) comes back up.
      if (disposed || offline) return
      const cap = Math.min(5000, 250 * 2 ** retry++)
      timer = setTimeout(connect, cap * (0.5 + Math.random() / 2))
    }
  }
  window.addEventListener('offline', pause)
  window.addEventListener('online', resume)
  connect()

  /** One WS that receives state (JSON) and frames (binary) and sends input. */
  const frameSocket = <Status, Input>(
    path: string,
    query: Record<string, string>,
    handlers: { status(s: Status): void; frame(b: ArrayBuffer): void; closed(code: number): void },
  ) => {
    const params = new URLSearchParams({ ...query, ...(token ? { token } : {}) })
    const sock = new WebSocket(`${base.replace(/^http/, 'ws')}/api/v1/${path}?${params}`)
    sock.binaryType = 'arraybuffer'
    sock.onmessage = (e) => {
      if (typeof e.data === 'string') handlers.status(JSON.parse(e.data) as Status)
      else if (e.data instanceof ArrayBuffer) handlers.frame(e.data)
    }
    sock.onclose = (e) => handlers.closed(e.code)
    return {
      // Input before opening is dropped (it is sent only while the screen is live).
      send: (input: Input) => {
        if (sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify(input))
      },
      close: () => {
        sock.onclose = null
        sock.close()
      },
    }
  }

  const call = <T>(path: string, init: RequestInit = {}): Promise<T> =>
    withDeadline(path, init, async (signal) => {
      const r = await fetch(`${base}${path}`, {
        ...init,
        signal,
        credentials: 'same-origin',
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          'content-type': 'application/json',
          ...init.headers,
        },
      })
      // Returns undefined for 204 (no body).
      if (r.status === 204) return undefined as T
      const body = (await r.json()) as unknown
      if (!r.ok) throw new ApiFailure(body as ApiError)
      return body as T
    })

  /** An admin request. If locked on a phone, unlocks and sends again. The Mac window is never blocked. */
  const admin = <T>(path: string, init: RequestInit = {}, o: { quiet?: boolean } = {}) =>
    sendAdmin(gate, (headers) => call<T>(path, { ...init, headers }), o)

  const icons = new Map<string, Promise<string | undefined>>()
  const encodingQuery = (encoding?: DiffEncodingOptions): Record<string, string> =>
    encoding
      ? {
          ...(encoding.fileEncoding ? { fileEncoding: encoding.fileEncoding } : {}),
          guessFileEncoding: encoding.guessFileEncoding ? '1' : '0',
        }
      : {}
  const q = (params: Record<string, string>) => new URLSearchParams(params).toString()
  const page = (id: string, action = '') => `/api/v1/browser/pages/${encodeURIComponent(id)}${action}`
  const space = (id: string, action = '') => `/api/v1/browser/spaces/${encodeURIComponent(id)}${action}`
  const host = (id: string) => `/api/v1/hosts/${encodeURIComponent(id)}`

  return {
    dispose,
    listHosts: () => call('/api/v1/hosts'),
    tree: (id) => call(`/api/v1/hosts/${encodeURIComponent(id)}/tree`),
    addHost: (name, pairingCode) =>
      admin('/api/v1/hosts', { method: 'POST', body: JSON.stringify({ name, pairingCode }) }),
    addLocalHost: (name) => admin('/api/v1/hosts/local', { method: 'POST', body: JSON.stringify({ name }) }),
    removeHost: async (id) => {
      await admin(`/api/v1/hosts/${encodeURIComponent(id)}`, { method: 'DELETE' })
    },
    daemon: {
      link: async (id, code) => {
        await admin(`/api/v1/hosts/${encodeURIComponent(id)}/daemon`, { method: 'PUT', body: JSON.stringify({ code }) })
      },
      unlink: async (id) => {
        await admin(`/api/v1/hosts/${encodeURIComponent(id)}/daemon`, { method: 'DELETE' })
      },
      update: async (id) => {
        await admin(`/api/v1/hosts/${encodeURIComponent(id)}/daemon/update`, { method: 'POST' })
      },
      setScreen: async (id, enabled) => {
        await admin(`/api/v1/hosts/${encodeURIComponent(id)}/daemon/screen`, {
          method: 'PUT',
          body: JSON.stringify({ enabled }),
        })
      },
    },
    adminLock: {
      status: () => call('/api/v1/admin-lock'),
      setPin: (pin) => call('/api/v1/admin-lock/pin', { method: 'PUT', body: JSON.stringify({ pin }) }),
      clearPin: () => call('/api/v1/admin-lock/pin', { method: 'DELETE' }),
      reset: (id) => call(`/api/v1/admin-lock/devices/${encodeURIComponent(id)}/reset`, { method: 'POST' }),
    },
    unlock: {
      gate,
      status: () => call('/api/v1/unlock'),
      pin: async (pin) => {
        gate.save((await call<Unlocked>('/api/v1/unlock/pin', { method: 'POST', body: JSON.stringify({ pin }) })).token)
      },
      passkeyOptions: (kind) =>
        kind === 'get'
          ? call('/api/v1/unlock/passkey/options', { method: 'POST' })
          : admin('/api/v1/unlock/passkey/register/options', { method: 'POST' }, { quiet: true }),
      passkey: async (a) => {
        gate.save((await call<Unlocked>('/api/v1/unlock/passkey', { method: 'POST', body: JSON.stringify(a) })).token)
      },
      registerPasskey: async (c) => {
        // The unlock dialog is open, so it does not ask again.
        await admin('/api/v1/unlock/passkey/register', { method: 'POST', body: JSON.stringify(c) }, { quiet: true })
      },
    },
    cliDevices: {
      list: async (o) => (await admin<{ devices: CliDevice[] }>('/api/v1/cli-devices', {}, o)).devices,
      install: (id) => admin(`${host(id)}/cli`, { method: 'POST' }),
      setEverywhere: async (id, everywhere) => {
        await admin(`${host(id)}/cli`, { method: 'PATCH', body: JSON.stringify({ everywhere }) })
      },
      revoke: async (id) => {
        await admin(`${host(id)}/cli`, { method: 'DELETE' })
      },
    },
    computer: {
      answer: (id, allow) =>
        call(`/api/v1/computer/asks/${encodeURIComponent(id)}/answer`, {
          method: 'POST',
          body: JSON.stringify({ allow }),
        }),
      permit: (id) => call(`/api/v1/computer/uses/${encodeURIComponent(id)}/permit`, { method: 'POST' }),
      stop: ({ hostId, sessionId }) =>
        call('/api/v1/computer/stop', { method: 'POST', body: JSON.stringify({ hostId, sessionId }) }),
      status: (id) => admin(`${host(id)}/computer`),
      enable: (id, code) =>
        admin(`${host(id)}/computer`, { method: 'POST', body: JSON.stringify(code === undefined ? {} : { code }) }),
      disable: (id) => admin(`${host(id)}/computer`, { method: 'DELETE' }),
    },
    worktrees: {
      pin: (id, worktree, pinned) =>
        admin(`${host(id)}/worktrees/pin`, { method: 'POST', body: JSON.stringify({ worktree, pinned }) }),
      refs: (id, repo, query) => call(`${host(id)}/worktrees/refs?${q({ repo, query })}`),
      create: (id, w) => call(`${host(id)}/worktrees`, { method: 'POST', body: JSON.stringify(w) }),
      merged: (id) => call(`${host(id)}/worktrees/merged`),
      checkRemoval: (id, worktree) => call(`${host(id)}/worktrees/removal?${q({ worktree })}`),
      remove: (id, w) =>
        admin<RemovedWorktree>(`${host(id)}/worktrees/remove`, { method: 'POST', body: JSON.stringify(w) }).catch(
          (e: unknown) => {
            if (!(e instanceof ApiFailure && 'check' in e.error)) throw e
            return { state: 'changed' as const, check: (e.error as RemovalChanged).check }
          },
        ),
    },
    send: (m) => {
      const text = JSON.stringify(m)
      if (ws?.readyState === WebSocket.OPEN) ws.send(text)
      else if (!disposed && !opened) queue.push(text)
    },
    onMessage: (l) => {
      listeners.add(l)
      for (const message of initial.splice(0)) l(message)
      return () => listeners.delete(l)
    },
    onDisconnect: (cb) => {
      disconnects.add(cb)
      return () => disconnects.delete(cb)
    },
    onReconnect: (cb) => {
      reconnects.add(cb)
      return () => reconnects.delete(cb)
    },
    whoami: () => call('/api/v1/whoami'),
    logs: { read: (req) => call('/api/v1/logs/read', { method: 'POST', body: JSON.stringify(req) }) },
    machine: {
      ports: (h) => call(`${host(h)}/ports`),
      stopPort: (h, a) => admin(`${host(h)}/ports/stop`, { method: 'POST', body: JSON.stringify(a) }),
      resources: (h) => call(`${host(h)}/resources`),
      updates: (h) => call(`${host(h)}/cli-updates`),
      runUpdate: (h, agent) => admin(`${host(h)}/cli-updates`, { method: 'POST', body: JSON.stringify({ agent }) }),
    },
    remote: {
      status: () => admin('/api/v1/remote'),
      patch: (p) => admin('/api/v1/remote', { method: 'PATCH', body: JSON.stringify(p) }),
      code: (route) => admin('/api/v1/remote/code' + (route ? '?route=' + route : ''), { method: 'POST' }),
      cloudflare: (o) => admin('/api/v1/remote/cloudflare', {}, o),
      patchCloudflare: (p) => admin('/api/v1/remote/cloudflare', { method: 'PATCH', body: JSON.stringify(p) }),
      devices: () => admin('/api/v1/devices'),
      revoke: async (id) => {
        await admin(`/api/v1/devices/${encodeURIComponent(id)}`, { method: 'DELETE' })
      },
    },
    devices: {
      list: (h) => call(`${host(h)}/devices`),
      open: (h, id, o) =>
        call(`${host(h)}/devices/${encodeURIComponent(id)}/open`, {
          method: 'POST',
          body: JSON.stringify(o.phone ? { phone: true } : {}),
        }),
      shutdown: async (h, id) => {
        await call(`${host(h)}/devices/${encodeURIComponent(id)}/shutdown`, { method: 'POST' })
      },
      connect: (session, handlers) =>
        frameSocket<DeviceStatus | DeviceCopied, DeviceInput>('device-ws', { session, h264: '1' }, handlers),
    },
    screen: {
      connect: (id, handlers) => frameSocket<ScreenStatus, ScreenInput>('screen-ws', { host: id }, handlers),
    },
    git: {
      status: (h, worktree) => call(`${host(h)}/git/status?${q({ worktree })}`),
      history: (h, worktree, o) =>
        call(`${host(h)}/git/history?${q({ worktree, limit: String(o.limit), all: o.all ? '1' : '0' })}`),
      branches: (h, worktree) => call(`${host(h)}/git/branches?${q({ worktree })}`),
      commitDraft: (h, worktree) =>
        call(`${host(h)}/git/commit-draft`, { method: 'POST', body: JSON.stringify({ worktree, confirmed: true }) }),
      blame: (h, worktree, path, knownHeadOid, signal) =>
        call(
          `${host(h)}/git/blame?${q({ worktree, path, ...(knownHeadOid ? { knownHeadOid } : {}) })}`,
          signal ? { signal } : {},
        ),
      diff: (h, worktree, path, staged, encoding) =>
        call(`${host(h)}/git/diff?${q({ worktree, path, staged: staged ? '1' : '0', ...encodingQuery(encoding) })}`),
      compare: (h, worktree, base, upstream) =>
        call(`${host(h)}/git/compare?${q({ worktree, ...(base ? { base } : upstream ? { upstream } : {}) })}`),
      compareDiff: (h, worktree, a, encoding) =>
        call(
          `${host(h)}/git/compare/diff?${q({
            worktree,
            path: a.path,
            ...encodingQuery(encoding),
            mergeBase: a.mergeBase,
            head: a.head,
            ...(a.oldPath ? { oldPath: a.oldPath } : {}),
          })}`,
        ),
      ignored: async (h, worktree, paths) => {
        const found: string[] = []
        // Asks in batches of the number the server accepts at once.
        for (let i = 0; i < paths.length; i += 5000)
          found.push(
            ...(
              await call<GitIgnored>(`${host(h)}/git/ignored`, {
                method: 'POST',
                body: JSON.stringify({ worktree, paths: paths.slice(i, i + 5000) }),
              })
            ).paths,
          )
        return found
      },
      discardable: (h, worktree) => call(`${host(h)}/git/discard?${q({ worktree })}`),
      discard: (h, a) => call(`${host(h)}/git/discard`, { method: 'POST', body: JSON.stringify(a) }),
      resolve: (h, a) => call(`${host(h)}/git/resolve`, { method: 'POST', body: JSON.stringify(a) }),
      act: (h, worktree, action) =>
        call(`${host(h)}/git/action`, { method: 'POST', body: JSON.stringify({ worktree, action }) }),
    },
    review: {
      status: (h, worktree, fresh) => call(`${host(h)}/review?${q({ worktree, fresh: fresh ? '1' : '0' })}`),
      draft: (h, worktree, base) => call(`${host(h)}/review/draft?${q({ worktree, base })}`),
      create: (h, a) => call(`${host(h)}/review`, { method: 'POST', body: JSON.stringify(a) }),
      checks: (h, a, fresh) =>
        call(`${host(h)}/review/checks?${q({ fresh: fresh ? '1' : '0' })}`, {
          method: 'POST',
          body: JSON.stringify(a),
        }),
      check: (h, a) => call(`${host(h)}/review/check`, { method: 'POST', body: JSON.stringify(a) }),
      rerun: (h, a) => call(`${host(h)}/review/rerun`, { method: 'POST', body: JSON.stringify(a) }),
    },
    files: {
      list: (h, worktree, path) => call(`${host(h)}/files/list?${q({ worktree, path })}`),
      read: (h, worktree, path) => call(`${host(h)}/files/read?${q({ worktree, path })}`),
      format: (h, a) => call(`${host(h)}/files/format`, { method: 'POST', body: JSON.stringify(a) }),
      write: (h, a) => call(`${host(h)}/files/write`, { method: 'POST', body: JSON.stringify(a) }),
      create: (h, a) => call(`${host(h)}/files/create`, { method: 'POST', body: JSON.stringify(a) }),
      rename: (h, a) => call(`${host(h)}/files/rename`, { method: 'POST', body: JSON.stringify(a) }),
      remove: (h, a) => call(`${host(h)}/files/delete`, { method: 'POST', body: JSON.stringify(a) }),
      find: (h, worktree, query, signal) => call(`${host(h)}/files/find?${q({ worktree, query })}`, { signal }),
      search: (h, a, signal) => call(`${host(h)}/files/search`, { method: 'POST', body: JSON.stringify(a), signal }),
    },
    linkPreview: (h, url, signal) =>
      call(`${host(h)}/link-preview`, { method: 'POST', body: JSON.stringify({ url }), signal }),
    visual: (h, session, file, lang, signal) =>
      call(`${host(h)}/visual?${q({ session, file, lang })}`, signal ? { signal } : {}),
    terminalImage: (h, key, index, signal) =>
      call(`${host(h)}/terminal-image?${q({ key, index: String(index) })}`, signal ? { signal } : {}),
    chatImage: (h, session, item, index, signal) =>
      call(`${host(h)}/chat-image?${q({ session, item, index: String(index) })}`, signal ? { signal } : {}),
    terminalFile: (h, worktree, file) =>
      call(`${host(h)}/terminal-files?${q({ name: file.name, ...(worktree ? { worktree } : {}) })}`, {
        method: 'POST',
        body: file,
        headers: { 'content-type': 'application/octet-stream' },
      }),
    terminalRunning: (h, id) => call(`${host(h)}/terminal-running?${q({ id })}`, { signal: AbortSignal.timeout(5000) }),
    renameTerminal: async (h, terminalId, title) => {
      await call(`${host(h)}/terminal-title`, {
        method: 'POST',
        body: JSON.stringify({ terminalId, title }),
        headers: { 'content-type': 'application/json' },
      })
    },
    holdFile: (file) =>
      call(`/api/v1/files?${q({ name: file.name })}`, {
        method: 'POST',
        body: file,
        headers: { 'content-type': 'application/octet-stream' },
      }),
    speech: {
      manage: (h, edit, lang) =>
        call(`${host(h)}/speech/settings?${q({ lang })}`, { method: 'PATCH', body: JSON.stringify(edit) }),
      setup: (h, lang) => call(`${host(h)}/speech?${q({ lang })}`),
      use: (h, modelId, lang) =>
        call(`${host(h)}/speech/use?${q({ lang })}`, { method: 'POST', body: JSON.stringify({ modelId }) }),
      download: async (h, modelId) => {
        await call(`${host(h)}/speech/download`, { method: 'POST', body: JSON.stringify({ modelId }) })
      },
      start: async (h, a) => {
        await call(`${host(h)}/speech/start`, { method: 'POST', body: JSON.stringify(a) })
      },
      chunk: (h, a) => call(`${host(h)}/speech/chunk`, { method: 'POST', body: JSON.stringify(a) }),
      finish: (h, id) => call(`${host(h)}/speech/finish`, { method: 'POST', body: JSON.stringify({ id }) }),
      cancel: async (h, id) => {
        await call(`${host(h)}/speech/cancel`, { method: 'POST', body: JSON.stringify({ id }) })
      },
    },
    settings: {
      terminalShell: (id) => call(host(id) + '/terminal-shell'),
      setTerminalShell: (id, choice) =>
        call(host(id) + '/terminal-shell', { method: 'PATCH', body: JSON.stringify(choice) }),
      host: (id) => call(`${host(id)}/preferences`),
      history: (id, query) => call(`${host(id)}/usage/history`, { method: 'POST', body: JSON.stringify(query) }),
      tools: (id, page) => call(`${host(id)}/device-tools/${page}`),
      changeTool: (id, edit) => call(`${host(id)}/device-tools`, { method: 'PATCH', body: JSON.stringify(edit) }),
      quick: (id) => call(`${host(id)}/quick-commands`),
      changeQuick: (id, change) =>
        call(`${host(id)}/quick-commands`, { method: 'PATCH', body: JSON.stringify(change) }),
      cleanupReport: (id) => call(`${host(id)}/cleanup-rules/report`),
      cleanup: (id) => call(`${host(id)}/cleanup-rules`),
      previewCleanup: (id, draft) =>
        call(`${host(id)}/cleanup-rules/preview`, { method: 'POST', body: JSON.stringify(draft) }),
      saveCleanup: (id, draft) =>
        call(`${host(id)}/cleanup-rules/save`, { method: 'POST', body: JSON.stringify(draft) }),
      chatPermissions: (id) => call(`${host(id)}/launch-preferences/chat-permissions`),
      changeChatPermission: (id, edit) =>
        call(`${host(id)}/launch-preferences/chat-permissions`, { method: 'PATCH', body: JSON.stringify(edit) }),
      launchDetails: (id, agent) => call(`${host(id)}/launch-preferences/details/${encodeURIComponent(agent)}`),
      changeLaunchDetails: (id, input) =>
        call(`${host(id)}/launch-preferences/details`, { method: 'PATCH', body: JSON.stringify(input) }),
      launch: (id, agent, refresh) =>
        call(
          `${host(id)}/launch-preferences` +
            (agent ? '?agent=' + encodeURIComponent(agent) + (refresh ? '&refresh=1' : '') : ''),
        ),
      changeLaunch: (id, change) =>
        call(`${host(id)}/launch-preferences`, { method: 'PATCH', body: JSON.stringify(change) }),
      gitDefaults: (id, query) =>
        call(`${host(id)}/project-preferences/git-defaults${query.action ? '?' + q({ action: query.action }) : ''}`),
      actionCatalog: (id, query) =>
        call(`${host(id)}/project-preferences/action/models`, { method: 'POST', body: JSON.stringify(query) }),
      setupPreview: (hostId, query) =>
        call(`${host(hostId)}/project-preferences/setup-preview`, { method: 'POST', body: JSON.stringify(query) }),
      integrations: (h, input) =>
        call(`${host(h)}/project-preferences/integrations`, { method: 'POST', body: JSON.stringify(input) }),
      changeBinding: (h, input) =>
        call(`${host(h)}/project-preferences/integrations`, { method: 'PATCH', body: JSON.stringify(input) }),
      syncFork: (h, input) =>
        call(`${host(h)}/project-preferences/fork-sync`, { method: 'POST', body: JSON.stringify(input) }),
      visibility: (h, id) =>
        call(`${host(h)}/project-preferences/visibility`, { method: 'POST', body: JSON.stringify({ id }) }),
      changeVisibility: (h, edit) =>
        call(`${host(h)}/project-preferences/visibility`, { method: 'PATCH', body: JSON.stringify(edit) }),
      projectHooks: (hostId, id) =>
        call(`${host(hostId)}/project-preferences/hooks`, {
          method: 'POST',
          body: JSON.stringify({ id, readScripts: true }),
        }),
      changeHooks: (hostId, edit) =>
        call(`${host(hostId)}/project-preferences/hooks`, { method: 'PATCH', body: JSON.stringify(edit) }),
      projectAction: (id, query) => call(`${host(id)}/project-preferences/action?${q(query)}`),
      changeAction: (id, edit) =>
        call(`${host(id)}/project-preferences/action`, { method: 'PATCH', body: JSON.stringify(edit) }),
      projects: (id) => call(`${host(id)}/project-preferences`),
      changeProject: (id, change) =>
        call(`${host(id)}/project-preferences`, { method: 'PATCH', body: JSON.stringify(change) }),
      changeHost: (id, change) => call(`${host(id)}/preferences`, { method: 'PATCH', body: JSON.stringify(change) }),
      get: () => call('/api/v1/settings'),
      patch: (p) => call('/api/v1/settings', { method: 'PATCH', body: JSON.stringify(p) }),
    },
    browser: {
      open: (url, at) =>
        call('/api/v1/browser/pages', { method: 'POST', body: JSON.stringify({ url, ...(at ? { at } : {}) }) }),
      openDoc: (doc) => call('/api/v1/browser/docs', { method: 'POST', body: JSON.stringify(doc) }),
      createProfile: (name) => call('/api/v1/browser/profiles', { method: 'POST', body: JSON.stringify({ name }) }),
      renameProfile: (id, name) =>
        call(`/api/v1/browser/profiles/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ name }) }),
      deleteProfile: (id) => call(`/api/v1/browser/profiles/${encodeURIComponent(id)}`, { method: 'DELETE' }),
      switchProfile: (id, profile) => call(page(id, '/profile'), { method: 'PUT', body: JSON.stringify({ profile }) }),
      navigate: (id, url, typed, host) =>
        call(page(id, '/navigate'), {
          method: 'POST',
          body: JSON.stringify({ url, ...(typed ? { typed } : {}), ...(host ? { host } : {}) }),
        }),
      act: (id, a) => call(page(id, '/act'), { method: 'POST', body: JSON.stringify(a) }),
      reopen: async () => (await call<{ page: BrowserPage | null }>('/api/v1/browser/reopen', { method: 'POST' })).page,
      history: async (text, limit) =>
        (await call<{ visits: BrowserVisit[] }>(`/api/v1/browser/history?${q({ q: text, limit: String(limit) })}`))
          .visits,
      forget: (url) => call(`/api/v1/browser/history${url ? `?${q({ url })}` : ''}`, { method: 'DELETE' }),
      setSearch: (engine) => call('/api/v1/browser/search', { method: 'PUT', body: JSON.stringify({ engine }) }),
      setPrefs: (p) => call('/api/v1/browser/prefs', { method: 'PUT', body: JSON.stringify(p) }),
      top: async () => (await call<{ visits: BrowserVisit[] }>('/api/v1/browser/top')).visits,
      icon: (url) => {
        let icon = icons.get(url)
        if (!icon) {
          icon = fetch(`${base}/api/v1/browser/icon?${q({ url })}`, {
            signal: AbortSignal.timeout(REQUEST_MS),
            credentials: 'same-origin',
            headers: token ? { authorization: `Bearer ${token}` } : {},
          })
            .then(async (r) => (r.ok ? URL.createObjectURL(await r.blob()) : undefined))
            .catch(() => undefined)
          icons.set(url, icon)
          // Those not received yet are asked for again next time.
          void icon.then((x) => x ?? icons.delete(url))
        }
        return icon
      },
      permissions: async () => (await call<{ sites: BrowserSitePermissions[] }>('/api/v1/browser/permissions')).sites,
      setPermission: (p) => call('/api/v1/browser/permissions', { method: 'PUT', body: JSON.stringify(p) }),
      clearData: (profile) => call(`/api/v1/browser/data${profile ? `?${q({ profile })}` : ''}`, { method: 'DELETE' }),
      importSources: async () =>
        (await call<{ sources: BrowserImportSource[] }>('/api/v1/browser/import/sources')).sources,
      importSites: (source, profile) => call(`/api/v1/browser/import/sites?${q({ source, profile })}`),
      import: (a) => call('/api/v1/browser/import', { method: 'POST', body: JSON.stringify(a) }),
      importFile: (text, into) =>
        call('/api/v1/browser/import/file', { method: 'POST', body: JSON.stringify({ text, into }) }),
      servers: async (ports) =>
        (
          await call<{ servers: BrowserServer[] }>('/api/v1/browser/servers', {
            method: 'POST',
            body: JSON.stringify({ ports }),
          })
        ).servers,
      download: (id, a) =>
        call(`/api/v1/browser/downloads/${encodeURIComponent(id)}`, {
          method: 'POST',
          body: JSON.stringify({ do: a }),
        }),
      back: (id) => call(page(id, '/back'), { method: 'POST' }),
      reload: (id) => call(page(id, '/reload'), { method: 'POST' }),
      close: (id) => call(page(id), { method: 'DELETE' }),
      reclaim: (id) => call(page(id, '/reclaim'), { method: 'POST' }),
      finishSpace: (id) => call(space(id), { method: 'DELETE' }),
      takeSpace: (id, remote) =>
        call(space(id, '/take'), { method: 'POST', body: JSON.stringify(remote ? { remote: true } : {}) }),
      watch: (id, handlers) => {
        const params = new URLSearchParams({ page: id, cursor: '1', ...(token ? { token } : {}) })
        const sock = new WebSocket(`${base.replace(/^http/, 'ws')}/api/v1/browser-ws?${params}`)
        sock.binaryType = 'arraybuffer'
        sock.onopen = () => handlers.opened()
        sock.onmessage = (e) => {
          if (typeof e.data === 'string') handlers.message(JSON.parse(e.data) as BrowserScreenMessage)
          else if (e.data instanceof ArrayBuffer) handlers.frame(e.data)
        }
        sock.onclose = (e) => handlers.closed(e.code)
        return {
          send: (m) => {
            if (sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify(m))
          },
          close: () => {
            sock.onopen = sock.onmessage = sock.onclose = null
            sock.close()
          },
        }
      },
      returnSpace: (id, saveSite) =>
        call(space(id, '/return'), { method: 'POST', body: JSON.stringify(saveSite ? { saveSite } : {}) }),
      answerSpace: (id, ask, allow) =>
        call(space(id, '/answer'), { method: 'POST', body: JSON.stringify({ ask, allow }) }),
      pick: async (id, signal, copy) =>
        (
          await call<{ element: PickedElement | null }>(page(id, '/pick'), {
            method: 'POST',
            signal,
            body: JSON.stringify(copy ? { copy } : {}),
          })
        ).element,
      pickStep: async (id, step) =>
        (
          await call<{ element: PickedElement | null }>(page(id, '/pick/step'), {
            method: 'POST',
            body: JSON.stringify(step),
          })
        ).element,
      mark: (id, marks) => call(page(id, '/marks'), { method: 'PUT', body: JSON.stringify({ marks }) }),
      send: async (m) => {
        await call('/api/v1/browser/send', { method: 'POST', body: JSON.stringify(m) })
      },
      resetLogin: () => call('/api/v1/browser/login/reset', { method: 'POST' }),
    },
    push: {
      status: () => call('/api/v1/push'),
      subscribe: (input) => call('/api/v1/push/subscribe', { method: 'POST', body: JSON.stringify(input) }),
      unsubscribe: () => call('/api/v1/push/subscribe', { method: 'DELETE' }),
      test: async () => {
        await call('/api/v1/push/test', { method: 'POST' })
      },
    },
    usage: (h, refresh) => call(`${host(h)}/usage${refresh ? '?refresh=1' : ''}`),
    botTools: {
      list: (revision) => call('/api/v1/bot-tools?revision=' + revision),
      files: (id, n) => call(`/api/v1/bot-tools/${encodeURIComponent(id)}/versions/${n}/files`),
      // On a phone, changes only after the admin lock is released.
      act: (action) => admin('/api/v1/bot-tools', { method: 'POST', body: JSON.stringify(action) }),
    },
    channels: {
      draft: (id, input, request) =>
        call('/api/v1/channels/draft', { method: 'POST', body: JSON.stringify({ id, input, request }) }),
      skills: () => call('/api/v1/channels/skills'),
      list: (revision) => call('/api/v1/channels?revision=' + revision),
      act: (action) => call('/api/v1/channels', { method: 'POST', body: JSON.stringify(action) }),
    },
    teams: {
      list: () => call('/api/v1/teams'),
      createTeam: (input) => call('/api/v1/teams', { method: 'POST', body: JSON.stringify(input) }),
      patchTeam: (id, p) =>
        call(`/api/v1/teams/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(p) }),
      deleteTeam: (id) => call(`/api/v1/teams/${encodeURIComponent(id)}`, { method: 'DELETE' }),
      createMember: (input) => call('/api/v1/members', { method: 'POST', body: JSON.stringify(input) }),
      patchMember: (id, p) =>
        call(`/api/v1/members/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(p) }),
      deleteMember: (id) => call(`/api/v1/members/${encodeURIComponent(id)}`, { method: 'DELETE' }),
      patchAssistant: (p) => call('/api/v1/assistant', { method: 'PATCH', body: JSON.stringify(p) }),
      renewAssistant: () => call('/api/v1/assistant/new', { method: 'POST', body: '{}' }),
    },
    calendar: {
      status: () => call('/api/v1/calendar/status'),
      connect: () => call('/api/v1/calendar/connect', { method: 'POST', body: '{}' }),
      disconnect: () => call('/api/v1/calendar/disconnect', { method: 'POST', body: '{}' }),
      list: (month) => call('/api/v1/calendar/events?month=' + encodeURIComponent(month)),
      write: (change) => call('/api/v1/calendar/events', { method: 'POST', body: JSON.stringify(change) }),
    },
    schedule: {
      list: () => call('/api/v1/schedule'),
      save: (change) => call('/api/v1/schedule', { method: 'POST', body: JSON.stringify(change) }),
    },
    notes: {
      create: (input) => call('/api/v1/notes', { method: 'POST', body: JSON.stringify(input) }),
      edit: (id, text) =>
        call(`/api/v1/notes/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ text }) }),
      delete: (id) => call(`/api/v1/notes/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    },
    sendToAgent: (h, a) => call(`${host(h)}/agent-message`, { method: 'POST', body: JSON.stringify(a) }),
    tickets: {
      list: () => call('/api/v1/tickets'),
      create: (input) => call('/api/v1/tickets', { method: 'POST', body: JSON.stringify(input) }),
      patch: (id, p) => call(`/api/v1/tickets/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(p) }),
      delete: (id) => call(`/api/v1/tickets/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    },
    workflows: {
      list: () => call('/api/v1/workflows'),
      remove: (id) => call('/api/v1/workflows/' + encodeURIComponent(id), { method: 'DELETE' }),
      ensure: (scope, ownerId, process) =>
        call('/api/v1/workflows/ensure', { method: 'POST', body: JSON.stringify({ scope, ownerId, process }) }),
      save: (id, input) =>
        call(`/api/v1/workflows/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(input) }),
      setOn: (id, on) =>
        call(`/api/v1/workflows/${encodeURIComponent(id)}/on`, { method: 'POST', body: JSON.stringify({ on }) }),
      run: (id) => call(`/api/v1/workflows/${encodeURIComponent(id)}/run`, { method: 'POST' }),
      decide: (runId, option) =>
        call(`/api/v1/runs/${encodeURIComponent(runId)}/decide`, { method: 'POST', body: JSON.stringify({ option }) }),
      cancel: (runId) => call(`/api/v1/runs/${encodeURIComponent(runId)}/cancel`, { method: 'POST' }),
    },
    scenes: {
      kit: () => {
        kit ??= call<{ kit: string }>('/api/v1/scenes/kit').then(
          (r) => r.kit,
          (e: unknown) => {
            kit = undefined
            throw e
          },
        )
        return kit
      },
      load: (name, n) => call(`/api/v1/scenes/${encodeURIComponent(name)}/source?n=${n}`),
      remove: (name) => call(`/api/v1/scenes/${encodeURIComponent(name)}`, { method: 'DELETE' }),
    },
    video: {
      snapshot: async () => {
        const [status, list] = await Promise.all([
          call<VideoStatus>('/api/v1/video/status'),
          call<{ jobs: VideoJob[] }>('/api/v1/video/jobs'),
        ])
        return { status, jobs: list.jobs }
      },
      check: (q) => call('/api/v1/video/check', { method: 'POST', body: JSON.stringify(q) }),
      create: async (q) =>
        (await call<{ job: VideoJob }>('/api/v1/video/jobs', { method: 'POST', body: JSON.stringify(q) })).job,
      cancel: async (id) =>
        (await call<{ job: VideoJob }>(`/api/v1/video/jobs/${encodeURIComponent(id)}/cancel`, { method: 'POST' })).job,
      link: async (id, name) => {
        const link = await call<VideoLink>(`/api/v1/video/jobs/${encodeURIComponent(id)}/link`, {
          method: 'POST',
          body: JSON.stringify({ name }),
        })
        // The server returns only a path. This makes it open in windows attached to a server at another address too.
        return { ...link, url: `${base}${link.url}` }
      },
    },
    knowledge: createKnowledgeClient(call, admin, base),
    connections: createConnectionsClient(admin),
    remoteFiles: createRemoteFilesClient(admin),
    mail: createMailClient(call, async (path) => {
      const headers = token ? { authorization: `Bearer ${token}` } : undefined
      const r = await fetch(`${base}${path}`, {
        signal: AbortSignal.timeout(MAIL_MS),
        credentials: 'same-origin',
        ...(headers ? { headers } : {}),
      })
      if (!r.ok) throw new ApiFailure((await r.json()) as ApiError)
      return r
    }),
  }
}

export type NetworkState = {
  settings: { electronHttp1CompatibilityMode: boolean; httpProxyUrl: string; httpProxyBypassRules: string }
  restart: boolean
}
