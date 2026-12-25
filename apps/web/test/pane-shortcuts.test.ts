import { test, expect } from 'vitest'
import { paneShortcut } from '../src/terminal/pane-shortcuts.js'

test('분할 방향은 운영체제와 물리 키에 따르고 조합 중인 입력은 그대로 둔다', () => {
  const key = (init: KeyboardEventInit) => new KeyboardEvent('keydown', { code: 'KeyD', key: 'ㅇ', ...init })
  expect(paneShortcut(key({ metaKey: true }), true)).toBe('right')
  expect(paneShortcut(key({ metaKey: true, shiftKey: true }), true)).toBe('down')
  expect(paneShortcut(key({ ctrlKey: true, shiftKey: true }), false)).toBe('right')
  expect(paneShortcut(key({ altKey: true, shiftKey: true }), false)).toBe('down')
  for (const mac of [true, false]) {
    for (const event of [
      key({ ctrlKey: true }),
      key({ ctrlKey: true, altKey: true, shiftKey: true }),
      key({ metaKey: mac, ctrlKey: !mac, shiftKey: true, isComposing: true }),
      key({ metaKey: mac, ctrlKey: !mac, shiftKey: true, keyCode: 229 }),
    ]) {
      expect(paneShortcut(event, mac)).toBeUndefined()
    }
    const mod = { metaKey: mac, ctrlKey: !mac }
    expect(paneShortcut(key({ ...mod, code: 'BracketLeft' }), mac)).toBe('previous')
    expect(paneShortcut(key({ ...mod, code: 'BracketRight' }), mac)).toBe('next')
    expect(paneShortcut(key({ ...mod, code: 'Enter', shiftKey: true }), mac)).toBe('zoom')
    expect(paneShortcut(key({ ...mod, code: 'KeyJ', shiftKey: true }), mac)).toBe('chat')
    expect(paneShortcut(key({ ...mod, code: 'F11', shiftKey: true }), mac)).toBe(mac ? undefined : 'chat')
  }
})
