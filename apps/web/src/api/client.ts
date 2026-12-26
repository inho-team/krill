import type { BrowserDocOpen } from '@pitter/protocol'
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
import { createKnowledgeClient, type KnowledgeClient } from './knowledge.js'

/** 기기 WS가 화면에 주는 것: 상태(JSON), 프레임(바이너리, ArrayBuffer), 닫힘(닫기 코드). */
export type DeviceHandlers = {
  /** 상태와 기기에서 복사한 글. */
  status(s: DeviceStatus | DeviceCopied): void
  frame(b: ArrayBuffer): void
  closed(code: number): void
}
/** 열린 기기 WS. 입력을 보내고 닫는다. */
export type DeviceConnection = { send(input: DeviceInput): void; close(): void }

/** 컴퓨터 화면 WS가 주는 것. 모양은 기기 WS와 같다. */
export type ScreenHandlers = {
  status(s: ScreenStatus): void
  frame(b: ArrayBuffer): void
  closed(code: number): void
}
export type ScreenConnection = { send(input: ScreenInput): void; close(): void }

/** 공간 화면 WS가 주는 것: 열림, 물음과 알림(JSON), 그림(바이너리), 닫힘(닫기 코드). */
export type BrowserScreenHandlers = {
  opened(): void
  message(m: BrowserScreenMessage): void
  frame(b: ArrayBuffer): void
  closed(code: number): void
}
export type BrowserScreenConnection = { send(m: BrowserScreenInput): void; close(): void }

/** 화면이 Pitter 서버와 주고받는 길. 화면은 orca 형식을 모른다. */
export interface PitterClient {
  listHosts(): Promise<HostSummary[]>
  tree(hostId: string): Promise<TreeRepo[]>
  addHost(name: string, pairingCode: string): Promise<HostSummary>
  addLocalHost(name: string): Promise<HostSummary>
  removeHost(id: string): Promise<void>
  /** 기기에 Pitter 데몬을 붙이고 뗀다. */
  daemon: {
    link(hostId: string, code: string): Promise<void>
    unlink(hostId: string): Promise<void>
    /** 이 앱에 든 버전으로 바꾸고, 다시 붙을 때까지 기다린다. */
    update(hostId: string): Promise<void>
    /** 그 기기 데몬의 화면 보기를 켜고 끈다. 바뀐 상태는 기기 요약으로 온다. */
    setScreen(hostId: string, enabled: boolean): Promise<void>
  }
  /** 맥 창: 원격 관리 PIN을 정하고 잠긴 기기를 푼다. */
  adminLock: {
    status(): Promise<AdminLockStatus>
    setPin(pin: string): Promise<AdminLockStatus>
    clearPin(): Promise<AdminLockStatus>
    reset(deviceId: string): Promise<AdminLockStatus>
  }
  /** 기기: 원격 관리 잠금을 푼다. 관리 요청이 막히면 gate가 묻는다. */
  unlock: {
    gate: UnlockGate
    status(): Promise<UnlockStatus>
    /** 맞으면 gate에 해제 토큰을 남긴다. */
    pin(pin: string): Promise<void>
    /** 패스키(Face ID·지문)의 질문값. create는 잠금을 푼 뒤에만 받는다. */
    passkeyOptions(kind: 'get' | 'create'): Promise<PasskeyOptions>
    /** 맞으면 gate에 해제 토큰을 남긴다. */
    passkey(a: PasskeyAssertion): Promise<void>
    registerPasskey(c: PasskeyCreated): Promise<void>
  }
  /** pitter 명령을 쓰는 다른 기기. quiet면 잠겨 있어도 묻지 않는다(되풀이해 읽을 때). */
  cliDevices: {
    list(opts?: { quiet?: boolean }): Promise<CliDevice[]>
    /** 그 기기에서 실행할 설치 명령을 만든다. */
    install(hostId: string): Promise<CliInstall>
    /** 자기 기기 밖에서도 에이전트를 시작하고 터미널을 쓰게 한다. */
    setEverywhere(hostId: string, on: boolean): Promise<void>
    revoke(hostId: string): Promise<void>
  }
  /** 앱 조작: 카드에 답하고 멈춘다. 바뀐 목록은 computer.changed로 온다. 기기별 설정에는 관리 잠금을 적용한다. */
  computer: {
    answer(askId: string, allow: boolean): Promise<void>
    /** 거절을 허용으로 바꾼다. */
    permit(useId: string): Promise<void>
    /** 그 채팅의 허용과 부탁을 모두 끝낸다. */
    stop(chat: { hostId: string; sessionId: string }): Promise<void>
    status(hostId: string): Promise<HostComputer>
    /** 코드가 없으면 이 컴퓨터다. */
    enable(hostId: string, code?: string): Promise<HostComputer>
    disable(hostId: string): Promise<HostComputerOff>
  }
  send(message: ClientMessage): void
  onMessage(listener: (message: ServerMessage) => void): () => void
  onDisconnect?(cb: () => void): () => void
  /** 서버 WebSocket이 끊겼다가 다시 열렸을 때(서버의 새 세션에는 붙은 터미널이 없다). */
  onReconnect(cb: () => void): () => void
  /** 이 화면이 맥북 창(local)인지 등록한 기기(device)인지. */
  whoami(): Promise<WhoAmI>
  /** 외부 접속 설정. */
  remote: {
    status(): Promise<RemoteStatus>
    patch(p: RemoteSettingsPatch): Promise<RemoteStatus>
    code(route?: 'tailscale' | 'cloudflare'): Promise<PairCode>
    devices(): Promise<DeviceSummary[]>
    revoke(id: string): Promise<void>
    /** Cloudflare Tunnel + Access 공개. */
    cloudflare(opts?: { quiet?: boolean }): Promise<CloudflareStatus>
    patchCloudflare(p: CloudflarePatch): Promise<CloudflareStatus>
  }
  /** 시뮬레이터·에뮬레이터(기기 칸). 기기 id는 `<platform>:<orca 기기 id>`. */
  devices: {
    list(hostId: string): Promise<DeviceListResponse>
    /** 화면 세션을 연다(시작은 뒤에서 이어지고 결과는 기기 WS 상태로 온다). */
    open(hostId: string, deviceId: string, opts: { phone?: boolean }): Promise<DeviceOpenResponse>
    shutdown(hostId: string, deviceId: string): Promise<void>
    connect(session: string, handlers: DeviceHandlers): DeviceConnection
  }
  /** 기기의 컴퓨터 화면(화면 탭). 닫기 코드는 SCREEN_CLOSE. */
  screen: {
    connect(hostId: string, handlers: ScreenHandlers): ScreenConnection
  }
  /** 고른 워크트리의 git(Git 패널·모바일 Changes). */
  /** 로그 탭의 최근 줄. 이 컴퓨터의 창에서만 읽는다. */
  logs: { read(req: LogRequest): Promise<LogChunk> }
  /** 상태 줄이 쓰는 기기 정보. 끝내기와 업데이트는 외부 기기에서 잠금을 풀어야 한다. */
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
    /** 기준 브랜치와 갈라진 뒤의 변경. 기준이 없으면 저장소의 기본값을 쓴다. */
    compare(hostId: string, worktreeId: string, base?: string, upstream?: string): Promise<GitCompare>
    compareDiff(
      hostId: string,
      worktreeId: string,
      a: GitComparePoints & { path: string; oldPath?: string },
      encoding?: DiffEncodingOptions,
    ): Promise<GitDiff>
    /** 준 경로 가운데 git이 무시하는 것. */
    ignored(hostId: string, worktreeId: string, paths: string[]): Promise<string[]>
    /** 버릴 수 있는 변경과 지금 상태. 고른 것을 그대로 discard에 넘긴다. */
    discardable(hostId: string, worktreeId: string): Promise<{ files: DiscardableChange[] }>
    discard(hostId: string, a: DiscardRequest): Promise<DiscardResult>
    act(hostId: string, worktreeId: string, action: GitAction): Promise<GitActionResult>
    /** 충돌 하나를 푼다. */
    resolve(hostId: string, a: ResolveConflictRequest): Promise<ResolveConflictResult>
  }
  /** 워크트리 브랜치의 PR과 CI. */
  review: {
    /** fresh면 기기가 기억한 답을 쓰지 않는다. */
    status(hostId: string, worktreeId: string, fresh: boolean): Promise<ReviewStatus>
    draft(hostId: string, worktreeId: string, base: string): Promise<ReviewDraft>
    create(hostId: string, a: CreateReview): Promise<CreatedReview>
    checks(hostId: string, a: ReviewChecksRequest, fresh: boolean): Promise<{ checks: ReviewCheck[] }>
    check(hostId: string, a: ReviewCheckRequest): Promise<{ details: ReviewCheckDetails | null }>
    /** 실패한 검사만 다시 돌린다. */
    rerun(hostId: string, a: ReviewChecksRequest): Promise<{ count: number }>
  }
  /** 워크트리 만들기와 지우기. */
  worktrees: {
    pin(hostId: string, worktree: string, pinned: boolean): Promise<{ pinned: boolean }>
    /** 새 워크트리의 기준으로 쓸 브랜치. */
    refs(hostId: string, repoId: string, query: string): Promise<BaseRefs>
    create(hostId: string, w: CreateWorktree): Promise<CreatedWorktree>
    /** 병합이 끝나 정리할 수 있는 워크트리. */
    merged(hostId: string): Promise<TidyCandidate[]>
    /** 지우면 잃을 것을 확인한다. */
    checkRemoval(hostId: string, worktreeId: string): Promise<RemovalCheck>
    /** 확인한 상태 그대로일 때만 지운다. 바뀌었으면 지우지 않고 새 상태를 준다. */
    remove(hostId: string, w: RemoveWorktree): Promise<RemovedWorktree | { state: 'changed'; check: RemovalCheck }>
  }
  /** 워크트리 파일. */
  files: {
    list(hostId: string, worktreeId: string, path: string): Promise<FileEntry[]>
    read(hostId: string, worktreeId: string, path: string): Promise<FileContent>
    /** 읽은 뒤 바뀌지 않았을 때만 저장한다. */
    format(hostId: string, a: FormatFileRequest): Promise<FormatFileResult>
    write(hostId: string, a: WriteFileRequest): Promise<WriteFileResult>
    create(hostId: string, a: CreateFileRequest): Promise<ChangeFileResult>
    rename(hostId: string, a: RenameFileRequest): Promise<ChangeFileResult>
    /** 휴지통을 거치지 않는다. */
    remove(hostId: string, a: DeleteFileRequest): Promise<ChangeFileResult>
    /** 이름으로 찾기. */
    find(hostId: string, worktreeId: string, query: string, signal: AbortSignal): Promise<FoundFiles>
    /** 내용으로 찾기. */
    search(hostId: string, a: SearchTextRequest, signal: AbortSignal): Promise<FoundText>
  }
  linkPreview(hostId: string, url: string, signal: AbortSignal): Promise<PagePreview | null>
  /** 채팅 답에 든 그림 하나. 로컬 이미지까지 채워서 온다. */
  visual(hostId: string, sessionId: string, file: string, lang: 'ko' | 'en', signal?: AbortSignal): Promise<AgentVisual>
  /** 메시지에 붙인 그림 하나. 화면은 기기 안의 경로를 모른다. */
  terminalImage(hostId: string, key: string, index: number, signal?: AbortSignal): Promise<AgentImage>
  chatImage(hostId: string, sessionId: string, itemId: string, index: number, signal?: AbortSignal): Promise<AgentImage>
  /** 터미널에 붙일 파일을 그 기기에 올리고 경로를 받는다. */
  terminalFile(hostId: string, worktreeId: string | undefined, file: File): Promise<TerminalFile>
  /** 끝내기 전에 도는 프로그램이 있는지 묻는다. */
  terminalRunning(hostId: string, terminalId: string): Promise<TerminalRunning>
  /** 터미널 이름을 바꾼다. 빈 글이면 원래 이름으로 돌아간다. */
  renameTerminal(hostId: string, terminalId: string, title: string): Promise<void>
  /** 채팅에 붙일 파일을 서버에 맡긴다. 받은 id를 보내기에 싣는다. */
  holdFile(file: File): Promise<HeldFile>
  /** 음성 입력. 소리를 글로 바꾸는 일은 그 기기의 orca가 한다. */
  speech: {
    manage(h: string, edit: SpeechChange, lang: 'ko' | 'en'): Promise<SpeechChangeResult>
    setup(hostId: string, lang: 'ko' | 'en'): Promise<SpeechSetup>
    /** 기기 orca의 받아쓰기를 켜고 이 모델을 쓴다. */
    use(hostId: string, modelId: string, lang: 'ko' | 'en'): Promise<SpeechSetup>
    download(hostId: string, modelId: string): Promise<void>
    start(hostId: string, a: { id: string; worktreeId?: string }): Promise<void>
    chunk(hostId: string, a: { id: string; seq: number; audio: string }): Promise<DictationHeard>
    finish(hostId: string, id: string): Promise<{ text: string }>
    cancel(hostId: string, id: string): Promise<void>
  }
  /** Pitter 설정(로컬 화면과 폰이 함께 쓴다). */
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
  /** 내 브라우저 탭(데스크톱 앱만). 바뀐 목록은 browser.changed로 온다. */
  browser: {
    /** at은 연 자리다. 프로젝트나 워크트리마다 프로필을 따로 쓸 때 고르는 데 쓴다. */
    open(url: string, at?: BrowserPlace): Promise<BrowserPage>
    /** 워크트리의 파일을 새 탭에서 미리 본다. */
    openDoc(doc: BrowserDocOpen): Promise<BrowserPage>
    createProfile(name: string): Promise<BrowserProfile>
    renameProfile(id: string, name: string): Promise<void>
    /** 저장한 로그인과 그 프로필의 탭도 함께 없앤다. */
    deleteProfile(id: string): Promise<void>
    /** 보던 주소를 다른 프로필로 다시 연다. */
    switchProfile(pageId: string, profile: string): Promise<void>
    /** typed: 주소 줄에 적은 글. 주소가 아니면 검색한다. */
    /** host: 보고 있는 워크트리의 기기. localhost 주소면 그 기기에서 연다. */
    navigate(id: string, url: string, typed?: boolean, host?: string): Promise<void>
    /** 앞으로, 멈추기, 찾기, 확대 등. 찾기는 찾은 수를 준다. */
    act(id: string, a: BrowserAct): Promise<Partial<BrowserFound>>
    /** 마지막에 닫은 탭을 다시 연다. */
    reopen(): Promise<BrowserPage | null>
    history(q: string, limit: number): Promise<BrowserVisit[]>
    /** 주소를 주지 않으면 모두 지운다. */
    forget(url?: string): Promise<void>
    setSearch(engine: BrowserSearch): Promise<void>
    setPrefs(p: BrowserPrefsPatch): Promise<void>
    /** 자주 가는 곳. */
    top(): Promise<BrowserVisit[]>
    /** 사이트 아이콘(그림 주소). 없으면 undefined. */
    icon(url: string): Promise<string | undefined>
    permissions(): Promise<BrowserSitePermissions[]>
    setPermission(p: BrowserPermissionSet): Promise<void>
    /** 모든 사이트의 쿠키와 저장한 것을 지운다. */
    clearData(profile?: string): Promise<void>
    /** 이 맥에 깔린 다른 브라우저. */
    importSources(): Promise<BrowserImportSource[]>
    importSites(source: string, profile: string): Promise<{ sites: BrowserImportSite[]; failed?: BrowserImportFail }>
    import(a: BrowserImport): Promise<BrowserImportDone>
    /** 쿠키 JSON 파일의 글을 프로필에 넣는다. */
    importFile(text: string, into: string): Promise<BrowserImportDone>
    /** 이 포트들 가운데 웹 페이지를 주는 것. */
    servers(ports: number[]): Promise<BrowserServer[]>
    download(id: string, a: BrowserDownloadAct): Promise<void>
    back(id: string): Promise<void>
    /** 새로고침. 잠든 탭이면 연다. */
    reload(id: string): Promise<void>
    close(id: string): Promise<void>
    /** 폰에 빌려준 탭을 이 컴퓨터의 창으로 돌려받는다. */
    reclaim(id: string): Promise<void>
    /** 에이전트 공간을 끝낸다. 페이지와 쿠키가 사라진다. */
    finishSpace(id: string): Promise<void>
    /** 에이전트 공간을 가져와 직접 조작한다. remote면 화면 전송으로 조작한다. */
    takeSpace(id: string, remote?: boolean): Promise<void>
    /** 공간 페이지의 화면 전송에 붙는다. 조작은 원격으로 가져온 동안에만 들린다. */
    watch(pageId: string, handlers: BrowserScreenHandlers): BrowserScreenConnection
    /** 돌려준다. saveSite면 그 사이트의 로그인을 내 브라우저에 저장한다. */
    returnSpace(id: string, saveSite?: string): Promise<void>
    /** 화면에서 본 요청에 답한다. */
    answerSpace(id: string, ask: string, allow: boolean): Promise<void>
    /** 사용자가 페이지에서 요소를 고르게 한다. 고르지 않고 끝나면 null. signal로 취소한다. */
    pick(id: string, signal: AbortSignal, copy?: boolean): Promise<PickedElement | null>
    /** 고른 요소의 바깥이나 안의 요소. 더 갈 곳이 없으면 null. */
    pickStep(id: string, step: BrowserPickStep): Promise<PickedElement | null>
    /** 페이지 위의 번호를 바꾼다. */
    mark(id: string, marks: BrowserMark[]): Promise<void>
    /** 고른 요소와 할 말을 채팅에 보낸다. */
    send(m: BrowserSend): Promise<void>
    /** 열지 못한 로그인을 지우고 새로 저장하기 시작한다. */
    resetLogin(): Promise<void>
  }
  /** 이 폰의 웹 푸시 구독(기기 쿠키로만, 맥 창에는 없다). */
  push: {
    status(): Promise<PushStatus>
    subscribe(input: PushSubscribeInput): Promise<PushStatus>
    unsubscribe(): Promise<PushStatus>
    test(): Promise<void>
  }
  /** 기기의 엔진 사용량. refresh면 orca가 공급자에 다시 묻는다. */
  usage(hostId: string, refresh: boolean): Promise<HostUsage>
  /** 봇이 만든 도구. 사용자가 읽고 승인한다. */
  botTools: BotToolsClient
  channels: {
    draft?: (id: string, input: WorkflowInput, request: string) => Promise<WorkflowInput>
    skills(): Promise<{ name: string; description: string }[]>
    list(revision: number): Promise<ChannelSnapshot | null>
    act(action: ChannelAction): Promise<ChannelSnapshot>
  }
  /** 팀·팀원. 바꾸면 전체 스냅샷이 돌아온다. */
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
  /** 비교 화면의 줄 메모. 바꾸면 전체 스냅샷이 돌아오고, 다른 화면에는 notes.changed로 간다. */
  notes: {
    create(input: NoteInput): Promise<NotesSnapshot>
    edit(id: string, text: string): Promise<NotesSnapshot>
    delete(id: string): Promise<NotesSnapshot>
  }
  /** 기기가 받은 뒤에 답한다. 담은 메모도 그때 보낸 것이 된다. */
  sendToAgent(hostId: string, a: SendToAgent): Promise<SentToAgent>
  tickets: {
    list(): Promise<TicketsSnapshot>
    create(input: TicketInput): Promise<TicketsSnapshot>
    patch(id: string, patch: TicketPatch): Promise<TicketsSnapshot>
    delete(id: string): Promise<TicketsSnapshot>
  }
  /** 워크플로우와 실행. 바꾸면 전체 스냅샷이 돌아온다. */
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
  /** 영상 엔진. 파일 경로는 서버가 있는 컴퓨터의 절대 경로다. */
  /** 3D 장면. 목록은 WebSocket(scenes.changed)으로 온다. */
  scenes: {
    /** 장면 키트의 코드. 처음 한 번만 받는다. */
    kit(): Promise<string>
    load(name: string, n: number): Promise<SceneSource>
    remove(name: string): Promise<SceneSnapshot>
  }
  video: {
    snapshot(): Promise<VideoSnapshot>
    check(q: VideoCheckRequest): Promise<VideoCheck>
    create(q: VideoJobCreate): Promise<VideoJob>
    cancel(id: string): Promise<VideoJob>
    /** 산출물을 재생하거나 받을 주소. 잠시 뒤 만료된다. */
    link(id: string, name: string): Promise<VideoLink>
  }
  knowledge: KnowledgeClient
  connections: ConnectionsClient
  /** 저장한 서버의 파일과 전송. */
  remoteFiles: RemoteFilesClient
}

export class ApiFailure extends Error {
  constructor(readonly error: ApiError) {
    super(error.message)
  }
}

/** Pitter 서버에 닿지 못했다(네트워크 끊김, Tailscale 너머 Pitter 꺼짐 등). 등록 문제와 구분한다. */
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

/** 저장한 비밀번호. 맥 앱의 창에만 있고 서버를 거치지 않는다. */
export type PasswordBridge = {
  act<T extends PasswordAct>(a: T): Promise<PasswordReply<T['do']>>
  onOffers(cb: (all: PasswordOffer[]) => void): () => void
  /** 고른 로그인을 채우지 못한 페이지. */
  onUnfilled(cb: (pageId: string) => void): () => void
}

/** 크롬 확장 프로그램. 맥 앱의 창에만 있고 서버를 거치지 않는다. */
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
      /** 끌어 놓거나 복사한 파일의 이 컴퓨터 경로(로컬 데스크톱 앱만). 파일에서 온 것이 아니면 빈 글. */
      filePath?(file: File): string
      /** 데스크톱 앱 메뉴·단축키 명령(⌘T·⌘⇧B·⌘W·⌘,·⌘R). 브라우저에서는 없다. */
      onCommand?(cb: (cmd: DesktopCommand) => void): () => void
      /** 브라우저 탭의 페이지를 창의 자리에 놓는다(맥 앱만). */
      browser?: {
        place(pageId: string, bounds: { x: number; y: number; width: number; height: number } | null): void
        /** 지금 화면(data URL). 찍지 못하면 빈 글. */
        capture(pageId: string): Promise<string>
        /** 고른 글이나 그림(base64 PNG)을 클립보드에 넣는다. 넣었는지 답한다. 옛 앱에는 없다. */
        copy?(what: { text: string } | { png: string }): Promise<boolean>
        /** 받아쓴 글을 페이지에서 고른 칸에 넣는다. 넣었는지 답한다. 옛 앱에는 없다. */
        insertText?(pageId: string, text: string): Promise<boolean>
        /** 마우스를 올린 링크. 벗어나면 빈 글이다. 옛 앱에는 없다. */
        onHover?(cb: (pageId: string, url: string) => void): () => void
        /** 놓은 페이지에 초점이 들어갔다. 옛 앱에는 없다. */
        onFocus?(cb: (pageId: string, spaceId?: string) => void): () => void
      }
      /** 옛 앱과 원격 창에는 없다. */
      passwords?: PasswordBridge
      extensions?: ExtensionBridge
      /** 잠자기 막기(데스크톱 앱만). */
      network?: { get(): Promise<NetworkState>; save(value: NetworkState['settings']): Promise<NetworkState | null> }
      desktopOptions?: {
        get(): Promise<DesktopState>
        patch(value: Partial<DesktopOptions>): Promise<DesktopState>
        check(): Promise<boolean>
        /** 새 버전을 찾았거나 받았다. 옛 앱에는 없다. */
        onUpdate?(cb: (news: AppUpdate | undefined) => void): () => void
      }
      caffeinate?: { get(): Promise<AwakeState>; set(s: AwakeSetting): Promise<AwakeState> }
      /** 원격 데스크톱(Windows): 맥북 Pitter에 붙은 창. */
      remote?: boolean
      /** OS 알림(원격 데스크톱만). 창이 앞에 있으면 띄우지 않는다. */
      notify?(title: string, body: string, tag: string): void
    }
  }
}

/** 아직 설치하지 않은 Pitter 새 버전. ready는 설치 파일을 받아 두었다는 뜻이다. */
export type AppUpdate = { version: string; ready: boolean }
export type DesktopState = { options: DesktopOptions; canCheck: boolean; update?: AppUpdate | undefined }
export type AwakeSetting = { mode: 'on' | 'agents' | 'off'; screen: boolean }
/** active: 지금 잠자기를 막고 있는지. */
export type AwakeState = AwakeSetting & { active: boolean }

/** 세션 토큰: Electron이 넣어 준 값, 개발 중에는 ?token= 쿼리. */
export function sessionToken(): string {
  return window.pitter?.sessionToken ?? new URLSearchParams(location.search).get('token') ?? ''
}

/** 폰이 등록 코드로 기기를 등록한다. 서버가 기기 쿠키를 심는다. */
export async function claimDevice(code: string, name: string, base = location.origin): Promise<WhoAmI> {
  const r = await fetch(`${base}/api/v1/pair`, {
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
 * 쿠키로 이미 등록한 기기인지 묻는다. 401·403이면 등록 전(undefined).
 * 그 밖의 실패(502 등)·네트워크 오류·JSON이 아닌 응답은 서버에 닿지 못한 것으로 본다.
 */
export async function deviceWhoami(base = location.origin): Promise<WhoAmI | undefined> {
  let r: Response
  try {
    r = await fetch(`${base}/api/v1/whoami`, { credentials: 'same-origin' })
  } catch (e) {
    throw new ServerUnreachable((e as Error).message)
  }
  if (r.status === 401 || r.status === 403) return undefined
  if (!r.ok) throw new ServerUnreachable(`whoami ${r.status}`)
  try {
    return (await r.json()) as WhoAmI
  } catch {
    throw new ServerUnreachable('whoami: JSON이 아닌 응답')
  }
}

/**
 * 세션 토큰이 있으면 맥북 창(Bearer·?token), 없으면 등록한 기기(쿠키)로 서버에 붙는다.
 */
export function createHttpClient(
  base = location.origin,
  token = sessionToken(),
  opts: { onRevoked?: () => void; gate?: UnlockGate } = {},
): PitterClient {
  const gate = opts.gate ?? createUnlockGate(sessionStorage)
  const listeners = new Set<(m: ServerMessage) => void>()
  const disconnects = new Set<() => void>()
  const reconnects = new Set<() => void>()
  const queue: string[] = []
  // 화면이 구독을 시작하기 전에 도착한 초기 목록을 보관한다.
  const initial: ServerMessage[] = []
  let kit: Promise<string> | undefined
  let opened = false
  let ws: WebSocket | undefined
  let retry = 0

  const connect = () => {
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
      initial.length = 0
      queue.length = 0
      if (opened || retry === 0) for (const l of disconnects) l()
      opened = true
      // 기기를 해제했으면(4401) 다시 붙지 않고 다시 읽어 등록 화면을 보인다.
      if (e.code === 4401) return (opts.onRevoked ?? (() => location.reload()))()
      // 서버(같은 앱)가 다시 뜨면 붙는다.
      setTimeout(connect, Math.min(5000, 250 * 2 ** retry++))
    }
  }
  connect()

  /** 상태(JSON)와 프레임(바이너리)을 받고 입력을 보내는 WS 하나. */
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
      // 열리기 전 입력은 버린다(화면이 live일 때만 보낸다).
      send: (input: Input) => {
        if (sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify(input))
      },
      close: () => {
        sock.onclose = null
        sock.close()
      },
    }
  }

  const call = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
    const r = await fetch(`${base}${path}`, {
      ...init,
      credentials: 'same-origin',
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        'content-type': 'application/json',
        ...init.headers,
      },
    })
    // 204(본문 없음)는 undefined로 돌려준다.
    if (r.status === 204) return undefined as T
    const body = (await r.json()) as unknown
    if (!r.ok) throw new ApiFailure(body as ApiError)
    return body as T
  }

  /** 관리 요청. 폰에서 잠겨 있으면 풀고 다시 보낸다. 맥 창은 막히지 않는다. */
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
        // 잠금 창이 떠 있는 동안이라 다시 묻지 않는다.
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
      else if (!opened) queue.push(text)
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
        // 서버가 한 번에 받는 수만큼 나눠 묻는다.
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
            credentials: 'same-origin',
            headers: token ? { authorization: `Bearer ${token}` } : {},
          }).then(
            async (r) => (r.ok ? URL.createObjectURL(await r.blob()) : undefined),
            () => undefined,
          )
          icons.set(url, icon)
          // 아직 받지 못한 것은 다음에 다시 묻는다.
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
      // 폰에서는 관리 잠금을 푼 뒤에 바꾼다.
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
        // 서버는 경로만 준다. 다른 주소의 서버에 붙은 창에서도 열리게 한다.
        return { ...link, url: `${base}${link.url}` }
      },
    },
    knowledge: createKnowledgeClient(call, admin, base),
    connections: createConnectionsClient(admin),
    remoteFiles: createRemoteFilesClient(admin),
  }
}

export type NetworkState = {
  settings: { electronHttp1CompatibilityMode: boolean; httpProxyUrl: string; httpProxyBypassRules: string }
  restart: boolean
}
