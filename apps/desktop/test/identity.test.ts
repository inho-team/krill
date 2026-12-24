import { expect, test } from 'vitest'
import { baseAgent, headersFor, pageAgent, withoutApp } from '../src/browser-identity.js'

const ENGINE = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko)'
const raw = `${ENGINE} My Pitter/0.3.1 Chrome/140.0.0.0 Electron/45.0.0 Safari/537.36`
const ua = `${ENGINE} Chrome/140.0.0.0 Electron/45.0.0 Safari/537.36`
const clean = `${ENGINE} Chrome/140.0.0.0 Safari/537.36`
const head = (value: string) => ({ 'User-Agent': value, 'sec-ch-ua': '"Chromium"', Accept: '*/*' })

test('앱 이름은 늘 빼고, Electron 표시는 고른 대로 둔다', () => {
  expect(withoutApp(raw)).toBe(ua)
  expect(withoutApp('다른 형식')).toBe('다른 형식')
  expect(baseAgent(ua, 'native')).toBe(ua)
  expect(baseAgent(ua, 'clean')).toBe(clean)
})

test('Google 로그인에는 어느 설정이든 Electron이라고 알린다', () => {
  const url = 'https://accounts.google.com/v3/signin'
  expect(headersFor(url, true, head(clean), ua)).toEqual(head(ua))
  // 흉내 낸 모바일에 딸린 힌트는 틀리므로 뺀다.
  expect(headersFor(url, true, head('iPhone'), ua)).toEqual({ 'User-Agent': ua, Accept: '*/*' })
  expect(pageAgent({ url, mobile: true, mode: 'native', ua })).toBeUndefined()
  expect(pageAgent({ url, mobile: true, mode: 'clean', ua })?.userAgent).toBe(ua)
  expect(headersFor('https://google.com/', true, head(clean), ua)).toEqual(head(clean))
})

test('Electron을 막는 사이트에만 표시를 빼고, 이름이 비슷한 곳은 건드리지 않는다', () => {
  const sent = (url: string, main = true) => headersFor(url, main, head(ua), ua)['User-Agent']
  expect(sent('https://secure.chase.com/', false)).toBe(clean)
  expect(sent('https://teams.microsoft.com/v2')).toBe(clean)
  expect(sent('https://www.coupang.com/')).toBe(clean)
  // 다른 사이트에 든 광고 창.
  expect(sent('https://ads.coupang.com/', false)).toBe(ua)
  expect(sent('https://notchase.com/')).toBe(ua)
  const page = (url: string, mode: 'native' | 'clean' = 'native') =>
    pageAgent({ url, mobile: false, mode, ua })?.userAgent
  expect(page('https://www.coupang.com/')).toBe(clean)
  expect(page('https://www.coupang.com/', 'clean')).toBeUndefined()
  // Teams는 요청만 본다.
  expect(page('https://teams.microsoft.com/')).toBeUndefined()
  expect(page('https://a.example/')).toBeUndefined()
})

test('모바일 화면은 버전이 맞는 모바일 브라우저로 알린다', () => {
  const m = pageAgent({ url: 'https://a.example/', mobile: true, mode: 'native', ua })!
  expect(m.userAgent).toMatch(/iPhone.*CriOS\/140\./)
  expect(m.userAgentMetadata).toMatchObject({ platform: 'iOS', mobile: true, fullVersion: '140.0.0.0' })
})
