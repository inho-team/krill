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

test('화면과 연결이 모두 준비돼야 붙고, 출력은 모아서 그린다', () => {
  const t = setup()
  t.connect()
  expect(t.of('terminal.attach')).toHaveLength(0)
  t.pane.ready(size)
  expect(t.of('terminal.attach')).toMatchObject([{ ...ref, ...size }])
  t.snapshot('처음')
  t.data('a')
  t.data('b')
  expect(t.drawn).toEqual(['[처음]'])
  vi.advanceTimersByTime(20)
  expect(t.drawn).toEqual(['[처음]', 'ab'])
  t.leave()
  expect(t.of('terminal.detach')).toHaveLength(1)
})

test('끊긴 동안 친 글은 보내지 않고, 이어지면 화면을 새로 받는다', () => {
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
  // 아직 화면을 못 봤으면 보내지 않는다.
  expect(t.pane.input('b')).toBe(false)
  t.snapshot()
  expect(t.pane.input('c')).toBe(true)
  expect(t.of('terminal.input').map((m) => 'data' in m && m.data)).toEqual(['a', 'c'])
})

test('Pitter 데몬만 붙은 컴퓨터의 터미널도 쓴다', () => {
  const t = setup()
  t.connect(hosts('disconnected'))
  t.pane.ready(size)
  expect(t.of('terminal.attach')).toHaveLength(0)
  t.live.receive(hosts('disconnected', { daemon: { state: 'connected' } }))
  expect(t.of('terminal.attach')).toHaveLength(1)
})

test('끝난 터미널에는 다시 붙지 않고, 그 밖에 끊기면 다시 붙는다', () => {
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
  t.live.receive({ v: 1, type: 'error', reqId, code: 'internal', message: '없는 터미널' })
  expect(t.pane.view).toMatchObject({ phase: 'loading', problem: '없는 터미널' })
  vi.advanceTimersByTime(2000)
  t.snapshot()
  expect(t.pane.view).toEqual({ phase: 'live', gap: false })
  t.ended('end')
  vi.advanceTimersByTime(60_000)
  expect(t.pane.view.phase).toBe('ended')
  expect(t.of('terminal.attach')).toHaveLength(4)
})

test('SSH 터미널은 컴퓨터 목록에 없어도 붙고, 끊기면 까닭을 남기고 다시 붙지 않는다', () => {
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

test('보지 않는 사이 끝난 SSH 터미널은 끝난 것으로 알린다', () => {
  const t = setup(SSH)
  t.connect()
  t.pane.ready(size)
  t.live.receive({ v: 1, type: 'error', reqId: t.sent.at(-1)!.reqId, code: 'internal', message: '끝난 터미널' })
  expect(t.pane.view).toMatchObject({ phase: 'ended', end: 'gone' })
  vi.advanceTimersByTime(60_000)
  expect(t.of('terminal.attach')).toHaveLength(1)
})

test('붙는 동안 바뀐 크기는 붙은 뒤에 한 번 알린다', () => {
  const t = setup()
  t.connect()
  t.pane.ready(size)
  t.pane.resize({ cols: 48, rows: 15 })
  expect(t.of('terminal.resize')).toHaveLength(0)
  t.snapshot()
  t.pane.resize({ cols: 48, rows: 15 })
  expect(t.of('terminal.resize')).toMatchObject([{ cols: 48, rows: 15 }])
})

test('터미널을 열고 끝낸 결과를 기다린다', async () => {
  const t = setup()
  t.connect()
  const opening = t.live.openTerminal('pc', 'w')
  t.live.receive({ v: 1, type: 'terminal.opened', reqId: t.sent.at(-1)!.reqId, ...ref })
  await expect(opening).resolves.toBe('t')
  const closing = t.live.closeTerminal('pc', 't')
  t.live.receive({ v: 1, type: 'terminal.closed', reqId: t.sent.at(-1)!.reqId })
  await expect(closing).resolves.toBeUndefined()
})

test('눌러 둔 수식키는 다음 글자 하나에 붙고, 계속 눌러 두면 남는다', () => {
  const once = turnLatch(NO_LATCH, 'ctrl')
  expect(applyLatch(once, 'c')).toEqual({ data: '\x03', latch: NO_LATCH })
  // 붙여 넣은 글과 한글에는 붙이지 않고 남겨 둔다.
  expect(applyLatch(once, 'cd')).toEqual({ data: 'cd', latch: once })
  expect(applyLatch(once, '한')).toEqual({ data: '한', latch: once })
  const lock = turnLatch(once, 'ctrl')
  expect(applyLatch(lock, 'c')).toEqual({ data: '\x03', latch: lock })
  expect(turnLatch(lock, 'ctrl')).toEqual(NO_LATCH)
  expect(applyLatch({ ctrl: 'off', alt: 'once' }, 'b')).toEqual({ data: '\x1bb', latch: NO_LATCH })
})

test('화살표는 프로그램이 바라는 꼴과 수식키를 따른다', () => {
  const ctrl: Latch = { ctrl: 'once', alt: 'off' }
  expect(encodeKey('up', NO_LATCH, false)).toBe('\x1b[A')
  expect(encodeKey('up', NO_LATCH, true)).toBe('\x1bOA')
  expect(encodeKey('left', ctrl, true)).toBe('\x1b[1;5D')
  expect(encodeKey('pageUp', { ctrl: 'off', alt: 'lock' }, false)).toBe('\x1b[5;3~')
})

test('넣어 둔 터미널 페이지가 지금 코드로 만든 것과 같다', async () => {
  vi.useRealTimers()
  const same = readFileSync(OUT, 'utf8').replaceAll('\r\n', '\n') === (await terminalPage())
  expect(same, 'pnpm --filter @pitter/mobile build:terminal을 실행하고 결과를 커밋한다').toBe(true)
}, 30_000)
