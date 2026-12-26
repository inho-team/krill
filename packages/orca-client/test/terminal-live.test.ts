import { imagePath } from '../src/chat-image.js'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { RemoteRuntimeTransportCallbacks } from '../src/orca-runtime.js'
import { watchTerminalPage } from '../src/terminal-live.js'
import { sourceFor } from '../src/terminal-history.js'
const rpc = vi.hoisted(() => ({
  callOrca: vi.fn(),
  ensureClientHome: vi.fn(),
  subscribeRemoteRuntimeTransport: vi.fn(),
}))
vi.mock('../src/orca-runtime.js', () => ({ orca: rpc }))
vi.mock('../src/rpc.js', () => rpc)
const pane = { worktreeId: 'tree', tabId: 'tab', leafId: 'leaf', ptyId: 'pty' }
const target = { sessionId: 'session', agent: 'claude', incarnation: 'process', status: 'idle' } as const
const frame = {
  worktree: 'tree',
  tabs: [
    {
      type: 'terminal',
      parentTabId: 'tab',
      leafId: 'leaf',
      ptyId: 'pty',
      incarnationId: 'process',
      agentStatus: {
        state: 'working',
        agentType: 'claude',
        orcaSessionId: 'session',
        model: 'example-model',
        providerSession: { id: 'synthetic', effort: 'high' },
      },
    },
  ],
}
const row = (i: number, text = String(i), source = 'transcript') => ({
  id: String(i),
  source,
  role: 'assistant',
  timestamp: null,
  transcriptOrder: i,
  blocks: [{ type: 'text', text }],
})
const snapshot = { type: 'snapshot', hasMore: false, beforeOffset: 0, messages: [row(0)] }
beforeEach(() => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  rpc.callOrca.mockResolvedValue(frame)
})
afterEach(() => {
  vi.useRealTimers()
})
async function setup() {
  const source = await sourceFor({}, pane, target)
  const sink = { page: vi.fn(), end: vi.fn() }
  const close = vi.fn()
  rpc.subscribeRemoteRuntimeTransport.mockResolvedValue({ close })
  const stream = watchTerminalPage({}, pane, target, source!.source, sink)
  await vi.advanceTimersByTimeAsync(0)
  const args = rpc.subscribeRemoteRuntimeTransport.mock.calls[0]!
  expect(args[1]).toBe('nativeChat.subscribe')
  expect(args[2]).toMatchObject({
    sessionId: 'synthetic',
    capabilities: { transcriptSourceOrder: 1, transcriptPending: 1 },
  })
  const callbacks: RemoteRuntimeTransportCallbacks = args[4]
  const emit = (result: unknown) => callbacks.onResponse({ id: 'x', ok: true, result })
  return { sink, stream, emit, close, callbacks }
}
test('does not clear a record that is being prepared, and merges overlapping updates by source priority', async () => {
  const { sink, emit, stream, close } = await setup()
  emit({ ...snapshot, pending: true, messages: [] })
  await vi.advanceTimersByTimeAsync(100)
  expect(sink.page).not.toHaveBeenCalled()
  emit(snapshot)
  emit({ type: 'appended', messages: [row(0, 'done'), row(1)] })
  emit({ type: 'appended', messages: [row(0, 'screen', 'scrape')] })
  await vi.advanceTimersByTimeAsync(60)
  expect(sink.page).toHaveBeenCalledTimes(1)
  expect(sink.page).toHaveBeenCalledWith(
    expect.objectContaining({
      status: 'working',
      model: 'example-model',
      effort: 'high',
      items: [expect.objectContaining({ text: 'done' }), expect.objectContaining({ text: '1' })],
    }),
    false,
  )
  emit({ ...snapshot, type: 'replacement', messages: [row(3)] })
  await vi.advanceTimersByTimeAsync(60)
  expect(sink.page).toHaveBeenLastCalledWith(
    expect.objectContaining({ items: [expect.objectContaining({ text: '3' })] }),
    true,
  )
  stream.close()
  expect(close).toHaveBeenCalledOnce()
})
test('keeps rows of one source record together across the 200-row boundary', async () => {
  const { sink, emit, stream } = await setup()
  emit({
    ...snapshot,
    messages: Array.from({ length: 200 }, (_, i) => (i === 2 ? { ...row(3), transcriptOrder: 2 } : row(i + 1))),
  })
  emit({ type: 'appended', messages: [{ ...row(201), transcriptOrder: 201 }, row(202)] })
  await vi.advanceTimersByTimeAsync(60)
  expect(sink.page.mock.calls[0]![0]).toMatchObject({ beforeOffset: 2 })
  expect(sink.page.mock.calls[0]![0].items).toHaveLength(201)
  stream.close()
})
test('does not expose late records if the pane changes during the check or the subscription is closed', async () => {
  const { sink, emit, callbacks, close } = await setup()
  rpc.callOrca.mockResolvedValueOnce({ ...frame, tabs: [] })
  emit(snapshot)
  await vi.advanceTimersByTimeAsync(60)
  callbacks.onClose?.()
  emit(snapshot)
  await vi.advanceTimersByTimeAsync(60)
  expect(sink.page).not.toHaveBeenCalled()
  expect(sink.end).toHaveBeenCalledOnce()
  expect(close).toHaveBeenCalledOnce()
})

test('closing the subscription cancels the pending target check and ignores late results', async () => {
  const { stream, sink, emit, close } = await setup()
  const pending = Promise.withResolvers<unknown>()
  rpc.callOrca.mockReturnValueOnce(pending.promise)
  emit(snapshot)
  await vi.advanceTimersByTimeAsync(60)
  const signal = rpc.callOrca.mock.calls.at(-1)![4].signal
  expect(signal.aborted).toBe(false)
  stream.close()
  expect(signal.aborted).toBe(true)
  pending.resolve(frame)
  await vi.advanceTimersByTimeAsync(0)
  expect(sink.page).not.toHaveBeenCalled()
  expect(sink.end).not.toHaveBeenCalled()
  expect(close).toHaveBeenCalledOnce()
})

test('passes an unknown frame as a subscription error with the method and received value', async () => {
  const { sink, emit, close } = await setup()
  const received = { type: 'unknown', messages: [] }
  emit(received)
  expect(sink.end).toHaveBeenCalledWith(
    expect.objectContaining({ name: 'UnexpectedOrcaResponse', method: 'nativeChat.subscribe', received }),
  )
  expect(close).toHaveBeenCalledOnce()
  expect(sink.page).not.toHaveBeenCalled()
})
test('finds the original path of an image added live only outside the item', async () => {
  const { sink, stream, emit } = await setup()
  emit(snapshot)
  emit({
    type: 'appended',
    messages: [{ ...row(2), role: 'user', blocks: [{ type: 'image-ref', path: '/host/x.png' }] }],
  })
  await vi.advanceTimersByTimeAsync(60)
  const item = sink.page.mock.calls.at(-1)![0].items[1]
  expect(imagePath(item, 0)).toBe('/host/x.png')
  expect(JSON.stringify(item)).not.toContain('/host/')
  stream.close()
})
