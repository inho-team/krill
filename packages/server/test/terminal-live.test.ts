import { expect, test, vi } from 'vitest'
import type { TerminalConversation } from '@pitter/protocol'
import { terminalWatches } from '../src/terminals/terminal-live.js'
const resolve = vi.hoisted(() => vi.fn())
vi.mock('@pitter/orca-client', () => ({ resolveTerminalChat: resolve }))
vi.mock('../src/hosts/daemon-links.js', () => ({ isDaemonTerminal: () => false }))
const binding = { sessionId: 's', incarnation: 'i' }
const request = {
  v: 1,
  type: 'terminal.watchChat',
  watchId: 'one',
  hostId: 'host',
  terminalId: 'pane',
  binding,
  source: 'a'.repeat(64),
} as const
const conn = {}
const setup = (send = vi.fn()) => ({
  send,
  watches: terminalWatches(
    () => conn,
    () => ['terminal.agent-id.v1', 'terminal.send-approval-guard.v1'],
    send,
    () => true,
  ),
})
test('a cancelled request whose connection finishes late does not overwrite the new subscription', async () => {
  const { watches, send } = setup()
  const pending = Promise.withResolvers<unknown>()
  const watch = vi.fn(() => ({ close: vi.fn() }))
  resolve.mockResolvedValueOnce(pending.promise).mockResolvedValueOnce({ target: binding, watch })
  const old = watches.start(request)
  await watches.start({ ...request, watchId: 'two' })
  pending.resolve({ target: binding, watch })
  await old
  expect(watch).toHaveBeenCalledTimes(1)
  watches.stop(request, 'one')
  expect(watch.mock.results[0]?.value.close).not.toHaveBeenCalled()
  watches.close()
  expect(watch.mock.results[0]?.value.close).toHaveBeenCalledOnce()
  expect(send).not.toHaveBeenCalled()
})
test('when the window moves on, leaves out only identical rows, and sends everything when replacing', async () => {
  const { watches, send } = setup()
  const watch = vi.fn()
  const close = vi.fn()
  watch.mockReturnValue({ close })
  resolve.mockResolvedValueOnce({ target: binding, watch })
  await watches.start(request)
  const sink = watch.mock.calls[0]![1]
  const page = (...ids: string[]): TerminalConversation => ({
    ...binding,
    agent: 'claude',
    source: request.source,
    status: 'idle',
    items: ids.map((id) => ({ id, revision: 0, kind: 'assistant', text: id })),
  })
  sink.page(page('a', 'b'), false)
  sink.page(page('b', 'c'), false)
  expect(send.mock.calls[1]![0]).toMatchObject({ reuse: { from: 1, count: 1, firstId: 'b' }, conversation: page('c') })
  sink.page(page('b', 'c'), true)
  expect(send.mock.calls[2]![0]).not.toHaveProperty('reuse')
  sink.end()
  sink.page(page('late'), false)
  expect(send.mock.calls).toHaveLength(4)
  expect(send.mock.calls[3]![0].conversation).toBeNull()
  expect(close).toHaveBeenCalledOnce()
})
