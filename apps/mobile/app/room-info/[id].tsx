import { memberLabel } from '@pitter/protocol'
import { useLocalSearchParams } from 'expo-router'
import { useConnection, useRooms } from '../../src/connection/provider'
import { t } from '../../src/i18n'
import { findWorktree, type BotRow } from '../../src/state/views'
import { useBotDoor } from '../../src/ui/dm'
import { ListRow } from '../../src/ui/list-row'
import { Face, Note, Screen, SectionTitle } from '../../src/ui/parts'
import { Text } from '../../src/ui/theme'

/** Channel info: the lead, the participants, and who receives messages. Names and participants are edited on the computer. */
export default function RoomInfo() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { lists } = useConnection()
  const rooms = useRooms()
  const room = rooms.data.rooms.find((r) => r.id === id)
  const members = lists.teams?.members ?? []
  if (!room)
    return (
      <Screen back linked title={t('room.info')}>
        <Note>{t(rooms.phase === 'loading' ? 'common.loading' : 'room.gone')}</Note>
      </Screen>
    )
  return (
    <Screen back linked title={`#${room.name}`}>
      <Text kind="support" color="muted">
        {t('room.routingHelp')}
      </Text>
      <SectionTitle>{`${t('room.people')} ${room.participants.length}`}</SectionTitle>
      {room.participants.map(({ memberId, ref }) => {
        const m = members.find((x) => x.id === memberId)
        if (!m) return null
        const where = ref && (findWorktree(lists, ref.hostId, ref.worktreeId)?.worktree.displayName || ref.worktreeId)
        return (
          <Person
            key={memberId}
            row={{
              key: memberId,
              memberId,
              name: m.name,
              color: m.color,
              ...(m.iconId === undefined ? {} : { iconId: m.iconId }),
              ...(m.role ? { role: m.role } : {}),
              lead: memberId === room.leadId,
              status: 'idle',
            }}
            about={[memberId === room.leadId && t('room.leadBot'), where].filter(Boolean).join(' · ')}
          />
        )
      })}
    </Screen>
  )
}

/** One participant. Pressing it opens the DM with that Bot. */
function Person({ row, about }: { row: BotRow; about: string }) {
  const { open, on } = useBotDoor(row)
  return (
    <ListRow
      lead={<Face iconId={row.iconId} name={row.name} color={row.color} size={34} />}
      label={memberLabel(row)}
      sub={about}
      say={[memberLabel(row), about].filter(Boolean).join(', ')}
      on={on}
      onPress={open}
    />
  )
}
