import { expect, test } from 'vitest'
import type { Tab } from '../src/api/store.js'
import { stepTab, tabKey } from '../src/chrome/tab-keys.js'

const key = (code: string, mods = '') => ({
  code,
  metaKey: mods.includes('m'),
  ctrlKey: mods.includes('c'),
  altKey: mods.includes('a'),
  shiftKey: mods.includes('s'),
})

test('맥과 나머지의 기본 키가 orca와 같다', () => {
  expect(tabKey(key('KeyT', 'ms'), true)).toEqual({ type: 'reopen' })
  expect(tabKey(key('KeyT', 'cs'), false)).toEqual({ type: 'reopen' })
  expect(tabKey(key('KeyT', 'm'), true)).toBeUndefined()
  for (const mac of [true, false]) {
    expect(tabKey(key('Tab', 'c'), mac)).toEqual({ type: 'recent', step: 1 })
    expect(tabKey(key('Tab', 'cs'), mac)).toEqual({ type: 'recent', step: -1 })
    expect(tabKey(key('PageUp', 'c'), mac)).toEqual({ type: 'step', step: -1, among: 'terminal' })
  }
  expect(tabKey(key('BracketRight', 'ms'), true)).toEqual({ type: 'step', step: 1, among: 'all' })
  expect(tabKey(key('BracketLeft', 'ma'), true)).toEqual({ type: 'step', step: -1, among: 'kind' })
  expect(tabKey(key('Digit3', 'c'), true)).toEqual({ type: 'index', index: 2 })
  expect(tabKey(key('Digit3', 'a'), false)).toEqual({ type: 'index', index: 2 })
})

test('셸과 칸이 쓰는 키는 뺏지 않는다', () => {
  expect(tabKey(key('BracketRight', 'm'), true)).toBeUndefined()
  expect(tabKey(key('Tab'), true)).toBeUndefined()
  expect(tabKey(key('Tab', 'm'), true)).toBeUndefined()
  expect(tabKey(key('Digit3', 'm'), true)).toBeUndefined()
  expect(tabKey(key('Digit3', 'c'), false)).toBeUndefined()
  expect(tabKey(key('Digit3', 'a'), true)).toBeUndefined()
})

test('옮길 탭은 끝에서 처음으로 돌고, 종류를 가리면 그 안에서만 돈다', () => {
  const tabs = [
    { id: 'a', kind: 'terminal' },
    { id: 'b', kind: 'file' },
    { id: 'c', kind: 'terminal' },
  ] as Tab[]
  const step = (id: string | undefined, n: 1 | -1, among: 'all' | 'kind' | 'terminal') =>
    stepTab(tabs, id, { type: 'step', step: n, among })
  expect(step('c', 1, 'all')).toBe('a')
  expect(step('a', -1, 'all')).toBe('c')
  expect(step('a', 1, 'kind')).toBe('c')
  expect(step('b', 1, 'kind')).toBeUndefined()
  expect(step('b', 1, 'terminal')).toBe('a')
  expect(step('b', -1, 'terminal')).toBe('c')
  expect(step(undefined, 1, 'all')).toBe('a')
})
