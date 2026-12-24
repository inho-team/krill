import type { Tab } from '../api/store.js'

type Key = Pick<KeyboardEvent, 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>
export type TabKey =
  | { type: 'reopen' }
  | { type: 'closeFiles' }
  | { type: 'recent'; step: 1 | -1 }
  | { type: 'step'; step: 1 | -1; among: 'all' | 'kind' | 'terminal' }
  | { type: 'index'; index: number }

/** orca의 기본 탭 단축키. 한글 자판에서도 되게 code로 비교한다. */
export function tabKey(e: Key, mac: boolean): TabKey | undefined {
  const [mod, other] = mac ? [e.metaKey, e.ctrlKey] : [e.ctrlKey, e.metaKey]
  const onlyCtrl = e.ctrlKey && !e.metaKey && !e.altKey
  if (e.code === 'Tab') return onlyCtrl ? { type: 'recent', step: e.shiftKey ? -1 : 1 } : undefined
  if (e.code === 'PageDown' || e.code === 'PageUp')
    return onlyCtrl && !e.shiftKey
      ? { type: 'step', step: e.code === 'PageDown' ? 1 : -1, among: 'terminal' }
      : undefined
  const digit = /^Digit([1-9])$/.exec(e.code)
  // 맥은 Ctrl+숫자, 나머지는 Alt+숫자다. ⌘+숫자와 Ctrl+숫자는 다른 뜻으로 쓰인다.
  if (digit)
    return (mac ? onlyCtrl : e.altKey && !e.ctrlKey && !e.metaKey) && !e.shiftKey
      ? { type: 'index', index: Number(digit[1]) - 1 }
      : undefined
  if (!mod || other) return undefined
  if (e.code === 'KeyT') return e.shiftKey && !e.altKey ? { type: 'reopen' } : undefined
  if (e.code === 'KeyW') return e.altKey && !e.shiftKey ? { type: 'closeFiles' } : undefined
  // ⌘[와 ⌘]만 누르면 칸을 옮긴다.
  if ((e.code === 'BracketLeft' || e.code === 'BracketRight') && e.shiftKey !== e.altKey)
    return { type: 'step', step: e.code === 'BracketRight' ? 1 : -1, among: e.shiftKey ? 'all' : 'kind' }
  return undefined
}

/** 지금 탭에서 한 칸 옮긴 탭. 끝에서는 처음으로 돈다. */
export function stepTab(tabs: Tab[], activeId: string | undefined, a: Extract<TabKey, { type: 'step' }>) {
  const active = tabs.find((t) => t.id === activeId)
  const kind = a.among === 'terminal' ? 'terminal' : a.among === 'kind' ? active?.kind : undefined
  const among = kind ? tabs.filter((t) => t.kind === kind) : tabs
  if (!among.length) return undefined
  const at = among.findIndex((t) => t.id === activeId)
  const next = at < 0 ? among.at(a.step > 0 ? 0 : -1) : among.at((at + a.step) % among.length)
  return next?.id === activeId ? undefined : next?.id
}
