import { applyChannelAction, DEFAULT_ASSISTANT, emptyChannels } from '@pitter/protocol'
import { mockSchedule, mockCalendar } from './mock-schedule.js'
import type {
  AdminLockStatus,
  AgentItem,
  AgentSummary,
  ClientMessage,
  DeviceSummary,
  HostSummary,
  CloudflareStatus,
  RemoteStatus,
  ServerMessage,
  TreeRepo,
} from '@pitter/protocol'
import { mockImage, mockVisual, type MockChat } from './mock-chat.js'
import { createMockBotTools } from './mock-bot-tools.js'
import { ApiFailure, type PitterClient } from './client.js'
import { createUnlockGate, sendAdmin } from '../admin/unlock.js'
import { createMockDevices } from './mock-device.js'
import { createMockScreen } from './mock-screen.js'
import { createMockGit } from './mock-git.js'
import { createMockReview } from './mock-review.js'
import { createMockWorktrees } from './mock-worktrees.js'
import { createMockSpeech } from './mock-speech.js'
import { mockScenes } from './mock-scenes.js'
import { createMockVideo } from './mock-video.js'
import {
  DEFAULT_PERSONALITY,
  DEFAULT_SETTINGS,
  mergeSettings,
  unrunnable,
  workflowTemplate,
  type HostUsage,
  type PitterSettings,
  type Member,
  type Team,
  type TeamsSnapshot,
  type Ticket,
  type Workflow,
  type ReviewNote,
  type WorkflowRun,
  type WorkflowsSnapshot,
} from '@pitter/protocol'

/** 시안 4.9절 값. 리셋 시각은 지금 기준으로 만든다. */
function mockUsage(hostId: string): HostUsage {
  const now = Date.now()
  const w = (kind: 'session' | 'weekly', usedPercent: number, inMin: number, resetText?: string) => ({
    kind,
    usedPercent,
    resetsAt: now + inMin * 60_000,
    ...(resetText ? { resetText } : {}),
  })
  if (hostId === 'mac')
    return {
      hostId,
      engines: [
        {
          engine: 'claude',
          status: 'ok',
          plan: 'max_5x',
          windows: [w('session', 62, 72), w('weekly', 41, 4000, 'Thu 9:00 AM')],
        },
        {
          engine: 'codex',
          status: 'ok',
          plan: 'pro',
          windows: [w('session', 28, 180), w('weekly', 55, 5000, 'Fri 12:00 AM')],
        },
        { engine: 'antigravity', status: 'ok', windows: [w('session', 26, 200), w('weekly', 17, 6000)] },
        { engine: 'gemini', status: 'ok', plan: 'free', windows: [w('session', 34, 600), w('weekly', 12, 9000)] },
      ],
    }
  return {
    hostId,
    engines: [
      { engine: 'claude', status: 'ok', plan: 'max_20x', windows: [w('weekly', 23, 4000, 'Thu 8:00 AM')] },
      { engine: 'codex', status: 'error', error: 'GET usage failed: 401 Unauthorized', windows: [] },
    ],
  }
}

import { mockLogs } from './mock-logs.js'
import { mockMachine } from './mock-machine.js'
// 화면 확인용 가짜 서버(?mock=1). 시안 비교 캡처에 쓰는 예시 데이터.
const hosts: HostSummary[] = [
  {
    id: 'mac',
    name: 'MacBook',
    isLocal: true,
    state: 'connected',
    terminalLaunch: 'draft-and-submit',
    appVersion: '1.4.310',
    verified: true,
  },
  {
    id: 'mini',
    name: 'Mac mini',
    isLocal: false,
    state: 'connected',
    appVersion: '1.4.295',
    verified: true,
    daemon: {
      state: 'connected',
      terminals: false,
      screen: { enabled: true, permission: { screen: true, input: false } },
    },
  },
  {
    id: 'win',
    name: 'Windows PC',
    isLocal: false,
    state: 'connected',
    appVersion: '1.4.314',
    verified: true,
    daemon: { state: 'connected', update: 'available' },
  },
]
const trees: Record<string, TreeRepo[]> = {
  mac: [
    {
      id: 'krill',
      name: 'krill',
      worktrees: [
        {
          id: 'k-main',
          rootPath: '/project',
          branch: 'main',
          isMain: true,
          displayName: 'main',
          terminals: [{ id: 't1', title: 'zsh · st' }],
        },
        {
          id: 'k-1',
          branch: 'docs/release-0.3.1-result',
          isMain: false,
          displayName: 'docs/release-0.3.1-result',
          terminals: [],
        },
        {
          id: 'k-2',
          branch: 'feat/krill-desktop-workspace',
          isMain: false,
          displayName: 'feat/krill-desktop-workspace',
          terminals: [{ id: 't2', title: 'cargo build' }],
        },
        {
          id: 'k-3',
          branch: 'feat/desktop-tabs',
          isMain: false,
          displayName: 'feat/desktop-tabs',
          terminals: [],
          parentId: 'k-2',
          pinned: true,
        },
      ],
    },
  ],
  mini: [
    {
      id: 'st',
      name: 'st',
      worktrees: [{ id: 's-main', branch: 'master', isMain: true, displayName: 'master', terminals: [] }],
    },
  ],
  win: [
    {
      id: 'app',
      name: 'app',
      worktrees: [
        {
          id: 'w-main',
          branch: 'main',
          isMain: true,
          displayName: 'main',
          terminals: [
            { id: 'krill:w1', title: 'PowerShell' },
            { id: 'krill:w2', title: 'pnpm test', ended: true },
          ],
        },
      ],
    },
    {
      id: 'krill',
      name: 'krill',
      kind: 'krill',
      worktrees: [
        {
          id: 'krill:old',
          branch: '',
          isMain: false,
          displayName: 'old',
          terminals: [{ id: 'krill:w3', title: 'claude' }],
        },
      ],
    },
  ],
}

const sessions: AgentSummary[] = [
  {
    hostId: 'mac',
    sessionId: 'a1',
    worktreeId: 'k-1',
    agent: 'claude',
    status: 'working',
    title: 'Summarize the 0.3.1 release notes',
    lastMessage: 'Reading git log v0.3.0..v0.3.1',
    model: 'opus',
    effort: 'medium',
    updatedAt: 2,
  },
  {
    hostId: 'mini',
    sessionId: 'a2',
    worktreeId: 's-main',
    agent: 'codex',
    status: 'attention',
    title: 'Fix flaky upload test',
    lastMessage: 'Allow running pnpm test?',
    updatedAt: 1,
  },
]
/** 시안 2.3절 티켓. 담당은 mockTeams의 팀원 id(m1 서하 … m6 지안). */
function mockTickets(): Ticket[] {
  const k = (
    number: number,
    title: string,
    tag: string,
    assigneeId: string | null,
    status: Ticket['status'],
    order: number,
    link = '',
  ): Ticket => ({
    id: `k${number}`,
    number,
    title,
    body: '',
    tag,
    status,
    assigneeId,
    link,
    order,
    createdAt: number,
    updatedAt: number,
  })
  return [
    k(40, 'Record 0.3.1 release notes and Mac mini · file server install results', 'Release', 'm1', 'progress', 0),
    k(42, 'Clean up crate dependencies', 'GUI', 'm4', 'progress', 1),
    k(44, 'Hands-on Windows check for orchestration tier slots', 'Windows', 'm5', 'progress', 2),
    k(41, 'Verify open hands-on items in GUI plans 1·3–7', 'GUI', null, 'todo', 0),
    k(45, 'Editor plan 5 — hands-on check of repo search · replace', 'Editor', null, 'todo', 1),
    k(46, 'Review and tidy wiki branches · bundles', 'Wiki', 'm6', 'todo', 2),
    k(43, 'Review desktop 3b results', 'GUI', 'm3', 'review', 0, 'PR #52'),
    k(37, 'Find MSVC runtime DLLs recursively', 'Windows', 'm2', 'done', 0),
    k(38, 'Record desktop 3b results', 'GUI', 'm3', 'done', 1),
  ]
}

/** 시안 2.3절 팀·팀원. 서하·도윤은 위 세션에 묶는다. */
function mockTeams(): TeamsSnapshot {
  const p = DEFAULT_PERSONALITY
  const m = (
    id: string,
    name: string,
    color: string,
    role: string,
    engine: Member['engine'],
    extra: Partial<Member> = {},
  ): Member => ({
    id,
    name,
    color,
    role,
    engine,
    personality: p,
    instructions: `You are ${name}.`,
    createdAt: Number(id.slice(1)),
    ...extra,
  })
  const members = [
    m('m1', '서하', '#D0694A', 'Release manager', 'claude', {
      session: { hostId: 'mac', worktreeId: 'k-1', sessionId: 'a1' },
    }),
    m('m2', '태오', '#4B76D1', 'Build engineer', 'claude'),
    m('m3', '하린', '#348F63', 'QA', 'gemini'),
    m('m4', '민재', '#8455C9', 'Backend developer', 'claude'),
    m('m5', '도윤', '#5B6675', 'Windows engineer', 'codex', {
      session: { hostId: 'mini', worktreeId: 's-main', sessionId: 'a2' },
    }),
    m('m6', '지안', '#B8507A', 'Docs reviewer', 'claude'),
  ]
  const t = (id: string, name: string, color: Team['color'], memberIds: string[], leadId: string): Team => ({
    id,
    name,
    color,
    owns: '',
    memberIds,
    leadId,
    defaultSpace: { hostId: 'mac', worktreeId: 'k-main' },
    pickUp: 'label',
    workflow: 'review',
    createdAt: Number(id.slice(1)),
  })
  return {
    teams: [
      t('t1', 'Release', 'purple', ['m1', 'm2', 'm3'], 'm1'),
      t('t2', 'Platform', 'blue', ['m4', 'm5'], 'm4'),
      t('t3', 'Docs', 'green', ['m6'], 'm6'),
    ],
    members,
  }
}

const conversation: AgentItem[] = [
  {
    id: 'u1',
    revision: 1,
    kind: 'user',
    text: 'Summarize the 0.3.1 release notes and list the plans that landed in main',
  },
  {
    id: 'a1',
    revision: 1,
    kind: 'assistant',
    text: 'Summarized from tag v0.3.1 (e3fa6b8d). Four crates and nine plans are in main.',
  },
  { id: 't1', revision: 1, kind: 'tool', tool: { name: 'Bash', input: 'git log v0.3.0..v0.3.1', state: 'completed' } },
  {
    id: 'a2',
    revision: 1,
    kind: 'assistant',
    text: 'Items still needing hands-on checks are filed as KRL-41 and KRL-44 on the right.',
  },
]

/** 시안 4.11·4.12의 견본 워크플로우와 실행 기록(#12 In progress, #11 Done, #10 Needs you). */
function mockWorkflows(members: Member[]): WorkflowsSnapshot {
  const people = (ids: string[]) => ids.flatMap((id) => members.filter((m) => m.id === id))
  const now = Date.now()
  const release: Workflow = {
    id: 'wf-release',
    scope: 'team',
    ownerId: 't1',
    on: true,
    updatedAt: now,
    ...workflowTemplate('team', 'release', people(['m1', 'm2', 'm3'])),
  }
  const routine: Workflow = {
    id: 'wf-routine',
    scope: 'member',
    ownerId: 'm1',
    on: true,
    updatedAt: now,
    ...workflowTemplate('member', 'routine', people(['m1', 'm6'])),
  }
  const run = (over: Partial<WorkflowRun> & Pick<WorkflowRun, 'id' | 'workflowId' | 'number'>): WorkflowRun => ({
    trigger: 'KRL-40 · status',
    ticketId: 'k40',
    status: 'done',
    steps: {},
    startedAt: now,
    ...over,
  })
  return {
    workflows: [release, routine],
    runs: [
      run({
        id: 'run-10',
        workflowId: 'wf-release',
        number: 10,
        status: 'waiting',
        steps: { n1: 'done', n2: 'done', n3: 'done', n4: 'done', n5: 'done', n6: 'waiting' },
        need: { nodeId: 'n6', prompt: 'Approve the release?', options: ['Approve', 'Reject'] },
        startedAt: now - 2 * 3600_000,
      }),
      run({
        id: 'run-11',
        workflowId: 'wf-release',
        number: 11,
        steps: Object.fromEntries(release.nodes.map((n) => [n.id, 'done'])),
        startedAt: now - 26 * 3600_000,
        endedAt: now - 26 * 3600_000 + 18 * 60_000,
      }),
      run({
        id: 'run-12',
        workflowId: 'wf-release',
        number: 12,
        status: 'running',
        steps: { n1: 'done', n2: 'running' },
        startedAt: now - 4 * 60_000,
      }),
      run({
        id: 'run-r3',
        workflowId: 'wf-routine',
        number: 3,
        status: 'running',
        trigger: 'KRL-44 · assigned',
        ticketId: 'k44',
        steps: { a1: 'done', a2: 'done', a3: 'running' },
        startedAt: now - 6 * 60_000,
      }),
    ],
  }
}

/** device=true면 등록한 폰처럼 보인다(?mock=1&device=1). */
/** 가짜 VAPID 공개키(65바이트). */
const MOCK_VAPID = 'B' + 'A'.repeat(86)

/** 가짜 서버의 원격 관리 PIN. */
const MOCK_PIN = '123456'

export function createMockClient(device = false, chat?: MockChat): PitterClient {
  let waitingPane: string | undefined
  const launched = new Map<string, string>()
  const started = new Map<string, { text: string; model?: string; effort?: string }>()
  const quick = new Map<string, import('@pitter/protocol').SavedQuickCommand[]>()
  const listeners = new Set<(m: ServerMessage) => void>()
  let n = 10
  const watches = new Map<string, ReturnType<typeof setTimeout>>()
  const terminalOptions = new Map<string, { model: string; effort: string }>()
  const heldNames = new Map<string, string>()
  const publishedAt = new Map<string, number>()
  const stopped = new Set<string>()
  const terminalChats = new Map<string, AgentItem[]>()
  let queue = chat?.queue
  let settings: PitterSettings = DEFAULT_SETTINGS
  let teams = mockTeams()
  let channels = emptyChannels()
  applyChannelAction(
    channels,
    {
      kind: 'room',
      room: {
        name: 'release',
        leadId: 'm1',
        participants: ['m1', 'm2', 'm3'].map((memberId) => ({ memberId, ref: { hostId: 'mac', worktreeId: 'k-1' } })),
      },
    },
    teams.members,
  )
  let tickets = mockTickets()
  let ticketNo = 47
  let notes: ReviewNote[] = []
  const noteSnap = (next: ReviewNote[]) => {
    notes = next
    emit({ v: 1, type: 'notes.changed', notes })
    return { notes }
  }
  let flows = mockWorkflows(teams.members)
  const flowSnap = (next: WorkflowsSnapshot = flows) => {
    flows = next
    emit({ v: 1, type: 'workflows.changed', ...flows })
    return { workflows: [...flows.workflows], runs: [...flows.runs] }
  }
  const patchRun = (id: string, f: (r: WorkflowRun) => WorkflowRun) =>
    flowSnap({ ...flows, runs: flows.runs.map((r) => (r.id === id ? f(r) : r)) })
  const ticketSnap = () => {
    const snap = { tickets: [...tickets] }
    emit({ v: 1, type: 'tickets.changed', ...snap })
    return snap
  }
  let remote: RemoteStatus = {
    enabled: true,
    url: 'https://krill-mac.example.ts.net:47843',
    tailscale: 'ok',
    keepPhoneSize: false,
    restoreMinutes: 5,
  }
  let cloudflare: CloudflareStatus = { enabled: false, tokenSet: false, state: 'off' }
  let devices: DeviceSummary[] = [{ id: 'd1', name: 'iPhone', createdAt: 1, lastSeenAt: 1 }]
  const emit = (m: ServerMessage) => setTimeout(() => listeners.forEach((l) => l(m)), 0)
  const scenes = mockScenes(emit)
  let pushOn = false
  let adminLock: AdminLockStatus = { pinSet: true, devices: [] }
  let triesLeft = 5
  const controlledHosts = new Set(['mac'])
  let permission = 'ask'
  const gate = createUnlockGate(sessionStorage)
  /** 폰으로 열면(?device=1) 서버처럼 잠금을 풀어야 관리 기능이 된다. */
  const admin = <T>(run: () => T) =>
    sendAdmin(gate, async () => {
      if (device && !gate.token()) throw new ApiFailure({ code: 'locked', message: '잠겼다.' })
      return run()
    })
  const files = createMockGit(!!chat?.cwd)
  return {
    ...files,
    review: createMockReview(files.git),
    devices: createMockDevices(),
    screen: createMockScreen(),
    visual: async (_h, _s, file) => mockVisual(file),
    terminalImage: async (_host, key, index) => (key.startsWith('mock-image-') ? mockImage(index) : { ok: false }),
    chatImage: async (_h, _s, _item, index) => mockImage(index),
    holdFile: async (file) => {
      const id = crypto.randomUUID()
      heldNames.set(id, file.name)
      return { id }
    },
    terminalFile: async (_h, _w, file) => ({ path: `/tmp/pitter/${file.name}` }),
    terminalRunning: async () => ({ state: 'running', program: 'node' }),
    renameTerminal: async () => undefined,
    speech: createMockSpeech(),
    worktrees: createMockWorktrees(trees, emit, admin),
    settings: {
      get: async () => settings,
      patch: async (p) => (settings = mergeSettings(settings, p)),
    },
    // 시안 화면에는 데스크톱 통로가 없어 브라우저 탭이 생기지 않는다.
    browser: {
      open: async (url) => ({ id: 'me-p1', url, title: '', loading: false, canGoBack: false }),
      navigate: async () => {},
      back: async () => {},
      reload: async () => {},
      close: async () => {},
      finishSpace: async () => {},
      takeSpace: async () => {},
      watch: () => ({ send: () => {}, close: () => {} }),
      returnSpace: async () => {},
      answerSpace: async () => {},
      pick: async () => null,
      send: async () => {},
      resetLogin: async () => {},
    },
    push: {
      // 가짜 API: 구독만 기억한다(실제 푸시는 보내지 않는다).
      status: async () => ({ publicKey: MOCK_VAPID, subscribed: pushOn }),
      subscribe: async () => ({ publicKey: MOCK_VAPID, subscribed: (pushOn = true) }),
      unsubscribe: async () => ({ publicKey: MOCK_VAPID, subscribed: (pushOn = false) }),
      test: async () => {},
    },
    usage: async (hostId) => mockUsage(hostId),
    scenes: scenes.client,
    video: createMockVideo(emit),
    logs: mockLogs(),
    machine: mockMachine(),
    workflows: {
      list: async () => flows,
      remove: async (id) => flowSnap({ ...flows, workflows: flows.workflows.filter((w) => w.id !== id) }),
      ensure: async (scope, ownerId, process) => {
        if (!process && flows.workflows.some((w) => !w.process && w.scope === scope && w.ownerId === ownerId))
          return flows
        const team = teams.teams.find((x) => x.id === ownerId)
        const ids = scope === 'team' ? (team?.memberIds ?? []) : [ownerId]
        const people = ids.flatMap((id) => teams.members.filter((m) => m.id === id))
        const wf: Workflow = {
          id: `wf-${++n}`,
          scope,
          ownerId,
          on: false,
          updatedAt: Date.now(),
          ...(process
            ? { ...process, process: true }
            : workflowTemplate(scope, scope === 'team' ? (team?.workflow ?? 'blank') : 'routine', people)),
        }
        return flowSnap({ ...flows, workflows: [...flows.workflows, wf] })
      },
      save: async (id, input) =>
        flowSnap({
          ...flows,
          workflows: flows.workflows.map((w) =>
            w.id === id ? { ...w, ...input, on: w.on && unrunnable(input).length === 0, updatedAt: Date.now() } : w,
          ),
        }),
      setOn: async (id, on) => {
        const bad = unrunnable(flows.workflows.find((w) => w.id === id) ?? { nodes: [] })
        if (on && bad.length)
          throw new ApiFailure({
            code: 'bad_request',
            message: `아직 실행할 수 없는 노드가 있다: ${bad.map((x) => `${x.id}(${x.kind})`).join(', ')}`,
          })
        return flowSnap({ ...flows, workflows: flows.workflows.map((w) => (w.id === id ? { ...w, on } : w)) })
      },
      run: async (id) => {
        const wf = flows.workflows.find((w) => w.id === id)!
        const number = Math.max(0, ...flows.runs.filter((r) => r.workflowId === id).map((r) => r.number)) + 1
        const first = wf.nodes[0]?.id
        const run: WorkflowRun = {
          id: `run-${++n}`,
          workflowId: id,
          number,
          trigger: 'Manual run',
          ticketId: null,
          status: 'running',
          steps: first ? { [first]: 'done' } : {},
          startedAt: Date.now(),
        }
        return flowSnap({ ...flows, runs: [...flows.runs, run] })
      },
      decide: async (runId, option) =>
        patchRun(runId, (r) => {
          const { need, ...rest } = r
          return {
            ...rest,
            status: 'done',
            steps: { ...r.steps, ...(need ? { [need.nodeId]: 'done' } : {}) },
            trigger: `${r.trigger} · ${option}`,
          }
        }),
      cancel: async (runId) =>
        patchRun(runId, (r) => {
          const { need: _n, ...rest } = r
          return { ...rest, status: 'canceled', endedAt: Date.now() }
        }),
    },
    calendar: mockCalendar(),
    schedule: mockSchedule(),
    notes: {
      create: async (input) =>
        noteSnap([...notes, { ...input, id: `n${notes.length}-${Date.now()}`, state: 'draft', createdAt: Date.now() }]),
      edit: async (id, text) => noteSnap(notes.map((x) => (x.id === id ? { ...x, text, state: 'draft' as const } : x))),
      delete: async (id) => noteSnap(notes.filter((x) => x.id !== id)),
    },
    sendToAgent: async (_h, a) => {
      noteSnap(notes.map((x) => (a.notes.some((s) => s.id === x.id) ? { ...x, state: 'sent' as const } : x)))
      return { sessionId: 'sessionId' in a.to ? a.to.sessionId : 's1' }
    },
    tickets: {
      list: async () => ({ tickets }),
      create: async (input) => {
        const at = Date.now()
        const status = input.status ?? 'todo'
        tickets = [
          ...tickets,
          {
            id: `k${ticketNo}`,
            number: ticketNo++,
            title: input.title,
            body: input.body ?? '',
            tag: input.tag ?? '',
            status,
            assigneeId: input.assigneeId ?? null,
            link: input.link ?? '',
            order: tickets.filter((t) => t.status === status).length,
            createdAt: at,
            updatedAt: at,
          },
        ]
        return ticketSnap()
      },
      patch: async (id, p) => {
        tickets = tickets.map((t) => (t.id === id ? { ...t, ...p, updatedAt: Date.now() } : t))
        return ticketSnap()
      },
      delete: async (id) => {
        tickets = tickets.filter((t) => t.id !== id)
        return ticketSnap()
      },
    },
    botTools: createMockBotTools(teams.members[0]?.id),
    channels: {
      skills: async () => [{ name: 'video-qa', description: '영상 품질 검수' }],
      list: async (revision) => (revision === channels.revision ? null : structuredClone(channels)),
      act: async (action) => {
        const next = structuredClone(channels)
        applyChannelAction(next, action, teams.members, teams.teams)
        for (const r of next.runs.filter((r) => r.state === 'queued')) {
          const msg = next.messages.find((x) => x.id === r.messageId)!
          const m = teams.members.find((x) => x.id === r.memberId)!
          if (r.ref) {
            let binding = next.sessions.find((x) => x.threadId === msg.threadId && x.memberId === m.id)
            if (!binding) {
              binding = {
                ...r.ref,
                sessionId: crypto.randomUUID(),
                threadId: msg.threadId,
                roomId: msg.roomId,
                memberId: m.id,
                agent: m.engine,
              }
              next.sessions.push(binding)
            }
            r.sessionId = binding.sessionId
          }
          r.state = 'done'
          next.messages.push({
            id: crypto.randomUUID(),
            author: m.id,
            name: m.name,
            threadId: msg.threadId,
            roomId: msg.roomId,
            text: '[Mock] ' + m.name + ' · ' + msg.text,
            at: Date.now(),
            targets: [],
            runId: r.id,
          })
        }
        channels = next
        return structuredClone(channels)
      },
    },
    teams: {
      list: async () => teams,
      createTeam: async (input) => {
        const id = `t${Date.now()}`
        teams = {
          ...teams,
          teams: [
            ...teams.teams,
            {
              id,
              owns: '',
              memberIds: [],
              leadId: null,
              defaultSpace: null,
              pickUp: 'label',
              workflow: 'review',
              createdAt: Date.now(),
              ...input,
            },
          ],
        }
        return teams
      },
      patchTeam: async (id, p) =>
        (teams = { ...teams, teams: teams.teams.map((t) => (t.id === id ? { ...t, ...p } : t)) }),
      deleteTeam: async (id) => (teams = { ...teams, teams: teams.teams.filter((t) => t.id !== id) }),
      createMember: async (input) => {
        const { teamIds, model, ...rest } = input
        const id = `m${Date.now()}`
        teams = {
          teams: teams.teams.map((t) => (teamIds?.includes(t.id) ? { ...t, memberIds: [...t.memberIds, id] } : t)),
          members: [
            ...teams.members,
            {
              id,
              color: '#D0694A',
              role: '',
              personality: DEFAULT_PERSONALITY,
              instructions: '',
              createdAt: Date.now(),
              ...rest,
              ...(model ? { model } : {}),
            },
          ],
        }
        return teams
      },
      patchMember: async (id, p) => {
        const { teamIds, personality, model, ...rest } = p
        teams = {
          ...teams,
          teams: teamIds
            ? teams.teams.map((t) => ({
                ...t,
                memberIds: teamIds.includes(t.id)
                  ? [...new Set([...t.memberIds, id])]
                  : t.memberIds.filter((x) => x !== id),
              }))
            : teams.teams,
          members: teams.members.map((m) =>
            m.id === id
              ? { ...m, ...rest, ...(model ? { model } : {}), personality: { ...m.personality, ...personality } }
              : m,
          ),
        }
        return teams
      },
      patchAssistant: async ({ personality, model, effort, ...rest }) => {
        const now = teams.assistantBot ?? DEFAULT_ASSISTANT
        const picked = { ...now, ...rest, personality: { ...now.personality, ...personality } }
        if (model !== undefined) picked.model = model ?? undefined
        if (effort !== undefined) picked.effort = effort ?? undefined
        return (teams = { ...teams, assistantBot: picked })
      },
      renewAssistant: async () => {
        const { assistant, assistantPast = [], ...rest } = teams
        return (teams = assistant ? { ...rest, assistantPast: [assistant, ...assistantPast] } : teams)
      },
      deleteMember: async (id) => {
        // 서버처럼 그 팀원의 티켓을 미배정으로 돌린다.
        if (tickets.some((t) => t.assigneeId === id)) {
          tickets = tickets.map((t) => (t.assigneeId === id ? { ...t, assigneeId: null } : t))
          ticketSnap()
        }
        return (teams = {
          teams: teams.teams.map((t) => ({
            ...t,
            memberIds: t.memberIds.filter((x) => x !== id),
            leadId: t.leadId === id ? null : t.leadId,
          })),
          members: teams.members.filter((m) => m.id !== id),
        })
      },
    },
    listHosts: async () => hosts,
    tree: async (id) => trees[id] ?? [],
    addHost: (name) => admin(() => ({ id: `x${++n}`, name, isLocal: false, state: 'connecting' })),
    addLocalHost: async (name) => ({ id: 'mac', name, isLocal: true, state: 'connected' }),
    removeHost: async () => undefined,
    adminLock: {
      status: async () => adminLock,
      setPin: async () => (adminLock = { ...adminLock, pinSet: true }),
      clearPin: async () => (adminLock = { ...adminLock, pinSet: false }),
      reset: async () => adminLock,
    },
    unlock: {
      gate,
      status: async () => ({ pinSet: true, pinLocked: triesLeft === 0, triesLeft, passkey: false }),
      pin: async (pin) => {
        if (triesLeft > 0 && pin === MOCK_PIN) return gate.save('mock')
        triesLeft = Math.max(0, triesLeft - 1)
        throw new ApiFailure({ code: 'pin_wrong', message: 'PIN이 맞지 않다.' })
      },
      passkeyOptions: async () => ({ challenge: 'bW9jaw', rpId: location.hostname, ids: [] }),
      passkey: async () => gate.save('mock'),
      registerPasskey: async () => undefined,
    },
    daemon: {
      link: () => admin(() => undefined),
      unlink: () => admin(() => undefined),
      update: () => admin(() => undefined),
      // 데몬이 알려 주듯 바로 기기 요약을 바꿔 보낸다.
      setScreen: (hostId, enabled) =>
        admin(() => {
          const i = hosts.findIndex((h) => h.id === hostId)
          const host = hosts[i]
          if (!host?.daemon?.screen) return
          hosts[i] = { ...host, daemon: { ...host.daemon, screen: { ...host.daemon.screen, enabled } } }
          emit({ v: 1, type: 'hosts.changed', hosts: [...hosts] })
        }),
    },
    cliDevices: {
      list: () => admin(() => []),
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
      answer: async () => undefined,
      permit: async () => undefined,
      stop: async () => undefined,
      status: (id) =>
        admin(() => {
          const on = controlledHosts.has(id)
          return on || id === 'mac'
            ? { on }
            : { on, pair: 'orca pair --address 100.64.0.2 --grant-desktop-control --json' }
        }),
      enable: (id) =>
        admin(() => {
          controlledHosts.add(id)
          return { on: true }
        }),
      disable: (id) =>
        admin(() => {
          controlledHosts.delete(id)
          return {}
        }),
    },
    send: (m: ClientMessage) => {
      if (m.type === 'agent.skills')
        emit({
          ...m,
          type: 'agent.skillsResult',
          catalog: {
            pending: false,
            commands: [
              {
                kind: 'skill',
                name: m.agent === 'codex' ? 'review-ui' : 'studio:review-ui',
                description: 'Check accessibility',
              },
            ],
          },
        })
      if (m.type === 'agent.commands')
        emit({
          ...m,
          type: 'agent.commandsResult',
          catalog: {
            pending: false,
            commands: [
              { kind: 'command', name: 'compact', argumentHint: '[focus]', description: 'Summarize the conversation' },
              { kind: 'command', name: 'review', description: 'Review changes' },
              { kind: 'skill', name: 'review-ui', displayName: 'UI 검토', description: 'Check accessibility' },
              { kind: 'skill', name: 'issue', mcp: true, unavailableReason: 'Sign in first' },
            ],
          },
        })
      if (m.type === 'agent.toolOutput')
        emit({ ...m, type: 'agent.toolResult', output: { text: 'Ready' + 'a'.repeat(5992) + 'END' } })
      if (m.type === 'agent.older' && chat?.paged) {
        const start = Math.max(0, m.cursor.sequence - chat.paged)
        emit({
          v: 1,
          type: 'agent.olderPage',
          hostId: m.hostId,
          sessionId: m.sessionId,
          reqId: m.reqId,
          items: chat.items.slice(start, m.cursor.sequence).map((i) => ({ ...i, historical: true as const })),
          ...(start ? { older: { epoch: 'mock', sequence: start } } : {}),
        })
      }
      if (m.type === 'agent.launchTerminal') {
        const terminalId = 'launch-' + m.reqId
        launched.set(
          terminalId,
          [m.agent, m.model, m.effort, m.agent === 'claude' ? 'draft' : 'submit', m.text].filter(Boolean).join(' '),
        )
        emit({
          v: 1,
          type: 'agent.terminalLaunched',
          hostId: m.hostId,
          reqId: m.reqId,
          terminalId,
          delivered: !!chat?.echoInput,
        })
      }
      if (m.type === 'agent.create' && chat?.echoInput) {
        const sessionId = 'quick-' + m.reqId
        started.set(sessionId, {
          text: m.text,
          ...(m.model ? { model: m.model } : {}),
          ...(m.effort ? { effort: m.effort } : {}),
        })
        emit({ v: 1, type: 'agent.created', hostId: m.hostId, sessionId, reqId: m.reqId })
      }
      if (m.type === 'agent.attach' && started.has(m.sessionId)) {
        emit({
          v: 1,
          type: 'agent.snapshot',
          hostId: m.hostId,
          sessionId: m.sessionId,
          items: [{ kind: 'user', revision: 1, id: 'first', text: started.get(m.sessionId)!.text }],
          working: false,
        })
        return
      }
      if (m.type === 'agent.attach')
        emit({
          v: 1,
          type: 'agent.snapshot',
          hostId: m.hostId,
          sessionId: m.sessionId,
          ...(chat?.paged
            ? {
                items: chat.items.slice(-chat.paged),
                working: false,
                older: { epoch: 'mock', sequence: chat.items.length - chat.paged },
              }
            : (chat ?? { items: conversation, working: true })),
          ...(queue ? { queue } : {}),
        })
      if (m.type === 'agent.options')
        emit({
          v: 1,
          type: 'agent.optionsResult',
          reqId: m.reqId,
          models: [
            {
              id: 'opus',
              label: 'Opus 5.5',
              isDefault: true,
              defaultEffort: 'medium',
              efforts: [
                { value: 'low', label: 'Low' },
                { value: 'medium', label: 'Medium' },
                { value: 'high', label: 'High' },
              ],
            },
            { id: 'sonnet', label: 'Sonnet 5.5', isDefault: false, efforts: [] },
            ...(chat?.claudeTerminal ? [{ id: 'haiku', label: 'Haiku', isDefault: false, efforts: [] }] : []),
          ],
          current: {
            model: (m.sessionId && started.get(m.sessionId)?.model) || 'opus',
            effort: (m.sessionId && started.get(m.sessionId)?.effort) || 'medium',
            permissionMode: permission,
          },
          permissionModes: ['ask', 'accept-edits', 'auto', 'full-access'],
        })
      if (m.type === 'agent.setOption' && m.key === 'permissionMode') permission = m.value
      if (m.type === 'agent.approve') {
        const item = chat?.items.find((i) => i.id === m.itemId && i.revision === m.revision)
        if (item?.approval?.state === 'pending' && item.approval.options.some((o) => o.id === m.optionId)) {
          const approval = { ...item.approval, state: 'resolved' as const, selected: m.optionId }
          emit({
            v: 1,
            type: 'agent.items',
            hostId: m.hostId,
            sessionId: m.sessionId,
            items: [{ ...item, revision: item.revision + 1, approval }],
            removed: [],
          })
          if (m.reqId) emit({ v: 1, type: 'agent.done', reqId: m.reqId })
        }
      }
      if (m.type === 'agent.answer') {
        const asked = (chat?.items ?? conversation).find((i) => i.id === m.itemId)
        emit({ v: 1, type: 'agent.done', reqId: m.reqId })
        if (asked?.ask) {
          const ask = { ...asked.ask, state: 'resolved' as const, answers: m.answers }
          const items = [{ ...asked, revision: m.revision + 1, ask }]
          emit({ v: 1, type: 'agent.items', hostId: m.hostId, sessionId: m.sessionId, items, removed: [] })
        }
      }
      if (m.type === 'agent.queue' && queue) {
        const a = m.action
        if (a.op === 'resume') queue = { ...queue, paused: false }
        else if (a.op === 'edit')
          queue = {
            ...queue,
            messages: queue.messages.map((x) =>
              x.id === a.messageId ? { ...x, text: a.text, version: `${x.version}+` } : x,
            ),
          }
        else {
          const messages = queue.messages.filter((x) => x.id !== a.messageId)
          const moving = queue.messages.find((x) => x.id === a.messageId)
          if (a.op === 'move' && moving)
            messages.splice(messages.findIndex((x) => x.id === a.anchorId) + (a.side === 'after' ? 1 : 0), 0, moving)
          queue = { ...queue, messages }
        }
        emit({ v: 1, type: 'agent.done', reqId: m.reqId })
        emit({ v: 1, type: 'agent.items', hostId: m.hostId, sessionId: m.sessionId, items: [], removed: [], queue })
      }
      if ((m.type === 'agent.setOption' || m.type === 'agent.send') && m.reqId)
        emit({ v: 1, type: 'agent.done', reqId: m.reqId })
      if (m.type === 'terminal.quick') {
        const commands = quick.get(m.hostId) ?? []
        if (m.add) commands.push({ ...m.add, id: crypto.randomUUID() })
        const change = m.change
        if (change) {
          const index = commands.findIndex((c) => c.id === change.id)
          if (index >= 0) {
            if (change.after) commands[index] = { ...change.after, id: change.id }
            else commands.splice(index, 1)
          }
        }
        quick.set(m.hostId, commands)
        emit({ v: 1, type: 'terminal.quickResult', hostId: m.hostId, reqId: m.reqId, commands: [...commands] })
      }
      if (m.type === 'terminal.buffer')
        emit({ v: 1, type: 'terminal.bufferDone', reqId: m.reqId, hostId: m.hostId, terminalId: m.terminalId })
      if (m.type === 'terminal.setPaneTitle') {
        const { hostId, terminalId, reqId } = m
        const title = m.title.trim() || null
        const term = trees[hostId]
          ?.flatMap((r) => r.worktrees)
          .flatMap((w) => w.terminals)
          .find((t) => t.id === terminalId)
        if (term) term.paneTitle = title ?? undefined
        emit({ v: 1, type: 'terminal.paneTitle', hostId, terminalId, reqId, title })
      }
      if (m.type === 'terminal.open')
        emit({ v: 1, type: 'terminal.opened', reqId: m.reqId, hostId: m.hostId, terminalId: `t${++n}` })
      if (m.type === 'terminal.watchChat' && chat?.live) {
        const { hostId, terminalId, watchId, source, binding } = m
        const key = JSON.stringify([hostId, terminalId])
        const show = (text: string, working: boolean) => {
          const items: AgentItem[] = [...chat.items, { kind: 'assistant', revision: 0, id: 'live', text }]
          terminalChats.set(key, items)
          emit({
            v: 1,
            type: 'terminal.liveChat',
            ...(!working ? { reuse: { from: 0, count: 1, firstId: chat.items[0]!.id } } : {}),
            watchId,
            hostId,
            terminalId,
            replace: false,
            conversation: {
              ...binding,
              source,
              items: working ? items : items.slice(1),
              agent: 'codex',
              status: working ? 'working' : 'idle',
            },
          })
        }
        watches.set(
          watchId,
          setTimeout(() => {
            show('Reading…', true)
            watches.set(
              watchId,
              setTimeout(() => {
                if (chat.live === 'live-end') {
                  terminalChats.set(key, [
                    ...chat.items,
                    { kind: 'assistant', revision: 0, id: 'live', text: 'Read after disconnect' },
                  ])
                  emit({
                    v: 1,
                    type: 'terminal.liveChat',
                    watchId,
                    hostId,
                    terminalId,
                    replace: false,
                    conversation: null,
                  })
                } else show('Read complete', false)
                watches.delete(watchId)
              }, 600),
            )
          }, 100),
        )
      }
      if (m.type === 'terminal.unwatchChat') {
        clearTimeout(watches.get(m.watchId))
        watches.delete(m.watchId)
      }
      if (m.type === 'terminal.chat') {
        const { hostId, terminalId, reqId, action } = m
        const key = JSON.stringify([hostId, terminalId])
        const options = terminalOptions.get(key) ?? { model: 'opus', effort: 'medium' }
        if (action.kind === 'stop') {
          if (chat?.terminalWork === 'unknown') {
            emit({ v: 1, type: 'error', reqId, code: 'unconfirmed', message: 'No response' })
            return
          }
          if (action.binding.sessionId === key && action.binding.incarnation === 'mock' && action.agent === 'codex')
            stopped.add(key)
        }
        if (chat?.claudeTerminal && action.kind === 'send') {
          if (action.text === '/model haiku') terminalOptions.set(key, { ...options, model: 'haiku' })
          if (action.text === '/model sonnet') {
            for (const data of ['Switch\x1b[2Cmodel?', 'This conversation is cached for the current model'])
              emit({ v: 1, type: 'terminal.data', hostId, terminalId, data })
          }
          if (action.text.startsWith('/effort ')) terminalOptions.set(key, { ...options, effort: action.text.slice(8) })
        }
        if (action.kind === 'send' && chat?.delivery === 'unconfirmed') {
          setTimeout(() => emit({ v: 1, type: 'error', code: 'unconfirmed', message: 'No response', reqId }), 500)
          return
        }
        if (action.kind === 'send' && (chat?.delivery === 'late-enter' || chat?.delivery === 'lost-enter')) {
          emit({ v: 1, type: 'error', reqId, code: 'terminal_submit_unknown', message: 'No acknowledgement' })
          if (chat.delivery === 'lost-enter') return
          publishedAt.set(key, Date.now() + 1000)
        }
        if (action.kind === 'send' && chat?.delivery === 'delayed') publishedAt.set(key, Date.now() + 1400)
        const items =
          (action.kind === 'read' && Date.now() < (publishedAt.get(key) ?? 0) ? undefined : terminalChats.get(key)) ??
          chat?.items ??
          []
        const end = action.kind === 'read' ? (action.cursor?.beforeOffset ?? items.length) : items.length
        const start = Math.max(0, end - (chat?.paged ?? items.length))
        if (action.kind === 'send')
          terminalChats.set(key, [
            ...items,
            {
              kind: 'user',
              id: 'sent' + items.length,
              revision: 0,
              text: action.text,
              ...(action.files ? { files: action.files.map((id) => heldNames.get(id) ?? '') } : {}),
            },
          ])
        if (action.kind === 'send' && chat?.delivery === 'late-enter') return
        emit({
          v: 1,
          type: 'terminal.conversation',
          hostId,
          terminalId,
          reqId,
          conversation:
            chat && chat.terminalOutput === undefined && !terminalId.startsWith('krill:')
              ? {
                  sessionId: key,
                  incarnation: 'mock',
                  agent: chat.claudeTerminal ? 'claude' : 'codex',
                  status:
                    !chat.terminalWork || stopped.has(key)
                      ? 'idle'
                      : chat.terminalWork === 'attention'
                        ? 'attention'
                        : 'working',
                  ...(action.kind === 'probe'
                    ? {
                        commands: [
                          { kind: 'command' as const, name: 'model', opensInTerminal: true as const },
                          ...(chat.claudeTerminal
                            ? []
                            : [{ kind: 'command' as const, name: 'permissions', opensInTerminal: true as const }]),
                          { kind: 'command' as const, name: 'clear' },
                          { kind: 'command' as const, name: 'status', opensInTerminal: true as const },
                          { kind: 'command' as const, name: 'review', opensInTerminal: true as const },
                        ],
                      }
                    : {}),
                  ...(action.kind === 'read'
                    ? {
                        ...(chat.claudeTerminal ? options : { model: 'example-model', effort: 'high' }),
                        items: items.slice(start, end).filter((row) => row.imageKey !== 'mock-image-u2'),
                        ...(chat?.paged ? { source: 'a'.repeat(64), beforeOffset: start || undefined } : {}),
                      }
                    : {}),
                }
              : null,
        })
      }
      if (m.type === 'terminal.input' && chat?.echoInput)
        emit({ v: 1, type: 'terminal.data', hostId: m.hostId, terminalId: m.terminalId, data: m.data })
      if (m.type === 'terminal.attach' && chat?.terminalAttention && !waitingPane) {
        waitingPane = m.terminalId
        emit({
          v: 1,
          type: 'agents.changed',
          hostId: m.hostId,
          sessions: [{ ...sessions[1]!, hostId: m.hostId, terminalId: waitingPane }],
          available: ['claude', 'codex'],
        })
      }
      if (m.type === 'terminal.attach' && m.phone)
        emit({
          v: 1,
          type: 'terminal.fit',
          hostId: m.hostId,
          terminalId: m.terminalId,
          mode: 'phone',
          cols: m.cols,
          rows: m.rows,
        })
      if (m.type === 'terminal.restore')
        emit({ v: 1, type: 'terminal.fit', hostId: m.hostId, terminalId: m.terminalId, mode: 'desktop' })
      if (m.type === 'terminal.attach')
        emit({
          v: 1,
          type: 'terminal.snapshot',
          hostId: m.hostId,
          terminalId: m.terminalId,
          ...(chat?.cwd ? { cwd: chat.cwd } : {}),
          serialized: launched.get(m.terminalId) ?? 'user@host st % ' + (chat?.terminalOutput ?? ''),
          cols: m.cols,
          rows: m.rows,
          ...(m.terminalId.startsWith('krill:') ? { answered: true as const, gap: true as const } : {}),
        })
    },
    onMessage: (l) => {
      listeners.add(l)
      if (!device) scenes.hello()
      for (const hostId of ['mac', 'mini'])
        emit({
          v: 1,
          type: 'agents.changed',
          hostId,
          sessions: sessions.filter((x) => x.hostId === hostId),
          available: ['claude', 'codex', 'gemini'],
        })
      return () => listeners.delete(l)
    },
    // 가짜 서버는 끊기지 않는다.
    onReconnect: () => () => {},
    whoami: async () =>
      device ? { kind: 'device', deviceName: 'iPhone', keepPhoneSize: false, restoreMinutes: 5 } : { kind: 'local' },
    remote: {
      status: () => admin(() => remote),
      patch: (p) => admin(() => (remote = { ...remote, ...p })),
      code: () =>
        admin(() => ({
          code: 'ABCD2345',
          expiresAt: Date.now() + 300_000,
          url: `${remote.url}/pair?code=ABCD2345`,
        })),
      devices: () => admin(() => devices),
      revoke: (id) =>
        admin(() => {
          devices = devices.filter((d) => d.id !== id)
        }),
      cloudflare: () => admin(() => cloudflare),
      patchCloudflare: async ({ token, ...p }) => {
        const c = { ...cloudflare, ...p, ...(token ? { tokenSet: true } : {}) }
        cloudflare = c.enabled
          ? { ...c, state: 'ok', url: `https://${c.hostname}`, port: 47802 }
          : { ...c, state: 'off' }
        return cloudflare
      },
    },
  }
}
