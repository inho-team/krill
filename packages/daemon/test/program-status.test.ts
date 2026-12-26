import { expect, test } from 'vitest'
import { Session } from '../src/protocol.js'
import { AgentStatus, parseStatus, STATUS_REPLY, type StatusReport } from '../src/program-status.js'

const b64 = (s: string) => Buffer.from(s).toString('base64')

test('reads queries and reports', () => {
  expect(parseStatus('?')).toBe('query')
  expect(
    parseStatus(`state=blocked:app=claude-code:kind=permission:msg=${b64('승인: Write')}:title=${b64('정리')}`),
  ).toEqual({ state: 'blocked', app: 'claude-code', msg: '승인: Write', title: '정리' })
  expect(parseStatus('state=working')).toEqual({ state: 'working' })
  expect(parseStatus('state=clear:id=startup/update')).toEqual({ state: 'clear', id: 'startup/update' })
  // Unknown keys are skipped.
  expect(parseStatus('state=idle:later=1')).toEqual({ state: 'idle' })
  // If a value contains a disallowed character, only that value is skipped.
  expect(parseStatus('state=idle:msg=가')).toEqual({ state: 'idle' })
  // Base64 without '=' is accepted too.
  expect(parseStatus(`state=working:msg=${b64('a').replace(/=/g, '')}`)).toEqual({ state: 'working', msg: 'a' })
})

test.each([
  ['no state', 'app=codex'],
  ['unknown state', 'state=sleeping'],
  ['invalid id', 'state=working:id=a//b'],
  ['id too long', `state=working:id=${Array(5).fill('a'.repeat(30)).join('/')}`],
  ['text that is not base64', 'state=working:msg=ab.c'],
  ['text with a control character', `state=working:msg=${b64('a\x1b[2Jb')}`],
  ['text that is not UTF-8', 'state=working:msg=/w=='],
  ['body too long', `state=working:x=${'a'.repeat(4087)}`],
  ['app too long', `state=working:app=${'a'.repeat(33)}`],
  ['title too long', `state=working:title=${b64('a'.repeat(193))}`],
])('discards: %s', (_name, body) => expect(parseStatus(body)).toBeUndefined())

test('the reply lists all accepted states and reasons', () => {
  expect(STATUS_REPLY).toBe('\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\')
})

const track = (...reports: StatusReport[]) => {
  const status = new AgentStatus()
  reports.forEach((r, i) => status.apply(r, i + 1))
  return status
}

test('remembers when the state changed, and keeps it if only the text changes', () => {
  const s = track({ state: 'working', app: 'codex' }, { state: 'working', app: 'codex', msg: 'reading' })
  expect(s.current).toEqual({ state: 'working', app: 'codex', msg: 'reading', at: 1 })
  s.apply({ state: 'done' }, 9)
  expect(s.current).toEqual({ state: 'done', at: 9 })
})

const update: StatusReport = { state: 'blocked', app: 'codex', id: 'startup/update' }

test.each<[string, StatusReport]>([
  ['clear', { state: 'clear', id: 'startup/update' }],
  ['a clear for the id above', { state: 'clear', id: 'startup' }],
  ['another state', { state: 'working', id: 'startup/update' }],
])('a request with an id counts as needing attention and is cleared by %s', (_name, end) => {
  const s = track({ state: 'idle', app: 'codex' }, update)
  expect(s.current).toEqual({ state: 'blocked', app: 'codex', at: 2 })
  s.apply({ state: 'clear', id: 'start' }, 3)
  expect(s.current?.state).toBe('blocked')
  s.apply(end, 4)
  expect(s.current).toEqual({ state: 'idle', app: 'codex', at: 1 })
})

test("does not use subagent progress states, and shows the main agent's request first", () => {
  expect(track({ state: 'working', id: 'a' }).current).toBeUndefined()
  expect(track(update, { state: 'error', msg: 'dropped' }).current).toEqual({ state: 'error', msg: 'dropped', at: 2 })
})

test('a clear or an exit of the main agent removes everything', () => {
  expect(track({ state: 'working' }, update, { state: 'clear' }).saved).toBeUndefined()
  const s = track({ state: 'working' }, update)
  s.reset()
  expect(s.current).toBeUndefined()
})

test('continues after being recreated from what was saved', () => {
  const s = track({ state: 'idle' }, update)
  const again = new AgentStatus(JSON.parse(JSON.stringify(s.saved)))
  expect(again.current).toEqual(s.current)
  again.apply({ state: 'clear', id: 'startup/update' }, 5)
  expect(again.current).toEqual({ state: 'idle', at: 1 })
})

test.each([null, 'x', { root: { state: 'unknown', at: 1 } }, { asks: [1] }])(
  'discards saved data that looks wrong: %j',
  (saved) => {
    expect(new AgentStatus(saved).current).toBeUndefined()
  },
)

test('the session list is still read when a state unknown to this version arrives', () => {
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

test('holds at most 256 requests', () => {
  const s = track(...Array.from({ length: 300 }, (_, i): StatusReport => ({ state: 'blocked', id: `a${i}` })))
  expect(Object.keys(s.saved!.asks!)).toHaveLength(256)
  expect(s.saved!.asks!['a299']).toBeDefined()
})
