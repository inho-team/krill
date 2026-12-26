import type { AgentImage, AgentItem, AgentPart, AgentQueue, AgentVisual, QueuedMessage } from '@pitter/protocol'

/** 화면 시험용 대화. 주소의 chat= 값으로 고른다. 없으면 시안의 견본 대화를 쓴다. */
export type MockChat = {
  delivery?: 'delayed' | 'unconfirmed' | 'lost-enter' | 'late-enter'
  claudeTerminal?: boolean
  terminalAttention?: boolean
  terminalWork?: 'working' | 'attention' | 'unknown'
  terminalOutput?: string
  cwd?: string
  echoInput?: boolean
  live?: 'live' | 'live-end'
  promptSuggestion?: { id: string; text: string }
  startedAt?: number
  paged?: number
  items: AgentItem[]
  working: boolean
  queue?: AgentQueue
}

const user: AgentItem = { id: 'u1', revision: 1, kind: 'user', text: 'Show me' }

const markdown = `## 지역별 결과

**서울(본사)**은 가장 빠르다.
다음 줄도 그대로 보인다.

| 지역 | 평균 | p95 | p99 | 오류율 | 요청 수 | 가장 느린 경로 | 담당 팀 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 서울 | 31ms | 60ms | 90ms | 0.1% | 120,000 | /api/v1/hosts/summary | 플랫폼 |
| 도쿄 | 82ms | 190ms | 420ms | 1.2% | 98,000 | /api/v1/hosts/summary | 플랫폼 |

- 할 일
  - 캐시 켜기
    - 도쿄 먼저
- [x] 측정

\`\`\`ts
const regions = ['seoul', 'tokyo', 'singapore', 'sydney', 'frankfurt', 'virginia', 'oregon', 'sao-paulo', 'mumbai']
\`\`\`

자세한 내용은 https://example.com/report 에 있다.`

const report = `세 기기의 작업을 모두 확인했습니다.

### 진행 중인 작업

| 스페이스 | 진행 상황과 남은 일 |
| --- | --- |
| **Krill** | 모바일 원격 관리의 PIN 잠금 검사를 통과했고 화면 시험을 작성하고 있습니다. 원격 화면은 기기 등록을 마쳤으며, 실제 조작 피드백과 \`main\` CI가 남았습니다. |
| **문서** | 설계 문서의 오래된 수치를 고쳤고 검토를 기다리고 있습니다. |

### 확인이 필요한 작업

- **Krill**은 대시보드 로그인과 \`cf-real\`의 재인증을 기다리고 있습니다. 브라우저 수정은 \`main\`에 푸시했지만, 설치본에만 있는 기능을 덮어쓸 수 있어 앱 교체를 보류했습니다.
- **홈페이지**는 로컬 빌드와 화면 검증을 마쳤습니다. 배포 여부와 DNS 설정이 남았습니다.

**다시 확인하는 방법**

\`\`\`sh
pnpm check
\`\`\`

\`\`\`
47개 통과, 0개 실패
\`\`\`

> 열린 세션이 없는 기기는 뺐습니다.`

const step = (id: string, name: string, input: string, state: 'completed' | 'failed' = 'completed'): AgentItem => ({
  id,
  revision: 1,
  kind: 'tool',
  tool: { name, input, state, output: `${name} 결과` },
})

/** 생각, 이어진 도구, 긴 답이 있는 대화. */
const work: AgentItem[] = [
  { ...user, text: '지금 하고 있는 작업을 모두 정리해 줘' },
  { id: 'r1', revision: 1, kind: 'reasoning', text: '기기마다 열린 세션을 먼저 센다.' },
  step('t1', 'Bash', 'pitter workspaces list --json'),
  step('t2', 'Read', 'docs/plan.md'),
  { id: 'r2', revision: 1, kind: 'reasoning', text: '남은 일을 문서와 맞춰 본다.' },
  step('t3', 'Bash', 'gh run list --limit 5', 'failed'),
  { id: 'a1', revision: 1, kind: 'assistant', text: report },
  step('t4', 'Edit', 'docs/status.md'),
  { id: 'a2', revision: 1, kind: 'assistant', text: '정리한 내용을 `docs/status.md`에 적었습니다.' },
]

const chart = (n: number) => `<style>.b{height:22px;margin:8px 0;border-radius:4px;background:var(--chart-1)}</style>
<h3 style="margin:8px 0">지연 시간 ${n}</h3>${[90, 62, 41, 30 + n * 3].map((w) => `<div class="b" style="width:${w}%"></div>`).join('')}
<p style="color:var(--muted-foreground)">단위 ms · <a href="https://example.com/report">원본</a></p>`

/** 시험용 그림. 파일 이름으로 고른다. */
export async function mockVisual(file: string): Promise<AgentVisual> {
  // 화면 시험이 넣어 둔 그림(e2e/visual-attack.spec.ts).
  const given = (window as { pitterMockVisual?: AgentVisual }).pitterMockVisual
  if (given) return given
  // 느린 기기에서 그림이 늦게 오는 것을 흉내 낸다(e2e/visual-mock.spec.ts).
  const delay = (window as { pitterMockDelay?: number }).pitterMockDelay
  if (delay) await new Promise((r) => setTimeout(r, delay))
  const n = /^chart-(\d+)\.html$/.exec(file)?.[1]
  if (n !== undefined) return { ok: true, html: chart(Number(n)), isolated: false, links: [] }
  return { ok: false, reason: 'missing' }
}

/** 글과 그림이 번갈아 나오는 긴 대화. */
const visuals = (count: number): AgentItem[] => [
  user,
  ...Array.from({ length: count }, (_, i): AgentItem => {
    const text = `**${i + 1}번째** 결과다.\n\n- 서울이 가장 빠르다\n- 도쿄는 캐시가 꺼져 있다\n`
    const parts: AgentPart[] = [
      { kind: 'text', text },
      { kind: 'visual', file: `chart-${i}.html`, title: `지연 시간 ${i}` },
      { kind: 'text', text: `${i + 1}번째 설명의 끝이다.` },
    ]
    return { id: `a${i}`, revision: 1, kind: 'assistant', text, parts }
  }),
]

/** 에이전트의 질문: 하나만 고르기, 묶음(여러 개·직접 쓰기), 이미 답한 것. */
const questions: AgentItem[] = [
  { ...user, text: '배포를 준비해 줘' },
  {
    id: 'q0',
    revision: 2,
    kind: 'question',
    text: '어느 기기부터 할까요?',
    ask: {
      state: 'resolved',
      questions: [
        {
          id: 'q1',
          text: '어느 기기부터 할까요?',
          options: [{ id: 'a', label: '맥 미니' }],
          multi: false,
          skippable: false,
        },
      ],
      answers: [{ questionId: 'q1', optionIds: ['a'] }],
    },
  },
  {
    id: 'q1',
    revision: 1,
    kind: 'question',
    text: '지금 배포할까요?',
    ask: {
      state: 'pending',
      questions: [
        {
          id: 'q1',
          header: '배포',
          text: '지금 배포할까요?',
          options: [
            { id: 'now', label: '지금 배포', description: '열린 연결이 잠깐 끊깁니다.' },
            { id: 'later', label: '밤에 배포' },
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
    text: '무엇을 확인할까요?',
    ask: {
      state: 'pending',
      questions: [
        {
          id: 'check',
          header: '확인',
          text: '무엇을 확인할까요?',
          options: [
            { id: 'ui', label: '화면 시험', description: '390, 820, 1440 폭을 모두 본다.' },
            { id: 'log', label: '로그', preview: 'GET /api/v1/hosts 200 31ms' },
          ],
          multi: true,
          skippable: false,
        },
        {
          id: 'name',
          header: '이름',
          text: '릴리스 이름을 정해 주세요.',
          options: [{ id: 'auto', label: '자동으로 정하기' }],
          multi: false,
          free: { multiline: false, allowEmpty: false },
          skippable: false,
        },
      ],
    },
  },
]

const queued = (id: string, text: string, more: Partial<QueuedMessage> = {}): QueuedMessage => ({
  id,
  text,
  version: `${id}-1`,
  state: 'waiting',
  held: false,
  editable: true,
  ...more,
})
const queue: AgentQueue = {
  messages: [
    queued('m1', '끝나면 시험도 돌려 줘'),
    queued('m2', '화면 캡처를 390, 820, 1440 폭으로 남기고, 달라진 곳이 있으면 무엇이 왜 달라졌는지 함께 적어 줘', {
      files: ['design.png'],
    }),
    queued('m3', '릴리스 노트를 써 줘'),
    queued('m4', '마지막으로 커밋해 줘', { state: 'returned', held: true }),
  ],
  paused: false,
  movable: true,
}

/** 보낸 그림. 두 번째는 지워진 그림이다. */
export function mockImage(index: number): AgentImage {
  if (index > 0) return { ok: false }
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="640" height="400" fill="#3866bb"/><circle cx="320" cy="200" r="120" fill="#e9b75c"/></svg>'
  return { ok: true, mimeType: 'image/svg+xml', data: btoa(svg) }
}

export function mockChat(kind: string | null): MockChat | undefined {
  if (kind === 'suggestions')
    return {
      working: false,
      items: [user, { id: 'suggest-demo', revision: 1, kind: 'assistant', text: '테스트 28개 중 1개가 실패했습니다.' }],
    }
  if (kind === 'activity')
    return {
      working: false,
      items: [
        user,
        {
          kind: 'diff',
          id: 'diff',
          revision: 1,
          label: 'src/index.ts',
          text: '@@ -1 +1 @@\n-before\n+after',
          activity: { edits: [{ path: 'src/index.ts', added: 1, removed: 1 }] },
        },
        {
          kind: 'tool',
          id: 'create',
          revision: 1,
          tool: { name: 'Bash', input: 'gh pr create', state: 'completed' },
          activity: { opened: [{ url: 'https://github.com/example/pitter/pull/42', number: 42, provider: 'github' }] },
        },
        { kind: 'assistant', id: 'answer', revision: 1, text: '변경 사항을 올렸습니다.' },
      ],
    }
  if (kind === 'terminal-stop' || kind === 'terminal-stop-unknown' || kind === 'terminal-request')
    return {
      working: true,
      items: [user],
      terminalWork: kind === 'terminal-request' ? 'attention' : kind === 'terminal-stop' ? 'working' : 'unknown',
    }
  return terminalExample(kind) ?? transcriptExample(kind) ?? interactionExample(kind)
}

function terminalExample(kind: string | null): MockChat | undefined {
  if (kind === 'pane-attention') return { working: false, items: [user], terminalAttention: true }
  if (kind === 'lost-enter' || kind === 'late-enter')
    return { working: false, items: [user], claudeTerminal: true, delivery: kind }
  if (kind === 'delayed' || kind === 'unconfirmed') return { working: false, items: [user], delivery: kind }
  if (kind === 'claude-terminal') return { claudeTerminal: true, working: false, items: [user] }
  if (kind === 'recall')
    return {
      working: false,
      items: [
        user,
        { ...user, id: 'again', text: ' Show me ' },
        { ...user, id: 'wrapped', text: 'Compare the branches and run the tests. '.repeat(10) },
        { ...user, id: 'slash', text: '/compact' },
        { ...user, id: 'lines', text: 'one\ntwo' },
        { ...user, id: 'bot', text: 'automation', excludeFromRecall: true },
        { ...user, id: 'image', text: '', files: ['image.png'] },
      ],
    }
  if (kind === 'compare')
    return {
      working: false,
      items: [
        {
          observedAt: Date.parse('2026-12-04T15:14:30Z'),
          ...user,
          text: 'Review the parser change and run the tests.',
        },
        {
          observedAt: Date.parse('2026-12-04T15:15:00Z'),
          id: 'a1',
          revision: 1,
          kind: 'assistant',
          text: 'I will check how the parser handles empty input, then run the focused tests.',
        },
        step('r', 'Read', 'src/parser/tokens.ts'),
        step('g', 'Grep', 'readToken'),
        {
          observedAt: Date.parse('2026-12-04T15:16:00Z'),
          id: 'a2',
          revision: 1,
          kind: 'assistant',
          text: '**Two tests passed.** The parser keeps its tokens in order.\n\n- Empty input returns an empty list.\n- The narrow layout still truncates long titles.',
        },
        { ...user, observedAt: Date.parse('2026-12-04T15:16:30Z'), id: 'u2', text: '한글 입력은 어떻게 처리하나요?' },
        {
          observedAt: Date.parse('2026-12-04T15:17:00Z'),
          id: 'a3',
          revision: 1,
          kind: 'assistant',
          text: '한글을 조합하는 동안에는 기다립니다. 조합이 끝나면 확정된 글자만 한 번 보냅니다.',
        },
      ],
    }
  if (kind === 'terminal-compare')
    return {
      working: false,
      items: [],
      terminalOutput:
        'pnpm test' +
        '\r\n' +
        'Ready  준비 완료  0123456789\r\n' +
        Array.from(
          { length: 8 },
          (_, i) => '\x1b[' + (30 + i) + 'm normal ' + i + ' \x1b[1m bold ' + i + ' \x1b[0m\r\n',
        ).join('') +
        'Ready > ',
    }
  if (kind === 'terminal-echo') return { working: false, items: [], echoInput: true }
  if (kind === 'paths-cwd')
    return {
      working: false,
      items: [],
      cwd: '/project/docs/install',
      terminalOutput: 'File "mac mini.md", line 1, column 4',
    }
  if (kind === 'paths-osc')
    return {
      working: false,
      items: [],
      cwd: '/project/docs/release',
      terminalOutput: '\x1b]7;file://host/project/docs/install\x07mac-mini.md(1,4)',
    }
  if (kind === 'paths-root')
    return {
      working: false,
      items: [],
      cwd: '/project/docs/release',
      terminalOutput: '/project/docs/install/mac-mini.md#L1C4',
    }
  if (kind === 'url-actions')
    return {
      working: false,
      items: [],
      terminalOutput: 'https://example.org/report\r\n\x1b]8;;https://example.org/osc\x07Open report\x1b]8;;\x07',
    }
  if (kind === 'paths') return { working: false, items: [], terminalOutput: '오류 docs/install/mac-mini.md:2:4' }
}

function transcriptExample(kind: string | null): MockChat | undefined {
  if (kind === 'outputs')
    return {
      working: false,
      items: [
        user,
        step('err', 'Bash', 'exit 1', 'failed'),
        { id: 'stop', revision: 1, kind: 'tool', tool: { name: 'Bash', input: 'sleep 30', state: 'interrupted' } },
        {
          id: 'long',
          revision: 1,
          kind: 'tool',
          tool: {
            name: 'Read',
            input: 'report.txt',
            state: 'completed',
            output: '\x1b[32mReady\x1b[0m…',
            outputBytes: 6000,
          },
        },
      ],
    }
  if (kind === 'handoff') return { ...mockChat('shortPages')!, echoInput: true }
  if (kind === 'shortPages') return { items: mockChat('rail')!.items.slice(0, 8), working: false, paged: 2 }
  if (kind === 'suggestion')
    return { items: [user], working: false, promptSuggestion: { id: 'demo', text: 'Review the changes' } }
  if (kind === 'elapsed') return { items: [user], working: true, startedAt: Date.now() - 65000 }
  if (kind === 'live' || kind === 'live-end') return { items: [user], working: false, live: kind, paged: 200 }
  if (kind === 'paged') return { ...mockChat('history')!, paged: 200 }
  if (kind === 'rail' || kind === 'history')
    return {
      working: false,
      items: Array.from({ length: kind === 'history' ? 1000 : 40 }, (_, index): AgentItem[] => [
        { id: 'u' + index, kind: 'user', revision: 1, text: 'Question ' + (index + 1) },
        { id: 'a' + index, kind: 'assistant', revision: 1, text: 'Answer ' + (index + 1) },
      ]).flat(),
    }
  if (kind === 'file-links')
    return {
      working: false,
      items: [
        user,
        {
          id: 'a1',
          revision: 1,
          kind: 'assistant',
          text: '[Open notes](docs/install/mac-mini.md#L1C4) and [missing](not-here.txt) and [outside](../private.txt)\n\nCheck `Cargo.toml:2:3` and docs/release/0.3.1.md or `not-here.txt`.\n\n```txt\nCargo.toml\n```',
        },
      ],
    }
  if (kind === 'markdown')
    return { items: [user, { id: 'a1', revision: 1, kind: 'assistant', text: markdown }], working: false }
}

function interactionExample(kind: string | null): MockChat | undefined {
  if (kind === 'question-queue') return { items: [...work, questions[3]!], working: true, queue }
  if (kind === 'question-fit')
    return {
      items: [
        ...work,
        {
          id: 'fit',
          revision: 1,
          kind: 'question',
          ask: {
            state: 'pending',
            questions: [
              {
                id: 'run',
                text: 'Where should this run?',
                multi: true,
                skippable: false,
                free: { multiline: false, allowEmpty: false, placeholder: 'Type your answer' },
                options: [
                  { id: 'local', label: 'Local', description: 'Use this computer.' },
                  { id: 'remote', label: 'Remote', description: 'Use the connected host.' },
                ],
              },
            ],
          },
        },
      ],
      working: true,
    }
  if (kind === 'questions') return { items: questions, working: true }
  if (kind === 'queue-held')
    return { items: work, working: true, queue: { ...queue, messages: [queue.messages[3]!, queue.messages[0]!] } }
  if (kind === 'queue') return { items: work, working: true, queue }
  if (kind === 'paused') return { items: work, working: false, queue: { ...queue, paused: true } }
  if (kind === 'terminal-images') {
    const chat = mockChat('gallery')!
    return {
      ...chat,
      paged: 200,
      live: 'live',
      items: chat.items.map((row) => (row.images ? { ...row, imageKey: 'mock-image-' + row.id } : row)),
    }
  }
  if (kind === 'gallery') {
    const chat = mockChat('images')!
    chat.items.push({ ...user, id: 'u2', files: ['second.png'], images: 1 })
    return chat
  }
  if (kind === 'images')
    return {
      items: [
        { ...user, files: ['design.png', 'deleted.png', 'notes.pdf'], images: 2 },
        { id: 'a1', revision: 1, kind: 'assistant', text: '그림을 봤습니다.' },
      ],
      working: false,
    }
  if (kind === 'approval-stack') {
    const chat = mockChat('approval')!
    const second = chat.items.at(-1)!
    chat.items.splice(-1, 0, {
      ...second,
      id: 'approval2',
      approval: {
        ...second.approval!,
        title: 'Allow report?',
        description: 'Generate the report',
        reason: 'Outside workspace',
        requiredPath: '/example/out',
        detail: 'cd project\npnpm build\npnpm test\npnpm report\ncat report.txt',
      },
    })
    return chat
  }
  if (kind === 'approval')
    return {
      working: true,
      items: [
        ...work,
        {
          id: 'approval1',
          revision: 1,
          kind: 'approval',
          approval: {
            state: 'pending',
            title: 'Allow Bash?',
            detail:
              'cd ~/project/example/workspace/feature-documentation-update && python3 scripts/report_title.py --spec report.json --out build/titles.json --verbose',
            options: [
              { id: 'yes', label: 'Allow', intent: 'allow' },
              { id: 'no', label: 'Deny', intent: 'deny' },
            ],
          },
        },
      ],
    }
  if (kind === 'work') return { items: work, working: false }
  if (kind === 'attack')
    return {
      items: [{ id: 'a1', revision: 1, kind: 'assistant', text: '', parts: [{ kind: 'visual', file: 'attack.html' }] }],
      working: false,
    }
  if (kind === 'visuals') return { items: visuals(20), working: false }
  return undefined
}
