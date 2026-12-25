import { expect, test } from 'vitest'
import { CliBrowserCreate, CliTerminalSend, CliTicketCreate, CliTicketUpdate, parseTicketKey } from '../src/index.js'

test('티켓 키는 PIT-n과 옛 KRL-n만 받고 대소문자를 가리지 않는다', () => {
  expect(parseTicketKey('PIT-12')).toBe(12)
  expect(parseTicketKey('pit-1')).toBe(1)
  expect(parseTicketKey('KRL-12')).toBe(12)
  for (const bad of ['PIT-0', 'PIT-01', '12', 'PIT-', 'ENG-1', 'PIT-1x', 'PIT-99999999999999999999'])
    expect(parseTicketKey(bad), bad).toBeUndefined()
})

test('브라우저 공간은 옛 티켓 키를 새 키로 고쳐 받는다', () => {
  expect(CliBrowserCreate.parse({ name: 'a', ticket: 'KRL-3' }).ticket).toBe('PIT-3')
  expect(CliBrowserCreate.parse({ name: 'a', ticket: 'PIT-3' }).ticket).toBe('PIT-3')
  expect(CliBrowserCreate.safeParse({ name: 'a', ticket: 'ENG-3' }).success).toBe(false)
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

test('터미널 입력은 글과 Enter, 또는 Ctrl+C 하나다', () => {
  const ok = (v: unknown) => CliTerminalSend.safeParse(v).success
  expect(ok({ text: 'ls', enter: true, interrupt: false })).toBe(true)
  expect(ok({ text: ' ', enter: false, interrupt: false })).toBe(true)
  expect(ok({ enter: true, interrupt: false })).toBe(true)
  expect(ok({ enter: false, interrupt: true })).toBe(true)
  for (const bad of [
    { enter: false, interrupt: false },
    { enter: true, interrupt: true },
    { text: 'ls', enter: false, interrupt: true },
    { text: '', enter: true, interrupt: false },
    { text: 'a\nb', enter: true, interrupt: false },
    { text: '\u001b[A', enter: false, interrupt: false },
  ])
    expect(ok(bad), JSON.stringify(bad)).toBe(false)
})
