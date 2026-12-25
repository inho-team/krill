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

/** 이름은 orca에 저장한다. 데몬 터미널은 아직 바꿀 수 없다. */
export const renamable = (tab: Tab | undefined): boolean =>
  tab?.kind === 'terminal' && tab.panes[0]?.terminalId.startsWith('krill:') === false
