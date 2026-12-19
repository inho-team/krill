import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { CallOptions } from '../src/rpc.js'

const calls: { method: string; params: Record<string, unknown>; timeoutMs: number | undefined }[] = []
let replies: Record<string, () => unknown>
vi.mock('../src/rpc.js', async (orig) => ({
  ...(await orig<typeof import('../src/rpc.js')>()),
  callOrcaRaw: async (_c: unknown, method: string, params: Record<string, unknown>, opts: CallOptions = {}) => {
    calls.push({ method, params, timeoutMs: opts.timeoutMs })
    return replies[method]!()
  },
}))

const { closeTerminalChecked, createTerminalOnce, readTerminal, sendToTerminal, terminalOccupant } =
  await import('../src/cli-terminals.js')
const { OrcaRpcError, SendOutcomeUnknown } = await import('../src/errors.js')
const { UnexpectedOrcaResponse } = await import('../src/expect-shape.js')

const ID = '7d0e1c2a-0000-4000-8000-000000000001'
const ok = (result: unknown) => () => ({ id: 'x', ok: true, result })
const failed = (code: string) => () => ({ id: 'x', ok: false, error: { code, message: '이유' } })
const lost = () => {
  throw new Error('ws://secret')
}
const unsent = () => {
  throw Object.assign(new Error('연결 거부'), { data: { requestSent: false } })
}

beforeEach(() => {
  calls.length = 0
  replies = {}
})

describe('만들기', () => {
  const a = { worktreeId: 'r1::/p', requestId: ID, adopt: false }

  test('요청 ID를 붙이고, 다시 부를 때만 이미 만든 것을 찾게 한다', async () => {
    replies['terminal.create'] = ok({ terminal: { handle: 'term_1', title: null } })
    expect(await createTerminalOnce({}, a)).toEqual({ handle: 'term_1' })
    await createTerminalOnce({}, { ...a, title: '서버', command: 'pnpm dev', adopt: true })
    expect(calls).toEqual([
      { method: 'terminal.create', params: { worktree: 'id:r1::/p', clientMutationId: ID }, timeoutMs: 30_000 },
      {
        method: 'terminal.create',
        params: {
          worktree: 'id:r1::/p',
          clientMutationId: ID,
          title: '서버',
          command: 'pnpm dev',
          reconcileExisting: true,
        },
        timeoutMs: 30_000,
      },
    ])
  })

  test('응답을 잃으면 결과를 모른다. 보내기 전 실패는 그대로다', async () => {
    replies['terminal.create'] = lost
    await expect(createTerminalOnce({}, a)).rejects.toBeInstanceOf(SendOutcomeUnknown)
    replies['terminal.create'] = unsent
    await expect(createTerminalOnce({}, a)).rejects.toThrow('연결 거부')
  })
})

describe('읽기', () => {
  const read = { handle: 'term_1', status: 'running', tail: ['a', 'b'], truncated: false, nextCursor: null }

  test('쌓인 출력', async () => {
    replies['terminal.read'] = ok({ terminal: { ...read, limited: false, source: 'stream', draft: '쓰던 글' } })
    expect(await readTerminal({}, { handle: 'term_1', limit: 5, screen: false })).toEqual({
      lines: ['a', 'b'],
      limited: false,
      screenUnavailable: false,
    })
    expect(calls[0]!.params).toEqual({ terminal: 'term_1', limit: 5 })
  })

  test.each([{ truncated: true }, { limited: true }])('%o이면 빠진 줄이 있다', async (over) => {
    replies['terminal.read'] = ok({ terminal: { ...read, ...over } })
    expect(await readTerminal({}, { handle: 'term_1', limit: 5, screen: false })).toMatchObject({ limited: true })
  })

  test('지금 화면. 읽지 못했으면 알린다', async () => {
    replies['terminal.read'] = ok({ terminal: { ...read, source: 'screen' } })
    const q = { handle: 'term_1', limit: 5, screen: true }
    expect(await readTerminal({}, q)).toMatchObject({ screenUnavailable: false })
    expect(calls[0]!.params).toEqual({ terminal: 'term_1', limit: 5, screen: true })
    replies['terminal.read'] = ok({ terminal: { ...read, source: 'screen-unavailable' } })
    expect(await readTerminal({}, q)).toMatchObject({ screenUnavailable: true })
  })
})

describe('입력', () => {
  test.each([
    [
      { text: 'ls', enter: true },
      { text: 'ls', enter: true },
    ],
    [
      { text: 'ls', enter: false },
      { text: 'ls', enter: false },
    ],
    [{ enter: true }, { enter: true }],
    [{ interrupt: true as const }, { interrupt: true }],
  ])('%o', async (keys, params) => {
    replies['terminal.send'] = ok({ send: { handle: 'term_1', accepted: true, bytesWritten: 3 } })
    await sendToTerminal({}, 'term_1', keys)
    expect(calls).toEqual([{ method: 'terminal.send', params: { terminal: 'term_1', ...params }, timeoutMs: 30_000 }])
  })

  test('받지 않으면 input_rejected이고 입력한 글을 담지 않는다', async () => {
    replies['terminal.send'] = ok({ send: { handle: 'term_1', accepted: false, bytesWritten: 0 } })
    const e = await sendToTerminal({}, 'term_1', { text: '비밀', enter: true }).catch((x: unknown) => x)
    expect(e).toBeInstanceOf(OrcaRpcError)
    expect(e).toMatchObject({ code: 'input_rejected' })
    expect(String(e)).not.toContain('비밀')
  })

  test('응답을 잃으면 결과를 모른다', async () => {
    replies['terminal.send'] = lost
    await expect(sendToTerminal({}, 'term_1', { enter: true })).rejects.toBeInstanceOf(SendOutcomeUnknown)
  })
})

describe('에이전트 확인', () => {
  const status = (isRunningAgent: boolean) => ok({ agentStatus: { handle: 'term_1', isRunningAgent, status: null } })
  const inspected = (foregroundProcess: string | null, evidence?: Record<string, unknown>) =>
    ok({
      process: {
        foregroundProcess,
        hasChildProcesses: false,
        ...(evidence && { foregroundProcessEvidence: evidence }),
      },
    })
  const live = (processName: string | null) => ({ verdict: 'live', processName })
  const no = (reason: string) => ({ verdict: 'unverifiable', reason })
  const program = () => inspected(null, live(null))

  // 맥북·맥미니(1.4.310)와 Windows에서 실제로 본 조합이다.
  test.each([
    ['한가한 셸', false, inspected(null, live(null)), 'none'],
    ['보통 프로그램', false, inspected('sleep', live(null)), 'none'],
    ['에이전트', true, inspected('claude', live('claude')), 'agent'],
    ['agentStatus가 아직 모르는 에이전트', false, inspected('claude', live('claude')), 'agent'],
    ['프로세스를 못 봤지만 에이전트로 앎', true, inspected(null, no('process_table_unreadable')), 'agent'],
    [
      '프로세스 표를 못 읽음(이름이 옛값일 수 있다)',
      false,
      inspected('zsh', no('process_table_unreadable')),
      'unknown',
    ],
    ['Windows', false, inspected('powershell.exe', no('windows_ssh_foreground_unavailable')), 'none'],
    ['Windows에서 이름을 모름', false, inspected(null, no('windows_ssh_foreground_unavailable')), 'unknown'],
    ['Windows에서 이름이 에이전트', false, inspected('claude.exe', no('windows_ssh_foreground_unavailable')), 'agent'],
    ['근거를 주지 않으면 이름을 믿지 않는다', false, inspected('zsh'), 'unknown'],
    ['근거도 이름도 없음', false, inspected(null), 'unknown'],
  ])('%s', async (_name, running, process, expected) => {
    replies['terminal.agentStatus'] = status(running)
    replies['terminal.inspectProcess'] = process
    expect(await terminalOccupant({}, 'term_1', 0)).toBe(expected)
  })

  // node가 돌면 orca가 agentStatus를 6.5초 끈다. 제목으로 아는 에이전트는 바로 답한다.
  test('프로세스 표를 읽었으면 늦는 agentStatus를 오래 기다리지 않는다', async () => {
    replies['terminal.agentStatus'] = () => new Promise(() => undefined)
    replies['terminal.inspectProcess'] = inspected('node', live(null))
    expect(await terminalOccupant({}, 'term_1', 0, 10)).toBe('none')
    replies['terminal.agentStatus'] = () => new Promise((r) => setTimeout(() => r(status(true)()), 30))
    replies['terminal.inspectProcess'] = inspected('zsh', no('process_table_unreadable'))
    expect(await terminalOccupant({}, 'term_1', 0, 10)).toBe('agent')
  })

  test('모르면 세 번까지 다시 본다', async () => {
    const seen = [inspected('zsh', no('process_table_unreadable')), inspected(null, live(null))]
    replies['terminal.agentStatus'] = status(false)
    replies['terminal.inspectProcess'] = () => seen.shift()!()
    expect(await terminalOccupant({}, 'term_1', 0)).toBe('none')
    calls.length = 0
    replies['terminal.inspectProcess'] = inspected('zsh', no('process_table_unreadable'))
    expect(await terminalOccupant({}, 'term_1', 0)).toBe('unknown')
    expect(calls).toHaveLength(6)
  })

  test('끝난 터미널의 오류는 그대로다', async () => {
    replies['terminal.inspectProcess'] = program()
    replies['terminal.agentStatus'] = failed('terminal_exited')
    await expect(terminalOccupant({}, 'term_1')).rejects.toMatchObject({ code: 'terminal_exited' })
  })

  test('모르는 모양은 없음으로 보지 않는다', async () => {
    replies['terminal.inspectProcess'] = program()
    replies['terminal.agentStatus'] = ok({ agentStatus: {} })
    await expect(terminalOccupant({}, 'term_1')).rejects.toBeInstanceOf(UnexpectedOrcaResponse)
  })
})

describe('닫기', () => {
  const close = { handle: 'term_1', tabId: 't', ptyKilled: true }

  test('안의 프로그램이 끝났는지 알린다', async () => {
    replies['terminal.close'] = ok({ close })
    expect(await closeTerminalChecked({}, 'term_1')).toBe(true)
    replies['terminal.close'] = ok({ close: { ...close, ptyStopVerdict: 'unverifiable' } })
    expect(await closeTerminalChecked({}, 'term_1')).toBe(false)
    expect(calls[0]).toEqual({ method: 'terminal.close', params: { terminal: 'term_1' }, timeoutMs: 30_000 })
  })

  test('응답을 잃으면 결과를 모른다', async () => {
    replies['terminal.close'] = lost
    await expect(closeTerminalChecked({}, 'term_1')).rejects.toBeInstanceOf(SendOutcomeUnknown)
  })
})
