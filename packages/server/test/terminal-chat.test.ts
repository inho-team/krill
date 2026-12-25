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
test('지원하지 않는 호스트와 오래된 칸에서는 대화를 조회하지 않는다', async () => {
  for (const c of [[], caps.slice(0, 1), caps.slice(1)])
    expect(await terminalConversation({}, c, 'h', read, () => true)).toBeNull()
  expect(mocks.resolveTerminalChat).not.toHaveBeenCalled()
  expect(
    await terminalConversation({}, caps, 'h', { kind: 'read', binding: { ...binding, sessionId: 'old' } }, () => true),
  ).toBeNull()
  expect(mocks.readTerminalChat).not.toHaveBeenCalled()
})
test('기록의 역할과 잘린 표시를 유지하고 도구 상태를 구분한다', async () => {
  mocks.readTerminalChat.mockResolvedValue({
    limited: true,
    entries: [
      { kind: 'message', role: 'user', text: '질문' },
      { kind: 'message', role: 'user', text: '일부', shortened: true },
      { kind: 'tool', name: 'Bash', state: 'failed' },
      { kind: 'message', role: 'assistant', text: '답', shortened: true },
    ],
  })
  expect(await terminalConversation({}, caps, 'h', read, () => true)).toMatchObject({
    limited: true,
    items: [
      { kind: 'user', text: '질문' },
      { kind: 'user', text: '일부…', excludeFromRecall: true },
      { kind: 'tool', tool: { state: 'failed' } },
      { kind: 'assistant', text: '답…' },
    ],
  })
})
test('채팅의 본문에 제어 명령이나 단독 Enter를 넣을 수 없다', () => {
  const valid = (text: string, files?: string[]) =>
    ClientMessage.safeParse({
      v: 1,
      type: 'terminal.chat',
      reqId: 'r',
      hostId: 'h',
      terminalId: 't',
      action: { kind: 'send', binding, text, files },
    }).success
  expect(valid('가\r\n나')).toBe(true)
  expect(valid('', [])).toBe(false)
  expect(valid('ok', ['invalid'])).toBe(false)
  expect(valid('', ['8753a140-51ae-423a-8c36-11e29bcc4b20'])).toBe(true)
  for (const text of ['a\x1b[201~', 'a\rb', '\n', '\u0003']) expect(valid(text)).toBe(false)
})

test('전환을 표시하기 전에 조회 가능한 기록인지 확인한다', async () => {
  const probe = () => terminalConversation({}, caps, 'h', { kind: 'probe' }, () => true)
  mocks.readTerminalChat.mockRejectedValueOnce(new Error('unavailable'))
  expect(await probe()).toBeNull()
  expect(mocks.readTerminalChat).toHaveBeenCalledWith({}, 's', 1)
  mocks.readTerminalChat.mockResolvedValueOnce({ entries: [], limited: false })
  expect(await probe()).toMatchObject({ ...binding, commands: [{ name: 'status', opensInTerminal: true }] })
})

test('이전 기록 요청에 실패하면 최근 기록으로 대체하지 않는다', async () => {
  const cursor = { source: 'a'.repeat(64), beforeOffset: 40 }
  await expect(terminalConversation({}, caps, 'h', { ...read, cursor }, () => true)).rejects.toThrow()
  await expect(terminalConversation({}, caps, 'h', { ...read, requireNative: true }, () => true)).rejects.toThrow()
  expect(mocks.readTerminalChat).not.toHaveBeenCalled()
})

test('파일만 보내는 요청에서 보관한 첨부가 없으면 전송하지 않는다', async () => {
  const action = { kind: 'send' as const, binding, text: '', files: ['8753a140-51ae-423a-8c36-11e29bcc4b20'] }
  const connected = () => true
  await expect(terminalConversation({}, caps, 'h', action, connected)).rejects.toThrow()
  expect(mocks.sendTerminalChat).not.toHaveBeenCalled()
  const files = [{ name: 'a.pdf', bytes: Buffer.from('sample') }]
  await terminalConversation({}, caps, 'h', action, connected, files)
  expect(mocks.sendTerminalChat).toHaveBeenCalledWith({}, 'h', binding, '', connected, files)
})

test('최근 기록이 밀려도 명령 직전 행의 ID를 유지하고 같은 본문끼리 구분한다', async () => {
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

test('정지 요청은 대상과 엔진만 받고 확인 기능이 있는 호스트로만 보낸다', async () => {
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
