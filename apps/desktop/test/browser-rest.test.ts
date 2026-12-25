import { expect, test } from 'vitest'
import { dueToRest, memoryCritical } from '../src/browser-rest.js'

test('정한 시간이 지난 탭을 내리고, 메모리가 모자라면 가장 오래된 것 하나를 더 내린다', () => {
  const hidden = new Map([
    ['a', 9],
    ['b', 60],
    ['c', 30],
    ['d', 12],
  ])
  expect(dueToRest(hidden, 1, false)).toEqual(['b'])
  expect(dueToRest(hidden, 1, true)).toEqual(['b', 'c'])
  expect(dueToRest(new Map([['a', 9]]), 1, true)).toEqual([])
  expect(dueToRest(hidden, 0, true)).toEqual([])
})

test('읽지 못한 메모리는 모자란 것으로 보지 않는다', () => {
  const mib = 1024
  expect(memoryCritical('darwin', { free: 100 * mib, fileBacked: 600 * mib, swapTotal: 0, swapFree: 0 })).toBe(true)
  expect(memoryCritical('darwin', { free: 100 * mib, swapTotal: 0, swapFree: 0 })).toBe(false)
  expect(memoryCritical('win32', { free: 4000 * mib, swapTotal: 9000 * mib, swapFree: 300 * mib })).toBe(true)
  expect(memoryCritical('win32', { free: 4000 * mib, swapTotal: 0, swapFree: 0 })).toBe(false)
})
