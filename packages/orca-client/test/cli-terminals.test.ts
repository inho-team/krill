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
const failed = (code: string) => () => ({ id: 'x', ok: false, error: { code, message: 'reason' } })
const lost = () => {
  throw new Error('ws://secret')
}
const unsent = () => {
  throw Object.assign(new Error('connection refused'), { data: { requestSent: false } })
}

beforeEach(() => {
  calls.length = 0
  replies = {}
})

describe('creating', () => {
  const a = { worktreeId: 'r1::/p', requestId: ID, adopt: false }

  test('attaches a request ID, and looks for one already created only when called again', async () => {
    replies['terminal.create'] = ok({ terminal: { handle: 'term_1', title: null } })
    expect(await createTerminalOnce({}, a)).toEqual({ handle: 'term_1' })
    await createTerminalOnce({}, { ...a, title: 'Server', command: 'pnpm dev', adopt: true })
    expect(calls).toEqual([
      { method: 'terminal.create', params: { worktree: 'id:r1::/p', clientMutationId: ID }, timeoutMs: 30_000 },
      {
        method: 'terminal.create',
        params: {
          worktree: 'id:r1::/p',
          clientMutationId: ID,
          title: 'Server',
          command: 'pnpm dev',
          reconcileExisting: true,
        },
        timeoutMs: 30_000,
      },
    ])
  })

  test('if the response is lost the result is unknown. A failure before sending is passed on as is', async () => {
    replies['terminal.create'] = lost
    await expect(createTerminalOnce({}, a)).rejects.toBeInstanceOf(SendOutcomeUnknown)
    replies['terminal.create'] = unsent
    await expect(createTerminalOnce({}, a)).rejects.toThrow('connection refused')
  })
})

describe('reading', () => {
  const read = { handle: 'term_1', status: 'running', tail: ['a', 'b'], truncated: false, nextCursor: null }

  test('accumulated output', async () => {
    replies['terminal.read'] = ok({
      terminal: { ...read, limited: false, source: 'stream', draft: 'text being typed' },
    })
    expect(await readTerminal({}, { handle: 'term_1', limit: 5, screen: false })).toEqual({
      lines: ['a', 'b'],
      limited: false,
      screenUnavailable: false,
    })
    expect(calls[0]!.params).toEqual({ terminal: 'term_1', limit: 5 })
  })

  test.each([{ truncated: true }, { limited: true }])('with %o some lines are missing', async (over) => {
    replies['terminal.read'] = ok({ terminal: { ...read, ...over } })
    expect(await readTerminal({}, { handle: 'term_1', limit: 5, screen: false })).toMatchObject({ limited: true })
  })

  test('the current screen. Reports if it could not be read', async () => {
    replies['terminal.read'] = ok({ terminal: { ...read, source: 'screen' } })
    const q = { handle: 'term_1', limit: 5, screen: true }
    expect(await readTerminal({}, q)).toMatchObject({ screenUnavailable: false })
    expect(calls[0]!.params).toEqual({ terminal: 'term_1', limit: 5, screen: true })
    replies['terminal.read'] = ok({ terminal: { ...read, source: 'screen-unavailable' } })
    expect(await readTerminal({}, q)).toMatchObject({ screenUnavailable: true })
  })
})

describe('input', () => {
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

  test('gives input_rejected when not accepted, without the typed text', async () => {
    replies['terminal.send'] = ok({ send: { handle: 'term_1', accepted: false, bytesWritten: 0 } })
    const e = await sendToTerminal({}, 'term_1', { text: 'secret', enter: true }).catch((x: unknown) => x)
    expect(e).toBeInstanceOf(OrcaRpcError)
    expect(e).toMatchObject({ code: 'input_rejected' })
    expect(String(e)).not.toContain('secret')
  })

  test('if the response is lost the result is unknown', async () => {
    replies['terminal.send'] = lost
    await expect(sendToTerminal({}, 'term_1', { enter: true })).rejects.toBeInstanceOf(SendOutcomeUnknown)
  })
})

describe('checking for an agent', () => {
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

  // Combinations actually seen on the local Mac and the remote Mac (1.4.310) and on Windows.
  test.each([
    ['idle shell', false, inspected(null, live(null)), 'none'],
    ['ordinary program', false, inspected('sleep', live(null)), 'none'],
    ['agent', true, inspected('claude', live('claude')), 'agent'],
    ['agent that agentStatus does not know yet', false, inspected('claude', live('claude')), 'agent'],
    ['process not seen but known to be an agent', true, inspected(null, no('process_table_unreadable')), 'agent'],
    [
      'process table unreadable (the name may be stale)',
      false,
      inspected('zsh', no('process_table_unreadable')),
      'unknown',
    ],
    ['Windows', false, inspected('powershell.exe', no('windows_ssh_foreground_unavailable')), 'none'],
    ['name unknown on Windows', false, inspected(null, no('windows_ssh_foreground_unavailable')), 'unknown'],
    ['name is an agent on Windows', false, inspected('claude.exe', no('windows_ssh_foreground_unavailable')), 'agent'],
    ['does not trust the name without evidence', false, inspected('zsh'), 'unknown'],
    ['neither evidence nor name', false, inspected(null), 'unknown'],
  ])('%s', async (_name, running, process, expected) => {
    replies['terminal.agentStatus'] = status(running)
    replies['terminal.inspectProcess'] = process
    expect(await terminalOccupant({}, 'term_1', 0)).toBe(expected)
  })

  // While node runs, orca holds back agentStatus for 6.5 seconds. Agents known by title are answered right away.
  test('does not wait long for a slow agentStatus if the process table was read', async () => {
    replies['terminal.agentStatus'] = () => new Promise(() => undefined)
    replies['terminal.inspectProcess'] = inspected('node', live(null))
    expect(await terminalOccupant({}, 'term_1', 0, 10)).toBe('none')
    replies['terminal.agentStatus'] = () => new Promise((r) => setTimeout(() => r(status(true)()), 30))
    replies['terminal.inspectProcess'] = inspected('zsh', no('process_table_unreadable'))
    expect(await terminalOccupant({}, 'term_1', 0, 10)).toBe('agent')
  })

  test('rechecks up to three times when unknown', async () => {
    const seen = [inspected('zsh', no('process_table_unreadable')), inspected(null, live(null))]
    replies['terminal.agentStatus'] = status(false)
    replies['terminal.inspectProcess'] = () => seen.shift()!()
    expect(await terminalOccupant({}, 'term_1', 0)).toBe('none')
    calls.length = 0
    replies['terminal.inspectProcess'] = inspected('zsh', no('process_table_unreadable'))
    expect(await terminalOccupant({}, 'term_1', 0)).toBe('unknown')
    expect(calls).toHaveLength(6)
  })

  test('errors of a finished terminal are passed on as is', async () => {
    replies['terminal.inspectProcess'] = program()
    replies['terminal.agentStatus'] = failed('terminal_exited')
    await expect(terminalOccupant({}, 'term_1')).rejects.toMatchObject({ code: 'terminal_exited' })
  })

  test('an unknown shape is not treated as none', async () => {
    replies['terminal.inspectProcess'] = program()
    replies['terminal.agentStatus'] = ok({ agentStatus: {} })
    await expect(terminalOccupant({}, 'term_1')).rejects.toBeInstanceOf(UnexpectedOrcaResponse)
  })
})

describe('closing', () => {
  const close = { handle: 'term_1', tabId: 't', ptyKilled: true }

  test('reports whether the programs inside ended', async () => {
    replies['terminal.close'] = ok({ close })
    expect(await closeTerminalChecked({}, 'term_1')).toBe(true)
    replies['terminal.close'] = ok({ close: { ...close, ptyStopVerdict: 'unverifiable' } })
    expect(await closeTerminalChecked({}, 'term_1')).toBe(false)
    expect(calls[0]).toEqual({ method: 'terminal.close', params: { terminal: 'term_1' }, timeoutMs: 30_000 })
  })

  test('if the response is lost the result is unknown', async () => {
    replies['terminal.close'] = lost
    await expect(closeTerminalChecked({}, 'term_1')).rejects.toBeInstanceOf(SendOutcomeUnknown)
  })
})
