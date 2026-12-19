import { expect, test } from 'vitest'
import { stripStartupDa1 } from '../src/startup-da1.js'

test('시작할 때 온 DA1 질의를 걷어 내고 답을 준다', () => {
  expect(stripStartupDa1('\x1b[cPS>')).toEqual({ rest: 'PS>', reply: '\x1b[?61;4c' })
  expect(stripStartupDa1('PS>')).toEqual({ rest: 'PS>' })
})
