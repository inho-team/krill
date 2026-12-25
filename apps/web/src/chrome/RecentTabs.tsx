import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Member, PitterSettings } from '@pitter/protocol'
import type { Tab } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { TabIcon, tabTitle } from './TabRow.js'

type Cycle = { ids: string[]; selected: string; origin: string | undefined }

export function RecentTabs({
  tabs,
  active,
  mode,
  members,
  activate,
}: {
  tabs: Tab[]
  active: string | undefined
  mode: PitterSettings['ctrlTabOrderMode']
  members: Member[]
  activate: (id: string) => void
}) {
  const { t } = useI18n()
  const history = useRef<string[]>([])
  const current = useRef<Cycle | undefined>(undefined)
  const [preview, show] = useState<Cycle>()
  const chosen = useRef<HTMLButtonElement>(null)
  function set(next?: Cycle) {
    current.current = next
    show(next)
  }
  useLayoutEffect(() => {
    const live = new Set(tabs.map((t) => t.id))
    const keep = history.current.filter((id) => id !== active && live.has(id))
    history.current = active && live.has(active) ? [active, ...keep] : keep
    const c = current.current
    if (c && (active !== c.origin || !live.has(c.selected))) set()
  }, [tabs, active])
  useLayoutEffect(() => {
    chosen.current?.scrollIntoView?.({ block: 'nearest' })
  }, [preview])
  useEffect(() => {
    const blocked = () =>
      document.querySelector('[role="dialog"]:not([data-recent-tabs]),[role="menu"]') ||
      document.activeElement?.closest('[data-screen-pane]')
    function advance(back: boolean) {
      if (blocked() || tabs.length < 2) return set()
      const live = tabs.map((t) => t.id)
      const old = current.current
      const ids = old
        ? old.ids.filter((id) => live.includes(id))
        : mode === 'mru'
          ? [...new Set([...history.current, ...live])]
          : live
      const index = ids.indexOf(old?.selected ?? active ?? '')
      const next = index < 0 ? (back ? ids.length - 1 : 0) : (index + (back ? -1 : 1) + ids.length) % ids.length
      const selected = ids[next]
      if (selected) set({ ids, selected, origin: active })
    }
    function commit() {
      const c = current.current
      if (!c) return
      set()
      if (!blocked() && c.origin === active && tabs.some((t) => t.id === c.selected)) activate(c.selected)
    }
    const cancel = () => {
      if (current.current) set()
    }
    function key(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing) return
      if (e.key === 'Tab' && e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault()
        e.stopImmediatePropagation()
        advance(e.shiftKey)
      } else if (current.current && e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        cancel()
      }
    }
    function release(e: KeyboardEvent) {
      if (e.key === 'Control') commit()
    }
    const off = window.pitter?.onCommand?.((cmd) => {
      if (cmd === 'tab-forward' || cmd === 'tab-back') advance(cmd === 'tab-back')
      else if (cmd === 'tab-commit') commit()
      else cancel()
    })
    window.addEventListener('keydown', key, true)
    window.addEventListener('keyup', release, true)
    window.addEventListener('blur', cancel)
    return () => {
      off?.()
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('keyup', release, true)
      window.removeEventListener('blur', cancel)
    }
  })
  if (!preview) return null
  return (
    <div
      className="recent-tabs-shade"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) set()
      }}
    >
      <section role="dialog" aria-label={t('settings.tabChooser')} data-recent-tabs="">
        <strong>{t('settings.tabChooser')}</strong>
        <div role="listbox" aria-label={t('tabs.recent')}>
          {preview.ids.map((id) => {
            const tab = tabs.find((t) => t.id === id)
            if (!tab) return null
            const on = id === preview.selected
            return (
              <button
                key={id}
                role="option"
                aria-selected={on}
                aria-current={on}
                ref={on ? chosen : null}
                onClick={() => {
                  set()
                  activate(id)
                }}
              >
                <TabIcon tab={tab} size={16} members={members} />
                <span>{tabTitle(tab) || t('browser.newTab')}</span>
              </button>
            )
          })}
        </div>
      </section>
    </div>
  )
}
