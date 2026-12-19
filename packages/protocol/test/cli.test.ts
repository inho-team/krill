import { expect, test } from 'vitest'
import { CliTicketCreate, CliTicketUpdate, parseTicketKey } from '../src/index.js'

test('티켓 키는 KRL-n만 받고 대소문자를 가리지 않는다', () => {
  expect(parseTicketKey('KRL-12')).toBe(12)
  expect(parseTicketKey('krl-1')).toBe(1)
  for (const bad of ['KRL-0', 'KRL-01', '12', 'KRL-', 'ENG-1', 'KRL-1x', 'KRL-99999999999999999999'])
    expect(parseTicketKey(bad), bad).toBeUndefined()
})

test('명령은 제목·본문으로 만들고 상태·링크만 고친다', () => {
  expect(CliTicketCreate.safeParse({ title: 'a', body: 'b' }).success).toBe(true)
  expect(CliTicketCreate.safeParse({ title: ' ' }).success).toBe(false)
  expect(CliTicketCreate.safeParse({ title: 'a', body: 'x'.repeat(8001) }).success).toBe(false)
  expect(CliTicketCreate.safeParse({ title: 'a', status: 'done' }).success).toBe(false)
  expect(CliTicketUpdate.safeParse({ status: 'review' }).success).toBe(true)
  expect(CliTicketUpdate.safeParse({ link: '' }).success).toBe(true)
  expect(CliTicketUpdate.safeParse({}).success).toBe(false)
  expect(CliTicketUpdate.safeParse({ status: 'review', title: 'x' }).success).toBe(false)
})
