import type { TicketStatus } from '@pitter/protocol'
import { usePitter, type PitterStore, type ViewTab } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { KnowledgePane } from '../knowledge/KnowledgePane.js'
import { MailPane } from '../mail/MailPane.js'
import { Schedule } from '../schedule/Schedule.js'
import { KanbanPane } from '../ticket/KanbanPane.js'
import { Videos } from '../video/Videos.js'
import { WorkPane } from '../work/WorkPane.js'

type Props = {
  store: PitterStore
  tab: ViewTab
  active: boolean
  /** 채널·DM에서 시킨 세션의 Bot. */
  owners: Map<string, string>
  onTicket(at: { id?: string; status?: TicketStatus }): void
  onChat(at: { hostId: string; sessionId: string }): void
  /** orca의 자동화 화면. 이 컴퓨터의 창에서만 준다. */
  onAutomations?: (() => void) | undefined
}

/** 탭으로 여는 작업 화면. 다른 탭을 보는 동안에도 쓰던 글과 고른 것을 남긴다. */
export function ViewPane({ store, tab, active, owners, onTicket, onChat, onAutomations }: Props) {
  const { t } = useI18n()
  switch (tab.view) {
    case 'board':
      return <Board store={store} onTicket={onTicket} />
    case 'calendar':
      return (
        <Schedule store={store} active={active} openTicket={(id) => onTicket({ id })} onAutomations={onAutomations} />
      )
    case 'work':
      // 보는 동안만 서버에 카드를 달라고 한다.
      return active ? (
        <WorkPane
          store={store}
          owners={owners}
          onChat={onChat}
          onVideo={(id) => store.openView('videos', t('video.title'), id)}
        />
      ) : null
    case 'mail':
      return <MailPane store={store} active={active} />
    case 'videos':
      return <Videos store={store} active={active} pick={tab.pick} />
    case 'knowledge':
      return <KnowledgePane client={store.client} />
  }
}

function Board({ store, onTicket }: Pick<Props, 'store' | 'onTicket'>) {
  const tickets = usePitter(store, (s) => s.tickets)
  const members = usePitter(store, (s) => s.members)
  const agents = usePitter(store, (s) => s.agents)
  return (
    <KanbanPane
      tickets={tickets}
      members={members}
      agents={agents}
      onMove={(id, status, order) => void store.patchTicket(id, { status, order }).catch(() => {})}
      onOpen={(id) => onTicket({ id })}
      onNew={(status) => onTicket({ status })}
    />
  )
}
