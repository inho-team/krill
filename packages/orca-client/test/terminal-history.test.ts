import { imagePath } from '../src/chat-image.js'
import { beforeEach, expect, test, vi } from 'vitest'
import { readTerminalImage, readTerminalPage, sourceFor } from '../src/terminal-history.js'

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
        { type: 'text', text: 'question' },
        { type: 'image-ref', path: '/host/hidden' },
      ],
    },
    {
      id: '2',
      role: 'assistant',
      timestamp: null,
      blocks: [
        { type: 'tool-call', callId: 'a', name: 'Read', input: { name: 'x' } },
        { type: 'text', text: 'answer' },
      ],
    },
    {
      id: '3',
      role: 'tool',
      timestamp: null,
      blocks: [{ type: 'tool-result', callId: 'a', output: 'failed', isError: true }],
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
test('reads with the session the host reported and returns only the page and tool results', async () => {
  const result = await readTerminalPage({}, pane, target)
  expect(result).toMatchObject({
    model: 'example-model',
    effort: 'high',
    limited: false,
    beforeOffset: 40,
    items: [
      { kind: 'user', text: 'question', observedAt: 123, files: ['hidden'], images: 1 },
      { kind: 'tool', tool: { name: 'Read', state: 'failed', output: 'failed' } },
      { kind: 'assistant', text: 'answer' },
    ],
  })
  expect(imagePath(result!.items[0], 0)).toBe('/host/hidden')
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
test('does not read other panes, runs or sessions, or duplicate targets', async () => {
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
test('drops the record if the provider session changes during the call', async () => {
  rpc
    .mockResolvedValueOnce(frame)
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce({
      ...frame,
      tabs: [{ ...tab, agentStatus: { ...tab.agentStatus, providerSession: { id: 'new' } } }],
    })
  expect(await readTerminalPage({}, pane, target)).toBeNull()
})
test('preserves image-only rows and ordinary attachments, and hides paths and inline data', async () => {
  const blocks = ['C:\\private\\x.png', 'data:image/png;base64,SECRET', 'https://example.org/y.png', undefined].map(
    (path) => ({ type: 'image-ref', path }),
  )
  rpc.mockResolvedValueOnce(frame).mockResolvedValueOnce({
    ...page,
    messages: [
      { ...page.messages[0], blocks },
      {
        ...page.messages[0],
        id: 'other',
        blocks: [{ type: 'text', text: 'body\n@/private/agent-session-attachments/a.pdf' }, blocks[0]],
      },
    ],
  })
  const result = await readTerminalPage({}, pane, target)
  expect(result?.items).toMatchObject([
    { images: 4, files: ['x.png', 'image', 'image', 'image'] },
    { text: 'body', files: ['x.png', 'a.pdf'] },
  ])
  expect(JSON.stringify(result)).not.toMatch(/private|SECRET|example.org/)
  expect(imagePath(result!.items[0], 1)).toBe('')
})
test('checks that the run and record are the same before and after reading an image', async () => {
  const source = (await sourceFor({}, pane, target))!.source
  const controller = new AbortController()
  const read = () => readTerminalImage({}, pane, target, source, '/host/x.png', controller.signal)
  const png = { isImage: true, mimeType: 'image/png', content: 'QUJD' }
  rpc.mockResolvedValueOnce(frame).mockResolvedValueOnce(png).mockResolvedValueOnce(frame)
  expect(await read()).toEqual({ ok: true, mimeType: 'image/png', data: 'QUJD' })
  rpc
    .mockResolvedValueOnce(frame)
    .mockResolvedValueOnce(png)
    .mockResolvedValueOnce({ ...frame, tabs: [] })
  expect(await read()).toEqual({ ok: false })
  controller.abort()
  expect(await read()).toEqual({ ok: false })
  expect(rpc.mock.calls.filter((c) => c[1] === 'files.readChatImage')).toHaveLength(2)
})

test('text sent by another sender in the terminal is excluded from recall, without sender info', async () => {
  const messages = ['from', 'asker', 'automationRun'].map((k) => ({
    ...page.messages[0],
    id: k,
    [k]: { id: 'foreign' },
  }))
  rpc.mockImplementation(async (_, method, _params, schema) =>
    schema.parse(method === 'session.tabs.list' ? frame : { ...page, messages }),
  )
  const result = await readTerminalPage({}, pane, target)
  expect(result?.items.map((i) => i.excludeFromRecall)).toEqual([true, true, true])
  expect(JSON.stringify(result)).not.toContain('foreign')
})
