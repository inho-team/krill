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

test('without a query, shows only the first few of each kind and all actions', () => {
  const many = (g: MoveGroup) => Array.from({ length: 8 }, (_, i) => item(g, `${g}${i}`))
  const found = findMoves([...many('chats'), ...many('actions')], ' ')
  expect(found.filter((x) => x.group === 'chats')).toHaveLength(5)
  expect(found.filter((x) => x.group === 'actions')).toHaveLength(8)
})

test('orders by start of title, start of word, then the rest', () => {
  const items = [
    item('spaces', 'main', 'MacBook · tabs'),
    item('spaces', 'crabtabs'),
    item('spaces', 'feat/tabs'),
    item('chats', 'Tabs fix'),
  ]
  expect(titles(items, 'TABS')).toEqual(['Tabs fix', 'feat/tabs', 'crabtabs', 'main'])
})

test('several words must all be present, in any order', () => {
  const items = [item('spaces', 'main', 'MacBook · krill'), item('spaces', 'main', 'Mac mini · st')]
  expect(findMoves(items, 'mini main').map((x) => x.detail)).toEqual(['Mac mini · st'])
  expect(titles([item('chats', 'Fix bug', '', 'claude')], 'claude bug')).toEqual(['Fix bug'])
  expect(titles(items, 'no such words')).toEqual([])
})
