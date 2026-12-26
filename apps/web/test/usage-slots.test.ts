import type { UsageWindow } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { usageSlots } from '../src/settings/UsageBars.js'

const kinds = (...list: UsageWindow['kind'][]) =>
  usageSlots(list.map((kind) => ({ kind, usedPercent: 1 }))).map((w) => w?.kind)

test('puts weekly on the left and 5-hour on the right, leaving missing ones empty', () => {
  expect(kinds('session', 'weekly')).toEqual(['weekly', 'session'])
  expect(kinds('session')).toEqual([undefined, 'session'])
  expect(kinds('weekly')).toEqual(['weekly', undefined])
  expect(kinds('session', 'monthly')).toEqual(['monthly', 'session'])
  expect(kinds('monthly', 'weekly')).toEqual(['weekly', 'monthly'])
  expect(kinds()).toEqual([undefined, undefined])
})
