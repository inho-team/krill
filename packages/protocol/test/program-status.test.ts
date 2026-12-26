import { expect, test } from 'vitest'
import {
  formatProgramStatus,
  parseProgramStatus,
  PROGRAM_STATES,
  PROGRAM_STATUS_KINDS,
  PROGRAM_STATUS_REPLY,
  type ProgramStatus,
} from '../src/index.js'

const b64 = (s: string) => Buffer.from(s).toString('base64')
/** Reads it without the marks at the start and end. */
const read = (status: ProgramStatus) => parseProgramStatus(formatProgramStatus(status).slice(7, -2))

test('reads queries and reports', () => {
  expect(parseProgramStatus('?')).toBe('query')
  expect(parseProgramStatus(`state=blocked:app=codex:kind=permission:msg=${b64('Approve: Write')}`)).toEqual({
    state: 'blocked',
    app: 'codex',
    msg: 'Approve: Write',
  })
  expect(parseProgramStatus('state=clear:id=startup/update')).toEqual({ state: 'clear', id: 'startup/update' })
  // Accepts base64 without '=' too.
  expect(parseProgramStatus(`state=done:msg=${b64('a').replace(/=/g, '')}`)).toEqual({ state: 'done', msg: 'a' })
})

test.each([
  ['unknown state', 'state=sleeping'],
  ['bad id', 'state=working:id=a//b'],
  ['base64 of the wrong length', 'state=working:msg=abcde'],
  ['text with control characters', `state=working:msg=${b64('a\x1b[2Jb')}`],
  ['text that is not UTF-8', 'state=working:msg=/w=='],
  ['a body whose character count fits but whose bytes do not', `state=working:x=${'가'.repeat(1400)}`],
])('discards: %s', (_name, body) => expect(parseProgramStatus(body)).toBeUndefined())

test('the signal has a fixed shape and carries the reason only when blocked', () => {
  expect(formatProgramStatus({ state: 'working', app: 'pitter' })).toBe('\x1b]7501;state=working:app=pitter\x1b\\')
  for (const kind of PROGRAM_STATUS_KINDS)
    expect(formatProgramStatus({ state: 'blocked', kind })).toBe(`\x1b]7501;state=blocked:kind=${kind}\x1b\\`)
  expect(formatProgramStatus({ state: 'done', kind: 'auth' })).toBe('\x1b]7501;state=done\x1b\\')
  expect(PROGRAM_STATUS_REPLY).toContain('states=idle,working,done,blocked,error:kinds=permission,question,auth')
})

test.each([...PROGRAM_STATES, 'clear' as const])('reads the %s signal back unchanged', (state) => {
  const status = { state, app: 'pitter', title: '정리 🧹', msg: '한 줄: 끝' }
  expect(read(status)).toEqual(status)
})

test('shortens long text without splitting characters and replaces control characters with spaces', () => {
  const long = '가'.repeat(2000)
  expect(read({ state: 'done', title: long, msg: long })).toEqual({
    state: 'done',
    title: '가'.repeat(64),
    msg: '가'.repeat(682),
  })
  expect(read({ state: 'done', msg: 'a\n\x1b]b' })).toEqual({ state: 'done', msg: 'a  ]b' })
})

test('rejects an app that would break the signal', () => {
  for (const app of ['', 'a:state=done', 'a\x1b', 'a'.repeat(33)])
    expect(() => formatProgramStatus({ state: 'done', app })).toThrow(RangeError)
})
