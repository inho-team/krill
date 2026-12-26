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
      if (failOn === method) return { id: 'x', ok: false, error: { code: 'boom', message: 'full' } }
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

describe('agent writes', () => {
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

  test('the answer to a question is sent with the respondTo:question fingerprint', async () => {
    const answers = [{ questionId: 'q1', optionIds: ['a'], other: 'text' }]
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

  test('sends only a single option to a device that does not know grouped answers, and does not request the rest', async () => {
    const say = (answers: { questionId: string; optionIds: string[]; other?: string }[]) =>
      respondQuestion({}, 'sess-0001', 2, { itemId: 'i', revision: 4, answers }, { structured: false })
    await say([{ questionId: 'q1', optionIds: ['a'] }])
    expect(calls[0]!.params).toMatchObject({ optionId: 'a' })
    expect(calls[0]!.params).not.toHaveProperty('answers')
    const one = { questionId: 'q1', optionIds: ['a'] }
    for (const bad of [
      [{ ...one, optionIds: ['a', 'b'] }],
      [{ ...one, other: 'text' }],
      [one, one],
      [{ ...one, optionIds: [] }],
    ])
      await expect(say(bad)).rejects.toBeInstanceOf(AnswerUnsupported)
    expect(calls).toHaveLength(1)
  })

  test('if disconnected after sending an answer, says the result is unknown and does not send again', async () => {
    drop = new Error('closed')
    const a = { itemId: 'i', revision: 4, answers: [{ questionId: 'q1', optionIds: ['a'] }] }
    await expect(respondQuestion({}, 'sess-0001', 2, a, { structured: true })).rejects.toBeInstanceOf(
      SendOutcomeUnknown,
    )
    expect(calls).toHaveLength(1)
  })

  test('a question that is already finished gives QuestionGone', async () => {
    reply = { ok: false, refusal: { code: 'agent_session_item_revision_stale', message: 'moved on' } }
    const a = { itemId: 'i', revision: 4, answers: [{ questionId: 'q1', optionIds: ['a'] }] }
    await expect(respondQuestion({}, 'sess-0001', 2, a, { structured: true })).rejects.toBeInstanceOf(QuestionGone)
  })

  test('adds delivery only when queueing, and includes it in the fingerprint', async () => {
    await sendAgentMessage({}, 'sess-0001', 1, 'hi')
    await sendAgentMessage({}, 'sess-0001', 1, 'hi', [], { queue: true })
    const print = (i: number) => (calls[i]!.params.envelope as Record<string, unknown>).payloadFingerprint
    expect(calls[0]!.params).not.toHaveProperty('delivery')
    expect(calls[1]!.params).toMatchObject({ delivery: 'queue-if-active' })
    expect(print(0)).not.toBe(print(1))
  })

  test('handles queued messages, and does not claim success for ones already delivered or changed', async () => {
    const act = (a: Parameters<typeof changeQueue>[3], value: object) => {
      reply = { ok: true, fence: 3, value }
      return changeQueue({}, 'sess-0001', 2, a)
    }
    const edit = { op: 'edit', messageId: 'm', version: 'f'.repeat(64), text: 'new text' } as const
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
    expect(calls[3]!.params).toMatchObject({ messageId: 'm', expectedBodyFingerprint: edit.version, text: 'new text' })
    const gone = { deleted: false, disposition: 'dispatched' }
    await expect(act({ op: 'remove', messageId: 'm' }, gone)).rejects.toBeInstanceOf(QueuedGone)
    await expect(act(edit, { status: 'gone' })).rejects.toBeInstanceOf(QueuedGone)
    await expect(act(edit, { status: 'changed' })).rejects.toBeInstanceOf(QueuedChanged)
    await expect(act(edit, { status: '?' })).rejects.toThrow(/queuedMessageUpdate/)
  })

  test('moves a queued message before or after a neighbor, and says it changed if the anchor is gone', async () => {
    const move = (side: 'before' | 'after', status: string) => {
      reply = { ok: true, fence: 3, value: { messageId: 'm', status } }
      return changeQueue({}, 'sess-0001', 2, { op: 'move', messageId: 'm', side, anchorId: 'n' })
    }
    await move('before', 'moved')
    await move('after', 'unchanged')
    expect(calls.map((c) => c.method)).toEqual(Array(2).fill('agentSession.queuedMessageMove'))
    // orca refuses if there is an unknown field.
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

  test('sends images after the text', async () => {
    await sendAgentMessage({}, 'sess-0001', 2, 'please fix', ['/store/a.png'])
    expect(calls[0]!.params.body).toEqual({
      kind: 'message',
      role: 'user',
      blocks: [
        { type: 'text', text: 'please fix' },
        { type: 'image-ref', path: '/store/a.png' },
      ],
    })
  })

  test('uploads an image in chunks and gives its path on that device', async () => {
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

  test('cancels if an upload fails, and reports an unknown response with the method name', async () => {
    reply = { uploadId: 'up-1' }
    failOn = 'agentSessionAttachment.uploadAppend'
    const image = { sessionId: 's', name: 'el.png', base64: 'AAAA' }
    await expect(uploadAgentImage({}, image)).rejects.toThrow(/uploadAppend.*boom/)
    expect(calls.at(-1)).toEqual({ method: 'agentSessionAttachment.uploadAbort', params: { uploadId: 'up-1' } })
    failOn = undefined
    await expect(uploadAgentImage({}, image)).rejects.toThrow(/uploadCommit/)
  })

  test('send returns new fence and refusal becomes error', async () => {
    expect(await sendAgentMessage({}, 'sess-0001', 2, 'continue')).toEqual({ fence: 3 })
    expect(calls[0]!.params.body).toEqual({
      kind: 'message',
      role: 'user',
      blocks: [{ type: 'text', text: 'continue' }],
    })
    reply = { ok: false, refusal: { code: 'agent_session_busy', message: 'busy' } }
    await expect(sendAgentMessage({}, 'sess-0001', 2, 'x')).rejects.toThrow(/agentSession\.send: agent_session_busy/)
  })
})

describe('clearing the conversation', () => {
  const cleared = { ok: true, fence: 3, value: { command: 'clear', state: 'completed', runtimeFence: 3 } }

  test('sends it as a conversation command rather than text, and gives the new fence', async () => {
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

  test('reports ClearBlocked when refused because the agent is working', async () => {
    reply = {
      ok: false,
      refusal: { code: 'agent_session_operation_invalid', message: 'Wait', details: { reason: 'turnActive' } },
    }
    await expect(clearAgentSession({}, 'sess-0001', 2)).rejects.toBeInstanceOf(ClearBlocked)
  })

  test('passes other refusals on as the original error', async () => {
    reply = {
      ok: false,
      refusal: { code: 'agent_session_operation_invalid', details: { reason: 'rewindUnconfirmed' } },
    }
    const e = await clearAgentSession({}, 'sess-0001', 2).catch((x: unknown) => x)
    expect(e).not.toBeInstanceOf(ClearBlocked)
    expect(String(e)).toMatch(/agentSession\.conversationCommand: agent_session_operation_invalid/)
  })

  test('reports with the received value if the answer does not say it finished or the session changed', async () => {
    reply = { ok: true, fence: 3, value: { command: 'clear', state: 'unknown' } }
    await expect(clearAgentSession({}, 'sess-0001', 2)).rejects.toThrow(/agentSession\.conversationCommand.*unknown/)
    reply = { ...cleared, value: { ...cleared.value, replacementSessionId: 'sess-0002' } }
    await expect(clearAgentSession({}, 'sess-0001', 2)).rejects.toThrow(/agentSession\.conversationCommand.*sess-0002/)
  })
})

describe('agent subscription', () => {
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
    expect(String((got[0] as { error: string }).error)).toMatch(/agentSession\.subscribe:.*Unknown frame/)
  })
})

test('in older history, rejects other sessions and generations and a stuck cursor, and respects the clear boundary', async () => {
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

test('allows tool output only for the same item and revision, and preserves the original size', async () => {
  const item = {
    itemId: 't',
    revision: 2,
    body: { kind: 'tool-call', output: { head: 'beginning', truncated: true, byteLength: 50000 } },
  }
  reply = { item }
  expect(await readToolOutput({}, 's', 't', 2)).toEqual({ text: 'beginning', totalBytes: 50000 })
  expect(calls[0]).toMatchObject({ method: 'agentSession.item', params: { sessionId: 's', itemId: 't' } })
  await expect(readToolOutput({}, 's', 'other', 2)).rejects.toThrow()
  await expect(readToolOutput({}, 's', 't', 1)).rejects.toThrow()
})

test('queries commands and skills per session without exposing file paths or multi-line commands', async () => {
  reply = {
    commandsPending: true,
    commands: [
      { name: 'compact', kind: 'command', argumentHint: '[focus]' },
      { name: 'inspect', kind: 'skill', path: '/secret/SKILL.md', displayName: 'UI review' },
      { name: 'a\nb', kind: 'command' },
      { kind: 'skill', name: '/wrong' },
      { kind: 'unknown', name: 'x' },
    ],
  }
  expect(await agentCommands({}, 's1')).toEqual({
    pending: true,
    commands: [
      { name: 'compact', kind: 'command', argumentHint: '[focus]' },
      { name: 'inspect', kind: 'skill', displayName: 'UI review' },
    ],
  })
  expect(calls).toEqual([{ method: 'agentSession.commands', params: { sessionId: 's1' } }])
})

test('uses the start time given by the host, and distinguishes an omitted suggestion from a cleared one', () => {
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

test('scopes skill search without a session to the worktree and agent, and removes plugin paths', async () => {
  reply = {
    compact: true,
    roots: ['/private'],
    skills: [
      { name: 'review', description: 'description\nsecond line', skillFilePath: '/private/review/SKILL.md' },
      { name: 'review', description: 'duplicate' },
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
      { kind: 'skill', name: 'review', description: 'description second line' },
      { kind: 'skill', name: 'studio:draw' },
    ],
  })
  expect(calls).toEqual([{ method: 'skills.discover', params: { worktreeId: 'w', agent: 'claude', compact: true } }])
  reply = { skills: [{ name: 'unfiltered' }] }
  await expect(workspaceSkills({}, 'w', 'codex')).rejects.toThrow()
})

test('waits for the final list of the same worktree only on a host that is querying models', async () => {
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
test('keeps the models received earlier even if the awaited list cannot be read', async () => {
  reply = ({ waitForListing }: { waitForListing?: boolean }) => {
    if (waitForListing) throw new Error('timeout')
    return { origin: 'probe', models: [{ id: 'opus' }], listingInProgress: true }
  }
  expect(await agentModelCatalog({}, 'claude', 'work')).toMatchObject([{ id: 'opus' }])
  expect(calls).toHaveLength(2)
})

test('reads what is pending in a chat without subscribing, and says unknown for values the device did not report', async () => {
  const card = { messageId: 'm', state: 'waiting', body: { blocks: [{ type: 'text', text: 'next' }] } }
  reply = {
    ok: true,
    page: { working: true, actionablePromptIds: ['a'], queuedMessages: [card], backgroundTasks: { tasks: [{}, {}] } },
  }
  expect(await agentLoad({}, 's')).toEqual({ working: true, asks: 1, queued: 1, background: 2 })
  expect(calls).toEqual([{ method: 'agentSession.history', params: { sessionId: 's', direction: 'tail', limit: 1 } }])
  // An empty value means none; a missing field means unknown. A reset response also gives a page.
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
