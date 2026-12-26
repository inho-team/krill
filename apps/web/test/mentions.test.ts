import { test, expect } from 'vitest'
import { mentionTrigger, completeMention, mentionOptions } from '../src/agent/mentions.js'

test('inserts a space after Hangul, quotes the path and preserves the text that follows', () => {
  const text = '참고@abc 확인'
  expect(completeMention(text, mentionTrigger(text, 6)!, 'a b/c.md')).toEqual({
    text: '참고 @"a b/c.md" 확인',
    caret: 15,
  })
  expect(mentionTrigger('me@example.com', 14)).toBeUndefined()
  expect(mentionTrigger('참고 @a@b', 7)?.query).toBe('a@b')
})
test('shows only files and parent folders in the worktree, without duplicates, up to 20', () => {
  const paths = ['../foo', '/foo', 'C:/foo', 'foo/.git/config', 'foo/bar', 'foo/baz']
  expect(mentionOptions(paths, 'foo').map((x) => x.description)).toEqual(['foo/bar', 'foo/', 'foo/baz'])
  expect(
    mentionOptions(
      Array.from({ length: 25 }, (_, i) => String(i)),
      '',
    ),
  ).toHaveLength(20)
})
