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

/** 가짜 목록. 단위 시험과 시험용 서버(scripts/fake-server.mts)가 함께 쓴다. */
export const hosts: HostSummary[] = [
  { id: 'laptop', name: '노트북', isLocal: true, state: 'connected', latencyMs: 32 },
  { id: 'pc', name: '작업용 PC', isLocal: false, state: 'connected', latencyMs: 18 },
  { id: 'server', name: '서버', isLocal: false, state: 'disconnected' },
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
      lastMessage: '서하가 릴리스 노트를 쓰고 있어요.',
      updatedAt: now - 720_000,
    }),
    session('laptop', 'release', {
      worktreeId: 'release',
      status: 'working',
      title: '릴리스 노트',
      lastMessage: 'Reading git log v0.3.0..v0.3.1',
      model: 'claude-opus-5-6',
      updatedAt: now,
    }),
  ],
  pc: [
    session('pc', 'setup', {
      title: '설치 확인',
      lastMessage: 'Windows 설치 확인을 마쳤어요',
      updatedAt: now - 480_000,
    }),
    session('pc', 'upload', {
      worktreeId: 'upload',
      agent: 'codex',
      status: 'attention',
      title: 'Fix flaky upload test',
      lastMessage: '어느 방식으로 고칠까요? 시간 고정은 원인을 없애고, 재시도는 빨리 끝나요.',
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
  member('seoha', '서하', '#B34A2D', '릴리스', { hostId: 'laptop', worktreeId: 'release', sessionId: 'release' }),
  member('taeo', '태오', '#4B76D1', '확인', { hostId: 'pc', worktreeId: 'main', sessionId: 'setup' }),
  member('harin', '하린', '#348F63', '배포 담당'),
  member('minjae', '민재', '#8455C9', '구조 담당'),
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
  ticket(41, '업데이트 화면 직접 확인', 'todo', null),
  ticket(40, '릴리스 노트와 설치 결과 기록', 'progress', 'seoha'),
  ticket(46, '위키 브랜치 정리', 'review', 'minjae'),
  ticket(39, '서명한 설치 파일 확인', 'done', 'taeo'),
]

export const approvalItem = (id: string, title: string, detail: string): AgentItem => ({
  id,
  revision: 1,
  kind: 'approval',
  approval: {
    title,
    detail,
    options: [
      { id: 'allow', label: '허용', intent: 'allow' },
      { id: 'deny', label: '거절', intent: 'deny' },
    ],
    state: 'pending',
  },
})

/** 세션마다 주고받은 말. */
export const talks = (): Record<string, AgentItem[]> => ({
  assistant: [
    { id: 'u1', revision: 1, kind: 'user', text: '오늘 뭐 하고 있어?' },
    { id: 'a1', revision: 1, kind: 'assistant', text: '서하가 릴리스 노트를 쓰고 있어요.' },
  ],
  release: [
    { id: 'u1', revision: 1, kind: 'user', text: '0.3.1 릴리스 노트를 정리해 줘' },
    { id: 'r1', revision: 1, kind: 'reasoning', text: '지난 태그부터 본다' },
    ...['git log --oneline v0.3.0..v0.3.1', 'cat CHANGELOG.md', 'pnpm test'].map((input, i): AgentItem => ({
      id: `x${i}`,
      revision: 1,
      kind: 'tool',
      tool: { name: 'Bash', input, state: i === 2 ? 'failed' : 'completed', output: `${input}의 결과` },
    })),
    {
      id: 'a1',
      revision: 1,
      kind: 'assistant',
      text: [
        '## 바뀐 것',
        '**설치 파일**은 두 개예요. `Pitter.dmg`를 먼저 확인하세요.',
        '1. 서명을 확인했어요\n2. 설치해 봤어요\n   - macOS\n   - Windows',
        '| 파일 | 크기 | 결과 |\n| --- | ---: | --- |\n| Pitter.dmg | 120MB | 통과 |\n| Pitter.exe | 98MB | 통과 |',
        '```sh\npnpm --filter @pitter/desktop exec electron-builder --mac --config.mac.identity=null --publish never\n```',
        '자세한 내용은 [릴리스 문서](https://example.com/release)에 있어요.',
      ].join('\n\n'),
    },
  ],
  setup: [{ id: 'a1', revision: 1, kind: 'assistant', text: 'Windows 설치 확인을 마쳤어요' }],
  upload: [
    { id: 'u1', revision: 1, kind: 'user', text: '업로드 시험이 가끔 실패해. 고쳐 줘' },
    {
      id: 'q1',
      revision: 1,
      kind: 'question',
      ask: {
        state: 'pending',
        questions: [
          {
            id: 'how',
            text: '어느 방식으로 고칠까요?',
            options: [
              { id: 'clock', label: '시간 고정', description: '원인을 없애요' },
              { id: 'retry', label: '재시도', description: '빨리 끝나요' },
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
            header: '범위',
            text: '어디까지 바꿀까요?',
            options: [
              { id: 'web', label: '웹' },
              { id: 'server', label: '서버' },
              { id: 'app', label: '앱' },
            ],
            multi: true,
            free: { multiline: true, allowEmpty: false, placeholder: '다른 곳이 있으면 쓰세요' },
            skippable: false,
          },
        ],
      },
    },
  ],
})

/** 서버가 연결 직후 보내는 순서 그대로다(packages/server/src/app/ws.ts). */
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
