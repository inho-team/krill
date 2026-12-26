import { expect, test } from 'vitest'
import { route } from '../src/pwa/route.js'

const o = 'https://mac.tail1.ts.net:47843'
const r = (path: string, navigate = false) => route(new URL(path, o), o, navigate)

test('api requests are never handled by the service worker', () => {
  expect(r('/api/v1/whoami')).toBe('bypass')
  // /api is not intercepted even if it looks like a navigation.
  expect(r('/api/v1/whoami', true)).toBe('bypass')
})

test('navigations use the network-first shell', () => {
  expect(r('/', true)).toBe('shell')
  expect(r('/pair?code=ABCDEFGH', true)).toBe('shell')
})

test('hashed assets and fonts are cache-first', () => {
  expect(r('/assets/index-abc.js')).toBe('cache')
  expect(r('/assets/noto-sans-kr-12.woff2')).toBe('cache')
})

test('sw.js, manifest and other origins bypass', () => {
  expect(r('/sw.js')).toBe('bypass')
  expect(r('/manifest.webmanifest')).toBe('bypass')
  expect(route(new URL('https://cdn.example/x.js'), o, false)).toBe('bypass')
})
