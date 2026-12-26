import { shownPane, type PitterStore, type Tab } from '../api/store.js'
import type { Translate } from '../i18n/index.js'
import { paneHint } from '../terminal/pane-shortcuts.js'
import { renamable, tabMenuItems, type MenuItem } from './tab-menu.js'

type Row = {
  store: PitterStore
  t: Translate
  id: string
  /** The tabs of the row this tab is in. Close other tabs only closes within this row. */
  row: Tab[]
  /** This row's group when the screen is split. */
  group: string | undefined
  onRename(id: string): void
  /** Pins a preview file tab. Absent when preview tabs are not used. */
  onKeepFile?: ((id: string) => void) | undefined
}

/** The menu for a right-click on a tab. */
export function tabRowMenu({ store, t, id, row, group, onRename, onKeepFile }: Row): MenuItem[] {
  const tab = row.find((x) => x.id === id)
  if (!tab) return []
  const items = tabMenuItems(store, tab, t, tab.kind === 'terminal' ? shownPane(tab) : undefined)
  if (onKeepFile && tab.kind === 'file' && tab.preview)
    items.unshift({ label: t('tabs.keepFile'), run: () => onKeepFile(id) })
  if (tab.kind === 'terminal') items.unshift(...splitItems(store, tab, t))
  if (renamable(tab)) items.unshift({ label: t('tabs.rename'), run: () => onRename(id) })
  items.unshift({ label: t(tab.pinned ? 'tabs.unpin' : 'tabs.pin'), run: () => store.pinTab(id, !tab.pinned) })
  const others = row.filter((x) => x.id !== id)
  const right = row.slice(row.indexOf(tab) + 1)
  const close = (tabs: Tab[]) => ({
    disabled: tabs.every((x) => x.pinned),
    run: () => store.closeTabs(tabs.map((x) => x.id)),
  })
  items.push(
    { label: t('tabs.closeOthers'), line: true, ...close(others) },
    { label: t('tabs.closeRight'), ...close(right) },
    ...(group ? [{ label: t('tabs.closeGroup'), ...close(row) }] : []),
    {
      label: t('tabs.reopen'),
      shortcut: navigator.platform.startsWith('Mac') ? '⌘⇧T' : 'Ctrl+Shift+T',
      run: () => void store.reopenTab().catch(store.notify),
    },
  )
  return items
}

function splitItems(store: PitterStore, tab: Extract<Tab, { kind: 'terminal' }>, t: Translate): MenuItem[] {
  const split = (direction: 'right' | 'down') => ({
    label: t(direction === 'right' ? 'tabs.splitRight' : 'tabs.splitDown'),
    shortcut: paneHint(direction),
    run: () => void store.splitPane(tab.id, direction).catch(store.notify),
  })
  const items: MenuItem[] = [split('right'), split('down')]
  if (tab.panes.length > 1)
    items.push(
      { label: t('tabs.equalize'), run: () => store.equalizePanes(tab.id) },
      {
        label: t(tab.zoomed ? 'tabs.unzoom' : 'tabs.zoom'),
        shortcut: paneHint('zoom'),
        run: () => store.togglePaneZoom(tab.id),
      },
    )
  return items
}
