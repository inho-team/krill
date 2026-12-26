import { expect, test } from 'vitest'
import { parseSite, siteOf } from '../src/browser/browser-site.js'

test.each([
  ['example.com', 'example.com'],
  ['https://app.example.co.kr/login?next=/', 'example.co.kr'],
  ['WWW.Example.com', 'example.com'],
  ['me.github.io', 'me.github.io'],
  ['localhost:5173', 'localhost'],
  ['http://127.0.0.1:3000', '127.0.0.1'],
])('the login scope of %s is %s', (text, site) => expect(parseSite(text)).toBe(site))

test.each(['com', 'co.kr', 'github.io', 'file:///etc', 'here there', ''])('%s is not a site', (text) =>
  expect(() => parseSite(text)).toThrow(expect.objectContaining({ code: 'bad_request' })),
)

test('there is no site if it is not a web page', () => {
  expect(siteOf('about:blank')).toBeUndefined()
  expect(siteOf('https://shop.example.com/a')).toBe('example.com')
})
