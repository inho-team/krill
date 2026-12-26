import { test, expect } from 'vitest'
import { DEFAULT_PREFERENCES as defaults } from '@pitter/protocol'
import { resolveLink, safeWebAddress } from '../src/browser/link-routing.js'

test('allows only web addresses and refuses links with credentials or control characters', () => {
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
test('with clicks turned off, a modifier key still opens links, and the Shift swap applies only when chosen', () => {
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
