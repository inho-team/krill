import { expect, test } from 'vitest'
import { findMoves, type MoveGroup, type MoveItem } from '../src/chrome/quick-move.js'

const item = (group: MoveGroup, title: string, detail = '', keywords?: string): MoveItem => ({
  id: `${group}:${title}`,
  group,
  title,
  detail,
  ...(keywords ? { keywords } : {}),
  run: () => {},
})
const titles = (items: MoveItem[], q: string) => findMoves(items, q).map((x) => x.title)

test('묻지 않으면 종류마다 앞의 몇 개만, 동작은 모두 보인다', () => {
  const many = (g: MoveGroup) => Array.from({ length: 8 }, (_, i) => item(g, `${g}${i}`))
  const found = findMoves([...many('chats'), ...many('actions')], ' ')
  expect(found.filter((x) => x.group === 'chats')).toHaveLength(5)
  expect(found.filter((x) => x.group === 'actions')).toHaveLength(8)
})

test('제목의 앞, 낱말의 앞, 그 밖의 순서로 낸다', () => {
  const items = [
    item('spaces', 'main', 'MacBook · tabs'),
    item('spaces', 'crabtabs'),
    item('spaces', 'feat/tabs'),
    item('chats', 'Tabs 고치기'),
  ]
  expect(titles(items, 'TABS')).toEqual(['Tabs 고치기', 'feat/tabs', 'crabtabs', 'main'])
})

test('여러 낱말은 순서와 상관없이 모두 들어야 한다', () => {
  const items = [item('spaces', 'main', 'MacBook · krill'), item('spaces', 'main', 'Mac mini · st')]
  expect(findMoves(items, 'mini main').map((x) => x.detail)).toEqual(['Mac mini · st'])
  expect(titles([item('chats', '버그 고치기', '', 'claude')], 'claude 버그')).toEqual(['버그 고치기'])
  expect(titles(items, '없는 말')).toEqual([])
})
