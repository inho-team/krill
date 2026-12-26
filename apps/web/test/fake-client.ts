import { emptyChannels, applyChannelAction } from '@pitter/protocol'
import { mockSchedule, mockCalendar } from '../src/api/mock-schedule.js'
import { createMockBotTools } from '../src/api/mock-bot-tools.js'
import { createMockConnections } from '../src/api/mock-connections.js'
import { createMockMail } from '../src/api/mock-mail.js'
import { createMockKnowledge } from '../src/api/mock-knowledge.js'
import type {
  AgentSummary,
  BaseRefs,
  Connection,
  CreatedWorktree,
  CreateWorktree,
  RemovalCheck,
  RemoveWorktree,
  GitAction,
  GitCompare,
  GitHistory,
  GitStatus,
  ClientMessage,
  TerminalRunning,
  DeviceInput,
  DeviceListResponse,
  BrowserScreenInput,
  BrowserSend,
  BrowserSitePermissions,
  BrowserVisit,
  BrowserMark,
  PickedElement,
  DeviceSummary,
  HostSummary,
  HostUsage,
  PitterSettings,
  CloudflareStatus,
  RemoteStatus,
  ScreenInput,
  ServerMessage,
  SettingsPatch,
  TeamsSnapshot,
  DiscardRequest,
  DiscardResult,
  ReviewNote,
  SendToAgent,
  TicketsSnapshot,
  WorkflowsSnapshot,
  VideoCheck,
  VideoJob,
  VideoSnapshot,
  TreeRepo,
  AdminLockStatus,
  UnlockStatus,
  CreatedReview,
  CreateReview,
  ReviewCheck,
  ReviewCheckDetails,
  ReviewDraft,
  ReviewStatus,
  ResolveConflictRequest,
  ResolveConflictResult,
  ChangeFileResult,
  FoundFiles,
  FoundText,
  SearchTextRequest,
  WriteFileRequest,
} from '@pitter/protocol'
import { DEFAULT_PERSONALITY, DEFAULT_SETTINGS, mergeSettings, workflowTemplate } from '@pitter/protocol'
import { createUnlockGate } from '../src/admin/unlock.js'
import {
  ApiFailure,
  type BrowserScreenHandlers,
  type DeviceHandlers,
  type PitterClient,
  type ScreenHandlers,
} from '../src/api/client.js'

/** 가짜 기기 WS 한 연결. handlers로 서버 쪽 상태·프레임을 흉내 낸다. */
/** 공간 화면에 붙은 연결 하나. */
export type FakeScreen = {
  pageId: string
  handlers: BrowserScreenHandlers
  sent: BrowserScreenInput[]
  closed: boolean
}
/** 컴퓨터 화면 연결 하나(화면 탭). */
export type FakeScreenConn = { hostId: string; handlers: ScreenHandlers; sent: ScreenInput[]; closed: boolean }
export type FakeDeviceConn = { session: string; handlers: DeviceHandlers; sent: DeviceInput[]; closed: boolean }

/** 지워도 잃을 것이 없는 상태. */
export const safeRemoval: RemovalCheck = {
  name: 'feat/desktop-tabs',
  branch: 'feat/desktop-tabs',
  changes: 0,
  unpushed: 0,
  localOnly: { count: 0, samples: [], complete: true },
  complete: true,
  sessions: 0,
  terminals: 0,
  token: 'seen',
}

const [OID_A, OID_B] = ['a'.repeat(40), 'b'.repeat(40)]

/** 시험용 가짜 서버 연결. */
export function fakeClient(
  init: { hosts?: HostSummary[]; trees?: Record<string, TreeRepo[]>; connections?: Connection[] } = {},
) {
  const listeners = new Set<(m: ServerMessage) => void>()
  const reconnects = new Set<() => void>()
  const sent: ClientMessage[] = []
  const treeCalls: string[] = []
  const renamed: { hostId: string; terminalId: string; title: string }[] = []
  const state = { hosts: init.hosts ?? [], trees: init.trees ?? {} }
  const remoteCalls: string[] = []
  const remote: {
    status: RemoteStatus
    devices: DeviceSummary[]
    cloudflare: CloudflareStatus
    cloudflareFail?: string
  } = {
    status: { enabled: false, tailscale: 'ok', keepPhoneSize: false, restoreMinutes: 5 },
    cloudflare: { enabled: false, tokenSet: false, state: 'off' },
    devices: [{ id: 'd1', name: 'iPhone', createdAt: 1 }],
  }
  /** 원격 관리 잠금. 맞는 PIN은 482913이다. */
  const lock: { unlock: UnlockStatus; admin: AdminLockStatus; calls: string[] } = {
    unlock: { pinSet: true, pinLocked: false, triesLeft: 5, passkey: false },
    admin: { pinSet: true, devices: [] },
    calls: [],
  }
  const gate = createUnlockGate(sessionStorage)
  const gitCalls: { hostId: string; worktreeId: string; action: GitAction }[] = []
  const reads: string[] = []
  const discards: DiscardRequest[] = []
  const git: {
    status: GitStatus
    history: GitHistory
    compare?: GitCompare
    discarded?: DiscardResult
    fail?: Error
    /** 충돌 해결 요청과, force가 아닐 때의 답. */
    resolves: ResolveConflictRequest[]
    resolved?: ResolveConflictResult['state']
    /** git이 무시하는 경로. */
    ignored?: string[]
  } = { status: sampleStatus(), history: sampleHistory(), resolves: [] }
  /** 디스크의 파일. 시험이 바꾸면 에이전트가 고친 것과 같다. */
  const files: {
    disk: Record<string, string>
    writes: WriteFileRequest[]
    missing?: boolean
    fail?: Error
    /** 만들기·이름 바꾸기·지우기 기록과 그 답. */
    changes: string[]
    changed?: 'exists'
    find: (query: string, signal: AbortSignal) => Promise<FoundFiles>
    search: (a: SearchTextRequest, signal: AbortSignal) => Promise<FoundText>
  } = {
    disk: {},
    writes: [],
    changes: [],
    find: async () => ({ files: [], truncated: false }),
    search: async () => ({ files: [], total: 0, truncated: false }),
  }
  const changeFile = async (line: string): Promise<ChangeFileResult> => {
    files.changes.push(line)
    if (files.fail) throw files.fail
    return { state: files.changed ?? 'done' }
  }
  const settingsCalls: SettingsPatch[] = []
  /** 서버에 맡긴 파일. */
  const held: File[] = []
  const speechCalls: string[] = []
  const said = async <T>(line: string, value: T) => {
    speechCalls.push(line)
    return value
  }
  const speech: PitterClient['speech'] = {
    manage: async () => ({}),
    setup: () => said('setup', { enabled: false, models: [] }),
    use: (_h, id) => said(`use ${id}`, { enabled: true, modelId: id, models: [] }),
    download: (_h, id) => said(`download ${id}`, undefined),
    start: () => said('start', undefined),
    chunk: (_h, a) => said(`chunk ${a.seq}`, {}),
    finish: () => said('finish', { text: '' }),
    cancel: () => said('cancel', undefined),
  }
  const usageCalls: string[] = []
  const ext: {
    settings: PitterSettings
    settingsFail?: Error
    holdFail?: Error
    usage: Record<string, HostUsage | Error>
    pushOn: boolean
    running: TerminalRunning
  } = { settings: DEFAULT_SETTINGS, usage: {}, pushOn: false, running: { state: 'idle' } }
  const pushCalls: string[] = []
  const browserCalls: string[] = []
  const permissions: BrowserSitePermissions[] = []
  /** 방문 기록. 시험이 채운다. */
  const visits: BrowserVisit[] = []
  const screens: FakeScreen[] = []
  const picks: ((e: PickedElement | null) => void)[] = []
  /** 바깥이나 안으로 옮길 때 차례로 줄 요소. */
  const steps: PickedElement[] = []
  const marks: BrowserMark[][] = []
  const elements: BrowserSend[] = []
  const browserFail: { error?: Error } = {}
  const computerCalls: string[] = []
  const computerFail: { error?: Error } = {}
  const computer = async (call: string) => {
    computerCalls.push(call)
    if (computerFail.error) throw computerFail.error
  }
  const browser = async (call: string) => {
    browserCalls.push(call)
    if (browserFail.error) throw browserFail.error
  }
  const teamCalls: string[] = []
  const teams: TeamsSnapshot = { teams: [], members: [] }
  let nextId = 0
  const snap = (): TeamsSnapshot => ({ teams: [...teams.teams], members: [...teams.members] })
  const ticketCalls: string[] = []
  const workflowCalls: string[] = []
  const workflows: WorkflowsSnapshot = { workflows: [], runs: [] }
  const workflowFail: { error?: Error } = {}
  /** 영상 엔진이 줄 답과 부른 차례. */
  const videoCalls: string[] = []
  const sceneCalls: string[] = []
  const video: { snapshot: VideoSnapshot; check: VideoCheck; fail?: Error } = {
    snapshot: { status: { engine: true, ffmpeg: true, whisper: true, uv: true, sculta: true }, jobs: [] },
    check: { ok: true, lines: 4, scenes: 5, audio: 'ok', totalSecs: 8.2, errors: [], warnings: [] },
  }
  const wsnap = async (): Promise<WorkflowsSnapshot> => {
    if (workflowFail.error) throw workflowFail.error
    return { workflows: [...workflows.workflows], runs: [...workflows.runs] }
  }
  const review: { notes: ReviewNote[]; sent: ({ hostId: string } & SendToAgent)[]; fail?: Error } = {
    notes: [],
    sent: [],
  }
  /** PR과 CI가 줄 답과, 부른 차례. */
  const prCalls: string[] = []
  const pr: {
    status: ReviewStatus
    checks: ReviewCheck[]
    details: ReviewCheckDetails | null
    drafts: Record<string, ReviewDraft>
    created: CreatedReview | Error
    asked?: CreateReview
    fail?: Error
  } = {
    status: {
      repo: { owner: 'me', repo: 'app' },
      branch: 'feat/x',
      base: 'main',
      block: null,
      pr: null,
      lookup: 'not_found',
    },
    checks: [],
    details: null,
    drafts: { main: { title: 'feat: x', body: 'why', commits: 2 } },
    created: { state: 'created', number: 7, url: 'https://github.com/me/app/pull/7' },
  }
  const tickets: TicketsSnapshot = { tickets: [] }
  const tsnap = (): TicketsSnapshot => ({ tickets: [...tickets.tickets] })
  const deviceCalls: string[] = []
  const deviceLists: Record<string, DeviceListResponse> = {}
  const deviceConns: FakeDeviceConn[] = []
  const screenConns: FakeScreenConn[] = []
  let deviceSession = 0
  const worktrees: {
    calls: CreateWorktree[]
    refs: BaseRefs
    create: () => Promise<CreatedWorktree>
    check: RemovalCheck
    removals: RemoveWorktree[]
    remove: () => ReturnType<PitterClient['worktrees']['remove']>
  } = {
    calls: [],
    check: safeRemoval,
    removals: [],
    remove: async () => ({ state: 'removed', branch: 'kept', scriptSkipped: false }),
    refs: { defaultRef: 'main', refs: ['main', 'origin/main', 'feat/x'] },
    create: async () => ({ worktreeId: 'wt-new', branch: 'fix', setupSkipped: false, baseChanged: false }),
  }
  const connections = createMockConnections((m) => listeners.forEach((l) => l(m)), undefined, init.connections ?? [])
  const channels = emptyChannels()
  const client: PitterClient = {
    botTools: createMockBotTools(),
    channels: {
      skills: async () => [{ name: 'video-qa', description: '영상 품질 검수' }],
      list: async (rev) => (rev === channels.revision ? null : structuredClone(channels)),
      act: async (a) => {
        applyChannelAction(channels, a, teams.members, teams.teams)
        return structuredClone(channels)
      },
    },
    worktrees: {
      pin: async (_host, _worktree, pinned) => ({ pinned }),
      merged: async () => [],
      checkRemoval: async () => worktrees.check,
      remove: async (_h, w) => {
        worktrees.removals.push(w)
        return await worktrees.remove()
      },
      refs: async (_h, _r, query) => ({
        ...worktrees.refs,
        refs: worktrees.refs.refs.filter((x) => x.includes(query)),
      }),
      create: async (_h, w) => {
        worktrees.calls.push(w)
        return await worktrees.create()
      },
    },
    devices: {
      list: async (hostId) => {
        deviceCalls.push(`list:${hostId}`)
        return deviceLists[hostId] ?? { devices: [], ios: { available: true }, android: { available: true } }
      },
      open: async (hostId, id, o) => {
        deviceCalls.push(`open:${hostId}:${id}${o.phone ? ':phone' : ''}`)
        return { session: `s-${++deviceSession}` }
      },
      shutdown: async (hostId, id) => {
        deviceCalls.push(`shutdown:${hostId}:${id}`)
      },
      connect: (session, handlers) => {
        const c: FakeDeviceConn = { session, handlers, sent: [], closed: false }
        deviceConns.push(c)
        return { send: (i) => void c.sent.push(i), close: () => void (c.closed = true) }
      },
    },
    screen: {
      connect: (hostId, handlers) => {
        const c: FakeScreenConn = { hostId, handlers, sent: [], closed: false }
        screenConns.push(c)
        return { send: (i) => void c.sent.push(i), close: () => void (c.closed = true) }
      },
    },
    listHosts: async () => state.hosts,
    tree: async (hostId) => {
      treeCalls.push(hostId)
      return state.trees[hostId] ?? []
    },
    addHost: async (name) => ({ id: 'new', name, isLocal: false, state: 'connecting' }),
    addLocalHost: async (name) => ({ id: 'local', name, isLocal: true, state: 'connecting' }),
    removeHost: async () => undefined,
    daemon: {
      link: async () => undefined,
      unlink: async () => undefined,
      update: async () => undefined,
      setScreen: async () => undefined,
    },
    adminLock: {
      status: async () => lock.admin,
      setPin: async (pin) => {
        lock.calls.push(`setPin:${pin}`)
        return (lock.admin = { ...lock.admin, pinSet: true })
      },
      clearPin: async () => {
        lock.calls.push('clearPin')
        return (lock.admin = { ...lock.admin, pinSet: false })
      },
      reset: async (id) => {
        lock.calls.push(`reset:${id}`)
        return (lock.admin = {
          ...lock.admin,
          devices: lock.admin.devices.map((d) => (d.id === id ? { ...d, pinLocked: false } : d)),
        })
      },
    },
    unlock: {
      gate,
      status: async () => lock.unlock,
      pin: async (pin) => {
        if (pin === '482913') return gate.save('unlock-token')
        const triesLeft = lock.unlock.triesLeft - 1
        lock.unlock = { ...lock.unlock, triesLeft, pinLocked: triesLeft === 0 }
        throw new ApiFailure({ code: 'pin_wrong', message: 'PIN이 맞지 않다.' })
      },
      passkeyOptions: async () => ({ challenge: 'YWJj', rpId: 'mac.example.ts.net', ids: ['a2V5'] }),
      passkey: async (a) => {
        lock.calls.push(`passkey:${JSON.stringify(a)}`)
        gate.save('unlock-token')
      },
      registerPasskey: async (c) => void lock.calls.push(`register:${JSON.stringify(c)}`),
    },
    cliDevices: {
      list: async () => [],
      install: async () => ({
        code: 'ABCD2345',
        expiresAt: Date.now() + 300_000,
        mac: 'curl -fsS https://mac.example.ts.net:47844/install.sh | sh -s -- ABCD2345',
        windows: '& ([scriptblock]::Create((irm https://mac.example.ts.net:47844/install.ps1))) ABCD2345',
      }),
      setEverywhere: async () => undefined,
      revoke: async () => undefined,
    },
    computer: {
      answer: (id, allow) => computer(`answer ${id} ${allow}`),
      permit: (id) => computer(`permit ${id}`),
      stop: (s) => computer(`stop ${s.hostId}/${s.sessionId}`),
      status: async () => ({ on: false }),
      enable: async () => ({ on: true }),
      disable: async () => ({}),
    },
    send: (m) => {
      sent.push(m)
    },
    onMessage: (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    onReconnect: (fn) => {
      reconnects.add(fn)
      return () => reconnects.delete(fn)
    },
    whoami: async () => ({ kind: 'local' }),
    remote: {
      status: async () => remote.status,
      patch: async (p) => {
        remoteCalls.push(`patch:${JSON.stringify(p)}`)
        remote.status = { ...remote.status, ...p }
        return remote.status
      },
      code: async () => {
        remoteCalls.push('code')
        return { code: 'ABCD2345', expiresAt: Date.now() + 300_000, url: 'https://mac.ts.net:47843/pair?code=ABCD2345' }
      },
      cloudflare: async () => remote.cloudflare,
      patchCloudflare: async (p) => {
        remoteCalls.push(`cf:${JSON.stringify(p)}`)
        if (remote.cloudflareFail) throw new Error(remote.cloudflareFail)
        const { token, ...rest } = p
        const c = { ...remote.cloudflare, ...rest, ...(token ? { tokenSet: true } : {}) }
        remote.cloudflare = c.enabled
          ? { ...c, state: 'ok', url: `https://${c.hostname}`, port: 47802 }
          : { ...c, state: 'off' }
        return remote.cloudflare
      },
      devices: async () => remote.devices,
      revoke: async (id) => {
        remoteCalls.push(`revoke:${id}`)
        remote.devices = remote.devices.filter((d) => d.id !== id)
      },
    },
    review: {
      status: async (_h, _w, fresh) => {
        prCalls.push(`status${fresh ? ':fresh' : ''}`)
        if (pr.fail) throw pr.fail
        return pr.status
      },
      draft: async (_h, _w, base) => pr.drafts[base] ?? { title: '', body: '', commits: null },
      create: async (_h, a) => {
        prCalls.push('create')
        pr.asked = a
        if (pr.created instanceof Error) throw pr.created
        return pr.created
      },
      checks: async () => {
        prCalls.push('checks')
        return { checks: pr.checks }
      },
      check: async () => ({ details: pr.details }),
      rerun: async () => {
        prCalls.push('rerun')
        return { count: 1 }
      },
    },
    git: {
      status: async (hostId, worktreeId) => {
        reads.push(`status:${hostId}/${worktreeId}`)
        return git.status
      },
      history: async () => git.history,
      branches: async () => [
        { name: 'main', kind: 'local', current: true },
        { name: 'feat/x', kind: 'local', current: false },
        { name: 'origin/main', kind: 'remote', current: false },
      ],
      commitDraft: async () => ({ kind: 'disabled' }) as const,
      blame: async () => ({ kind: 'unavailable' }) as const,
      diff: async (_h, _w, path) =>
        path.endsWith('.png')
          ? { kind: 'binary', tooLarge: false }
          : { kind: 'text', original: 'a\nb\n', modified: 'a\nc\n' },
      compare: async (_h, _w, base) => {
        reads.push(`compare:${base ?? ''}`)
        return git.compare ?? { state: 'ready', base: base ?? 'main', mergeBase: OID_A, head: OID_B, files: [] }
      },
      compareDiff: async (_h, _w, a) => {
        reads.push(`compareDiff:${a.oldPath ?? ''}>${a.path}`)
        return { kind: 'text', original: 'a\nb\n', modified: 'a\nc\n' }
      },
      ignored: async (_h, _w, paths) => {
        reads.push(`ignored:${paths.join(',')}`)
        return paths.filter((p) => git.ignored?.includes(p))
      },
      discardable: async () => ({
        files: git.status.changes.filter((c) => !c.conflict).map((c) => ({ ...c, token: `t-${c.path}` })),
      }),
      discard: async (_h, a) => {
        discards.push(a)
        if (git.fail) throw git.fail
        return git.discarded ?? { state: 'discarded', kept: [] }
      },
      resolve: async (_h, a) => {
        git.resolves.push(a)
        if (git.fail) throw git.fail
        return { state: a.force ? 'resolved' : (git.resolved ?? 'resolved') }
      },
      act: async (hostId, worktreeId, action) => {
        if (git.fail) throw git.fail
        gitCalls.push({ hostId, worktreeId, action })
        return { ok: true }
      },
    },
    files: {
      list: async (_h, _w, path) => {
        reads.push(`list:${path}`)
        return path === ''
          ? [
              { name: 'README.md', dir: false, link: false },
              { name: 'docs', dir: true, link: false },
              { name: '.git', dir: false, link: false },
            ]
          : [{ name: 'a.md', dir: false, link: false }]
      },
      read: async (_h, _w, path) => {
        reads.push(`read:${path}`)
        const content = files.disk[path] ?? `# ${path}\n`
        const truncated = path.startsWith('big')
        return { path, content, truncated, size: 9, ...(truncated ? {} : { version: `v:${content}` }) }
      },
      format: async () => ({ kind: 'skipped' }),
      write: async (_h, a) => {
        files.writes.push(a)
        if (files.fail) throw files.fail
        const now = files.disk[a.path] ?? `# ${a.path}\n`
        if (files.missing && !a.recreate) return { state: 'conflict', reason: 'missing' }
        if (!files.missing && a.version !== `v:${now}`) return { state: 'conflict', reason: 'changed' }
        files.disk[a.path] = a.content
        return { state: 'saved', version: `v:${a.content}` }
      },
      create: (_h, { path }) => changeFile(`create ${path}`),
      rename: (_h, { from, to }) => changeFile(`rename ${from} ${to}`),
      remove: (_h, { path, folder }) => changeFile(`remove ${path} ${folder}`),
      find: (_h, _w, query, signal) => files.find(query, signal),
      search: (_h, a, signal) => files.search(a, signal),
    },
    browser: {
      open: async (url) => {
        await browser(`open ${url}`)
        return { id: 'me-p1', url, title: '', loading: true, canGoBack: false }
      },
      openDoc: async (doc) => {
        await browser(`open doc ${doc.path}`)
        return { id: 'me-p1', url: 'pitter-preview://a/', title: '', loading: true, canGoBack: false, doc }
      },
      createProfile: async (name) => {
        await browser(`create profile ${name}`)
        return { id: 'new', name }
      },
      renameProfile: (id, name) => browser(`rename profile ${id} ${name}`),
      deleteProfile: (id) => browser(`delete profile ${id}`),
      switchProfile: (id, to) => browser(`switch ${id} ${to}`),
      navigate: (id, url, _typed, host) =>
        browser(`navigate ${id} ${url}${host && host !== 'h1' ? ` on ${host}` : ''}`),
      act: async (id, a) => {
        await browser(`act ${id} ${JSON.stringify(a)}`)
        return a.do === 'find' ? { active: a.next ? 2 : 1, total: 3 } : {}
      },
      reopen: async () => {
        await browser('reopen')
        return null
      },
      history: async (q, limit) => {
        const text = q.toLowerCase()
        return visits.filter((v) => `${v.title} ${v.url}`.toLowerCase().includes(text)).slice(0, limit)
      },
      forget: async (url) => {
        await browser(`forget ${url ?? 'all'}`)
        visits.splice(0, visits.length, ...(url ? visits.filter((v) => v.url !== url) : []))
      },
      setSearch: (engine) => browser(`search ${engine}`),
      setPrefs: (p) => browser(`prefs ${JSON.stringify(p)}`),
      top: async () => visits.slice(0, 8),
      icon: async () => undefined,
      permissions: async () => permissions,
      setPermission: async ({ origin, kind, allow }) => {
        await browser(`permit ${origin} ${kind} ${allow}`)
        const site = permissions.find((s) => s.origin === origin)
        if (site && allow === null) delete site.answers[kind]
        else if (site && allow !== null) site.answers[kind] = allow
      },
      clearData: () => browser('clear data'),
      importSources: async () => [
        {
          id: 'chrome',
          name: 'Google Chrome',
          profiles: [
            { id: 'Default', name: '나', account: 'me@example.com' },
            { id: 'Profile 1', name: '일' },
          ],
        },
        { id: 'safari', name: 'Safari', profiles: [{ id: 'default', name: 'Safari' }] },
      ],
      importSites: async (source) =>
        source === 'safari'
          ? { sites: [], failed: 'no_access' }
          : { sites: ['github.com', 'example.com', 'linear.app'].map((site, i) => ({ site, cookies: 9 - i })) },
      import: async (a) => {
        await browser(`import ${JSON.stringify(a)}`)
        return {
          ...(a.cookies ? { cookies: { imported: 7, skipped: 1, locked: 2 } } : {}),
          ...(a.history ? { history: { failed: 'busy' } } : {}),
        }
      },
      importFile: async (text, into) => {
        await browser(`import file ${text} ${into}`)
        return { cookies: { imported: 1, skipped: 0, locked: 0 } }
      },
      servers: async (ports) =>
        ports.map((port) => ({ port, url: `http://localhost:${port}/`, title: `서버 ${port}` })),
      download: (id, a) => browser(`download ${id} ${a}`),
      back: (id) => browser(`back ${id}`),
      reload: (id) => browser(`reload ${id}`),
      close: (id) => browser(`close ${id}`),
      reclaim: (id) => browser(`reclaim ${id}`),
      finishSpace: (id) => browser(`finish ${id}`),
      takeSpace: (id, remote) => browser(`take ${id}${remote ? ' remote' : ''}`),
      watch: (pageId, handlers) => {
        const c: FakeScreen = { pageId, handlers, sent: [], closed: false }
        screens.push(c)
        return { send: (m) => void c.sent.push(m), close: () => void (c.closed = true) }
      },
      returnSpace: (id, save) => browser(`return ${id}${save ? ` ${save}` : ''}`),
      answerSpace: (id, ask, allow) => browser(`answer ${id} ${ask} ${allow}`),
      resetLogin: () => browser('reset login'),
      pick: async (id, signal) => {
        await browser(`pick ${id}`)
        return new Promise((ok, no) => {
          picks.push(ok)
          signal.addEventListener('abort', () => {
            browserCalls.push(`cancel ${id}`)
            no(signal.reason as Error)
          })
        })
      },
      pickStep: async (id, s) => {
        await browser(`step ${id} ${s.from} ${s.to}`)
        return steps.shift() ?? null
      },
      mark: async (_id, m) => void marks.push(m),
      send: async (m) => {
        await browser('send')
        elements.push(m)
      },
    },
    push: {
      status: async () => ({ publicKey: 'B' + 'A'.repeat(86), subscribed: ext.pushOn }),
      subscribe: async () => {
        pushCalls.push('subscribe')
        ext.pushOn = true
        return { publicKey: 'B' + 'A'.repeat(86), subscribed: true }
      },
      unsubscribe: async () => {
        pushCalls.push('unsubscribe')
        ext.pushOn = false
        return { publicKey: 'B' + 'A'.repeat(86), subscribed: false }
      },
      test: async () => {
        pushCalls.push('test')
      },
    },
    terminalFile: async (_h, _w, file) => ({ path: `/tmp/pitter/${file.name}` }),
    terminalRunning: async () => ext.running,
    renameTerminal: async (hostId, terminalId, title) => {
      renamed.push({ hostId, terminalId, title })
    },
    holdFile: async (file) => {
      held.push(file)
      if (ext.holdFail) throw ext.holdFail
      return { id: `00000000-0000-4000-8000-00000000000${held.length}` }
    },
    speech,
    linkPreview: async () => null,
    terminalImage: async () => ({ ok: false }),
    chatImage: async () => ({ ok: false }),
    visual: async () => ({ ok: true, html: '<p>그림</p>', isolated: false, links: [] }),
    settings: {
      terminalShell: async () => ({ windows: false, shell: null, provider: 'orca', choices: [] }),
      setTerminalShell: async () => {
        throw new Error('unsupported')
      },
      host: async () => ({ values: {}, writable: [] }),
      history: async () => ({ stats: null }),
      tools: async () => ({ page: 'profiles', items: [] }),
      changeTool: async () => ({ page: 'profiles', items: [] }),
      quick: async () => ({ items: [], agents: [] }),
      changeQuick: async () => ({ items: [], agents: [] }),
      cleanup: async () => {
        throw new Error('no rules')
      },
      cleanupReport: async () => ({ runs: [], running: false, nextRunAt: null }),
      previewCleanup: async () => ({ kept: 0, remove: [] }),
      saveCleanup: async (_, draft) => draft.rules,
      chatPermissions: async () => ({ kind: 'unavailable' }),
      changeChatPermission: async () => {
        throw new Error('unused')
      },
      launchDetails: async (_, agent) => ({ agent, revision: 'a'.repeat(64) }),
      changeLaunchDetails: async () => {
        throw new Error('missing agent')
      },
      launch: async () => ({ defaultAgent: null, canChoose: false, agents: [] }),
      changeLaunch: async () => {
        throw new Error('missing agent')
      },
      projects: async () => [],
      visibility: async () => {
        throw new Error()
      },
      changeVisibility: async () => {
        throw new Error()
      },
      projectHooks: async () => ({
        revision: 'a'.repeat(64),
        fields: { setupRunPolicy: 'ask', commandSourcePolicy: 'auto', setup: '', archive: '' },
      }),
      setupPreview: async () => ({
        command: 'echo setup',
        revision: 'a'.repeat(64),
        approvedSetupHash: 'b'.repeat(64),
      }),
      integrations: async () => ({ ghAccount: null, defaultJiraProject: null, upstream: null }),
      changeBinding: async () => ({ ghAccount: null, defaultJiraProject: null, upstream: null }),
      syncFork: async () => ({ status: 'up-to-date' as const, ahead: 0, behind: 0 }),
      changeHooks: async (_h, edit) => ({ revision: 'b'.repeat(64), fields: edit.fields }),
      gitDefaults: async () => ({ enabled: null }),
      actionCatalog: async (_h, q) => ({
        agent: q.agent,
        origin: 'spec' as const,
        dynamic: true,
        models: [],
        current: null,
      }),
      projectAction: async () => ({ fields: {}, revision: 'a'.repeat(64), boundAgent: false, boundArgs: false }),
      changeAction: async (_id, edit) => ({
        fields: edit.fields,
        revision: 'b'.repeat(64),
        boundAgent: false,
        boundArgs: false,
      }),

      changeProject: async () => {
        throw new Error('missing project')
      },
      changeHost: async () => ({ values: {}, writable: [] }),
      get: async () => ext.settings,
      patch: async (p) => {
        settingsCalls.push(p)
        if (ext.settingsFail) throw ext.settingsFail
        ext.settings = mergeSettings(ext.settings, p)
        return ext.settings
      },
    },
    teams: {
      list: async () => snap(),
      createTeam: async (input) => {
        teamCalls.push(`createTeam:${JSON.stringify(input)}`)
        teams.teams.push({
          id: `t${++nextId}`,
          owns: '',
          memberIds: [],
          leadId: null,
          defaultSpace: null,
          pickUp: 'label',
          workflow: 'review',
          createdAt: nextId,
          ...input,
        })
        return snap()
      },
      patchTeam: async (id, p) => {
        teamCalls.push(`patchTeam:${id}:${JSON.stringify(p)}`)
        teams.teams = teams.teams.map((t) => (t.id === id ? { ...t, ...p } : t))
        return snap()
      },
      deleteTeam: async (id) => {
        teamCalls.push(`deleteTeam:${id}`)
        teams.teams = teams.teams.filter((t) => t.id !== id)
        return snap()
      },
      createMember: async (input) => {
        teamCalls.push(`createMember:${JSON.stringify(input)}`)
        const { teamIds, model, ...rest } = input
        const id = `m${++nextId}`
        teams.members.push({
          id,
          color: '#D0694A',
          role: '',
          personality: DEFAULT_PERSONALITY,
          instructions: '',
          createdAt: nextId,
          ...rest,
          ...(model ? { model } : {}),
        })
        for (const t of teams.teams) if (teamIds?.includes(t.id)) t.memberIds = [...t.memberIds, id]
        return snap()
      },
      patchMember: async (id, p) => {
        teamCalls.push(`patchMember:${id}:${JSON.stringify(p)}`)
        const { teamIds: _t, personality, model, ...rest } = p
        teams.members = teams.members.map((m) =>
          m.id === id
            ? { ...m, ...rest, ...(model ? { model } : {}), personality: { ...m.personality, ...personality } }
            : m,
        )
        return snap()
      },
      patchAssistant: async (p) => {
        teamCalls.push(`patchAssistant:${JSON.stringify(p)}`)
        return snap()
      },
      renewAssistant: async () => {
        teamCalls.push('renewAssistant')
        return snap()
      },
      deleteMember: async (id) => {
        teamCalls.push(`deleteMember:${id}`)
        teams.members = teams.members.filter((m) => m.id !== id)
        return snap()
      },
    },
    calendar: mockCalendar(),
    schedule: mockSchedule(),
    notes: {
      create: async (input) => {
        if (review.fail) throw review.fail
        review.notes.push({ ...input, id: `note-${++nextId}`, state: 'draft', createdAt: nextId })
        return { notes: [...review.notes] }
      },
      edit: async (id, text) => {
        review.notes = review.notes.map((n) => (n.id === id ? { ...n, text, state: 'draft' as const } : n))
        return { notes: [...review.notes] }
      },
      delete: async (id) => {
        review.notes = review.notes.filter((n) => n.id !== id)
        return { notes: [...review.notes] }
      },
    },
    sendToAgent: async (hostId, a) => {
      review.sent.push({ hostId, ...a })
      if (review.fail) throw review.fail
      return { sessionId: 'sessionId' in a.to ? a.to.sessionId : 'sess-new' }
    },
    tickets: {
      list: async () => tsnap(),
      create: async (input) => {
        ticketCalls.push(`createTicket:${JSON.stringify(input)}`)
        const n = Math.max(0, ...tickets.tickets.map((t) => t.number)) + 1
        tickets.tickets.push({
          id: `ticket-${++nextId}`,
          number: n,
          body: '',
          tag: '',
          status: 'todo',
          assigneeId: null,
          link: '',
          order: n,
          createdAt: nextId,
          updatedAt: nextId,
          ...input,
        })
        return tsnap()
      },
      patch: async (id, p) => {
        ticketCalls.push(`patchTicket:${id}:${JSON.stringify(p)}`)
        tickets.tickets = tickets.tickets.map((t) => (t.id === id ? { ...t, ...p } : t))
        return tsnap()
      },
      delete: async (id) => {
        ticketCalls.push(`deleteTicket:${id}`)
        tickets.tickets = tickets.tickets.filter((t) => t.id !== id)
        return tsnap()
      },
    },
    scenes: {
      kit: async () => 'kit',
      load: async (name, n) => {
        sceneCalls.push(`load:${name}:${n}`)
        return { n, settings: { title: name }, place: null, files: {}, credits: [] }
      },
      remove: async (name) => {
        sceneCalls.push(`remove:${name}`)
        return { available: true, scenes: [] }
      },
    },
    knowledge: createMockKnowledge((m) => listeners.forEach((l) => l(m))),
    connections: connections.client,
    remoteFiles: connections.files,
    mail: createMockMail((m) => listeners.forEach((l) => l(m))),
    video: {
      snapshot: async () => {
        if (video.fail) throw video.fail
        return { status: video.snapshot.status, jobs: [...video.snapshot.jobs] }
      },
      check: async (q) => {
        videoCalls.push(`check:${JSON.stringify(q)}`)
        if (video.fail) throw video.fail
        return video.check
      },
      create: async (q) => {
        videoCalls.push(`create:${JSON.stringify(q)}`)
        if (video.fail) throw video.fail
        const job: VideoJob = {
          id: `v${video.snapshot.jobs.length + 1}`,
          kind: q.kind,
          episode: q.episode,
          ...(q.kind === 'render' && q.final ? { final: true } : {}),
          status: 'running',
          createdAt: 100 + video.snapshot.jobs.length,
        }
        video.snapshot.jobs.push(job)
        return job
      },
      cancel: async (id) => {
        videoCalls.push(`cancel:${id}`)
        const job = { ...video.snapshot.jobs.find((j) => j.id === id)!, status: 'canceled' as const }
        video.snapshot.jobs = video.snapshot.jobs.map((j) => (j.id === id ? job : j))
        return job
      },
      link: async (id, name) => {
        videoCalls.push(`link:${id}:${name}`)
        return { url: `http://mac.test/video-file/${id}-${name}`, expiresAt: 9e12 }
      },
    },
    workflows: {
      list: async () => wsnap(),
      remove: async (id) => {
        workflows.workflows = workflows.workflows.filter((w) => w.id !== id)
        return wsnap()
      },
      ensure: async (scope, ownerId, process) => {
        workflowCalls.push(`ensure:${scope}:${ownerId}`)
        if (process || !workflows.workflows.some((w) => !w.process && w.scope === scope && w.ownerId === ownerId))
          workflows.workflows.push({
            id: `wf-${++nextId}`,
            scope,
            ownerId,
            on: false,
            updatedAt: nextId,
            ...(process
              ? { ...process, process: true }
              : workflowTemplate(scope, scope === 'team' ? 'release' : 'routine', [])),
          })
        return wsnap()
      },
      save: async (id, input) => {
        workflowCalls.push(`save:${id}`)
        workflows.workflows = workflows.workflows.map((w) => (w.id === id ? { ...w, ...input } : w))
        return wsnap()
      },
      setOn: async (id, on) => {
        workflowCalls.push(`on:${id}:${on}`)
        const r = await wsnap()
        workflows.workflows = workflows.workflows.map((w) => (w.id === id ? { ...w, on } : w))
        return { ...r, workflows: [...workflows.workflows] }
      },
      run: async (id) => {
        workflowCalls.push(`run:${id}`)
        return wsnap()
      },
      decide: async (runId, option) => {
        workflowCalls.push(`decide:${runId}:${option}`)
        return wsnap()
      },
      cancel: async (runId) => {
        workflowCalls.push(`cancel:${runId}`)
        return wsnap()
      },
    },
    logs: { read: async () => ({ log: '', lines: [] }) },
    machine: {
      ports: async () => ({ ports: [] }),
      stopPort: async () => ({ state: 'stopped' }),
      resources: async () => ({
        memory: { used: 1, total: 2, percent: 50 },
        cores: 1,
        orca: { memory: 1, cpu: 1 },
        worktrees: [],
      }),
      updates: async () => ({ supported: true, updates: [] }),
      runUpdate: async () => ({ state: 'done' }),
    },
    usage: async (hostId, refresh) => {
      usageCalls.push(`${hostId}:${refresh ? 1 : 0}`)
      const u = ext.usage[hostId]
      if (u instanceof Error) throw u
      return u ?? { hostId, engines: [] }
    },
  }
  return {
    files,
    client,
    worktrees,
    discards,
    review,
    pr,
    prCalls,
    lock,
    deviceCalls,
    deviceLists,
    deviceConns,
    screenConns,
    teams,
    teamCalls,
    tickets,
    ticketCalls,
    workflows,
    workflowCalls,
    video,
    videoCalls,
    sceneCalls,
    workflowFail,
    settingsCalls,
    held,
    speech,
    speechCalls,
    set holdFail(v: Error | undefined) {
      ext.holdFail = v
    },
    usageCalls,
    pushCalls,
    browserCalls,
    permissions,
    visits,
    /** 고르기를 끝내는 손과, 채팅에 보낸 요소. */
    picks,
    steps,
    marks,
    elements,
    screens,
    browserFail,
    computerCalls,
    computerFail,
    get settings() {
      return ext.settings
    },
    set settings(v: PitterSettings) {
      ext.settings = v
    },
    get settingsFail() {
      return ext.settingsFail
    },
    set settingsFail(v: Error | undefined) {
      ext.settingsFail = v
    },
    usage: ext.usage,
    renamed,
    set running(v: TerminalRunning) {
      ext.running = v
    },
    sent,
    treeCalls,
    state,
    remote,
    remoteCalls,
    git,
    gitCalls,
    reads,
    emit: (m: ServerMessage) => listeners.forEach((l) => l(m)),
    reconnect: () => reconnects.forEach((l) => l()),
  }
}

export const connectedHost = (over: Partial<HostSummary> = {}): HostSummary => ({
  id: 'h1',
  name: 'MacBook',
  isLocal: true,
  state: 'connected',
  appVersion: '1.4.310',
  verified: true,
  ...over,
})

export const sampleTree: TreeRepo[] = [
  {
    id: 'repo-1',
    name: 'krill',
    worktrees: [
      { id: 'wt-main', branch: 'main', isMain: true, displayName: 'main', terminals: [{ id: 'term-1', title: 'zsh' }] },
      { id: 'wt-tabs', branch: 'feat/desktop-tabs', isMain: false, displayName: 'feat/desktop-tabs', terminals: [] },
    ],
  },
]

export const summary = (over: Partial<AgentSummary> = {}): AgentSummary => ({
  hostId: 'h1',
  sessionId: 's1',
  worktreeId: 'wt-main',
  agent: 'claude',
  status: 'idle',
  title: 'Fix the build',
  lastMessage: 'Done.',
  updatedAt: 1,
  ...over,
})

export const C1 = '1'.repeat(40)
export const C2 = '2'.repeat(40)

export const sampleStatus = (over: Partial<GitStatus> = {}): GitStatus => ({
  branch: 'main',
  head: C1,
  hasUpstream: true,
  ahead: 1,
  behind: 0,
  operation: 'unknown',
  changes: [
    { path: 'docs/a.md', status: 'M', area: 'staged', added: 42, removed: 3 },
    { path: 'docs/b.md', status: 'A', area: 'staged', added: 88 },
  ],
  ...over,
})

export const sampleHistory = (): GitHistory => ({
  hasMore: false,
  commits: [
    {
      id: C1,
      shortId: '1111111',
      parents: [C2],
      subject: 'docs: tidy',
      message: 'docs: tidy',
      time: Date.now(),
      refs: [{ name: 'main', kind: 'head' }],
    },
    {
      id: C2,
      shortId: '2222222',
      parents: [],
      subject: 'init',
      message: 'init',
      time: Date.now() - 3_600_000,
      refs: [{ name: 'origin/main', kind: 'remote' }],
    },
  ],
})
