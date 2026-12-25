import { resolveTerminalJisYenInput } from './orca/terminal-jis-yen-input.js'
import type { HostSummary } from '@pitter/protocol'
import type { Terminal } from '@xterm/xterm'

type Modes = {
  mac: boolean
  host: HostSummary['terminalHost']
  kitty: boolean
  modifyOtherKeys: boolean
  alternate: boolean
}
type Key = Pick<
  KeyboardEvent,
  'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'isComposing' | 'keyCode'
>

/** null이면 xterm이 현재 키보드 모드에 따라 직접 처리한다. */
export function terminalKey(e: Key, mode: Modes): string | null {
  if (e.isComposing || e.keyCode === 229) return null
  const { key, code, metaKey, ctrlKey, altKey, shiftKey } = e
  if (Number(metaKey) + Number(ctrlKey) + Number(altKey) + Number(shiftKey) !== 1) return null
  if (key === 'Enter') return enterKey(e, mode)
  if (mode.mac && metaKey) return commandKey(key, mode.kitty)
  if (ctrlKey) {
    const input = controlKey(key, code, mode)
    if (input !== null) return input
  }
  return editingKey(e, mode)
}

function enterKey({ shiftKey, ctrlKey, altKey }: Key, { kitty, host, modifyOtherKeys }: Modes) {
  const windows = host === 'windows' || host === 'cmd'
  if (shiftKey) return kitty ? '\x1b[13;2u' : modifyOtherKeys ? '\x1b[27;2;13~' : '\x1b\r'
  if (ctrlKey) return windows && !kitty ? '\r' : '\x1b[13;5u'
  if (altKey && !kitty && modifyOtherKeys) return '\x1b[27;3;13~'
  return null
}

function commandKey(key: string, kitty: boolean) {
  const left = key === 'ArrowLeft'
  const horizontal = left || key === 'ArrowRight'

  if (key === 'Backspace') return '\x15'
  if (key === 'Delete') return '\x0b'
  if (horizontal) return kitty ? (left ? '\x1b[H' : '\x1b[F') : left ? '\x01' : '\x05'
  if (key === 'ArrowUp') return 'top'
  if (key === 'ArrowDown') return 'bottom'

  return null
}

function controlKey(key: string, code: string, { host, kitty, mac }: Modes) {
  if (key === 'Backspace') return host === 'cmd' && !kitty ? '\x08' : '\x17'
  // 한글 자판의 Ctrl 조합은 물리 키로 복원한다. Ctrl+C는 선택 복사와 중단 처리를 유지한다.
  if (mac && Array.from(key).length === 1 && key.charCodeAt(0) > 127 && /^Key[A-BD-Z]$/.test(code))
    return String.fromCharCode(code.charCodeAt(3) - 64)

  return null
}

function editingKey({ key, code, altKey, ctrlKey }: Key, mode: Modes) {
  const { mac, host, kitty } = mode
  const windows = host === 'windows' || host === 'cmd'
  const left = key === 'ArrowLeft'
  const horizontal = left || key === 'ArrowRight'
  if (kitty) return null
  if (altKey && key === 'Backspace') return '\x1b\x7f'
  if (altKey && code.startsWith('Numpad')) return null
  if (altKey && mac && key === 'Delete' && !mode.alternate) return '\x1bd'
  if (horizontal && !windows && (altKey || (ctrlKey && !mac))) return left ? '\x1bb' : '\x1bf'
  return null
}

// 고정된 xterm 버전의 공개 API에는 Kitty 플래그와 지연 중인 조합 상태가 없다.
// 내부 필드가 바뀌면 기본 키 처리로 돌아간다. 실제 PTY 시험에서 두 동작을 함께 검증한다.
type TerminalCore = {
  coreService?: { kittyKeyboard?: { flags: number } }
  _compositionHelper?: {
    isComposing: boolean
    _isSendingComposition: boolean
    _compositionPosition?: { start: number; end: number }
    _compositionSuffix: string
    keydown(e: KeyboardEvent): boolean
  }
}

function syncComposition(term: Terminal, composition: TerminalCore['_compositionHelper']) {
  // compositionupdate가 예약한 타이머보다 다음 키가 먼저 도착하면 xterm이 이전 끝 위치로 글을 자른다.
  // 확정된 조합 뒤에 원래 있던 글은 제외하고, 전송은 xterm의 조합 처리기에 한 번만 맡긴다.
  if (composition?._isSendingComposition && composition._compositionPosition && term.textarea) {
    const pos = composition._compositionPosition
    const value = term.textarea.value
    const suffix = composition._compositionSuffix
    if (typeof suffix === 'string' && value.endsWith(suffix))
      pos.end = Math.max(pos.start, value.length - suffix.length)
  }
}

export function installTerminalKeys(term: Terminal, host: () => Modes['host'], yen = () => false) {
  const mac = navigator.platform.startsWith('Mac')
  const core = (term as unknown as { _core?: TerminalCore })._core
  let modifyOtherKeys = false
  term.parser.registerCsiHandler({ prefix: '>', final: 'm' }, ([option, level]) => {
    if (option === 4) modifyOtherKeys = level === 1 || level === 2
    return false
  })
  const reset = () => {
    modifyOtherKeys = false
    return false
  }
  term.parser.registerCsiHandler({ prefix: '>', final: 'n' }, ([option]) => (option === 4 ? reset() : false))
  term.parser.registerEscHandler({ final: 'c' }, reset)
  const claimed = new Set<string>()
  function handleYen(e: KeyboardEvent) {
    const action = resolveTerminalJisYenInput(e, { isMac: mac, enabled: yen() })
    if (action) {
      e.preventDefault()
      if (action.type === 'input') term.input(action.data)
      return true
    }
    return false
  }
  term.attachCustomKeyEventHandler((e) => {
    if (handleYen(e)) return false
    if (e.type === 'keyup') return !claimed.delete(e.code)
    if (e.type !== 'keydown' || e.defaultPrevented) return true
    claimed.delete(e.code)
    const composition = core?._compositionHelper
    if (composition?.isComposing || e.isComposing || e.keyCode === 229) return true
    syncComposition(term, composition)
    const input = terminalKey(e, {
      mac,
      host: host() ?? (navigator.platform.startsWith('Win') ? 'windows' : 'posix'),
      kitty: !!core?.coreService?.kittyKeyboard?.flags,
      modifyOtherKeys,
      alternate: term.buffer.active.type === 'alternate',
    })
    if (input === null) return true
    if (composition?._isSendingComposition) composition.keydown(e)
    claimed.add(e.code)
    e.preventDefault()
    e.stopPropagation()
    if (input === 'top') term.scrollToTop()
    else if (input === 'bottom') term.scrollToBottom()
    else term.input(input, true)
    return false
  })
}
