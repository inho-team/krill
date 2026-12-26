import { expect, test } from 'vitest'
import { plainText } from '../src/state/markdown'

test('drops Markdown marks and keeps the words', () => {
  expect(plainText('**done**: see `a_b.ts` and [the log](https://example.com)')).toBe('done: see a_b.ts and the log')
  // A Hangul particle directly after the closing mark still closes it.
  expect(plainText('**확인**했어요')).toBe('확인했어요')
})

test('puts each block on its own line', () => {
  expect(plainText('# Title\n\n- one\n- two\n\n```ts\nconst a = 1\n```')).toBe('Title\none\ntwo\nconst a = 1')
})

test('keeps plain text and text that is only marks', () => {
  expect(plainText('5 * 3 < 20')).toBe('5 * 3 < 20')
  expect(plainText('---')).toBe('---')
  expect(plainText('')).toBe('')
})
