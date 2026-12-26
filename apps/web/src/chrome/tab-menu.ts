import { isOrcaTerminal } from '../api/terminal-id.js'
import { addressOf } from '@pitter/protocol'
import { paneHint } from '../terminal/pane-shortcuts.js'
import type { PitterStore, Pane, Tab } from '../api/store.js'
import type { Translate } from '../i18n/index.js'

/** shortcut is the shortcut shown faintly on the right; line is a divider drawn above. */
export type MenuItem = {
  label: string
  danger?: boolean
  disabled?: boolean
  shortcut?: string
  line?: boolean
  run(): void
}

/**
 * Context menu items per tab kind. Agent tabs get continue in CLI and close session.
 * End terminal ends pane. If not given, it is the last pane (desktop shows every pane).
 */
export function tabMenuItems(store: PitterStore, tab: Tab, t: Translate, pane?: Pane): MenuItem[] {
  if (tab.kind === 'agent' && tab.assistant) return []
  if (tab.kind === 'agent')
    return [
      { label: t('tabs.openInTerminal'), disabled: !tab.sessionId, run: () => store.openAgentTerminal(tab.id) },
      { label: t('tabs.closeSession'), danger: true, run: () => store.closeAgentSession(tab.id) },
    ]
  if (tab.kind === 'browser') {
    const page = store.get().browserPages[tab.pageId]
    const web = !!page && /^https?:/.test(page.url)
    const { browser } = store.client
    return [
      {
        label: t('browser.duplicate'),
        disabled: !web && !page?.doc,
        run: () =>
          void (page!.doc ? store.openDoc(page!.doc, page!.doc.path) : store.openBrowser(page!.url)).catch(
            store.notify,
          ),
      },
      {
        label: t('browser.copyAddress'),
        disabled: !web && !page?.doc,
        run: () => void navigator.clipboard.writeText(addressOf(page!)).catch(store.notify),
      },
      {
        label: t('browser.external'),
        // A tab not opened yet has no page to command.
        disabled: !web || page.sleeping === true,
        run: () => void browser.act(tab.pageId, { do: 'external' }).catch(store.notify),
      },
      {
        label: t(page?.muted ? 'browser.unmute' : 'browser.mute'),
        disabled: !page || page.sleeping === true,
        run: () => void browser.act(tab.pageId, { do: 'mute', on: !page?.muted }).catch(store.notify),
      },
    ]
  }
  if (tab.kind !== 'terminal') return []
  const target = pane ?? tab.panes.at(-1)
  if (!target) return []
  const memory = store.terminalMemory(target)
  const action = memory.switchView
  const items: MenuItem[] = []
  if (action)
    items.push({
      label: t(action.open ? 'term.toTerminal' : 'term.toChat'),
      shortcut: paneHint('chat'),
      disabled: action.disabled,
      run: () => {
        const current = memory.switchView
        if (current !== action || current.disabled) return
        store.activate(tab.id)
        current.run()
      },
    })
  items.push({ label: t('tabs.closeTerminal'), danger: true, run: () => void store.endTerminal(target) })
  return items
}

/** The name is saved in orca. Daemon terminals cannot be renamed yet, and SSH terminals use the connection's name. */
export const renamable = (tab: Tab | undefined): boolean =>
  tab?.kind === 'terminal' && !!tab.panes[0] && isOrcaTerminal(tab.panes[0].terminalId)
