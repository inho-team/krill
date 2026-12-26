import type { TicketStatus } from '@pitter/protocol'
import { useState } from 'react'
import type { PitterStore, ViewTab } from '../api/store.js'
import { ViewPane } from '../views/ViewPane.js'
import { TicketSheetAt } from './TicketSheetAt.js'

const NO_OWNERS = new Map<string, string>()

/** 창을 좁혀 폰 배치로 바뀌었을 때, 열어 둔 작업 화면 탭을 그대로 보인다. */
export function MobileView({ store, tab, active }: { store: PitterStore; tab: ViewTab; active: boolean }) {
  const [ticket, setTicket] = useState<{ id?: string; status?: TicketStatus }>()
  const shut = () => setTicket(undefined)
  return (
    <>
      <ViewPane
        store={store}
        tab={tab}
        active={active}
        owners={NO_OWNERS}
        onTicket={setTicket}
        onChat={(at) => store.attachAgent(at.hostId, at.sessionId)}
      />
      {ticket && <TicketSheetAt store={store} at={ticket} onClose={shut} onLeave={shut} />}
    </>
  )
}
