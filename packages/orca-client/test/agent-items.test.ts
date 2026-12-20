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

describe('orca 항목 → krill 항목', () => {
  test('maps user and assistant text', () => {
    expect(mapAgentItem(item({ kind: 'message', role: 'user', blocks: [{ type: 'text', text: '안녕' }] }))).toEqual({
      id: 'i1',
      revision: 2,
      kind: 'user',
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
      tool: { name: 'Read', input: '{"file_path":"a.ts"}', state: 'failed', output: 'body' },
    })
  })

  test('maps approval with options and pending state', () => {
    expect(
      mapAgentItem(
        item({
          kind: 'approval',
          title: 'Bash',
          toolName: 'Bash',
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
      revision: 2,
      kind: 'approval',
      approval: {
        title: 'Bash',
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
