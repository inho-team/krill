import { expect, test } from 'vitest'
import { dueToRest, memoryCritical } from '../src/browser-rest.js'

test('unloads tabs past the set time, and one more, the oldest, when memory is low', () => {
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

test('memory that cannot be read does not count as low', () => {
  const mib = 1024
  expect(memoryCritical('darwin', { free: 100 * mib, fileBacked: 600 * mib, swapTotal: 0, swapFree: 0 })).toBe(true)
  expect(memoryCritical('darwin', { free: 100 * mib, swapTotal: 0, swapFree: 0 })).toBe(false)
  expect(memoryCritical('win32', { free: 4000 * mib, swapTotal: 9000 * mib, swapFree: 300 * mib })).toBe(true)
  expect(memoryCritical('win32', { free: 4000 * mib, swapTotal: 0, swapFree: 0 })).toBe(false)
})
