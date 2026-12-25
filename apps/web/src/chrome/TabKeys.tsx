import { useEffect } from 'react'
import type { PitterStore } from '../api/store.js'
import { stepTab, tabKey } from './tab-keys.js'

/** 다른 컴퓨터의 화면을 조작하는 동안의 키는 그 컴퓨터로 가고, 창이 떠 있으면 뒤의 탭을 바꾸지 않는다. */
function keptByPage(store: PitterStore, target: EventTarget | null): boolean {
  const { tabs, activeTabId } = store.get()
  const onScreen = tabs.find((x) => x.id === activeTabId)?.kind === 'screen'
  if (onScreen && target instanceof Element && target.closest('main')) return true
  return !!document.querySelector('[role=dialog]')
}

// Ctrl+Tab은 데스크톱 명령과 키보드 이벤트를 함께 받는 RecentTabs가 처리한다.
export function TabKeys({ store, onActivate }: { store: PitterStore; onActivate(id: string): void }) {
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return
      const a = tabKey(e, navigator.platform.startsWith('Mac'))
      if (!a || a.type === 'recent' || keptByPage(store, e.target)) return
      e.preventDefault()
      e.stopPropagation()
      if (e.repeat && a.type !== 'step') return
      const { tabs, activeTabId } = store.get()
      if (a.type === 'reopen') return void store.reopenTab().catch(store.notify)
      if (a.type === 'closeFiles') return store.closeTabs(tabs.filter((x) => x.kind === 'file').map((x) => x.id))
      const id = a.type === 'index' ? tabs[a.index]?.id : stepTab(tabs, activeTabId, a)
      if (id) onActivate(id)
    }
    window.addEventListener('keydown', onDown, true)
    return () => window.removeEventListener('keydown', onDown, true)
  }, [store, onActivate])
  return null
}
