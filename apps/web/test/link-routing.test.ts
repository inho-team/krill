import { test, expect } from 'vitest'
import { DEFAULT_PREFERENCES as defaults } from '@pitter/protocol'
import { resolveLink, safeWebAddress } from '../src/browser/link-routing.js'

test('웹 주소만 허용하고 자격 증명과 제어 문자가 있는 링크를 거부한다', () => {
  for (const url of [
    'file:///a',
    'javascript:alert(1)',
    'https://u:p@example.com',
    'https://a\nb',
    'https://',
    'https://a\\b',
  ])
    expect(safeWebAddress(url)).toBeUndefined()
  expect(safeWebAddress('HTTPS://EXAMPLE.COM')).toBe('https://example.com/')
})
test('클릭을 꺼도 보조 키로 직접 열 수 있고 Shift 전환은 선택한 경우에만 적용한다', () => {
  const e = { button: 0, ctrlKey: false, shiftKey: false, metaKey: false }
  const s = { ...defaults, terminalLinkClickBehavior: 'none' as const }
  expect(resolveLink(e, 'markdown', s)).toBe('none')
  expect(resolveLink({ ...e, ctrlKey: true }, 'terminal', s)).toBe('system')
  expect(resolveLink({ ...e, button: 2 }, 'terminal', s)).toBe('none')
  expect(resolveLink({ ...e, shiftKey: true }, 'terminal', { ...s, openLinksInApp: true })).toBe('system')
  expect(resolveLink({ ...e, shiftKey: true }, 'terminal', { ...s, openLinksInAppModifierInverts: true })).toBe('app')
  expect(resolveLink({ ...e, button: 1 }, 'terminal', { ...s, terminalUrlMiddleClickBehavior: 'actions' })).toBe(
    'actions',
  )
})
