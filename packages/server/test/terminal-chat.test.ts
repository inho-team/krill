import { beforeEach, expect, test, vi } from 'vitest'
import { ClientMessage } from '@pitter/protocol'
import { terminalConversation } from '../src/terminals/terminal-chat.js'
const mocks = vi.hoisted(() => ({
  terminalCommands: () => [{ kind: 'command', name: 'status', opensInTerminal: true }],
  resolveTerminalChat: vi.fn(),
  readTerminalChat: vi.fn(),
  sendTerminalChat: vi.fn(),
  stopTerminalChat: vi.fn(),
}))
vi.mock('@pitter/orca-client', () => mocks)
const caps = ['terminal.agent-id.v1', 'terminal.send-approval-guard.v1']
const binding = { sessionId: 's', incarnation: 'i' }
const read = { kind: 'read' as const, binding }
beforeEach(() => {
  vi.resetAllMocks()
  mocks.resolveTerminalChat.mockResolvedValue({
    target: { ...binding, status: 'idle', agent: 'codex' },
    readPage: async () => null,
  })
})
test('does not look up the conversation on an unsupported host or in a stale pane', async () => {
  for (const c of [[], caps.slice(0, 1), caps.slice(1)])
    expect(await terminalConversation({}, c, 'h', read, () => true)).toBeNull()
  expect(mocks.resolveTerminalChat).not.toHaveBeenCalled()
  expect(
    await terminalConversation({}, caps, 'h', { kind: 'read', binding: { ...binding, sessionId: 'old' } }, () => true),
  ).toBeNull()
  expect(mocks.readTerminalChat).not.toHaveBeenCalled()
})
test('keeps the roles and the shortened mark of the history and tells tool states apart', async () => {
  mocks.readTerminalChat.mockResolvedValue({
    limited: true,
    entries: [
      { kind: 'message', role: 'user', text: 'question' },
      { kind: 'message', role: 'user', text: 'part', shortened: true },
      { kind: 'tool', name: 'Bash', state: 'failed' },
      { kind: 'message', role: 'assistant', text: 'answer', shortened: true },
    ],
  })
  expect(await terminalConversation({}, caps, 'h', read, () => true)).toMatchObject({
    limited: true,
    items: [
      { kind: 'user', text: 'question' },
      { kind: 'user', text: 'part…', excludeFromRecall: true },
      { kind: 'tool', tool: { state: 'failed' } },
      { kind: 'assistant', text: 'answer…' },
    ],
  })
})
test('control commands or a lone Enter cannot be put into the body of a chat', () => {
  const valid = (text: string, files?: string[]) =>
    ClientMessage.safeParse({
      v: 1,
      type: 'terminal.chat',
      reqId: 'r',
      hostId: 'h',
      terminalId: 't',
      action: { kind: 'send', binding, text, files },
    }).success
  expect(valid('a\r\nb')).toBe(true)
  expect(valid('', [])).toBe(false)
  expect(valid('ok', ['invalid'])).toBe(false)
  expect(valid('', ['8753a140-51ae-423a-8c36-11e29bcc4b20'])).toBe(true)
  for (const text of ['a\x1b[201~', 'a\rb', '\n', '\u0003']) expect(valid(text)).toBe(false)
})

test('checks that the history can be looked up before showing the switch', async () => {
  const probe = () => terminalConversation({}, caps, 'h', { kind: 'probe' }, () => true)
  mocks.readTerminalChat.mockRejectedValueOnce(new Error('unavailable'))
  expect(await probe()).toBeNull()
  expect(mocks.readTerminalChat).toHaveBeenCalledWith({}, 's', 1)
  mocks.readTerminalChat.mockResolvedValueOnce({ entries: [], limited: false })
  expect(await probe()).toMatchObject({ ...binding, commands: [{ name: 'status', opensInTerminal: true }] })
})

test('when a request for earlier history fails, does not replace it with recent history', async () => {
  const cursor = { source: 'a'.repeat(64), beforeOffset: 40 }
  await expect(terminalConversation({}, caps, 'h', { ...read, cursor }, () => true)).rejects.toThrow()
  await expect(terminalConversation({}, caps, 'h', { ...read, requireNative: true }, () => true)).rejects.toThrow()
  expect(mocks.readTerminalChat).not.toHaveBeenCalled()
})

test('does not send a request with only files when a held attachment is missing', async () => {
  const action = { kind: 'send' as const, binding, text: '', files: ['8753a140-51ae-423a-8c36-11e29bcc4b20'] }
  const connected = () => true
  await expect(terminalConversation({}, caps, 'h', action, connected)).rejects.toThrow()
  expect(mocks.sendTerminalChat).not.toHaveBeenCalled()
  const files = [{ name: 'a.pdf', bytes: Buffer.from('sample') }]
  await terminalConversation({}, caps, 'h', action, connected, files)
  expect(mocks.sendTerminalChat).toHaveBeenCalledWith({}, 'h', binding, '', connected, files)
})

test('keeps the ID of the row right before the command even when recent history is pushed on, and tells the same bodies apart', async () => {
  const ids = async (...texts: string[]) => {
    mocks.readTerminalChat.mockResolvedValue({
      limited: true,
      entries: texts.map((text) => ({ kind: 'message', role: 'user', text })),
    })
    return (await terminalConversation({}, caps, 'h', read, () => true))!.items!.map((item) => item.id)
  }
  const before = await ids('a', 'b', 'b')
  expect(new Set(before).size).toBe(3)
  const after = await ids('b', 'b', 'c')
  expect(after.slice(0, 2)).toEqual(before.slice(1))
  expect(after[2]).not.toBe(before[2])
})

test('a stop request takes only the target and the engine, and goes only to hosts that can confirm it', async () => {
  const action = { kind: 'stop', binding, agent: 'codex' } as const
  const request = { v: 1, type: 'terminal.chat', reqId: 'r', hostId: 'h', terminalId: 't', action }
  expect(ClientMessage.safeParse(request).success).toBe(true)
  expect(ClientMessage.safeParse({ ...request, action: { ...action, text: 'ls' } }).success).toBe(false)
  const connected = () => true
  expect(await terminalConversation({}, [], 't', action, connected)).toBeNull()
  expect(mocks.stopTerminalChat).not.toHaveBeenCalled()
  await terminalConversation({}, caps, 't', action, connected)
  expect(mocks.stopTerminalChat).toHaveBeenCalledWith({}, 't', binding, 'codex', connected)
  expect(mocks.sendTerminalChat).not.toHaveBeenCalled()
})
