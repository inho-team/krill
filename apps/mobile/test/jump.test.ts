import { expect, test } from 'vitest'
import { findJumps, jumpItems, roomJumps } from '../src/state/jump'
import { applyMessage, applyTree, EMPTY, type Lists } from '../src/state/lists'
import { greeting, trees } from './fixture'

const lists = (): Lists => {
  let l = greeting(1_000_000).reduce(applyMessage, EMPTY)
  for (const [host, repos] of Object.entries(trees)) l = applyTree(l, host, repos)
  return l
}

test('받아 둔 목록에서 대화·Bot·워크트리·터미널·티켓을 모은다', () => {
  const items = jumpItems(lists(), '비서')
  const of = (group: string) => items.filter((x) => x.group === group)
  // 대화는 최근에 움직인 것이 앞이고, Bot이 맡은 대화는 Bot 이름으로, 비서는 준 이름으로 보인다.
  expect(of('chats').map((x) => x.title)).toEqual(['서하', 'Fix flaky upload test', '태오', '비서'])
  expect(of('chats')[0]).toMatchObject({
    detail: '노트북 · docs/release-0.3.1-result',
    to: { kind: 'session', hostId: 'laptop', sessionId: 'release' },
  })
  // 대화가 없는 Bot만 따로 나오고, 고르면 그 Bot에게 맡기기를 연다.
  expect(of('bots').map((x) => x.title)).toEqual(['하린', '민재'])
  expect(of('bots')[0]!.to).toEqual({ kind: 'bot', memberId: 'harin' })
  expect(of('spaces')).toHaveLength(5)
  expect(of('terminals').map((x) => [x.title, x.to])).toEqual([
    ['zsh', { kind: 'terminal', hostId: 'laptop', terminalId: 'release-0' }],
  ])
  expect(of('tickets').length).toBeGreaterThan(0)
  expect(new Set(items.map((x) => x.id)).size).toBe(items.length)
})

test('묻지 않으면 종류마다 다섯 개, 물으면 제목 앞에서 맞는 것이 먼저다', () => {
  const item = (id: string, title: string, detail = '') =>
    ({ id, group: 'spaces', title, detail, to: { kind: 'ticket', id } }) as const
  const many = Array.from({ length: 8 }, (_, i) => item(`w${i}`, `work-${i}`))
  expect(findJumps(many, '  ')).toHaveLength(5)
  const items = [
    item('a', 'my-upload'),
    item('b', 'reupload'),
    item('c', 'main', 'upload repo'),
    item('d', 'Upload fix'),
  ]
  expect(findJumps(items, 'UPLOAD').map((x) => x.id)).toEqual(['d', 'a', 'b', 'c'])
  // 모든 낱말이 있어야 하고, 보이지 않는 글(마지막 말)에서도 찾는다.
  expect(findJumps(items, 'upload fix').map((x) => x.id)).toEqual(['d'])
  expect(findJumps(items, '없는말')).toEqual([])
  const chat = jumpItems(lists(), '비서')
  expect(findJumps(chat, 'git log')[0]?.title).toBe('서하')
})

test('숨긴 저장소의 대화는 찾기에 나오지 않는다', () => {
  const l = lists()
  l.sessions = Object.fromEntries(
    Object.entries(l.sessions).map(([h, all]) => [h, all.map((s) => ({ ...s, hidden: true as const }))]),
  )
  expect(jumpItems(l, '비서').filter((x) => x.group === 'chats')).toEqual([])
})

test('finds a channel by name or #name', () => {
  const rooms = roomJumps([{ id: 'r1', name: 'release', leadId: 'a', participants: [] }])
  expect(findJumps(rooms, '#rel').map((x) => x.to)).toEqual([{ kind: 'room', id: 'r1' }])
  expect(findJumps(rooms, 'release')).toHaveLength(1)
})
