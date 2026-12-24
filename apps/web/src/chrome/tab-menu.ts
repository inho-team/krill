import type { PitterStore, Pane, Tab } from '../api/store.js'
import type { Translate } from '../i18n/index.js'

export type MenuItem = { label: string; danger?: boolean; disabled?: boolean; run(): void }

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
  return target ? [{ label: t('tabs.closeTerminal'), danger: true, run: () => store.closeTerminal(target) }] : []
}
