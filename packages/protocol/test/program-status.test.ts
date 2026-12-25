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
/** 앞뒤 표시를 떼고 읽는다. */
const read = (status: ProgramStatus) => parseProgramStatus(formatProgramStatus(status).slice(7, -2))

test('질의와 보고를 읽는다', () => {
  expect(parseProgramStatus('?')).toBe('query')
  expect(parseProgramStatus(`state=blocked:app=codex:kind=permission:msg=${b64('승인: Write')}`)).toEqual({
    state: 'blocked',
    app: 'codex',
    msg: '승인: Write',
  })
  expect(parseProgramStatus('state=clear:id=startup/update')).toEqual({ state: 'clear', id: 'startup/update' })
  // '='를 뺀 base64도 받는다.
  expect(parseProgramStatus(`state=done:msg=${b64('a').replace(/=/g, '')}`)).toEqual({ state: 'done', msg: 'a' })
})

test.each([
  ['모르는 상태', 'state=sleeping'],
  ['잘못된 id', 'state=working:id=a//b'],
  ['길이가 맞지 않는 base64', 'state=working:msg=abcde'],
  ['제어 문자가 든 글', `state=working:msg=${b64('a\x1b[2Jb')}`],
  ['UTF-8이 아닌 글', 'state=working:msg=/w=='],
  ['글자 수는 맞지만 바이트가 넘는 본문', `state=working:x=${'가'.repeat(1400)}`],
])('버린다: %s', (_name, body) => expect(parseProgramStatus(body)).toBeUndefined())

test('신호는 정해진 모양이고, 까닭은 blocked에만 싣는다', () => {
  expect(formatProgramStatus({ state: 'working', app: 'pitter' })).toBe('\x1b]7501;state=working:app=pitter\x1b\\')
  for (const kind of PROGRAM_STATUS_KINDS)
    expect(formatProgramStatus({ state: 'blocked', kind })).toBe(`\x1b]7501;state=blocked:kind=${kind}\x1b\\`)
  expect(formatProgramStatus({ state: 'done', kind: 'auth' })).toBe('\x1b]7501;state=done\x1b\\')
  expect(PROGRAM_STATUS_REPLY).toContain('states=idle,working,done,blocked,error:kinds=permission,question,auth')
})

test.each([...PROGRAM_STATES, 'clear' as const])('만든 %s 신호를 그대로 읽는다', (state) => {
  const status = { state, app: 'pitter', title: '정리 🧹', msg: '한 줄: 끝' }
  expect(read(status)).toEqual(status)
})

test('긴 글은 글자를 쪼개지 않고 줄이고, 제어 문자는 빈칸으로 바꾼다', () => {
  const long = '가'.repeat(2000)
  expect(read({ state: 'done', title: long, msg: long })).toEqual({
    state: 'done',
    title: '가'.repeat(64),
    msg: '가'.repeat(682),
  })
  expect(read({ state: 'done', msg: 'a\n\x1b]b' })).toEqual({ state: 'done', msg: 'a  ]b' })
})

test('신호를 깨뜨리는 app은 받지 않는다', () => {
  for (const app of ['', 'a:state=done', 'a\x1b', 'a'.repeat(33)])
    expect(() => formatProgramStatus({ state: 'done', app })).toThrow(RangeError)
})
