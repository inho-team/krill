import { agentNames } from '@pitter/orca-client/agent-names'
import type { Translate } from '../i18n/index.js'
import { useMemo, useSyncExternalStore, useRef, useLayoutEffect, useCallback } from 'react'

const editorActions = [
  'editorFind',
  'editorReplace',
  'editorSave',
  'editorMarkdown',
  'editorWrap',
  'editorContext',
] as const
const terminalActions = [
  'terminalFind',
  'terminalCopy',
  'terminalSelect',
  'terminalPaste',
  'terminalClear',
  'terminalNextPane',
  'terminalPrevPane',
  'terminalExpand',
] as const
type EditorAction = (typeof editorActions)[number]
type TerminalAction = (typeof terminalActions)[number]
export function scopeOf(key: Action) {
  if (editorActions.some((k) => k === key)) return 'editor'
  if (terminalActions.some((k) => k === key)) return 'terminal'
  return 'global'
}
type Receiver =
  | { scope: 'editor'; run: (key: EditorAction) => boolean }
  | { scope: 'terminal'; run: (key: TerminalAction) => boolean }
// Attached directly to the input area so narrow screens can use the same commands.
export function usePaneKeys(policy: 'terminal-first' | 'pitter-first' | 'vim' | 'standard') {
  const bindings = useBindings()
  const latest = useRef({ bindings, policy })
  useLayoutEffect(() => {
    latest.current = { bindings, policy }
  }, [bindings, policy])
  return useCallback((element: HTMLElement, receiver: Receiver) => {
    function ignoreKey(e: KeyboardEvent) {
      return (
        !(e.target instanceof Element) ||
        !e.target.closest(receiver.scope === 'editor' ? '.cm-content' : '.xterm-helper-textarea') ||
        e.defaultPrevented ||
        e.isComposing ||
        e.keyCode === 229
      )
    }
    function onKey(e: KeyboardEvent) {
      if (ignoreKey(e)) return
      const pressed = chord(e)
      if (!pressed || document.querySelector('[role="dialog"]:not(aside[data-region])')) return
      const { bindings, policy } = latest.current
      if (
        !navigator.platform.startsWith('Mac') &&
        (receiver.scope === 'terminal' || policy === 'vim') &&
        ['Control+KeyP', 'Control+KeyL', 'Control+KeyB'].includes(pressed)
      )
        return
      const matches = (key: Action) => matchesKey(key, bindings[key] ?? '', pressed)
      if (receiver.scope === 'terminal') {
        const key = terminalActions.find(matches)
        if (!key || (policy === 'terminal-first' && key !== 'terminalNextPane' && key !== 'terminalPrevPane')) return
        if (!e.repeat && !receiver.run(key)) return
      } else {
        const key = editorActions.find(matches)
        if (!key || (!e.repeat && !receiver.run(key))) return
      }
      e.preventDefault()
      e.stopPropagation()
    }
    element.addEventListener('keydown', onKey, true)
    return () => element.removeEventListener('keydown', onKey, true)
  }, [])
}
const common = [
  ...editorActions,
  ...terminalActions,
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
  'taskBoard',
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
export function reserved(
  key: Action,
  next: string,
  base: string | undefined,
  mac = navigator.platform.startsWith('Mac'),
) {
  if (
    (key === 'terminalCopy' && /^(Control|Meta)\+(Shift\+)?KeyC$/.test(next)) ||
    (key === 'terminalPaste' && /^(Control|Meta)\+(Shift\+)?KeyV$/.test(next))
  )
    return false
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
  const scope = scopeOf(key)
  const exact = new Set(values)
  const numbers = new Set(values.map((v) => normalizeKey('tabIndex', v)))
  return actions.find(
    (k) =>
      k !== key &&
      (scope === 'global' || scopeOf(k) === 'global' || scopeOf(k) === scope) &&
      !!keys[k] &&
      combos(keys[k]).some((other) =>
        indexed(k) || indexed(key) ? numbers.has(normalizeKey('tabIndex', other)) : exact.has(other),
      ),
  )
}

export type Bindings = Record<Action, string>
const storageKey = 'pitter.shortcuts.v1'
const changed = 'pitter-shortcuts-changed'
// Opens quick move with this key from the desktop menu too.
export function quickMoveKey(mac = navigator.platform.startsWith('Mac')) {
  return mac ? 'Meta+KeyK' : 'Control+Shift+KeyK'
}
export function defaults(mac: boolean): Bindings {
  const mod = mac ? 'Meta' : 'Control'
  return {
    ...Object.fromEntries(agentActions.map((key) => [key, ''])),
    editorFind: mod + '+KeyF',
    editorReplace: mac ? 'Meta+Alt+KeyF' : 'Control+KeyH',
    editorSave: mod + '+KeyS',
    editorMarkdown: mod + '+Shift+KeyV',
    editorWrap: 'Alt+KeyZ',
    editorContext: mod + '+Alt+KeyC',
    terminalFind: mac ? 'Meta+KeyF' : '',
    terminalCopy: '',
    terminalSelect: '',
    terminalPaste: '',
    terminalClear: '',
    terminalNextPane: '',
    terminalPrevPane: '',
    terminalExpand: '',
    agentDefaultTab: '',
    browserTab: '',
    browserSplit: '',
    taskBoard: '',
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
    // Same as orca. On other OSes Ctrl+Alt+character is text input (AltGr), so it is left empty.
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
          // New defaults do not hide global combinations assigned by hand in earlier versions.
          for (const key of [...editorActions, ...terminalActions]) {
            if (!Object.hasOwn(saved, key) && conflictOf(result, key, result[key])) result[key] = ''
          }
        }
      } catch {
        /* Ignores damaged values and starts with the default keys. */
      }
    return result
  }, [raw])
}
export function saveBindings(next: Bindings) {
  localStorage.setItem(storageKey, JSON.stringify(next))
  window.dispatchEvent(new Event(changed))
}
