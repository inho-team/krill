import { expect, test } from 'vitest'
import { createChatStreamState } from '../src/agent-session.js'
import { createTerminalStreamState } from '../src/terminal.js'

// Once an orca subscription is established, the server closing the socket only calls onClose. Whatever was waiting must fail with the cause included.
const noop = () => undefined

test('terminal waitFor rejects with close code and reason when the socket closes', async () => {
  const { callbacks, stream } = createTerminalStreamState(noop)
  callbacks.onResponse({ id: 'r', ok: true, result: { type: 'scrollback', serialized: '' }, _meta: { runtimeId: 'x' } })
  const waiting = stream.waitFor('never', 60_000)
  callbacks.onClose?.(1006, 'orca restarting')
  await expect(waiting).rejects.toThrow(/1006.*orca restarting/)
})

test('terminal firstFrame rejects when the socket closes before any frame', async () => {
  const { callbacks, stream } = createTerminalStreamState(noop)
  callbacks.onClose?.(1001, 'going away')
  await expect(stream.firstFrame).rejects.toThrow(/1001.*going away/)
  await expect(stream.closed).resolves.toEqual({ code: 1001, reason: 'going away' })
})

test('terminal waitForFrame started after the close rejects immediately', async () => {
  const { callbacks, stream } = createTerminalStreamState(noop)
  callbacks.onClose?.(1006, 'gone')
  await expect(stream.waitForFrame(() => true, 60_000)).rejects.toThrow(/1006/)
})

test('chat waitForAssistantText rejects with close code and reason when the socket closes', async () => {
  const { callbacks, stream } = createChatStreamState(noop)
  const waiting = stream.waitForAssistantText('krill-b0-ok', 120_000)
  callbacks.onClose?.(1006, 'orca restarting')
  await expect(waiting).rejects.toThrow(/1006.*orca restarting/)
})

test('chat waitForAssistantText rejects on transport error', async () => {
  const { callbacks, stream } = createChatStreamState(noop)
  const waiting = stream.waitForAssistantText('krill-b0-ok', 120_000)
  callbacks.onError({ name: 'RemoteRuntimeClientError', code: 'runtime_unavailable', message: 'socket hang up' } as never)
  await expect(waiting).rejects.toThrow(/runtime_unavailable.*socket hang up/)
})
