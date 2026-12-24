import type { Ticket } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { EMPTY } from '../src/state/lists'
import { formOf, formProblem, inputOf, patchOf, ticketView } from '../src/state/tickets'

const ticket: Ticket = {
  id: 't1',
  number: 40,
  title: '릴리스 노트',
  body: '무엇이 바뀌었는지 적는다',
  tag: 'docs',
  status: 'progress',
  assigneeId: 'seoha',
  link: 'PR #52',
  order: 1,
  createdAt: 0,
  updatedAt: 0,
}

test('제목이 비었거나 한도를 넘는 칸을 알린다', () => {
  expect(formProblem({ title: '  ', body: '', tag: '', link: '' })).toEqual({ field: 'title', why: 'empty' })
  expect(formProblem({ title: '가', body: '', tag: 'x'.repeat(25), link: '' })).toEqual({ field: 'tag', why: 'long' })
  expect(formProblem({ title: '가', body: 'x'.repeat(8001), tag: '', link: '' })).toEqual({
    field: 'body',
    why: 'long',
  })
  // 꼬리표는 앞뒤 빈칸을 떼고 센다.
  expect(formProblem({ title: '가', body: '', tag: ` ${'x'.repeat(24)} `, link: '' })).toBeUndefined()
})

test('새 티켓에는 채운 칸만 보낸다', () => {
  expect(inputOf({ title: ' 새 일 ', body: '', tag: ' ', link: '' })).toEqual({ title: '새 일' })
  expect(inputOf({ title: '새 일', body: '설명\n', tag: 'ui', link: 'PR #1' })).toEqual({
    title: '새 일',
    body: '설명\n',
    tag: 'ui',
    link: 'PR #1',
  })
})

test('고칠 때는 바뀐 칸만 보내고, 바뀐 것이 없으면 보내지 않는다', () => {
  expect(patchOf(ticket, formOf(ticket))).toBeUndefined()
  expect(patchOf(ticket, { ...formOf(ticket), title: '릴리스 노트 ' })).toBeUndefined()
  expect(patchOf(ticket, { ...formOf(ticket), body: '', tag: 'release' })).toEqual({ body: '', tag: 'release' })
})

test('티켓의 키, 맡은 Bot, 맡길 말을 준다. 지워진 Bot은 이름이 없다', () => {
  const lists = { ...EMPTY, tickets: [ticket] }
  const view = ticketView(lists, 't1')
  expect(view?.key).toBe('KRL-40')
  expect(view?.assignee).toBeUndefined()
  expect(view?.prompt).toBe('KRL-40 · 릴리스 노트\n\n무엇이 바뀌었는지 적는다')
  expect(ticketView(lists, 'gone')).toBeUndefined()
})
