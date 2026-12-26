import {
  DEFAULT_PERSONALITY,
  type AgentItem,
  type AgentSummary,
  type HostSummary,
  type Member,
  type ServerMessage,
  type Team,
  type Ticket,
  type TreeRepo,
} from '@pitter/protocol'

/** Fake lists. Shared by the unit tests and the test server (scripts/fake-server.mts). */
export const hosts: HostSummary[] = [
  { id: 'laptop', name: '노트북', isLocal: true, state: 'connected', latencyMs: 32 },
  { id: 'pc', name: 'Work PC', isLocal: false, state: 'connected', latencyMs: 18 },
  { id: 'server', name: 'Server', isLocal: false, state: 'disconnected' },
]

const session = (hostId: string, sessionId: string, more: Partial<AgentSummary>): AgentSummary => ({
  hostId,
  sessionId,
  worktreeId: 'main',
  agent: 'claude',
  status: 'idle',
  title: sessionId,
  updatedAt: 0,
  ...more,
})

export const sessions = (now = 0): Record<string, AgentSummary[]> => ({
  laptop: [
    session('laptop', 'assistant', {
      title: 'Pitter',
      lastMessage: '서하 is writing the release notes.',
      updatedAt: now - 720_000,
    }),
    session('laptop', 'release', {
      worktreeId: 'release',
      status: 'working',
      title: 'Release notes',
      lastMessage: 'Reading git log v0.3.0..v0.3.1',
      model: 'claude-opus-5-6',
      updatedAt: now,
    }),
  ],
  pc: [
    session('pc', 'setup', {
      title: 'Check installation',
      lastMessage: 'Finished checking the Windows installation',
      updatedAt: now - 480_000,
    }),
    session('pc', 'upload', {
      worktreeId: 'upload',
      agent: 'codex',
      status: 'attention',
      title: 'Fix flaky upload test',
      lastMessage: 'Which way should I fix it? Fixing the clock removes the cause; retrying is quicker.',
      updatedAt: now - 120_000,
    }),
  ],
})

const worktree = (id: string, branch: string, terminals: string[] = []) => ({
  id,
  branch,
  isMain: id === 'main',
  displayName: branch,
  terminals: terminals.map((title, i) => ({ id: `${id}-${i}`, title })),
})
export const trees: Record<string, TreeRepo[]> = {
  laptop: [
    {
      id: 'pitter',
      name: 'pitter',
      worktrees: [
        worktree('main', 'main'),
        worktree('release', 'docs/release-0.3.1-result', ['zsh']),
        worktree('tabs', 'feat/desktop-tabs'),
      ],
    },
  ],
  pc: [{ id: 'pitter', name: 'pitter', worktrees: [worktree('main', 'main'), worktree('upload', 'feat/upload')] }],
}

const member = (id: string, name: string, color: string, role: string, bound?: Member['session']): Member => ({
  id,
  name,
  color,
  role,
  engine: 'claude',
  personality: DEFAULT_PERSONALITY,
  instructions: '',
  createdAt: 0,
  ...(bound ? { session: bound } : {}),
})
export const members: Member[] = [
  member('seoha', '서하', '#B34A2D', 'Release', { hostId: 'laptop', worktreeId: 'release', sessionId: 'release' }),
  member('taeo', '태오', '#4B76D1', 'Checks', { hostId: 'pc', worktreeId: 'main', sessionId: 'setup' }),
  member('harin', '하린', '#348F63', 'Deployment'),
  member('minjae', '민재', '#8455C9', 'Architecture'),
]
const team = (id: string, name: string, memberIds: string[], leadId: string | null): Team => ({
  id,
  name,
  color: 'blue',
  owns: '',
  memberIds,
  leadId,
  defaultSpace: null,
  pickUp: 'label',
  workflow: 'blank',
  createdAt: 0,
})
export const teams: Team[] = [team('release', 'Release', ['seoha', 'taeo', 'harin'], 'seoha')]
export const assistant = { hostId: 'laptop', worktreeId: 'main', sessionId: 'assistant' }

const ticket = (number: number, title: string, status: Ticket['status'], assigneeId: string | null): Ticket => ({
  id: `t${number}`,
  number,
  title,
  body: '',
  tag: '',
  status,
  assigneeId,
  link: '',
  order: number,
  createdAt: 0,
  updatedAt: 0,
})
export const tickets: Ticket[] = [
  ticket(41, 'Check the update screen by hand', 'todo', null),
  ticket(40, 'Record release notes and install results', 'progress', 'seoha'),
  ticket(46, 'Clean up wiki branches', 'review', 'minjae'),
  ticket(39, 'Check the signed installers', 'done', 'taeo'),
]

export const approvalItem = (id: string, title: string, detail: string): AgentItem => ({
  id,
  revision: 1,
  kind: 'approval',
  approval: {
    title,
    detail,
    options: [
      { id: 'allow', label: 'Allow', intent: 'allow' },
      { id: 'deny', label: 'Deny', intent: 'deny' },
    ],
    state: 'pending',
  },
})

/** The messages exchanged in each session. */
export const talks = (): Record<string, AgentItem[]> => ({
  assistant: [
    { id: 'u1', revision: 1, kind: 'user', text: 'What are you up to today?' },
    { id: 'a1', revision: 1, kind: 'assistant', text: '서하 is writing the release notes.' },
  ],
  release: [
    { id: 'u1', revision: 1, kind: 'user', text: 'Put together the 0.3.1 release notes' },
    { id: 'r1', revision: 1, kind: 'reasoning', text: 'Start from the last tag' },
    ...['git log --oneline v0.3.0..v0.3.1', 'cat CHANGELOG.md', 'pnpm test'].map((input, i): AgentItem => ({
      id: `x${i}`,
      revision: 1,
      kind: 'tool',
      tool: { name: 'Bash', input, state: i === 2 ? 'failed' : 'completed', output: `result of ${input}` },
    })),
    {
      id: 'a1',
      revision: 1,
      kind: 'assistant',
      text: [
        '## Changes',
        'There are two **installers**. Check `Pitter.dmg` first.',
        '1. Checked the signature\n2. Tried installing it\n   - macOS\n   - Windows',
        '| File | Size | Result |\n| --- | ---: | --- |\n| Pitter.dmg | 120MB | Pass |\n| Pitter.exe | 98MB | Pass |',
        '```sh\npnpm --filter @pitter/desktop exec electron-builder --mac --config.mac.identity=null --publish never\n```',
        'See the [release document](https://example.com/release) for details.',
      ].join('\n\n'),
    },
  ],
  setup: [{ id: 'a1', revision: 1, kind: 'assistant', text: 'Finished checking the Windows installation' }],
  upload: [
    { id: 'u1', revision: 1, kind: 'user', text: 'The upload test fails sometimes. Fix it' },
    {
      id: 'q1',
      revision: 1,
      kind: 'question',
      ask: {
        state: 'pending',
        questions: [
          {
            id: 'how',
            text: 'Which way should I fix it?',
            options: [
              { id: 'clock', label: 'Fix the clock', description: 'Removes the cause' },
              { id: 'retry', label: 'Retry', description: 'Quicker' },
            ],
            multi: false,
            skippable: false,
          },
        ],
      },
    },
    {
      id: 'q2',
      revision: 1,
      kind: 'question',
      ask: {
        state: 'pending',
        questions: [
          {
            id: 'where',
            header: 'Scope',
            text: 'How much should I change?',
            options: [
              { id: 'web', label: 'Web' },
              { id: 'server', label: 'Server' },
              { id: 'app', label: 'App' },
            ],
            multi: true,
            free: { multiline: true, allowEmpty: false, placeholder: 'Name any other places' },
            skippable: false,
          },
        ],
      },
    },
  ],
})

/** Exactly the order the server sends right after connecting (packages/server/src/app/ws.ts). */
export function greeting(now = 0): ServerMessage[] {
  return [
    { v: 1, type: 'hosts.changed', hosts },
    { v: 1, type: 'teams.changed', teams, members, assistant },
    { v: 1, type: 'tickets.changed', tickets },
    ...Object.entries(sessions(now)).map(([hostId, list]): ServerMessage => ({
      v: 1,
      type: 'agents.changed',
      hostId,
      sessions: list,
      available: [],
    })),
  ]
}
