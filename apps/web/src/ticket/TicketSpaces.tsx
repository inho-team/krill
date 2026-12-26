import { parseTicketKey, type BrowserSpaceView, type Ticket } from '@pitter/protocol'
import { SpaceList } from '../browser/SpaceList.js'
import { useI18n } from '../i18n/index.js'
import { FieldGroup } from '../theme/form.js'

/** 이 티켓의 일로 만든 브라우저 공간. */
export const spacesOf = (k: Pick<Ticket, 'number'>, spaces: BrowserSpaceView[]) =>
  spaces.filter((s) => s.ticket !== undefined && parseTicketKey(s.ticket) === k.number)

/** 티켓 창 안의 브라우저 공간 목록. 없으면 아무것도 보이지 않는다. */
export function TicketSpaces(p: { ticket: Ticket; spaces: BrowserSpaceView[]; onOpen(id: string): void }) {
  const { t } = useI18n()
  const mine = spacesOf(p.ticket, p.spaces)
  if (!mine.length) return null
  return (
    <FieldGroup label={t('space.group')}>
      <div>
        <SpaceList spaces={mine} onOpen={p.onOpen} />
      </div>
    </FieldGroup>
  )
}
