import { expect, test } from 'vitest'
import { terminalKey } from '../src/terminal/terminal-keys.js'

const mac = { mac: true, host: 'posix', kitty: false, modifyOtherKeys: false, alternate: false } as const
const ctrl = {
  key: 'Enter',
  code: 'Enter',
  ctrlKey: true,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  isComposing: false,
  keyCode: 13,
}

test('Ctrl combinations on a Korean layout use the physical key, without intercepting composing text or Ctrl+C', () => {
  const key = { ...ctrl, key: 'ㅁ', code: 'KeyA' }
  expect(terminalKey(key, mac)).toBe('\x01')
  expect(terminalKey({ ...key, key: 'ㅊ', code: 'KeyC' }, mac)).toBeNull()
  expect(terminalKey({ ...key, key: 'z' }, mac)).toBeNull()
  expect(terminalKey({ ...key, shiftKey: true }, mac)).toBeNull()
  expect(terminalKey({ ...key, keyCode: 229 }, mac)).toBeNull()
  expect(terminalKey({ ...key, isComposing: true }, mac)).toBeNull()
  expect(terminalKey({ ...ctrl, ctrlKey: false, shiftKey: true, isComposing: true }, mac)).toBeNull()
})

test('a shell on a Windows device distinguishes Ctrl+Enter and word movement even when viewed on a Mac', () => {
  const win = { ...mac, host: 'windows' } as const
  expect(terminalKey(ctrl, win)).toBe('\r')
  expect(terminalKey(ctrl, { ...win, kitty: true })).toBe('\x1b[13;5u')
  const back = { ...ctrl, key: 'Backspace' }
  expect(terminalKey(back, { ...mac, host: 'cmd' })).toBe('\x08')
  expect(terminalKey(back, win)).toBe('\x17')
  const left = { ...ctrl, key: 'ArrowLeft', code: 'ArrowLeft' }
  expect(terminalKey(left, { ...mac, mac: false })).toBe('\x1bb')
  expect(terminalKey(left, { ...win, mac: false })).toBeNull()
  expect(terminalKey({ ...left, ctrlKey: false, altKey: true }, win)).toBeNull()
})

test('the alternate screen and Option+Delete on the numeric keypad go to the program', () => {
  const del = { ...ctrl, key: 'Delete', code: 'Delete', ctrlKey: false, altKey: true }
  expect(terminalKey(del, mac)).toBe('\x1bd')
  expect(terminalKey(del, { ...mac, alternate: true })).toBeNull()
  expect(terminalKey({ ...del, code: 'NumpadDecimal' }, mac)).toBeNull()
  expect(terminalKey(del, { ...mac, kitty: true })).toBeNull()
})

test('Command with an arrow key on a Mac moves to the line or scroll boundary', () => {
  const cmd = { ...ctrl, ctrlKey: false, metaKey: true }
  expect(terminalKey({ ...cmd, key: 'ArrowLeft' }, { ...mac, kitty: true })).toBe('\x1b[H')
  expect(terminalKey({ ...cmd, key: 'ArrowRight' }, { ...mac, kitty: true })).toBe('\x1b[F')
  expect(terminalKey({ ...cmd, key: 'ArrowUp' }, mac)).toBe('top')
  expect(terminalKey({ ...cmd, key: 'ArrowDown' }, mac)).toBe('bottom')
})
