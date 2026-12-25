import { test, expect } from 'vitest'
import { mentionTrigger, completeMention, mentionOptions } from '../src/agent/mentions.js'

test('한글 뒤에 공백을 넣고 경로를 인용하면서 뒤 문장을 보존한다', () => {
  const text = '참고@abc 확인'
  expect(completeMention(text, mentionTrigger(text, 6)!, 'a b/c.md')).toEqual({
    text: '참고 @"a b/c.md" 확인',
    caret: 15,
  })
  expect(mentionTrigger('me@example.com', 14)).toBeUndefined()
  expect(mentionTrigger('참고 @a@b', 7)?.query).toBe('a@b')
})
test('워크트리 안의 파일과 상위 폴더만 중복 없이 최대 20개 표시한다', () => {
  const paths = ['../foo', '/foo', 'C:/foo', 'foo/.git/config', 'foo/bar', 'foo/baz']
  expect(mentionOptions(paths, 'foo').map((x) => x.description)).toEqual(['foo/bar', 'foo/', 'foo/baz'])
  expect(
    mentionOptions(
      Array.from({ length: 25 }, (_, i) => String(i)),
      '',
    ),
  ).toHaveLength(20)
})
