import type { TicketStatus } from '@pitter/protocol'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { TicketSheet } from './TicketSheet.js'

/** 티켓 id로 여는 시트. id가 없으면 새 티켓이다. onLeave는 시작한 세션이나 공간을 보러 갈 때 부른다. */
export function TicketSheetAt(p: {
  store: PitterStore
  at: { id?: string; status?: TicketStatus }
  onClose(): void
  onLeave(): void
}) {
  const { t } = useI18n()
  const { store } = p
  const { id, status } = p.at
  const ticket = usePitter(store, (s) => s.tickets.find((k) => k.id === id))
  const members = usePitter(store, (s) => s.members)
  const spaces = usePitter(store, (s) => s.browserSpaces)
  const start = (ticketId: string) => {
    const r = store.startTicket(ticketId)
    if (r === 'no-assignee') return store.notify(new Error(t('ticket.noAssignee')))
    if (r === 'no-worktree') return store.notify(new Error(t('menu.noWorktree')))
    if (r === 'busy') return store.notify(new Error(t('ticket.busy')))
    p.onLeave()
  }
  return (
    <TicketSheet
      key={id ?? 'new'}
      {...(ticket ? { ticket } : {})}
      {...(status ? { status } : {})}
      gone={!!id && !ticket}
      members={members}
      spaces={spaces}
      onSpace={(spaceId) => {
        store.openSpace(spaceId)
        p.onLeave()
      }}
      onSave={(d) => (id ? store.patchTicket(id, d) : store.createTicket(d))}
      onDelete={() => (id ? store.deleteTicket(id) : Promise.resolve())}
      onStart={() => id && start(id)}
      onClose={p.onClose}
    />
  )
}
