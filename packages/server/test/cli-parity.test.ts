import { expect, test } from 'vitest'
import { screenCalls } from './parity-routes.js'
import { compare, ParityTable, readTable } from './parity-table.js'

test('화면이 부르는 것은 모두 scripts/cli-parity.json에 있다', async () => {
  const calls = await screenCalls()
  // 모으는 방법이 깨져 목록이 줄면 표도 함께 줄이기 쉽다. 만드는 곳이 서로 다른 것을 하나씩 본다.
  expect(calls).toEqual(
    expect.arrayContaining([
      'GET /api/v1/browser/history',
      'GET /api/v1/scenes',
      'POST /api/v1/hosts',
      'POST /api/v1/knowledge/ask',
      'POST /api/v1/push/app',
      'POST /api/v1/unlock/pin',
      'PUT /api/v1/awake',
      'WS agent.approve',
      'WS terminal.input',
    ]),
  )
  expect(compare(calls, readTable())).toEqual([])
})

const table: ParityTable = { todo: 1, calls: { 'GET /a': { command: 'a list' }, 'WS b': { todo: 'P2' } }, manual: {} }

test('표에 없는 것, 없어진 것, 틀린 개수를 이름과 함께 알린다', () => {
  expect(compare(['GET /a', 'WS b'], table)).toEqual([])
  expect(compare(['GET /a', 'WS b', 'POST /new'], table)).toEqual(['대응표에 없다: POST /new'])
  expect(compare(['WS b'], table)).toEqual(['화면이 더는 부르지 않는다: GET /a'])
  expect(compare(['GET /a', 'WS b'], { ...table, todo: 0 })).toEqual(['맨 위의 todo는 0인데 실제로는 1개다'])
})

test('한 항목에는 하나만 적고 이유를 비우지 않는다', () => {
  const ok = (entry: unknown) => ParityTable.safeParse({ todo: 0, calls: { x: entry }, manual: {} }).success
  expect(ok({ user: '승인이다' })).toBe(true)
  expect(ok({ user: ' ' })).toBe(false)
  expect(ok({ command: 'a', user: '승인이다' })).toBe(false)
  expect(ok({ todo: 'P1' })).toBe(false)
  expect(ok({})).toBe(false)
})
