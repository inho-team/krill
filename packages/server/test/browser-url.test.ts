import { expect, test } from 'vitest'
import { isAllowedRequest, parseAddress } from '../src/browser/browser-url.js'

test.each([
  ['example.com', 'https://example.com/'],
  ['  example.com/a?b=1 ', 'https://example.com/a?b=1'],
  ['http://example.com', 'http://example.com/'],
  ['localhost:5173', 'http://localhost:5173/'],
  ['app.localhost:5173/x', 'http://app.localhost:5173/x'],
  ['127.0.0.1:3000', 'http://127.0.0.1:3000/'],
  ['[::1]:3000', 'http://[::1]:3000/'],
  ['192.168.0.5:8080', 'http://192.168.0.5:8080/'],
  ['example.com:8443', 'https://example.com:8443/'],
  ['about:blank', 'about:blank'],
])('주소 %s를 %s로 연다', (input, url) => {
  expect(parseAddress(input)).toBe(url)
})

test.each([
  '',
  'file:///etc/hosts',
  'javascript:alert(1)',
  'data:text/html,hi',
  'chrome://gpu',
  '하늘 색',
  'hello',
  'about:config',
  '3',
  '1.5',
])('%s는 열지 않는다', (input) => {
  expect(() => parseAddress(input)).toThrow(expect.objectContaining({ code: 'bad_url' }))
})

test('krill 포트는 이름·프로토콜과 상관없이 막고 다른 포트는 연다', () => {
  const ports = [47800, 47801]
  for (const url of [
    'http://127.0.0.1:47800/api/v1/hosts',
    'http://localhost:47801/',
    'http://[::1]:47800/',
    'http://other-name.example:47800/',
    'ws://127.0.0.1:47800/api/v1/ws',
    'file:///etc/hosts',
    'not a url',
  ])
    expect(isAllowedRequest(url, ports), url).toBe(false)
  for (const url of [
    'http://localhost:5173/',
    'https://example.com/',
    'wss://example.com/x',
    'about:blank',
    'blob:https://example.com/1',
    'data:image/png;base64,AA',
  ])
    expect(isAllowedRequest(url, ports), url).toBe(true)
})
