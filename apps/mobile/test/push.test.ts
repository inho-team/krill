import { expect, test } from 'vitest'
import { placeOfPush } from '../src/state/push'

test('opens the screen a notification points to', () => {
  expect(placeOfPush({ kind: 'needsYou', hostId: 'h:1', sessionId: 'a/b' })).toBe('/session/h%3A1/a%2Fb')
  expect(placeOfPush({ kind: 'needsYou', space: 'sp_a', hostId: 'h', sessionId: 's' })).toBe('/browser/sp_a')
  expect(placeOfPush({ kind: 'inbox', run: 'r1' })).toBe('/run/r1')
  expect(placeOfPush({ kind: 'test' })).toBe('/settings')
})

test('opens the activity tab for an unknown notification', () => {
  for (const data of [undefined, null, 'x', {}, { hostId: 'h' }, { run: 3 }])
    expect(placeOfPush(data)).toBe('/activity')
})
