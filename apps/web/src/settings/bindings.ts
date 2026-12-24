import { useMemo, useSyncExternalStore } from 'react'

export const actions = [
  'findFile',
  'findText',
  'newTerm',
  'openSettings',
  'newMenu',
  'newSimulator',
  'closeTab',
  'prevTab',
  'nextTab',
  'prevKind',
  'nextKind',
  'prevTerminal',
  'nextTerminal',
  'splitRight',
  'equalize',
  'spaces',
  'agents',
  'files',
  'git',
  'tickets',
  'checks',
  'toggleLeft',
  'toggleRight',
] as const
export type Action = (typeof actions)[number]
export type Bindings = Record<Action, string>
const storageKey = 'pitter.shortcuts.v1'
const changed = 'pitter-shortcuts-changed'
// 데스크톱 메뉴에서도 이 키로 빠른 이동을 연다.
export function quickMoveKey() {
  return navigator.platform.startsWith('Mac') ? 'Meta+KeyK' : 'Control+Shift+KeyK'
}
export function defaults(mac: boolean): Bindings {
  const mod = mac ? 'Meta' : 'Control'
  return {
    findFile: mod + '+KeyP',
    findText: mod + '+Shift+KeyF',
    newTerm: 'Control+Backquote',
    openSettings: mod + '+Comma',
    newMenu: '',
    // orca와 같다. 다른 OS에서는 Ctrl+Alt+글자가 글자 입력(AltGr)이라 비워 둔다.
    newSimulator: mac ? 'Meta+Alt+Shift+KeyE' : '',
    closeTab: '',
    prevTab: '',
    nextTab: '',
    prevKind: '',
    nextKind: '',
    prevTerminal: '',
    nextTerminal: '',
    splitRight: '',
    equalize: '',
    spaces: '',
    agents: '',
    files: mod + '+Shift+KeyE',
    git: mod + '+Shift+KeyG',
    tickets: '',
    checks: '',
    toggleLeft: mod + '+KeyB',
    toggleRight: mod + '+KeyL',
  }
}
type Key = Pick<KeyboardEvent, 'code' | 'metaKey' | 'altKey' | 'ctrlKey' | 'shiftKey'>
const allowed =
  /^(Key[A-Z]|Digit[0-9]|F(?:[1-9]|1[0-2])|Arrow(?:Up|Right|Left|Down)|Comma|Period|Slash|Semicolon|Quote|Backslash|BracketLeft|BracketRight|Minus|Equal|Backquote)$/
export function chord(e: Key) {
  if (!allowed.test(e.code) || !(e.ctrlKey || e.metaKey || e.altKey)) return ''
  return [e.ctrlKey && 'Control', e.metaKey && 'Meta', e.altKey && 'Alt', e.shiftKey && 'Shift', e.code]
    .filter(Boolean)
    .join('+')
}
export function displayKeys(binding: string) {
  const names: Record<string, string> = {
    Control: 'Ctrl',
    Meta: '⌘',
    Alt: navigator.platform.startsWith('Mac') ? '⌥' : 'Alt',
    Comma: ',',
    Backquote: '`',
    Period: '.',
    Semicolon: ';',
    BracketLeft: '[',
    BracketRight: ']',
    Slash: '/',
    Quote: "'",
    Minus: '-',
    Equal: '=',
    Backslash: '\\',
  }
  return binding
    .split('+')
    .map((s) => names[s] ?? s.replace(/^(?:Key|Digit)/, ''))
    .join(' + ')
}
function read() {
  try {
    return localStorage.getItem(storageKey)
  } catch {
    return null
  }
}
function subscribe(notify: () => void) {
  window.addEventListener('storage', notify)
  window.addEventListener(changed, notify)
  return () => {
    window.removeEventListener('storage', notify)
    window.removeEventListener(changed, notify)
  }
}
export function useBindings(): Bindings {
  const raw = useSyncExternalStore(subscribe, read)
  return useMemo(() => {
    const result = defaults(navigator.platform.startsWith('Mac'))
    if (raw)
      try {
        const saved: unknown = JSON.parse(raw)
        if (saved && typeof saved === 'object') {
          for (const key of actions) {
            const value = (saved as Partial<Bindings>)[key]
            if (typeof value === 'string' && value.length < 64 && value !== quickMoveKey()) result[key] = value
          }
        }
      } catch {
        /* 손상된 값은 무시하고 기본 키로 시작한다. */
      }
    return result
  }, [raw])
}
export function saveBindings(next: Bindings) {
  localStorage.setItem(storageKey, JSON.stringify(next))
  window.dispatchEvent(new Event(changed))
}
