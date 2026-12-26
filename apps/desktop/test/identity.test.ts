import { expect, test } from 'vitest'
import { baseAgent, headersFor, pageAgent, withoutApp } from '../src/browser-identity.js'

const ENGINE = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko)'
const raw = `${ENGINE} My Pitter/0.3.1 Chrome/140.0.0.0 Electron/45.0.0 Safari/537.36`
const ua = `${ENGINE} Chrome/140.0.0.0 Electron/45.0.0 Safari/537.36`
const clean = `${ENGINE} Chrome/140.0.0.0 Safari/537.36`
const head = (value: string) => ({ 'User-Agent': value, 'sec-ch-ua': '"Chromium"', Accept: '*/*' })

test('always drops the app name and keeps the Electron mark as chosen', () => {
  expect(withoutApp(raw)).toBe(ua)
  expect(withoutApp('other format')).toBe('other format')
  expect(baseAgent(ua, 'native')).toBe(ua)
  expect(baseAgent(ua, 'clean')).toBe(clean)
})

test('tells Google login it is Electron under any setting', () => {
  const url = 'https://accounts.google.com/v3/signin'
  expect(headersFor(url, true, head(clean), ua)).toEqual(head(ua))
  // Hints that come with emulated mobile are wrong, so they are removed.
  expect(headersFor(url, true, head('iPhone'), ua)).toEqual({ 'User-Agent': ua, Accept: '*/*' })
  expect(pageAgent({ url, mobile: true, mode: 'native', ua })).toBeUndefined()
  expect(pageAgent({ url, mobile: true, mode: 'clean', ua })?.userAgent).toBe(ua)
  expect(headersFor('https://google.com/', true, head(clean), ua)).toEqual(head(clean))
})

test('drops the mark only for sites that block Electron, not for similar names', () => {
  const sent = (url: string, main = true) => headersFor(url, main, head(ua), ua)['User-Agent']
  expect(sent('https://secure.chase.com/', false)).toBe(clean)
  expect(sent('https://teams.microsoft.com/v2')).toBe(clean)
  expect(sent('https://www.coupang.com/')).toBe(clean)
  // An ad frame embedded in another site.
  expect(sent('https://ads.coupang.com/', false)).toBe(ua)
  expect(sent('https://notchase.com/')).toBe(ua)
  const page = (url: string, mode: 'native' | 'clean' = 'native') =>
    pageAgent({ url, mobile: false, mode, ua })?.userAgent
  expect(page('https://www.coupang.com/')).toBe(clean)
  expect(page('https://www.coupang.com/', 'clean')).toBeUndefined()
  // Teams looks only at the request.
  expect(page('https://teams.microsoft.com/')).toBeUndefined()
  expect(page('https://a.example/')).toBeUndefined()
})

test('reports a mobile screen as a mobile browser with a matching version', () => {
  const m = pageAgent({ url: 'https://a.example/', mobile: true, mode: 'native', ua })!
  expect(m.userAgent).toMatch(/iPhone.*CriOS\/140\./)
  expect(m.userAgentMetadata).toMatchObject({ platform: 'iOS', mobile: true, fullVersion: '140.0.0.0' })
})
