import { expect, test } from 'vitest'
import { completeAddress, readTyped } from '../src/index.js'

test('typed text is either an address or a search', () => {
  expect(readTyped('a.example/x', 'google')).toEqual({ url: 'https://a.example/x', search: false })
  expect(readTyped('localhost:5173', 'google')).toEqual({ url: 'http://localhost:5173/', search: false })
  expect(readTyped('하늘 색', 'bing')).toEqual({
    url: `https://www.bing.com/search?q=${encodeURIComponent('하늘 색')}`,
    search: true,
  })
  for (const s of ['', 'file:///etc', 'ftp://a.example']) expect(readTyped(s, 'google')).toBeUndefined()
})

test('completes the rest with a visited address', () => {
  const text = (typed: string, visited: string) => completeAddress(typed, visited)?.text
  // While the host is being typed, only the host is completed.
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
  // Does not complete to something that leads elsewhere when the visible text is opened.
  expect(text('ex', 'http://example.com/')).toBeUndefined()
  expect(text('int', 'http://intranet/')).toBeUndefined()
  expect(text('loc', 'https://localhost:3000/')).toBeUndefined()
  // Paths are case-sensitive.
  expect(text('github.com/A', 'https://github.com/a/b')).toBeUndefined()
  for (const typed of ['', 'gi t', 'github.com']) expect(text(typed, 'https://github.com/a')).toBeUndefined()
})
