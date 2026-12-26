import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import {
  buildVisualDocument,
  createHeightGovernor,
  newVisualChannel,
  readVisualMessage,
  visualThemeMessage,
} from '../src/visual-frame.js'

const theme = { colorScheme: 'dark' as const, tokens: { '--background': '#0e0f12', '--foreground': '#e6e8ec' } }
const doc = (isolated: boolean) =>
  buildVisualDocument({ html: '<p>visual</p>', channel: 'c'.repeat(32), theme, isolated })
const csp = (html: string) => /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)![1]!

test('the browser bundle uses no node modules or external packages', () => {
  const js = readFileSync(new URL('../out/visual-frame.mjs', import.meta.url), 'utf8')
  expect(js).not.toMatch(/\bimport\b[^;\n]*from\s*["']/)
  expect(js).not.toContain('node:')
})

test('an ordinary visual gets only the six allowed addresses, and all network requests are blocked', () => {
  const p = csp(doc(false))
  expect([...new Set(p.match(/https:\/\/[^\s;]+/g))].sort()).toEqual([
    'https://cdn.jsdelivr.net',
    'https://cdnjs.cloudflare.com',
    'https://esm.sh',
    'https://fonts.googleapis.com',
    'https://fonts.gstatic.com',
    'https://unpkg.com',
  ])
  for (const rule of ["default-src 'none'", "connect-src 'none'", "frame-src 'none'", "form-action 'none'"])
    expect(p).toContain(rule)
})

test("a visual with images blocks external addresses and the visual's scripts", () => {
  const p = csp(doc(true))
  expect(p).not.toContain('https://')
  expect(p).toMatch(/script-src 'nonce-[a-f0-9]{32}';/)
})

test("the blocking rules come before the visual's HTML", () => {
  const html = doc(false)
  expect(html.indexOf('Content-Security-Policy')).toBeLessThan(html.indexOf('<p>visual</p>'))
  expect(html.indexOf('<p>visual</p>')).toBeGreaterThan(0)
})

test('accepts only height and links, and only when the channel matches', () => {
  const channel = newVisualChannel()
  // Uses the message names that the bundled document actually sends.
  const send = (type: string, rest: object, c = channel) => readVisualMessage({ type, channel: c, ...rest }, channel)
  expect(send('orca-visual-size', { height: 320 })).toEqual({ kind: 'size', height: 320 })
  expect(send('orca-visual-open-link', { url: 'https://a.test/' })).toEqual({
    kind: 'open-link',
    url: 'https://a.test/',
  })
  expect(send('orca-visual-size', { height: 320 }, newVisualChannel())).toBeNull()
  expect(send('orca-visual-open-link', { url: 'javascript:alert(1)' })).toBeNull()
  expect(send('orca-visual-reader-scroll', { input: 'touch' })).toBeNull()
  expect(readVisualMessage('x', channel)).toBeNull()
})

test('theme message and height limit', () => {
  expect(visualThemeMessage(theme, 'c1')).toMatchObject({
    channel: 'c1',
    colorScheme: 'dark',
    css: expect.stringContaining('--background:#0e0f12'),
  })
  const g = createHeightGovernor()
  expect(g.decide(9000, 0)).toEqual({ kind: 'apply', height: 4000 })
  expect(g.decide(10, 1)).toEqual({ kind: 'apply', height: 80 })
})
