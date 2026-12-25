import { test, expect, vi } from 'vitest'
import { resolveTerminalJisYenInput } from '../src/terminal/orca/terminal-jis-yen-input.js'
import { stripTerminalSelectionGutter } from '../src/terminal/orca/terminal-selection-gutter.js'
import { attachTerminalMouseWheelMultiplier } from '../src/terminal/orca/pane-terminal-mouse-wheel.js'
test('복사할 때 공통 여백만 제거하고 빈 줄과 코드의 상대 들여쓰기를 유지한다', () => {
  expect(stripTerminalSelectionGutter('   test\r\n \r\n     next')).toBe('test\r\n\r\n  next')
  expect(stripTerminalSelectionGutter('first\n  second')).toBe('first\n  second')
  expect(stripTerminalSelectionGutter('  \n ')).toBe('  \n ')
})
test('Mac JIS 키보드의 실제 엔화 키만 처리하고 조합 입력이나 보조 키를 가로채지 않는다', () => {
  const e = {
    type: 'keydown',
    key: '¥',
    code: 'IntlYen',
    shiftKey: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
  }
  const opts = { isMac: true, enabled: true }
  expect(resolveTerminalJisYenInput(e, opts)).toEqual({ type: 'input', data: '\\' })
  expect(resolveTerminalJisYenInput({ ...e, type: 'keyup' }, opts)).toEqual({ type: 'suppress' })
  for (const update of [
    { keyCode: 229 },
    { code: 'KeyY' },
    { altKey: true },
    { ctrlKey: true },
    { shiftKey: true },
    { metaKey: true },
  ]) {
    expect(resolveTerminalJisYenInput({ ...e, ...update }, opts)).toBeNull()
  }
  expect(resolveTerminalJisYenInput(e, { ...opts, enabled: false })).toBeNull()
  expect(resolveTerminalJisYenInput(e, { ...opts, isMac: false })).toBeNull()
})
test('마우스 보고가 켜진 터미널에서만 휠 단계를 늘리고 재생 이벤트는 다시 증폭하지 않는다', async () => {
  const element = document.createElement('div')
  element.classList.add('enable-mouse-events')
  let handle!: (e: WheelEvent) => boolean
  const modes: { mouseTrackingMode: 'none' | 'vt200' } = { mouseTrackingMode: 'none' }
  attachTerminalMouseWheelMultiplier(
    {
      element,
      rows: 20,
      modes,
      attachCustomWheelEventHandler: (fn) => {
        handle = fn
      },
    },
    { getTuiMouseWheelMultiplier: () => 3 },
  )
  const wheel = (shiftKey = false) => new WheelEvent('wheel', { deltaY: 1, deltaMode: 1, shiftKey })
  expect(handle(wheel())).toBe(true)
  modes.mouseTrackingMode = 'vt200'
  expect(handle(wheel(true))).toBe(true)
  const reports = vi.fn((e: WheelEvent) => handle(e))
  element.addEventListener('wheel', reports)
  expect(handle(wheel())).toBe(false)
  await Promise.resolve()
  expect(reports).toHaveBeenCalledTimes(3)
  expect(reports).toHaveReturnedWith(true)
})

import { resolveTerminalLigaturesEnabled } from '../src/terminal/orca/terminal-ligatures.js'
test('합자는 자동 모드에서 첫 번째 글꼴만 확인하고 사용자가 지정한 값을 우선한다', () => {
  expect(resolveTerminalLigaturesEnabled('auto', '"JetBrainsMono NF", monospace')).toBe(true)
  expect(resolveTerminalLigaturesEnabled('auto', 'Menlo, "Fira Code"')).toBe(false)
  expect(resolveTerminalLigaturesEnabled('on', 'Menlo')).toBe(true)
  expect(resolveTerminalLigaturesEnabled('off', 'Fira Code')).toBe(false)
})
