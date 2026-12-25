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

test('한글 자판으로 누른 Ctrl 조합은 물리 키를 사용하되 조합 중인 글과 Ctrl+C는 가로채지 않는다', () => {
  const key = { ...ctrl, key: 'ㅁ', code: 'KeyA' }
  expect(terminalKey(key, mac)).toBe('\x01')
  expect(terminalKey({ ...key, key: 'ㅊ', code: 'KeyC' }, mac)).toBeNull()
  expect(terminalKey({ ...key, key: 'z' }, mac)).toBeNull()
  expect(terminalKey({ ...key, shiftKey: true }, mac)).toBeNull()
  expect(terminalKey({ ...key, keyCode: 229 }, mac)).toBeNull()
  expect(terminalKey({ ...key, isComposing: true }, mac)).toBeNull()
  expect(terminalKey({ ...ctrl, ctrlKey: false, shiftKey: true, isComposing: true }, mac)).toBeNull()
})

test('윈도우 기기의 셸은 화면을 맥에서 열어도 Ctrl+Enter와 단어 이동을 구분한다', () => {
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

test('대체 화면과 숫자 키패드의 Option+Delete는 프로그램에 넘긴다', () => {
  const del = { ...ctrl, key: 'Delete', code: 'Delete', ctrlKey: false, altKey: true }
  expect(terminalKey(del, mac)).toBe('\x1bd')
  expect(terminalKey(del, { ...mac, alternate: true })).toBeNull()
  expect(terminalKey({ ...del, code: 'NumpadDecimal' }, mac)).toBeNull()
  expect(terminalKey(del, { ...mac, kitty: true })).toBeNull()
})

test('맥에서 Command와 방향키를 함께 누르면 줄 경계 또는 스크롤 경계로 이동한다', () => {
  const cmd = { ...ctrl, ctrlKey: false, metaKey: true }
  expect(terminalKey({ ...cmd, key: 'ArrowLeft' }, { ...mac, kitty: true })).toBe('\x1b[H')
  expect(terminalKey({ ...cmd, key: 'ArrowRight' }, { ...mac, kitty: true })).toBe('\x1b[F')
  expect(terminalKey({ ...cmd, key: 'ArrowUp' }, mac)).toBe('top')
  expect(terminalKey({ ...cmd, key: 'ArrowDown' }, mac)).toBe('bottom')
})
