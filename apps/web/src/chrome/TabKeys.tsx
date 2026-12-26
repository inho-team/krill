import { useEffect } from 'react'
import type { PitterStore } from '../api/store.js'
import { stepTab, tabKey } from './tab-keys.js'
import { tabsIn } from './tab-groups.js'

/** While operating another computer's screen, keys go to that computer; while a dialog is open, the tabs behind do not change. */
function keptByPage(store: PitterStore, target: EventTarget | null): boolean {
  const { tabs, activeTabId } = store.get()
  const onScreen = tabs.find((x) => x.id === activeTabId)?.kind === 'screen'
  if (onScreen && target instanceof Element && target.closest('main')) return true
  return !!document.querySelector('[role=dialog]')
}

// Ctrl+Tab is handled by RecentTabs, which receives both the desktop command and the keyboard event.
export function TabKeys({ store, onActivate }: { store: PitterStore; onActivate(id: string): void }) {
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return
      const a = tabKey(e, navigator.platform.startsWith('Mac'))
      if (!a || a.type === 'recent' || keptByPage(store, e.target)) return
      e.preventDefault()
      e.stopPropagation()
      if (e.repeat && a.type !== 'step') return
      const { tabs, activeTabId, groups } = store.get()
      if (a.type === 'reopen') return void store.reopenTab().catch(store.notify)
      if (a.type === 'closeFiles') return store.closeTabs(tabs.filter((x) => x.kind === 'file').map((x) => x.id))
      // Numbers and previous/next follow the tab row of the group being viewed.
      const row = tabsIn(groups, tabs, groups.focused)
      const id = a.type === 'index' ? row[a.index]?.id : stepTab(row, activeTabId, a)
      if (id) onActivate(id)
    }
    window.addEventListener('keydown', onDown, true)
    return () => window.removeEventListener('keydown', onDown, true)
  }, [store, onActivate])
  return null
}
