import { trackPromptIdle, type TimedAgent } from './prompt-cache.js'
import { daemonFailureIn, type DaemonFailure, type PitterSettings } from '@pitter/protocol'
import { transferPane, type TabDrop } from '../terminal/pane-transfer.js'
import { TerminalDelivery } from '../terminal/terminal-delivery.js'
import { sameTerminal, type TerminalCommand } from '../terminal/terminal-history.js'
import {
  paneKey,
  equalizeLayout,
  locate,
  layoutOf,
  replaceNode,
  restoreLayout,
  type Layout,
  type Direction,
} from '../terminal/pane-layout.js'
import {
  mainSession,
  memberOf,
  memberSession,
  type Alert,
  type AgentAnswer,
  type TerminalConversation,
  type TerminalBinding,
  type AgentHistoryCursor,
  type AgentItem,
  type EmulatorDeviceSummary,
  type AgentModel,
  type PromptSuggestion,
  type AgentQueue,
  type AnswerOutcome,
  type ApiError,
  type PermissionMode,
  type QueueAction,
  type AgentStatus,
  type AgentSummary,
  type BrowserDownload,
  type BrowserLoginState,
  type BrowserPage,
  BROWSER_PREFS,
  type BrowserPlace,
  type BrowserPrefs,
  type BrowserProfile,
  type BrowserSearch,
  type BrowserSpaceView,
  type ComputerAsk,
  type ComputerUse,
  type HostSummary,
  type LogSource,
  type Scene,
  type Transfer,
  type SceneSnapshot,
  type Member,
  type MemberInput,
  type MemberPatch,
  type ServerMessage,
  type Team,
  type TeamInput,
  type TeamPatch,
  type TeamsSnapshot,
  type Ticket,
  type TicketInput,
  type TicketPatch,
  type TicketsSnapshot,
  type NoteInput,
  type NotesSnapshot,
  type ReviewNote,
  type Workflow,
  type WorkflowInput,
  type WorkflowRun,
  type WorkflowScope,
  type WorkflowsSnapshot,
  type VideoJob,
  type VideoJobCreate,
  type VideoStatus,
  ticketPrompt,
  DEFAULT_ASSISTANT,
  type AssistantBinding,
  type AssistantBot,
  type AssistantPatch,
  type TreeRepo,
} from '@pitter/protocol'
import { assistantLook, syncAssistantTabs } from './assistant-tab.js'
import { sessionLayout } from './session-layout.js'
import { savedGroups } from './saved-groups.js'
import { createRooms } from './room-tools.js'
import { createGroups, newGroupId } from './group-tools.js'
import { oneGroup, settleGroups, type TabGroups } from '../chrome/tab-groups.js'
import { useSyncExternalStore } from 'react'
import { ApiFailure, type PitterClient } from './client.js'
import { serverText } from '../i18n/index.js'
import { createRemoteFileTools } from './remote-files.js'
import { createConnectionTools, NO_SSH, type SshState } from './connection-tools.js'
import { createTabTools, type EndingTerminal } from './tab-tools.js'
import { connectionIdOf, isOrcaTerminal, isSshHost, isSshTerminal } from './terminal-id.js'
import { tabMarks, type TabMark } from './tab-marks.js'
import { createDrafts, type Draft, unsaved } from './drafts.js'

export type ChatIdentity = TerminalBinding & { agent: string }
class PaneMemory {
  readonly delivery = new TerminalDelivery()
  sentCommands?: { identity: ChatIdentity; items: TerminalCommand[] }
  reading?: {
    identity: ChatIdentity
    source: string | undefined
    top: number
    row?: { id: string; offset: number }
  }
  pending?: Promise<void>
  uncertain?: ChatIdentity
  hold?: { identity: ChatIdentity; id: string; deadline: number; draft: PaneMemory['draft'] }
  draft?: {
    identity: ChatIdentity
    recalled?: string | undefined
    text: string
    files: File[]
    reply: import('../agent/reply.js').ReplyTarget | undefined
  }
  switchView?: { open: boolean; disabled: boolean; identity: ChatIdentity; addQuote(quote: string): void; run(): void }

  private commandSequence = 0
  rememberCommand(target: ChatIdentity, text: string, sentAt: number, after: string | undefined) {
    const { sessionId, incarnation, agent } = target
    const previous = sameTerminal(target, this.sentCommands?.identity) ? (this.sentCommands?.items ?? []) : []
    this.sentCommands = {
      identity: { sessionId, incarnation, agent },
      items: [...previous.slice(-7), { id: 'command:' + ++this.commandSequence, text, sentAt, after }],
    }
  }
  saveReading(value?: PaneMemory['reading']) {
    if (value) this.reading = value
    else delete this.reading
  }
  saveDraft(value?: PaneMemory['draft']) {
    if (value) this.draft = value
    else delete this.draft
  }
  waitForSubmit(target: ChatIdentity, id: string, draft: PaneMemory['draft']) {
    const { sessionId, incarnation, agent } = target
    this.hold = { identity: { sessionId, incarnation, agent }, id, deadline: Date.now() + 20_000, draft }
  }
  finishSubmit(hold: NonNullable<PaneMemory['hold']>, matched: boolean) {
    if (this.hold !== hold) return false
    delete this.hold
    if (!matched) {
      this.delivery.cancel(hold.id)
      this.markUncertain(hold.identity)
    }
    return true
  }
  markUncertain(identity?: ChatIdentity) {
    if (identity) this.uncertain = identity
    else delete this.uncertain
  }
  beginSend() {
    let done!: () => void
    this.pending = new Promise<void>((resolve) => {
      done = resolve
    })
    return () => {
      delete this.pending
      done()
    }
  }
  registerSwitch(action: NonNullable<PaneMemory['switchView']>) {
    this.switchView = action
    return () => {
      if (this.switchView === action) delete this.switchView
    }
  }
}
export type Pane = {
  paneTitle?: string | undefined
  chat?: ChatIdentity | undefined
  worktreeId?: string
  hostId: string
  terminalId: string
  title: string
}
export type TerminalTab = {
  id: string
  kind: 'terminal'
  panes: Pane[]
  sizes: number[]
  layout?: Layout | undefined
  zoomed?: boolean
  /** 폰 화면에서 보는 칸(paneKey). 넓은 화면은 모든 칸을 보인다. */
  shown?: string
}
/** 에이전트 탭. 새 세션은 첫 보내기 전까지 sessionId가 없고, 고른 모델·effort를 들고 있다. */
export type AgentTab = {
  id: string
  kind: 'agent'
  assistant?: boolean
  hostId: string
  worktreeId?: string
  sessionId?: string
  agent: string
  title: string
  model?: string
  effort?: string
  /** 새 채팅에서 고른 권한. 세션이 있으면 기기가 준 값을 쓴다. */
  permissionMode?: PermissionMode
  /** 팀원 탭이면 그 팀원(첫 보내기에 실어 서버가 지시문을 붙이고 세션을 묶는다). */
  memberId?: string
  /** 세션을 만드는 중인 첫 메시지(만들어질 때까지 다시 보내지 못하고, 화면에 말풍선으로 보인다). */
  pendingText?: string
}
/** 비교할 두 쪽: 작업 중이거나 스테이지한 변경, 또는 기준 브랜치와 갈라진 뒤의 커밋. */
export type DiffSource = { staged: boolean } | { base: string; mergeBase: string; head: string; oldPath?: string }
const isFileOf =
  (ref: WorktreeRef) =>
  (t: Tab): t is FileTab =>
    t.kind === 'file' && t.hostId === ref.hostId && t.worktreeId === ref.worktreeId
/** path가 그 경로 자신이거나 그 폴더 아래인지. */
export const isUnder = (path: string, parent: string) => path === parent || path.startsWith(`${parent}/`)
/** 같은 비교 탭인지. 브랜치 비교는 커밋이 늘어도 같은 탭이다. */
const diffKey = (d: DiffSource | undefined) => (!d ? '' : 'staged' in d ? `staged:${d.staged}` : `base:${d.base}`)
/** 파일 탭. diff가 있으면 그 파일의 변경을 보인다. */
export type FileTab = {
  id: string
  kind: 'file'
  checkoutRevision?: number
  hostId: string
  worktreeId: string
  path: string
  preview?: true
  diff?: DiffSource
  /** 이 줄을 보인다. 같은 줄을 다시 골라도 옮겨 가게 고를 때마다 새로 만든다. */
  at?: { line: number; column?: number }
}
/** 시뮬레이터·에뮬레이터 탭. 화면 세션은 칸(DevicePane)이 열고 닫는다. */
export type DeviceTab = {
  id: string
  kind: 'device'
  hostId: string
  /** Pitter 기기 id `<platform>:<orca 기기 id>`. */
  deviceId: string
  title: string
  platform: 'ios' | 'android'
}
/** 내 브라우저 탭. 페이지는 서버가 갖고 탭은 그 목록을 따라간다. */
export type BrowserTab = { id: string; kind: 'browser'; pageId: string; title: string }
/** 에이전트의 브라우저 공간을 보는 탭. 닫아도 공간은 남는다. */
export type SpaceTab = { id: string; kind: 'space'; spaceId: string; title: string }
/** 다른 컴퓨터의 화면을 보는 탭. 연결은 칸(ScreenPane)이 열고 닫는다. */
export type ScreenTab = { id: string; kind: 'screen'; hostId: string; title: string }
/** 최근 로그를 보는 탭. 하나만 열고 그 안에서 출처를 바꾼다. */
export type LogTab = { id: string; kind: 'log'; source: LogSource; title: string }
/** 3D 장면을 보는 탭. name이 없으면 장면 목록이다. fresh: 새 장면이나 새 판을 아직 보지 않았다. */
export type SceneTab = { id: string; kind: 'scene'; name?: string; title: string; fresh?: boolean }
/** 탭으로 여는 작업 화면. */
export type ViewName = 'work' | 'board' | 'calendar' | 'videos' | 'knowledge' | 'mail'
/** 작업 화면 탭. 화면마다 하나다. pick은 영상에서 고를 작업이고, 같은 것을 다시 골라도 가게 고를 때마다 새로 만든다. */
export type ViewTab = { id: string; kind: 'view'; view: ViewName; title: string; pick?: { id: string } }
/** 저장한 서버의 파일을 다루는 탭. 연결마다 하나다. */
export type FilesTab = { id: string; kind: 'files'; connectionId: string; title: string }
/** 저장한 서버의 글 파일을 고치는 탭. */
export type RemoteFileTab = { id: string; kind: 'remote-file'; connectionId: string; path: string; title: string }
/** A tab showing a channel or a direct message (`dm:<member id>`). Shows only the thread when set. */
export type RoomTab = { id: string; kind: 'room'; roomId: string; title: string; thread?: string }
export type Tab = (
  | TerminalTab
  | AgentTab
  | FileTab
  | DeviceTab
  | BrowserTab
  | SpaceTab
  | ScreenTab
  | LogTab
  | SceneTab
  | ViewTab
  | FilesTab
  | RemoteFileTab
  | RoomTab
) &
  TabMark
/** Any tab but a channel. App renders channel tabs itself. */
export type PaneTab = Exclude<Tab, RoomTab>
const sceneTabId = (name: string) => `scene-${name}`
const sceneTab = (s: Scene): SceneTab => ({
  id: sceneTabId(s.name),
  kind: 'scene',
  name: s.name,
  title: s.versions.at(-1)!.title,
})
/** 에이전트 칸이 보는 대화(항목은 순서대로, itemId마다 가장 큰 revision). */
export type AgentView = {
  promptSuggestion?: PromptSuggestion
  startedAt?: number
  history?: { state: 'ready' | 'loading' | 'failed'; load(): void }
  items: AgentItem[]
  working: boolean
  contextPercent?: number
  queue?: AgentQueue
}
export type AgentSink = { update(view: AgentView): void; ended(reason: string): void }
export type { AnswerOutcome }
/** 대기 중인 메시지를 다룬 결과. gone: 이미 전달됐거나 없다. changed: 그 사이 다른 곳에서 고쳤다. */
export type QueueOutcome = 'done' | 'unknown' | 'gone' | 'changed' | 'failed'
export type AgentSession = { setSuggestions(enabled: boolean): void; dispose(): void }
export type AgentOptions = {
  models: AgentModel[]
  current: { model?: string; effort?: string; permissionMode?: string }
  permissionModes: PermissionMode[]
}
/** error는 실패, warn은 곧 막힐 일, info는 알려 주기만 하는 말이다. */
export type NoticeTone = 'info' | 'warn' | 'error'
export type Notice = {
  id: string
  message: string
  orcaMethod?: string
  daemonFailure?: DaemonFailure
  tone?: NoticeTone
}
/** What a notice shows from an error the server sent. */
const noticeOf = (e: Pick<ApiError, 'message' | 'orcaMethod' | 'daemonFailure'>): Notice => {
  const daemonFailure = daemonFailureIn(e)
  return {
    id: newId('n'),
    message: serverText(e.message),
    ...(e.orcaMethod ? { orcaMethod: e.orcaMethod } : {}),
    ...(daemonFailure ? { daemonFailure } : {}),
  }
}
export type WorktreeRef = { hostId: string; worktreeId: string }
/** 터미널 화면(xterm)이 받는 쪽. */
export type PaneSink = {
  reset(): void
  write(data: string): void
  ended(reason: string): void
  /** 스냅샷의 실제 터미널 크기와, 단말 질의에 서버 쪽이 답하는 터미널인지(그리기 전에 부른다). */
  snapshot?(info: { cwd?: string; answered: boolean; cols: number; rows: number }): void
}
/** 폰 크기로 맞춘 터미널(데스크톱 화면에 띠로 보인다). */
export type PaneFit = { mode: 'phone'; cols?: number; rows?: number; restoreAt?: number }
export type PaneSession = { input(data: string): void; resize(cols: number, rows: number): void; dispose(): void }

/** 폰 화면에서 보일 칸. 고른 적이 없거나 그 칸이 닫혔으면 마지막 칸. */
export const shownPane = (tab: TerminalTab): Pane | undefined =>
  tab.panes.find((p) => paneKey(p) === tab.shown) ?? tab.panes.at(-1)

export type PitterState = {
  disconnected: boolean
  assistant?: TeamsSnapshot['assistant']
  assistantBot: AssistantBot
  /** 새 대화로 시작하기 전의 비서 대화들. */
  assistantPast: AssistantBinding[]
  hosts: HostSummary[]
  trees: Record<string, TreeRepo[]>
  tabs: Tab[]
  /** 보고 있는 탭. 화면을 나눴으면 초점이 있는 그룹의 탭이다. */
  activeTabId?: string
  /** 탭을 보이라고 한 횟수. 이미 고른 탭을 다시 열어도 늘어, 탭을 덮은 화면이 걷힌다. */
  shows: number
  /** 가운데 화면을 나눈 탭 그룹. */
  groups: TabGroups
  selectedWorktree?: WorktreeRef | undefined
  notices: Notice[]
  /** 내 브라우저 페이지(browser.changed). 데스크톱 앱이 아니면 비어 있다. */
  browserPages: Record<string, BrowserPage>
  /** 내 탭에서 받은 파일. 먼저 받은 것이 앞이다. */
  browserDownloads: BrowserDownload[]
  browserSearch: BrowserSearch
  browserPrefs: BrowserPrefs
  /** 기본 프로필을 뺀 나머지. */
  browserProfiles: BrowserProfile[]
  /** 에이전트의 브라우저 공간(browser.changed). */
  browserSpaces: BrowserSpaceView[]
  /** 저장한 내 로그인을 아직 쓸 수 없는 이유. */
  browserLogin?: BrowserLoginState | undefined
  /** 앱 조작 카드와 허용(computer.changed). */
  computerAsks: ComputerAsk[]
  computerUses: ComputerUse[]
  /** 기기마다 orca 에이전트 세션 목록(agents.changed). 앱 조작 카드가 있는 채팅은 나를 기다리는 상태다. */
  agents: Record<string, TimedAgent[]>
  /** 기기마다 쓸 수 있는 에이전트 id. */
  agentsAvailable: Record<string, string[]>
  /** 폰 크기로 맞춘 터미널(paneKey → 상태). 데스크톱 크기로 돌아오면 지운다. */
  fits: Record<string, PaneFit>
  /** 출력이 빠진 터미널. 사용자가 알림을 닫으면 탭을 닫을 때까지 'dismissed'로 둔다. */
  gaps: Record<string, 'shown' | 'dismissed'>
  /** 팀·팀원(Pitter 고유 상태, teams.changed). */
  teams: Team[]
  members: Member[]
  /** 티켓(Pitter 고유 상태, tickets.changed). */
  tickets: Ticket[]
  /** 비교 화면의 줄 메모(notes.changed). */
  notes: ReviewNote[]
  /** 워크플로우와 실행 기록(workflows.changed). */
  workflows: Workflow[]
  runs: WorkflowRun[]
  /** 3D 장면(scenes.changed). 폰에는 아직 오지 않는다. */
  scenes: Scene[]
  /** 이 앱에 장면 키트가 있다. */
  scenesReady: boolean
  /** 영상 작업과 준비물(video.changed). 준비물은 처음 읽기 전에는 없다. */
  videoJobs: VideoJob[]
  videoStatus: VideoStatus | null
  /** Goes up when mail changed (mail.changed) or may have while disconnected. The mail screen then reads again. */
  mailNews: number
  /** 고치는 중인 파일(탭 id → 글). */
  drafts: Record<string, Draft>
  /** 저장하지 않은 글이 있는 탭을 닫거나 편집을 끝내려 해 묻는 중이다. */
  leaving?: { tabId: string; next: 'close' | 'read' } | undefined
  /** 보지 않는 사이 벨이 울린 탭. */
  bells: Record<string, true>
  /** 도는 프로그램이 있어 끝낼지 묻는 터미널. */
  ending?: EndingTerminal | undefined
  /** 고정해서 닫을지 묻는 탭. end가 있으면 그 터미널까지 끝낸다. */
  closingPinned?: { tabId: string; end?: Pane } | undefined
  /** 저장한 서버와 열린 SSH 터미널(connections.changed). */
  ssh: SshState
  /** 서버와 주고받는 파일(transfers.changed). 파일 탭을 열기 전에는 읽지 않는다. */
  transfers: Transfer[]
  /** 열린 워크플로우 편집기. */
  editor: { workflowId: string } | null
}

export const browserTabId = (pageId: string) => `browser-${pageId}`
const pageTitle = (p: BrowserPage) => p.title || (URL.parse(p.url)?.host ?? '')
const browserTab = (p: BrowserPage): BrowserTab => ({
  id: browserTabId(p.id),
  kind: 'browser',
  pageId: p.id,
  title: pageTitle(p),
})

let seq = 0
const newId = (p: string) => `${p}-${++seq}`

/** 화면 상태. 서버 메시지로 기기·트리를 갱신하고, 탭은 화면이 갖는다(설계 6.1: 표현 상태만). */
/** 구독이 닫혔을 때 다시 붙기 전에 기다리는 시간(ms). */
const REATTACH_DELAYS = [1000, 2000, 5000, 10000, 30000]

/** 새 브라우저 탭을 여는 자리. 고른 워크트리와 그 프로젝트다. */
export function placeOf({
  selectedWorktree: at,
  trees,
}: Pick<PitterState, 'selectedWorktree' | 'trees'>): BrowserPlace {
  const repo = at && trees[at.hostId]?.find((r) => r.worktrees.some((w) => w.id === at.worktreeId))
  if (!at) return {}
  if (!repo) return { host: at.hostId }
  const worktree = repo.worktrees.find((w) => w.id === at.worktreeId)!
  const name = worktree.displayName || worktree.branch
  return {
    host: at.hostId,
    project: { id: `${at.hostId}/${repo.id}`, name: repo.name },
    worktree: { id: `${at.hostId}/${worktree.id}`, name: `${repo.name} · ${name}`.slice(0, 300) },
  }
}

export function createPitterStore(client: PitterClient, storage?: Storage) {
  const layout = storage ? sessionLayout(storage, () => newId('tab')) : undefined
  const marks = tabMarks(storage)
  const places = savedGroups(storage)
  const alertSubs = new Set<(a: Alert) => void>()
  let state: PitterState = {
    disconnected: false,
    hosts: [],
    trees: {},
    tabs: [],
    notices: [],
    browserPages: {},
    browserDownloads: [],
    browserSearch: 'google',
    browserPrefs: BROWSER_PREFS,
    browserProfiles: [],
    browserSpaces: [],
    computerAsks: [],
    computerUses: [],
    agents: {},
    agentsAvailable: {},
    fits: {},
    gaps: {},
    bells: {},
    groups: oneGroup(),
    shows: 0,
    drafts: {},
    teams: [],
    members: [],
    assistantBot: DEFAULT_ASSISTANT,
    assistantPast: [],
    tickets: [],
    notes: [],
    workflows: [],
    runs: [],
    scenes: [],
    scenesReady: false,
    videoJobs: [],
    videoStatus: null,
    mailNews: 0,
    ssh: NO_SSH,
    transfers: [],
    editor: null,
  }
  // 초안은 탭 정보와 함께 저장하지 않는다. 작성창이 마운트되면 한 번만 가져간다.
  const agentQuotes = new Map<string, { tab: AgentTab; quote: string }>()
  // 창 크기나 폰의 선택 칸이 바뀌어 화면을 다시 그려도 초안은 탭이 닫힐 때까지 메모리에만 둔다.
  const paneMemory = new Map<string, PaneMemory>()
  const listeners = new Set<() => void>()
  const settle = (before: PitterState) => {
    const { groups, active } = settleGroups(
      state.groups,
      state.tabs.map((t) => t.id),
      { ids: before.tabs.map((t) => t.id), active: before.activeTabId },
      state.activeTabId,
      places.waiting(state),
    )
    const { activeTabId: _, ...rest } = state
    state = { ...rest, groups, ...(active ? { activeTabId: active } : {}) }
    places.arrived(state)
    places.save(state)
  }
  const set = (patch: Partial<PitterState>) => {
    const before = state
    state = { ...state, ...patch }
    if (layout && (patch.trees || patch.agents || patch.hosts || patch.assistant || patch.ssh))
      state = { ...state, ...layout.restore(state) }
    if (before.tabs !== state.tabs) state = { ...state, tabs: marks.settle(before.tabs, state) }
    if (before.tabs !== state.tabs || before.activeTabId !== state.activeTabId || before.groups !== state.groups)
      settle(before)
    if (before.tabs !== state.tabs || before.browserPages !== state.browserPages) marks.save(state)
    if (
      before.tabs !== state.tabs ||
      before.selectedWorktree !== state.selectedWorktree ||
      before.activeTabId !== state.activeTabId
    )
      layout?.save(state)
    if (before.tabs !== state.tabs && agentQuotes.size) {
      for (const [id, { tab }] of agentQuotes) {
        const next = state.tabs.find((t) => t.id === id)
        if (
          next?.kind !== 'agent' ||
          next.hostId !== tab.hostId ||
          next.worktreeId !== tab.worktreeId ||
          next.sessionId !== tab.sessionId ||
          next.agent !== tab.agent
        )
          agentQuotes.delete(id)
      }
    }
    if (before.tabs !== state.tabs && paneMemory.size) {
      const kept = new Set(state.tabs.flatMap((t) => (t.kind === 'terminal' ? t.panes.map(paneKey) : [])))
      for (const key of paneMemory.keys()) if (!kept.has(key)) paneMemory.delete(key)
    }
    // 이미 고른 탭도 patch에 적으면 다시 보이라는 뜻이다. 그대로 두는 갱신은 적지 않는다.
    if (patch.activeTabId !== undefined || before.activeTabId !== state.activeTabId)
      state = { ...state, shows: state.shows + 1 }
    if (before.activeTabId !== state.activeTabId) {
      tabTools.visited(state.activeTabId)
      tabTools.hush(state.activeTabId)
    }
    for (const l of listeners) l()
  }
  /** 고른 탭이 바뀔 때만 적는다. */
  const moved = (activeTabId: string | undefined) =>
    activeTabId === state.activeTabId ? {} : ({ activeTabId } as Pick<PitterState, 'activeTabId'>)
  const terminalListeners = new Set<(m: ServerMessage) => void>()
  const pendingOpens = new Map<string, { resolve(id: string): void; reject(e: Error): void }>()
  // 서버가 밀어 준 기기 목록이 처음 읽은 목록보다 새것이다.
  let hostsPushed = false
  let teamsPushed = false
  let ticketsPushed = false
  let workflowsPushed = false
  let scenesPushed = false
  /** 새 장면과 새 판은 보던 탭을 바꾸지 않고 뒤에 연다. */
  const syncScenes = (snap: SceneSnapshot) => {
    const before = new Map(state.scenes.map((s) => [s.name, s.versions.at(-1)!.n]))
    const changed = scenesPushed ? snap.scenes.filter((s) => (before.get(s.name) ?? 0) < s.versions.at(-1)!.n) : []
    scenesPushed = true
    const names = new Set(snap.scenes.map((s) => s.name))
    let tabs = state.tabs.filter((t) => t.kind !== 'scene' || t.name === undefined || names.has(t.name))
    for (const s of changed) {
      const tab: SceneTab = { ...sceneTab(s), fresh: state.activeTabId !== sceneTabId(s.name) }
      tabs = tabs.some((t) => t.id === tab.id)
        ? tabs.map((t) => (t.id === tab.id ? { ...t, ...tab } : t))
        : [...tabs, tab]
    }
    const lost = state.activeTabId !== undefined && !tabs.some((t) => t.id === state.activeTabId)
    set({
      scenes: snap.scenes,
      scenesReady: snap.available,
      ...(changed.length || tabs.length !== state.tabs.length ? { tabs } : {}),
      ...(lost && state.tabs.some((t) => t.id === state.activeTabId) ? { activeTabId: tabs.at(-1)?.id } : {}),
    })
  }
  let videoPushed = false
  const putVideo = (job: VideoJob) =>
    set({
      videoJobs: state.videoJobs.some((j) => j.id === job.id)
        ? state.videoJobs.map((j) => (j.id === job.id ? job : j))
        : [...state.videoJobs, job],
    })
  /** 워크플로우 바꾸기: 돌아온 스냅샷을 건다. 실패는 알리고 다시 던진다. */
  const flowsCall = async (p: Promise<WorkflowsSnapshot>): Promise<WorkflowsSnapshot> => {
    try {
      const snap = await p
      set({ workflows: snap.workflows, runs: snap.runs })
      return snap
    } catch (e) {
      notify(e)
      throw e
    }
  }
  /** 티켓 바꾸기: 팀과 같이 돌아온 스냅샷을 건다. */
  const notesCall = (p: Promise<NotesSnapshot>): Promise<boolean> =>
    p.then(
      ({ notes }) => {
        set({ notes })
        return true
      },
      (e: unknown) => {
        notify(e)
        return false
      },
    )
  const ticketsCall = async (p: Promise<TicketsSnapshot>): Promise<void> => {
    try {
      set({ tickets: (await p).tickets })
    } catch (e) {
      notify(e)
      throw e
    }
  }
  /** 팀·팀원 바꾸기: 돌아온 스냅샷을 바로 건다. 실패는 알리고 다시 던진다(대화상자가 닫히지 않게). */
  const teamsCall = async (p: Promise<TeamsSnapshot>): Promise<void> => {
    try {
      setTeams(await p)
    } catch (e) {
      notify(e)
      throw e
    }
  }
  // 화면에 붙어 있는 터미널 칸. 탭을 닫으면 여기서 detach를 보낸다.
  const sessions = new Map<string, PaneSession>()
  const agentSessions = new Map<string, AgentSession>()
  // reqId로 답을 기다리는 에이전트 요청(만들기·옵션·터미널로 보기).
  const pendingAgent = new Map<string, { resolve(m: ServerMessage): void; reject(e: Error): void }>()
  const request = (reqId: string) =>
    new Promise<ServerMessage>((resolve, reject) => pendingAgent.set(reqId, { resolve, reject }))
  // 서버 WebSocket이 다시 열리면 이전 연결로 보낸 요청의 답은 오지 않는다.
  const failRequests = () => {
    for (const p of pendingOpens.values())
      p.reject(new Error('터미널 생성 결과를 확인하지 못했습니다. 목록을 확인하세요.'))
    pendingOpens.clear()
    const waiting = [...pendingAgent.values()]
    pendingAgent.clear()
    for (const p of waiting)
      p.reject(new Error('Pitter 서버 연결이 끊겨 요청의 답을 받지 못했다. 세션 목록을 확인하세요.'))
  }
  function unknownSessions(list: AgentSummary[]) {
    return list.map((s) => ({ ...s, status: 'unknown' as const }))
  }
  client.onDisconnect?.(() => {
    if (state.disconnected) return
    failRequests()
    for (const [id, list] of sessionsOf) sessionsOf.set(id, unknownSessions(list))
    set({
      disconnected: true,
      agents: Object.fromEntries(Object.entries(state.agents).map(([h, list]) => [h, unknownSessions(list)])),
    })
  })
  client.onReconnect(() => {
    set({ mailNews: state.mailNews + 1 })
    failRequests()
    set({ disconnected: false })
    void ssh.loadConnections()
    for (const h of state.hosts) if (h.state === 'connected' || h.daemon?.state === 'connected') void refreshTree(h.id)
  })

  const notify = (e: unknown, tone: NoticeTone = 'error') => {
    const n: Notice =
      e instanceof ApiFailure
        ? noticeOf(e.error)
        : { id: newId('n'), message: serverText(e instanceof Error ? e.message : String(e)) }
    set({ notices: [...state.notices, { ...n, tone }] })
  }

  const treeRequests = new Map<string, number>()
  const refreshTree = async (hostId: string) => {
    // SSH 터미널은 기기가 아니라 저장한 서버에 있다.
    if (isSshHost(hostId)) return
    // 화면 전용 데몬은 워크트리나 터미널을 제공하지 않는다.
    const host = state.hosts.find((h) => h.id === hostId)
    if (host?.daemon?.terminals === false && host.state !== 'connected') return
    const generation = (treeRequests.get(hostId) ?? 0) + 1
    treeRequests.set(hostId, generation)
    try {
      const tree = await client.tree(hostId)
      if (treeRequests.get(hostId) !== generation || state.disconnected) return
      set({ trees: { ...state.trees, [hostId]: tree }, tabs: syncTitles(state.tabs, hostId, tree) })
    } catch (e) {
      notify(e)
    }
  }

  // 닫기를 보낸 페이지. 그 전에 떠난 목록이 늦게 와도 탭을 되살리지 않는다.
  const closedPages = new Set<string>()
  /** 확장 프로그램이 앞으로 가져오라고 한 탭. 목록보다 먼저 올 수 있어, 생기면 그때 보인다. */
  let wanted: string | undefined
  window.pitter?.extensions?.onNews((n) => {
    if (n.kind !== 'show') return
    if (state.browserPages[n.pageId]) set({ activeTabId: browserTabId(n.pageId) })
    else wanted = n.pageId
  })
  const syncBrowser = (all: BrowserPage[], spaces = state.browserSpaces) => {
    for (const id of closedPages) if (!all.some((p) => p.id === id)) closedPages.delete(id)
    const pages = all.filter((p) => !closedPages.has(p.id))
    const byId = Object.fromEntries(pages.map((p) => [p.id, p]))
    const kept = state.tabs.flatMap((t): Tab[] => {
      // 공간 탭은 스스로 열리지 않고, 공간이 끝나면 닫힌다.
      if (t.kind === 'space') return spaces.some((s) => s.id === t.spaceId) ? [t] : []
      if (t.kind !== 'browser') return [t]
      const p = byId[t.pageId]
      return p ? [{ ...t, title: pageTitle(p) }] : []
    })
    const fresh = pages.filter((p) => !kept.some((t) => t.kind === 'browser' && t.pageId === p.id))
    const tabs: Tab[] = [...kept, ...fresh.map(browserTab)]
    const active = state.tabs.find((t) => t.id === state.activeTabId)
    const activePage = active?.kind === 'browser' ? active.pageId : undefined
    // 보던 탭이 연 새 창(로그인 팝업 등)은 앞으로 온다. ⌘클릭으로 뒤에서 연 것은 그대로 둔다.
    const popup = fresh.findLast((p) => p.openerId && p.openerId === activePage && !p.background)
    const opener = activePage ? state.browserPages[activePage]?.openerId : undefined
    const called = wanted !== undefined && byId[wanted] ? wanted : popup?.id
    if (called === wanted) wanted = undefined
    const activeTabId = called
      ? browserTabId(called)
      : tabs.some((t) => t.id === state.activeTabId)
        ? state.activeTabId
        : opener && byId[opener]
          ? browserTabId(opener)
          : tabs.at(-1)?.id
    set({ browserPages: byId, browserSpaces: spaces, tabs, ...moved(activeTabId) })
  }

  /** 앱 조작 요청을 표시하기 전 상태와 Claude의 마지막 작업 완료 시각. */
  const sessionsOf = new Map<string, TimedAgent[]>()
  /** 앱 조작 카드가 있는 채팅을 나를 기다리는 상태로 바꾼다. 바뀐 것이 없으면 앞의 목록을 그대로 쓴다. */
  const marked = (hostId: string, asks: ComputerAsk[]): TimedAgent[] => {
    const list = sessionsOf.get(hostId) ?? []
    const asking = new Set(asks.flatMap((a) => (a.session.hostId === hostId ? [a.session.sessionId] : [])))
    if (!list.some((s) => asking.has(s.sessionId) && s.status !== 'attention')) return list
    return list.map((s) => (asking.has(s.sessionId) ? { ...s, status: 'attention' } : s))
  }

  // 메인 세션은 목록이 늦게 도착해도 팀 스냅샷의 바인딩으로 복구한다.
  const setTeams = (snap: TeamsSnapshot) => {
    const { teams, members, assistant, assistantBot = DEFAULT_ASSISTANT, assistantPast = [] } = snap
    const tabs = syncAssistantTabs(state.tabs, { assistant, assistantBot, agents: state.agents })
    set({ teams, members, assistant, assistantBot, assistantPast, tabs })
    api.syncRooms()
  }
  const onMessage = (m: ServerMessage) => {
    switch (m.type) {
      case 'browser.changed':
        // 없으면 쓸 수 있다는 뜻이므로 앞의 값을 잇지 않는다.
        if (window.pitter?.browser)
          set({
            browserLogin: m.login,
            browserDownloads: m.downloads ?? [],
            browserSearch: m.search ?? 'google',
            browserPrefs: m.prefs ?? BROWSER_PREFS,
            browserProfiles: m.profiles ?? [],
          })
        // 내 탭은 페이지를 보여 줄 수 있는 데스크톱 앱에서만 만든다. 공간은 어디서나 본다.
        syncBrowser(window.pitter?.browser ? m.pages : [], m.spaces)
        break
      case 'notes.changed':
        set({ notes: m.notes })
        break
      case 'tickets.changed':
        ticketsPushed = true
        set({ tickets: m.tickets })
        break
      case 'workflows.changed':
        workflowsPushed = true
        set({ workflows: m.workflows, runs: m.runs })
        break
      case 'video.changed':
        videoPushed = true
        set({ videoJobs: m.jobs, videoStatus: m.status })
        break
      case 'mail.changed':
        set({ mailNews: state.mailNews + 1 })
        break
      case 'scenes.changed':
        syncScenes(m)
        break
      case 'connections.changed':
        void ssh.loadConnections()
        break
      case 'transfers.changed':
        remoteFiles.transfersChanged()
        break
      case 'alert':
        for (const cb of Array.from(alertSubs)) cb(m.alert)
        break
      case 'workflow.notice':
        notify(m.text, 'info')
        break
      case 'teams.changed':
        teamsPushed = true
        setTeams(m)
        return
      case 'hosts.changed': {
        hostsPushed = true
        const before = new Map(state.hosts.map((h) => [h.id, h]))
        const agents = { ...state.agents }
        const agentsAvailable = { ...state.agentsAvailable }
        for (const id of Object.keys(agents)) {
          const host = m.hosts.find((h) => h.id === id)
          if (!host) {
            sessionsOf.delete(id)
            delete agents[id]
            delete agentsAvailable[id]
          } else if (host.state !== 'connected') {
            agents[id] = unknownSessions(agents[id] ?? [])
            sessionsOf.set(id, agents[id]!)
            agentsAvailable[id] = []
          }
        }
        set({ hosts: m.hosts, agents, agentsAvailable })
        for (const h of m.hosts) {
          const old = before.get(h.id)
          const orcaUp = h.state === 'connected' && old?.state !== 'connected'
          const daemonUp = h.daemon?.state === 'connected' && old?.daemon?.state !== 'connected'
          if (orcaUp || daemonUp) void refreshTree(h.id)
        }
        break
      }
      case 'tree.changed':
        void refreshTree(m.hostId)
        break
      case 'terminal.opened':
        pendingOpens.get(m.reqId)?.resolve(m.terminalId)
        pendingOpens.delete(m.reqId)
        break
      case 'computer.changed':
        set({
          computerAsks: m.asks,
          computerUses: m.uses,
          agents: Object.fromEntries(Object.keys(state.agents).map((id) => [id, marked(id, m.asks)])),
        })
        break
      case 'agents.changed': {
        const offline = state.hosts.some((h) => h.id === m.hostId && h.state !== 'connected')
        // orca가 끊겨도 데몬에서 받은 터미널은 계속 갱신한다.
        const sessions = offline
          ? [
              ...(sessionsOf.get(m.hostId) ?? []).filter((s) => !s.terminalId),
              ...m.sessions.filter((s) => s.terminalId),
            ]
          : m.sessions
        sessionsOf.set(m.hostId, trackPromptIdle(sessionsOf.get(m.hostId) ?? [], sessions, Date.now()))
        const agents = { ...state.agents, [m.hostId]: marked(m.hostId, state.computerAsks) }
        const titled = syncAgentTitles(state.tabs, m.hostId, sessions)
        set({
          agents,
          agentsAvailable: { ...state.agentsAvailable, [m.hostId]: m.available },
          // 대화가 있는 비서 탭은 그 세션의 에이전트를 따른다.
          tabs: state.assistant?.hostId === m.hostId ? syncAssistantTabs(titled, { ...state, agents }) : titled,
        })
        break
      }
      case 'terminal.fit': {
        const key = paneKey(m)
        const fits = { ...state.fits }
        if (m.mode === 'phone')
          fits[key] = {
            mode: 'phone',
            ...(m.cols !== undefined ? { cols: m.cols } : {}),
            ...(m.rows !== undefined ? { rows: m.rows } : {}),
            ...(m.restoreAt !== undefined ? { restoreAt: m.restoreAt } : {}),
          }
        else delete fits[key]
        set({ fits })
        break
      }
      case 'agent.toolResult':
      case 'agent.skillsResult':
      case 'agent.commandsResult':
      case 'agent.olderPage':
      case 'terminal.quickResult':
      case 'terminal.bufferDone':
      case 'terminal.paneTitle':
      case 'terminal.conversation':
      case 'agent.created':
      case 'agent.optionsResult':
      case 'agent.terminalLaunched':
      case 'agent.terminalOpened':
      case 'agent.done':
        pendingAgent.get(m.reqId)?.resolve(m)
        pendingAgent.delete(m.reqId)
        break
      case 'error':
        if (m.reqId) {
          pendingOpens.get(m.reqId)?.reject(new ApiFailure(m as ApiError))
          pendingOpens.delete(m.reqId)
          const asked = pendingAgent.get(m.reqId)
          pendingAgent.delete(m.reqId)
          // 기다리는 쪽이 알린다. 여기서도 알리면 같은 글이 두 번 뜬다.
          if (asked) {
            asked.reject(new ApiFailure(m as ApiError))
            break
          }
        }
        set({ notices: [...state.notices, noticeOf(m)] })
        break
      default:
        break
    }
    if (
      m.type === 'error' ||
      m.type.startsWith('terminal.') ||
      m.type.startsWith('agent.') ||
      m.type === 'hosts.changed'
    )
      for (const l of terminalListeners) l(m)
  }

  const findTab = (hostId: string, terminalId: string) =>
    state.tabs.find(
      (t) => t.kind === 'terminal' && t.panes.some((p) => p.hostId === hostId && p.terminalId === terminalId),
    )
  const agentTab = (tabId: string) => {
    const tab = state.tabs.find((t) => t.id === tabId)
    return tab?.kind === 'agent' ? tab : undefined
  }
  const patchTab = (tabId: string, patch: Partial<AgentTab>) =>
    set({ tabs: state.tabs.map((t) => (t.id === tabId && t.kind === 'agent' ? { ...t, ...patch } : t)) })
  const permanent = (tab: FileTab): FileTab => {
    const { preview: _, ...kept } = tab
    return kept
  }
  const keepFile = (id: string) => {
    if (state.tabs.some((t) => t.id === id && t.kind === 'file' && t.preview))
      set({ tabs: state.tabs.map((t) => (t.id === id && t.kind === 'file' ? permanent(t) : t)) })
  }
  const openTab = (tab: Tab) => {
    layout?.focusChanged()
    set({ tabs: [...state.tabs, tab], activeTabId: tab.id })
  }

  /** 파일(또는 그 diff)을 가운데 탭으로 연다. 같은 파일·같은 보기 탭이 있으면 그 탭을 앞으로. */
  const openFile = (
    ref: WorktreeRef,
    path: string,
    diff?: DiffSource,
    line?: number,
    preview = false,
    column?: number,
  ): string => {
    const at = line === undefined ? {} : { at: { line, ...(column ? { column } : {}) } }
    const same = state.tabs.find(
      (t): t is FileTab => isFileOf(ref)(t) && t.path === path && diffKey(t.diff) === diffKey(diff),
    )
    if (same) {
      const now = { ...(preview ? same : permanent(same)), ...(diff ? { diff } : {}), ...at }
      set({ tabs: state.tabs.map((t) => (t.id === same.id ? now : t)), activeTabId: same.id })
      return same.id
    }
    const id = newId('file')
    const tab: FileTab = { id, kind: 'file', ...ref, path, ...(diff ? { diff } : {}), ...at }
    if (preview && !diff) {
      tab.preview = true
      const previous = state.tabs.find((t) => isFileOf(ref)(t) && t.preview && !state.drafts[t.id])
      if (previous) {
        layout?.focusChanged()
        set({ tabs: state.tabs.map((t) => (t === previous ? tab : t)), activeTabId: id })
        return id
      }
    }
    openTab(tab)
    return id
  }
  const readOptions = async (tab: Pick<AgentTab, 'hostId' | 'agent' | 'sessionId' | 'worktreeId'>) => {
    const reqId = newId('req')
    if (state.disconnected) throw new Error('서버에 다시 연결하고 있습니다.')
    const answer = request(reqId)
    client.send({
      v: 1,
      type: 'agent.options',
      reqId,
      hostId: tab.hostId,
      ...(tab.sessionId
        ? { sessionId: tab.sessionId, agent: tab.agent }
        : { agent: tab.agent, ...(tab.worktreeId ? { worktreeId: tab.worktreeId } : {}) }),
    })
    const m = await answer
    if (m.type !== 'agent.optionsResult') throw new Error('모델 목록을 확인할 수 없습니다.')
    return m
  }
  const ssh = createConnectionTools({
    client: client.connections,
    files: client.remoteFiles,
    get: () => state,
    set,
    notify,
    attach: (hostId, terminalId, title) => api.attachTerminal(hostId, terminalId, title),
  })
  const remoteFiles = createRemoteFileTools({
    client: client.remoteFiles,
    openFiles: ssh.openFiles,
    setTransfers: (transfers) => set({ transfers }),
    notify,
  })
  /** 이 칸과 같은 곳에 새 터미널을 만든다. 만들 곳이 없거나 사용자가 그만두면 undefined. */
  const createLike = async (pane: Pane): Promise<{ terminalId: string; worktreeId?: string } | undefined> => {
    if (isSshHost(pane.hostId)) return ssh.openShell(connectionIdOf(pane.hostId))
    const worktreeId = worktreeOf(state, pane.hostId, pane.terminalId)?.worktreeId ?? pane.worktreeId
    if (!worktreeId) return undefined
    const terminalId = await api.createTerminal({ hostId: pane.hostId, worktreeId }, api.cwdOf(pane))
    return { terminalId, worktreeId }
  }

  const tabTools = createTabTools({
    client,
    get: () => state,
    set,
    refreshTree,
    worktreeOf: (hostId, terminalId) => worktreeOf(state, hostId, terminalId),
    createTerminal: (ref, cwd) => api.createTerminal(ref, cwd),
    openShell: ssh.openShell,
    closeTerminal: (pane) => api.closeTerminal(pane),
    openFile: (t) => void api.openFile(t, t.path, t.diff, t.at?.line),
    openBrowser: (url) => api.openBrowser(url),
    leaveTab: (id) => api.leaveTab(id),
    hasRoom: (id) => api.hasRoom(id),
  })

  const api = {
    workspaceModels: async (ref: WorktreeRef, agent: string) => (await readOptions({ ...ref, agent })).models,

    get: () => state,
    subscribe: (l: () => void) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    client,
    /** 터미널 화면이 서버 메시지를 받는다. */
    onTerminalMessage: (l: (m: ServerMessage) => void) => {
      terminalListeners.add(l)
      return () => terminalListeners.delete(l)
    },
    /** Tabs left open last time have not all come back yet. */
    restoring: () => layout?.restoring() ?? false,
    start: () => {
      // Channel tabs come back at once, without waiting for a device.
      if (layout?.restoring()) set({ hosts: state.hosts })
      const off = client.onMessage(onMessage)
      void client
        .listHosts()
        .then((hosts) => {
          if (hostsPushed) return
          set({ hosts })
          for (const h of hosts) if (h.state === 'connected' || h.daemon?.state === 'connected') void refreshTree(h.id)
        })
        .catch(notify)
      void client.teams
        .list()
        .then((snap) => {
          if (!teamsPushed) setTeams(snap)
        })
        .catch(notify)
      void client.tickets
        .list()
        .then((snap) => {
          if (!ticketsPushed) set({ tickets: snap.tickets })
        })
        .catch(notify)
      void client.workflows
        .list()
        .then((snap) => {
          if (!workflowsPushed) set({ workflows: snap.workflows, runs: snap.runs })
        })
        .catch(notify)
      void client.video
        .snapshot()
        .then((snap) => {
          if (!videoPushed) set({ videoJobs: snap.jobs, videoStatus: snap.status })
        })
        // 옛 서버에는 영상 API가 없다. 화면이 준비물 없음으로 보인다.
        .catch(() => {})
      void ssh.loadConnections()
      return off
    },
    refreshTree,
    selectWorktree: (ref: WorktreeRef) => {
      layout?.selectionChanged()
      set({ selectedWorktree: ref })
    },
    /** 지울 워크트리에 딸린 탭. 지운 뒤에는 목록에서 터미널을 찾을 수 없어 먼저 모은다. */
    worktreeTabs: (ref: WorktreeRef): string[] =>
      state.tabs
        .filter((t) =>
          t.kind === 'terminal'
            ? t.panes.every(
                (p) =>
                  p.hostId === ref.hostId && worktreeOf(state, p.hostId, p.terminalId)?.worktreeId === ref.worktreeId,
              )
            : (t.kind === 'agent' || t.kind === 'file') && t.hostId === ref.hostId && t.worktreeId === ref.worktreeId,
        )
        .map((t) => t.id),
    hasWorktree: (ref: WorktreeRef): boolean =>
      (state.trees[ref.hostId] ?? []).some((r) => r.worktrees.some((w) => w.id === ref.worktreeId)),
    /**
     * 지우는 동안 고른 대상에서 뺀다. Git·파일 패널이 사라지는 폴더를 읽고 오류를 띄우지 않게 한다.
     * 돌려준 함수는 지우지 못했을 때 되돌린다.
     */
    unselectWorktree: (ref: WorktreeRef): (() => void) => {
      const { selectedWorktree: s } = state
      if (s?.hostId !== ref.hostId || s.worktreeId !== ref.worktreeId) return () => undefined
      layout?.selectionChanged()
      set({ selectedWorktree: undefined })
      // 그 사이 사용자가 다른 것을 골랐으면 그대로 둔다.
      return () => !state.selectedWorktree && set({ selectedWorktree: s })
    },
    dropPane: (tab: TerminalTab, id: string, drop: TabDrop, commit: boolean): boolean => {
      const pane = tab.panes.find((p) => p.terminalId === id)
      if (
        !pane ||
        state.activeTabId !== tab.id ||
        state.disconnected ||
        paneMemory.get(paneKey(pane))?.switchView?.disabled
      )
        return false
      const change = transferPane(
        state.tabs,
        tab,
        pane,
        drop,
        (p) => worktreeOf(state, p.hostId, p.terminalId)?.worktreeId ?? p.worktreeId,
        () => (commit ? newId('tab') : ''),
      )
      if (!change) return false
      if (commit) {
        layout?.focusChanged()
        // 다른 그룹의 탭 줄에 놓으면 새 탭이 그 그룹에 열린다.
        const group = state.groups.of[drop.id]
        set(change)
        if (group) api.joinTab(change.activeTabId, group)
      }
      return true
    },
    moveTab: (id: string, target: string, after: boolean) => {
      const tab = state.tabs.find((item) => item.id === id)
      if (!tab || id === target) return
      const tabs = state.tabs.filter((item) => item !== tab)
      const index = tabs.findIndex((item) => item.id === target)
      if (index < 0) return
      tabs.splice(index + Number(after), 0, tab.kind === 'file' && tab.preview ? permanent(tab) : tab)
      // 다른 그룹의 탭 줄에 놓으면 그 그룹으로 옮긴다.
      const group = state.groups.of[target]
      set({ tabs })
      if (group) api.joinTab(id, group)
    },
    activate: (tabId: string) => {
      layout?.focusChanged()
      const fresh = state.tabs.some((t) => t.id === tabId && t.kind === 'scene' && t.fresh)
      set({
        activeTabId: tabId,
        ...(fresh ? { tabs: state.tabs.map((t) => (t.id === tabId ? { ...t, fresh: false } : t)) } : {}),
      })
    },
    attachTerminal: (hostId: string, terminalId: string, title: string, worktreeId?: string) => {
      const existing = findTab(hostId, terminalId)
      if (existing) {
        api.showPane(existing.id, { hostId, terminalId })
        return api.activate(existing.id)
      }
      const paneTitle = state.trees[hostId]
        ?.flatMap((r) => r.worktrees)
        .flatMap((w) => w.terminals)
        .find((t) => t.id === terminalId)?.paneTitle
      openTab({
        id: newId('tab'),
        kind: 'terminal',
        panes: [
          { hostId, terminalId, title, ...(paneTitle ? { paneTitle } : {}), ...(worktreeId ? { worktreeId } : {}) },
        ],
        sizes: [1],
      })
    },
    /** 워크트리에 새 터미널을 만들어 받은 id를 돌려준다. */
    createTerminal: (ref: WorktreeRef, cwd?: string) =>
      new Promise<string>((resolve, reject) => {
        if (state.disconnected) return reject(new Error('서버에 다시 연결하고 있습니다.'))
        const reqId = newId('req')
        pendingOpens.set(reqId, { resolve, reject })
        client.send({
          v: 1,
          type: 'terminal.open',
          reqId,
          hostId: ref.hostId,
          worktreeId: ref.worktreeId,
          ...(cwd ? { cwd } : {}),
        })
      }),
    openTerminal: async (ref: WorktreeRef, title: string) => {
      const terminalId = await api.createTerminal(ref)
      api.attachTerminal(ref.hostId, terminalId, title, ref.worktreeId)
      void refreshTree(ref.hostId)
    },
    splitRight: (tabId: string) => api.splitPane(tabId, 'right'),
    splitPane: async (tabId: string, direction: Direction, source?: Pane) => {
      const tab = state.tabs.find((t) => t.id === tabId)
      if (tab?.kind !== 'terminal') return
      const last = source ? tab.panes.find((p) => paneKey(p) === paneKey(source)) : shownPane(tab)
      if (!last) return
      const made = await createLike(last).catch(notify)
      if (!made) return
      const { terminalId, worktreeId } = made
      const t = state.tabs.find((x) => x.id === tabId)
      if (t?.kind !== 'terminal' || !t.panes.some((p) => paneKey(p) === paneKey(last))) {
        api.attachTerminal(last.hostId, terminalId, last.title, worktreeId)
        void refreshTree(last.hostId)
        return
      }
      const pane: Pane = { hostId: last.hostId, terminalId, title: last.title, ...(worktreeId ? { worktreeId } : {}) }
      const index = t.panes.findIndex((p) => paneKey(p) === paneKey(last))
      const share = t.sizes[index]! / 2
      const updated: TerminalTab = {
        ...t,
        panes: [...t.panes, pane],
        sizes: [...t.sizes.map((s, i) => (i === index ? share : s)), share],
        layout: replaceNode(layoutOf(t), last.terminalId, {
          direction,
          ratio: 0.5,
          first: last.terminalId,
          second: terminalId,
        }),
        zoomed: false,
        shown: paneKey(pane),
      }
      set({ tabs: state.tabs.map((x) => (x.id === tabId ? updated : x)) })
      void refreshTree(last.hostId)
    },
    /** 폰 화면에서 볼 칸을 고른다. */
    showPane: (tabId: string, pane: Pick<Pane, 'hostId' | 'terminalId'>) =>
      set({
        tabs: state.tabs.map((t) => (t.id === tabId && t.kind === 'terminal' ? { ...t, shown: paneKey(pane) } : t)),
      }),
    terminalMemory: (pane: Pick<Pane, 'terminalId' | 'hostId'>): PaneMemory => {
      const key = paneKey(pane)
      const current = paneMemory.get(key)
      if (current) return current
      const memory = new PaneMemory()
      paneMemory.set(key, memory)
      return memory
    },
    quickCommands: async (
      hostId: string,
      add?: import('@pitter/protocol').TerminalQuickCommand,
      change?: import('@pitter/protocol').TerminalQuickChange,
    ) => {
      if (state.disconnected) throw new Error('연결이 끊어졌습니다.')
      const reqId = newId('req')
      const result = request(reqId)
      const timer = setTimeout(
        () => pendingAgent.get(reqId)?.reject(new Error('빠른 명령을 확인하지 못했습니다.')),
        30000,
      )
      try {
        client.send({ v: 1, type: 'terminal.quick', reqId, hostId, add, change })
        const message = await result
        if (message.type !== 'terminal.quickResult' || message.hostId !== hostId)
          throw new Error('기기가 일치하지 않습니다.')
        return message.commands
      } finally {
        clearTimeout(timer)
        pendingAgent.delete(reqId)
      }
    },
    changeBuffer: async ({ hostId, terminalId }: Pane, action: 'clear' | 'reset') => {
      if (!isOrcaTerminal(terminalId)) return
      if (state.disconnected || !findTab(hostId, terminalId)) throw new Error('터미널이 연결되지 않았습니다.')
      const reqId = newId('req')
      const result = request(reqId)
      const timer = setTimeout(
        () => pendingAgent.get(reqId)?.reject(new Error('터미널 응답을 받지 못했습니다.')),
        30000,
      )
      try {
        client.send({ v: 1, type: 'terminal.buffer', reqId, hostId, terminalId, action })
        const m = await result
        if (m.type !== 'terminal.bufferDone' || m.hostId !== hostId || m.terminalId !== terminalId)
          throw new Error('터미널이 일치하지 않습니다.')
      } finally {
        clearTimeout(timer)
        pendingAgent.delete(reqId)
      }
    },
    setPaneTitle: async ({ hostId, terminalId }: Pane, title: string) => {
      const tab = findTab(hostId, terminalId)
      if (!tab || state.disconnected || !isOrcaTerminal(terminalId)) throw new Error('터미널을 확인할 수 없습니다.')
      const reqId = newId('req')
      const result = request(reqId)
      const timer = setTimeout(
        () => pendingAgent.get(reqId)?.reject(new Error('제목 변경을 확인하지 못했습니다.')),
        30000,
      )
      try {
        client.send({ v: 1, type: 'terminal.setPaneTitle', reqId, hostId, terminalId, title })
        const m = await result
        if (m.type !== 'terminal.paneTitle' || m.hostId !== hostId || m.terminalId !== terminalId)
          throw new Error('터미널이 일치하지 않습니다.')
        if (findTab(hostId, terminalId)?.id !== tab.id) return
        set({
          tabs: state.tabs.map((t) =>
            t.id === tab.id && t.kind === 'terminal'
              ? {
                  ...t,
                  panes: t.panes.map((p) =>
                    p.hostId === hostId && p.terminalId === terminalId ? { ...p, paneTitle: m.title ?? undefined } : p,
                  ),
                }
              : t,
          ),
        })
        void refreshTree(hostId)
      } finally {
        clearTimeout(timer)
        pendingAgent.delete(reqId)
      }
    },
    setPaneChat: (pane: Pick<Pane, 'hostId' | 'terminalId'>, chat: ChatIdentity | undefined) => {
      const tab = findTab(pane.hostId, pane.terminalId)
      if (tab?.kind !== 'terminal') return
      const panes = tab.panes.map((p) => (paneKey(p) === paneKey(pane) ? { ...p, chat } : p))
      set({ tabs: state.tabs.map((t) => (t === tab ? { ...tab, panes } : t)) })
    },
    equalizePanes: (tabId: string) => {
      const tab = state.tabs.find((t) => t.id === tabId)
      if (tab?.kind !== 'terminal' || tab.panes.length < 2) return
      const layout = equalizeLayout(layoutOf(tab))
      const { panes } = locate(layout)
      api.resizePanes(
        tabId,
        tab.panes.map((p) => {
          const box = panes.get(p.terminalId)!
          return box.w * box.h
        }),
        layout,
      )
    },
    /** 분할한 탭에서 한 칸만 화면에서 뺀다. 터미널은 끝나지 않는다. */
    leavePane: (tabId: string, pane: Pick<Pane, 'hostId' | 'terminalId'>) => {
      const tab = state.tabs.find((t) => t.id === tabId)
      if (tab?.kind !== 'terminal' || tab.panes.length < 2) return
      const gone = tab.panes.find((p) => paneKey(p) === paneKey(pane))
      if (gone) api.rememberClosed({ id: newId('tab'), kind: 'terminal', panes: [gone], sizes: [1] }, state.tabs.length)
      sessions.get(paneKey(pane))?.dispose()
      set({ tabs: state.tabs.map((t) => (t === tab ? withoutPane(tab, pane) : t)) })
    },
    /** 끝난 터미널 자리에 같은 워크트리(SSH면 같은 서버)의 새 터미널을 연다. */
    restartPane: async (pane: Pane) => {
      const { hostId } = pane
      const made = await createLike(pane)
      if (!made) {
        if (isSshHost(hostId)) return
        throw new Error('이 터미널의 워크트리를 찾지 못했습니다.')
      }
      const { terminalId, worktreeId } = made
      const old = paneKey(pane)
      const tab = state.tabs.find((t) => t.kind === 'terminal' && t.panes.some((p) => paneKey(p) === old))
      if (tab?.kind !== 'terminal') return api.attachTerminal(hostId, terminalId, pane.title, worktreeId)
      const next: Pane = { ...pane, terminalId, ...(worktreeId ? { worktreeId } : {}) }
      set({
        tabs: state.tabs.map((t) =>
          t === tab
            ? {
                ...tab,
                panes: tab.panes.map((p) => (paneKey(p) === old ? next : p)),
                layout: replaceNode(layoutOf(tab), pane.terminalId, terminalId),
                shown: paneKey(next),
              }
            : t,
        ),
      })
      void refreshTree(hostId)
    },
    togglePaneZoom: (tabId: string) =>
      set({
        tabs: state.tabs.map((t) =>
          t.id === tabId && t.kind === 'terminal' && t.panes.length > 1 ? { ...t, zoomed: !t.zoomed } : t,
        ),
      }),
    resizePanes: (tabId: string, sizes: number[], layout?: Layout) =>
      set({ tabs: state.tabs.map((t) => (t.id === tabId && t.kind === 'terminal' ? { ...t, sizes, layout } : t)) }),
    /**
     * 터미널 칸을 서버 터미널에 붙인다. 스냅샷을 받으면 화면을 지우고 다시 그린다.
     * 느린 화면으로 끊겼거나(slow-client) 기기가 다시 연결되면 스스로 다시 붙는다.
     */
    connectPane: (
      pane: Pick<Pane, 'hostId' | 'terminalId'>,
      size: { cols: number; rows: number },
      sink: PaneSink,
      opts: { phone?: boolean } = {},
    ): PaneSession => {
      const key = paneKey(pane)
      const ref = { hostId: pane.hostId, terminalId: pane.terminalId }
      const remote = isSshTerminal(pane.terminalId)
      // 끝난 셸에는 다시 붙을 수 없다. 마지막 화면을 남기고 사용자가 새로 연다.
      let over = false
      let cols = size.cols
      let rows = size.rows
      const terminalState = (hosts: HostSummary[]) => {
        const h = hosts.find((h) => h.id === pane.hostId)
        return h?.daemon?.state === 'connected' ? 'connected' : h?.state
      }
      let hostState = terminalState(state.hosts)
      let disposed = false
      // 기기는 붙어 있는데 구독만 닫혔을 때 다시 붙는 간격(ms). 스냅샷을 받으면 처음으로 돌아간다.
      let retry = 0
      let retryTimer: ReturnType<typeof setTimeout> | undefined
      let attaching: string | undefined
      const retryAttach = () => {
        clearTimeout(retryTimer)
        if (!disposed && !state.disconnected && (hostState === undefined || hostState === 'connected'))
          retryTimer = setTimeout(attach, REATTACH_DELAYS[Math.min(retry++, REATTACH_DELAYS.length - 1)])
      }
      const attach = () => {
        if (disposed || over || state.disconnected || (hostState && hostState !== 'connected')) return
        attaching = newId('req')
        clearTimeout(retryTimer)
        retryTimer = undefined
        client.send({
          v: 1,
          type: 'terminal.attach',
          reqId: attaching,
          ...ref,
          cols,
          rows,
          ...(opts.phone ? { phone: true as const } : {}),
        })
      }
      // 서버 WebSocket이 다시 열리면 새 서버 세션에는 붙은 터미널이 없다.
      const offReconnect = client.onReconnect(() => {
        if (!remote) sink.reset()
        attach()
      })
      const off = api.onTerminalMessage((m) => {
        if (m.type === 'error' && attaching && m.reqId === attaching) {
          attaching = undefined
          if (remote) {
            over = true
            return sink.ended('ssh_lost')
          }
          sink.ended('error')
          retryAttach()
          return
        }
        if (m.type === 'hosts.changed') {
          const now = terminalState(m.hosts)
          const back = now === 'connected' && hostState !== 'connected' && !attaching
          if (now !== 'connected') attaching = undefined
          hostState = now
          if (back) {
            sink.reset()
            attach()
          }
          return
        }
        if (!('terminalId' in m) || m.hostId !== pane.hostId || m.terminalId !== pane.terminalId) return
        if (m.type === 'terminal.fit') {
          // 폰 크기가 풀리면 orca는 폰이 붙기 전 크기로 돌아간다. 데스크톱 칸은 제 크기를 다시 알린다.
          if (m.mode === 'desktop' && !opts.phone && !disposed)
            client.send({ v: 1, type: 'terminal.resize', ...ref, cols, rows })
        } else if (m.type === 'terminal.snapshot') {
          attaching = undefined
          clearTimeout(retryTimer)
          retry = 0
          if (m.cwd) api.setCwd(ref, m.cwd)
          sink.snapshot?.({
            ...(m.cwd ? { cwd: m.cwd } : {}),
            answered: m.answered === true,
            cols: m.cols,
            rows: m.rows,
          })
          if (m.gap && !state.gaps[key]) set({ gaps: { ...state.gaps, [key]: 'shown' } })
          sink.reset()
          sink.write(m.serialized)
        } else if (m.type === 'terminal.data') sink.write(m.data)
        else if (m.type === 'terminal.ended') {
          if (m.reason === 'slow-client') attach()
          else {
            over = remote
            sink.ended(remote && m.reason !== 'end' ? 'ssh_lost' : m.reason)
            // 'end'는 터미널이 끝난 것이다. 그 밖(소켓 닫힘·오류)은 기다렸다가 다시 붙는다.
            clearTimeout(retryTimer)
            attaching = undefined
            if (m.reason !== 'end' && !remote) retryAttach()
          }
        }
      })
      const session: PaneSession = {
        input: (data) => {
          if (disposed || state.disconnected || (hostState && hostState !== 'connected')) return
          client.send({ v: 1, type: 'terminal.input', ...ref, data })
        },
        resize: (c, r) => {
          if (c === cols && r === rows) return
          cols = c
          rows = r
          client.send({ v: 1, type: 'terminal.resize', ...ref, cols, rows })
        },
        dispose: () => {
          if (disposed) return
          disposed = true
          clearTimeout(retryTimer)
          off()
          offReconnect()
          if (sessions.get(key) === session) sessions.delete(key)
          client.send({ v: 1, type: 'terminal.detach', ...ref })
        },
      }
      sessions.get(key)?.dispose()
      sessions.set(key, session)
      attach()
      return session
    },
    /** 폰 크기로 맞춘 터미널 상태(없으면 데스크톱 크기). */
    fitOf: (hostId: string, terminalId: string): PaneFit | undefined => state.fits[paneKey({ hostId, terminalId })],
    /** 폰 크기로 맞춘 터미널을 지금 데스크톱 크기로 되돌린다. */
    restoreTerminal: (ref: Pick<Pane, 'hostId' | 'terminalId'>) =>
      client.send({ v: 1, type: 'terminal.restore', hostId: ref.hostId, terminalId: ref.terminalId }),
    /** 출력이 빠졌다는 알림을 이 탭에서 닫는다. */
    dismissGap: (ref: Pick<Pane, 'hostId' | 'terminalId'>) =>
      set({ gaps: { ...state.gaps, [paneKey(ref)]: 'dismissed' } }),
    /** 여러 탭을 닫는다. 고정했거나 저장하지 않은 글이 있는 탭은 남긴다. */
    closeTabs: (ids: string[]) => {
      for (const id of ids)
        if (!unsaved(state.drafts[id]) && !state.tabs.find((t) => t.id === id)?.pinned) api.closeTab(id)
    },
    /** 탭을 닫으면 Pitter 화면에서만 빠진다(orca 터미널은 그대로). 붙어 있던 칸은 detach만 보낸다. */
    closeTab: (tabId: string) => {
      const closing = state.tabs.find((t) => t.id === tabId)
      if (closing) api.rememberClosed(closing, state.tabs.indexOf(closing))
      if (closing?.kind === 'terminal') {
        const gaps = { ...state.gaps }
        for (const p of closing.panes) {
          sessions.get(paneKey(p))?.dispose()
          delete gaps[paneKey(p)]
        }
        set({ gaps })
      }
      if (closing?.kind === 'agent' && closing.sessionId)
        agentSessions.get(paneKey({ hostId: closing.hostId, terminalId: closing.sessionId }))?.dispose()
      if (closing?.kind === 'browser') {
        closedPages.add(closing.pageId)
        void client.browser.close(closing.pageId).catch((e: unknown) => {
          // 페이지가 먼저 스스로 닫혔을 수 있다.
          if (!(e instanceof ApiFailure && e.error.code === 'page_closed')) notify(e)
        })
      }
      const tabs = state.tabs.filter((t) => t.id !== tabId)
      const activeTabId = state.activeTabId === tabId ? tabs.at(-1)?.id : state.activeTabId
      const { [tabId]: _, ...drafts } = state.drafts
      set({ tabs, drafts, ...moved(activeTabId) })
    },
    ...tabTools,
    ...ssh,
    ...remoteFiles,
    /** 저장한 서버의 파일 탭을 연다. 이미 있으면 그 탭으로 간다. */
    openFilesTab: (connectionId: string): void => {
      const same = state.tabs.find((t) => t.kind === 'files' && t.connectionId === connectionId)
      if (same) return api.activate(same.id)
      const title = state.ssh.connections.find((c) => c.id === connectionId)?.name ?? ''
      openTab({ id: newId('files'), kind: 'files', connectionId, title })
    },
    /** 저장한 서버의 글 파일을 연다. 이미 열었으면 그 탭으로 간다. */
    openRemoteFile: (connectionId: string, path: string): void => {
      const same = state.tabs.find(
        (t) => t.kind === 'remote-file' && t.connectionId === connectionId && t.path === path,
      )
      if (same) return api.activate(same.id)
      openTab({ id: newId('rfile'), kind: 'remote-file', connectionId, path, title: path.split('/').at(-1)! })
    },
    ...createGroups({ get: () => state, set, closeTabs: (ids) => api.closeTabs(ids), newId: newGroupId }),
    ...createRooms({
      get: () => state,
      set,
      newId: () => newId('room'),
      activate: (id) => api.activate(id),
      openTab,
      recentTabs: tabTools.recentTabs,
      splitTab: (tab, edge, target) => api.splitTab(tab, edge, target),
      joinTab: (tab, group) => api.joinTab(tab, group),
    }),
    keepFile,
    ...createDrafts({
      client,
      withFiles: remoteFiles.withFiles,
      keepFile,
      get: () => state,
      set,
      closeTab: (id) => api.closeTab(id),
    }),
    /** 새 브라우저 탭을 열고 그 탭으로 간다. split이면 옆 그룹에 연다. 실패 이유는 화면이 알맞은 언어로 알린다. */
    openBrowser: async (
      url = state.browserPrefs.home || 'about:blank',
      options?: { background: boolean; split: boolean },
      /** localhost를 열 기기. 없으면 보고 있는 워크트리의 기기다. */
      host?: string,
    ) => {
      const source = state.tabs.find((t) => t.id === state.activeTabId)
      const page = await client.browser.open(url, { ...placeOf(state), ...(host ? { host } : {}) })
      // 바뀐 목록이 먼저 왔으면 탭이 이미 있다.
      if (!state.browserPages[page.id]) syncBrowser([...Object.values(state.browserPages), page])
      const browser = browserTabId(page.id)
      if (options && source && state.activeTabId !== source.id) return
      if (options?.split && source && ['terminal', 'file', 'agent', 'room'].includes(source.kind))
        return api.openBeside(browser, source.id, options.background)
      if (!options?.background || !source) set({ activeTabId: browser })
    },
    /** 워크트리의 파일을 브라우저 탭에서 미리 본다. */
    openDoc: async ({ hostId, worktreeId }: WorktreeRef, path: string) => {
      const page = await client.browser.openDoc({ hostId, worktreeId, path })
      if (!state.browserPages[page.id]) syncBrowser([...Object.values(state.browserPages), page])
      set({ activeTabId: browserTabId(page.id) })
    },
    /** 마지막에 닫은 브라우저 탭을 다시 열고 그 탭으로 간다. */
    reopenBrowser: async () => {
      const page = await client.browser.reopen()
      if (!page) return
      if (!state.browserPages[page.id]) syncBrowser([...Object.values(state.browserPages), page])
      set({ activeTabId: browserTabId(page.id) })
    },
    /** 에이전트의 브라우저 공간을 탭으로 연다. 이미 열었으면 그 탭으로 간다. */
    openSpace: (spaceId: string) => {
      const id = `space-${spaceId}`
      const space = state.browserSpaces.find((s) => s.id === spaceId)
      if (!space) return
      if (state.tabs.some((t) => t.id === id)) return set({ activeTabId: id })
      openTab({ id, kind: 'space', spaceId, title: space.name })
    },
    openFile: (ref: WorktreeRef, path: string, diff?: DiffSource, line?: number, column?: number) =>
      openFile(ref, path, diff, line, false, column),
    previewFile: (ref: WorktreeRef, path: string) => openFile(ref, path, undefined, undefined, true),
    /** 이름을 바꾼 파일(폴더면 그 아래까지)의 탭이 새 경로를 따라가게 한다. 비교 탭은 Git의 경로라 그대로 둔다. */
    moveFiles: (ref: WorktreeRef, from: string, to: string) =>
      set({
        tabs: state.tabs.map((t) =>
          isFileOf(ref)(t) && !t.diff && isUnder(t.path, from) ? { ...t, path: to + t.path.slice(from.length) } : t,
        ),
      }),
    /** 지운 파일의 탭을 닫는다. 저장하지 않은 글이 있으면 남긴다(다시 만들 수 있다). */
    closeRemoved: (ref: WorktreeRef, path: string) => {
      for (const t of state.tabs)
        if (isFileOf(ref)(t) && !t.diff && isUnder(t.path, path) && !unsaved(state.drafts[t.id])) api.closeTab(t.id)
    },
    /** 기기 탭을 연다(같은 기기 탭이 있으면 그 탭으로). 화면 세션은 칸이 openDeviceSession으로 연다. */
    openDevice: async (hostId: string, device: EmulatorDeviceSummary): Promise<void> => {
      const same = state.tabs.find((t) => t.kind === 'device' && t.hostId === hostId && t.deviceId === device.id)
      if (same) return set({ activeTabId: same.id })
      openTab({
        id: newId('device'),
        kind: 'device',
        hostId,
        deviceId: device.id,
        title: device.name,
        platform: device.platform,
      })
    },
    /** 컴퓨터의 화면 탭을 연다. 같은 기기의 탭이 있으면 그 탭으로 간다. */
    openScreen: (hostId: string): void => {
      const same = state.tabs.find((t) => t.kind === 'screen' && t.hostId === hostId)
      if (same) return set({ activeTabId: same.id })
      const host = state.hosts.find((h) => h.id === hostId)
      if (host) openTab({ id: newId('screen'), kind: 'screen', hostId, title: host.name })
    },
    /** 3D 장면 탭을 연다. 이름이 없으면 장면 목록이다. */
    openScene: (name?: string, title = ''): void => {
      const id = name === undefined ? 'scenes' : sceneTabId(name)
      if (state.tabs.some((t) => t.id === id)) return api.activate(id)
      const scene = state.scenes.find((s) => s.name === name)
      if (name === undefined) openTab({ id, kind: 'scene', title })
      else if (scene) openTab(sceneTab(scene))
    },
    /** 작업 화면 탭을 연다. 이미 열었으면 그 탭으로 간다. jobId는 영상에서 고를 작업이다. */
    openView: (view: ViewName, title: string, jobId?: string): void => {
      const id = `view-${view}`
      const pick = jobId === undefined ? {} : { pick: { id: jobId } }
      if (!state.tabs.some((t) => t.id === id)) return openTab({ id, kind: 'view', view, title, ...pick })
      if (jobId !== undefined) set({ tabs: state.tabs.map((t) => (t.id === id ? { ...t, ...pick } : t)) })
      api.activate(id)
    },
    deleteScene: async (name: string): Promise<void> => {
      try {
        syncScenes(await client.scenes.remove(name))
      } catch (e) {
        notify(e)
      }
    },
    /** 로그 탭을 연다. 이미 있으면 그 탭의 출처를 바꾼다. title은 출처의 이름이다. */
    openLog: (source: LogSource, title: string): void => {
      const same = state.tabs.find((t) => t.kind === 'log')
      if (!same) return openTab({ id: newId('log'), kind: 'log', source, title })
      set({ tabs: state.tabs.map((t) => (t.id === same.id ? { ...same, source, title } : t)), activeTabId: same.id })
    },
    /**
     * 기기 탭의 화면 세션을 열어 세션 id를 돌려준다. 폰 화면이면 phone을 실어 폰 크기로 연다
     * (외부 리스너는 body와 상관없이 폰 크기로 연다). 실패는 칸이 상태로 보이도록 던진다.
     */
    openDeviceSession: async (tab: Pick<DeviceTab, 'hostId' | 'deviceId'>, opts: { phone?: boolean } = {}) =>
      (await client.devices.open(tab.hostId, tab.deviceId, opts.phone ? { phone: true } : {})).session,
    /** 기기 자체를 끈다(그 기기를 쓰는 orca 칸·에이전트도 끊긴다). 실패는 알리고 다시 던진다. */
    shutdownDevice: async (tab: Pick<DeviceTab, 'hostId' | 'deviceId'>): Promise<void> => {
      try {
        await client.devices.shutdown(tab.hostId, tab.deviceId)
      } catch (e) {
        notify(e)
        throw e
      }
    },
    closeTerminal: (pane: Pane) => {
      const at = state.tabs.findIndex((t) => t.kind === 'terminal' && t.panes.some((p) => paneKey(p) === paneKey(pane)))
      api.rememberKilled(pane)
      if (at >= 0) api.rememberClosed({ id: newId('tab'), kind: 'terminal', panes: [pane], sizes: [1] }, at)
      sessions.get(paneKey(pane))?.dispose()
      client.send({ v: 1, type: 'terminal.close', hostId: pane.hostId, terminalId: pane.terminalId })
      const tabs = state.tabs
        .map((t) => {
          if (t.kind !== 'terminal') return t
          return t.panes.some((p) => paneKey(p) === paneKey(pane)) ? withoutPane(t, pane) : t
        })
        .filter((t) => t.kind !== 'terminal' || t.panes.length > 0)
      const activeTabId = tabs.some((t) => t.id === state.activeTabId) ? state.activeTabId : tabs.at(-1)?.id
      set({ tabs, ...moved(activeTabId) })
      void refreshTree(pane.hostId)
    },
    /** 비서는 선택한 프로젝트와 무관하게 서버에 연결된 메인 대화 하나만 연다. */
    openAssistant: (): boolean => {
      const existing = state.tabs.find((t) => t.kind === 'agent' && t.assistant)
      if (existing) {
        api.activate(existing.id)
        return true
      }
      const main = state.assistant
      const hostId = main?.hostId ?? state.hosts.find((h) => h.isLocal)?.id
      if (!hostId || !state.hosts.some((h) => h.id === hostId && h.isLocal)) return false
      openTab({
        kind: 'agent',
        id: newId('tab'),
        hostId,
        ...assistantLook(state),
      })
      return true
    },
    launchAgent: async (
      ref: WorktreeRef,
      agent: string,
      preferences: Pick<PitterSettings, 'agentDefaultSurface' | 'nativeChatProviders'>,
    ): Promise<void> => {
      const chat = preferences.nativeChatProviders[agent] ?? preferences.agentDefaultSurface === 'chat'
      if (chat) {
        api.startAgent(ref, agent)
        return
      }
      const reqId = newId('req')
      const opened = request(reqId)
      client.send({ v: 1, type: 'agent.startTerminal', reqId, hostId: ref.hostId, worktreeId: ref.worktreeId, agent })
      const m = await opened
      if (m.type !== 'agent.terminalOpened') throw new Error('에이전트 실행 결과를 확인하지 못했습니다.')
      api.attachTerminal(m.hostId, m.terminalId, agent)
      if (m.warning) notify(new Error(m.warning))
      void refreshTree(m.hostId)
    },
    /** 고른 워크트리에 새 에이전트 탭을 연다. 세션은 첫 보내기 때 만든다. */
    startAgent: (ref: WorktreeRef, agent: string, quote?: string) => {
      const tab: AgentTab = {
        id: newId('tab'),
        kind: 'agent',
        hostId: ref.hostId,
        worktreeId: ref.worktreeId,
        agent,
        title: agent,
      }
      if (quote) agentQuotes.set(tab.id, { tab, quote })
      openTab(tab)
      return tab.id
    },
    quoteAgentTab: (tab: AgentTab, quote: string) => {
      if (!state.tabs.includes(tab) || tab.assistant || tab.pendingText !== undefined || state.disconnected)
        return false
      agentQuotes.set(tab.id, { tab, quote })
      api.activate(tab.id)
      return true
    },
    takeAgentQuote: (tab: AgentTab) => {
      if (state.activeTabId !== tab.id || !state.tabs.includes(tab)) return
      const entry = agentQuotes.get(tab.id)
      agentQuotes.delete(tab.id)
      return entry?.quote
    },
    /**
     * 팀원을 연다: 답을 기다리는 세션이나 메인 대화가 열려 있으면 그 탭, 아니면 고른 워크트리(없으면 팀 기본 스페이스)에 팀원 탭을 연다.
     * 세션은 첫 보내기 때 서버가 지시문을 붙여 만든다.
     */
    openMember: (memberId: string): 'opened' | 'no-worktree' => {
      const m = state.members.find((x) => x.id === memberId)
      if (!m) return 'opened'
      const chat = memberSession(m, state.agents)
      const live = chat?.status === 'attention' ? chat : mainSession(m, state.agents)
      if (live) {
        api.attachAgent(live.hostId, live.sessionId)
        return 'opened'
      }
      const draft = state.tabs.find((t) => t.kind === 'agent' && t.memberId === m.id && !t.sessionId)
      if (draft) {
        set({ activeTabId: draft.id })
        return 'opened'
      }
      const space = state.teams.find((t) => t.memberIds.includes(m.id) && t.defaultSpace)?.defaultSpace ?? undefined
      const ref = state.selectedWorktree ?? space
      // 화면이 알맞은 언어로 알린다.
      if (!ref) return 'no-worktree'
      openTab({
        id: newId('tab'),
        kind: 'agent',
        hostId: ref.hostId,
        worktreeId: ref.worktreeId,
        agent: m.engine,
        title: m.name,
        memberId: m.id,
        ...(m.model ? { model: m.model } : {}),
      })
      return 'opened'
    },
    createTeam: (input: TeamInput) => teamsCall(client.teams.createTeam(input)),
    patchTeam: (id: string, p: TeamPatch) => teamsCall(client.teams.patchTeam(id, p)),
    deleteTeam: (id: string) => teamsCall(client.teams.deleteTeam(id)),
    createMember: (input: MemberInput) => teamsCall(client.teams.createMember(input)),
    patchMember: (id: string, p: MemberPatch) => teamsCall(client.teams.patchMember(id, p)),
    deleteMember: (id: string) => teamsCall(client.teams.deleteMember(id)),
    patchAssistant: (p: AssistantPatch) => teamsCall(client.teams.patchAssistant(p)),
    /** 비서와 새 대화로 시작한다. 앞 대화는 닫지 않는다. */
    renewAssistant: () => teamsCall(client.teams.renewAssistant()),
    /** 메모를 달고 고치고 지운다. 실패하면 알리고 false를 준다(쓰던 글을 지우지 않게). */
    addNote: (input: NoteInput) => notesCall(client.notes.create(input)),
    editNote: (id: string, text: string) => notesCall(client.notes.edit(id, text)),
    deleteNote: (id: string) => notesCall(client.notes.delete(id)),
    createTicket: (input: TicketInput) => ticketsCall(client.tickets.create(input)),
    patchTicket: (id: string, p: TicketPatch) => ticketsCall(client.tickets.patch(id, p)),
    deleteTicket: (id: string) => ticketsCall(client.tickets.delete(id)),
    /** 주인의 워크플로우를 (없으면 틀로) 만들고 id를 돌려준다. */
    ensureWorkflow: async (scope: WorkflowScope, ownerId: string): Promise<string | undefined> => {
      const snap = await flowsCall(client.workflows.ensure(scope, ownerId))
      return snap.workflows.find((w) => !w.process && w.scope === scope && w.ownerId === ownerId)?.id
    },
    /** 워크플로우 편집기를 연다. */
    openWorkflow: async (scope: WorkflowScope, ownerId: string): Promise<void> => {
      const id = await api.ensureWorkflow(scope, ownerId)
      if (id) set({ editor: { workflowId: id } })
    },
    selectProcess: (workflowId: string) => set({ editor: { workflowId } }),
    addProcess: async (scope: WorkflowScope, ownerId: string, input: WorkflowInput) => {
      const snap = await flowsCall(client.workflows.ensure(scope, ownerId, input))
      const wf = snap.workflows.at(-1)
      if (wf) set({ editor: { workflowId: wf.id } })
    },
    removeProcess: async (id: string) => {
      const removed = state.workflows.find((x) => x.id === id)
      const snap = await flowsCall(client.workflows.remove(id))
      if (state.editor?.workflowId === id) {
        const next = snap.workflows.find(
          (w) => !w.process && w.scope === removed?.scope && w.ownerId === removed.ownerId,
        )
        set({ editor: next ? { workflowId: next.id } : null })
      }
    },
    closeWorkflow: () => set({ editor: null }),
    saveWorkflow: (id: string, input: WorkflowInput) => flowsCall(client.workflows.save(id, input)).then(() => {}),
    setWorkflowOn: (id: string, on: boolean) => flowsCall(client.workflows.setOn(id, on)).then(() => {}),
    runWorkflow: (id: string) => flowsCall(client.workflows.run(id)).then(() => {}),
    decideRun: (runId: string, option: string) => flowsCall(client.workflows.decide(runId, option)).then(() => {}),
    cancelRun: (runId: string) => flowsCall(client.workflows.cancel(runId)).then(() => {}),
    /** 영상 작업을 시작한다. 밀어 주는 목록보다 먼저 답이 오면 그 작업을 넣어 둔다. */
    startVideo: async (q: VideoJobCreate): Promise<VideoJob> => {
      const job = await client.video.create(q)
      putVideo(job)
      return job
    },
    cancelVideo: async (id: string): Promise<void> => putVideo(await client.video.cancel(id)),
    /**
     * 담당 팀원에게 티켓을 시킨다: 팀원 탭을 열고 티켓 프롬프트를 보낸 뒤 In progress로 옮긴다.
     * 살아 있는 세션이면 그 세션에, 없으면 새 세션(첫 메시지에 지시문)으로 간다.
     */
    startTicket: (id: string): 'started' | 'no-assignee' | 'no-worktree' | 'busy' => {
      const t = state.tickets.find((x) => x.id === id)
      if (!t?.assigneeId || !state.members.some((m) => m.id === t.assigneeId)) return 'no-assignee'
      if (api.openMember(t.assigneeId) === 'no-worktree') return 'no-worktree'
      // 팀원 탭이 첫 메시지로 세션을 만드는 중이면 프롬프트가 버려지니 알린다.
      if (!state.activeTabId || !api.sendAgent(state.activeTabId, ticketPrompt(t))) return 'busy'
      if (t.status !== 'progress') void api.patchTicket(id, { status: 'progress' }).catch(() => {})
      return 'started'
    },
    /** 돌고 있는 세션을 탭으로 연다(이미 열려 있으면 그 탭으로 간다). */
    attachAgent: (hostId: string, sessionId: string, quote?: string) => {
      if (state.assistant?.hostId === hostId && state.assistant.sessionId === sessionId) {
        api.openAssistant()
        return
      }
      const open = state.tabs.find((t) => t.kind === 'agent' && t.hostId === hostId && t.sessionId === sessionId)
      if (open) return api.activate(open.id)
      const s = state.agents[hostId]?.find((x) => x.sessionId === sessionId)
      if (s?.terminalId) return api.attachTerminal(hostId, s.terminalId, s.title)
      const m = memberOf(state.members, { hostId, sessionId })
      const tab: AgentTab = {
        id: newId('tab'),
        kind: 'agent',
        hostId,
        sessionId,
        agent: s?.agent ?? 'agent',
        // 팀원 세션이면 팀원 이름을 제목으로 쓴다.
        title: m?.name ?? s?.title ?? s?.agent ?? 'agent',
        ...(m ? { memberId: m.id } : {}),
        ...(s?.worktreeId ? { worktreeId: s.worktreeId } : {}),
      }
      if (quote) agentQuotes.set(tab.id, { tab, quote })
      openTab(tab)
    },
    workspaceSkills: async (hostId: string, worktreeId: string, agent: 'codex' | 'claude') => {
      if (state.disconnected) throw new Error('서버에 다시 연결하고 있습니다.')
      const reqId = newId('req')
      const timer = setTimeout(
        () => pendingAgent.get(reqId)?.reject(new Error('스킬 목록을 불러오지 못했습니다.')),
        12000,
      )
      try {
        const result = request(reqId)
        client.send({ v: 1, type: 'agent.skills', hostId, worktreeId, agent, reqId })
        const page = await result
        if (
          page.type !== 'agent.skillsResult' ||
          page.hostId !== hostId ||
          page.worktreeId !== worktreeId ||
          page.agent !== agent
        )
          throw new Error('다른 워크트리나 에이전트의 스킬 목록입니다.')
        return page.catalog
      } finally {
        clearTimeout(timer)
        pendingAgent.delete(reqId)
      }
    },
    agentCommands: async (hostId: string, sessionId: string) => {
      if (state.disconnected) throw new Error('서버에 다시 연결하고 있습니다.')
      const reqId = newId('req')
      const timer = setTimeout(
        () => pendingAgent.get(reqId)?.reject(new Error('명령 목록을 불러오지 못했습니다.')),
        12000,
      )
      try {
        const result = request(reqId)
        client.send({ v: 1, type: 'agent.commands', hostId, sessionId, reqId })
        const page = await result
        if (page.type !== 'agent.commandsResult' || page.hostId !== hostId || page.sessionId !== sessionId)
          throw new Error('다른 세션의 명령 목록입니다.')
        return page.catalog
      } finally {
        clearTimeout(timer)
        pendingAgent.delete(reqId)
      }
    },
    toolOutput: async (hostId: string, sessionId: string, itemId: string, revision: number) => {
      const reqId = newId('req')
      const timer = setTimeout(
        () => pendingAgent.get(reqId)?.reject(new Error('도구 출력을 불러오지 못했습니다.')),
        32000,
      )
      try {
        const result = request(reqId)
        client.send({ v: 1, type: 'agent.toolOutput', hostId, sessionId, itemId, revision, reqId })
        const page = await result
        if (
          page.type !== 'agent.toolResult' ||
          page.hostId !== hostId ||
          page.sessionId !== sessionId ||
          page.itemId !== itemId ||
          page.revision !== revision
        )
          throw new Error('도구 실행 기록이 바뀌었습니다.')
        return page.output
      } finally {
        clearTimeout(timer)
        pendingAgent.delete(reqId)
      }
    },
    /**
     * 에이전트 칸을 세션 구독에 붙인다. 항목은 itemId마다 큰 revision만 남긴다.
     * 서버 WebSocket이 다시 열리거나 기기가 다시 붙으면, 구독이 끝나면(정상 끝 제외) 다시 붙는다.
     */
    connectAgent: (hostId: string, sessionId: string, sink: AgentSink, suggestions = false): AgentSession => {
      const key = paneKey({ hostId, terminalId: sessionId })
      const ref = { hostId, sessionId }
      let items = new Map<string, AgentItem>()
      let older: AgentHistoryCursor | undefined
      let loading: string | undefined
      let failed = false
      const removed = new Set<string>()
      const load = async () => {
        if (disposed || !older || loading || state.disconnected) return
        const cursor = older
        const reqId = newId('req')
        loading = reqId
        failed = false
        removed.clear()
        push()
        const timer = setTimeout(
          () => pendingAgent.get(reqId)?.reject(new Error('이전 대화를 불러오지 못했습니다.')),
          32000,
        )
        try {
          const result = request(reqId)
          client.send({ v: 1, type: 'agent.older', ...ref, reqId, cursor })
          const page = await result
          if (disposed || loading !== reqId) return
          if (page.type !== 'agent.olderPage' || page.hostId !== hostId || page.sessionId !== sessionId)
            throw new Error('다른 대화의 기록입니다.')
          // 읽는 사이에 도착한 실시간 수정과 삭제가 이전 페이지보다 우선한다.
          const merged = new Map<string, AgentItem>()
          for (const item of page.items) if (!removed.has(item.id)) merged.set(item.id, items.get(item.id) ?? item)
          for (const [id, item] of items) merged.set(id, item)
          items = merged
          older = page.older
        } catch {
          if (loading === reqId) failed = true
        } finally {
          clearTimeout(timer)
          pendingAgent.delete(reqId)
          if (!disposed && loading === reqId) {
            loading = undefined
            removed.clear()
            push()
          }
        }
      }
      const cancelHistory = () => {
        if (loading) pendingAgent.get(loading)?.reject(new Error('대화가 바뀌었습니다.'))
        loading = undefined
        older = undefined
        failed = false
        removed.clear()
      }
      let promptSuggestion: PromptSuggestion | null | undefined
      let startedAt: number | undefined
      let working = false
      let contextPercent: number | undefined
      let queue: AgentQueue | undefined
      let hostState = state.hosts.find((h) => h.id === hostId)?.state
      let disposed = false
      let retry = 0
      let retryTimer: ReturnType<typeof setTimeout> | undefined
      const push = () =>
        sink.update({
          items: [...items.values()],
          ...(older
            ? {
                history: {
                  state: loading ? ('loading' as const) : failed ? ('failed' as const) : ('ready' as const),
                  load: () => void load(),
                },
              }
            : {}),
          working,
          ...(promptSuggestion && suggestions && !working && !queue?.messages.length ? { promptSuggestion } : {}),
          ...(working && startedAt ? { startedAt } : {}),
          ...(contextPercent !== undefined ? { contextPercent } : {}),
          ...(queue ? { queue } : {}),
        })
      let attaching: string | undefined
      const retryAttach = () => {
        clearTimeout(retryTimer)
        if (!disposed && !state.disconnected && (hostState === undefined || hostState === 'connected'))
          retryTimer = setTimeout(attach, REATTACH_DELAYS[Math.min(retry++, REATTACH_DELAYS.length - 1)])
      }
      const attach = () => {
        if (disposed || state.disconnected || (hostState && hostState !== 'connected')) return
        attaching = newId('req')
        clearTimeout(retryTimer)
        retryTimer = undefined
        client.send({
          v: 1,
          type: 'agent.attach',
          reqId: attaching,
          ...ref,
          ...(suggestions ? { promptSuggestions: true } : {}),
        })
      }
      const offReconnect = client.onReconnect(attach)
      const applyItems = (m: Extract<ServerMessage, { type: 'agent.items' }>) => {
        for (const i of m.items) {
          const old = items.get(i.id)
          if (old && old.revision > i.revision) continue
          items.set(i.id, i)
        }
        for (const id of m.removed) {
          items.delete(id)
          if (loading) removed.add(id)
        }
        if (m.working !== undefined) working = m.working
        if (!working) startedAt = undefined
        else if (m.startedAt) startedAt = m.startedAt
        if (m.promptSuggestion !== undefined) promptSuggestion = m.promptSuggestion
        if (working) promptSuggestion = null
        if (m.contextPercent !== undefined) contextPercent = m.contextPercent
        if (m.queue) queue = m.queue
        push()
      }
      const off = api.onTerminalMessage((m) => {
        if (m.type === 'error' && attaching && m.reqId === attaching) {
          attaching = undefined
          sink.ended('error')
          retryAttach()
          return
        }
        if (m.type === 'hosts.changed') {
          const now = m.hosts.find((h) => h.id === hostId)?.state
          const back = now === 'connected' && hostState !== 'connected' && !attaching
          if (now !== 'connected') attaching = undefined
          hostState = now
          if (back) attach()
          return
        }
        if (!('sessionId' in m) || m.hostId !== hostId || m.sessionId !== sessionId) return
        if (m.type === 'agent.snapshot') {
          cancelHistory()
          older = m.older
          attaching = undefined
          clearTimeout(retryTimer)
          retry = 0
          items.clear()
          for (const i of m.items) items.set(i.id, i)
          working = m.working
          startedAt = m.startedAt
          promptSuggestion = m.promptSuggestion
          queue = m.queue
          push()
        } else if (m.type === 'agent.items') {
          applyItems(m)
        } else if (m.type === 'agent.ended') {
          cancelHistory()
          sink.ended(m.reason)
          clearTimeout(retryTimer)
          attaching = undefined
          if (m.reason !== 'end') retryAttach()
        }
      })
      const session: AgentSession = {
        setSuggestions(enabled) {
          if (disposed || enabled === suggestions) return
          suggestions = enabled
          promptSuggestion = undefined
          attach()
        },
        dispose: () => {
          if (disposed) return
          disposed = true
          cancelHistory()
          clearTimeout(retryTimer)
          off()
          offReconnect()
          if (agentSessions.get(key) === session) agentSessions.delete(key)
          client.send({ v: 1, type: 'agent.detach', ...ref })
        },
      }
      agentSessions.get(key)?.dispose()
      agentSessions.set(key, session)
      attach()
      return session
    },
    /**
     * 보낸다. 세션이 아직 없으면 첫 메시지로 만든다. 보냈으면 true, 세션을 만드는 중이거나 탭을 모르면 false.
     * 파일이 있으면 기기에 다 올라간 뒤에 답하고, 실패하면 알리고 false를 준다.
     */
    sendAgent: (tabId: string, text: string, files: File[] = [], queue = true): boolean | Promise<boolean> => {
      const tab = agentTab(tabId)
      if (
        !tab ||
        tab.pendingText !== undefined ||
        state.disconnected ||
        state.hosts.some((h) => h.id === tab.hostId && h.state !== 'connected')
      )
        return false
      if (!tab.sessionId && !tab.assistant && !tab.worktreeId) {
        notify(new Error('agent.create: 워크트리를 모른다'))
        return false
      }
      const delivery = queue ? {} : { immediate: true as const }
      const post = (held?: string[]): Promise<boolean> => {
        const reqId = newId('req')
        const extra = { reqId, text, ...(held ? { files: held } : {}) }
        const done = request(reqId)
        const picks = tab.permissionMode ? { permissionMode: tab.permissionMode } : {}
        if (tab.sessionId)
          client.send({ v: 1, type: 'agent.send', hostId: tab.hostId, sessionId: tab.sessionId, ...delivery, ...extra })
        else if (tab.assistant) client.send({ v: 1, type: 'agent.assistant', hostId: tab.hostId, ...extra, ...picks })
        else
          client.send({
            v: 1,
            type: 'agent.create',
            hostId: tab.hostId,
            worktreeId: tab.worktreeId!,
            agent: tab.agent,
            ...extra,
            ...(tab.model ? { model: tab.model } : {}),
            ...(tab.effort ? { effort: tab.effort } : {}),
            ...picks,
            ...(tab.memberId ? { memberId: tab.memberId } : {}),
          })
        return done.then((m) => {
          if (m.type === 'agent.created') patchTab(tabId, { sessionId: m.sessionId, pendingText: undefined })
          return true
        })
      }
      const failed = (e: unknown) => {
        if (!tab.sessionId) patchTab(tabId, { pendingText: undefined })
        notify(e)
        return false
      }
      if (!files.length) {
        if (tab.sessionId) {
          client.send({ v: 1, type: 'agent.send', hostId: tab.hostId, sessionId: tab.sessionId, ...delivery, text })
          return true
        }
        patchTab(tabId, { pendingText: text })
        void post().catch(failed)
        return true
      }
      if (!tab.sessionId) patchTab(tabId, { pendingText: text })
      return Promise.all(files.map((f) => client.holdFile(f)))
        .then((held) => post(held.map((h) => h.id)))
        .catch(failed)
    },
    stopAgent: (tabId: string) => {
      const tab = agentTab(tabId)
      if (tab?.sessionId) client.send({ v: 1, type: 'agent.stop', hostId: tab.hostId, sessionId: tab.sessionId })
    },
    approve: async (tabId: string, itemId: string, revision: number, optionId: string): Promise<boolean> => {
      const tab = agentTab(tabId)
      if (!tab?.sessionId || state.disconnected) return false
      const reqId = newId('req')
      const done = request(reqId)
      const timer = setTimeout(
        () => pendingAgent.get(reqId)?.reject(new Error('승인 요청 처리 결과를 확인하지 못했습니다.')),
        30000,
      )
      try {
        client.send({
          v: 1,
          type: 'agent.approve',
          reqId,
          hostId: tab.hostId,
          sessionId: tab.sessionId,
          itemId,
          revision,
          optionId,
        })
        await done
        return true
      } catch (e) {
        notify(e)
        return false
      } finally {
        clearTimeout(timer)
        pendingAgent.delete(reqId)
      }
    },
    answer: async (tabId: string, itemId: string, revision: number, answers: AgentAnswer[]): Promise<AnswerOutcome> => {
      const tab = agentTab(tabId)
      if (!tab?.sessionId || state.disconnected) return 'failed'
      const reqId = newId('req')
      const done = request(reqId)
      const { hostId, sessionId } = tab
      client.send({ v: 1, type: 'agent.answer', reqId, hostId, sessionId, itemId, revision, answers })
      try {
        await done
        return 'sent'
      } catch (e) {
        // 서버의 답이 아니면 답을 기다리다 연결이 끊긴 것이다.
        const code = e instanceof ApiFailure ? e.error.code : 'outcome_unknown'
        if (code === 'outcome_unknown') return 'unknown'
        if (code === 'request_gone') return 'gone'
        if (code === 'answer_unsupported') return 'unsupported'
        notify(e)
        return 'failed'
      }
    },
    /** 대기 중인 메시지를 다룬다. 바뀐 목록은 구독으로 온다. */
    changeQueue: async (tabId: string, action: QueueAction): Promise<QueueOutcome> => {
      const tab = agentTab(tabId)
      if (!tab?.sessionId || state.disconnected) return 'failed'
      const reqId = newId('req')
      const done = request(reqId)
      client.send({ v: 1, type: 'agent.queue', reqId, hostId: tab.hostId, sessionId: tab.sessionId, action })
      try {
        await done
        return 'done'
      } catch (e) {
        const code = e instanceof ApiFailure ? e.error.code : 'outcome_unknown'
        if (code === 'outcome_unknown') return 'unknown'
        if (code === 'request_gone') return 'gone'
        if (code === 'conflict') return 'changed'
        notify(e)
        return 'failed'
      }
    },
    /** 모델 목록. 세션이 있으면 세션 옵션, 없으면 워크트리의 모델 목록을 읽는다. */
    agentOptions: async (tabId: string): Promise<AgentOptions> => {
      const tab = agentTab(tabId)
      if (!tab) return { models: [], current: {}, permissionModes: [] }
      const m = await readOptions(tab)
      const current = tab.sessionId
        ? m.current
        : {
            ...(tab.model ? { model: tab.model } : {}),
            ...(tab.effort ? { effort: tab.effort } : {}),
            ...(tab.permissionMode ? { permissionMode: tab.permissionMode } : {}),
          }
      return { models: m.models, current, permissionModes: m.permissionModes }
    },
    /** 권한을 바꾼다. 열린 채팅이면 기기가 받아들인 뒤에만 true다. 화면이 실제보다 좁은 권한을 보이면 안 된다. */
    setPermission: async (tabId: string, mode: PermissionMode): Promise<boolean> => {
      const tab = agentTab(tabId)
      if (!tab) return false
      if (!tab.sessionId) {
        patchTab(tabId, { permissionMode: mode })
        return true
      }
      if (state.disconnected) {
        notify(new Error('서버에 다시 연결하고 있습니다.'))
        return false
      }
      const reqId = newId('req')
      const done = request(reqId)
      client.send({
        v: 1,
        type: 'agent.setOption',
        reqId,
        hostId: tab.hostId,
        sessionId: tab.sessionId,
        key: 'permissionMode',
        value: mode,
      })
      return done.then(
        () => true,
        (e: unknown) => {
          notify(e)
          return false
        },
      )
    },
    setAgentOption: async (tabId: string, key: 'model' | 'effort', value: string): Promise<boolean> => {
      const tab = agentTab(tabId)
      if (!tab || tab.pendingText !== undefined) return false
      if (tab.sessionId) {
        if (state.disconnected) {
          notify(new Error('서버에 다시 연결하고 있습니다.'))
          return false
        }
        const reqId = newId('req')
        const done = request(reqId)
        client.send({ v: 1, type: 'agent.setOption', reqId, hostId: tab.hostId, sessionId: tab.sessionId, key, value })
        try {
          await done
        } catch (e) {
          notify(e)
          return false
        }
      }
      if (key === 'model' && tab.model !== value) {
        set({
          tabs: state.tabs.map((t) => {
            if (t.id !== tabId || t.kind !== 'agent') return t
            const { effort: _, ...rest } = t
            return { ...rest, model: value }
          }),
        })
      } else patchTab(tabId, { [key]: value })
      return true
    },
    /** orca 세션을 닫고 탭도 닫는다. */
    closeAgentSession: (tabId: string) => {
      const tab = agentTab(tabId)
      if (!tab) return
      api.closeTab(tabId)
      if (!tab.assistant && tab.sessionId)
        client.send({ v: 1, type: 'agent.close', hostId: tab.hostId, sessionId: tab.sessionId })
    },
    /** 새 터미널의 생성과 첫 메시지 전달 결과를 따로 확인한다. */
    launchTerminalAgent: async (
      ref: WorktreeRef,
      agent: 'claude' | 'codex' | 'gemini',
      text: string,
      model?: string,
      effort?: string,
    ) => {
      if (state.disconnected) throw new Error('서버 연결이 끊겼습니다.')
      const reqId = newId('req')
      const result = request(reqId)
      const timer = setTimeout(
        () => pendingAgent.get(reqId)?.reject(new Error('터미널 생성 결과를 확인하지 못했습니다.')),
        125000,
      )
      try {
        client.send({
          v: 1,
          type: 'agent.launchTerminal',
          reqId,
          ...ref,
          agent,
          text,
          ...(model ? { model } : {}),
          ...(effort ? { effort } : {}),
        })
        const m = await result
        if (m.type !== 'agent.terminalLaunched' || m.hostId !== ref.hostId)
          throw new Error('터미널이 일치하지 않습니다.')
        if (m.warning) notify(m.warning)
        return m
      } finally {
        clearTimeout(timer)
        pendingAgent.delete(reqId)
        void refreshTree(ref.hostId)
      }
    },
    /** 같은 대화를 CLI로 이어 가는 터미널 탭을 연다. */
    openAgentTerminal: (tabId: string, fork = false) => {
      const tab = agentTab(tabId)
      if (!tab?.sessionId) return
      const reqId = newId('req')
      const opened = request(reqId)
      client.send({
        v: 1,
        type: fork ? 'agent.forkTerminal' : 'agent.terminal',
        reqId,
        hostId: tab.hostId,
        sessionId: tab.sessionId,
      })
      return opened
        .then((m) => {
          if (m.type !== 'agent.terminalOpened') return
          api.attachTerminal(m.hostId, m.terminalId, tab.agent)
          void refreshTree(m.hostId)
        })
        .catch(notify)
    },
    watchTerminalChat: (
      { hostId, terminalId }: Pick<Pane, 'hostId' | 'terminalId'>,
      binding: TerminalBinding,
      source: string,
      receive: (page: TerminalConversation | null, replace: boolean) => void,
    ) => {
      const ref = { hostId, terminalId }
      let watchId = newId('watch')
      let previous: AgentItem[] = []
      const listen = (m: ServerMessage) => {
        if (
          m.type === 'terminal.liveChat' &&
          m.hostId === hostId &&
          m.terminalId === terminalId &&
          m.watchId === watchId
        ) {
          let page = m.conversation
          if (m.reuse) {
            const { from, count, firstId } = m.reuse
            if (!page || m.replace || previous[from]?.id !== firstId || from + count > previous.length)
              return receive(null, false)
            page = { ...page, items: previous.slice(from, from + count).concat(page.items ?? []) }
          }
          previous = page?.items ?? []
          receive(page, m.replace)
        }
      }
      terminalListeners.add(listen)
      const start = () => client.send({ v: 1, type: 'terminal.watchChat', ...ref, watchId, binding, source })
      const reconnect = client.onReconnect(() => {
        previous = []
        watchId = newId('watch')
        start()
      })
      start()
      return () => {
        reconnect()
        terminalListeners.delete(listen)
        if (!state.disconnected) client.send({ v: 1, type: 'terminal.unwatchChat', ...ref, watchId })
      }
    },
    terminalChat: async (
      { hostId, terminalId }: Pick<Pane, 'hostId' | 'terminalId'>,
      action: import('@pitter/protocol').TerminalChatAction,
    ) => {
      if (state.disconnected) throw new Error('서버 연결이 끊겼습니다.')
      const reqId = newId('req')
      const result = request(reqId)
      const timer = setTimeout(
        () => pendingAgent.get(reqId)?.reject(new Error('요청 결과를 확인하지 못했습니다. 터미널을 확인하세요.')),
        action.kind === 'send' && action.files?.length ? 300000 : 60000,
      )
      try {
        client.send({ v: 1, type: 'terminal.chat', reqId, hostId, terminalId, action })
        const m = await result
        if (m.type !== 'terminal.conversation' || m.hostId !== hostId || m.terminalId !== terminalId)
          throw new Error('터미널이 일치하지 않습니다.')
        return m.conversation
      } finally {
        clearTimeout(timer)
        pendingAgent.delete(reqId)
      }
    },
    dismissNotice: (id: string) => set({ notices: state.notices.filter((n) => n.id !== id) }),
    /** 서버 알림(원격 데스크톱이 OS 알림으로 띄운다). 구독을 푸는 함수를 돌려준다. */
    onAlert: (cb: (a: Alert) => void) => {
      alertSubs.add(cb)
      return () => void alertSubs.delete(cb)
    },
    notify,
    addHost: async (name: string, code: string) => {
      await client.addHost(name, code)
      set({ hosts: await client.listHosts() })
    },
    addLocalHost: async (name: string) => {
      await client.addLocalHost(name)
      set({ hosts: await client.listHosts() })
    },
  }
  return api
}

/** 한 칸을 뺀 탭. 남은 칸이 그 자리를 채운다. */
function withoutPane(tab: TerminalTab, pane: Pick<Pane, 'hostId' | 'terminalId'>): TerminalTab {
  const keep = tab.panes.map((p) => paneKey(p) !== paneKey(pane))
  const panes = tab.panes.filter((_, i) => keep[i])
  const sizes = tab.sizes.filter((_, i) => keep[i])
  const total = sizes.reduce((a, b) => a + b, 0) || 1
  return {
    ...tab,
    panes,
    layout: restoreLayout(
      tab.layout,
      panes.map((p) => p.terminalId),
    ),
    zoomed: false,
    sizes: sizes.map((s) => s / total),
  }
}

export type PitterStore = ReturnType<typeof createPitterStore>

/** 고를 수 있는 워크트리. Pitter 터미널 묶음은 폴더일 뿐이라 Git도 새 터미널도 쓸 수 없다. */
export function worktreeOptions(hosts: PitterState['hosts'], trees: PitterState['trees']) {
  return hosts.flatMap((host) =>
    (trees[host.id] ?? [])
      .filter((repo) => repo.kind !== 'krill')
      .flatMap((repo) => repo.worktrees.map((w) => ({ hostId: host.id, worktreeId: w.id, host, repo, w }))),
  )
}

export function worktreeOf(state: PitterState, hostId: string, terminalId: string): WorktreeRef | undefined {
  for (const repo of state.trees[hostId] ?? [])
    for (const w of repo.worktrees)
      if (w.terminals.some((t) => t.id === terminalId)) return { hostId, worktreeId: w.id }
  return undefined
}

/** 탭에 보일 에이전트 상태. 나눈 터미널은 가장 급한 칸의 상태다. */
export function tabStatus(tab: Tab, agents: Record<string, AgentSummary[]>): AgentStatus | undefined {
  const of = (hostId: string, sessionId: string | undefined) =>
    agents[hostId]?.find((s) => s.sessionId === sessionId)?.status
  if (tab.kind === 'agent') return of(tab.hostId, tab.sessionId)
  if (tab.kind !== 'terminal') return undefined
  const found = tab.panes.map((p) => of(p.hostId, p.terminalId))
  return (['attention', 'working', 'idle'] as const).find((s) => found.includes(s))
}

/** 트리에서 읽은 터미널 제목을 탭 이름에 반영한다(빈 제목이면 그대로 둔다). */
function syncTitles(tabs: Tab[], hostId: string, tree: TreeRepo[]): Tab[] {
  const titles = new Map<string, { title: string; paneTitle?: string | undefined }>()
  for (const repo of tree) for (const w of repo.worktrees) for (const t of w.terminals) titles.set(t.id, t)
  let changed = false
  const next = tabs.map((tab) => {
    if (tab.kind !== 'terminal' || !tab.panes.some((p) => p.hostId === hostId && titles.has(p.terminalId))) return tab
    const panes = tab.panes.map((p) => {
      const title = p.hostId === hostId ? titles.get(p.terminalId) : undefined
      if (!title || ((!title.title || title.title === p.title) && title.paneTitle === p.paneTitle)) return p
      changed = true
      return { ...p, title: title.title || p.title, paneTitle: title.paneTitle }
    })
    return { ...tab, panes }
  })
  return changed ? next : tabs
}

/** 에이전트 탭 이름을 orca 세션 제목에 맞춘다(바뀐 탭이 없으면 같은 배열). */
function syncAgentTitles(tabs: Tab[], hostId: string, sessions: AgentSummary[]): Tab[] {
  const titles = new Map(sessions.map((x) => [x.sessionId, x.title]))
  let changed = false
  const next = tabs.map((tab) => {
    // 팀원 탭은 팀원 이름을 제목으로 지킨다.
    if (tab.kind !== 'agent' || tab.hostId !== hostId || !tab.sessionId || tab.memberId || tab.assistant) return tab
    const title = titles.get(tab.sessionId)
    if (!title || title === tab.title) return tab
    changed = true
    return { ...tab, title }
  })
  return changed ? next : tabs
}

/** 지금 화면을 볼 수 있는 기기인지. screen은 데몬이 끊겨도 마지막 값이 남아 있어 연결도 본다. */
export const canWatchScreen = (h: HostSummary | undefined): boolean =>
  h?.daemon?.state === 'connected' && h.daemon.screen?.enabled === true

/** 새 탭 메뉴에 낼, 화면을 볼 수 있는 기기. */
export const screenHosts = (hosts: HostSummary[]): { hostId: string; name: string }[] =>
  hosts.filter(canWatchScreen).map((h) => ({ hostId: h.id, name: h.name }))

export function usePitter<T>(store: PitterStore, pick: (s: PitterState) => T): T {
  return useSyncExternalStore(store.subscribe, () => pick(store.get()))
}
