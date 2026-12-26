import { expect, test } from 'vitest'
import { screenCalls } from './parity-routes.js'
import { compare, ParityTable, readTable } from './parity-table.js'

test('scripts/cli-parity.json lists everything the screen calls', async () => {
  const calls = await screenCalls()
  // If collection breaks, the table could shrink with it. Check one call from each place that mounts routes.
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

test('names missing calls, stale entries and a wrong count', () => {
  expect(compare(['GET /a', 'WS b'], table)).toEqual([])
  expect(compare(['GET /a', 'WS b', 'POST /new'], table)).toEqual(['Not in the table: POST /new'])
  expect(compare(['WS b'], table)).toEqual(['No longer called: GET /a'])
  expect(compare(['GET /a', 'WS b'], { ...table, todo: 0 })).toEqual(['todo says 0 but there are 1'])
})

test('an entry has exactly one kind and a non-empty reason', () => {
  const ok = (entry: unknown) => ParityTable.safeParse({ todo: 0, calls: { x: entry }, manual: {} }).success
  expect(ok({ user: 'an approval' })).toBe(true)
  expect(ok({ user: ' ' })).toBe(false)
  expect(ok({ command: 'a', user: 'an approval' })).toBe(false)
  expect(ok({ todo: 'P1' })).toBe(false)
  expect(ok({})).toBe(false)
})
