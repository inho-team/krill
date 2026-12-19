import { expect, test } from 'vitest'
import { StartupDa1 } from '../src/host/startup-da1.js'

test('두 번째 조각에 온 시작 질의에도 한 번 답한다', () => {
  // 파일서버(26300.10251)에서 관찰한 순서
  const da1 = new StartupDa1()
  expect(da1.push('\x1b[1t')).toEqual({ rest: '\x1b[1t' })
  expect(da1.push('\x1b[c\x1b[?1004h')).toEqual({ rest: '\x1b[?1004h', reply: '\x1b[?61;4c' })
  expect(da1.push('\x1b[c')).toEqual({ rest: '\x1b[c' })
})

test('질의가 조각 경계에서 잘려도 찾는다', () => {
  const da1 = new StartupDa1()
  expect(da1.push('a\x1b[')).toEqual({ rest: 'a' })
  expect(da1.push('cb')).toEqual({ rest: 'b', reply: '\x1b[?61;4c' })
})

test('시작 구간이 지나면 프로그램의 질의를 건드리지 않는다', () => {
  const da1 = new StartupDa1()
  da1.push('x'.repeat(5000))
  expect(da1.push('\x1b[c')).toEqual({ rest: '\x1b[c' })
})
