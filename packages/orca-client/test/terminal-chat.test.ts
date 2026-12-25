import { beforeEach, expect, test, vi } from 'vitest'
import { openAgentRow } from './fixtures/open-agents.js'
import {
  terminalCommands,
  terminalChatTarget,
  readTerminalChat,
  sendTerminalChat,
  stopTerminalChat,
} from '../src/terminal-chat.js'

const rpc = vi.hoisted(() => ({ call: vi.fn(), raw: vi.fn() }))
vi.mock('../src/rpc.js', async (orig) => ({
  ...(await orig<typeof import('../src/rpc.js')>()),
  callOrca: rpc.call,
  callOrcaRaw: rpc.raw,
}))
const row = { ...openAgentRow, kind: 'terminal', state: 'done' }
const terminal = {
  handle: 't',
  connected: true,
  writable: true,
  worktreeId: row.worktreeId,
  ptyId: 'pty',
  incarnationId: 'one',
  tabId: 'tab-1',
  leafId: 'leaf-1',
}
const binding = { sessionId: 'sess-1', incarnation: 'one' }
const sent = () => rpc.call.mock.calls.filter((c) => c[1] === 'terminal.send').map((c) => c[2])
beforeEach(() => {
  vi.resetAllMocks()
  rpc.call.mockImplementation(async (_conn, method) => {
    if (method === 'terminal.show') return { terminal }
    if (method === 'agent.list') return { agents: [row], truncated: false }
    if (method === 'terminal.send') return { send: { accepted: true, writeSettlement: { outcome: 'accepted' } } }
    throw new Error(method)
  })
})

test('같은 제목이어도 워크트리와 실제 칸이 모두 일치해야 한다', async () => {
  const target = await terminalChatTarget({}, 't')
  expect(target).toMatchObject({ ...binding, agent: 'claude' })
  for (const agents of [
    [{ ...row, paneKey: 'tab-1:leaf-2' }],
    [{ ...row, worktreeId: 'other' }],
    [row, row],
    [{ ...row, kind: 'chat' }],
  ]) {
    rpc.call.mockResolvedValueOnce({ terminal }).mockResolvedValueOnce({ agents, truncated: false })
    expect(await terminalChatTarget({}, 't')).toBeNull()
  }
})
test('다른 대화의 기록은 표시하지 않는다', async () => {
  rpc.raw.mockResolvedValue({
    ok: true,
    result: { kind: 'terminal', orcaSessionId: 'other', source: 'transcript', entries: [], limited: false },
  })
  await expect(readTerminalChat({}, 'sess-1')).rejects.toThrow('agent.read')
})
test('한글과 여러 줄을 한 번 붙여넣고 다시 검사한 뒤 Enter만 보낸다', async () => {
  await sendTerminalChat({}, 't', binding, '한글\r\n두 줄', () => true)
  expect(sent()).toEqual([
    expect.objectContaining({
      text: '\x1b[200~한글\n두 줄\x1b[201~',
      requireAgentStatus: 'sendable',
      expectedIncarnationId: 'one',
    }),
    expect.objectContaining({ enter: true, requireAgentStatus: 'sendable', expectedIncarnationId: 'one' }),
  ])
  expect(sent()[0]).not.toHaveProperty('enter')
  expect(sent()[1]).not.toHaveProperty('text')
})
test.each(['approval', 'replaced', 'session', 'offline'])(
  '붙여넣기 중 상태가 바뀌면 Enter를 보내지 않는다 (%s)',
  async (kind) => {
    rpc.call
      .mockResolvedValueOnce({ terminal })
      .mockResolvedValueOnce({ agents: [row], truncated: false })
      .mockResolvedValueOnce({ send: { accepted: true, writeSettlement: { outcome: 'accepted' } } })
      .mockResolvedValueOnce({ terminal: { ...terminal, incarnationId: kind === 'replaced' ? 'two' : 'one' } })
      .mockResolvedValueOnce({
        agents: [
          {
            ...row,
            state: kind === 'approval' ? 'blocked' : 'done',
            orcaSessionId: kind === 'session' ? 'other' : 'sess-1',
          },
        ],
        truncated: false,
      })
    await expect(
      sendTerminalChat({}, 't', binding, 'hello', () => kind !== 'offline' || !sent().length),
    ).rejects.toThrow()
    expect(sent()).toHaveLength(1)
  },
)
test('동일 연결에서 같은 칸에 겹친 전송은 거절하고 다른 기기의 같은 이름은 허용한다', async () => {
  const conn = {}
  const send = (c: Record<string, unknown>) => sendTerminalChat(c, 't', binding, 'hello', () => true)
  const first = send(conn)
  await expect(send(conn)).rejects.toThrow()
  await Promise.all([first, send({})])
  expect(sent()).toHaveLength(4)
})

test('본문을 실제로 썼는지 확인되지 않으면 Enter를 보내지 않는다', async () => {
  rpc.call
    .mockResolvedValueOnce({ terminal })
    .mockResolvedValueOnce({ agents: [row], truncated: false })
    .mockResolvedValueOnce({ send: { accepted: true } })
  await expect(sendTerminalChat({}, 't', binding, 'hello', () => true)).rejects.toThrow()
  expect(sent()).toHaveLength(1)
})

test('호스트가 프로세스의 생존을 확인하지 못하거나 관측한 에이전트가 다르면 연결하지 않는다', async () => {
  for (const patch of [{ verdict: 'unverifiable' }, { verdict: 'exited' }, { agentIdentity: 'codex' }]) {
    rpc.call.mockResolvedValueOnce({ terminal: { ...terminal, ...patch } })
    expect(await terminalChatTarget({}, 't')).toBeNull()
  }
  expect(sent()).toHaveLength(0)
})

test('고정한 Orca 명령 목록에서 터미널로 돌아갈 명령을 엔진별로 구분한다', () => {
  const codex = terminalCommands('codex')
  expect(codex.find((c) => c.name === 'review')?.opensInTerminal).toBe(true)
  expect(terminalCommands('claude').find((c) => c.name === 'review')?.opensInTerminal).toBeUndefined()
  expect(terminalCommands('claude')).toContainEqual(expect.objectContaining({ name: 'status', opensInTerminal: true }))
  expect(terminalCommands('unknown')).toEqual([])
})

const image = { name: 'shot.png', bytes: Buffer.from('picture') }
function uploads(opts: { short?: boolean; changed?: boolean; unsafe?: boolean } = {}) {
  const base = rpc.call.getMockImplementation()!
  let committed = false
  return rpc.call.mockImplementation(async (conn, method, p) => {
    if (method === 'clipboard.startImageUpload') return { uploadId: p.fileName }
    if (method === 'clipboard.appendImageUploadChunk')
      return { receivedBase64Length: opts.short ? 1 : p.offset + p.contentBase64.length }
    if (method === 'clipboard.commitImageUpload') {
      committed = true
      return opts.unsafe ? '/tmp/\x1b[201~.png' : '/tmp/' + p.uploadId
    }
    if (method === 'clipboard.abortImageUpload') return {}
    if (committed && opts.changed && method === 'terminal.show')
      return { terminal: { ...terminal, incarnationId: 'new' } }
    return base(conn, method, p)
  })
}
test('그림과 파일을 모두 올리고 그림 경로와 본문, Enter 순으로 보낸다', async () => {
  uploads()
  const bytes = Buffer.alloc(393217)
  await sendTerminalChat({}, 't', binding, '검토', () => true, [image, { name: 'a b.pdf', bytes }])
  expect(sent().map((p) => p.text ?? p.enter)).toEqual([
    '\x1b[200~/tmp/shot.png\x1b[201~ ',
    '\x1b[200~검토\n\n@"/tmp/a b.pdf"\x1b[201~',
    true,
  ])
  expect(
    rpc.call.mock.calls.filter((c) => c[1] === 'clipboard.appendImageUploadChunk').map((c) => c[2].offset),
  ).toEqual([0, 0, 524288])
})
test('이미지만 보내면 빈 본문을 붙이지 않는다', async () => {
  uploads()
  await sendTerminalChat({}, 't', binding, '', () => true, [image])
  expect(sent().map((p) => p.text ?? p.enter)).toEqual(['\x1b[200~/tmp/shot.png\x1b[201~', true])
})
test.each(['short', 'changed', 'unsafe'] as const)(
  '첨부 도중 %s 오류가 나면 셸에 아무 입력도 보내지 않는다',
  async (kind) => {
    uploads({ [kind]: true })
    await expect(sendTerminalChat({}, 't', binding, '검토', () => true, [image])).rejects.toThrow()
    expect(sent()).toEqual([])
    if (kind === 'short') expect(rpc.call.mock.calls.some((c) => c[1] === 'clipboard.abortImageUpload')).toBe(true)
  },
)

test('그림을 붙인 뒤 연결이 끊기면 본문과 Enter를 보내지 않는다', async () => {
  uploads()
  await expect(sendTerminalChat({}, 't', binding, 'body', () => !sent().length, [image])).rejects.toThrow()
  expect(sent()).toHaveLength(1)
})

function codex(stopAfter?: number) {
  const original = rpc.call.getMockImplementation()!
  rpc.call.mockImplementation(async (conn, method, p) => {
    if (method === 'agent.list')
      return {
        agents: [{ ...row, agent: 'codex', state: stopAfter === sent().length ? 'waiting' : 'done' }],
        truncated: false,
      }
    return original(conn, method, p)
  })
}
test.each(['/model', '/permissions'])('Codex 선택기 %s는 붙여넣지 않고 한 키씩 보낸다', async (command) => {
  codex()
  await sendTerminalChat({}, 't', binding, command, () => true)
  expect(sent().map((s) => s.text ?? s.enter)).toEqual(['\x15', ...command, true])
  expect(terminalCommands('codex')).toContainEqual(
    expect.objectContaining({ name: command.slice(1), opensInTerminal: true }),
  )
})
test('선택기를 입력하다 승인이 필요해지면 나머지 키와 Enter를 보내지 않는다', async () => {
  codex(3)
  await expect(sendTerminalChat({}, 't', binding, '/model', () => true)).rejects.toThrow()
  expect(sent().map((s) => s.text)).toEqual(['\x15', '/', 'm'])
})
test('Claude 모델 선택기와 Codex의 인수가 있는 일반 명령은 본문으로 붙인다', async () => {
  expect(terminalCommands('claude')).toContainEqual(expect.objectContaining({ name: 'model', opensInTerminal: true }))
  await sendTerminalChat({}, 't', binding, '/model', () => true)
  codex()
  await sendTerminalChat({}, 't', binding, '/model details', () => true)
  expect(sent().map((s) => s.text ?? s.enter)).toEqual([
    '\x1b[200~/model\x1b[201~',
    true,
    '\x1b[200~/model details\x1b[201~',
    true,
  ])
})

test.each(['lost', 'handed', 'refused', 'not-sent', 'paste'] as const)(
  'Claude의 마지막 Enter 확인만 유실된 경우를 구분한다 (%s)',
  async (kind) => {
    const verify = () =>
      rpc.call.mockResolvedValueOnce({ terminal }).mockResolvedValueOnce({ agents: [row], truncated: false })
    verify()
    if (kind !== 'paste') {
      rpc.call.mockResolvedValueOnce({ send: { accepted: true, writeSettlement: { outcome: 'accepted' } } })
      verify()
    }
    if (kind === 'lost' || kind === 'paste') rpc.call.mockRejectedValueOnce(new Error('disconnected'))
    else if (kind === 'not-sent')
      rpc.call.mockRejectedValueOnce(Object.assign(new Error('closed'), { data: { requestSent: false } }))
    else
      rpc.call.mockResolvedValueOnce({
        send: {
          accepted: false,
          writeSettlement: { outcome: 'unverifiable', bytesHandedToTransport: kind === 'handed' },
        },
      })
    const result = sendTerminalChat({}, 't', binding, 'hello', () => true)
    if (kind === 'lost' || kind === 'handed')
      await expect(result).rejects.toMatchObject({ stage: 'terminal-submit', method: 'terminal.send' })
    else await expect(result).rejects.not.toMatchObject({ stage: 'terminal-submit' })
    expect(sent()).toHaveLength(kind === 'paste' ? 1 : 2)
    expect(sent().filter((s) => s.enter)).toHaveLength(kind === 'paste' ? 0 : 1)
  },
)

function working(agent = 'claude', state = 'working') {
  rpc.call
    .mockResolvedValueOnce({ terminal })
    .mockResolvedValueOnce({ agents: [{ ...row, agent, state }], truncated: false })
}

test.each(['claude', 'codex'])('%s 정지는 같은 실행에 Esc만 한 번 보내고 다른 전송과 겹치지 않는다', async (agent) => {
  const conn = {}
  working(agent)
  const stop = stopTerminalChat(conn, 't', binding, agent, () => true)
  await expect(sendTerminalChat(conn, 't', binding, 'next', () => true)).rejects.toThrow()
  await stop
  expect(sent()).toEqual([
    {
      terminal: 't',
      text: '\x1b',
      expectedIncarnationId: 'one',
      requireAgentStatus: 'sendable',
      requireWriteSettlement: true,
      client: { type: 'desktop', id: 'pitter-terminal-chat' },
    },
  ])
})

test('승인과 질문 대기, 종료, 연결 해제, 다른 실행과 다른 대화에는 Esc를 쓰지 않는다', async () => {
  for (const state of ['blocked', 'waiting', 'done']) {
    working('claude', state)
    await stopTerminalChat({}, 't', binding, 'claude', () => true)
  }
  for (const patch of [{ sessionId: 'other' }, { incarnation: 'two' }]) {
    working()
    expect(await stopTerminalChat({}, 't', { ...binding, ...patch }, 'claude', () => true)).toBeNull()
  }
  working()
  expect(await stopTerminalChat({}, 't', binding, 'codex', () => true)).toBeNull()
  working()
  expect(await stopTerminalChat({}, 't', binding, 'claude', () => false)).toBeNull()
  expect(sent()).toHaveLength(0)
})

test.each(['working', 'blocked'])('OpenCode는 1초 뒤 상태를 다시 확인한다 (%s)', async (state) => {
  vi.useFakeTimers()
  try {
    working('opencode')
    rpc.call.mockResolvedValueOnce({ send: { accepted: true, writeSettlement: { outcome: 'accepted' } } })
    working('opencode', state)
    const stop = stopTerminalChat({}, 't', binding, 'opencode', () => true)
    await vi.advanceTimersByTimeAsync(999)
    expect(sent()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    await stop
    expect(sent().map((m) => m.text)).toEqual(state === 'working' ? ['\x1b', '\x1b'] : ['\x1b'])
  } finally {
    vi.useRealTimers()
  }
})
test('정지 입력이 확인되지 않으면 반복하지 않는다', async () => {
  working('opencode')
  rpc.call.mockResolvedValueOnce({
    send: { accepted: true, writeSettlement: { outcome: 'unverifiable', bytesHandedToTransport: true } },
  })
  await expect(stopTerminalChat({}, 't', binding, 'opencode', () => true)).rejects.toThrow()
  expect(sent()).toHaveLength(1)
})
