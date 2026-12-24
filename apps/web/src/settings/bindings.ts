import { agentNames } from '@pitter/orca-client/agent-names'
import type { Translate } from '../i18n/index.js'
import { useMemo, useSyncExternalStore } from 'react'

const common = [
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
  'agentDefaultTab',
  'browserTab',
  'browserSplit',
  'pluginSettings',
  'quickMove',
  'moveTabLeft',
  'moveTabRight',
  'spaceUp',
  'spaceDown',
  'spaceIndex',
  'tabIndex',
] as const
type AgentAction = `tab.newAgent.${string}`
export function agentKey(id: string): AgentAction {
  return `tab.newAgent.${id}`
}
export const agentActions = Object.keys(agentNames).map(agentKey)
export const actions = [...common, ...agentActions]
export type Action = (typeof common)[number] | AgentAction
export function isAgentKey(key: Action): key is AgentAction {
  return key.startsWith('tab.newAgent.')
}
export function localOnly(key: Action) {
  return isAgentKey(key) || key === 'agentDefaultTab' || key === 'pluginSettings'
}
export function reserved(next: string, base: string | undefined, mac = navigator.platform.startsWith('Mac')) {
  return (
    next === quickMoveKey(mac) || (next !== base && /^(Control|Meta)\+(Shift\+)?(Key[QWRSTVXCZ]|Comma)$/.test(next))
  )
}
export function agentId(key: AgentAction) {
  return key.slice('tab.newAgent.'.length)
}
export function actionLabel(key: Action, t: Translate) {
  return isAgentKey(key)
    ? t('settings.agentKey', { name: agentNames[agentId(key)] ?? agentId(key) })
    : t(`settings.${key}`)
}
export function indexed(key: Action) {
  return key === 'spaceIndex' || key === 'tabIndex'
}
export function normalizeKey(key: Action, value: string) {
  return indexed(key) ? value.replace(/Digit[1-9]$/, 'Digit1') : value
}
export function combos(value = '') {
  return value ? value.split(' ') : []
}
export function matchesKey(key: Action, value: string, pressed: string) {
  return !!pressed && combos(value).includes(normalizeKey(key, pressed))
}
export function conflictOf(keys: Bindings, key: Action, value = '') {
  if (!value) return
  const values = combos(value)
  const exact = new Set(values)
  const numbers = new Set(values.map((v) => normalizeKey('tabIndex', v)))
  return actions.find(
    (k) =>
      k !== key &&
      !!keys[k] &&
      combos(keys[k]).some((other) =>
        indexed(k) || indexed(key) ? numbers.has(normalizeKey('tabIndex', other)) : exact.has(other),
      ),
  )
}

export type Bindings = Record<Action, string>
const storageKey = 'pitter.shortcuts.v1'
const changed = 'pitter-shortcuts-changed'
// 데스크톱 메뉴에서도 이 키로 빠른 이동을 연다.
export function quickMoveKey(mac = navigator.platform.startsWith('Mac')) {
  return mac ? 'Meta+KeyK' : 'Control+Shift+KeyK'
}
export function defaults(mac: boolean): Bindings {
  const mod = mac ? 'Meta' : 'Control'
  return {
    ...Object.fromEntries(agentActions.map((key) => [key, ''])),
    agentDefaultTab: '',
    browserTab: '',
    browserSplit: '',
    pluginSettings: '',
    quickMove: '',
    moveTabLeft: '',
    moveTabRight: '',
    spaceUp: '',
    spaceDown: '',
    spaceIndex: '',
    tabIndex: '',
    findFile: mod + '+KeyP',
    findText: mod + '+Shift+KeyF',
    newTerm: 'Control+Backquote',
    openSettings: mod + '+Comma',
    newMenu: '',
    newSimulator: '',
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
export function displayKeys(binding = ''): string {
  if (binding.includes(' ')) return combos(binding).map(displayKeys).join(' / ')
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
            if (
              typeof value === 'string' &&
              value.length < 4096 &&
              combos(value).every(
                (v) =>
                  v !== quickMoveKey() &&
                  v.includes('+') &&
                  allowed.test(v.split('+').at(-1)!) &&
                  (!indexed(key) || v.endsWith('+Digit1')),
              )
            )
              result[key] = value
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
