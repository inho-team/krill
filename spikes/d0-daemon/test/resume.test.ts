import { expect, test } from 'vitest'
import { resumeFrom } from '../src/resume.js'

const b = (s: string) => Buffer.from(s)
const long = Buffer.from(Array.from({ length: 3000 }, (_, i) => `${i},`).join(''))

test('continues after the log if the replay buffer is complete from the start', () => {
  expect(resumeFrom(b('aaa'), b('aaaa'), false)).toEqual({ gap: false, rest: b('a') })
})

test('finds the tail of the log and continues if the front of the replay buffer was cut', () => {
  expect(resumeFrom(long, Buffer.concat([long.subarray(2000), b('new output')]), true)).toEqual({
    gap: false,
    rest: b('new output'),
  })
})

test('there is a gap if the tail of the log is not in the replay buffer', () => {
  expect(resumeFrom(long, b('other output'), true)).toEqual({ gap: true, rest: b('other output') })
})

test('does not claim continuity if the tail appears several times', () => {
  const same = Buffer.alloc(8192, 'y')
  expect(resumeFrom(same, same, true).gap).toBe(true)
})
