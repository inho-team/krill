import { expect, test } from 'vitest'
import { recover } from '../src/recover.js'

const b = (s: string) => Buffer.from(s)
const run = (log: string, received: string | undefined, replay: string, truncated: boolean) => {
  const { gap, rest } = recover({
    log: b(log),
    ...(received === undefined ? {} : { received: b(received) }),
    replay: b(replay),
    truncated,
  })
  return { gap, rest: rest.toString() }
}

const LOG = 'old-0123456789-abcdefgh'
const END = LOG.slice(3)

test('재생 버퍼가 처음부터 있으면 기록 뒤를 잇는다', () => {
  expect(run('abab', 'abX', 'abababX', false)).toEqual({ gap: false, rest: 'abX' })
  expect(run('', '', '', false)).toEqual({ gap: false, rest: '' })
})

test('앞이 잘린 재생 버퍼가 기록의 끝에서 시작하면 잇는다', () => {
  expect(run(LOG, 'new', `${END}new`, true)).toEqual({ gap: false, rest: 'new' })
})

test('옛 데몬이 받고 기록하지 못한 출력을 재생 버퍼에서 채운다', () => {
  expect(run(LOG, 'new', `${END}LOSTnew`, true)).toEqual({ gap: false, rest: 'LOSTnew' })
})

test('기록에 없는 앞부분이 있으면 같은 글자가 나중에 또 나온 것이다', () => {
  // 실제로는 기록 뒤의 긴 출력이 재생 버퍼에서 밀려났다.
  expect(run(LOG, `a-lot-lost ${LOG} end`, `lost ${LOG} end`, true).gap).toBe(true)
  expect(run(LOG, '', `lost ${LOG} end`, true).gap).toBe(true)
})

test('받은 출력을 다 담지 못하면 이어진 것이 아니다', () => {
  expect(run(LOG, `lost!${END}new`, `${END}new`, true)).toEqual({ gap: true, rest: `lost!${END}new` })
  // 재생 버퍼가 이미 지워졌다.
  expect(run('', 'last words', '', false)).toEqual({ gap: true, rest: 'last words' })
})

test('기록에 구멍이 있으면 길이로 잇지 않는다', () => {
  expect(run('aXc', 'new', 'abcdnew', false)).toEqual({ gap: true, rest: 'new' })
})

test('겹친 부분이 너무 짧거나 자리가 여럿이면 확신하지 않는다', () => {
  expect(run(LOG, 'new', 'ghnew', true)).toEqual({ gap: true, rest: 'new' })
  expect(run('12'.repeat(30), 'n', `${'12'.repeat(20)}n`, true)).toEqual({ gap: true, rest: 'n' })
})

test('살아 있는 셸이 새로 낸 출력이 없으면 이미 기록한 것을 다시 붙이지 않는다', () => {
  expect(run('aXc', '', 'abcd', false)).toEqual({ gap: true, rest: '' })
})

test('기록이 없거나 이미 끝난 셸이면 재생 버퍼라도 쓴다', () => {
  expect(run('', 'new', 'oldnew', true)).toEqual({ gap: true, rest: 'oldnew' })
  expect(run('123', undefined, 'bbbb', true)).toEqual({ gap: true, rest: 'bbbb' })
})
