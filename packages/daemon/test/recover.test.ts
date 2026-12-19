import { expect, test } from 'vitest'
import { recover } from '../src/recover.js'

const b = (s: string) => Buffer.from(s)
const run = (log: string, received: string, replay: string, truncated: boolean) => {
  const { gap, rest } = recover({ log: b(log), received: b(received), replay: b(replay), truncated })
  return { gap, rest: rest.toString() }
}

test('재생 버퍼가 처음부터 있으면 길이만으로 잇는다', () => {
  expect(run('abab', 'abX', 'abababX', false)).toEqual({ gap: false, rest: 'abX' })
})

test('앞이 잘린 재생 버퍼에서 기록의 끝을 찾아 잇는다', () => {
  expect(run('123', 'new', 'x123new', true)).toEqual({ gap: false, rest: 'new' })
})

test('옛 데몬이 받고 기록하지 못한 출력을 재생 버퍼에서 채운다', () => {
  expect(run('123', 'new', 'x123LOSTnew', true)).toEqual({ gap: false, rest: 'LOSTnew' })
})

test('재생 버퍼로 확인할 수 없으면 받은 출력을 쓰고 빠졌다고 알린다', () => {
  // 재생 버퍼를 쓰면 기록의 끝 "123"이 두 번 보인다.
  expect(run('old-123', 'new', '123new', true)).toEqual({ gap: true, rest: 'new' })
  expect(run('123', 'aaaabbbb', 'bbbb', true)).toEqual({ gap: true, rest: 'aaaabbbb' })
})

test('기록이나 받은 출력이 없으면 재생 버퍼라도 쓴다', () => {
  expect(run('', 'new', 'oldnew', true)).toEqual({ gap: true, rest: 'oldnew' })
  expect(run('123', '', 'bbbb', true)).toEqual({ gap: true, rest: 'bbbb' })
})

test('기록의 끝이 두 번 나오면 확신하지 않는다', () => {
  expect(run('123', 'n', 'x123y123n', true).gap).toBe(true)
})

test('아무 출력도 없었으면 빠진 것도 없다', () => {
  expect(run('', '', '', false)).toEqual({ gap: false, rest: '' })
})
