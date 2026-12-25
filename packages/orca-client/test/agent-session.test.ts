import { beforeEach, describe, expect, test, vi } from 'vitest'

const calls: { method: string; params: Record<string, unknown> }[] = []
let reply: unknown = { ok: true, fence: 3, value: {} }
let failOn: string | undefined
let drop: unknown
vi.mock('../src/rpc.js', async (orig) => {
  const real = await orig<typeof import('../src/rpc.js')>()
  return {
    ...real,
    ensureClientHome: () => {},
    callOrcaRaw: async (_conn: unknown, method: string, params: Record<string, unknown>) => {
      calls.push({ method, params })
      if (drop) throw drop
      if (typeof reply === 'function') return { id: 'x', ok: true, result: reply(params) }
      if (failOn === method) return { id: 'x', ok: false, error: { code: 'boom', message: '가득 참' } }
      return { id: 'x', ok: true, result: reply }
    },
  }
})

const {
  agentModelCatalog,
  agentCommands,
  agentLoad,
  workspaceSkills,
  changeQueue,
  clearAgentSession,
  createAgentStatusCallbacks,
  createAgentStreamCallbacks,
  listAgents,
  olderAgentPage,
  readToolOutput,
  respondApproval,
  respondQuestion,
  sendAgentMessage,
  stopAgent,
  uploadAgentImage,
} = await import('../src/agent-session.js')
const { AnswerUnsupported, ClearBlocked, QuestionGone, QueuedChanged, QueuedGone, SendOutcomeUnknown } =
  await import('../src/errors.js')
const { orca } = await import('../src/orca-runtime.js')

beforeEach(() => {
  calls.length = 0
  failOn = undefined
  drop = undefined
  reply = { ok: true, fence: 3, value: {} }
})

describe('에이전트 쓰기', () => {
  test('fingerprints approval with respondTo:approval', async () => {
    await respondApproval({}, 'sess-0001', 2, { itemId: 'i', revision: 4, optionId: 'deny' })
    const c = calls[0]!
    expect(c.method).toBe('agentSession.respondToApproval')
    const env = c.params.envelope as Record<string, unknown>
    expect(env.expectedRuntimeFence).toBe(2)
    expect(env.payloadFingerprint).toBe(
      orca.structuredAgentSessionPayloadFingerprint({
        method: 'agentSession.respondTo:approval',
        sessionId: 'sess-0001',
        fields: { itemId: 'i', expectedRevision: 4, optionId: 'deny' },
      }),
    )
    expect(c.params).toMatchObject({ itemId: 'i', expectedRevision: 4, optionId: 'deny' })
  })

  test('질문의 답은 respondTo:question 지문으로 보낸다', async () => {
    const answers = [{ questionId: 'q1', optionIds: ['a'], other: '글' }]
    await respondQuestion({}, 'sess-0001', 2, { itemId: 'i', revision: 4, answers }, { structured: true })
    const c = calls[0]!
    const fields = { itemId: 'i', expectedRevision: 4, answers }
    expect(c.method).toBe('agentSession.respondToQuestion')
    expect(c.params).toMatchObject(fields)
    expect((c.params.envelope as Record<string, unknown>).payloadFingerprint).toBe(
      orca.structuredAgentSessionPayloadFingerprint({
        method: 'agentSession.respondTo:question',
        sessionId: 'sess-0001',
        fields,
      }),
    )
  })

  test('묶음 답을 모르는 기기에는 선택지 하나만 보내고, 나머지는 요청하지 않는다', async () => {
    const say = (answers: { questionId: string; optionIds: string[]; other?: string }[]) =>
      respondQuestion({}, 'sess-0001', 2, { itemId: 'i', revision: 4, answers }, { structured: false })
    await say([{ questionId: 'q1', optionIds: ['a'] }])
    expect(calls[0]!.params).toMatchObject({ optionId: 'a' })
    expect(calls[0]!.params).not.toHaveProperty('answers')
    const one = { questionId: 'q1', optionIds: ['a'] }
    for (const bad of [
      [{ ...one, optionIds: ['a', 'b'] }],
      [{ ...one, other: '글' }],
      [one, one],
      [{ ...one, optionIds: [] }],
    ])
      await expect(say(bad)).rejects.toBeInstanceOf(AnswerUnsupported)
    expect(calls).toHaveLength(1)
  })

  test('답을 보낸 뒤 끊기면 결과를 모른다고 하고 다시 보내지 않는다', async () => {
    drop = new Error('closed')
    const a = { itemId: 'i', revision: 4, answers: [{ questionId: 'q1', optionIds: ['a'] }] }
    await expect(respondQuestion({}, 'sess-0001', 2, a, { structured: true })).rejects.toBeInstanceOf(
      SendOutcomeUnknown,
    )
    expect(calls).toHaveLength(1)
  })

  test('이미 끝난 질문이면 QuestionGone이다', async () => {
    reply = { ok: false, refusal: { code: 'agent_session_item_revision_stale', message: 'moved on' } }
    const a = { itemId: 'i', revision: 4, answers: [{ questionId: 'q1', optionIds: ['a'] }] }
    await expect(respondQuestion({}, 'sess-0001', 2, a, { structured: true })).rejects.toBeInstanceOf(QuestionGone)
  })

  test('대기열에 둘 때만 delivery를 붙이고 지문에도 넣는다', async () => {
    await sendAgentMessage({}, 'sess-0001', 1, 'hi')
    await sendAgentMessage({}, 'sess-0001', 1, 'hi', [], { queue: true })
    const print = (i: number) => (calls[i]!.params.envelope as Record<string, unknown>).payloadFingerprint
    expect(calls[0]!.params).not.toHaveProperty('delivery')
    expect(calls[1]!.params).toMatchObject({ delivery: 'queue-if-active' })
    expect(print(0)).not.toBe(print(1))
  })

  test('대기 메시지를 다루고, 이미 전달됐거나 바뀐 것은 했다고 하지 않는다', async () => {
    const act = (a: Parameters<typeof changeQueue>[3], value: object) => {
      reply = { ok: true, fence: 3, value }
      return changeQueue({}, 'sess-0001', 2, a)
    }
    const edit = { op: 'edit', messageId: 'm', version: 'f'.repeat(64), text: '새 글' } as const
    await act({ op: 'send', messageId: 'm' }, {})
    await act({ op: 'resume' }, { resumed: true })
    await act({ op: 'remove', messageId: 'm' }, { deleted: true, messageId: 'm' })
    await act(edit, { status: 'updated' })
    expect(calls.map((c) => c.method)).toEqual([
      'agentSession.queuedMessageSend',
      'agentSession.queuedMessagesResume',
      'agentSession.queuedMessageDelete',
      'agentSession.queuedMessageUpdate',
    ])
    expect(calls[3]!.params).toMatchObject({ messageId: 'm', expectedBodyFingerprint: edit.version, text: '새 글' })
    const gone = { deleted: false, disposition: 'dispatched' }
    await expect(act({ op: 'remove', messageId: 'm' }, gone)).rejects.toBeInstanceOf(QueuedGone)
    await expect(act(edit, { status: 'gone' })).rejects.toBeInstanceOf(QueuedGone)
    await expect(act(edit, { status: 'changed' })).rejects.toBeInstanceOf(QueuedChanged)
    await expect(act(edit, { status: '?' })).rejects.toThrow(/queuedMessageUpdate/)
  })

  test('대기 메시지를 옆 메시지 앞뒤로 옮기고, 기준이 사라졌으면 바뀌었다고 한다', async () => {
    const move = (side: 'before' | 'after', status: string) => {
      reply = { ok: true, fence: 3, value: { messageId: 'm', status } }
      return changeQueue({}, 'sess-0001', 2, { op: 'move', messageId: 'm', side, anchorId: 'n' })
    }
    await move('before', 'moved')
    await move('after', 'unchanged')
    expect(calls.map((c) => c.method)).toEqual(Array(2).fill('agentSession.queuedMessageMove'))
    // orca는 모르는 칸이 있으면 거절한다.
    expect(calls.map(({ params: { envelope: _envelope, ...rest } }) => rest)).toEqual([
      { messageId: 'm', beforeMessageId: 'n' },
      { messageId: 'm', afterMessageId: 'n' },
    ])
    await expect(move('after', 'stale')).rejects.toBeInstanceOf(QueuedChanged)
    await expect(move('after', 'gone')).rejects.toBeInstanceOf(QueuedGone)
    await expect(move('after', '?')).rejects.toThrow(/queuedMessageMove/)
  })

  test('unknown fence goes out as null, not 0', async () => {
    await sendAgentMessage({}, 'sess-0001', 0, 'hi')
    await stopAgent({}, 'sess-0001', 0, { conversationStop: true })
    for (const c of calls) expect((c.params.envelope as Record<string, unknown>).expectedRuntimeFence).toBeNull()
  })

  test('agents list rejects entries without an agent id', async () => {
    reply = { ok: true, agents: [{ agent: 'claude' }] }
    expect(await listAgents({})).toEqual(['claude'])
    reply = { ok: true, agents: [{ agent: 'claude' }, { name: 'x' }] }
    await expect(listAgents({})).rejects.toThrow(/agentSession\.agents/)
  })

  test('stop uses empty fields with conversation-stop capability', async () => {
    await stopAgent({}, 'sess-0001', 1, { turnId: 't1', conversationStop: true })
    expect(Object.keys(calls[0]!.params)).toEqual(['envelope'])
  })

  test('stop sends turnId without it', async () => {
    await stopAgent({}, 'sess-0001', 1, { turnId: 't1', conversationStop: false })
    expect(calls[0]!.params).toMatchObject({ turnId: 't1' })
  })

  test('글 뒤에 그림을 붙여 보낸다', async () => {
    await sendAgentMessage({}, 'sess-0001', 2, '고쳐 줘', ['/store/a.png'])
    expect(calls[0]!.params.body).toEqual({
      kind: 'message',
      role: 'user',
      blocks: [
        { type: 'text', text: '고쳐 줘' },
        { type: 'image-ref', path: '/store/a.png' },
      ],
    })
  })

  test('그림을 나눠 올리고 그 기기의 경로를 준다', async () => {
    const bytes = Buffer.alloc(384 * 1024 + 10, 7)
    reply = { uploadId: 'up-1', path: '/store/up-1/el.png', name: 'el.png', byteLength: bytes.length }
    const path = await uploadAgentImage(
      {},
      { sessionId: 'sess-0001', name: 'el.png', base64: bytes.toString('base64') },
    )
    expect(path).toBe('/store/up-1/el.png')
    expect(calls.map((c) => c.method.split('.')[1])).toEqual([
      'uploadStart',
      'uploadAppend',
      'uploadAppend',
      'uploadCommit',
    ])
    expect(calls[0]!.params).toEqual({ sessionId: 'sess-0001', name: 'el.png', byteLength: bytes.length })
    expect(calls[2]!.params).toEqual({
      uploadId: 'up-1',
      offset: 384 * 1024,
      contentBase64: Buffer.alloc(10, 7).toString('base64'),
    })
  })

  test('올리다 실패하면 취소하고, 모르는 응답은 메서드 이름을 담아 알린다', async () => {
    reply = { uploadId: 'up-1' }
    failOn = 'agentSessionAttachment.uploadAppend'
    const image = { sessionId: 's', name: 'el.png', base64: 'AAAA' }
    await expect(uploadAgentImage({}, image)).rejects.toThrow(/uploadAppend.*boom/)
    expect(calls.at(-1)).toEqual({ method: 'agentSessionAttachment.uploadAbort', params: { uploadId: 'up-1' } })
    failOn = undefined
    await expect(uploadAgentImage({}, image)).rejects.toThrow(/uploadCommit/)
  })

  test('send returns new fence and refusal becomes error', async () => {
    expect(await sendAgentMessage({}, 'sess-0001', 2, '계속')).toEqual({ fence: 3 })
    expect(calls[0]!.params.body).toEqual({ kind: 'message', role: 'user', blocks: [{ type: 'text', text: '계속' }] })
    reply = { ok: false, refusal: { code: 'agent_session_busy', message: 'busy' } }
    await expect(sendAgentMessage({}, 'sess-0001', 2, 'x')).rejects.toThrow(/agentSession\.send: agent_session_busy/)
  })
})

describe('대화 비우기', () => {
  const cleared = { ok: true, fence: 3, value: { command: 'clear', state: 'completed', runtimeFence: 3 } }

  test('글이 아니라 대화 명령으로 보내고 새 fence를 준다', async () => {
    reply = cleared
    expect(await clearAgentSession({}, 'sess-0001', 2)).toEqual({ fence: 3 })
    const { method, params } = calls[0]!
    expect(method).toBe('agentSession.conversationCommand')
    expect(Object.keys(params).sort()).toEqual(['command', 'envelope'])
    expect(params.command).toBe('clear')
    expect(params.envelope).toMatchObject({
      sessionId: 'sess-0001',
      expectedRuntimeFence: 2,
      payloadFingerprint: orca.structuredAgentSessionPayloadFingerprint({
        method: 'agentSession.conversationCommand',
        sessionId: 'sess-0001',
        fields: { command: 'clear' },
      }),
    })
  })

  test('에이전트가 일하는 중이라 거절되면 ClearBlocked로 알린다', async () => {
    reply = {
      ok: false,
      refusal: { code: 'agent_session_operation_invalid', message: 'Wait', details: { reason: 'turnActive' } },
    }
    await expect(clearAgentSession({}, 'sess-0001', 2)).rejects.toBeInstanceOf(ClearBlocked)
  })

  test('다른 거절은 원래 오류로 올린다', async () => {
    reply = {
      ok: false,
      refusal: { code: 'agent_session_operation_invalid', details: { reason: 'rewindUnconfirmed' } },
    }
    const e = await clearAgentSession({}, 'sess-0001', 2).catch((x: unknown) => x)
    expect(e).not.toBeInstanceOf(ClearBlocked)
    expect(String(e)).toMatch(/agentSession\.conversationCommand: agent_session_operation_invalid/)
  })

  test('끝났다는 답이 아니거나 세션이 바뀌면 받은 값을 담아 알린다', async () => {
    reply = { ok: true, fence: 3, value: { command: 'clear', state: 'unknown' } }
    await expect(clearAgentSession({}, 'sess-0001', 2)).rejects.toThrow(/agentSession\.conversationCommand.*unknown/)
    reply = { ...cleared, value: { ...cleared.value, replacementSessionId: 'sess-0002' } }
    await expect(clearAgentSession({}, 'sess-0001', 2)).rejects.toThrow(/agentSession\.conversationCommand.*sess-0002/)
  })
})

describe('에이전트 구독', () => {
  test('status stream maps snapshot/status/removed', () => {
    const got: unknown[] = []
    const cb = createAgentStatusCallbacks('h1', {
      onSnapshot: (s) => got.push(['snap', s.map((x) => x.sessionId)]),
      onStatus: (s) => got.push(['status', s.status]),
      onRemoved: (ids) => got.push(['removed', ids]),
      onEnd: (w) => got.push(['end', w]),
    })
    const r = (result: unknown) => cb.onResponse({ id: '1', ok: true, result })
    r({ type: 'snapshot', sessions: [{ sessionId: 's1', agent: 'claude', status: 'idle', updatedAt: 1 }] })
    r({ type: 'status', session: { sessionId: 's1', agent: 'claude', status: 'working', updatedAt: 2 } })
    r({ type: 'removed', sessionIds: ['s1'] })
    r({ type: 'end' })
    expect(got).toEqual([
      ['snap', ['s1']],
      ['status', 'working'],
      ['removed', ['s1']],
      ['end', { reason: 'end' }],
    ])
  })

  test('agent stream maps snapshot and batch', () => {
    const got: unknown[] = []
    const cb = createAgentStreamCallbacks('sess-0001', {
      onPage: (p) => got.push(['page', p.items.map((i) => i.kind), p.fence, p.working, p.turnId]),
      onBatch: (b) => got.push(['batch', b.items.map((i) => i.id), b.removed, b.fence, b.working, b.contextPercent]),
      onEnd: (w) => got.push(['end', w]),
    })
    const r = (result: unknown) => cb.onResponse({ id: '1', ok: true, result })
    const msg = (id: string, role: string) => ({ itemId: id, revision: 0, body: { kind: 'message', role, blocks: [] } })
    r({
      type: 'snapshot',
      sessionId: 's',
      fence: 2,
      page: { items: [msg('a', 'user')], working: true, latestTurn: { turn: { turnId: 't' } } },
    })
    r({
      type: 'batch',
      sessionId: 's',
      batch: { items: [msg('b', 'assistant')], removedItemIds: ['a'] },
      fence: 3,
      working: false,
      contextUsage: { used: { kind: 'percentage', percentage: 38, capturedAt: 1 } },
    })
    r({ type: 'reset', sessionId: 's', reset: 'journal_gap', fence: 4, page: { items: [] } })
    expect(got).toEqual([
      ['page', ['user'], 2, true, 't'],
      ['batch', ['b'], ['a'], 3, false, 38],
      ['page', [], 4, false, undefined],
    ])
  })

  test('agent stream ends on unknown frame with method name', () => {
    const got: unknown[] = []
    const cb = createAgentStreamCallbacks('sess-0001', {
      onPage: () => {},
      onBatch: () => {},
      onEnd: (w) => got.push(w),
    })
    cb.onResponse({ id: '1', ok: true, result: { type: 'weird' } })
    expect(String((got[0] as { error: string }).error)).toMatch(/agentSession\.subscribe:.*모르는 프레임/)
  })
})

test('일반 Codex 대화의 모델과 강도를 세션에 묶어 한 번에 저장한다', async () => {
  const { rememberCodexPicks } = await import('../src/agent-session.js')
  reply = { ok: true }
  await rememberCodexPicks({}, 's1', 'm', 'high')
  expect(calls).toEqual([
    {
      method: 'settings.mutateNativeChatSessionOptions',
      params: {
        type: 'apply-picks',
        agent: 'codex',
        sessionId: 's1',
        picks: [
          { optionId: 'model', modelId: 'm', value: 'm' },
          { optionId: 'effort', modelId: 'm', value: 'high' },
        ],
      },
    },
  ])
  reply = { ok: false }
  await expect(rememberCodexPicks({}, 's1', 'm')).rejects.toThrow()
})

test('이전 기록에서는 다른 세션과 세대, 멈춘 커서를 거부하고 초기화 경계를 지킨다', async () => {
  const cursor = { epoch: 'e', sequence: 20 }
  const row = (sequence: number) => ({
    sequence,
    itemId: String(sequence),
    revision: 0,
    body: { kind: 'status', text: 'test' },
  })
  const page = {
    sessionId: 's1',
    epoch: 'e',
    direction: 'before',
    hasOlder: true,
    window: { oldest: { epoch: 'e', sequence: 1 } },
    items: [row(1), row(2), row(3)],
  }
  const read = () => olderAgentPage({}, 's1', cursor)
  reply = { ok: true, page }
  expect(await read()).toMatchObject({
    older: page.window.oldest,
    items: [{ historical: true }, { historical: true }, { historical: true }],
  })
  expect(calls[0]).toMatchObject({
    method: 'agentSession.history',
    params: { cursor, limit: 200, direction: 'before' },
  })
  for (const patch of [{ epoch: 'other' }, { sessionId: 's2' }, { window: { oldest: cursor } }, { items: [row(20)] }]) {
    reply = { ok: true, page: { ...page, ...patch } }
    await expect(read()).rejects.toThrow()
  }
  reply = {
    ok: true,
    page: { ...page, items: [row(1), { ...row(2), body: { kind: 'status', contextClear: {} } }, row(3)] },
  }
  const result = await read()
  expect(result.older).toBeUndefined()
  expect(result.items.map((i) => i.id)).toEqual(['2', '3'])
})

test('도구 출력은 같은 항목과 버전만 허용하고 원본 크기를 보존한다', async () => {
  const item = {
    itemId: 't',
    revision: 2,
    body: { kind: 'tool-call', output: { head: '앞부분', truncated: true, byteLength: 50000 } },
  }
  reply = { item }
  expect(await readToolOutput({}, 's', 't', 2)).toEqual({ text: '앞부분', totalBytes: 50000 })
  expect(calls[0]).toMatchObject({ method: 'agentSession.item', params: { sessionId: 's', itemId: 't' } })
  await expect(readToolOutput({}, 's', 'other', 2)).rejects.toThrow()
  await expect(readToolOutput({}, 's', 't', 1)).rejects.toThrow()
})

test('명령과 스킬을 세션별로 조회하고 파일 경로나 여러 줄의 명령은 노출하지 않는다', async () => {
  reply = {
    commandsPending: true,
    commands: [
      { name: 'compact', kind: 'command', argumentHint: '[focus]' },
      { name: '검토', kind: 'skill', path: '/secret/SKILL.md', displayName: 'UI 검토' },
      { name: 'a\nb', kind: 'command' },
      { kind: 'skill', name: '/wrong' },
      { kind: 'unknown', name: 'x' },
    ],
  }
  expect(await agentCommands({}, 's1')).toEqual({
    pending: true,
    commands: [
      { name: 'compact', kind: 'command', argumentHint: '[focus]' },
      { name: '검토', kind: 'skill', displayName: 'UI 검토' },
    ],
  })
  expect(calls).toEqual([{ method: 'agentSession.commands', params: { sessionId: 's1' } }])
})

test('시작 시각은 호스트가 준 값을 쓰고 추천의 생략과 해제를 구분한다', () => {
  const pages: unknown[] = []
  const batches: unknown[] = []
  const stream = createAgentStreamCallbacks('s1', {
    onPage: (p) => pages.push(p),
    onBatch: (b) => batches.push(b),
    onEnd: (e) => {
      throw Error(String(e.error))
    },
  })
  const receive = (result: unknown) => stream.onResponse({ id: 'x', ok: true, result })
  receive({
    type: 'snapshot',
    sessionId: 's1',
    page: {
      items: [],
      working: true,
      latestTurn: { observedAt: 20, turn: { turnId: '1', requestedAt: 10, startedAt: 12 } },
    },
  })
  expect(pages[0]).toMatchObject({ startedAt: 10, working: true })
  const batch = { type: 'batch', sessionId: 's1', batch: { items: [] } }
  const promptSuggestion = { id: 'p1', text: 'Review changes' }
  receive({ ...batch, promptSuggestion })
  receive(batch)
  receive({ ...batch, promptSuggestion: null })
  expect(batches[0]).toMatchObject({ promptSuggestion })
  expect(batches[1]).not.toHaveProperty('promptSuggestion')
  expect(batches[2]).toMatchObject({ promptSuggestion: null })
})

test('세션이 없는 스킬 검색은 워크트리와 에이전트로 범위를 정하고 플러그인 경로를 제거한다', async () => {
  reply = {
    compact: true,
    roots: ['/private'],
    skills: [
      { name: 'review', description: '설명\n두 번째 줄', skillFilePath: '/private/review/SKILL.md' },
      { name: 'review', description: '중복' },
      { name: 'plugin title', pluginName: 'studio', directoryPath: 'C:\\secret\\draw', skillFilePath: 'local' },
      { name: '/wrong' },
      { name: 'unsafe\nname' },
      { name: '$.x' },
      { name: 'a', pluginName: '../../x', directoryPath: 'tool' },
    ],
  }
  expect(await workspaceSkills({}, 'w', 'claude')).toEqual({
    pending: false,
    commands: [
      { kind: 'skill', name: 'review', description: '설명 두 번째 줄' },
      { kind: 'skill', name: 'studio:draw' },
    ],
  })
  expect(calls).toEqual([{ method: 'skills.discover', params: { worktreeId: 'w', agent: 'claude', compact: true } }])
  reply = { skills: [{ name: 'unfiltered' }] }
  await expect(workspaceSkills({}, 'w', 'codex')).rejects.toThrow()
})

test('모델을 조회 중인 호스트에서만 같은 워크트리의 최종 목록을 기다린다', async () => {
  const catalog = { origin: 'probe', models: [{ id: 'opus' }] }
  reply = ({ waitForListing }: { waitForListing?: boolean }) =>
    waitForListing ? catalog : { origin: 'unknown', listingInProgress: true }
  expect(await agentModelCatalog({}, 'claude', 'work')).toMatchObject([{ id: 'opus' }])
  const params = { agent: 'claude', worktree: 'id:work' }
  expect(calls.map((c) => c.params)).toEqual([params, { ...params, waitForListing: true }])
  reply = catalog
  await agentModelCatalog({}, 'claude', 'work')
  expect(calls).toHaveLength(3)
})
test('기다리던 목록을 읽지 못해도 앞서 받은 모델을 유지한다', async () => {
  reply = ({ waitForListing }: { waitForListing?: boolean }) => {
    if (waitForListing) throw new Error('timeout')
    return { origin: 'probe', models: [{ id: 'opus' }], listingInProgress: true }
  }
  expect(await agentModelCatalog({}, 'claude', 'work')).toMatchObject([{ id: 'opus' }])
  expect(calls).toHaveLength(2)
})

test('채팅에 걸린 것을 구독 없이 읽고, 기기가 알려 주지 않은 값은 모른다고 한다', async () => {
  const card = { messageId: 'm', state: 'waiting', body: { blocks: [{ type: 'text', text: '다음' }] } }
  reply = {
    ok: true,
    page: { working: true, actionablePromptIds: ['a'], queuedMessages: [card], backgroundTasks: { tasks: [{}, {}] } },
  }
  expect(await agentLoad({}, 's')).toEqual({ working: true, asks: 1, queued: 1, background: 2 })
  expect(calls).toEqual([{ method: 'agentSession.history', params: { sessionId: 's', direction: 'tail', limit: 1 } }])
  // 빈 값은 없다는 뜻이고, 빠진 칸은 모른다는 뜻이다. reset 응답도 page를 준다.
  reply = {
    ok: false,
    page: { working: false, actionablePromptIds: [], queuedMessages: null, backgroundTasks: null },
  }
  expect(await agentLoad({}, 's')).toEqual({ working: false, asks: 0, queued: 0, background: 0 })
  reply = { ok: true, page: {} }
  expect(await agentLoad({}, 's')).toEqual({ working: null, asks: null, queued: null, background: null })
  for (const state of [{ state: 'monitoring' }, { tasks: [], incomplete: true }]) {
    reply = { ok: true, page: { backgroundTasks: state } }
    expect((await agentLoad({}, 's')).background).toBeNull()
  }
  reply = { ok: true }
  await expect(agentLoad({}, 's')).rejects.toThrow('agentSession.history')
})
