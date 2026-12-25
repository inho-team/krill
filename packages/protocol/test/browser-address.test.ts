import { expect, test } from 'vitest'
import { completeAddress, readTyped } from '../src/index.js'

test('적은 글은 주소이거나 검색이다', () => {
  expect(readTyped('a.example/x', 'google')).toEqual({ url: 'https://a.example/x', search: false })
  expect(readTyped('localhost:5173', 'google')).toEqual({ url: 'http://localhost:5173/', search: false })
  expect(readTyped('하늘 색', 'bing')).toEqual({
    url: `https://www.bing.com/search?q=${encodeURIComponent('하늘 색')}`,
    search: true,
  })
  for (const s of ['', 'file:///etc', 'ftp://a.example']) expect(readTyped(s, 'google')).toBeUndefined()
})

test('방문한 주소로 나머지를 채운다', () => {
  const text = (typed: string, visited: string) => completeAddress(typed, visited)?.text
  // 호스트를 적는 동안에는 호스트까지만 채운다.
  expect(completeAddress('git', 'https://github.com/a/b')).toEqual({ text: 'github.com', url: 'https://github.com/' })
  expect(text('GIT', 'https://github.com/a')).toBe('GIThub.com')
  expect(text('www.ex', 'https://www.example.com/')).toBe('www.example.com')
  expect(text('ex', 'https://www.example.com/')).toBe('example.com')
  expect(text('https://git', 'https://github.com/a')).toBe('https://github.com')
  expect(text('loc', 'http://localhost:3000/x')).toBe('localhost:3000')
  expect(completeAddress('github.com/a', 'https://github.com/a/b?c#d')).toEqual({
    text: 'github.com/a/b?c#d',
    url: 'https://github.com/a/b?c#d',
  })
  // 보이는 글을 열면 다른 곳으로 가는 것은 채우지 않는다.
  expect(text('ex', 'http://example.com/')).toBeUndefined()
  expect(text('int', 'http://intranet/')).toBeUndefined()
  expect(text('loc', 'https://localhost:3000/')).toBeUndefined()
  // 경로는 대소문자를 가린다.
  expect(text('github.com/A', 'https://github.com/a/b')).toBeUndefined()
  for (const typed of ['', 'gi t', 'github.com']) expect(text(typed, 'https://github.com/a')).toBeUndefined()
})
