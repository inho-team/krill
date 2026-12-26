import { expect, test } from 'vitest'
import { canAskLink, mayLoad, visualTheme } from '../src/state/visual'
import { SKIN_PALETTES } from '../src/ui/tokens'

const PALETTES = SKIN_PALETTES.pitter

test("applies the app's colors to a visual", () => {
  const dark = visualTheme(PALETTES.dark, false)
  expect(dark.colorScheme).toBe('dark')
  expect(dark.tokens['--background']).toBe(PALETTES.dark.canvas)
  const light = visualTheme(PALETTES.light, true)
  expect(light.colorScheme).toBe('light')
  expect(light.tokens['--foreground']).toBe(PALETTES.light.strong)
  // Keeps to the names and lengths the server accepts.
  for (const [name, value] of Object.entries(light.tokens)) {
    expect(name).toMatch(/^--[a-z0-9-]{1,60}$/)
    expect(value.length).toBeLessThanOrEqual(200)
  }
  expect(Object.keys(light.tokens).length).toBeLessThanOrEqual(64)
})

test('asks only about web addresses a visual wants to open, and for one with local images only about reported links', () => {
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

test("a visual's document cannot navigate elsewhere", () => {
  expect(mayLoad({ url: 'about:blank', isTopFrame: true })).toBe(true)
  expect(mayLoad({ url: 'about:srcdoc' })).toBe(true)
  expect(mayLoad({ url: 'https://example.com/moved', isTopFrame: true })).toBe(false)
  // Android does not say whether it is the top frame. If unknown, block it.
  expect(mayLoad({ url: 'https://example.com/moved' })).toBe(false)
  expect(mayLoad({ url: 'https://example.com/embed', isTopFrame: false })).toBe(true)
})
