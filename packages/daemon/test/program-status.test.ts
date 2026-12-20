import { expect, test } from 'vitest'
import { Session } from '../src/protocol.js'
import { AgentStatus, parseStatus, STATUS_REPLY, type StatusReport } from '../src/program-status.js'

const b64 = (s: string) => Buffer.from(s).toString('base64')

test('질의와 보고를 읽는다', () => {
  expect(parseStatus('?')).toBe('query')
  expect(
    parseStatus(`state=blocked:app=claude-code:kind=permission:msg=${b64('승인: Write')}:title=${b64('정리')}`),
  ).toEqual({ state: 'blocked', app: 'claude-code', msg: '승인: Write', title: '정리' })
  expect(parseStatus('state=working')).toEqual({ state: 'working' })
  expect(parseStatus('state=clear:id=startup/update')).toEqual({ state: 'clear', id: 'startup/update' })
  // 모르는 키는 건너뛴다.
  expect(parseStatus('state=idle:later=1')).toEqual({ state: 'idle' })
  // 쓸 수 없는 글자가 든 값도 그 값만 건너뛴다.
  expect(parseStatus('state=idle:msg=가')).toEqual({ state: 'idle' })
  // '='를 뺀 base64도 받는다.
  expect(parseStatus(`state=working:msg=${b64('a').replace(/=/g, '')}`)).toEqual({ state: 'working', msg: 'a' })
})

test.each([
  ['상태 없음', 'app=codex'],
  ['모르는 상태', 'state=sleeping'],
  ['잘못된 id', 'state=working:id=a//b'],
  ['너무 긴 id', `state=working:id=${Array(5).fill('a'.repeat(30)).join('/')}`],
  ['base64가 아닌 글', 'state=working:msg=ab.c'],
  ['제어 문자가 든 글', `state=working:msg=${b64('a\x1b[2Jb')}`],
  ['UTF-8이 아닌 글', 'state=working:msg=/w=='],
  ['너무 긴 본문', `state=working:x=${'a'.repeat(4087)}`],
  ['너무 긴 app', `state=working:app=${'a'.repeat(33)}`],
  ['너무 긴 제목', `state=working:title=${b64('a'.repeat(193))}`],
])('버린다: %s', (_name, body) => expect(parseStatus(body)).toBeUndefined())

test('답은 받을 수 있는 상태와 이유를 모두 알린다', () => {
  expect(STATUS_REPLY).toBe('\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\')
})

const track = (...reports: StatusReport[]) => {
  const status = new AgentStatus()
  reports.forEach((r, i) => status.apply(r, i + 1))
  return status
}

test('상태가 바뀐 때를 기억하고, 글만 바뀌면 그대로 둔다', () => {
  const s = track({ state: 'working', app: 'codex' }, { state: 'working', app: 'codex', msg: '읽는 중' })
  expect(s.current).toEqual({ state: 'working', app: 'codex', msg: '읽는 중', at: 1 })
  s.apply({ state: 'done' }, 9)
  expect(s.current).toEqual({ state: 'done', at: 9 })
})

const update: StatusReport = { state: 'blocked', app: 'codex', id: 'startup/update' }

test.each<[string, StatusReport]>([
  ['clear', { state: 'clear', id: 'startup/update' }],
  ['위 id의 clear', { state: 'clear', id: 'startup' }],
  ['다른 상태', { state: 'working', id: 'startup/update' }],
])('id가 붙은 요청은 확인 필요로 보고 %s가 오면 푼다', (_name, end) => {
  const s = track({ state: 'idle', app: 'codex' }, update)
  expect(s.current).toEqual({ state: 'blocked', app: 'codex', at: 2 })
  s.apply({ state: 'clear', id: 'start' }, 3)
  expect(s.current?.state).toBe('blocked')
  s.apply(end, 4)
  expect(s.current).toEqual({ state: 'idle', app: 'codex', at: 1 })
})

test('하위 에이전트의 진행 상태는 쓰지 않고, 본 에이전트의 요청을 먼저 보인다', () => {
  expect(track({ state: 'working', id: 'a' }).current).toBeUndefined()
  expect(track(update, { state: 'error', msg: '끊김' }).current).toEqual({ state: 'error', msg: '끊김', at: 2 })
})

test('본 에이전트의 clear와 종료는 모두 지운다', () => {
  expect(track({ state: 'working' }, update, { state: 'clear' }).saved).toBeUndefined()
  const s = track({ state: 'working' }, update)
  s.reset()
  expect(s.current).toBeUndefined()
})

test('저장한 것으로 다시 만들어도 이어진다', () => {
  const s = track({ state: 'idle' }, update)
  const again = new AgentStatus(JSON.parse(JSON.stringify(s.saved)))
  expect(again.current).toEqual(s.current)
  again.apply({ state: 'clear', id: 'startup/update' }, 5)
  expect(again.current).toEqual({ state: 'idle', at: 1 })
})

test.each([null, 'x', { root: { state: '모름', at: 1 } }, { asks: [1] }])(
  '저장한 것이 이상하면 버린다: %j',
  (saved) => {
    expect(new AgentStatus(saved).current).toBeUndefined()
  },
)

test('이 버전이 모르는 상태가 와도 세션 목록은 읽는다', () => {
  const base = {
    id: 's',
    pid: 1,
    cwd: '',
    shell: '',
    title: '',
    createdAt: '',
    cols: 1,
    rows: 1,
    alive: true,
    gap: false,
  }
  expect(Session.parse({ ...base, agent: { state: 'paused', at: 1 } })).toEqual(base)
})

test('요청은 256개까지만 든다', () => {
  const s = track(...Array.from({ length: 300 }, (_, i): StatusReport => ({ state: 'blocked', id: `a${i}` })))
  expect(Object.keys(s.saved!.asks!)).toHaveLength(256)
  expect(s.saved!.asks!['a299']).toBeDefined()
})
