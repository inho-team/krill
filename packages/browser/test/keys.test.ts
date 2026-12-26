import { expect, test } from 'vitest'
import { parseKeys } from '../src/keys.js'

test('reads characters, named keys and combinations', () => {
  expect(parseKeys('a')).toMatchObject({ key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, text: 'a', modifiers: 0 })
  expect(parseKeys('Enter')).toMatchObject({ key: 'Enter', windowsVirtualKeyCode: 13, text: '\r' })
  expect(parseKeys('Shift+Tab')).toMatchObject({ key: 'Tab', modifiers: 8 })
  expect(parseKeys('+')).toMatchObject({ key: '+', text: '+' })
  expect(parseKeys('Control++')).toMatchObject({ key: '+', modifiers: 2 })
  expect(parseKeys('Shift+a')).toMatchObject({ key: 'A', text: 'A', modifiers: 8 })
  expect(parseKeys('가')).toMatchObject({ key: '가', text: '가' })
})

test('sends select all as the Mac editing command and does not type a character', () => {
  const k = parseKeys('Meta+A')
  expect(k).toMatchObject({ key: 'a', modifiers: 4, commands: ['selectAll'] })
  expect(k).not.toHaveProperty('text')
})

test.each(['Meta+C', 'Control+v', 'Meta+Shift+V', 'Control+X'])(
  'refuses %s because it touches the clipboard of the user',
  (k) =>
    expect(() => parseKeys(k)).toThrow(
      expect.objectContaining({ code: 'bad_request', message: expect.stringContaining('clipboard') }),
    ),
)
test.each(['Nope', 'Shift+', 'Hyper+A', 'ab'])('unknown key %s', (k) =>
  expect(() => parseKeys(k)).toThrow(expect.objectContaining({ code: 'bad_request' })),
)
