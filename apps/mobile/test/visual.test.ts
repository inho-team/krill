import { expect, test } from 'vitest'
import { canAskLink, mayLoad, visualTheme } from '../src/state/visual'
import { SKIN_PALETTES } from '../src/ui/tokens'

const PALETTES = SKIN_PALETTES.pitter

test('그림에 앱의 색을 입힌다', () => {
  const dark = visualTheme(PALETTES.dark, false)
  expect(dark.colorScheme).toBe('dark')
  expect(dark.tokens['--background']).toBe(PALETTES.dark.canvas)
  const light = visualTheme(PALETTES.light, true)
  expect(light.colorScheme).toBe('light')
  expect(light.tokens['--foreground']).toBe(PALETTES.light.strong)
  // 서버가 받는 이름과 길이를 지킨다.
  for (const [name, value] of Object.entries(light.tokens)) {
    expect(name).toMatch(/^--[a-z0-9-]{1,60}$/)
    expect(value.length).toBeLessThanOrEqual(200)
  }
  expect(Object.keys(light.tokens).length).toBeLessThanOrEqual(64)
})

test('그림이 열어 달라는 주소는 웹 주소만, 로컬 그림이 든 그림은 알려 준 링크만 묻는다', () => {
  const open = { isolated: false, links: [] }
  expect(canAskLink(open, 'https://example.com/a')).toBe(true)
  expect(canAskLink(open, 'http://example.com')).toBe(true)
  for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'pitter://pair?x', 'https://a b', ''])
    expect(canAskLink(open, bad)).toBe(false)
  expect(canAskLink(open, `https://example.com/${'a'.repeat(2000)}`)).toBe(false)
  const closed = { isolated: true, links: ['https://example.com/ok'] }
  expect(canAskLink(closed, 'https://example.com/ok')).toBe(true)
  expect(canAskLink(closed, 'https://example.com/other')).toBe(false)
})

test('그림 문서는 다른 곳으로 옮겨 가지 못한다', () => {
  expect(mayLoad({ url: 'about:blank', isTopFrame: true })).toBe(true)
  expect(mayLoad({ url: 'about:srcdoc' })).toBe(true)
  expect(mayLoad({ url: 'https://example.com/moved', isTopFrame: true })).toBe(false)
  // Android는 맨 위 틀인지 알려 주지 않는다. 모르면 막는다.
  expect(mayLoad({ url: 'https://example.com/moved' })).toBe(false)
  expect(mayLoad({ url: 'https://example.com/embed', isTopFrame: false })).toBe(true)
})
