import { isOrcaTerminal } from '../api/terminal-id.js'
import { HandoffDialog } from './HandoffDialog.js'
import { ForkDialog } from './ForkDialog.js'
import type { Fork } from './session-fork.js'
import { QuickDialog } from './QuickDialog.js'
import { TerminalMenu } from './TerminalMenu.js'
import { LinkMenu } from '../agent/LinkMenu.js'
import type { Terminal } from '@xterm/xterm'
import { useState } from 'react'
import type { Pane, TerminalTab, PitterStore } from '../api/store.js'
import type { useTerminalChat } from './TerminalChat.js'
import type { TerminalLinkAction } from './terminal-link-actions.js'
import { useI18n } from '../i18n/index.js'

type Chat = ReturnType<typeof useTerminalChat>
function useLinkMenu(enabled: boolean) {
  const [link, setLink] = useState<TerminalLinkAction>()
  if (link && (!enabled || !link.anchor.isConnected)) setLink(undefined)
  return [link, setLink] as const
}

export function usePaneDialogs({
  active,
  tab,
  desktop,
  editing,
  chat,
  offline,
}: {
  active: boolean
  tab: TerminalTab | undefined
  desktop: boolean
  editing: boolean
  chat: Chat
  offline: boolean
}) {
  const visible = active && !chat.open && !!tab

  const [menu, setMenu] = useState<{
    x: number
    y: number
    selection: string
    term: Terminal
    target: typeof chat.target
    link?: string | undefined
  }>()
  const [handoff, setHandoff] = useState<typeof chat.target>(null)
  if (handoff && (!visible || offline || handoff !== chat.target)) setHandoff(null)
  const [fork, setFork] = useState<Fork>()
  if (fork && !visible) setFork(undefined)
  const [adding, setAdding] = useState<string>()
  if (adding && !visible) setAdding(undefined)
  if (menu && (!visible || menu.target !== chat.target)) setMenu(undefined)
  const [link, setLink] = useLinkMenu(visible && desktop && !offline && !menu && !editing)
  return { link, setLink, menu, setMenu, handoff, setHandoff, fork, setFork, adding, setAdding }
}

export function useTitleEditor(
  store: PitterStore,
  pane: Pane,
  tab: TerminalTab | undefined,
  enabled: boolean,
  active: boolean,
  restoreFocus: () => void,
  hideSearch: () => void,
) {
  const { t } = useI18n()
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const canEdit = enabled && !saving && isOrcaTerminal(pane.terminalId)
  if (editing && (!active || !canEdit)) setEditing(false)
  const edit = () => {
    if (!canEdit || !tab) return
    store.showPane(tab.id, pane)
    hideSearch()
    setEditing(true)
  }
  const finish = (title?: string, restore = false) => {
    setEditing(false)
    if (restore) restoreFocus()
    if (!canEdit || title === undefined || title === (pane.paneTitle ?? '')) return
    setSaving(true)
    void store
      .setPaneTitle(pane, title)
      .catch(() => store.notify(t('term.titleFailed')))
      .finally(() => setSaving(false))
  }
  return { editing, edit, finish, canEdit }
}

export function PaneDialogs({
  dialogs,
  editor,
  store,
  pane,
  tab,
  termRef,
  chat,
  paste,
}: {
  dialogs: ReturnType<typeof usePaneDialogs>
  editor: ReturnType<typeof useTitleEditor>
  store: PitterStore
  pane: Pane
  tab: TerminalTab | undefined
  termRef: React.RefObject<Terminal | null>
  chat: Chat
  paste: () => Promise<void>
}) {
  const { t } = useI18n()
  const { edit, finish, canEdit } = editor
  const { link, setLink, menu, setMenu, handoff, setHandoff, fork, setFork, adding, setAdding } = dialogs
  return (
    <>
      {link && (
        <LinkMenu
          action={link}
          close={() => setLink(undefined)}
          open={link.open}
          failed={() => store.notify(t('notes.copyFailed'))}
        />
      )}
      {handoff && (
        <HandoffDialog
          key={JSON.stringify([pane.hostId, pane.terminalId])}
          store={store}
          pane={pane}
          target={handoff}
          done={() => {
            setHandoff(null)
            termRef.current?.focus()
          }}
        />
      )}
      {fork && (
        <ForkDialog
          source={fork}
          store={store}
          pane={pane}
          done={() => {
            setFork(undefined)
            termRef.current?.focus()
          }}
        />
      )}
      {adding && (
        <QuickDialog
          store={store}
          hostId={adding}
          pane={pane}
          done={() => {
            setAdding(undefined)
            termRef.current?.focus()
          }}
        />
      )}
      {menu && tab && (
        <TerminalMenu
          handoff={() => setHandoff(chat.target)}
          fork={setFork}
          addQuick={setAdding}
          editTitle={canEdit ? edit : undefined}
          clearTitle={() => finish('', true)}
          point={menu}
          term={menu.term}
          tab={tab}
          pane={pane}
          chat={chat}
          store={store}
          dismiss={() => setMenu(undefined)}
          paste={() => void paste()}
        />
      )}
    </>
  )
}
