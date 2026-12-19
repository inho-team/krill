import { expect, test } from 'vitest'
import { parseKeys } from '../src/keys.js'

test('글자, 이름 있는 키, 조합을 읽는다', () => {
  expect(parseKeys('a')).toMatchObject({ key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, text: 'a', modifiers: 0 })
  expect(parseKeys('Enter')).toMatchObject({ key: 'Enter', windowsVirtualKeyCode: 13, text: '\r' })
  expect(parseKeys('Shift+Tab')).toMatchObject({ key: 'Tab', modifiers: 8 })
  expect(parseKeys('+')).toMatchObject({ key: '+', text: '+' })
  expect(parseKeys('Control++')).toMatchObject({ key: '+', modifiers: 2 })
  expect(parseKeys('Shift+a')).toMatchObject({ key: 'A', text: 'A', modifiers: 8 })
  expect(parseKeys('가')).toMatchObject({ key: '가', text: '가' })
})

test('전체 선택은 맥의 편집 명령으로 보내고 글자를 넣지 않는다', () => {
  const k = parseKeys('Meta+A')
  expect(k).toMatchObject({ key: 'a', modifiers: 4, commands: ['selectAll'] })
  expect(k).not.toHaveProperty('text')
})

test.each(['Meta+C', 'Control+v', 'Meta+Shift+V', 'Control+X'])('%s는 사용자의 클립보드를 건드려 거절한다', (k) =>
  expect(() => parseKeys(k)).toThrow(
    expect.objectContaining({ code: 'bad_request', message: expect.stringContaining('클립보드') }),
  ),
)
test.each(['Nope', 'Shift+', 'Hyper+A', 'ab'])('모르는 키 %s', (k) =>
  expect(() => parseKeys(k)).toThrow(expect.objectContaining({ code: 'bad_request' })),
)
