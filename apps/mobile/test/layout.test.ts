import { expect, test } from 'vitest'
import { columnsOf, isOpen, placeOf } from '../src/state/layout'

test('폭으로 칸 수를 정한다', () => {
  expect([320, 640, 641, 899, 900, 1366].map(columnsOf)).toEqual(['one', 'one', 'rail', 'rail', 'split', 'split'])
})

const tabs = (index: number) => ({
  name: '(tabs)',
  state: { key: 'tabs-1', index, routes: ['index', 'dms', 'activity', 'more'].map((name) => ({ name })) },
})
const root = (...routes: object[]) => ({
  index: 0,
  routes: [{ name: '__root', state: { index: routes.length - 1, routes: routes as { name: string }[] } }],
})

test('고른 탭과 처음 연 화면을 찾는다', () => {
  expect(placeOf(undefined)).toEqual({ tab: 'index' })
  expect(placeOf(root(tabs(1)))).toEqual({ tab: 'dms', tabsKey: 'tabs-1', open: undefined })
  const wt = { name: 'worktree/[host]/[id]', params: { host: 'h', id: 'w' } }
  const place = placeOf(root(tabs(0), wt, { name: 'session/[host]/[id]', params: { host: 'h', id: 's' } }))
  // 워크트리에서 대화로 들어가도 목록에는 워크트리가 고른 줄이다.
  expect(isOpen(place.open, 'worktree/[host]/[id]', { host: 'h', id: 'w' })).toBe(true)
  expect(isOpen(place.open, 'worktree/[host]/[id]', { host: 'h2', id: 'w' })).toBe(false)
  expect(isOpen(place.open, 'session/[host]/[id]', { host: 'h', id: 's' })).toBe(false)
  expect(isOpen(undefined, 'settings')).toBe(false)
})
