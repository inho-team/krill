import type { UsageWindow } from '@pitter/protocol'
import { expect, test } from 'vitest'
import { usageSlots } from '../src/settings/UsageBars.js'

const kinds = (...list: UsageWindow['kind'][]) =>
  usageSlots(list.map((kind) => ({ kind, usedPercent: 1 }))).map((w) => w?.kind)

test('주간은 왼쪽, 5시간은 오른쪽에 두고 없으면 비운다', () => {
  expect(kinds('session', 'weekly')).toEqual(['weekly', 'session'])
  expect(kinds('session')).toEqual([undefined, 'session'])
  expect(kinds('weekly')).toEqual(['weekly', undefined])
  expect(kinds('session', 'monthly')).toEqual(['monthly', 'session'])
  expect(kinds('monthly', 'weekly')).toEqual(['weekly', 'monthly'])
  expect(kinds()).toEqual([undefined, undefined])
})
