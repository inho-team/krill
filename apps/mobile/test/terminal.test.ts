import { readFileSync } from 'node:fs'
import { ClientMessage, type HostSummary, type ServerMessage } from '@pitter/protocol'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { OUT, terminalPage } from '../scripts/build-terminal.mts'
import { Live } from '../src/state/live'
import { Pane } from '../src/state/pane'
import { applyLatch, encodeKey, NO_LATCH, turnLatch, type Latch } from '../src/terminal/keys'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const PC = { hostId: 'pc', terminalId: 't' }
const ref = PC
const SSH = { hostId: 'ssh:dev', terminalId: 'ssh:s1' }
const size = { cols: 48, rows: 30 }
const hosts = (state: HostSummary['state'], more: Partial<HostSummary> = {}): ServerMessage => ({
  v: 1,
  type: 'hosts.changed',
  hosts: [{ id: 'pc', name: 'PC', isLocal: false, state, ...more }],
})
type Sent = ClientMessage & { reqId: string }

function setup(ref = PC) {
  const sent: Sent[] = []
  const drawn: string[] = []
  const live = new Live()
  const connect = (first = hosts('connected')) => {
    live.opened((m) => {
      expect(ClientMessage.safeParse(m).error).toBeUndefined()
      sent.push(m as Sent)
      return true
    })
    live.receive(first)
  }
  const pane = new Pane(live, ref)
  const leave = pane.open({
    snapshot: (s) => drawn.push(`[${s.data}]`),
    write: (data) => drawn.push(data),
  })
  const of = (type: ClientMessage['type']) => sent.filter((m) => m.type === type)
  const snapshot = (serialized = '') => live.receive({ v: 1, type: 'terminal.snapshot', ...ref, serialized, ...size })
  const data = (d: string) => live.receive({ v: 1, type: 'terminal.data', ...ref, data: d })
  const ended = (reason: string) => live.receive({ v: 1, type: 'terminal.ended', ...ref, reason })
  return { live, sent, drawn, connect, pane, leave, of, snapshot, data, ended }
}

test('attaches only once both the screen and the connection are ready, and draws output in batches', () => {
  const t = setup()
  t.connect()
  expect(t.of('terminal.attach')).toHaveLength(0)
  t.pane.ready(size)
  expect(t.of('terminal.attach')).toMatchObject([{ ...ref, ...size }])
  t.snapshot('first')
  t.data('a')
  t.data('b')
  expect(t.drawn).toEqual(['[first]'])
  vi.advanceTimersByTime(20)
  expect(t.drawn).toEqual(['[first]', 'ab'])
  t.leave()
  expect(t.of('terminal.detach')).toHaveLength(1)
})

test('does not send text typed while disconnected, and receives the screen anew when back', () => {
  const t = setup()
  t.connect()
  t.pane.ready(size)
  t.snapshot()
  expect(t.pane.input('a')).toBe(true)
  t.live.closed()
  expect(t.pane.view.phase).toBe('loading')
  expect(t.pane.input('rm')).toBe(false)
  t.connect()
  expect(t.of('terminal.attach')).toHaveLength(2)
  // Do not send before the screen has been seen.
  expect(t.pane.input('b')).toBe(false)
  t.snapshot()
  expect(t.pane.input('c')).toBe(true)
  expect(t.of('terminal.input').map((m) => 'data' in m && m.data)).toEqual(['a', 'c'])
})

test('also uses terminals of a computer with only the Pitter daemon attached', () => {
  const t = setup()
  t.connect(hosts('disconnected'))
  t.pane.ready(size)
  expect(t.of('terminal.attach')).toHaveLength(0)
  t.live.receive(hosts('disconnected', { daemon: { state: 'connected' } }))
  expect(t.of('terminal.attach')).toHaveLength(1)
})

test('does not reattach to an ended terminal, but does after any other disconnect', () => {
  const t = setup()
  t.connect()
  t.pane.ready(size)
  t.snapshot()
  t.ended('slow-client')
  expect(t.of('terminal.attach')).toHaveLength(2)
  t.snapshot()
  t.ended('closed 1006')
  expect(t.of('terminal.attach')).toHaveLength(2)
  vi.advanceTimersByTime(1000)
  expect(t.of('terminal.attach')).toHaveLength(3)
  const reqId = t.sent.at(-1)!.reqId
  t.live.receive({ v: 1, type: 'error', reqId, code: 'internal', message: 'no such terminal' })
  expect(t.pane.view).toMatchObject({ phase: 'loading', problem: 'no such terminal' })
  vi.advanceTimersByTime(2000)
  t.snapshot()
  expect(t.pane.view).toEqual({ phase: 'live', gap: false })
  t.live.receive({ v: 1, type: 'error', code: 'internal', message: 'too small', daemonFailure: 'bad_size' })
  expect(t.pane.view).toMatchObject({ phase: 'live', problem: 'too small', daemon: 'bad_size' })
  t.ended('end')
  vi.advanceTimersByTime(60_000)
  expect(t.pane.view.phase).toBe('ended')
  expect(t.of('terminal.attach')).toHaveLength(4)
})

test("an SSH terminal attaches even when it is not in the computer's list, and after a disconnect keeps the reason and does not reattach", () => {
  const t = setup(SSH)
  t.pane.ready(size)
  expect(t.of('terminal.attach')).toHaveLength(0)
  t.connect()
  expect(t.of('terminal.attach')).toMatchObject([SSH])
  t.snapshot('$ ')
  t.live.closed()
  expect(t.pane.view.phase).toBe('loading')
  t.connect()
  t.snapshot('$ ')
  expect(t.pane.input('ls')).toBe(true)
  t.ended('ssh_lost')
  expect(t.pane.view).toMatchObject({ phase: 'ended', end: 'lost' })
  t.live.closed()
  t.connect()
  vi.advanceTimersByTime(60_000)
  expect(t.pane.view).toMatchObject({ phase: 'ended', end: 'lost' })
  expect(t.of('terminal.attach')).toHaveLength(2)
})

test('reports an SSH terminal that ended while not being viewed as ended', () => {
  const t = setup(SSH)
  t.connect()
  t.pane.ready(size)
  t.live.receive({ v: 1, type: 'error', reqId: t.sent.at(-1)!.reqId, code: 'internal', message: 'terminal ended' })
  expect(t.pane.view).toMatchObject({ phase: 'ended', end: 'gone' })
  vi.advanceTimersByTime(60_000)
  expect(t.of('terminal.attach')).toHaveLength(1)
})

test('a size changed while attaching is reported once after attaching', () => {
  const t = setup()
  t.connect()
  t.pane.ready(size)
  t.pane.resize({ cols: 48, rows: 15 })
  expect(t.of('terminal.resize')).toHaveLength(0)
  t.snapshot()
  t.pane.resize({ cols: 48, rows: 15 })
  expect(t.of('terminal.resize')).toMatchObject([{ cols: 48, rows: 15 }])
})

test('waits for the results of opening and ending a terminal', async () => {
  const t = setup()
  t.connect()
  const opening = t.live.openTerminal('pc', 'w')
  t.live.receive({ v: 1, type: 'terminal.opened', reqId: t.sent.at(-1)!.reqId, ...ref })
  await expect(opening).resolves.toBe('t')
  const closing = t.live.closeTerminal('pc', 't')
  t.live.receive({ v: 1, type: 'terminal.closed', reqId: t.sent.at(-1)!.reqId })
  await expect(closing).resolves.toBeUndefined()
})

test('a held modifier applies to the next single character, and stays when locked', () => {
  const once = turnLatch(NO_LATCH, 'ctrl')
  expect(applyLatch(once, 'c')).toEqual({ data: '\x03', latch: NO_LATCH })
  // It is not applied to pasted text or Hangul, and stays held.
  expect(applyLatch(once, 'cd')).toEqual({ data: 'cd', latch: once })
  expect(applyLatch(once, '한')).toEqual({ data: '한', latch: once })
  const lock = turnLatch(once, 'ctrl')
  expect(applyLatch(lock, 'c')).toEqual({ data: '\x03', latch: lock })
  expect(turnLatch(lock, 'ctrl')).toEqual(NO_LATCH)
  expect(applyLatch({ ctrl: 'off', alt: 'once' }, 'b')).toEqual({ data: '\x1bb', latch: NO_LATCH })
})

test('arrow keys follow the form the program wants and the modifiers', () => {
  const ctrl: Latch = { ctrl: 'once', alt: 'off' }
  expect(encodeKey('up', NO_LATCH, false)).toBe('\x1b[A')
  expect(encodeKey('up', NO_LATCH, true)).toBe('\x1bOA')
  expect(encodeKey('left', ctrl, true)).toBe('\x1b[1;5D')
  expect(encodeKey('pageUp', { ctrl: 'off', alt: 'lock' }, false)).toBe('\x1b[5;3~')
})

test('the stored terminal page matches one built from the current code', async () => {
  vi.useRealTimers()
  const same = readFileSync(OUT, 'utf8').replaceAll('\r\n', '\n') === (await terminalPage())
  expect(same, 'run pnpm --filter @pitter/mobile build:terminal and commit the result').toBe(true)
}, 30_000)
