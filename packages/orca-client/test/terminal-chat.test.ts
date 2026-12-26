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

test('even with the same title, both the worktree and the actual pane must match', async () => {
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
test('does not show the history of another conversation', async () => {
  rpc.raw.mockResolvedValue({
    ok: true,
    result: { kind: 'terminal', orcaSessionId: 'other', source: 'transcript', entries: [], limited: false },
  })
  await expect(readTerminalChat({}, 'sess-1')).rejects.toThrow('agent.read')
})
test('pastes Korean and multiple lines at once, checks again, and then sends only Enter', async () => {
  await sendTerminalChat({}, 't', binding, '한글\r\ntwo lines', () => true)
  expect(sent()).toEqual([
    expect.objectContaining({
      text: '\x1b[200~한글\ntwo lines\x1b[201~',
      requireAgentStatus: 'sendable',
      expectedIncarnationId: 'one',
    }),
    expect.objectContaining({ enter: true, requireAgentStatus: 'sendable', expectedIncarnationId: 'one' }),
  ])
  expect(sent()[0]).not.toHaveProperty('enter')
  expect(sent()[1]).not.toHaveProperty('text')
})
test.each(['approval', 'replaced', 'session', 'offline'])(
  'does not send Enter if the state changes while pasting (%s)',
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
test('refuses overlapping sends to the same pane on the same connection, and allows the same name on another device', async () => {
  const conn = {}
  const send = (c: Record<string, unknown>) => sendTerminalChat(c, 't', binding, 'hello', () => true)
  const first = send(conn)
  await expect(send(conn)).rejects.toThrow()
  await Promise.all([first, send({})])
  expect(sent()).toHaveLength(4)
})

test('does not send Enter unless it is confirmed that the body was written', async () => {
  rpc.call
    .mockResolvedValueOnce({ terminal })
    .mockResolvedValueOnce({ agents: [row], truncated: false })
    .mockResolvedValueOnce({ send: { accepted: true } })
  await expect(sendTerminalChat({}, 't', binding, 'hello', () => true)).rejects.toThrow()
  expect(sent()).toHaveLength(1)
})

test('does not connect if the host cannot confirm the process is alive or observed a different agent', async () => {
  for (const patch of [{ verdict: 'unverifiable' }, { verdict: 'exited' }, { agentIdentity: 'codex' }]) {
    rpc.call.mockResolvedValueOnce({ terminal: { ...terminal, ...patch } })
    expect(await terminalChatTarget({}, 't')).toBeNull()
  }
  expect(sent()).toHaveLength(0)
})

test('identifies per engine the commands in the pinned Orca command list that go back to the terminal', () => {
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
test('uploads all images and files, then sends the image paths, the body and Enter in order', async () => {
  uploads()
  const bytes = Buffer.alloc(393217)
  await sendTerminalChat({}, 't', binding, 'review', () => true, [image, { name: 'a b.pdf', bytes }])
  expect(sent().map((p) => p.text ?? p.enter)).toEqual([
    '\x1b[200~/tmp/shot.png\x1b[201~ ',
    '\x1b[200~review\n\n@"/tmp/a b.pdf"\x1b[201~',
    true,
  ])
  expect(
    rpc.call.mock.calls.filter((c) => c[1] === 'clipboard.appendImageUploadChunk').map((c) => c[2].offset),
  ).toEqual([0, 0, 524288])
})
test('does not add an empty body when only an image is sent', async () => {
  uploads()
  await sendTerminalChat({}, 't', binding, '', () => true, [image])
  expect(sent().map((p) => p.text ?? p.enter)).toEqual(['\x1b[200~/tmp/shot.png\x1b[201~', true])
})
test.each(['short', 'changed', 'unsafe'] as const)(
  'does not send any input to the shell if a %s error occurs while attaching',
  async (kind) => {
    uploads({ [kind]: true })
    await expect(sendTerminalChat({}, 't', binding, 'review', () => true, [image])).rejects.toThrow()
    expect(sent()).toEqual([])
    if (kind === 'short') expect(rpc.call.mock.calls.some((c) => c[1] === 'clipboard.abortImageUpload')).toBe(true)
  },
)

test('does not send the body and Enter if the connection drops after attaching an image', async () => {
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
test.each(['/model', '/permissions'])('sends the Codex picker %s key by key, not pasted', async (command) => {
  codex()
  await sendTerminalChat({}, 't', binding, command, () => true)
  expect(sent().map((s) => s.text ?? s.enter)).toEqual(['\x15', ...command, true])
  expect(terminalCommands('codex')).toContainEqual(
    expect.objectContaining({ name: command.slice(1), opensInTerminal: true }),
  )
})
test('does not send the remaining keys and Enter if approval becomes necessary while typing the picker command', async () => {
  codex(3)
  await expect(sendTerminalChat({}, 't', binding, '/model', () => true)).rejects.toThrow()
  expect(sent().map((s) => s.text)).toEqual(['\x15', '/', 'm'])
})
test('pastes the Claude model picker and ordinary Codex commands with arguments as the body', async () => {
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
  "recognizes when only Claude's last Enter confirmation was lost (%s)",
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

test.each(['claude', 'codex'])('stopping %s sends one Esc to the same run, with no overlapping send', async (agent) => {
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

test('does not send Esc while waiting for approval or a question, after exit or disconnect, or to another run or conversation', async () => {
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

test.each(['working', 'blocked'])('OpenCode checks the state again after 1 second (%s)', async (state) => {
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
test('does not repeat the stop input if it is not confirmed', async () => {
  working('opencode')
  rpc.call.mockResolvedValueOnce({
    send: { accepted: true, writeSettlement: { outcome: 'unverifiable', bytesHandedToTransport: true } },
  })
  await expect(stopTerminalChat({}, 't', binding, 'opencode', () => true)).rejects.toThrow()
  expect(sent()).toHaveLength(1)
})
