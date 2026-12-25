import { expect, test } from 'vitest'
import { parseSite, siteOf } from '../src/browser/browser-site.js'

test.each([
  ['example.com', 'example.com'],
  ['https://app.example.co.kr/login?next=/', 'example.co.kr'],
  ['WWW.Example.com', 'example.com'],
  ['me.github.io', 'me.github.io'],
  ['localhost:5173', 'localhost'],
  ['http://127.0.0.1:3000', '127.0.0.1'],
])('%s의 로그인 범위는 %s', (text, site) => expect(parseSite(text)).toBe(site))

test.each(['com', 'co.kr', 'github.io', 'file:///etc', '여기 저기', ''])('%s는 사이트가 아니다', (text) =>
  expect(() => parseSite(text)).toThrow(expect.objectContaining({ code: 'bad_request' })),
)

test('웹 페이지가 아니면 사이트가 없다', () => {
  expect(siteOf('about:blank')).toBeUndefined()
  expect(siteOf('https://shop.example.com/a')).toBe('example.com')
})
