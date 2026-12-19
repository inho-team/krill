import { expect, test } from 'vitest'
import { resumeFrom } from '../src/resume.js'

const b = (s: string) => Buffer.from(s)
const long = Buffer.from(Array.from({ length: 3000 }, (_, i) => `${i},`).join(''))

test('재생 버퍼가 처음부터 다 있으면 기록 뒤부터 잇는다', () => {
  expect(resumeFrom(b('aaa'), b('aaaa'), false)).toEqual({ gap: false, rest: b('a') })
})

test('재생 버퍼 앞이 잘렸으면 기록의 꼬리를 찾아 잇는다', () => {
  expect(resumeFrom(long, Buffer.concat([long.subarray(2000), b('새 출력')]), true)).toEqual({
    gap: false,
    rest: b('새 출력'),
  })
})

test('기록의 꼬리가 재생 버퍼에 없으면 빠진 구간이 있다', () => {
  expect(resumeFrom(long, b('다른 출력'), true)).toEqual({ gap: true, rest: b('다른 출력') })
})

test('꼬리가 여러 번 나오면 이어졌다고 하지 않는다', () => {
  const same = Buffer.alloc(8192, 'y')
  expect(resumeFrom(same, same, true).gap).toBe(true)
})
