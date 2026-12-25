import { describe, expect, test } from 'vitest'
import { mapAgentItem, mapAgentSummary } from '../src/agent-items.js'

const item = (body: unknown, extra: Record<string, unknown> = {}) => ({
  itemId: 'i1',
  revision: 2,
  sequence: 1,
  observedAt: 1,
  turnScope: { kind: 'thread' },
  body,
  ...extra,
})

describe('orca 항목 → Pitter 항목', () => {
  test('maps user and assistant text', () => {
    expect(mapAgentItem(item({ kind: 'message', role: 'user', blocks: [{ type: 'text', text: '안녕' }] }))).toEqual({
      id: 'i1',
      sequence: 1,
      revision: 2,
      kind: 'user',
      observedAt: 1,
      text: '안녕',
    })
    const a = mapAgentItem(
      item({
        kind: 'message',
        role: 'assistant',
        blocks: [
          { type: 'text', text: 'one' },
          { type: 'text', text: 'two' },
        ],
      }),
    )
    expect(a).toMatchObject({ kind: 'assistant', text: 'one\n\ntwo' })
  })

  test('답의 그림 줄만 parts로 나누고 원래 글은 남긴다', () => {
    const text = '앞\n::orca-visual{file="a.html"}'
    const of = (role: string) => mapAgentItem(item({ kind: 'message', role, blocks: [{ type: 'text', text }] }))
    expect(of('assistant')).toMatchObject({ text, parts: [{ kind: 'text' }, { kind: 'visual', file: 'a.html' }] })
    expect(of('user')).not.toHaveProperty('parts')
    expect(of('reasoning')).not.toHaveProperty('parts')
  })

  test('maps reasoning', () => {
    expect(
      mapAgentItem(
        item({ kind: 'message', role: 'reasoning', state: 'running', blocks: [{ type: 'text', text: 'hmm' }] }),
      ),
    ).toMatchObject({ kind: 'reasoning', text: 'hmm' })
  })

  test('maps tool-call item and message tool block', () => {
    expect(
      mapAgentItem(
        item({
          kind: 'tool-call',
          name: 'Bash',
          input: { command: 'git log v0.3.0..v0.3.1' },
          state: 'completed',
          output: { head: 'abc', byteLength: 3, digest: 'd', truncated: false },
        }),
      ),
    ).toMatchObject({
      kind: 'tool',
      tool: { name: 'Bash', input: 'git log v0.3.0..v0.3.1', state: 'completed', output: 'abc' },
    })
    expect(
      mapAgentItem(
        item({
          kind: 'message',
          role: 'assistant',
          blocks: [
            { type: 'tool-call', name: 'Read', input: { file_path: 'a.ts' } },
            { type: 'tool-result', output: 'body', isError: true },
          ],
        }),
      ),
    ).toMatchObject({
      kind: 'tool',
      tool: { name: 'Read', input: 'a.ts', state: 'failed', output: 'body' },
    })
  })

  test('maps approval with options and pending state', () => {
    expect(
      mapAgentItem(
        item({
          kind: 'approval',
          title: 'Bash',
          toolName: 'Bash',
          description: 'Print a greeting',
          decisionReason: 'Outside workspace',
          blockedPath: '/example/out',
          detail: 'echo hi',
          options: [
            { id: 'a', label: 'Allow once', intent: 'allow_once' },
            { id: 'd', label: 'Deny', intent: 'reject_once' },
          ],
          resolution: { state: 'pending', selectedOptionId: null, resolvedBy: null, resolvedAt: null },
        }),
      ),
    ).toEqual({
      id: 'i1',
      sequence: 1,
      revision: 2,
      kind: 'approval',
      approval: {
        title: 'Bash',
        description: 'Print a greeting',
        reason: 'Outside workspace',
        requiredPath: '/example/out',
        detail: 'echo hi',
        options: [
          { id: 'a', label: 'Allow once', intent: 'allow_once' },
          { id: 'd', label: 'Deny', intent: 'reject_once' },
        ],
        state: 'pending',
      },
    })
    expect(
      mapAgentItem(
        item({
          kind: 'approval',
          title: 'Bash',
          options: [{ id: 'd', label: 'Deny', intent: 'reject_once' }],
          resolution: { state: 'resolved', selectedOptionId: 'd' },
        }),
      ).approval,
    ).toMatchObject({ state: 'resolved', selected: 'd' })
  })

  test('maps diff path', () => {
    expect(mapAgentItem(item({ kind: 'diff', path: 'src/a.ts', patch: '@@' }))).toMatchObject({
      kind: 'diff',
      label: 'src/a.ts',
      text: '@@',
    })
  })

  test('maps status and turn', () => {
    expect(mapAgentItem(item({ kind: 'status', text: 'Compacted' }))).toMatchObject({
      kind: 'status',
      text: 'Compacted',
    })
    expect(mapAgentItem(item({ kind: 'turn', turnId: 't', state: 'completed' }))).toMatchObject({
      kind: 'turn',
      label: 'completed',
    })
  })

  test('maps unknown body kind visibly', () => {
    expect(mapAgentItem(item({ kind: 'automation-saved', x: 1 }))).toMatchObject({
      kind: 'unknown',
      label: 'automation-saved',
    })
  })

  test('rejects item without id', () => {
    expect(() => mapAgentItem({ body: { kind: 'status', text: 'x' } })).toThrow(/agentSession\.subscribe/)
  })

  test('maps summary', () => {
    expect(
      mapAgentSummary('h1', {
        sessionId: 's1',
        workspaceId: 'w1',
        agent: 'claude',
        status: 'attention',
        latestPrompt: 'Summarize',
        lastAssistantMessage: 'Done.',
        model: 'opus',
        effort: 'medium',
        updatedAt: 5,
        awaitsApproval: { tool: 'Bash' },
      }),
    ).toEqual({
      hostId: 'h1',
      sessionId: 's1',
      worktreeId: 'w1',
      agent: 'claude',
      status: 'attention',
      title: 'Summarize',
      lastMessage: 'Done.',
      model: 'opus',
      effort: 'medium',
      updatedAt: 5,
    })
    expect(
      mapAgentSummary('h1', {
        sessionId: 's2',
        workspaceId: 'w',
        agent: 'codex',
        status: null,
        latestPrompt: null,
        updatedAt: 1,
        conversationName: '정리',
      }),
    ).toMatchObject({
      status: 'unknown',
      title: '정리',
    })
  })
})

describe('질문', () => {
  const question = (extra: Record<string, unknown>) =>
    mapAgentItem(item({ kind: 'question', question: '무엇?', options: [], resolution: { state: 'pending' }, ...extra }))

  test('묶음 질문을 옮긴다', () => {
    const ask = question({
      questions: [
        {
          id: 'a',
          question: '색?',
          header: '색',
          multiSelect: true,
          options: [{ id: 'r', label: '빨강', description: '따뜻함', preview: '##' }],
          skippable: true,
        },
        {
          id: 'b',
          question: '이름?',
          multiSelect: false,
          options: [],
          freeTextQuestionId: 'b',
          freeTextInput: { multiline: true, initialValue: '초안', placeholder: '예' },
        },
      ],
    }).ask
    expect(ask).toEqual({
      state: 'pending',
      questions: [
        {
          id: 'a',
          header: '색',
          text: '색?',
          options: [{ id: 'r', label: '빨강', description: '따뜻함', preview: '##' }],
          multi: true,
          skippable: true,
        },
        {
          id: 'b',
          text: '이름?',
          options: [],
          multi: false,
          free: { multiline: true, allowEmpty: false, initial: '초안', placeholder: '예' },
          skippable: false,
        },
      ],
    })
  })

  test('단일 질문의 id는 freeTextQuestionId이고, 없으면 q1이다. 직접 쓰기는 그때만 받는다', () => {
    expect(question({}).ask!.questions[0]).toMatchObject({ id: 'q1', text: '무엇?' })
    expect(question({}).ask!.questions[0]!.free).toBeUndefined()
    expect(question({ freeTextQuestionId: 'f' }).ask!.questions[0]).toMatchObject({ id: 'f', free: {} })
    expect(question({}).text).toBe('무엇?')
  })

  test('답한 질문은 답을, 옛 기록은 고른 선택지를 답으로 준다', () => {
    const answers = [{ questionId: 'q1', optionIds: ['x'], other: '글' }]
    expect(question({ resolution: { state: 'resolved', selectedOptionId: 'x', answers } }).ask).toMatchObject({
      state: 'resolved',
      answers,
    })
    const options = [{ id: 'x', label: 'X' }]
    expect(question({ options, resolution: { state: 'resolved', selectedOptionId: 'x' } }).ask!.answers).toEqual([
      { questionId: 'q1', optionIds: ['x'] },
    ])
    expect(question({ resolution: { state: 'cancelled', selectedOptionId: null } }).ask).toMatchObject({
      state: 'cancelled',
    })
  })

  test('모르는 상태와 모르는 모양은 메서드 이름을 담은 오류다', () => {
    expect(() => question({ resolution: { state: 'later' } })).toThrow(/agentSession\.subscribe/)
    expect(() => question({ questions: 'x' })).toThrow(/agentSession\.subscribe/)
    expect(() => question({ questions: [{ question: 'id 없음' }] })).toThrow(/agentSession\.subscribe/)
  })
})

test('Orca가 보낸 패치 객체를 읽고 턴과 줄 수를 보존한다', () => {
  const body = {
    kind: 'diff',
    path: 'a.ts',
    patch: { head: '@@ -1 +1,2 @@\n-a\n+b\n+c\n', truncated: true, byteLength: 200 },
  }
  expect(mapAgentItem(item(body, { turnScope: { kind: 'turn', turnItemId: 't1' } }))).toMatchObject({
    turnId: 't1',
    text: body.patch.head + '…',
    activity: { edits: [{ path: 'a.ts', added: 2, removed: 1, partial: true }] },
  })
})
test('도구가 만든 PR과 MR만 판별하고 명령을 인용한 출력은 무시한다', () => {
  const call = (command: string, url: string) =>
    mapAgentItem(
      item({
        kind: 'tool-call',
        name: 'Bash',
        state: 'completed',
        input: { command },
        output: { head: url, truncated: false, byteLength: url.length },
      }),
    ).activity
  const url = 'https://github.com/sample/repo/pull/7'
  expect(call('gh pr create', url)?.opened).toEqual([{ provider: 'github', number: 7, url }])
  expect(call('echo "gh pr create"', url)).toBeUndefined()
  expect(call('glab mr create', 'https://gitlab.com/org/project/-/merge_requests/4')?.opened).toMatchObject([
    { provider: 'gitlab', number: 4 },
  ])
})

test('중단된 호출은 실패와 구별하고 잘린 출력의 원래 길이를 표시한다', () => {
  expect(
    mapAgentItem(
      item({
        kind: 'tool-call',
        name: 'Read',
        input: { path: 'a.txt' },
        state: 'failed',
        endedAs: 'interrupted',
        output: { head: 'part', byteLength: 8000, truncated: true },
      }),
    ),
  ).toMatchObject({ tool: { input: 'a.txt', state: 'interrupted', output: 'part…', outputBytes: 8000 } })
})

test('보낸 그림의 번호만 숨기고 코드와 범위 밖의 번호는 원문대로 둔다', () => {
  const text = '[Image #1] 설명 `[Image #1]` [Image #2]\n\n~~~\n[Image #1]\n~~~'
  const blocks = [
    { type: 'text', text },
    { type: 'image-ref', path: '/a.png' },
  ]
  const user = mapAgentItem(item({ kind: 'message', role: 'user', blocks }))
  expect(user).toMatchObject({ images: 1, text: '설명 `[Image #1]` [Image #2]\n\n~~~\n[Image #1]\n~~~' })
  expect(mapAgentItem(item({ kind: 'message', role: 'assistant', blocks })).text).toBe(text)
  expect(mapAgentItem(item({ kind: 'message', role: 'user', blocks: blocks.slice(0, 1) })).text).toBe(text)
})

test('다른 발신자가 보낸 글과 잘린 글은 작성창에서 제외한다', () => {
  const message = { kind: 'message', role: 'user', blocks: [{ type: 'text', text: '질문' }] }
  for (const raw of [
    item(message, { agentId: 'bot' }),
    item(message, { shortened: true }),
    ...['from', 'asker', 'automationRun'].map((k) => item({ ...message, [k]: { id: 'foreign' } })),
  ]) {
    expect(mapAgentItem(raw)).toMatchObject({ kind: 'user', text: '질문', excludeFromRecall: true })
    expect(JSON.stringify(mapAgentItem(raw))).not.toContain('foreign')
  }
})
