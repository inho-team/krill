import { isOrcaTerminal } from '../api/terminal-id.js'
import { addressOf } from '@pitter/protocol'
import { paneHint } from '../terminal/pane-shortcuts.js'
import type { PitterStore, Pane, Tab } from '../api/store.js'
import type { Translate } from '../i18n/index.js'

/** shortcut은 오른쪽에 옅게 보이는 단축키, line은 위에 긋는 구분선이다. */
export type MenuItem = {
  label: string
  danger?: boolean
  disabled?: boolean
  shortcut?: string
  line?: boolean
  run(): void
}

/**
 * 탭 종류마다 문맥 메뉴 항목. 에이전트 탭은 CLI로 이어 보기와 세션 닫기.
 * 터미널 끝내기는 pane을 끝낸다. 주지 않으면 마지막 칸이다(데스크톱은 모든 칸이 보인다).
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
        // 아직 열지 않은 탭은 페이지가 없어 시킬 수 없다.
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

/** 이름은 orca에 저장한다. 데몬 터미널은 아직 바꿀 수 없고, SSH 터미널은 연결의 이름을 쓴다. */
export const renamable = (tab: Tab | undefined): boolean =>
  tab?.kind === 'terminal' && !!tab.panes[0] && isOrcaTerminal(tab.panes[0].terminalId)
