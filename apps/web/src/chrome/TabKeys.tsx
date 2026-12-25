import { useEffect, useRef, useState } from 'react'
import { usePitter, type PitterStore, type Tab } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { stepTab, tabKey, type TabKey } from './tab-keys.js'
import { tabsIn } from './tab-groups.js'
import { TabIcon, tabTitle } from './TabRow.js'
import './tab-keys.css'

/** 다른 컴퓨터의 화면을 조작하는 동안의 키는 그 컴퓨터로 가고, 창이 떠 있으면 뒤의 탭을 바꾸지 않는다. */
function keptByPage(store: PitterStore, target: EventTarget | null): boolean {
  const { tabs, activeTabId } = store.get()
  const onScreen = tabs.find((x) => x.id === activeTabId)?.kind === 'screen'
  if (onScreen && target instanceof Element && target.closest('main')) return true
  return !!document.querySelector('[role=dialog]')
}

/** 탭 단축키를 받는다. Ctrl을 누른 채 Tab을 누르면 최근에 본 탭 목록이 뜨고, Ctrl을 떼면 고른 탭으로 간다. */
export function TabKeys({ store, onActivate }: { store: PitterStore; onActivate(id: string): void }) {
  const { t } = useI18n()
  const members = usePitter(store, (s) => s.members)
  const [recent, setRecent] = useState<{ tabs: Tab[]; at: number }>()
  const open = useRef(recent)
  useEffect(() => {
    const show = (next: typeof recent) => {
      open.current = next
      setRecent(next)
    }
    const commit = () => {
      const picked = open.current?.tabs[open.current.at]
      show(undefined)
      if (picked && store.get().tabs.some((x) => x.id === picked.id)) onActivate(picked.id)
    }
    const onDown = (e: KeyboardEvent) => {
      if (open.current && e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        return show(undefined)
      }
      if (e.isComposing) return
      const a = tabKey(e, navigator.platform.startsWith('Mac'))
      if (!a) return
      if (keptByPage(store, e.target)) return
      e.preventDefault()
      e.stopPropagation()
      if (e.repeat && a.type !== 'step' && a.type !== 'recent') return
      run(a)
    }
    const run = (a: TabKey) => {
      const { tabs, activeTabId, groups } = store.get()
      if (a.type === 'recent') {
        const list = open.current?.tabs ?? store.recentTabs()
        if (list.length < 2) return
        const at = open.current?.at ?? 0
        return show({ tabs: list, at: (at + a.step + list.length) % list.length })
      }
      if (a.type === 'reopen') return void store.reopenTab().catch(store.notify)
      if (a.type === 'closeFiles') return store.closeTabs(tabs.filter((x) => x.kind === 'file').map((x) => x.id))
      // 번호와 앞뒤 이동은 보고 있는 그룹의 탭 줄을 따른다.
      const row = tabsIn(groups, tabs, groups.focused)
      const id = a.type === 'index' ? row[a.index]?.id : stepTab(row, activeTabId, a)
      if (id) onActivate(id)
    }
    const onUp = (e: KeyboardEvent) => {
      if (open.current && (e.key === 'Control' || !e.ctrlKey)) commit()
    }
    // 다른 앱으로 가면 Ctrl을 뗀 것을 알 수 없다.
    const cancel = () => open.current && show(undefined)
    window.addEventListener('keydown', onDown, true)
    window.addEventListener('keyup', onUp, true)
    window.addEventListener('blur', cancel)
    return () => {
      window.removeEventListener('keydown', onDown, true)
      window.removeEventListener('keyup', onUp, true)
      window.removeEventListener('blur', cancel)
    }
  }, [store, onActivate])
  if (!recent) return null
  return (
    <div className="recent-tabs" role="listbox" aria-label={t('tabs.recent')}>
      <strong>{t('tabs.recent')}</strong>
      {recent.tabs.map((tab, i) => (
        <div
          key={tab.id}
          role="option"
          aria-selected={i === recent.at}
          ref={i === recent.at ? (el) => el?.scrollIntoView?.({ block: 'nearest' }) : undefined}
        >
          <TabIcon tab={tab} size={14} members={members} />
          <span>{tabTitle(tab) || t('browser.newTab')}</span>
        </div>
      ))}
    </div>
  )
}
