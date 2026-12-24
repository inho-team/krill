import { beforeEach, expect, test, vi } from 'vitest'
import { readTerminalPage } from '../src/terminal-history.js'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('../src/rpc.js', () => ({ callOrca: rpc }))
const pane = { worktreeId: 'repo::/example', tabId: 'tab', leafId: 'left', ptyId: 'pty' }
const target = { sessionId: 'orca', incarnation: 'inc', agent: 'claude' }
const tab = {
  type: 'terminal',
  parentTabId: 'tab',
  leafId: 'left',
  ptyId: 'pty',
  incarnationId: 'inc',
  agentStatus: {
    agentType: 'claude',
    model: 'example-model',
    orcaSessionId: 'orca',
    providerSession: { effort: 'high', id: 'provider-id', transcriptPath: '/host/example.jsonl' },
  },
}
const frame = { worktree: pane.worktreeId, tabs: [tab] }
const page = {
  beforeOffset: 40,
  hasMore: true,
  messages: [
    {
      id: '1',
      role: 'user',
      timestamp: 123,
      blocks: [
        { type: 'text', text: '질문' },
        { type: 'image-ref', path: '/host/hidden' },
      ],
    },
    {
      id: '2',
      role: 'assistant',
      timestamp: null,
      blocks: [
        { type: 'tool-call', callId: 'a', name: 'Read', input: { name: 'x' } },
        { type: 'text', text: '답' },
      ],
    },
    {
      id: '3',
      role: 'tool',
      timestamp: null,
      blocks: [{ type: 'tool-result', callId: 'a', output: '실패', isError: true }],
    },
  ],
}
beforeEach(() => {
  rpc.mockReset().mockImplementation(async (_, method, params, schema) => {
    if (method === 'session.tabs.list') {
      expect(params).toEqual({ worktree: 'id:' + pane.worktreeId })
      return schema.parse(frame)
    }
    expect(method).toBe('nativeChat.readSession')
    return schema.parse(page)
  })
})
test('호스트가 알려준 세션으로 읽고 페이지와 도구 결과만 반환한다', async () => {
  const result = await readTerminalPage({}, pane, target)
  expect(result).toMatchObject({
    model: 'example-model',
    effort: 'high',
    limited: true,
    beforeOffset: 40,
    items: [
      { kind: 'user', text: '질문', observedAt: 123 },
      { kind: 'tool', tool: { name: 'Read', state: 'failed', output: '실패' } },
      { kind: 'assistant', text: '답' },
    ],
  })
  expect(JSON.stringify(result)).not.toMatch(/provider-id|\/host\//)
  expect(await readTerminalPage({}, pane, target, { source: result!.source, beforeOffset: 80 })).toEqual(result)
  expect(rpc.mock.calls[4]![2]).toMatchObject({
    agent: 'claude',
    sessionId: 'provider-id',
    beforeOffset: 80,
    limit: 200,
    capabilities: { transcriptSourceOrder: 1 },
  })
  expect(await readTerminalPage({}, pane, target, { source: result!.source, beforeOffset: 40 })).toBeNull()
})
test('다른 칸이나 실행, 세션 또는 중복된 대상을 읽지 않는다', async () => {
  for (const tabs of [
    [tab, tab],
    [{ ...tab, leafId: 'right' }],
    [{ ...tab, incarnationId: 'other' }],
    [{ ...tab, agentStatus: { ...tab.agentStatus, orcaSessionId: 'other' } }],
  ]) {
    rpc.mockResolvedValueOnce({ ...frame, tabs })
    expect(await readTerminalPage({}, pane, target)).toBeNull()
  }
  expect(await readTerminalPage({}, pane, target, { source: '0'.repeat(64), beforeOffset: 80 })).toBeNull()
  expect(rpc.mock.calls.every((c) => c[1] === 'session.tabs.list')).toBe(true)
})
test('호출 도중 제공자 세션이 바뀌면 해당 기록은 버린다', async () => {
  rpc
    .mockResolvedValueOnce(frame)
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce({
      ...frame,
      tabs: [{ ...tab, agentStatus: { ...tab.agentStatus, providerSession: { id: 'new' } } }],
    })
  expect(await readTerminalPage({}, pane, target)).toBeNull()
})
