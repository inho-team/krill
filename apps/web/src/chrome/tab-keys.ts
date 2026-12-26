import type { Tab } from '../api/store.js'

type Key = Pick<KeyboardEvent, 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>
export type TabKey =
  | { type: 'reopen' }
  | { type: 'closeFiles' }
  | { type: 'recent'; step: 1 | -1 }
  | { type: 'step'; step: 1 | -1; among: 'all' | 'kind' | 'terminal' }
  | { type: 'index'; index: number }

const onlyMeta = (e: Key) => e.metaKey && !e.ctrlKey
const onlyAlt = (e: Key) => e.altKey && !e.ctrlKey && !e.metaKey

/** orca's default tab shortcuts. Compared by code so they work with a Korean keyboard layout too. */
export function tabKey(e: Key, mac: boolean): TabKey | undefined {
  const onlyCtrl = e.ctrlKey && !e.metaKey && !e.altKey
  const digit = /^Digit([1-9])$/.exec(e.code)?.[1]
  // Ctrl+number on Mac, Alt+number elsewhere. ⌘+number and Ctrl+number have other meanings.
  if (digit)
    return (mac ? onlyCtrl : onlyAlt(e)) && !e.shiftKey ? { type: 'index', index: Number(digit) - 1 } : undefined
  if (onlyCtrl && e.code === 'Tab') return { type: 'recent', step: e.shiftKey ? -1 : 1 }
  if (onlyCtrl && !e.shiftKey && (e.code === 'PageDown' || e.code === 'PageUp'))
    return { type: 'step', step: e.code === 'PageDown' ? 1 : -1, among: 'terminal' }
  const mod = mac ? onlyMeta(e) : e.ctrlKey && !e.metaKey
  // All are pressed with exactly one of Shift or Alt.
  return mod && e.shiftKey !== e.altKey ? modKey(e.code, e.shiftKey) : undefined
}

function modKey(code: string, shift: boolean): TabKey | undefined {
  if (code === 'KeyT') return shift ? { type: 'reopen' } : undefined
  if (code === 'KeyW') return shift ? undefined : { type: 'closeFiles' }
  // ⌘[ and ⌘] alone move between panes.
  if (code === 'BracketLeft' || code === 'BracketRight')
    return { type: 'step', step: code === 'BracketRight' ? 1 : -1, among: shift ? 'all' : 'kind' }
  return undefined
}

/** The tab one step from the current one. Wraps around at the end. */
export function stepTab(tabs: Tab[], activeId: string | undefined, a: Extract<TabKey, { type: 'step' }>) {
  const active = tabs.find((t) => t.id === activeId)
  const kind = a.among === 'terminal' ? 'terminal' : a.among === 'kind' ? active?.kind : undefined
  const among = kind ? tabs.filter((t) => t.kind === kind) : tabs
  if (!among.length) return undefined
  const at = among.findIndex((t) => t.id === activeId)
  const next = at < 0 ? among.at(a.step > 0 ? 0 : -1) : among.at((at + a.step) % among.length)
  return next?.id === activeId ? undefined : next?.id
}
